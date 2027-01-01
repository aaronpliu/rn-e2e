import { defineLocators } from '../../../../src/locators.ts';

export default defineLocators({
  loginButton: {
    description: 'Login button',
    aliases: ['login', 'sign in'],
    strategies: [{ kind: 'accessibilityLabel', value: 'Login' }],
  },
  welcomeText: {
    description: 'Home greeting',
    aliases: ['welcome', 'greeting'],
    strategies: [{ kind: 'text', value: 'Welcome' }],
  },
});
