#!/usr/bin/env node
/**
 * appium-start.mjs — start the local Appium 4 server with sensible defaults.
 *
 * Usage:
 *   npm run appium:start -- --port 4723 --drivers uiautomator2,xcuitest
 *   npm run appium:start -- --plugins recorder        # enable action recording (npm run record)
 *
 * - Uses the project-local Appium 4 binary (node_modules/.bin/appium)
 * - If ~/.cache is not writable, redirects HOME/APPIUM_HOME to appium-home/ (no dot prefix!)
 * - Optionally installs drivers before starting
 * - Optionally installs/starts Appium plugins (e.g. the recorder plugin)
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
const plugins = (arg('plugins', '') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const appiumBin = resolve(root, 'node_modules', '.bin', 'appium');

if (!existsSync(appiumBin)) {
  console.error('Appium 4 is not installed locally. Run: npm install');
  process.exit(1);
}

// Ensure a writable HOME/APPIUM_HOME for environments where ~/.cache is restricted.
// NOTE: the folder must NOT start with a dot — Express' `send` (used by the Appium
// recorder plugin to serve its recordings page) refuses paths with dot-prefixed
// segments, which would make the recorder page return 404.
const localHome = resolve(root, 'appium-home');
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

// Plugins (e.g. the recorder plugin used by `npm run record`)
for (const plugin of plugins) {
  const pkg = plugin === 'recorder' ? 'appium-recorder-plugin' : plugin;
  console.log('Installing plugin:', pkg);
  const r = spawnSync(appiumBin, ['plugin', 'install', '--source=npm', pkg], { stdio: 'inherit', env });
  if (r.status !== 0) {
    console.error(`\nCould not install the plugin "${pkg}".`);
    console.error('The server starts without it; `npm run record` will report it as unavailable.');
  }
}

const serverArgs = ['--base-path', '/', '--address', address, '--port', port];
if (plugins.length > 0) {
  serverArgs.push('--use-plugins', plugins.map((p) => (p === 'recorder' ? 'recorder' : p)).join(','));
}
// Forward any plugin-specific flags, e.g. --plugin-recorder-ui, --plugin-recorder-mode=all
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--plugin-')) {
    serverArgs.push(a);
    // boolean flags have no value; valued flags take the next argument
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      serverArgs.push(next);
      i++;
    }
  }
}

console.log(`Starting Appium 4 on http://${address}:${port}`);
const child = spawn(appiumBin, serverArgs, {
  stdio: 'inherit',
  env,
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => child.kill(sig));
}
child.on('exit', (code) => process.exit(code ?? 0));
