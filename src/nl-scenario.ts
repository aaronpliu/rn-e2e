/**
 * Deterministic natural-language → scenario generator (zero LLM calls).
 *
 * Every step must be bound to a **confirmed** logical element name. A binding comes
 * from exactly one of these sources — never from fuzzy guessing:
 *
 *   1. Inline reference in the NL step:  `Tap the {{loginButton}}`
 *   2. Locked binding file:             `<name>.bindings.json` (written on first
 *                                        generation and reused afterwards)
 *
 * The generated scenario only ever references the confirmed logical name, e.g.
 * `await t.tap('loginButton')`. Steps without a confirmed binding are reported as
 * errors (the command exits non-zero) so an incorrect association can never reach
 * a test run.
 */
import type { Locator } from './locators.ts';
import { rankCandidates } from './nl-match.ts';

export interface NlSpec {
  name: string;
  app?: string;
  feature?: string;
  tags: string[];
  steps: string[];
  /**
   * Confirmed bindings declared in the spec's `## Elements` section, e.g.
   *   `Tap the Login button: loginButton`
   * The key is the step text (or a phrase contained in it); the value is the
   * logical element name. These are explicit confirmations, not guesses.
   */
  elementMap: Record<string, string>;
}

/** Parse a `*.nl.md` spec file. */
export function parseNlSpec(markdown: string, fallbackName: string): NlSpec {
  const lines = markdown.split('\n');
  let name = '';
  let app: string | undefined;
  let feature: string | undefined;
  const tags: string[] = [];
  const steps: string[] = [];
  const elementMap: Record<string, string> = {};
  let inSteps = false;
  let inElements = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('# ') && !name) { name = line.slice(2).trim(); continue; }
    if (line.startsWith('## ')) {
      inSteps = /step/i.test(line);
      inElements = /element|mapping/i.test(line);
      continue;
    }
    const appM = line.match(/^App:\s*(.+)$/i);
    if (appM) { app = appM[1].trim(); continue; }
    const featM = line.match(/^Feature:\s*(.+)$/i);
    if (featM) { feature = featM[1].replace(/\(.*\)/, '').trim(); continue; }
    const tagsM = line.match(/^Tags:\s*(.+)$/i);
    if (tagsM) { tags.push(...tagsM[1].split(',').map((t) => t.trim()).filter(Boolean)); continue; }
    if (inSteps) {
      const stepM = line.match(/^(?:\d+[.)]|[-*])\s+(.+)$/);
      if (stepM) steps.push(stepM[1].trim());
      continue;
    }
    if (inElements) {
      // "phrase: logicalName" (also accepts "=" and "->")
      const mapM = line.match(/^(.+?)\s*(?::|=|-?>)\s*([A-Za-z0-9_]+)$/);
      if (mapM) elementMap[mapM[1].trim()] = mapM[2].trim();
    }
  }
  return { name: name || fallbackName, app, feature, tags, steps, elementMap };
}

export interface GeneratedScenario {
  code: string;
  /** Steps without a confirmed binding (generation fails when not empty) */
  unresolved: string[];
  /** Confirmed step → logical name bindings used to produce this code */
  bindings: Record<string, string>;
  /** Candidate hints for unbound steps (ranked; for the user to confirm) */
  hints: Record<string, Array<{ name: string; score: number; description?: string }>>;
}

/** A locked binding file: `<name>.bindings.json` next to the NL spec. */
export interface BindingFile {
  /** NL step text (verbatim) → confirmed logical element name */
  steps: Record<string, string>;
  updatedAt?: string;
}

/** Inline reference in a NL step: `Tap the {{loginButton}}` */
export const INLINE_REF = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

/** Extract every inline `{{logicalName}}` reference from a step. */
export function inlineRefs(step: string): string[] {
  const out: string[] = [];
  for (const m of step.matchAll(INLINE_REF)) out.push(m[1]);
  return out;
}

