/**
 * CLI entry point:
 *   npx tsx src/cli.ts run --app <app-key> --device android-phone --engine appium
 *   npx tsx src/cli.ts doctor
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { runAfterAll, runBeforeAll } from './hooks.ts';
import { relative, resolve, sep } from 'node:path';
import { hasProject, loadApps, loadDevices, projectRoot, requireProject } from './config.ts';
import { applyFeatureToLastRegistered, getScenarios, runScenario } from './scenario.ts';
import { createEngine, engines } from './engines/Engine.ts';
import { writeHtml, writeJson, writeJUnit, writeTimeline } from './report.ts';
import type { RecordedAction, ScenarioResult } from './types.ts';

// Load config lazily so `doctor` works even before the user registers an app.
let apps: ReturnType<typeof loadApps> = {};
let devices: ReturnType<typeof loadDevices> = {};
function ensureConfig(): void {
  apps = loadApps();
  devices = loadDevices();
}

/** Recursively collect .spec.ts files under scenarios/<feature>/... */
function collectSpecFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSpecFiles(full));
    } else if (entry.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

// Auto-load every .spec.ts recursively from the app project's scenarios/ folder.
// When no project is configured (e.g. running `doctor` before `init`), skip loading.
const scenarioDir = resolve(projectRoot(), 'scenarios');
if (existsSync(scenarioDir)) {
  const specFiles = collectSpecFiles(scenarioDir);
  for (const file of specFiles) {
    const rel = relative(scenarioDir, file);
    const parts = rel.split(sep);
    parts.pop(); // drop the filename
    const feature = parts.join('/') || 'general';
    const before = getScenarios().length;
    await import(file);
    applyFeatureToLastRegistered(before, feature);
  }
  // Optional global hooks file: scenarios/hooks.ts
  const hooksFile = resolve(scenarioDir, 'hooks.ts');
  if (existsSync(hooksFile)) await import(hooksFile);
}

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'run';
  const quiet = process.argv.includes('--quiet');
  const verbose = process.argv.includes('--verbose');
  if (quiet) {
    process.env.E2E_QUIET = '1';
    console.log = () => {}; // suppress info output; errors still go to console.error
  }
  if (verbose) process.env.E2E_VERBOSE = '1';

  if (command === 'doctor') {
    console.log('Environment check:');
    console.log('  Node:', process.version, '(>= 20.19 required for Appium 4)');
    console.log('  Appium:', process.env.APPIUM_HOST ?? '127.0.0.1',
      ':' + (process.env.APPIUM_PORT ?? 4723));
    console.log('  Project root:', projectRoot(), hasProject() ? '' : '(no project — run: npm run init -- --dir ./my-app-tests --app myapp)');
    console.log('  Registered engines:', Object.keys(engines).join(', '));
    if (hasProject()) {
      try {
        const { ApiClient } = await import('./api.ts');
        const eps = new ApiClient().listEndpoints();
        console.log('  API endpoints:', eps.length ? eps.join(', ') : '(none; copy config/api.example.json)');
      } catch (e) {
        console.log('  API config:', e instanceof Error ? e.message : String(e));
      }
    }
    if (hasProject()) try {
      apps = loadApps();
      devices = loadDevices();
      console.log('  Registered apps:', Object.keys(apps).join(', '));
      console.log('  Registered devices:', Object.keys(devices).join(', '));
      const { checkDevices } = await import('./device-health.ts');
      const health = checkDevices(Object.values(devices));
      const bad = health.filter((h) => !h.ok);
      if (bad.length > 0) {
        console.log('  Device health issues:');
        for (const h of bad) console.log(`    ⚠️ ${h.name}: ${h.reason}`);
      } else {
        console.log('  Device health: all pinned Android devices online');
      }
    } catch (e) {
      console.log('  Config:', e instanceof Error ? e.message : String(e));
    }
    return;
  }

  if (command === 'discover') {
    requireProject();
    ensureConfig();
    // Discover live UI elements and their properties from a real device.
    //   npm run discover -- --platform android [--device android-phone] [--match "login button"]
    const platform = (arg('platform', 'android') as string).toLowerCase() as 'android' | 'ios';
    const query = arg('match');
    const deviceName = arg('device', platform === 'ios' ? 'ios-phone' : 'android-phone')!;
    const appKey = arg('app', Object.keys(apps)[0])!;
    const serial = arg('serial', process.env.ANDROID_SERIAL);
    const device = devices[deviceName];
    const app = apps[appKey];
    if (!device || device.platform !== platform) {
      console.error(`Device "${deviceName}" not found or platform mismatch (need ${platform}).`);
      process.exitCode = 2;
      return;
    }
    let elements;
    if (platform === 'android') {
      // --serial sets the real ADB serial; otherwise ADB auto-detects the connected device
      const { discoverAndroid } = await import('./discovery.ts');
      elements = discoverAndroid(serial);
    } else {
      if (!app) {
        console.error(`App "${appKey}" not found for iOS discovery.`);
        process.exitCode = 2;
        return;
      }
      const { discoverIos } = await import('./discovery.ts');
      elements = await discoverIos(device, app);
    }
    const { matchElements, formatElements } = await import('./discovery.ts');
    const shown = query ? matchElements(elements, query) : elements;
    console.log(`Discovered ${elements.length} elements${query ? `, ${shown.length} match "${query}"` : ''}:\n`);
    console.log(formatElements(shown));

    // --generate: compare the live page with the existing locator file.
    //   default  → show a plan (adds/changes/removals + impacted scenarios), do NOT write
    //   --write  → apply: append new entries, keep existing entries (backup .bak)
    if (process.argv.includes('--generate')) {
      const page = arg('page') ?? 'page';
      const write = process.argv.includes('--write');
      const {
        buildLocators, planLocatorUpdate, applyLocatorPlan, formatLocatorPlan,
      } = await import('./locator-generator.ts');
      const candidates = buildLocators(query ? shown : elements);
      const plan = await planLocatorUpdate(page, candidates);
      console.log(`\n${formatLocatorPlan(plan)}`);
      if (write) {
        const result = applyLocatorPlan(plan);
        console.log(`\n✅ Applied to ${result.path} (added ${result.added.length} new element(s), total ${result.total})`);
        if (result.backupPath) console.log(`   backup: ${result.backupPath}`);
        console.log('   Review aliases/names as needed; run `npm run locators` to verify.');
      } else {
        console.log('\nNothing written. Review the plan above, then re-run with --write to apply.');
        console.log('Changed entries are NOT auto-overwritten — edit them manually after review if needed.');
      }
    }
    return;
  }

  if (command === 'record') {
    requireProject();
    ensureConfig();
    // Record a flow by tapping it: every action goes through Appium, so the Appium
    // recorder plugin captures a structured action trace we can turn into a test script.
    //   npm run record -- --app myapp --device phone-1 --page login
    const platform = (arg('platform', 'android') as string).toLowerCase() as 'android' | 'ios';
    const deviceName = arg('device', platform === 'ios' ? 'ios-phone' : 'android-phone')!;
    const appKey = arg('app', Object.keys(apps)[0])!;
    const device = devices[deviceName];
    const app = apps[appKey];
    if (!device || device.platform !== platform) {
      console.error(`Device "${deviceName}" not found or platform mismatch (need ${platform}).`);
      process.exitCode = 2;
      return;
    }
    if (!app) {
      console.error(`App "${appKey}" not found in config/apps.json.`);
      process.exitCode = 2;
      return;
    }
    const page = arg('page') ?? 'recorded';
    const scenarioName = arg('name') ?? `Recorded ${page}`;
    const feature = arg('feature') ?? `${appKey}/${page}`;
    const tags = (arg('tags') ?? 'recorded').split(',').map((t) => t.trim()).filter(Boolean);

    const { createEngine } = await import('./engines/Engine.ts');
    const engine = createEngine('appium');
    const { RecordServer } = await import('./record-server.ts');
    const { isRecorderAvailable } = await import('./recorder.ts');

    await engine.start({ device, app, noReset: !process.argv.includes('--reset') });
    let stopped = false;
    try {
      const client = (engine as { getClient?: () => unknown }).getClient?.() as
        | Parameters<typeof isRecorderAvailable>[0]
        | undefined;
      if (!client) throw new Error('The engine does not expose a WebDriver client.');
      if (!(await isRecorderAvailable(client))) {
        console.error('The Appium recorder plugin is not available on the running server.');
        console.error('  Install it:  npm run appium:install:recorder');
        console.error('  Then start Appium with: npm run appium:start -- --plugins recorder');
        process.exitCode = 3;
        return;
      }
      // Start the recording once (the engine delegates to the same plugin client)
      await engine.startActionRecording!();

      const server = new RecordServer({
        client,
        onStop: () => { stopped = true; },
      });
      const url = await server.start();
      console.log(`\n🎥 Recording started automatically — open: ${url}`);
      console.log('   Click the numbered green boxes OR the action buttons on the right to perform the flow.');
      console.log('   Recording is already active — watch "Actions recorded" increase.');
      console.log('   Press "Stop & generate" in the page, or Ctrl+C here, to finish.\n');
      // Open the recorder page in the default browser (macOS / Linux / Windows); never fail the run
      if (!process.argv.includes('--no-open')) {
        const { spawnSync } = await import('node:child_process');
        const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
        const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
        try { spawnSync(opener, args, { stdio: 'ignore' }); } catch { /* ignore */ }
      }

      // Wait until the UI asks to stop (or the user interrupts)
      await new Promise<void>((resolve) => {
        const finish = () => { stopped = true; clearInterval(timer); resolve(); };
        const timer = setInterval(() => { if (stopped) { clearInterval(timer); resolve(); } }, 300);
        process.on('SIGINT', finish);
        process.on('SIGTERM', finish);
      });
      await server.close();

      // Stop the plugin recording — this is what returns the captured steps
      let steps: RecordedAction[] = [];
      try {
        steps = await engine.stopActionRecording!();
      } catch (error) {
        console.error('Could not read the recording:', error instanceof Error ? error.message : String(error));
      }
      const { convertRecording, renderNlMarkdown } = await import('./recorder-steps.ts');
      const conversion = convertRecording(steps);
      if (conversion.steps.length === 0) {
        console.error('No actions were recorded — nothing to generate.');
        console.error('  Did you tap an element in the recorder page before stopping?');
        console.error('  The recorder page is at the URL printed above; click the numbered buttons there.');
        console.error('  You can also check the plugin page: http://' + (process.env.APPIUM_HOST ?? '127.0.0.1') + ':' + (process.env.APPIUM_PORT ?? 4723) + '/recorder/');
        process.exitCode = 1;
        return;
      }

      // 1) Locators (merged safely through the existing plan/apply flow)
      const { planLocatorUpdate, applyLocatorPlan, formatLocatorPlan } = await import('./locator-generator.ts');
      const plan = await planLocatorUpdate(page, conversion.locators);
      console.log(`\n${formatLocatorPlan(plan)}`);
      const applied = applyLocatorPlan(plan);
      console.log(`   locators: ${applied.path}`);

      // 2) The natural-language spec (bindings are confirmed {{logicalName}} references)
      const scenarioDir = resolve(projectRoot(), 'scenarios', feature);
      mkdirSync(scenarioDir, { recursive: true });
      const nlPath = resolve(scenarioDir, `${page}.nl.md`);
      writeFileSync(nlPath, renderNlMarkdown(scenarioName, appKey, tags, conversion));

      // 3) The test script (through the same confirmed-binding pipeline as gen:scenarios)
      const { parseNlSpec, generateScenarioCode } = await import('./nl-scenario.ts');
      const spec = parseNlSpec(readFileSync(nlPath, 'utf-8'), scenarioName);
      const { frameworkSpecifier } = await import('./config.ts');
      const { code, unresolved } = generateScenarioCode(
        spec, conversion.locators, frameworkSpecifier(nlPath, 'scenario.ts'), {},
      );
      const specPath = resolve(scenarioDir, `${page}-generated.spec.ts`);
      writeFileSync(specPath, code);
      console.log(`   NL spec:  ${nlPath}`);
      console.log(`   script:   ${specPath}`);
      if (unresolved.length > 0) {
        console.warn(`\n⚠️ ${unresolved.length} step(s) could not be bound automatically — review the generated script.`);
      }
      console.log('\nNext: npm run test:android -- --app ' + appKey + ' --feature ' + feature);
    } finally {
      await engine.stop().catch(() => {});
    }
    return;
  }

  if (command === 'api') {
    // Standalone API call: npm run api -- --endpoint backend.health [--body '{"x":1}']
    const { ApiClient } = await import('./api.ts');
    const client = new ApiClient();
    const endpoint = arg('endpoint');
    if (!endpoint) {
      console.log('Configured API endpoints:', client.listEndpoints().join(', ') || '(none)');
      process.exitCode = 2;
      return;
    }
    const params: Record<string, string> = {};
    // Collect --param key=value pairs
    for (let i = 2; i < process.argv.length - 1; i++) {
      if (process.argv[i] === '--param') {
        const kv = process.argv[i + 1].split('=');
        if (kv.length >= 2) params[kv[0]] = kv.slice(1).join('=');
      }
    }
    const bodyRaw = arg('body');
    let body: unknown;
    if (bodyRaw) {
      try { body = JSON.parse(bodyRaw); } catch { body = bodyRaw; }
    }
    const method = arg('method') as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | undefined;
    const options = { params, ...(body !== undefined ? { body } : {}), ...(method ? { method } : {}) };
    const res = await client.call(endpoint, options);
    console.log(`Status: ${res.status}`);
    console.log(typeof res.data === 'string' ? res.data : JSON.stringify(res.data, null, 2));
    return;
  }

  if (command === 'locators') {
    requireProject();
    const { loadLocators } = await import('./locators.ts');
    const { registry, locatorPage } = await loadLocators();
    const byPage = new Map<string, string[]>();
    for (const [name, loc] of Object.entries(registry)) {
      const page = locatorPage[name] ?? 'unknown';
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page)!.push(`${name} — ${loc.description ?? ''} [${loc.strategies.map((s: { kind: string }) => s.kind).join(',')}]`);
    }
    console.log(`Locators (${Object.keys(registry).length}) by page:`);
    for (const [page, names] of [...byPage.entries()].sort()) {
      console.log(`\n  ${page}/`);
      for (const n of names) console.log(`    - ${n}`);
    }
    console.log('\nAdd a page: create <app-project>/locators/<page>.ts (auto-loaded; no index edit).');
    return;
  }

  if (command === 'validate:locators' || command === 'validate-locators') {
    // Validate the app project's locators/ without a device or Appium.
    //   npm run validate:locators            # fail on any problem (CI / pre-commit)
    //   npm run validate:locators -- --json  # machine-readable
    requireProject();
    const { validateLocators, formatValidationReport, isValid } = await import('./locator-validate.ts');

    // --install-hook: add a pre-commit hook to the APP project's git repo
    if (process.argv.includes('--install-hook')) {
      const { existsSync, mkdirSync, writeFileSync, chmodSync } = await import('node:fs');
      const gitDir = resolve(projectRoot(), '.git');
      if (!existsSync(gitDir)) {
        console.error(`No git repository in the app test project (${projectRoot()}).`);
        console.error('Run `git init` in the app test project first, or use validate:locators in CI instead.');
        process.exitCode = 1;
        return;
      }
      // Respect core.hooksPath when it is configured (a shared hook directory would
      // otherwise silently ignore .git/hooks/pre-commit).
      const { execFileSync } = await import('node:child_process');
      let hooksDir = resolve(gitDir, 'hooks');
      try {
        const configured = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
          cwd: projectRoot(), encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        if (configured) hooksDir = resolve(projectRoot(), configured);
      } catch { /* not configured → default .git/hooks */ }
      mkdirSync(hooksDir, { recursive: true });
      const frameworkRoot = resolve(import.meta.dirname, '..');
      const block = `# rn-e2e: reject commits that introduce duplicate / invalid locators
cd "${frameworkRoot}" && E2E_ROOT="${projectRoot()}" npx tsx src/cli.ts validate:locators
`;
      const hookPath = resolve(hooksDir, 'pre-commit');
      const marker = '# rn-e2e: reject commits';
      if (existsSync(hookPath)) {
        const existing = (await import('node:fs')).readFileSync(hookPath, 'utf-8');
        if (existing.includes(marker)) {
          console.log(`Pre-commit locator validation hook already installed: ${hookPath}`);
          return;
        }
        // Append to an existing hook without clobbering it
        writeFileSync(hookPath, existing.replace(/\s*$/, '\n') + '\n' + block);
        chmodSync(hookPath, 0o755);
        console.log(`Appended locator validation to the existing pre-commit hook: ${hookPath}`);
        return;
      }
      writeFileSync(hookPath, '#!/bin/sh\n' + block);
      chmodSync(hookPath, 0o755);
      console.log(`Installed pre-commit locator validation hook: ${hookPath}`);
      if (hooksDir !== resolve(gitDir, 'hooks')) {
        console.log('Note: using the core.hooksPath directory configured for git.');
      }
      return;
    }

    const result = await validateLocators();
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      for (const line of formatValidationReport(result)) console.log(line);
      console.log(`\nLocators directory: ${resolve(projectRoot(), 'locators')}`);
    }
    if (!isValid(result)) process.exitCode = 1;
    return;
  }

  if (command === 'list') {
    requireProject();
    ensureConfig();
    const all = getScenarios();
    const byFeature = new Map<string, string[]>();
    for (const s of all) {
      const f = s.feature ?? 'general';
      if (!byFeature.has(f)) byFeature.set(f, []);
      byFeature.get(f)!.push(`${s.name}${s.tags?.length ? ` [${s.tags.join(',')}]` : ''}${s.app ? ` (app:${s.app})` : ''}`);
    }
    console.log(`Scenarios (${all.length}) by feature:`);
    for (const [feature, names] of [...byFeature.entries()].sort()) {
      console.log(`\n  ${feature}/`);
      for (const n of names) console.log(`    - ${n}`);
    }
    return;
  }

  if (command !== 'run') {
    console.error(`Unknown command ${command}. Available: run / list / doctor`);
    process.exitCode = 2;
    return;
  }

  requireProject();
  ensureConfig();
  const { loadLocators } = await import('./locators.ts');
  await loadLocators();
  const appKey = arg('app')!;
  const engineName = arg('engine', 'appium')!;
  const featureFilter = arg('feature');
  const tagFilter = arg('tag');
  const nameFilter = arg('filter');
  const retry = Math.max(0, Number(arg('retry', '0') ?? 0));
  const retryOn = (arg('retry-on', 'infra') ?? 'infra') as 'infra' | 'all';
  const scenarioTimeoutMs = Number(arg('timeout', '0') ?? 0);
  const trace = process.argv.includes('--trace');
  // --record [all|on-failure] (default off). --record without value => all
  const recordFlagIdx = process.argv.indexOf('--record');
  let recordMode: 'all' | 'on-failure' | 'off' = 'off';
  if (recordFlagIdx >= 0) {
    const next = process.argv[recordFlagIdx + 1];
    recordMode = next === 'on-failure' ? 'on-failure' : 'all';
  }
  const record = recordMode !== 'off';
  // Chunk length (default 150s, safely below the 180s Android screenrecord cap; allows stop/start overhead).
  const recordChunkSec = Math.max(3, Math.min(150, Number(arg('record-chunk', '150') ?? 150)));
  const recordTimeLimit = Math.max(0, Number(arg('record-time-limit', '0') ?? 0));
  const noReset = !process.argv.includes('--reset');
  const dryRun = process.argv.includes('--dry-run');
  const skipUnavailable = process.argv.includes('--skip-unavailable');

  // Collect repeated --device values, or --shards N to pick N devices from config.
  const deviceArgs: string[] = [];
  for (let i = 2; i < process.argv.length - 1; i++) {
    if (process.argv[i] === '--device') deviceArgs.push(process.argv[i + 1]);
  }
  const shards = Number(arg('shards', '0') ?? 0);
  let deviceNames: string[];
  if (deviceArgs.length > 0) {
    deviceNames = deviceArgs;
  } else if (shards > 0) {
    // Only shard devices matching the requested platform (default android)
    const platform = arg('platform', 'android') as 'ios' | 'android';
    deviceNames = Object.values(devices)
      .filter((d) => d.platform === platform)
      .slice(0, shards)
      .map((d) => d.name);
    if (deviceNames.length === 0) {
      console.error(`No ${platform} devices registered in config/devices.json for --shards.`);
      process.exitCode = 2;
      return;
    }
  } else {
    const platform = arg('platform') as 'ios' | 'android' | undefined;
    const fallback = platform
      ? Object.values(devices).find((d) => d.platform === platform)?.name
      : Object.keys(devices)[0];
    deviceNames = [arg('device', fallback ?? 'ios-sim')!];
  }

  const missing = deviceNames.filter((d) => !devices[d]);
  if (missing.length > 0) {
    console.error(`Unregistered device(s): ${missing.join(', ')}. Available: ${Object.keys(devices).join(', ')}`);
    process.exitCode = 2;
    return;
  }

  // Guard against two logical devices pointing to the same physical serial/UDID
  const physicalIds = deviceNames.map((n) => {
    const d = devices[n];
    return d.serial ?? (d.platform === 'ios' ? d.udid : undefined);
  }).filter(Boolean);
  const dupes = physicalIds.filter((id, i) => physicalIds.indexOf(id) !== i);
  if (dupes.length > 0) {
    console.error(`Duplicate physical device pin detected: ${dupes.join(', ')}. Each worker must target a distinct phone.`);
    process.exitCode = 2;
    return;
  }

  const app = appKey ? apps[appKey] : undefined;
  if (!appKey || !app) {
    console.error(`Specify a registered app with --app. Available: ${Object.keys(apps).join(', ')}`);
    process.exitCode = 2;
    return;
  }

  // Filter scenarios by app, feature, tag, and name substring
  const scenarioDefs = getScenarios().filter((s) => {
    if (s.app && s.app !== appKey) return false;
    if (featureFilter && s.feature !== featureFilter) return false;
    if (tagFilter && !(s.tags ?? []).includes(tagFilter)) return false;
    if (nameFilter && !s.name.toLowerCase().includes(nameFilter.toLowerCase())) return false;
    return true;
  });

  if (dryRun) {
    const repeatPerDevice = process.argv.includes('--repeat-per-device');
    const totalRuns = repeatPerDevice ? scenarioDefs.length * deviceNames.length : scenarioDefs.length;
    console.log(`Dry run: ${scenarioDefs.length} scenario(s) × ${deviceNames.length} device(s) = ${totalRuns} run(s) [${repeatPerDevice ? 'repeat-per-device' : 'sharded'}]`);
    console.log(`  Devices: ${deviceNames.join(', ')}`);
    for (const s of scenarioDefs) console.log(`  • ${s.feature ? `[${s.feature}] ` : ''}${s.name}`);
    return;
  }

  // Device health preflight (phone farm) — skipped for --dry-run
  const { checkDevices } = await import('./device-health.ts');
  const health = checkDevices(deviceNames.map((n) => devices[n]));
  const unhealthy = health.filter((h) => !h.ok);
  if (unhealthy.length > 0) {
    for (const h of unhealthy) console.warn(`⚠️ Device "${h.name}": ${h.reason}`);
    if (skipUnavailable) {
      deviceNames = health.filter((h) => h.ok).map((h) => h.name);
      if (deviceNames.length === 0) {
        console.error('No healthy devices left to run on.');
        process.exitCode = 1;
        return;
      }
      console.log(`Continuing with healthy devices: ${deviceNames.join(', ')}`);
    } else {
      console.error('Preflight failed. Fix the device(s) or pass --skip-unavailable to quarantine them.');
      process.exitCode = 1;
      return;
    }
  }

  const runId = arg('run-id') ?? `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const artifactDir = resolve(projectRoot(), `artifacts/${appKey}/${runId}`);
  mkdirSync(artifactDir, { recursive: true });
  const repeatMode = process.argv.includes('--repeat-per-device');
  const plannedRuns = repeatMode ? scenarioDefs.length * deviceNames.length : scenarioDefs.length;
  console.log(`Run ID: ${runId} · App: ${app.name} · Devices: ${deviceNames.join(', ')} · ${scenarioDefs.length} scenario(s) × ${deviceNames.length} device(s) = ${plannedRuns} run(s) [${repeatMode ? 'repeat-per-device' : 'sharded'}]`);

  const hookBase = { appKey, runId, artifactDir, devices: deviceNames };
  try {
    await runBeforeAll(hookBase);
  } catch (error) {
    console.error(`❌ beforeAll hook failed: ${error instanceof Error ? error.message : String(error)}`);
    const junit = writeJUnit([], artifactDir);
    const html = writeHtml([], artifactDir);
    const json = writeJson([], artifactDir);
    console.log(`Reports: ${junit}\n         ${html}\n         ${json}`);
    await runAfterAll({ ...hookBase, results: [], summary: { total: 0, passed: 0, failed: 0 } });
    process.exitCode = 1;
    return;
  }

  /** Detect transient device/session/connection errors that should be retried as infra. */
  const isInfraError = (text: string): boolean =>
    /invalid session id|session is either terminated|ECONNREFUSED|ETIMEDOUT|socket hang up|disconnected|device offline|timed out after/i.test(text);

  /** Reject with a clear error if an operation exceeds the configured timeout. */
  const withTimeout = async <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    if (ms <= 0) return promise;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  /** Run a subset of scenarios assigned to one device (worker). */
  const runWorker = async (deviceName: string, assigned: typeof scenarioDefs): Promise<ScenarioResult[]> => {
    const device = devices[deviceName];
    const deviceArtifactDir = resolve(artifactDir, deviceName);
    mkdirSync(deviceArtifactDir, { recursive: true });
    const out: ScenarioResult[] = [];
    for (const def of assigned) {
      const start = Date.now();
      let lastResult: ScenarioResult | undefined;
      let attempts = 0;
      let isInfraFailure = false;
      for (let attempt = 0; attempt <= retry; attempt++) {
        attempts = attempt + 1;
        isInfraFailure = false;
        const engine = createEngine(def.engine ?? engineName);
        const suffix = attempt > 0 ? ` (retry ${attempt}/${retry})` : '';
        console.log(`\n▶ ${def.feature ? `[${def.feature}] ` : ''}${def.name} [${app.name} / ${engine.name} / ${device.name}]${suffix}`);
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
              });
            })(),
            scenarioTimeoutMs,
            `Scenario "${def.name}"`,
          );
          if (timedOut) continue; // late completion after timeout — ignore
          const failedStep = steps.find((s) => s.status === 'failed');
          // A mid-scenario session death / device disconnect is an infra failure, not an assertion failure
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
          if (failedStep) console.error(`  ❌ Failed at "${failedStep.name}": ${failedStep.error}`);
          else console.log(`  ✅ Passed (${steps.length} steps)`);
        } catch (error) {
          isInfraFailure = true;
          const stepFailure = error instanceof Error ? error.message : String(error);
          if (stepFailure.includes('timed out after')) {
            timedOut = true;
            // Release the device immediately instead of waiting for Appium's newCommandTimeout
            await engine.stop().catch(() => {});
          }
          lastResult = {
            name: def.name, device: device.name, engine: engine.name,
            status: 'failed', durationMs: Date.now() - start,
            steps: [{ name: 'Scenario setup failed', status: 'failed', durationMs: 0, error: stepFailure }],
            attempts, feature: def.feature,
          };
          console.error(`  ❌ Failed: ${stepFailure}`);
        } finally {
          await engine.stop().catch(() => {});
        }
        if (lastResult.status === 'passed') break;
        // Smart retry: default only retries setup/infra failures, not assertion failures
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
      if (lastResult) out.push(lastResult);
    }
    return out;
  };

  // Default: round-robin sharding (each scenario runs once, split across devices).
  // --repeat-per-device: every scenario runs on every device (compatibility matrix).
  const repeatPerDevice = process.argv.includes('--repeat-per-device');
  const buckets: (typeof scenarioDefs)[] = deviceNames.map(() =>
    repeatPerDevice ? [...scenarioDefs] : [],
  );
  if (!repeatPerDevice) {
    scenarioDefs.forEach((def, i) => buckets[i % buckets.length].push(def));
  }
  const workerResults = await Promise.all(
    deviceNames.map((name, i) => runWorker(name, buckets[i])),
  );
  const results = workerResults.flat();

  const junit = writeJUnit(results, artifactDir);
  const html = writeHtml(results, artifactDir);
  const json = writeJson(results, artifactDir);
  const timeline = writeTimeline(results, artifactDir);
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log(`\nRun ID: ${runId}`);
  console.log(`Reports: ${junit}\n         ${html}\n         ${json}${timeline ? `\n         ${timeline}` : ''}`);
  console.log(`\nTotal: ${results.length} scenarios, ${failed} failed`);
  await runAfterAll({
    ...hookBase,
    results,
    summary: { total: results.length, passed: results.length - failed, failed },
  });
  if (failed > 0) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
