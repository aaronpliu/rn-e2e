/**
 * Shared scenario runner — used by both the CLI (`cli.ts run`) and the QA Console
 * (`console-server.ts`). Contains everything that was inline in cli.ts before:
 * spec loading, device preflight, the worker loop (retries/timeouts/video), hooks
 * and report writing.
 *
 * The CLI keeps its exact flags/output by passing the same options and letting
 * the default logger write to the console.
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { loadApps, loadDevices, projectRoot } from './config.ts';
import { applyFeatureToLastRegistered, getScenarios, runScenario } from './scenario.ts';
import { createEngine } from './engines/Engine.ts';
import { runAfterAll, runBeforeAll } from './hooks.ts';
import { writeHtml, writeJson, writeJUnit, writeTimeline } from './report.ts';
import type { ScenarioResult } from './types.ts';
import type { OnRunEvent } from './run-events.ts';
import { buildScenarioWorkflow, mapRuntimeStepsToNl, type ScenarioWorkflow } from './console-nl.ts';

/** Recursively collect .spec.ts files under scenarios/<feature>/... */
export function collectSpecFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectSpecFiles(full));
    else if (entry.endsWith('.spec.ts')) out.push(full);
  }
  return out.sort();
}

/**
 * Load (import) every scenario spec of the app project and assign the feature from
 * the folder path. Idempotent: module imports are cached, so calling it twice does
 * not duplicate scenarios.
 */
export async function loadScenarios(root = projectRoot()): Promise<ReturnType<typeof getScenarios>> {
  const scenarioDir = resolve(root, 'scenarios');
  if (existsSync(scenarioDir)) {
    const specFiles = collectSpecFiles(scenarioDir);
    for (const file of specFiles) {
      const rel = relative(scenarioDir, file);
      const parts = rel.split(sep);
      parts.pop();
      const feature = parts.join('/') || 'general';
      const before = getScenarios().length;
      await import(file);
      applyFeatureToLastRegistered(before, feature, file);
    }
    // Optional global hooks file: scenarios/hooks.ts
    const hooksFile = resolve(scenarioDir, 'hooks.ts');
    if (existsSync(hooksFile)) await import(hooksFile);
  }
  return getScenarios();
}

export interface RunPreview {
  app: { key: string; name: string };
  devices: string[];
  scenarios: Array<{ name: string; feature?: string; tags: string[] }>;
  plannedRuns: number;
  repeatPerDevice: boolean;
  buckets: Array<{ device: string; scenarios: string[] }>;
}

/** Dry-run preview: what a run would execute, without touching a device. */
export function previewPlan(scenarios: ReturnType<typeof getScenarios>, deviceNames: string[], repeatPerDevice: boolean, appKey: string, filter: ScenarioFilter): RunPreview {
  const apps = loadApps();
  const app = apps[appKey];
  const selected = filterScenarios(scenarios, { ...filter, appKey });
  const buckets = shardScenarios(selected, deviceNames, repeatPerDevice);
  return {
    app: { key: appKey, name: app?.name ?? appKey },
    devices: deviceNames,
    scenarios: selected.map((s) => ({ name: s.name, feature: s.feature, tags: s.tags ?? [] })),
    plannedRuns: repeatPerDevice ? selected.length * deviceNames.length : selected.length,
    repeatPerDevice,
    buckets: buckets.map((b, i) => ({ device: deviceNames[i] ?? '', scenarios: b.map((s) => s.name) })),
  };
}

