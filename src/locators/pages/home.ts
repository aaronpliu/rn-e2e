/**
 * Home page locators, including the bottom navigation and the post-login greeting.
 */
import { defineLocators } from '../types.ts';

export default defineLocators({
  welcomeText: {
    description: 'Welcome text after successful login (greeting contains the user name)',
    aliases: ['welcome', 'greeting', 'home greeting', '欢迎', '欢迎语'],
    strategies: [
      { kind: 'testId', value: 'home.greeting' },
      // The greeting prefix changes with time (下午好/晚上好/早上好), so match the stable user name.
      { kind: 'text', value: '陈奕辰' },
    ],
  },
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
  chineseCard: {
    description: '"Chinese" subject card on the home page',
    aliases: ['chinese', 'chinese subject', '语文', '语文科目'],
    strategies: [
      { kind: 'testId', value: 'home.subject.chinese' },
      { kind: 'text', value: '语文' },
    ],
  },
});
