/**
 * Locator generator: turns discovered live-page elements into a `defineLocators`
 * TypeScript file (or merges new elements into an existing one).
 *
 * Goal: QA never hand-writes element properties. They open a screen, run
 * `npm run discover -- --generate --page <page>`, and get a ready-to-use locator file.
 *
 * Quality rules (important for real apps):
 *  - Skip structural containers and system chrome.
 *  - Detect resource-ids shared by multiple elements (ambiguous) and remove them,
 *    falling back to content-desc/accessibility labels.
 *  - Prefer meaningful names (from testID, resource-id suffix, or label).
 *  - Filter icon glyphs, URLs, very long marketing copy, and dev-debug text.
 */
import { existsSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Strategy } from './locators.ts';
import type { DiscoveredElement } from './discovery.ts';
import { projectRoot } from './config.ts';

/** Elements that are framework/system chrome and should never become locators. */
const IGNORED_CLASSES = new Set([
  'android.widget.FrameLayout',
  'android.widget.LinearLayout',
  'android.view.ViewGroup',
  'android.view.View',
  'android.widget.ScrollView',
]);

/** System / structural resource ids that should never be used. */
function isSystemId(id: string): boolean {
  return /^android:id\//.test(id) || /^com\.android\./.test(id) || id === 'content' || id === 'action_bar_root';
}

function slugify(text: string): string {
  const ascii = text
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (ascii.length === 0) return '';
  const camel = ascii
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
  return /^[a-z]/.test(camel) ? camel : `el${camel}`;
}

/** Is a text/label usable (not an icon glyph, URL, or huge marketing sentence)? */
function isMeaningfulText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (t.length > 30) return false; // long marketing copy
  if (/https?:\/\//i.test(t)) return false; // contains URL
  if (/^[\uE000-\uF8FF\u2000-\u2BFF\p{So}\p{Cf}]+$/u.test(t)) return false; // icon font glyphs
  if (/^\d+$/.test(t)) return false; // pure numbers
  if (/dev|debug|接口地址|开发调试|一键填充/i.test(t)) return false; // dev/debug noise
  if (!/[\p{L}]/u.test(t)) return false; // no letters at all
  return true;
}

function meaningfulNameBase(el: DiscoveredElement): string | undefined {
  // 1. Prefer testID-style resource id suffix from an explicit RN testID
  const rid = el.resourceId;
  if (rid && !isSystemId(rid)) {
    const short = rid.includes('/') ? rid.split('/').pop()! : rid;
    const slug = slugify(short.replace(/-/g, ' '));
    if (slug && slug.length >= 3) return slug;
  }
  if (el.accessibilityId && !isSystemId(el.accessibilityId)) {
    const slug = slugify(el.accessibilityId.replace(/[-_.]/g, ' '));
    if (slug && slug.length >= 2) return slug;
  }
  // 2. Fall back to a meaningful label
  const label = el.contentDesc && isMeaningfulText(el.contentDesc) ? el.contentDesc : el.text;
  if (label && isMeaningfulText(label)) {
    const slug = slugify(label);
    if (slug && slug.length >= 2) return slug;
  }
  return undefined;
}

/** Count how many elements share each resource-id (to detect ambiguous ids). */
function countResourceIds(elements: DiscoveredElement[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const el of elements) {
    if (el.resourceId) counts.set(el.resourceId, (counts.get(el.resourceId) ?? 0) + 1);
  }
  return counts;
}