export interface RunScenariosOptions {
  appKey: string;
  /** Device names (already validated & resolved by the caller) */
  deviceNames: string[];
  engineName?: string;
  featureFilter?: string;
  tagFilter?: string;
  nameFilter?: string;
  retry?: number;
  retryOn?: 'infra' | 'all';
  scenarioTimeoutMs?: number;
  trace?: boolean;
  record?: boolean;
  recordMode?: 'all' | 'on-failure' | 'off';
  recordChunkSec?: number;
  recordTimeLimitSec?: number;
  noReset?: boolean;
  repeatPerDevice?: boolean;
  runId?: string;
  /** Skip devices that fail the health preflight instead of aborting */
  skipUnavailable?: boolean;
  /** Scenario definitions to run (defaults to all loaded, filtered by the project) */
  scenarioDefs?: ReturnType<typeof getScenarios>;
  /** Live event callback (console); the CLI leaves it undefined */
  onEvent?: OnRunEvent;
  /** Best-effort cancel: checked between scenarios (and before each retry). */
  isCancelled?: () => boolean;
  /** Log sinks (tests pass no-ops) */
  log?: (message: string) => void;
  logError?: (message: string) => void;
}

export interface RunScenariosResult {
  runId: string;
  artifactDir: string;
  results: ScenarioResult[];
  summary: { total: number; passed: number; failed: number };
  report: { html: string; json: string; junit: string; timeline?: string };
  /** False when the run could not start (e.g. preflight failed, beforeAll threw) */
  started: boolean;
  error?: string;
}

/** Detect transient device/session/connection errors that should be retried as infra. */
export function isInfraError(text: string): boolean {
  return /invalid session id|session is either terminated|ECONNREFUSED|ETIMEDOUT|socket hang up|disconnected|device offline|timed out after/i.test(text);
}

/** Reject with a clear error if an operation exceeds the configured timeout. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  if (ms <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Run the selected scenarios on the given devices.
 *
 * Mirrors the original CLI run block exactly: health preflight, beforeAll/afterAll
 * hooks, round-robin sharding (or repeat-per-device), per-device worker queue with
 * retries/timeouts/video, then JUnit + HTML + JSON reports.
 */
