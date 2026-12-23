#!/usr/bin/env node
/**
 * appium-start.mjs — start the local Appium 4 server with sensible defaults.
 *
 * Usage:
 *   npm run appium:start -- --port 4723 --drivers uiautomator2,xcuitest
 *
 * - Uses the project-local Appium 4 binary (node_modules/.bin/appium)
 * - If ~/.cache is not writable, redirects HOME/APPIUM_HOME to .appium-home/
 * - Optionally installs drivers before starting
 */
import { spawnSync, spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const port = arg('port', process.env.APPIUM_PORT ?? '4723');
const address = arg('address', '127.0.0.1');
const drivers = (arg('drivers', '') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const appiumBin = resolve(root, 'node_modules', '.bin', 'appium');

if (!existsSync(appiumBin)) {
  console.error('Appium 4 is not installed locally. Run: npm install');
  process.exit(1);
}

// Ensure a writable HOME/APPIUM_HOME for environments where ~/.cache is restricted
const localHome = resolve(root, '.appium-home');
let env = { ...process.env };
let cacheWritable = false;
try {
  const cacheDir = resolve(process.env.HOME ?? '', '.cache');
  accessSync(cacheDir, constants.W_OK);
  cacheWritable = true;
} catch {
  cacheWritable = false;
}
if (!cacheWritable) {
  mkdirSync(resolve(localHome, '.cache'), { recursive: true });
  env = { ...env, HOME: localHome, APPIUM_HOME: localHome };
  console.log('Using project-local Appium home:', localHome);
}

for (const driver of drivers) {
  console.log('Installing driver:', driver);
  const r = spawnSync(appiumBin, ['driver', 'install', driver], { stdio: 'inherit', env });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

console.log(`Starting Appium 4 on http://${address}:${port}`);
const child = spawn(appiumBin, ['--base-path', '/', '--address', address, '--port', port], {
  stdio: 'inherit',
  env,
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => child.kill(sig));
}
child.on('exit', (code) => process.exit(code ?? 0));
