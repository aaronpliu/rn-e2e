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
  /**
   * Explicit NL phrase → logical element mapping declared in the spec, e.g.
   *   `Student role: studentRoleButton`
   * Overrides fuzzy matching for that phrase (exact, deterministic).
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
      if (mapM) elementMap[mapM[1].trim().toLowerCase()] = mapM[2].trim();
    }
  }
  return { name: name || fallbackName, app, feature, tags, steps, elementMap };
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

/**
 * Minimum score required to accept a match. Below this the phrase is treated as
 * unmatched (reported as a TODO) instead of guessing a wrong element.
 */
export const MIN_MATCH_SCORE = 3;

/**
 * Bilingual UI vocabulary: common English QA wording → Chinese UI labels.
 * Used when a locator's aliases are the app's real (Chinese) UI text, so that
 * English natural-language steps still resolve to the right logical element.
 */
const UI_SYNONYMS: Array<[RegExp, string[]]> = [
  [/\bstudent\b|student role|learner/i, ['学生']],
  [/\bteacher\b|teacher role/i, ['教师']],
  [/\badmin(?:istrator)?\b/i, ['管理员']],
  [/\bguest\b/i, ['访客']],
  [/\bparent\b/i, ['家长']],
  [/\blogin\b|log in|sign in|submit login/i, ['登录']],
  [/\blogout\b|log out|sign out/i, ['退出登录', '退出']],
  [/\bregister\b|sign up/i, ['注册']],
  [/\busername\b|user name|account\b|login input/i, ['账号', '用户名', '账号输入框']],
  [/\bpassword\b|pwd/i, ['密码', '密码输入框']],
  [/\bhome\b|homepage/i, ['首页', '主页']],
  [/\bwelcome\b|greeting|hello/i, ['欢迎', '欢迎语']],
  [/\bprofile\b|\bme\b|mine/i, ['我的', '个人中心']],
  [/\bcourse(s)?\b/i, ['课程']],
  [/\btask(s)?\b/i, ['任务']],
  [/\bschool life\b/i, ['校园生活']],
  [/\barena\b|ranked match|battle/i, ['排位赛', '对战']],
  [/\bchinese\b/i, ['语文']],
  [/\benglish\b/i, ['英语']],
  [/\bmath\b|mathematics/i, ['数学']],
  [/\bsearch\b/i, ['搜索']],
  [/\bsettings?\b/i, ['设置']],
  [/\bnext\b/i, ['下一步']],
  [/\bconfirm\b|\bok\b/i, ['确定', '确认']],
  [/\bcancel\b/i, ['取消']],
  [/\bsubmit\b/i, ['提交']],
  [/\bsave\b/i, ['保存']],
  [/\bdelete\b|remove/i, ['删除']],
  [/\bback\b/i, ['返回']],
  [/\bchinese subject\b/i, ['语文']],
];

/** Extract synonym hints (Chinese UI labels) that the phrase implies. */
function synonymHints(phrase: string): string[] {
  const out: string[] = [];
  for (const [re, words] of UI_SYNONYMS) {
    if (re.test(phrase)) out.push(...words);
  }
  return out;
}

/** Tokenize a phrase into comparable words (latin words + CJK characters). */
function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const words = lower.match(/[a-z0-9]+/g) ?? [];
  const cjk = [...lower].filter((c) => /[一-鿿]/.test(c));
  return [...words, ...cjk];
}

/** True when the alias looks like a generated technical id rather than UI text. */
function isTechnicalAlias(alias: string): boolean {
  return /^[a-z0-9]+([-_.][a-z0-9]+)+$/i.test(alias) && /\d/.test(alias);
}

/**
 * Score a single alias against a phrase.
 * - Exact word-boundary hits score highest (avoid "login" matching "loginTextinput1").
 * - CJK substring hits score by length (Chinese has no word boundaries).
 */
function scoreAlias(phrase: string, alias: string): number {
  const p = phrase.toLowerCase();
  const a = alias.toLowerCase().trim();
  if (!a) return 0;
  if (/[一-鿿]/.test(a)) {
    // CJK: plain substring match, scored by alias length
    return p.includes(a) ? a.length + 5 : 0;
  }
  // Latin: require a word boundary so "login" does not match "loginTextinput1"
  const escaped = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
  if (re.test(p)) return a.length + 5;
  // Whole-token equality inside a compound alias (e.g. alias "login button" vs phrase "login")
  if (p.split(/[^a-z0-9]+/).includes(a)) return a.length + 3;
  return 0;
}

/** Match a phrase to a logical element via aliases/description/name. */
export function matchLogicalName(
  phrase: string,
  locators: Record<string, Locator>,
  options: { preferNonButton?: boolean } = {},
): Match | undefined {
  const hints = synonymHints(phrase);
  let best: Match | undefined;

  for (const [name, loc] of Object.entries(locators)) {
    let score = 0;

    // 1) Direct alias hits (UI text, English aliases)
    for (const alias of loc.aliases ?? []) {
      score = Math.max(score, scoreAlias(phrase, alias));
    }

    // 2) Synonym hints (English phrase → Chinese UI label used by the app)
    if (hints.length > 0) {
      for (const alias of loc.aliases ?? []) {
        for (const hint of hints) {
          if (alias.toLowerCase() === hint.toLowerCase()) score = Math.max(score, hint.length + 6);
          else if (alias.toLowerCase().includes(hint.toLowerCase())) score = Math.max(score, hint.length + 2);
        }
      }
    }

    // 3) Description words (only meaningful, distinctive words)
    if (score === 0 && loc.description) {
      const words = loc.description.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
      const hit = words.filter((w) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(phrase.toLowerCase())).length;
      if (hit > 0) score = hit * 2;
    }

    // 4) The logical name itself appearing in the phrase
    if (score === 0 && phrase.toLowerCase().includes(name.toLowerCase())) score = name.length;

    if (score > 0) {
      if (options.preferNonButton && looksLikeButton(loc)) score = Math.max(1, score - 10);
      if (!best || score > best.score) best = { name, score };
    }
  }

  // Reject weak/guessed matches — report a TODO instead
  if (!best || best.score < MIN_MATCH_SCORE) return undefined;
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
      // Latin aliases need a word boundary so "login" does not match "loginTextinput1"
      const boundaryOk = /[一-鿿]/.test(a)
        || idx >= 0
        || new RegExp(`(^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(p);
      if (boundaryOk && a.length > bestScore) {
        bestScore = a.length;
        bestPos = idx >= 0 ? idx : p.length;
      }
    }
    if (bestScore >= MIN_MATCH_SCORE) hits.push({ name, pos: bestPos, score: bestScore });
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
 * Resolve an explicit NL phrase → logical element mapping for a step.
 * The mapped phrase must appear in the step text; the verb comes from the step.
 */
export function explicitMappingFor(
  step: string,
  elementMap: Record<string, string>,
): { name: string; verb: 'tap' | 'see' } | undefined {
  const lower = step.toLowerCase();
  for (const [phrase, name] of Object.entries(elementMap)) {
    if (!phrase || !name) continue;
    if (!lower.includes(phrase.toLowerCase())) continue;
    const verb: 'tap' | 'see' = /\b(verify|check|confirm|assert|see|expect|ensure)\b|visible/i.test(step) ? 'see' : 'tap';
    return { name, verb };
  }
  return undefined;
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

    // 0) Explicit mapping from the spec wins over fuzzy matching
    const explicit = explicitMappingFor(s, spec.elementMap);
    if (explicit) {
      body.push(`  await t.${explicit.verb}('${explicit.name}'); // ${s}`);
      continue;
    }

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
