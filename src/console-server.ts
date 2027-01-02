/**
 * QA Console server — a local, single-page web UI for the app test project.
 *
 *   npm run console [-- --port 7070] [--no-open]
 *
 * Routes (127.0.0.1 only):
 *   GET  /                          the HTML page (src/console-ui.ts)
 *   GET  /api/state                 project/apps/devices/features/scenarios/locators/checks
 *   GET  /api/scenario/:index       scenario detail (+ NL workflow + DSL steps)
 *   POST /api/run                   start a run → { runId }
 *   GET  /api/run/:runId/events     Server-Sent Events of the live run
 *   POST /api/run/:runId/stop       best-effort cancel between steps
 *   GET  /api/artifact/:runId/*     step screenshots (path-safe)
 *   GET  /api/report/:runId         report paths
 *
 * No new dependencies: node:http + SSE + vanilla JS in the page.
 */
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { loadApps, loadDevices, projectRoot } from './config.ts';
import { getScenarios, type ScenarioDefinition } from './scenario.ts';
import { checkDevices } from './device-health.ts';
import type { RunEvent } from './run-events.ts';
import type { RunScenariosResult } from './runner.ts';
import type { ScenarioResult } from './types.ts';
import { RENDER_CONSOLE_HTML } from './console-ui.ts';
import { buildScenarioWorkflow, type ScenarioWorkflow } from './console-nl.ts';

export interface ConsoleServerOptions {
  /** Preferred port (default 7070); if busy the next free port is used */
  port?: number;
  /** Open the browser on start (default true) */
  open?: boolean;
  /** Test hook: replace the runner */
  _run?: (opts: ConsoleRunOptions, emit: (e: RunEvent) => void) => Promise<RunScenariosResult>;
}

export interface ConsoleRunOptions {
  appKey: string;
  deviceNames: string[];
  featureFilter?: string;
  tagFilter?: string;
  nameFilter?: string;
  scenarioIndexes?: number[];
  engineName?: string;
  /** Preview the scenario × device plan without executing */
  dryRun?: boolean;
  trace?: boolean;
  record?: boolean;
  recordMode?: 'all' | 'on-failure';
  reset?: boolean;
  retry?: number;
  retryOn?: 'infra' | 'all';
  timeoutMs?: number;
  repeatPerDevice?: boolean;
  skipUnavailable?: boolean;
}

interface RunRecord {
  runId: string;
  events: RunEvent[];
  active: boolean;
  cancelRequested: boolean;
  result?: RunScenariosResult;
  createdAt: number;
  listeners: Set<(e: RunEvent) => void>;
}

/**
 * Short-TTL caches for the expensive parts of /api/state:
 *  - device health: `xcrun xctrace list devices` takes ~1.2 s on macOS
 *  - scenario workflows (file reads/parses per scenario)
 * `force` bypasses both (the UI's Refresh button).
 */
const healthCache = { at: 0, devicesKey: '', result: [] as ReturnType<typeof checkDevices> };
const workflowCache = new Map<string, { mtimeMs: number; wf: ScenarioWorkflow | undefined }>();
const HEALTH_TTL_MS = 20_000;

function currentHealth(devices: ReturnType<typeof loadDevices>, force = false): ReturnType<typeof checkDevices> {
  const key = JSON.stringify(Object.values(devices).map((d) => [d.name, d.platform, d.serial, d.udid]));
  const now = Date.now();
  if (!force && healthCache.at > 0 && healthCache.devicesKey === key && now - healthCache.at < HEALTH_TTL_MS) {
    return healthCache.result;
  }
  const result = checkDevices(Object.values(devices));
  healthCache.at = now;
  healthCache.devicesKey = key;
  healthCache.result = result;
  return result;
}

function cachedWorkflow(sourceFile: string): ScenarioWorkflow | undefined {
  try {
    const st = statSync(sourceFile);
    const hit = workflowCache.get(sourceFile);
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.wf;
    const wf = buildScenarioWorkflow(sourceFile);
    workflowCache.set(sourceFile, { mtimeMs: st.mtimeMs, wf });
    return wf;
  } catch {
    return undefined;
  }
}

