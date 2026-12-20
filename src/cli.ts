/**
 * CLI entry point:
 *   npx tsx src/cli.ts run --app lexue --device android-phone --engine appium
 *   npx tsx src/cli.ts doctor
 */
import { mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadApps, loadDevices } from '../config/index.js';
import { getScenarios, runScenario } from './scenario.js';
import { createEngine, engines } from './engines/Engine.js';
import { writeHtml, writeJUnit } from './report.js';
import type { ScenarioResult } from './types.js';

const apps = loadApps();
const devices = loadDevices();

// Auto-load every .spec.ts under scenarios/ (new scenarios need no CLI change)
const scenarioDir = resolve(process.cwd(), 'scenarios');
const specFiles = readdirSync(scenarioDir).filter((f) => f.endsWith('.spec.ts'));
for (const file of specFiles) {
  await import(resolve(scenarioDir, file));
}

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'run';

  if (command === 'doctor') {
    console.log('Environment check:');
    console.log('  Node:', process.version, '(>= 20.19 required for Appium 4)');
    console.log('  Appium:', process.env.APPIUM_HOST ?? '127.0.0.1',
      ':' + (process.env.APPIUM_PORT ?? 4723));
    console.log('  Registered apps:', Object.keys(apps).join(', '));
    console.log('  Registered devices:', Object.keys(devices).join(', '));
    console.log('  Registered engines:', Object.keys(engines).join(', '));
    return;
  }

  if (command !== 'run') {
    console.error(`Unknown command ${command}. Available: run / doctor`);
    process.exitCode = 2;
    return;
  }

  const appKey = arg('app')!;
  const deviceName = arg('device', 'ios-sim')!;
  const engineName = arg('engine', 'appium')!;
  const app = appKey ? apps[appKey] : undefined;
  const device = devices[deviceName];
  if (!appKey) {
    console.error(`Specify the app under test with --app. Available: ${Object.keys(apps).join(', ')}`);
    process.exitCode = 2;
    return;
  }
  if (!app) {
    console.error(`Unregistered app "${appKey}". Available: ${Object.keys(apps).join(', ')}`);
    process.exitCode = 2;
    return;
  }
  if (!device) {
    console.error(`Unregistered device "${deviceName}". Available: ${Object.keys(devices).join(', ')}`);
    process.exitCode = 2;
    return;
  }

  const artifactDir = resolve(process.cwd(), `artifacts/${appKey}/${deviceName}`);
  mkdirSync(artifactDir, { recursive: true });

  const results: ScenarioResult[] = [];
  // Only run scenarios belonging to this app (scenarios without `app` are generic and always run)
  const scenarioDefs = getScenarios().filter((s) => !s.app || s.app === appKey);
  if (scenarioDefs.length === 0) {
    console.warn(`No scenario matches app "${appKey}" (a scenario needs app: '${appKey}' or no app field)`);
  }

  for (const def of scenarioDefs) {
    const engine = createEngine(def.engine ?? engineName);
    const start = Date.now();
    console.log(`\n▶ ${def.name} [${app.name} / ${engine.name} / ${device.name}]`);
    try {
      await engine.start({ device, app });
      const steps = await runScenario(def, engine, artifactDir);
      results.push({
        name: def.name,
        device: device.name,
        engine: engine.name,
        status: 'passed',
        durationMs: Date.now() - start,
        steps,
      });
      console.log(`  ✅ Passed (${steps.length} steps)`);
    } catch (error) {
      const stepFailure = error instanceof Error ? error.message : String(error);
      results.push({
        name: def.name,
        device: device.name,
        engine: engine.name,
        status: 'failed',
        durationMs: Date.now() - start,
        steps: [{ name: 'Scenario failed', status: 'failed', durationMs: 0, error: stepFailure }],
      });
      console.error(`  ❌ Failed: ${stepFailure}`);
    } finally {
      await engine.stop().catch(() => {});
    }
  }

  const junit = writeJUnit(results, artifactDir);
  const html = writeHtml(results, artifactDir);
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log(`\nReports: ${junit}\n         ${html}`);
  console.log(`\nTotal: ${results.length} scenarios, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

await main();
