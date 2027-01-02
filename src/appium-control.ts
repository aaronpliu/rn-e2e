/**
 * Appium server check/start for the QA Console.
 *
 * The console needs a running Appium 4 server (default http://127.0.0.1:4723) to
 * execute scenarios. When it is down the console explains the problem and offers a
 * one-click start (spawned detached, same project-local home as appium-start.mjs).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface AppiumCheck {
  running: boolean;
  url: string;
  ready?: boolean;
  detail: string;
}

/** Probe `GET /status` on the configured Appium server. */
export async function checkAppium(): Promise<AppiumCheck> {
  const host = process.env.APPIUM_HOST ?? '127.0.0.1';
  const port = process.env.APPIUM_PORT ?? '4723';
  const url = `http://${host}:${port}`;
  const base = process.env.APPIUM_URL ? process.env.APPIUM_URL.replace(/\/$/, '') : url;
  try {
    const res = await fetch(`${base}/status`, { signal: AbortSignal.timeout(4000) });
    const text = await res.text();
    const ready = /"ready"\s*:\s*true/.test(text);
    return { running: true, url: base, ready, detail: ready ? 'ready' : `responded ${res.status} (not ready)` };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return { running: false, url: base, detail: `not reachable at ${base} (${detail.slice(0, 80)})` };
  }
}

/** Start the local Appium server with the project-local home, detached. */
export function startAppiumServer(): { started: boolean; detail: string } {
  const root = process.cwd();
  const appiumBin = resolve(root, 'node_modules', '.bin', 'appium');
  if (!existsSync(appiumBin)) {
    return { started: false, detail: 'Appium is not installed locally — run `npm install`' };
  }
  // Same project-local home as scripts/appium-start.mjs (non-dot prefix, see that file)
  const localHome = resolve(root, 'appium-home');
  const port = process.env.APPIUM_PORT ?? '4723';
  try {
    const child = spawn(appiumBin, ['--base-path', '/', '--address', '127.0.0.1', '--port', port], {
      stdio: 'ignore',
      detached: true,
      env: { ...process.env, HOME: localHome, APPIUM_HOME: localHome },
    });
    child.unref();
    return {
      started: true,
      detail: `Appium starting on port ${port} — "ready" appears within ~10 s (drivers/plugins must already be installed)`,
    };
  } catch (e) {
    return { started: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Synchronous variant used when spawning from a shell-like context. */
export function appiumBinaryPath(root: string): string {
  return resolve(root, 'node_modules', '.bin', 'appium');
}

export function appiumInstalled(root: string): boolean {
  return existsSync(appiumBinaryPath(root));
}

export { spawnSync };
