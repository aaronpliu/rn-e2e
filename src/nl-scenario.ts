/**
 * Deterministic natural-language → scenario generator (zero LLM calls).
 *
 * Parses a `*.nl.md` spec's numbered steps, matches each step's intent + logical
 * element (via locator aliases/descriptions), and produces a `*.spec.ts` using only
 * DSL verbs from TestContext.
 *
 * This is a best-effort fallback for simple, well-phrased specs. When a step cannot
 * be matched confidently it records a TODO comment instead of guessing silently, so
 * QA / the scenario-author skill can review and refine.
 */
import type { Locator } from './locators.ts';

export interface NlSpec {
  name: string;
  app?: string;
  feature?: string;
  tags: string[];
  steps: string[];
}

/** Parse a `*.nl.md` spec file. */
export function parseNlSpec(markdown: string, fallbackName: string): NlSpec {
  const lines = markdown.split('\n');
  let name = '';
  let app: string | undefined;
  let feature: string | undefined;
  const tags: string[] = [];
  const steps: string[] = [];
  let inSteps = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('# ') && !name) { name = line.slice(2).trim(); continue; }
    if (line.startsWith('## ')) { inSteps = /step/i.test(line); continue; }
    const appM = line.match(/^App:\s*(.+)$/i);
    if (appM) { app = appM[1].trim(); continue; }
    const featM = line.match(/^Feature:\s*(.+)$/i);
    if (featM) { feature = featM[1].replace(/\(.*\)/, '').trim(); continue; }
    const tagsM = line.match(/^Tags:\s*(.+)$/i);
    if (tagsM) { tags.push(...tagsM[1].split(',').map((t) => t.trim()).filter(Boolean)); continue; }
    if (inSteps) {
      const stepM = line.match(/^(?:\d+[.)]|[-*])\s+(.+)$/);
      if (stepM) steps.push(stepM[1].trim());
    }
  }
  return { name: name || fallbackName, app, feature, tags, steps };
}

interface Match {
  name: string;
  score: number;
}

/** True when the locator description/aliases look like an action button. */
function looksLikeButton(loc: Locator): boolean {
  const d = (loc.description ?? '').toLowerCase();
  if (/\bbutton\b/.test(d)) return true;
  if ((loc.aliases ?? []).some((a) => /\b(start|open|tap|select)\b/i.test(a))) return true;
  return false;
}

/** Match a phrase to a logical element via aliases/description/name. */
export function matchLogicalName(
  phrase: string,
  locators: Record<string, Locator>,
  options: { preferNonButton?: boolean } = {},
): Match | undefined {
  const p = phrase.toLowerCase();
  let best: Match | undefined;
  for (const [name, loc] of Object.entries(locators)) {
    let score = 0;
    for (const alias of loc.aliases ?? []) {
      const a = alias.toLowerCase();
      if (a && p.includes(a)) score = Math.max(score, a.length);
    }
    if (score === 0 && loc.description) {
      const words = loc.description.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      const hit = words.filter((w) => p.includes(w)).length;
      if (hit > 0) score = hit;
    }
    // Prefer names literally appearing in the phrase
    if (score === 0 && p.includes(name.toLowerCase())) score = name.length;
    if (score > 0) {
      if (options.preferNonButton && looksLikeButton(loc)) score = Math.max(1, score - 10);
      if (!best || score > best.score) best = { name, score };
    }
  }
  return best;
}

/** Find every logical element whose alias/name appears in the phrase (ordered by appearance). */
export function matchAllLogicalNames(
  phrase: string,
  locators: Record<string, Locator>,
): string[] {
  const p = phrase.toLowerCase();
  const hits: Array<{ name: string; pos: number; score: number }> = [];
  for (const [name, loc] of Object.entries(locators)) {
    let bestScore = 0;
    let bestPos = -1;
    const candidates = [...(loc.aliases ?? []), name];
    for (const alias of candidates) {
      const a = alias.toLowerCase();
      if (!a) continue;
      const idx = p.indexOf(a);
      if (idx >= 0 && a.length > bestScore) {
        bestScore = a.length;
        bestPos = idx;
      }
    }
    if (bestScore > 0) hits.push({ name, pos: bestPos, score: bestScore });
  }
  // Remove overlapping duplicates (e.g. "login" and "login button" both matching same span)
  hits.sort((a, b) => a.pos - b.pos || b.score - a.score);
  const chosen: Array<{ name: string; pos: number; len: number }> = [];
  for (const h of hits) {
    const overlaps = chosen.some((c) => h.pos < c.pos + c.len && c.pos < h.pos + h.score);
    if (!overlaps) chosen.push({ name: h.name, pos: h.pos, len: h.score });
  }
  return chosen.sort((a, b) => a.pos - b.pos).map((c) => c.name);
}

export interface GeneratedScenario {
  code: string;
  /** Steps that could not be mapped (kept as TODO) */
  unresolved: string[];
}

/**
 * Generate scenario TypeScript from an NlSpec, using the loaded locator registry
 * for element matching. Returns the code and any unresolved steps.
 */
