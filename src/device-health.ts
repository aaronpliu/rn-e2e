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

/** Check health of a set of devices; only Android real devices with a serial can be checked. */
export function checkDevices(devices: DeviceConfig[]): DeviceHealth[] {
  const androidPinned = devices.filter((d) => d.platform === 'android' && (d.serial || d.capabilities?.['appium:udid']));
  if (androidPinned.length === 0) {
    return devices.map((d) => ({ name: d.name, ok: true }));
  }
  const states = adbDeviceStates();
  return devices.map((d) => {
    if (d.platform !== 'android' || !(d.serial || d.capabilities?.['appium:udid'])) {
      return { name: d.name, ok: true };
    }
    const serial = String(d.serial ?? d.capabilities?.['appium:udid']);
    const state = states[serial];
    if (state === 'device') return { name: d.name, ok: true };
    return {
      name: d.name,
      ok: false,
      reason: state
        ? `ADB serial "${serial}" is "${state}" (expected "device")`
        : `ADB serial "${serial}" is not connected (run "adb devices")`,
    };
  });
}