/** Sanitize strategies for one element given ambiguity counts. */
function cleanStrategies(el: DiscoveredElement, ridCounts: Map<string, number>): Strategy[] {
  const seen = new Set<string>();
  const out: Strategy[] = [];
  for (const s of el.strategies) {
    if (!s.value || !s.value.trim()) continue;
    if ((s.kind === 'resourceId' || s.kind === 'testId') && isSystemId(s.value)) continue;
    // Ambiguous: this resource-id is shared by multiple elements on the page
    if (s.kind === 'resourceId' && (ridCounts.get(s.value) ?? 0) > 1) continue;
    if (s.kind === 'testId' && /^login-pressable/.test(s.value)) continue; // generic RN pressable id
    if (s.kind === 'text' && !isMeaningfulText(s.value)) continue;
    if (s.kind === 'accessibilityLabel' && !isMeaningfulText(s.value)) continue;
    if (s.kind === 'iosPredicate' && !isMeaningfulText(s.value.replace(/^label == "|"$/g, ''))) continue;
    const key = `${s.kind}:${s.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Convert discovered elements into a Locator map. Deduplicates by logical name and by
 * identical strategy sets; drops non-actionable noise.
 */
export function buildLocators(elements: DiscoveredElement[]): Record<string, Locator> {
  const out: Record<string, Locator> = {};
  const strategySignatures = new Set<string>();
  const ridCounts = countResourceIds(elements);

  for (const el of elements) {
    const strategies = cleanStrategies(el, ridCounts);
    if (strategies.length === 0) continue;

    // Skip plain layout containers unless they carry a meaningful label/id
    const hasMeaningfulLabel = isMeaningfulText(el.text) || isMeaningfulText(el.contentDesc);
    const hasStableId = Boolean(el.resourceId && !isSystemId(el.resourceId));
    if (IGNORED_CLASSES.has(el.className) && !hasMeaningfulLabel && !el.clickable) continue;

    // Only keep actionable elements (clickable) or elements with a meaningful label/id
    if (!el.clickable && !hasMeaningfulLabel && !hasStableId) continue;

    const base = meaningfulNameBase(el);
    if (!base) continue;

    let name = base;
    let i = 2;
    while (out[name]) name = `${base}${i++}`;

    const sig = strategies.map((s) => `${s.kind}=${s.value}`).join('|');
    if (strategySignatures.has(sig)) continue;
    strategySignatures.add(sig);

    const label = (el.text && isMeaningfulText(el.text) ? el.text : '') ||
      (el.contentDesc && isMeaningfulText(el.contentDesc) ? el.contentDesc : '') ||
      el.resourceId || el.accessibilityId;
    const aliases = new Set<string>();
    if (label) aliases.add(label);
    if (el.contentDesc && isMeaningfulText(el.contentDesc)) aliases.add(el.contentDesc);

    out[name] = {
      description: `${el.className.split('.').pop() ?? 'Element'} "${label}"`.slice(0, 120),
      aliases: aliases.size > 0 ? [...aliases] : undefined,
      strategies,
    };
  }
  return out;
}

/** Compute a relative import specifier from a file to the framework's locators.ts. */
export function frameworkImportPath(fromFile: string, target = 'locators.ts'): string {
  const frameworkFile = resolve(dirname(fileURLToPath(import.meta.url)), target);
  // Canonicalize both paths so symlinks (e.g. /tmp -> /private/tmp) don't break the relative path
  let fromDir = dirname(fromFile);
  try { fromDir = realpathSync(fromDir); } catch { /* dir may not exist yet */ }
  let rel = relative(fromDir, frameworkFile).replace(/\\/g, '/');
  if (!rel.startsWith('.')) rel = './' + rel;
  return rel;
}

/** Serialize a Locator map to a `defineLocators` TypeScript module. */
export function renderLocatorFile(
  pageName: string,
  locators: Record<string, Locator>,
  outFile?: string,
): string {
  // Relative path by default (portable); absolute only when the output file is unknown.
  const spec = outFile
    ? frameworkImportPath(outFile)
    : resolve(dirname(fileURLToPath(import.meta.url)), 'locators.ts');
  const body = JSON.stringify(locators, null, 2);
  return `/**
 * Auto-generated page locators (${pageName}) — review/rename as needed.
 * Generated by: npm run discover -- --generate --page ${pageName}
 * You can safely add aliases or reorder strategies; keep logical names unique.
 */
import { defineLocators } from '${spec}';

export default defineLocators(${body});
`;
}

/**
 * Write generated locators to `<E2E_ROOT>/locators/<page>.ts`, merging with an
 * existing file's entries (existing names win; new discovered names are appended).
 */
export async function writeLocatorFile(
  pageName: string,
  discovered: Record<string, Locator>,
): Promise<{ path: string; added: string[]; total: number }> {
  const dir = resolve(projectRoot(), 'locators');
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `${pageName}.ts`);

  let existing: Record<string, Locator> = {};
  if (existsSync(path)) {
    try {
      const mod = (await import(path + `?t=${Date.now()}`)) as { default?: Record<string, Locator> };
      existing = mod.default ?? {};
    } catch {
      existing = {};
    }
  }

  const merged: Record<string, Locator> = { ...existing };
  const added: string[] = [];
  for (const [name, loc] of Object.entries(discovered)) {
    if (merged[name]) continue;
    merged[name] = loc;
    added.push(name);
  }

  writeFileSync(path, renderLocatorFile(pageName, merged, path));
  return { path, added, total: Object.keys(merged).length };
}
