/**
 * Device control for the QA Console: list Android AVDs and iOS simulators and
 * start/stop them. **Experimental** — booting a device is slow and environment
 * dependent, so every action is an explicit click and the console reports state
 * asynchronously (the console polls /api/state for the refreshed health).
 *
 * Android: `emulator -list-avds` / `emulator -avd <name>` (spawns detached) /
 *          `adb -s <serial> emu kill`
 * iOS:     `xcrun simctl list devices` / `simctl boot <udid>` / `simctl shutdown <udid>`
 *          / `simctl bootstatus <udid> -b` (wait until booted)
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

export interface ManagedDevice {
  /** AVD name (Android) or UDID (iOS) */
  id: string;
  /** Human-readable label */
  name: string;
  platform: 'android' | 'ios';
  /** 'booted' | 'shutdown' | 'unknown' */
  state: string;
  /** iOS runtime (e.g. "iOS 27.2"), when known */
  runtime?: string;
  /** true when this device can be started from the console */
  canStart: boolean;
  /** true when it can be stopped */
  canStop: boolean;
  detail?: string;
}

function adbPath(): string {
  return process.env.ADB ?? 'adb';
}

function sdkRoot(): string | undefined {
  if (process.env.ANDROID_HOME && existsSync(process.env.ANDROID_HOME)) return process.env.ANDROID_HOME;
  if (process.env.ANDROID_SDK_ROOT && existsSync(process.env.ANDROID_SDK_ROOT)) return process.env.ANDROID_SDK_ROOT;
  const home = process.env.HOME ?? '';
  for (const p of [`${home}/Library/Android/sdk`, `${home}/Android/Sdk`, `${home}/android-sdk`]) {
    if (existsSync(p)) return p;
  }
  return undefined;
}

function emulatorBin(): string | undefined {
  const sdk = sdkRoot();
  const candidates = sdk ? [`${sdk}/emulator/emulator`] : [];
  for (const c of candidates) if (existsSync(c)) return c;
  return undefined;
}

/** List Android AVDs with their boot state (from `adb devices`). */
export function listAndroidAvds(): ManagedDevice[] {
  const bin = emulatorBin();
  if (!bin) return [];
  let avds: string[] = [];
  try {
    avds = execFileSync(bin, ['-list-avds'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').map((s) => s.trim()).filter(Boolean);
  } catch { return []; }
  const states: Record<string, string> = {};
  try {
    const out = execFileSync(adbPath(), ['devices'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    for (const line of out.split('\n').slice(1)) {
      const m = line.trim().match(/^(\S+)\s+(device|offline|unauthorized)$/);
      if (m && m[1].startsWith('emulator-')) states[m[1]] = m[2];
    }
  } catch { /* adb may not be running */ }
  const bootedSerials = Object.keys(states).filter((s) => states[s] === 'device');
  // An AVD cannot be mapped to its serial from `emulator -list-avds` alone; report
  // boot state per AVD only when exactly one emulator is running (common case),
  // otherwise mark unknown with the running serials as detail.
  return avds.map((avd) => {
    const booted = bootedSerials.length === 1;
    return {
      id: avd,
      name: avd,
      platform: 'android' as const,
      state: booted ? 'booted' : 'unknown',
      canStart: true,
      canStop: booted,
      detail: bootedSerials.length > 0 ? `emulator process running (${bootedSerials.join(', ')})` : undefined,
    };
  });
}

/** List iOS simulators (iPhone/iPad) with their state. */
export function listIosSimulators(): ManagedDevice[] {
  if (process.platform !== 'darwin') return [];
  let out = '';
  try {
    out = execFileSync('xcrun', ['simctl', 'list', 'devices', 'available'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return []; }
  const out2: ManagedDevice[] = [];
  let runtime = '';
  for (const line of out.split('\n')) {
    const rt = line.match(/^--\s*(iOS[^-]*)\s*--/);
    if (rt) { runtime = rt[1].trim(); continue; }
    const m = line.match(/^\s+(.+?)\s+\(([0-9A-Fa-f-]{36})\)\s+\((Booted|Shutdown)\)/);
    if (!m) continue;
    if (!/iPhone|iPad/i.test(m[1])) continue;
    out2.push({
      id: m[2], name: m[1], platform: 'ios', runtime,
      state: m[3].toLowerCase(),
      canStart: m[3] === 'Shutdown',
      canStop: m[3] === 'Booted',
    });
  }
  return out2;
}

/** Start an Android AVD (spawns detached; boot takes ~30–60 s). */
export function startAndroidAvd(avdName: string): { started: boolean; detail: string } {
  const bin = emulatorBin();
  if (!bin) return { started: false, detail: 'Android emulator binary not found (set ANDROID_HOME)' };
  try {
    const child = spawn(bin, ['-avd', avdName, '-no-snapshot-load', '-no-boot-anim'], {
      stdio: 'ignore', detached: true, env: { ...process.env },
    });
    child.unref();
    return { started: true, detail: `Booting "${avdName}" — it appears in adb devices when ready (~30–60 s)` };
  } catch (e) {
    return { started: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Stop a running Android emulator by serial. */
export function stopAndroidEmulator(serial: string): { stopped: boolean; detail: string } {
  try {
    const out = execFileSync(adbPath(), ['-s', serial, 'emu', 'kill'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { stopped: true, detail: out.trim() || 'emulator killed' };
  } catch (e) {
    return { stopped: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Boot an iOS simulator and wait until it is fully booted. */
export function startIosSimulator(udid: string): { started: boolean; detail: string } {
  try {
    execFileSync('xcrun', ['simctl', 'boot', udid], { stdio: 'ignore' });
    execFileSync('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore', timeout: 120_000 });
    return { started: true, detail: 'Simulator booted' };
  } catch (e) {
    return { started: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Shut down an iOS simulator. */
export function stopIosSimulator(udid: string): { stopped: boolean; detail: string } {
  try {
    execFileSync('xcrun', ['simctl', 'shutdown', udid], { stdio: 'ignore', timeout: 60_000 });
    return { stopped: true, detail: 'Simulator shut down' };
  } catch (e) {
    return { stopped: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