export function generateScenarioCode(
  spec: NlSpec,
  locators: Record<string, Locator>,
  importPath = '#framework/scenario.ts',
): GeneratedScenario {
  const unresolved: string[] = [];
  const body: string[] = [];
  let lastTapped: string | undefined;

  // Flatten compound steps: "select the Student role, verify X, then tap Login"
  // becomes three steps, so each maps to one DSL verb.
  const flatSteps: string[] = [];
  for (const step of spec.steps) {
    const parts = step
      .trim()
      .replace(/\bthen\b/gi, ',')
      .split(/\s*,\s*(?=(?:tap|click|press|select|open|choose|verify|check|confirm|assert|see|expect|ensure|enter|type|input|fill|scroll|swipe|wait|restart|reset|relaunch|go|navigate)\b)/i)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length <= 1) flatSteps.push(step.trim());
    else {
      // Drop leading context clauses that contain no actionable verb (e.g. "On the login page")
      const actionRe = /\b(tap|click|press|select|open|choose|verify|check|confirm|assert|see|expect|ensure|enter|type|input|fill|scroll|swipe|wait|restart|reset|relaunch|back|go)\b/i;
      const kept = parts.filter((p, i) => i > 0 || actionRe.test(p));
      flatSteps.push(...kept);
    }
  }

  for (const step of flatSteps) {
    const s = step.trim();
    const lower = s.toLowerCase();

    // 1. Verify / see (handles "verify A and B" by splitting clauses; one element per clause)
    if (/^(verify|check|confirm|assert|see|expect|ensure)\b/i.test(s) || /is visible|are visible|visible\b/i.test(lower)) {
      const clauses = s.replace(/^.*?[:：]\s*/, '').split(/\s+(?:and|&)\s+/i);
      const matchedNames: string[] = [];
      for (const clause of clauses) {
        const m = matchLogicalName(clause, locators, { preferNonButton: true });
        if (m) matchedNames.push(m.name);
      }
      // If a verify matches the element we just tapped, try the other candidates instead
      const filtered = matchedNames.filter((n) => n !== lastTapped);
      const unique = [...new Set(filtered.length > 0 ? filtered : matchedNames)];
      if (unique.length > 0) {
        for (const n of unique) body.push(`  await t.see('${n}'); // ${s}`);
      } else {
        unresolved.push(s);
        body.push(`  // TODO: could not match element for: ${s}`);
      }
      continue;
    }

    // 2. Type / input
    const typeM = s.match(/^(?:enter|type|input|fill)\s+(.*?)\s+(?:in|into|with)\s+(.*)$/i);
    if (typeM) {
      const matched = matchLogicalName(typeM[2], locators);
      if (matched) {
        body.push(`  await t.type('${matched.name}', ${JSON.stringify(typeM[1])}); // ${s}`);
      } else {
        unresolved.push(s);
        body.push(`  // TODO: could not match element for: ${s}`);
      }
      continue;
    }

    // 3. Tap / click / open / select / press
    if (/\b(tap|click|press|select|open|choose)\b/i.test(s)) {
      const matched = matchLogicalName(s, locators);
      if (matched) {
        body.push(`  await t.tap('${matched.name}'); // ${s}`);
        lastTapped = matched.name;
      } else {
        unresolved.push(s);
        body.push(`  // TODO: could not match element for: ${s}`);
      }
      continue;
    }

    // 4. Scroll / swipe
    if (/\b(scroll|swipe)\b/i.test(s)) {
      const matched = matchLogicalName(s, locators);
      if (matched) body.push(`  await t.scrollUntilVisible('${matched.name}'); // ${s}`);
      else body.push(`  await t.swipe('down'); // ${s}`);
      continue;
    }

    // 5. Wait
    if (/\bwait\b/i.test(s)) {
      const matched = matchLogicalName(s, locators);
      if (matched) body.push(`  await t.waitUntil('${matched.name}'); // ${s}`);
      else { unresolved.push(s); body.push(`  // TODO: could not match element for: ${s}`); }
      continue;
    }

    // 6. Restart / reset
    if (/\b(restart|relaunch)\b/i.test(s)) { body.push(`  await t.restartApp(); // ${s}`); continue; }
    if (/\breset\b/i.test(s)) { body.push(`  await t.resetApp(); // ${s}`); continue; }
    if (/\b(back|go back|navigate back)\b/i.test(s)) { body.push(`  await t.back(); // ${s}`); continue; }

    unresolved.push(s);
    body.push(`  // TODO: could not match element for: ${s}`);
  }

  const opts: string[] = [];
  if (spec.app) opts.push(`app: '${spec.app}'`);
  if (spec.tags.length > 0) opts.push(`tags: [${spec.tags.map((t) => `'${t}'`).join(', ')}]`);
  opts.push('beforeEach: async (t) => t.resetApp()');

  const code = `/**
 * Generated from the matching *.nl.md spec by the deterministic generator.
 * Review TODO comments; edit the .nl.md and re-run \`npm run gen:scenarios\` to update.
 */
import { scenario } from '${importPath}';

scenario(${JSON.stringify(spec.name)}, async (t) => {
${body.join('\n')}
}, { ${opts.join(', ')} });
`;

  return { code, unresolved };
}
