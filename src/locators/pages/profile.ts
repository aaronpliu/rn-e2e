/**
 * Profile page locators.
 */
import { defineLocators } from '../types.ts';

export default defineLocators({
  logoutButton: {
    description: 'Logout button on the "Profile" page',
    aliases: ['logout', 'sign out', '退出登录', '登出'],
    strategies: [
      { kind: 'testId', value: 'profile.logout' },
      { kind: 'accessibilityLabel', value: '退出登录' },
    ],
  },
});
