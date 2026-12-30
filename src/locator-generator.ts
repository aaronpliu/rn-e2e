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
import { existsSync, writeFileSync, mkdirSync, readdirSync, readFileSync, statSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Locator, Strategy } from './locators.ts';
import type { DiscoveredElement } from './discovery.ts';
import { frameworkSpecifier, projectRoot } from './config.ts';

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
/** Serialize a Locator map to a `defineLocators` TypeScript module. */
export function renderLocatorFile(
  pageName: string,
  locators: Record<string, Locator>,
  outFile?: string,
): string {
  // Relative path by default (portable); absolute only when the output file is unknown.
  const spec = outFile ? frameworkSpecifier(outFile, 'locators.ts') : '#framework/locators.ts';
  const body = JSON.stringify(locators, null, 2);
  return `/**
 * Auto-generated page locators (${pageName}) — review/rename as needed.
 * Generated by: npm run discover -- --generate --page ${pageName} --write
 * Re-running --generate diffs the live page against this file (plan only);
 * new elements are appended on --write, existing entries are preserved.
 * Keep logical names unique across the app project.
 */
import { defineLocators } from '${spec}';

export default defineLocators(${body});
`;
}

/** Stable signature for a locator's strategies, used for change detection. */
export function strategySignature(loc: Locator): string {
  return loc.strategies.map((s) => `${s.kind}=${s.value}`).sort().join('|');
}

/** Diff between existing locator file and freshly discovered elements. */
export interface LocatorDiff {
  added: string[];
  changed: Array<{ name: string; before: string; after: string }>;
  unchanged: string[];
  /** Existing entries not discovered on the current page (may be stale or simply off-screen) */
  removed: string[];
}