/** Keep runs in memory (the console is a local, ephemeral tool). */
const runs = new Map<string, RunRecord>();
const MAX_RUNS = 20;

function pruneRuns(): void {
  if (runs.size <= MAX_RUNS) return;
  const sorted = [...runs.values()].sort((a, b) => a.createdAt - b.createdAt);
  for (const r of sorted.slice(0, runs.size - MAX_RUNS)) {
    if (!r.active) runs.delete(r.runId);
  }
}

/** Max accepted JSON body size (run options are tiny; anything larger is abuse). */
const MAX_BODY_BYTES = 64 * 1024;

/** Safe JSON body reader with a size limit. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > MAX_BODY_BYTES) throw new Error(`Request body too large (max ${MAX_BODY_BYTES} bytes)`);
    chunks.push(Buffer.from(c));
  }
  const text = Buffer.concat(chunks).toString('utf-8').trim();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return {}; }
}

/**
 * Guard for state-changing requests: the browser page is same-origin, so require
 * the Host header to be the console's own host and (when present) a same-origin
 * Origin / same-site Sec-Fetch-Site. Blocks cross-site form posts and DNS-rebinding.
 * Returns an error message, or undefined when the request may proceed.
 */
export function guardStateChange(req: IncomingMessage, consoleHost: string): string | undefined {
  const host = req.headers.host ?? '';
  if (host && host !== consoleHost) return `Cross-host request rejected (Host "${host}" ≠ "${consoleHost}")`;
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== 'null') {
    try {
      if (new URL(origin).host !== consoleHost) return `Cross-origin request rejected (Origin "${origin}")`;
    } catch { return `Invalid Origin header "${origin}"`; }
  }
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'same-site' && site !== 'none') {
    return `Cross-site request rejected (Sec-Fetch-Site "${site}")`;
  }
  return undefined;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

