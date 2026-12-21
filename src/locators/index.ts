/**
 * Locator registry index.
 *
 * All page locator files under `src/locators/pages/*.ts` are merged automatically.
 * This file is the public API: importing `./locators.ts` elsewhere still works the
 * same (registry / strategiesFor / toWdioSelector), so no scenario or engine changes.
 *
 * Duplicate logical names across pages are detected at load time and throw an error —
 * this prevents silent shadowing when the app grows to many pages.
 */
import type { Platform } from '../types.ts';
import type { Locator, Strategy } from './types.ts';
import { toWdioSelector } from './types.ts';

// Page locator files. Add a new page here (one import + one entry in pageFiles).
import login from './pages/login.ts';
import home from './pages/home.ts';
import profile from './pages/profile.ts';
import course from './pages/course.ts';

const pageFiles: Record<string, Record<string, Locator>> = {
  login,
  home,
  profile,
  course,
};

/** Merged registry of all page locators: logical name → locator */
export const registry: Record<string, Locator> = {};
for (const [page, locators] of Object.entries(pageFiles)) {
  for (const [name, locator] of Object.entries(locators)) {
    if (registry[name]) {
      throw new Error(
        `Duplicate locator "${name}" in page "${page}" (already defined in another page). ` +
          `Rename one of them — logical names must be unique across the whole app.`,
      );
    }
    registry[name] = locator;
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
