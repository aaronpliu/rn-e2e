/**
 * Device health preflight for phone farms.
 *
 * Checks that pinned Android devices are actually connected and in `device` state
 * before starting Appium sessions, so a dead phone fails fast with a clear reason
 * instead of producing misleading "element not found" failures.
 */
import { execFileSync } from 'node:child_process';
import type { DeviceConfig } from './types.ts';

export interface DeviceHealth {
  name: string;
  ok: boolean;
  reason?: string;
}

/** Parse `adb devices -l` into a map of serial → state. */
export function adbDeviceStates(): Record<string, string> {
  try {
    const out = execFileSync(process.env.ADB ?? 'adb', ['devices'], { encoding: 'utf-8' });
    const states: Record<string, string> = {};
    for (const line of out.split('\n').slice(1)) {
      const m = line.trim().match(/^(\S+)\s+(device|offline|unauthorized|recovery|no permissions|unknown)$/);
      if (m) states[m[1]] = m[2];
    }
    return states;
  } catch {
    return {};
  }
}

/** List connected iOS device UDIDs via xcrun xctrace (macOS only). */
export function iosDeviceUdids(): Set<string> {
  const udids = new Set<string>();
  if (process.platform !== 'darwin') return udids;
  try {
    const out = execFileSync('xcrun', ['xctrace', 'list', 'devices'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const line of out.split('\n')) {
      const m = line.match(/([0-9A-Fa-f]{8}[-]?[0-9A-Fa-f]{4}[-]?[0-9A-Fa-f]{4}[-]?[0-9A-Fa-f]{4}[-]?[0-9A-Fa-f]{12})/);
      if (m) udids.add(m[1].replace(/-/g, '').toLowerCase());
    }
  } catch {
    // xcrun unavailable — skip iOS preflight rather than block the run
  }
  return udids;
}

/** Check health of a set of devices; pinned Android/ iOS devices are verified when possible. */
export function checkDevices(devices: DeviceConfig[]): DeviceHealth[] {
  const androidPinned = devices.filter((d) => d.platform === 'android' && (d.serial || d.capabilities?.['appium:udid']));
  const iosPinned = devices.filter((d) => d.platform === 'ios' && (d.udid || d.capabilities?.['appium:udid']));
  const states = androidPinned.length > 0 ? adbDeviceStates() : {};
  const iosUdids = iosPinned.length > 0 ? iosDeviceUdids() : new Set<string>();

  return devices.map((d) => {
    if (d.platform === 'android' && (d.serial || d.capabilities?.['appium:udid'])) {
      const serial = String(d.serial ?? d.capabilities?.['appium:udid']);
      const state = states[serial];
      if (state === 'device') return { name: d.name, ok: true };
      return {
        name: d.name, ok: false,
        reason: state
          ? `ADB serial "${serial}" is "${state}" (expected "device")`
          : `ADB serial "${serial}" is not connected (run "adb devices")`,
      };
    }
    if (d.platform === 'ios' && (d.udid || d.capabilities?.['appium:udid'])) {
      const udid = String(d.udid ?? d.capabilities?.['appium:udid']).replace(/-/g, '').toLowerCase();
      // Only enforce if xcrun returned a non-empty device list (macOS with Xcode)
      if (iosUdids.size > 0 && !iosUdids.has(udid)) {
        return { name: d.name, ok: false, reason: `iOS UDID "${udid}" not found in "xcrun xctrace list devices"` };
      }
    }
    return { name: d.name, ok: true };
  });
}
