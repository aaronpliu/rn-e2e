/**
 * Locator registry index.
 *
 * Every `src/locators/pages/*.ts` file is discovered and merged automatically —
 * adding a new page requires NO change here (just create the file). This file is the
 * public API: importing `./locators.ts` elsewhere works the same (registry /
 * strategiesFor / toWdioSelector), so scenarios and engines never change.
 *
 * Duplicate logical names across pages are detected at load time and throw an error —
 * this prevents silent shadowing as the app grows to many pages.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { projectRoot } from '../../config/index.ts';
import type { Platform } from '../types.ts';
import type { Locator, Strategy } from './types.ts';
import { toWdioSelector } from './types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
// When E2E_ROOT points to an external project, load its locators/pages/ directory;
// otherwise use the framework's built-in pages/ directory.
const externalPagesDir = resolve(projectRoot(), 'locators', 'pages');
const pagesDir = existsSync(externalPagesDir) ? externalPagesDir : resolve(__dirname, 'pages');

/** Merged registry of all page locators: logical name → locator */
export const registry: Record<string, Locator> = {};
/** Logical name → page file name (for reporting / tooling) */
export const locatorPage: Record<string, string> = {};

const pageFiles = readdirSync(pagesDir)
  .filter((f) => f.endsWith('.ts'))
  .sort();

for (const file of pageFiles) {
  const full = resolve(pagesDir, file);
  if (!statSync(full).isFile()) continue;
  const mod = (await import(full)) as { default?: Record<string, Locator> };
  const locators = mod.default;
  if (!locators) throw new Error(`Page locator file ${file} has no default export.`);
  for (const [name, locator] of Object.entries(locators)) {
    if (registry[name]) {
      throw new Error(
        `Duplicate locator "${name}" (in ${file}, already defined in ${locatorPage[name]}). ` +
          `Logical names must be unique across all pages.`,
      );
    }
    registry[name] = locator;
    locatorPage[name] = file.replace(/\.ts$/, '');
  }
}

/** Get the strategies available for a platform (iOS-only strategies are filtered out on Android) */
export function strategiesFor(logicalName: string, platform: Platform): Strategy[] {
  const locator = registry[logicalName];
  if (!locator) {
    throw new Error(
      `Unregistered logical element "${logicalName}". Add it to a page file under src/locators/pages/.`,
    );
  }
  return locator.strategies.filter((s) => {
    if (s.kind === 'iosPredicate' || s.kind === 'iosClassChain') return platform === 'ios';
    if (s.kind === 'resourceId') return platform === 'android';
    return true;
  });
}

export { toWdioSelector };
export type { Locator, Strategy } from './types.ts';
