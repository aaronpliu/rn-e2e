/**
 * Logical element locator table.
 *
 * QA writes only logical names in scenarios (e.g. 'loginButton'); this file defines
 * centrally how to find them on iOS / Android. Benefits:
 *   1. Business scenarios stay clean and readable;
 *   2. When Appium cannot find an element on RN iOS due to deep hierarchy, changing
 *      only this file to iOS predicate / class chain / visual locating immediately
 *      benefits every scenario — no test script changes needed.
 */

import type { Platform } from './types.ts';

/**
 * Locator strategy for one logical element.
 * Strategies are tried in order until one succeeds (fallback chain).
 */
export interface Locator {
  /** Human-readable note for QA */
  description?: string;
  /**
   * Natural-language aliases used by the scenario-author skill to map a QA's
   * plain-language request to this logical element. Include synonyms and
   * non-English terms the team may use.
   */
  aliases?: string[];
  strategies: Array<Strategy>;
}

export type Strategy =
  /** Preferred: RN testID → Android resource-id / iOS accessibility id */
  | { kind: 'testId'; value: string }
  /** Android resource-id discovered from the live UI tree (e.g. com.app:id/login_btn) */
  | { kind: 'resourceId'; value: string }
  /** iOS-only: predicate string, can bypass hierarchy depth limits */
  | { kind: 'iosPredicate'; value: string }
  /** iOS-only: class chain, locates by class path */
  | { kind: 'iosClassChain'; value: string }
  /** Visible text (use with care in localized scenarios) */
  | { kind: 'text'; value: string }
  /** Accessibility label / content-desc (WebdriverIO's ~ selector) */
  | { kind: 'accessibilityLabel'; value: string };

/**
 * Element registry: logical name → locator strategies.
 *
 * This is one of the two files QA maintains daily (the other being scenario files).
 * Add one entry when a new page element appears.
 *
 * NOTE: Chinese `value` strings below are the app's actual UI text / accessibility
 * labels (test data for the Lexue app) and are intentionally kept in Chinese.
 */
export const registry: Record<string, Locator> = {
  // ------- Lexue app real-use-case element table -------
  // Strategy order: agreed testID (to be added) → current content-desc / text (works today)
  // Once testIDs are added and rebuilt, scenarios stay untouched and the first strategy wins.

  // ------- Login page -------
  usernameField: {
    description: 'Account input field',
    aliases: ['account', 'username', 'email', '账号', '用户名'],
    strategies: [
      { kind: 'testId', value: 'login.account.input' },
      { kind: 'accessibilityLabel', value: '账号输入框' },
    ],
  },
  passwordField: {
    description: 'Password input field',
    aliases: ['password', 'pwd', '密码'],
    strategies: [
      { kind: 'testId', value: 'login.password.input' },
      { kind: 'accessibilityLabel', value: '密码输入框' },
    ],
  },
  studentRoleButton: {
    description: '"Student" role button on the login page (auto-fills account + password when selected)',
    aliases: ['student', 'student role', 'learner', '学生', '学生角色'],
    strategies: [
      { kind: 'testId', value: 'login.role.student' },
      { kind: 'accessibilityLabel', value: '学生' },
    ],
  },
  loginButton: {
    description: 'Login button',
    aliases: ['login', 'sign in', 'submit login', '登录', '登录按钮'],
    strategies: [
      { kind: 'testId', value: 'login.submit' },
      { kind: 'accessibilityLabel', value: '登录' },
    ],
  },
  welcomeText: {
    description: 'Welcome text after successful login (greeting contains the user name)',
    aliases: ['welcome', 'greeting', 'home greeting', '欢迎', '欢迎语'],
    strategies: [
      { kind: 'testId', value: 'home.greeting' },
      // The greeting prefix changes with time (下午好/晚上好/早上好), so match the stable user name.
      { kind: 'text', value: '陈奕辰' },
    ],
  },

  // ------- Bottom navigation -------
  homeTab: {
    description: 'Bottom navigation "Home"',
    aliases: ['home', 'homepage', '首页'],
    strategies: [
      { kind: 'testId', value: 'nav.home' },
      { kind: 'accessibilityLabel', value: '首页' },
    ],
  },
  coursesTab: {
    description: 'Bottom navigation "Courses"',
    aliases: ['courses', 'course', '课程'],
    strategies: [
      { kind: 'testId', value: 'nav.course' },
      { kind: 'accessibilityLabel', value: '课程' },
    ],
  },
  profileTab: {
    description: 'Bottom navigation "Profile"',
    aliases: ['profile', 'me', 'mine', '我的'],
    strategies: [
      { kind: 'testId', value: 'nav.profile' },
      { kind: 'accessibilityLabel', value: '我的' },
    ],
  },
  logoutButton: {
    description: 'Logout button on the "Profile" page',
    aliases: ['logout', 'sign out', '退出登录', '登出'],
    strategies: [
      { kind: 'testId', value: 'profile.logout' },
      { kind: 'accessibilityLabel', value: '退出登录' },
    ],
  },

  // ------- Home / subjects -------
  chineseCard: {
    description: '"Chinese" subject card on the home page',
    aliases: ['chinese', 'chinese subject', '语文', '语文科目'],
    strategies: [
      { kind: 'testId', value: 'home.subject.chinese' },
      { kind: 'text', value: '语文' },
    ],
  },
  schoolLifeUnit: {
    description: '"School Life" unit on the Chinese course page',
    aliases: ['school life', 'unit 1', '学校生活', '单元'],
    strategies: [
      { kind: 'testId', value: 'course.unit.school_life' },
      { kind: 'accessibilityLabel', value: '学校生活，共 3 课时，收起' }, // exact content-desc; changes when collapsed
      { kind: 'text', value: '学校生活' }, // stable text fallback
    ],
  },
  firstTask: {
    description: 'First concrete task "大青树下的小学"',
    aliases: ['first task', 'first lesson', '大青树下的小学', '第一课'],
    strategies: [
      { kind: 'testId', value: 'course.task.daqingshu' },
      { kind: 'accessibilityLabel', value: '大青树下的小学' },
    ],
  },
  taskTitle: {
    description: 'Title on the task detail page',
    aliases: ['task title', 'lesson title', '任务标题', '课文标题'],
    strategies: [
      { kind: 'testId', value: 'task.title' },
      { kind: 'iosPredicate', value: 'label == "大青树下的小学"' },
      { kind: 'text', value: '大青树下的小学' },
    ],
  },
};

/** Get the strategies available for a platform (iOS-only strategies are filtered out on Android) */
export function strategiesFor(logicalName: string, platform: Platform): Strategy[] {
  const locator = registry[logicalName];
  if (!locator) {
    throw new Error(
      `Unregistered logical element "${logicalName}". Add it to the registry in src/locators.ts.`,
    );
  }
  return locator.strategies.filter((s) => {
    if (s.kind === 'iosPredicate' || s.kind === 'iosClassChain') return platform === 'ios';
    if (s.kind === 'resourceId') return platform === 'android';
    return true;
  });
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
        return {
          selector: 'android=new UiSelector().textContains("' + escaped + '")',
          value: '',
        };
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
      // Native iOS strategy (4 stars), 13.7+ supports parent/child and sibling axes,
      // replacing slow XPath
      return { selector: '-ios class chain', value: strategy.value };
  }
}
