#!/usr/bin/env node
/**
 * appium-start.mjs — start the local Appium 4 server with sensible defaults.
 *
 * Usage:
 *   npm run appium:start -- --port 4723 --drivers uiautomator2,xcuitest
 *   npm run appium:start -- --plugins recorder --plugin-recorder-ui
 *
 * - Uses the project-local Appium 4 binary (node_modules/.bin/appium)
 * - Always uses the project-local `appium-home/` (no dot prefix!):
 *     * avoids a read-only ~/.cache (EPERM on lock files)
 *     * Express' `send` (used by the Appium recorder plugin's /recorder page)
 *       refuses paths with dot-prefixed segments, which would 404 the page
 * - Installs drivers/plugins only when they are not already installed
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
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

// Always use a project-local, non-dot-prefixed Appium home. See header comment.
const localHome = resolve(root, 'appium-home');
mkdirSync(resolve(localHome, '.cache'), { recursive: true });
const env = { ...process.env, HOME: localHome, APPIUM_HOME: localHome };
console.log('Using Appium home:', localHome);

/** Parse `appium <driver|plugin> list --installed --json` into a name → info map. */
function installedExtensions(type) {
  const r = spawnSync(appiumBin, [type, 'list', '--installed', '--json'], {
    encoding: 'utf-8',
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.status !== 0) return {};
  try {
    return JSON.parse(r.stdout ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/** Map a CLI plugin name to its npm package name. */
const pluginPackage = (p) => (p === 'recorder' ? 'appium-recorder-plugin' : p);

const installedDrivers = drivers.length > 0 ? installedExtensions('driver') : {};
for (const driver of drivers) {
  if (installedDrivers[driver]) {
    console.log(`Driver already installed: ${driver}@${installedDrivers[driver].version ?? ''}`);
    continue;
  }
  console.log('Installing driver:', driver);
  const r = spawnSync(appiumBin, ['driver', 'install', driver], { stdio: 'inherit', env });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const installedPlugins = plugins.length > 0 ? installedExtensions('plugin') : {};
const pluginNames = new Set();
for (const plugin of plugins) {
  // `recorder` is the short name of appium-recorder-plugin
  const shortName = plugin === 'appium-recorder-plugin' ? 'recorder' : plugin;
  const pkg = pluginPackage(plugin);
  pluginNames.add(shortName);

  // Check by short name or by package name in the installed plugin map
  const existing = installedPlugins[shortName] ??
    Object.values(installedPlugins).find((p) => p?.pkgName === pkg);
  if (existing) {
    console.log(`Plugin already installed: ${shortName}@${existing.version ?? ''}`);
    continue;
  }
  console.log('Installing plugin:', pkg);
  const r = spawnSync(appiumBin, ['plugin', 'install', '--source=npm', pkg], { stdio: 'inherit', env });
  if (r.status !== 0) {
    console.error(`\nCould not install the plugin "${pkg}".`);
    console.error('The server starts without it; `npm run record` will report it as unavailable.');
  }
}

const serverArgs = ['--base-path', '/', '--address', address, '--port', port];
if (pluginNames.size > 0) {
  serverArgs.push('--use-plugins', [...pluginNames].join(','));
}
// Forward any plugin-specific flags, e.g. --plugin-recorder-ui, --plugin-recorder-mode=all
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--plugin-')) {
    serverArgs.push(a);
    // Boolean flags have no value; valued flags take the next argument
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      serverArgs.push(next);
      i++;
    }
  }
}

console.log(`Starting Appium 4 on http://${address}:${port}`);
const child = spawn(appiumBin, serverArgs, { stdio: 'inherit', env });
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => child.kill(sig));
}
child.on('exit', (code) => process.exit(code ?? 0));
