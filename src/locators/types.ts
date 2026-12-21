/**
 * Locator type definitions and strategy → selector conversion.
 *
 * Page locator files import `defineLocators` from here; the index re-exports the
 * public API. Keeping types separate avoids circular imports.
 */
import type { Platform } from '../types.ts';

/** Locator strategy for one logical element. Strategies are tried in order. */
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
  /** Natural-language aliases used by the scenario-author skill to map requests to this element */
  aliases?: string[];
  strategies: Array<Strategy>;
}

/** Identity helper for page locator files (provides type checking without runtime overhead). */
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