/** Remove inline references from a step, leaving readable prose. */
export function stripInlineRefs(step: string): string {
  return step
    .replace(INLINE_REF, '')
    .replace(/\s+([.,;:!?])/g, '$1')   // tidy " ." → "."
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Resolve the confirmed logical element for a step.
 * Precedence: inline `{{name}}` reference → locked binding file entry.
 * Returns undefined when the step has no confirmed binding.
 */
export function resolveBinding(
  step: string,
  locked: Record<string, string>,
  declared: Record<string, string> = {},
): string | undefined {
  // 1) Inline reference (highest precedence)
  const refs = inlineRefs(step);
  if (refs.length > 0) return refs[0];
  // 2) Locked binding file entry — keyed by the step text as written
  const trimmed = step.trim();
  if (locked[trimmed]) return locked[trimmed];
  const prose = stripInlineRefs(trimmed);
  if (locked[prose]) return locked[prose];
  // 3) `## Elements` declaration whose phrase matches the step
  //    (exact substring, or all significant words of the phrase present in the step)
  const lower = step.toLowerCase();
  for (const [phrase, name] of Object.entries(declared)) {
    if (!phrase || !name) continue;
    const p = phrase.toLowerCase().trim();
    if (!p) continue;
    if (lower.includes(p)) return name;
    const words = p.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    if (words.length > 0 && words.every((w) => lower.includes(w))) return name;
  }
  return undefined;
}

/**
 * Detect the DSL verb of a step (independent of the element binding).
 * Returns the TestContext method name and, for `type`, the value to enter.
 */
export function detectVerb(step: string): { method: string; value?: string } {
  const s = step.trim();
  const lower = s.toLowerCase();

  if (/^(verify|check|confirm|assert|see|expect|ensure)\b/i.test(s) || /\bis visible\b|\bare visible\b|\bvisible\b/i.test(lower)) {
    return { method: 'see' };
  }
  const typeM = s.match(/^(?:enter|type|input|fill)\s+(.*?)\s+(?:in|into|with)\s+(.*)$/i)
    ?? s.match(/^(?:type|input|enter)\s+["'`](.*?)["'`]\s+(?:in|into)\s+(.*)$/i);
  if (typeM) return { method: 'type', value: typeM[1].trim() };
  if (/\b(tap|click|press|select|open|choose)\b/i.test(s)) return { method: 'tap' };
  const swipeM = s.match(/\b(?:swipe|scroll)\s+(up|down|left|right)\b/i);
  if (swipeM) return { method: 'swipe', value: swipeM[1].toLowerCase() };
  if (/\b(scroll|swipe)\b/i.test(s)) return { method: 'scrollUntilVisible' };
  if (/\bwait\b/i.test(s)) return { method: 'waitUntil' };
  if (/\b(restart|relaunch)\b/i.test(s)) return { method: 'restartApp' };
  if (/\breset\b/i.test(s)) return { method: 'resetApp' };
  if (/\b(back|go back|navigate back)\b/i.test(s)) return { method: 'back' };
  return { method: 'tap' };
}

/**
 * Generate scenario TypeScript from an NlSpec using **confirmed bindings only**.
 *
 * A step without a confirmed binding is reported in `unresolved` (with ranked
 * candidate hints); the caller must fail in that case so an incorrect element
 * association can never be written to a test script.
 */
export function generateScenarioCode(
  spec: NlSpec,
  locators: Record<string, Locator>,
  importPath = '#framework/scenario.ts',
  locked: Record<string, string> = {},
): GeneratedScenario {
  const unresolved: string[] = [];
  const hints: GeneratedScenario['hints'] = {};
  const bindings: Record<string, string> = {};
  const body: string[] = [];

  for (const step of spec.steps) {
    const s = step.trim();
    const prose = stripInlineRefs(s);
    // Gesture/back/reset steps act on the screen, not on a logical element — no binding needed
    const noElementVerb = /^(swipe|scroll|go back|back|reset|restart)\b/i.test(prose);
    const name = noElementVerb ? undefined : resolveBinding(s, locked, spec.elementMap);

    if (!name && !noElementVerb) {
      unresolved.push(prose);
      hints[prose] = rankCandidates(prose, locators);
      body.push(`  // TODO: no confirmed element binding for: ${prose}`);
      continue;
    }

    if (name && !locators[name]) {
      unresolved.push(prose);
      hints[prose] = [];
      body.push(`  // TODO: bound element "${name}" is not defined in locators/`);
      continue;
    }

    if (name) bindings[s.trim()] = name;
    const { method, value } = detectVerb(s);
    if (method === 'type') body.push(`  await t.type('${name}', ${JSON.stringify(value ?? '')}); // ${prose}`);
    else if (method === 'swipe') body.push(`  await t.swipe('${value}'); // ${prose}`);
    else if (method === 'scrollUntilVisible') body.push(`  await t.scrollUntilVisible('${name}'); // ${prose}`);
    else if (method === 'waitUntil') body.push(`  await t.waitUntil('${name}'); // ${prose}`);
    else if (method === 'restartApp') body.push(`  await t.restartApp(); // ${prose}`);
    else if (method === 'resetApp') body.push(`  await t.resetApp(); // ${prose}`);
    else if (method === 'back') body.push(`  await t.back(); // ${prose}`);
    else body.push(`  await t.${method}('${name}'); // ${prose}`);
  }

  const opts: string[] = [];
  if (spec.app) opts.push(`app: '${spec.app}'`);
  if (spec.tags.length > 0) opts.push(`tags: [${spec.tags.map((t) => `'${t}'`).join(', ')}]`);
  opts.push('beforeEach: async (t) => t.resetApp()');

  const code = `/**
 * Generated from the matching *.nl.md spec by the deterministic generator.
 * Element bindings are confirmed (inline {{logicalName}} references or the locked
 * *.bindings.json) — edit the .nl.md and re-run \`npm run gen:scenarios\` to update.
 */
import { scenario } from '${importPath}';

scenario(${JSON.stringify(spec.name)}, async (t) => {
${body.join('\n')}
}, { ${opts.join(', ')} });
`;

  return { code, unresolved, bindings, hints };
}
