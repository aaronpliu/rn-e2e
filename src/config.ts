/**
 * Config loader: reads configuration from apps.json / devices.json.
 *
 * Design goal: QA adds a new app or device by editing JSON only — no code changes.
 *
 * Set E2E_ROOT to run the framework against an external app project directory:
 *   E2E_ROOT=/path/to/my-app-tests npm run test:android -- --app myapp
 * E2E_ROOT defaults to process.cwd().
 */
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig, DeviceConfig } from './types.ts';

/** Framework root (the rn-e2e package directory containing src/). */
const FRAMEWORK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function canonical(path: string): string {
  try { return realpathSync(path); } catch { return path; }
}

/**
 * Import specifier for a framework module (`src/<target>`), chosen by location:
 *  - generated file inside the framework root → `#framework/<target>` subpath import
 *  - generated file outside the framework root → relative `../..` path
 */
export function frameworkSpecifier(fromFile: string, target: string): string {
  const fromDir = canonical(dirname(fromFile));
  const frameworkRoot = canonical(FRAMEWORK_ROOT);
  const inside = fromDir === frameworkRoot || fromDir.startsWith(frameworkRoot + '/');
  if (inside) return `#framework/${target}`;
  let rel = relative(fromDir, resolve(frameworkRoot, 'src', target)).replace(/\\/g, '/');
  if (!rel.startsWith('.')) rel = './' + rel;
  return rel;
}

/** Root of the active test project (config/, locators/, scenarios/, apps/, artifacts/) */
export function projectRoot(): string {
  return resolve(process.env.E2E_ROOT ?? process.cwd());
}

/** True when an app test project root is configured and has a registrable app (config/apps.json). */
export function hasProject(): boolean {
  return existsSync(resolve(projectRoot(), 'config', 'apps.json'));
}

/** Throw a clear, actionable error when no app test project is configured. */
export function requireProject(): void {
  if (hasProject()) return;
  throw new Error(
    `No app test project found${process.env.E2E_ROOT ? ` at E2E_ROOT=${process.env.E2E_ROOT}` : ' (E2E_ROOT is not set)'}.\n` +
      'Create one with: npm run init -- --dir ./my-app-tests --app myapp --package com.example.myapp\n' +
      'Then run with: E2E_ROOT=./my-app-tests npm run test:android -- --app myapp',
  );
}

function loadJson<T>(file: string): T {
  const path = resolve(projectRoot(), 'config', file);
  if (!existsSync(path)) throw new Error(`Config file not found: ${path}`);
  return JSON.parse(readFileSync(path, 'utf-8')) as T;
}

/** Load all app configurations with schema validation */
export function loadApps(): Record<string, AppConfig> {
  const raw = loadJson<{ apps: Record<string, Omit<AppConfig, 'key'>> }>('apps.json');
  const result: Record<string, AppConfig> = {};
  for (const [key, value] of Object.entries(raw.apps ?? {})) {
    if (key.startsWith('_')) continue;
    if (!value || typeof value !== 'object') {
      throw new Error(`apps.json: app "${key}" must be an object.`);
    }
    if (!value.name) throw new Error(`apps.json: app "${key}" is missing "name".`);
    if (!value.appId?.ios || !value.appId?.android) {
      throw new Error(`apps.json: app "${key}" must define appId.ios and appId.android.`);
    }
    result[key] = { ...value, key };
  }
  if (Object.keys(result).length === 0) {
    throw new Error('apps.json: no apps configured.');
  }
  return result;
}

/** Load all device configurations with schema validation */
export function loadDevices(): Record<string, DeviceConfig> {
  const raw = loadJson<{ devices: Record<string, DeviceConfig> }>('devices.json');
  const result: Record<string, DeviceConfig> = {};
  for (const [key, value] of Object.entries(raw.devices ?? {})) {
    if (key.startsWith('_')) continue;
    if (!value || typeof value !== 'object') {
      throw new Error(`devices.json: device "${key}" must be an object.`);
    }
    if (value.platform !== 'ios' && value.platform !== 'android') {
      throw new Error(`devices.json: device "${key}" has invalid platform "${value.platform}" (expected ios or android).`);
    }
    if (!['simulator', 'emulator', 'device', 'cloud'].includes(value.kind)) {
      throw new Error(`devices.json: device "${key}" has invalid kind "${value.kind}".`);
    }
    // Real devices on a phone farm must be pinned to a unique serial / UDID
    if (value.kind === 'device' && value.platform === 'android' && !value.serial && !value.capabilities?.['appium:udid']) {
      console.warn(`⚠️ devices.json: Android device "${key}" has no "serial" — on a multi-device host Appium may pick any connected phone.`);
    }
    if (value.kind === 'device' && value.platform === 'ios' && !value.udid && !value.capabilities?.['appium:udid']) {
      console.warn(`⚠️ devices.json: iOS device "${key}" has no "udid" — please pin it.`);
    }
    result[key] = value;
  }
  return result;
}

/** Resolve an app's install package path for a platform (relative to project root → absolute path) */
export function resolveAppFile(app: AppConfig, platform: 'ios' | 'android'): string | undefined {
  const file = app.appFile?.[platform];
  if (!file) return undefined;
  const path = resolve(projectRoot(), file);
  if (!existsSync(path)) {
    console.warn(`⚠️ Install package for ${app.name} (${platform}) not found: ${path}`);
  }
  return path;
}