/** Collect all scenario file contents under the app project (for impact analysis). */
function collectScenarioFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectScenarioFiles(full));
    else if (entry.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

/** Logical names referenced in scenario text (`t.tap('x')`, `t.see('x')`, etc.). */
export function referencedNames(text: string): Set<string> {
  const names = new Set<string>();
  const re = /\bt\.(?:tap|type|see|dontSee|assertText|waitUntil|waitGone|clear|longPress|scrollUntilVisible)\(\s*['"]([A-Za-z0-9_]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) names.add(m[1]);
  return names;
}

/** Find recent artifact runs that failed on a given logical element (impact evidence). */
function recentFailuresFor(name: string): number {
  const artifactsRoot = resolve(projectRoot(), 'artifacts');
  if (!existsSync(artifactsRoot)) return 0;
  let count = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = resolve(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === 'report.json') {
        try {
          const data = JSON.parse(readFileSync(full, 'utf-8')) as { results?: Array<{ status: string; steps?: Array<{ name: string; status: string; error?: string }> }> };
          for (const r of data.results ?? []) {
            if (r.status !== 'failed') continue;
            if ((r.steps ?? []).some((s) => s.status === 'failed' && (s.name.includes(name) || (s.error ?? '').includes(name)))) count++;
          }
        } catch { /* ignore malformed report */ }
      }
    }
  };
  walk(artifactsRoot);
  return count;
}

/** Compute the diff between existing and newly discovered locators. */
export function computeLocatorDiff(
  existing: Record<string, Locator>,
  discovered: Record<string, Locator>,
): LocatorDiff {
  const added: string[] = [];
  const changed: Array<{ name: string; before: string; after: string }> = [];
  const unchanged: string[] = [];
  const removed: string[] = [];

  for (const [name, loc] of Object.entries(discovered)) {
    const prev = existing[name];
    if (!prev) { added.push(name); continue; }
    const before = strategySignature(prev);
    const after = strategySignature(loc);
    if (before === after) unchanged.push(name);
    else changed.push({ name, before, after });
  }
  for (const name of Object.keys(existing)) {
    if (!discovered[name]) removed.push(name);
  }
  return { added, changed, unchanged, removed };
}

/** Read an existing locator file's default export (fresh, bypassing module cache). */
export async function readExistingLocators(path: string): Promise<Record<string, Locator>> {
  if (!existsSync(path)) return {};
  try {
    const mod = (await import(path + `?t=${Date.now()}`)) as { default?: Record<string, Locator> };
    return mod.default ?? {};
  } catch {
    return {};
  }
}

export interface LocatorPlan {
  path: string;
  pageName: string;
  diff: LocatorDiff;
  /** Names referenced by scenarios (so a change/removal would impact test scripts) */
  usedByScenarios: string[];
  /** Changed/removed names that are referenced by at least one scenario */
  impacted: string[];
  /** Existing names never referenced by any scenario (candidate for cleanup) */
  unused: string[];
  /** Merged content that would be written (existing wins, new appended, removals kept by default) */
  merged: Record<string, Locator>;
  total: number;
}

/**
 * Plan a locator regeneration: compare discovered elements with the existing file,
 * compute impacted scenarios, and return what would change. Does NOT write.
 */
export async function planLocatorUpdate(
  pageName: string,
  discovered: Record<string, Locator>,
): Promise<LocatorPlan> {
  const path = resolve(projectRoot(), 'locators', `${pageName}.ts`);
  const existing = await readExistingLocators(path);
  const diff = computeLocatorDiff(existing, discovered);

  // Gather scenario references across the app project
  const scenarioFiles = collectScenarioFiles(resolve(projectRoot(), 'scenarios'));
  const allReferenced = new Set<string>();
  for (const f of scenarioFiles) {
    for (const n of referencedNames(readFileSync(f, 'utf-8'))) allReferenced.add(n);
  }
  const usedByScenarios = [...new Set([...diff.changed.map((c) => c.name), ...diff.removed])].filter((n) => allReferenced.has(n));
  const impacted = usedByScenarios;
  const unused = Object.keys(existing).filter((n) => !allReferenced.has(n));

  // Merge policy: existing entries are preserved; changed entries are NOT auto-overwritten
  // (QA must review). Added entries are appended. Removed entries are kept by default.
  const merged: Record<string, Locator> = { ...existing };
  for (const [name, loc] of Object.entries(discovered)) {
    if (!merged[name]) merged[name] = loc;
  }

  return {
    path, pageName, diff, usedByScenarios, impacted, unused, merged,
    total: Object.keys(merged).length,
  };
}

export interface ApplyResult {
  path: string;
  backupPath?: string;
  added: string[];
  total: number;
}

/**
 * Apply a locator plan: write the merged file (existing preserved, new appended).
 * By default a `.bak` backup of the previous file is written first.
 */
export function applyLocatorPlan(plan: LocatorPlan, options: { backup?: boolean } = {}): ApplyResult {
  const dir = dirname(plan.path);
  mkdirSync(dir, { recursive: true });
  let backupPath: string | undefined;
  if (existsSync(plan.path) && options.backup !== false) {
    backupPath = `${plan.path}.bak`;
    copyFileSync(plan.path, backupPath);
  }
  writeFileSync(plan.path, renderLocatorFile(plan.pageName, plan.merged, plan.path));
  return { path: plan.path, backupPath, added: plan.diff.added, total: plan.total };
}

/** Human-readable plan report (for QA review). */
export function formatLocatorPlan(plan: LocatorPlan): string {
  const lines: string[] = [];
  lines.push(`Locator plan for page "${plan.pageName}": ${plan.path}`);
  if (!existsSync(plan.path)) lines.push('  (no existing locator file — a new file will be created)');
  lines.push(`  total after apply: ${plan.total}`);
  if (plan.diff.added.length) lines.push(`  ✓ added (${plan.diff.added.length}): ${plan.diff.added.join(', ')}`);
  if (plan.diff.changed.length) {
    lines.push(`  ⚠ changed (${plan.diff.changed.length}) — NOT auto-overwritten; review & edit manually:`);
    for (const c of plan.diff.changed) lines.push(`      - ${c.name}\n          before: ${c.before}\n          after:  ${c.after}`);
  }
  if (plan.diff.removed.length) lines.push(`  ? not on current screen (${plan.diff.removed.length}) — kept, may be stale/off-screen: ${plan.diff.removed.join(', ')}`);
  if (plan.diff.unchanged.length) lines.push(`  = unchanged: ${plan.diff.unchanged.length}`);
  if (plan.impacted.length) lines.push(`  ⚠ referenced by scenarios (impact if changed/removed): ${plan.impacted.join(', ')}`);
  if (plan.unused.length) lines.push(`  ℹ not referenced by any scenario (cleanup candidates): ${plan.unused.join(', ')}`);
  return lines.join('\n');
}
