/**
 * Fuzzy scoring used **only to rank candidate hints** for an unbound step.
 *
 * This module never decides a binding by itself — a binding must always be
 * confirmed explicitly (inline `{{logicalName}}` reference or a locked
 * `<name>.bindings.json` entry). Scores here only order the suggestions shown
 * to the user when they need to confirm an element.
 */
import type { Locator } from './locators.ts';

export interface Match {
  name: string;
  score: number;
}

/** Minimum score to be shown as a candidate hint. */
export const MIN_HINT_SCORE = 3;

/**
 * Bilingual UI vocabulary: common English QA wording → Chinese UI labels.
 * Used to rank candidate hints when the app's UI text differs from the NL wording.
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
];

/** Extract synonym hints (Chinese UI labels) that the phrase implies. */
export function synonymHints(phrase: string): string[] {
  const out: string[] = [];
  for (const [re, words] of UI_SYNONYMS) {
    if (re.test(phrase)) out.push(...words);
  }
  return out;
}

/**
 * Score a single alias against a phrase.
 * - Latin aliases require a word boundary so "login" does not match "loginTextinput1".
 * - CJK aliases match by substring (Chinese has no word boundaries).
 */
export function scoreAlias(phrase: string, alias: string): number {
  const p = phrase.toLowerCase();
  const a = alias.toLowerCase().trim();
  if (!a) return 0;
  if (/[一-鿿]/.test(a)) {
    return p.includes(a) ? a.length + 5 : 0;
  }
  const escaped = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
  if (re.test(p)) return a.length + 5;
  if (p.split(/[^a-z0-9]+/).includes(a)) return a.length + 3;
  return 0;
}

/** Score one locator against a phrase. Higher is better. */
export function scoreLocator(phrase: string, name: string, loc: Locator): number {
  let score = 0;

  for (const alias of loc.aliases ?? []) {
    score = Math.max(score, scoreAlias(phrase, alias));
  }

  const hints = synonymHints(phrase);
  if (hints.length > 0) {
    for (const alias of loc.aliases ?? []) {
      for (const hint of hints) {
        if (alias.toLowerCase() === hint.toLowerCase()) score = Math.max(score, hint.length + 6);
        else if (alias.toLowerCase().includes(hint.toLowerCase())) score = Math.max(score, hint.length + 2);
      }
    }
  }

  if (score === 0 && loc.description) {
    const words = loc.description.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
    const hit = words.filter((w) =>
      new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(phrase.toLowerCase())).length;
    if (hit > 0) score = hit * 2;
  }

  if (score === 0 && phrase.toLowerCase().includes(name.toLowerCase())) score = name.length;

  return score;
}

/**
 * Rank candidate logical elements for a step — **hints only**.
 * The result is shown to the user for confirmation; it never binds automatically.
 */
export function rankCandidates(
  phrase: string,
  locators: Record<string, Locator>,
  limit = 5,
): Array<{ name: string; score: number; description?: string }> {
  return Object.entries(locators)
    .map(([name, loc]) => ({ name, score: scoreLocator(phrase, name, loc), description: loc.description }))
    .filter((c) => c.score >= MIN_HINT_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