export async function runScenarios(options: RunScenariosOptions): Promise<RunScenariosResult> {
  const log = options.log ?? ((m: string) => console.log(m));
  const logError = options.logError ?? ((m: string) => console.error(m));
  const apps = loadApps();
  const devices = loadDevices();
  const appKey = options.appKey;
  const app = apps[appKey];
  if (!app) throw new Error(`Specify a registered app (available: ${Object.keys(apps).join(', ')})`);

  const engineName = options.engineName ?? 'appium';
  const retry = Math.max(0, options.retry ?? 0);
  const retryOn = options.retryOn ?? 'infra';
  const scenarioTimeoutMs = options.scenarioTimeoutMs ?? 0;
  const trace = options.trace ?? false;
  const recordMode = options.recordMode ?? (options.record ? 'all' : 'off');
  const record = recordMode !== 'off';
  const recordChunkSec = options.recordChunkSec ?? 150;
  const recordTimeLimit = options.recordTimeLimitSec ?? 0;
  const noReset = options.noReset ?? true;
  const repeatMode = options.repeatPerDevice ?? false;

  let deviceNames = [...options.deviceNames];
  if (deviceNames.length === 0) {
    return {
      runId: options.runId ?? '', artifactDir: '', results: [], summary: { total: 0, passed: 0, failed: 0 },
      report: { html: '', json: '', junit: '' }, started: false, error: 'No devices selected.',
    };
  }
  const missing = deviceNames.filter((d) => !devices[d]);
  if (missing.length > 0) {
    throw new Error(`Unregistered device(s): ${missing.join(', ')}. Available: ${Object.keys(devices).join(', ')}`);
  }
  const physicalIds = deviceNames.map((n) => devices[n].serial ?? (devices[n].platform === 'ios' ? devices[n].udid : undefined)).filter(Boolean);
  const dupes = physicalIds.filter((id, i) => physicalIds.indexOf(id) !== i);
  if (dupes.length > 0) {
    throw new Error(`Duplicate physical device pin detected: ${dupes.join(', ')}. Each worker must target a distinct phone.`);
  }

  // Scenario selection (all loaded specs, filtered by app/feature/tag/name)
  const scenarioDefs = filterScenarios(options.scenarioDefs ?? getScenarios(), {
    appKey,
    featureFilter: options.featureFilter,
    tagFilter: options.tagFilter,
    nameFilter: options.nameFilter,
  });

  // Device health preflight
  const { checkDevices } = await import('./device-health.ts');
  const health = checkDevices(deviceNames.map((n) => devices[n]));
  const unhealthy = health.filter((h) => !h.ok);
  if (unhealthy.length > 0) {
    for (const h of unhealthy) logError(`⚠️ Device "${h.name}": ${h.reason}`);
    if (options.skipUnavailable) {
      deviceNames = health.filter((h) => h.ok).map((h) => h.name);
      if (deviceNames.length === 0) {
        return {
          runId: options.runId ?? '', artifactDir: '', results: [], summary: { total: 0, passed: 0, failed: 0 },
          report: { html: '', json: '', junit: '' }, started: false, error: 'No healthy devices left to run on.',
        };
      }
      log(`Continuing with healthy devices: ${deviceNames.join(', ')}`);
    } else {
      return {
        runId: options.runId ?? '', artifactDir: '', results: [], summary: { total: 0, passed: 0, failed: 0 },
        report: { html: '', json: '', junit: '' }, started: false,
        error: 'Preflight failed. Fix the device(s) or pass --skip-unavailable to quarantine them.',
      };
    }
  }

  const runId = options.runId ?? `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const artifactDir = resolve(projectRoot(), `artifacts/${appKey}/${runId}`);
  mkdirSync(artifactDir, { recursive: true });
  const plannedRuns = repeatMode ? scenarioDefs.length * deviceNames.length : scenarioDefs.length;
  log(`Run ID: ${runId} · App: ${app.name} · Devices: ${deviceNames.join(', ')} · ${scenarioDefs.length} scenario(s) × ${deviceNames.length} device(s) = ${plannedRuns} run(s) [${repeatMode ? 'repeat-per-device' : 'sharded'}]`);

  const emit: OnRunEvent = (e) => { try { options.onEvent?.(e); } catch { /* never let a listener break the run */ } };
  emit({
    type: 'run-start', runId, app: appKey, devices: deviceNames,
    total: plannedRuns,
    scenarios: scenarioDefs.map((s) => ({ name: s.name, feature: s.feature, steps: [] })),
  });

  const hookBase = { appKey, runId, artifactDir, devices: deviceNames };
  const emptyReport = () => {
    const junit = writeJUnit([], artifactDir);
    const html = writeHtml([], artifactDir);
    const json = writeJson([], artifactDir);
    return { html, json, junit };
  };
  try {
    await runBeforeAll(hookBase);
  } catch (error) {
    const message = `❌ beforeAll hook failed: ${error instanceof Error ? error.message : String(error)}`;
    logError(message);
    const report = emptyReport();
    log(`Reports: ${report.junit}\n         ${report.html}\n         ${report.json}`);
    await runAfterAll({ ...hookBase, results: [], summary: { total: 0, passed: 0, failed: 0 } });
    emit({ type: 'run-error', runId, message });
    return { runId, artifactDir, results: [], summary: { total: 0, passed: 0, failed: 0 }, report, started: false, error: message };
  }

  /** Run a subset of scenarios assigned to one device (worker). */
  // Map a scenario's runtime step names to its NL workflow steps (for live highlight)
  const workflowFor = (def: (typeof scenarioDefs)[number]): ScenarioWorkflow | undefined => {
    if (!def.sourceFile) return undefined;
    try { return buildScenarioWorkflow(def.sourceFile); } catch { return undefined; }
  };

  const runWorker = async (deviceName: string, assigned: typeof scenarioDefs): Promise<ScenarioResult[]> => {
    const device = devices[deviceName];
    const deviceArtifactDir = resolve(artifactDir, deviceName);
    mkdirSync(deviceArtifactDir, { recursive: true });
    const out: ScenarioResult[] = [];
    for (const def of assigned) {
      if (options.isCancelled?.()) break;
      const start = Date.now();
      let lastResult: ScenarioResult | undefined;
      let attempts = 0;
      let isInfraFailure = false;
      for (let attempt = 0; attempt <= retry; attempt++) {
        if (attempt > 0 && options.isCancelled?.()) break;
        attempts = attempt + 1;
        isInfraFailure = false;
        const engine = createEngine(def.engine ?? engineName);
        const suffix = attempt > 0 ? ` (retry ${attempt}/${retry})` : '';
        log(`\n▶ ${def.feature ? `[${def.feature}] ` : ''}${def.name} [${app.name} / ${engine.name} / ${device.name}]${suffix}`);
        const wf = workflowFor(def);
        const runtimeSteps: string[] = [];
        const nlByStepIndex = new Map<number, number | undefined>();
        const mapNlForStart = (index: number, name: string): number | undefined => {
          if (!wf || wf.nlSteps.length === 0) return undefined;
          try {
            runtimeSteps.push(name);
            const mapped = mapRuntimeStepsToNl(runtimeSteps, wf);
            const v = mapped[mapped.length - 1];
            nlByStepIndex.set(index, v);
            return v;
          } catch { return undefined; }
        };
        emit({
          type: 'scenario-start', runId, scenario: def.name, device: device.name, feature: def.feature,
          steps: wf ? wf.nlSteps.map((n) => n.text) : [], attempt,
        });
        let timedOut = false;
        let videoPath: string | undefined;
        let videoChunks: import('./types.ts').VideoChunkInfo[] | undefined;
        let videoPlaylist: string | undefined;
        try {
          const steps = await withTimeout(
            (async () => {
              await engine.start({ device, app, noReset });
              return runScenario(def, engine, deviceArtifactDir, {
                throwOnError: false,
                trace,
                record,
                recordChunkSec,
                recordTimeLimitSec: recordTimeLimit,
                onVideoSaved: (video, chunks, playlist) => {
                  videoPath = video;
                  videoChunks = chunks;
                  videoPlaylist = playlist;
                },
                onStep: options.onEvent
                  ? (st) => {
                      if (st.phase === 'start') {
                        const nlStep = mapNlForStart(st.index, st.name);
                        emit({ type: 'step-start', runId, scenario: def.name, device: device.name, index: st.index, name: st.name, screenshot: st.screenshot, before: st.screenshot, nlStep });
                      } else {
                        const nlStep = nlByStepIndex.get(st.index);
                        emit({ type: 'step-end', runId, scenario: def.name, device: device.name, index: st.index, step: st.step!, screenshot: st.screenshot, after: st.screenshot, nlStep });
                      }
                    }
                  : undefined,
              });
            })(),
            scenarioTimeoutMs,
            `Scenario "${def.name}"`,
          );
          if (timedOut) continue; // late completion after timeout — ignore
          const failedStep = steps.find((s) => s.status === 'failed');
          if (failedStep?.error && isInfraError(failedStep.error)) isInfraFailure = true;
          const timeline = steps
            .filter((st) => st.videoStartMs !== undefined)
            .map((st) => ({
              name: st.name, status: st.status,
              startMs: st.videoStartMs ?? 0, endMs: st.videoEndMs ?? st.videoStartMs ?? 0,
              durationMs: st.durationMs,
            }));
          lastResult = {
            name: def.name, device: device.name, engine: engine.name,
            status: failedStep ? 'failed' : 'passed', durationMs: Date.now() - start,
            steps, attempts, feature: def.feature,
            ...(videoPath ? { video: videoPath } : {}),
            ...(videoChunks?.length ? { videoChunks } : {}),
            ...(videoPlaylist ? { videoPlaylist } : {}),
            ...((videoPath || videoChunks?.length) ? { timeline } : {}),
          };
          if (failedStep) logError(`  ❌ Failed at "${failedStep.name}": ${failedStep.error}`);
          else log(`  ✅ Passed (${steps.length} steps)`);
        } catch (error) {
          isInfraFailure = true;
          const stepFailure = error instanceof Error ? error.message : String(error);
          if (stepFailure.includes('timed out after')) {
            timedOut = true;
            await engine.stop().catch(() => {});
          }
          lastResult = {
            name: def.name, device: device.name, engine: engine.name,
            status: 'failed', durationMs: Date.now() - start,
            steps: [{ name: 'Scenario setup failed', status: 'failed', durationMs: 0, error: stepFailure }],
            attempts, feature: def.feature,
          };
          logError(`  ❌ Failed: ${stepFailure}`);
        } finally {
          await engine.stop().catch(() => {});
        }
        if (lastResult.status === 'passed') break;
        const shouldRetry = retryOn === 'all' || (retryOn === 'infra' && isInfraFailure);
        if (!shouldRetry || attempt === retry) break;
      }
      if (lastResult && recordMode === 'on-failure' && lastResult.status === 'passed' && (lastResult.video || lastResult.videoChunks?.length)) {
        const fs = await import('node:fs');
        try {
          if (lastResult.video) fs.rmSync(lastResult.video, { force: true });
          for (const c of lastResult.videoChunks ?? []) fs.rmSync(c.path, { force: true });
          if (lastResult.videoPlaylist) fs.rmSync(lastResult.videoPlaylist, { force: true });
        } catch { /* ignore */ }
        delete lastResult.video;
        delete lastResult.videoChunks;
        delete lastResult.videoPlaylist;
        delete lastResult.timeline;
      }
      if (lastResult) {
        out.push(lastResult);
        emit({ type: 'scenario-end', runId, scenario: def.name, device: device.name, result: lastResult });
      }
    }
    return out;
  };

  const buckets = shardScenarios(scenarioDefs, deviceNames, repeatMode);
  const workerResults = await Promise.all(
    deviceNames.map((name, i) => runWorker(name, buckets[i])),
  );
  const results = workerResults.flat();

  const junit = writeJUnit(results, artifactDir);
  const html = writeHtml(results, artifactDir);
  const json = writeJson(results, artifactDir);
  const timeline = writeTimeline(results, artifactDir);
  const failed = results.filter((r) => r.status === 'failed').length;
  log(`\nRun ID: ${runId}`);
  log(`Reports: ${junit}\n         ${html}\n         ${json}${timeline ? `\n         ${timeline}` : ''}`);
  log(`\nTotal: ${results.length} scenarios, ${failed} failed`);
  await runAfterAll({
    ...hookBase,
    results,
    summary: { total: results.length, passed: results.length - failed, failed },
  });
  emit({
    type: 'run-end', runId,
    summary: { total: results.length, passed: results.length - failed, failed },
    results,
    report: { html, json, junit },
  });
  return {
    runId, artifactDir, results,
    summary: { total: results.length, passed: results.length - failed, failed },
    report: { html, json, junit, ...(timeline ? { timeline } : {}) },
    started: true,
  };
}

export interface ScenarioFilter {
  appKey: string;
  featureFilter?: string;
  tagFilter?: string;
  nameFilter?: string;
}

/** Filter loaded scenarios by app key, feature, tag and name substring. */
export function filterScenarios<T extends { app?: string; feature?: string; tags?: string[]; name: string }>(
  scenarios: T[],
  filter: ScenarioFilter,
): T[] {
  return scenarios.filter((s) => {
    if (s.app && s.app !== filter.appKey) return false;
    if (filter.featureFilter && s.feature !== filter.featureFilter) return false;
    if (filter.tagFilter && !(s.tags ?? []).includes(filter.tagFilter)) return false;
    if (filter.nameFilter && !s.name.toLowerCase().includes(filter.nameFilter.toLowerCase())) return false;
    return true;
  });
}

/**
 * Split scenarios across devices.
 *  - repeatPerDevice: every scenario goes to every device (compatibility matrix)
 *  - otherwise: round-robin sharding — each scenario runs exactly once
 */
export function shardScenarios<T>(scenarios: T[], deviceNames: string[], repeatPerDevice: boolean): T[][] {
  const buckets: T[][] = deviceNames.map(() => (repeatPerDevice ? [...scenarios] : []));
  if (!repeatPerDevice && deviceNames.length > 0) {
    scenarios.forEach((s, i) => buckets[i % deviceNames.length].push(s));
  }
  return buckets;
}