/** Build the state payload shown in the console. */
export async function buildConsoleState(options: { force?: boolean } = {}): Promise<{
  project: { root: string };
  apps: Array<{ key: string; name: string; appId: Record<string, string>; appFile?: Record<string, string> }>;
  devices: Array<{ name: string; platform: string; kind?: string; serial?: string; udid?: string; health: { ok: boolean; reason?: string } }>;
  features: Array<{ name: string; count: number }>;
  scenarios: Array<{ index: number; name: string; feature?: string; tags: string[]; app?: string; steps: string[]; hasNl: boolean }>;
  locators: { total: number; byPage: Array<{ page: string; names: Array<{ name: string; description?: string; strategies: string[] }> }> };
  checks: Array<{ label: string; ok: boolean; detail: string }>;
}> {
  const root = projectRoot();
  let apps: ReturnType<typeof loadApps> = {};
  let devices: ReturnType<typeof loadDevices> = {};
  let appsError: string | undefined;
  let devicesError: string | undefined;
  try { apps = loadApps(); } catch (e) { appsError = e instanceof Error ? e.message : String(e); }
  try { devices = loadDevices(); } catch (e) { devicesError = e instanceof Error ? e.message : String(e); }

  const deviceList = Object.values(devices);
  let health: ReturnType<typeof checkDevices> = [];
  try { health = deviceList.length > 0 ? currentHealth(devices, options.force) : []; } catch { health = []; }

  const scenarios = getScenarios();
  const featuresMap = new Map<string, number>();
  for (const s of scenarios) {
    const f = s.feature ?? 'general';
    featuresMap.set(f, (featuresMap.get(f) ?? 0) + 1);
  }

  // Workflow info per scenario: does it have a sibling NL spec? Get its step names.
  const scenarioList = scenarios.map((s, index) => {
    let steps: string[] = [];
    let hasNl = false;
    if (s.sourceFile) {
      try {
        const wf = cachedWorkflow(s.sourceFile);
        if (wf) {
          steps = wf.nlSteps.length > 0 ? wf.nlSteps.map((n) => n.text) : wf.dslSteps.map((d) => d.code);
          hasNl = wf.nlSteps.length > 0;
        }
      } catch { /* ignore */ }
    }
    return { index, name: s.name, feature: s.feature, tags: s.tags ?? [], app: s.app, steps, hasNl };
  });

  // Locators (loaded lazily; duplicates surface here too)
  let locatorPayload: Awaited<ReturnType<typeof buildConsoleState>>['locators'] = { total: 0, byPage: [] };
  const checks: Array<{ label: string; ok: boolean; detail: string }> = [];
  checks.push({ label: 'Node', ok: true, detail: process.version });
  checks.push({ label: 'Project', ok: Boolean(appsError === undefined), detail: appsError ?? root });
  if (devicesError) checks.push({ label: 'Devices config', ok: false, detail: devicesError });

  try {
    const { loadLocators } = await import('./locators.ts');
    const { registry, locatorPage } = await loadLocators();
    const byPage = new Map<string, Array<{ name: string; description?: string; strategies: string[] }>>();
    for (const [name, loc] of Object.entries(registry)) {
      const page = locatorPage[name] ?? 'unknown';
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page)!.push({
        name,
        description: loc.description,
        strategies: loc.strategies.map((x) => x.kind),
      });
    }
    locatorPayload = {
      total: Object.keys(registry).length,
      byPage: [...byPage.entries()].sort().map(([page, names]) => ({ page, names })),
    };
    checks.push({ label: 'Locators', ok: true, detail: `${locatorPayload.total} logical names` });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    checks.push({ label: 'Locators', ok: false, detail: msg });
    locatorPayload = { total: 0, byPage: [] };
  }

  try {
    const { checkAppium } = await import('./appium-control.ts');
    const a = await checkAppium();
    checks.push({ label: 'Appium server', ok: a.running && Boolean(a.ready), detail: a.running ? `${a.url} — ${a.detail}` : a.detail });
  } catch (e) {
    checks.push({ label: 'Appium server', ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  try {
    const { validateLocators } = await import('./locator-validate.ts');
    const v = await validateLocators();
    checks.push({ label: 'Locator validation', ok: v.problems.filter((p) => p.severity === 'error').length === 0, detail: v.problems.length > 0 ? v.problems.map((p) => p.message).join('; ') : 'no duplicates / invalid strategies' });
  } catch (e) {
    checks.push({ label: 'Locator validation', ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  return {
    project: { root },
    apps: Object.values(apps).map((a) => ({ key: a.key, name: a.name, appId: a.appId, appFile: a.appFile })),
    devices: deviceList.map((d) => {
      const h = health.find((x) => x.name === d.name);
      return { name: d.name, platform: d.platform, kind: d.kind, serial: d.serial, udid: d.udid, health: { ok: h?.ok ?? true, reason: h?.reason } };
    }),
    features: [...featuresMap.entries()].sort().map(([name, count]) => ({ name, count })),
    scenarios: scenarioList,
    locators: locatorPayload,
    checks,
  };
}

/** Scenario detail: NL workflow + DSL steps + workflow mapping. */
export function buildScenarioDetail(index: number): {
  name: string; feature?: string; tags: string[]; workflow?: ScenarioWorkflow; sourceFile?: string; steps: string[];
} | undefined {
  const scenarios = getScenarios();
  const s = scenarios[index];
  if (!s) return undefined;
  let workflow: ScenarioWorkflow | undefined;
  if (s.sourceFile) {
    try { workflow = buildScenarioWorkflow(s.sourceFile); } catch { /* ignore */ }
  }
  return {
    name: s.name, feature: s.feature, tags: s.tags ?? [], sourceFile: s.sourceFile,
    workflow,
    steps: workflow ? (workflow.nlSteps.length > 0 ? workflow.nlSteps.map((n) => n.text) : workflow.dslSteps.map((d) => d.code)) : [],
  };
}

/** Content-Type for an artifact file (reports must open as HTML, not download). */
export function artifactContentType(file: string): string {
  const f = file.toLowerCase();
  if (f.endsWith('.html') || f.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (f.endsWith('.png')) return 'image/png';
  if (f.endsWith('.jpg') || f.endsWith('.jpeg')) return 'image/jpeg';
  if (f.endsWith('.mp4')) return 'video/mp4';
  if (f.endsWith('.json')) return 'application/json; charset=utf-8';
  if (f.endsWith('.xml')) return 'application/xml; charset=utf-8';
  if (f.endsWith('.txt') || f.endsWith('.md')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

/** Artifact path guard: only files inside the project's artifacts dir. */
export function safeArtifactPath(root: string, relPath: string): string | undefined {
  const base = resolve(root, 'artifacts');
  const full = resolve(base, relPath);
  if (full !== base && !full.startsWith(base + sep)) return undefined;
  return existsSync(full) && statSync(full).isFile() ? full : undefined;
}

export class ConsoleServer {
  private server: Server;
  private sockets = new Set<Socket>();
  private options: ConsoleServerOptions;
  port = 0;
  url = '';

  constructor(options: ConsoleServerOptions = {}) {
    this.options = options;
    this.server = createServer((req, res) => { void this.handle(req, res); });
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
  }

  /** Start listening on 127.0.0.1; tries the preferred port then the next ones. */
  async start(): Promise<string> {
    const preferred = this.options.port ?? 7070;
    for (let port = preferred; port < preferred + 20; port++) {
      try {
        await new Promise<void>((resolveListen, rejectListen) => {
          const onError = (err: NodeJS.ErrnoException) => { this.server.removeListener('listening', onListening); rejectListen(err); };
          const onListening = () => { this.server.removeListener('error', onError); resolveListen(); };
          this.server.once('error', onError);
          this.server.once('listening', onListening);
          this.server.listen(port, '127.0.0.1');
        });
        // When port 0 was requested the OS assigns a free port — use the real one
        const address = this.server.address();
        const actual = typeof address === 'object' && address ? address.port : port;
        this.port = actual;
        this.url = `http://127.0.0.1:${actual}/`;
        return this.url;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
      }
    }
    throw new Error(`No free port found near ${preferred}`);
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    await new Promise<void>((resolveClose) => this.server.close(() => resolveClose()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);
    const path = url.pathname;
    try {
      if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(RENDER_CONSOLE_HTML());
        return;
      }
      if (req.method === 'GET' && path === '/api/state') {
        sendJson(res, 200, await buildConsoleState({ force: url.searchParams.get('force') === '1' }));
        return;
      }
      if (req.method === 'GET' && path === '/api/appium') {
        const { checkAppium } = await import('./appium-control.ts');
        sendJson(res, 200, await checkAppium());
        return;
      }
      if (req.method === 'POST' && path === '/api/appium/start') {
        const guard = guardStateChange(req, `127.0.0.1:${this.port}`);
        if (guard) { sendJson(res, 403, { error: guard }); return; }
        const { startAppiumServer, checkAppium } = await import('./appium-control.ts');
        const start = startAppiumServer();
        // wait briefly so the UI can show whether it came up
        let check = await checkAppium();
        for (let i = 0; i < 20 && !check.running; i++) {
          await new Promise((r) => setTimeout(r, 500));
          check = await checkAppium();
        }
        sendJson(res, 200, { ...start, appium: check });
        return;
      }
      if (req.method === 'GET' && path === '/api/devices/managed') {
        const { listAndroidAvds, listIosSimulators } = await import('./device-control.ts');
        sendJson(res, 200, { android: listAndroidAvds(), ios: listIosSimulators() });
        return;
      }
      if (req.method === 'POST' && /^\/api\/devices\/(android|ios)\/(start|stop)$/.test(path)) {
        const guard = guardStateChange(req, `127.0.0.1:${this.port}`);
        if (guard) { sendJson(res, 403, { error: guard }); return; }
        // path = /api/devices/<android|ios>/<start|stop> → parts[3], parts[4]
        const parts = path.split('/');
        const platform = parts[3] as 'android' | 'ios';
        const action = parts[4] as 'start' | 'stop';
        const body = (await readJson(req)) as { id?: string };
        if (!body?.id) { sendJson(res, 400, { error: 'Missing device id' }); return; }
        const dc = await import('./device-control.ts');
        const outcome = platform === 'android'
          ? (action === 'start' ? dc.startAndroidAvd(body.id) : dc.stopAndroidEmulator(body.id))
          : (action === 'start' ? dc.startIosSimulator(body.id) : dc.stopIosSimulator(body.id));
        sendJson(res, 200, outcome);
        return;
      }
      if (req.method === 'GET' && path === '/api/runs') {
        sendJson(res, 200, [...runs.values()].map((r) => ({
          runId: r.runId, active: r.active, createdAt: r.createdAt,
          events: r.events.length, summary: r.result?.summary,
        })).sort((a, b) => b.createdAt - a.createdAt));
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/scenario/')) {
        const idx = Number(path.slice('/api/scenario/'.length));
        const detail = buildScenarioDetail(idx);
        if (!detail) { sendJson(res, 404, { error: 'Scenario not found' }); return; }
        sendJson(res, 200, detail);
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/report/')) {
        const runId = decodeURIComponent(path.slice('/api/report/'.length));
        const rec = runs.get(runId);
        if (!rec || !rec.result) { sendJson(res, 404, { error: 'No report for this run' }); return; }
        sendJson(res, 200, {
          runId,
          html: rec.result.report.html,
          json: rec.result.report.json,
          junit: rec.result.report.junit,
          summary: rec.result.summary,
        });
        return;
      }
      if (req.method === 'GET' && path.startsWith('/artifact/')) {
        // Clean path form used for links inside report.html: relative hrefs
        // (e.g. "emulator-5554/shot.png") resolve inside the same directory.
        const rel = decodeURIComponent(path.slice('/artifact/'.length));
        const file = safeArtifactPath(projectRoot(), rel);
        if (!file) { res.writeHead(404).end('not found'); return; }
        const data = readFileSync(file);
        res.writeHead(200, { 'Content-Type': artifactContentType(file), 'Cache-Control': 'private, max-age=60' });
        res.end(data);
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/artifact/')) {
        // The path is relative to the project's artifacts/ dir, e.g.
        //   <app>/<runId>/<device>/<scenario>-0-ok.png
        const rel = decodeURIComponent(path.slice('/api/artifact/'.length));
        // Only serve files inside the project's artifacts dir (path-traversal safe)
        const file = safeArtifactPath(projectRoot(), rel);
        if (!file) { res.writeHead(404).end('not found'); return; }
        const data = readFileSync(file);
        const type = artifactContentType(file);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=60' });
        res.end(data);
        return;
      }
      if (req.method === 'POST' && path === '/api/preview') {
        const guard = guardStateChange(req, `127.0.0.1:${this.port}`);
        if (guard) { sendJson(res, 403, { error: guard }); return; }
        const body = (await readJson(req)) as ConsoleRunOptions;
        const { previewPlan } = await import('./runner.ts');
        const all = getScenarios();
        const selected = Array.isArray(body.scenarioIndexes) && body.scenarioIndexes.length > 0
          ? body.scenarioIndexes.map((i) => all[i]).filter(Boolean)
          : all;
        sendJson(res, 200, previewPlan(selected, body.deviceNames ?? [], body.repeatPerDevice ?? false, body.appKey, {
          appKey: body.appKey,
          featureFilter: body.featureFilter, tagFilter: body.tagFilter, nameFilter: body.nameFilter,
        }));
        return;
      }
      if (req.method === 'POST' && path === '/api/run') {
        const guard = guardStateChange(req, `127.0.0.1:${this.port}`);
        if (guard) { sendJson(res, 403, { error: guard }); return; }
        let body: ConsoleRunOptions;
        try { body = (await readJson(req)) as ConsoleRunOptions; }
        catch (e) { sendJson(res, 413, { error: e instanceof Error ? e.message : String(e) }); return; }
        await this.startRun(body, res);
        return;
      }
      if (req.method === 'GET' && /^\/api\/run\/[^/]+\/events$/.test(path)) {
        const runId = decodeURIComponent(path.split('/')[3]);
        const rec = runs.get(runId);
        if (!rec) { sendJson(res, 404, { error: 'Run not found' }); return; }
        this.streamEvents(req, res, rec);
        return;
      }
      if (req.method === 'POST' && /^\/api\/run\/[^/]+\/stop$/.test(path)) {
        const guard = guardStateChange(req, `127.0.0.1:${this.port}`);
        if (guard) { sendJson(res, 403, { error: guard }); return; }
        const runId = decodeURIComponent(path.split('/')[3]);
        const rec = runs.get(runId);
        if (rec) rec.cancelRequested = true;
        sendJson(res, 200, { ok: Boolean(rec), cancelling: true });
        return;
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** SSE stream for a run; replays buffered events first (reconnect-safe). */
  private streamEvents(req: IncomingMessage, res: ServerResponse, rec: RunRecord): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    const send = (e: RunEvent) => {
      res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    for (const e of rec.events) send(e);
    if (!rec.active) { res.write('event: done\ndata: {}\n\n'); res.end(); return; }

    const listener = (e: RunEvent) => {
      send(e);
      if (e.type === 'run-end' || e.type === 'run-error') {
        res.write('event: done\ndata: {}\n\n');
        res.end();
      }
    };
    rec.listeners.add(listener);
    req.on('close', () => rec.listeners.delete(listener));
  }

  /** Start a run (202 with runId), then execute asynchronously. */
  private async startRun(body: ConsoleRunOptions, res: ServerResponse): Promise<void> {
    if ([...runs.values()].some((r) => r.active)) {
      sendJson(res, 409, { error: 'A run is already active. Wait for it to finish or stop it first.' });
      return;
    }
    const runId = `console-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    // Only the scenarios the UI selected (by index) when provided
    const all = getScenarios();
    const selected = Array.isArray(body.scenarioIndexes) && body.scenarioIndexes.length > 0
      ? body.scenarioIndexes.map((i) => all[i]).filter(Boolean)
      : undefined;

    const rec: RunRecord = { runId, events: [], active: true, cancelRequested: false, createdAt: Date.now(), listeners: new Set() };
    runs.set(runId, rec);
    pruneRuns();
    sendJson(res, 202, { runId });

    // Execute in the background; do not await here
    queueMicrotask(async () => {
      const emit = (e: RunEvent) => {
        rec.events.push(e);
        for (const l of rec.listeners) l(e);
      };
      let result: RunScenariosResult;
      try {
        if (this.options._run) {
          result = await this.options._run(body, emit);
        } else {
          const { runScenarios } = await import('./runner.ts');
          result = await runScenarios({
            appKey: body.appKey,
            engineName: body.engineName,
            deviceNames: body.deviceNames ?? [],
            featureFilter: body.featureFilter,
            tagFilter: body.tagFilter,
            nameFilter: body.nameFilter,
            retry: body.retry ?? 0,
            retryOn: body.retryOn ?? 'infra',
            scenarioTimeoutMs: body.timeoutMs ?? 0,
            trace: body.trace ?? false,
            record: body.record ?? false,
            recordMode: body.recordMode ?? (body.record ? 'all' : 'off'),
            noReset: !(body.reset ?? false),
            skipUnavailable: body.skipUnavailable ?? false,
            repeatPerDevice: body.repeatPerDevice ?? false,
            runId,
            scenarioDefs: selected,
            onEvent: emit,
            isCancelled: () => rec.cancelRequested,
            log: () => { /* console: keep the terminal quiet for the live run */ },
            logError: (m) => console.error(m),
          });
        }
        rec.result = result;
        if (!result.started) {
          emit({ type: 'run-error', runId, message: result.error ?? 'Run could not start' });
        }
      } catch (error) {
        emit({ type: 'run-error', runId, message: error instanceof Error ? error.message : String(error) });
      } finally {
        rec.active = false;
      }
    });
  }
}

/** Convenience: create + start + (optionally) open the browser. */
export async function startConsole(options: ConsoleServerOptions = {}): Promise<ConsoleServer> {
  const server = new ConsoleServer(options);
  const url = await server.start();
  console.log(`\n🖥️  QA Console: ${url}`);
  console.log('   Press Ctrl+C to stop.\n');
  if (options.open !== false) {
    try {
      const { spawn } = await import('node:child_process');
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
      const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
      const child = spawn(opener, args, { stdio: 'ignore', detached: true });
      child.unref();
    } catch { /* ignoring open failure is fine */ }
  }
  return server;
}

export { runs as consoleRuns };
