/**
 * Login page locators.
 *
 * Strategy order: agreed testID (to be added) → current content-desc / text (works today).
 * Chinese `value` strings are the app's real UI text (test data) and are intentional.
 */
import { defineLocators } from '../types.ts';

export default defineLocators({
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
});
