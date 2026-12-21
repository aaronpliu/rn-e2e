/**
 * Arena / ranked-match page locators.
 *
 * Generated from live UI discovery (npm run discover) following the QA description
 * of the "排位赛" screen. Chinese strings are the app's real UI text (test data).
 *
 * Discovery note: all three arena cards share resource-id `arena-card-1`, so
 * content-desc is the stable differentiator — resource-id is intentionally NOT used
 * as the primary strategy for these cards.
 */
import { defineLocators } from '../types.ts';

export default defineLocators({
  arenaTab: {
    description: 'Bottom navigation "Arena / Ranked" tab',
    aliases: ['arena tab', 'ranked tab', '排位赛', '排位', '天梯'],
    strategies: [
      { kind: 'resourceId', value: 'student-tab-arena' },
      { kind: 'accessibilityLabel', value: ', 排位赛' },
    ],
  },
  arenaTitle: {
    description: 'Title of the ranked-match page',
    aliases: ['arena title', 'ranked title', '排位赛', '排位'],
    strategies: [
      { kind: 'text', value: '排位赛' },
    ],
  },
  chineseArenaButton: {
    description: 'Start the Chinese 1v1 match button',
    aliases: ['chinese match', 'chinese 1v1', '语文对战', '语文 1v1 对战', '开始语文'],
    strategies: [
      { kind: 'accessibilityLabel', value: '开始 语文 1v1 对战' },
      { kind: 'text', value: '语文 · 1v1 对战' },
    ],
  },
  englishArenaButton: {
    description: 'Start the English 1v1 match button',
    aliases: ['english match', 'english 1v1', '英语对战', '英语 1v1 对战', '开始英语'],
    strategies: [
      { kind: 'accessibilityLabel', value: '开始 英语 1v1 对战' },
      { kind: 'text', value: '英语 · 1v1 对战' },
    ],
  },
  mathArenaButton: {
    description: 'Start the Math 1v1 match button',
    aliases: ['math match', 'math 1v1', '数学对战', '数学 1v1 对战', '开始数学'],
    strategies: [
      { kind: 'accessibilityLabel', value: '开始 数学 1v1 对战' },
      { kind: 'text', value: '数学 · 1v1 对战' },
    ],
  },
  matchingStatus: {
    description: 'Matching-in-progress status on the match screen',
    aliases: ['matching', 'matching status', '匹配中', '寻找对手'],
    strategies: [
      { kind: 'text', value: '匹配中' },
    ],
  },
  cancelMatchButton: {
    description: 'Cancel match button on the match screen',
    aliases: ['cancel match', '取消匹配'],
    strategies: [
      { kind: 'resourceId', value: 'arena-match-button-1' },
      { kind: 'accessibilityLabel', value: '取消匹配' },
    ],
  },
});
