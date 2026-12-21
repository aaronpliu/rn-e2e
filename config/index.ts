/**
 * Config loader: reads configuration from apps.json / devices.json.
 *
 * Design goal: QA adds a new app or device by editing JSON only — no code changes.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppConfig, DeviceConfig } from '../src/types.ts';

function loadJson<T>(file: string): T {
  const path = resolve(process.cwd(), 'config', file);
  if (!existsSync(path)) throw new Error(`Config file not found: ${path}`);
  return JSON.parse(readFileSync(path, 'utf-8')) as T;
}

/** Load all app configurations */
export function loadApps(): Record<string, AppConfig> {
  const raw = loadJson<{ apps: Record<string, Omit<AppConfig, 'key'>> }>('apps.json');
  const result: Record<string, AppConfig> = {};
  for (const [key, value] of Object.entries(raw.apps ?? {})) {
    if (key.startsWith('_')) continue;
    result[key] = { ...value, key };
  }
  return result;
}

/** Load all device configurations */
export function loadDevices(): Record<string, DeviceConfig> {
  const raw = loadJson<{ devices: Record<string, DeviceConfig> }>('devices.json');
  const result: Record<string, DeviceConfig> = {};
  for (const [key, value] of Object.entries(raw.devices ?? {})) {
    if (key.startsWith('_')) continue;
    result[key] = value;
  }
  return result;
}

/** Resolve an app's install package path for a platform (relative path → absolute path) */
export function resolveAppFile(app: AppConfig, platform: 'ios' | 'android'): string | undefined {
  const file = app.appFile?.[platform];
  if (!file) return undefined;
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) {
    console.warn(`⚠️ Install package for ${app.name} (${platform}) not found: ${path}`);
  }
  return path;
}
