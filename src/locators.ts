/**
 * Unified locator module (framework core — app-agnostic).
 *
 * Contains:
 *  - Locator / Strategy types and `defineLocators` helper
 *  - `toWdioSelector()` strategy → WebdriverIO selector conversion
 *  - `loadLocators()` dynamic loader for the app project's locator files
 *
 * Concrete page locators do NOT live in `src/`. They live in the app test project
 * (E2E_ROOT/locators/*.ts, or ./locators/*.ts when running from the project root)
 * and are loaded at runtime. This keeps the framework a clean, reusable library.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { Platform } from './types.ts';
import { projectRoot } from '../config/index.ts';

/** Locator strategy for one logical element; tried in order until one succeeds. */
export type Strategy =
  /** RN testID → Android resource-id / iOS accessibility id */
  | { kind: 'testId'; value: string }
  /** Android resource-id discovered from the live UI tree (e.g. com.app:id/login_btn) */
  | { kind: 'resourceId'; value: string }
  /** iOS-only: predicate string, can bypass hierarchy depth limits */
  | { kind: 'iosPredicate'; value: string }
  /** iOS-only: class chain, locates by class path */
  | { kind: 'iosClassChain'; value: string }
  /** Visible text (contains match; use with care in localized scenarios) */
  | { kind: 'text'; value: string }
  /** Accessibility label / content-desc (WebdriverIO's ~ selector) */
  | { kind: 'accessibilityLabel'; value: string };

export interface Locator {
  /** Human-readable note for QA */
  description?: string;
  /** Natural-language aliases used by the scenario-author skill */
  aliases?: string[];
  strategies: Array<Strategy>;
}

/** Identity helper for app-project locator files (provides type checking). */
export function defineLocators(locators: Record<string, Locator>): Record<string, Locator> {
  return locators;
}

/** Convert a strategy into a WebdriverIO selector tuple */
export function toWdioSelector(
  strategy: Strategy,
  platform: Platform = 'android',
): { selector: string; value: string } {
  switch (strategy.kind) {
    case 'testId':
      // WebdriverIO's ~ prefix = accessibility id (iOS) / resource-id (Android)
      return { selector: '~', value: strategy.value };
    case 'resourceId':
      // Android resource-id (e.g. com.app:id/login_btn) — discovered from the live tree
      return { selector: 'id', value: strategy.value };
    case 'text':
      // Native substring match on visible text. Android uses UiSelector (handles Unicode
      // reliably; XPath parsers reject raw CJK characters). iOS uses a predicate on label.
      if (platform === 'android') {
        const escaped = strategy.value.replace(/"/g, '\\"');
        return { selector: 'android=new UiSelector().textContains("' + escaped + '")', value: '' };
      }
      return {
        selector: '-ios predicate string',
        value: `label CONTAINS "${strategy.value.replace(/"/g, '\\"')}"`,
      };
    case 'accessibilityLabel':
      return { selector: '~', value: strategy.value };
    case 'iosPredicate':
      // Native iOS strategy, fast (5 stars), does not depend on the full page-source tree
      return { selector: '-ios predicate string', value: strategy.value };
    case 'iosClassChain':
      // Native iOS strategy (4 stars), 13.7+ supports parent/child and sibling axes
      return { selector: '-ios class chain', value: strategy.value };
  }
}

export interface LocatorRegistry {
  /** Logical name → locator */
  registry: Record<string, Locator>;
  /** Logical name → source file name (for reporting / tooling) */
  locatorPage: Record<string, string>;
}

const shared = globalThis as typeof globalThis & { __rnE2eLocators?: LocatorRegistry };

/**
 * Load locator files from the active app project and return the merged registry.
 *
 * Search order (first directory that exists wins):
 *   1. `<E2E_ROOT>/locators/`  (external app project)
 *   2. `<cwd>/locators/`       (app project in the current working directory)
 *
 * Every `.ts` file in that directory (non-recursive) must default-export
 * `defineLocators({...})`. Duplicate logical names throw at load time.
 * No page files exist in the framework itself.
 */
export async function loadLocators(): Promise<LocatorRegistry> {
  if (shared.__rnE2eLocators) return shared.__rnE2eLocators;

  const root = projectRoot();
  const dirs = [resolve(root, 'locators'), resolve(process.cwd(), 'locators')];
  const dir = dirs.find((d) => existsSync(d));
  const registry: Record<string, Locator> = {};
  const locatorPage: Record<string, string> = {};

  if (dir) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts')).sort()) {
      const full = resolve(dir, file);
      if (!statSync(full).isFile()) continue;
      // Skip type-only files if present
      if (file.endsWith('.d.ts')) continue;
      const mod = (await import(full)) as { default?: Record<string, Locator> };
      if (!mod.default) continue;
      for (const [name, locator] of Object.entries(mod.default)) {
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
  }

  shared.__rnE2eLocators = { registry, locatorPage };
  return shared.__rnE2eLocators;
}

/** Get the strategies available for a platform (iOS-only strategies filtered out on Android) */
export function strategiesFor(logicalName: string, platform: Platform): Strategy[] {
  const locator = shared.__rnE2eLocators?.registry[logicalName];
  if (!locator) {
    throw new Error(
      `Unregistered logical element "${logicalName}". Add it to a file under <app-project>/locators/.`,
    );
  }
  return locator.strategies.filter((s) => {
    if (s.kind === 'iosPredicate' || s.kind === 'iosClassChain') return platform === 'ios';
    if (s.kind === 'resourceId') return platform === 'android';
    return true;
  });
}

/** Clear the cached registry (useful in tests or when E2E_ROOT changes at runtime) */
export function clearLocatorCache(): void {
  delete shared.__rnE2eLocators;
}
