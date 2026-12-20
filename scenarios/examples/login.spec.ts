/**
 * Example scenarios: login flows.
 *
 * QA maintains only these files plus the element registry in src/locators.ts.
 * Scenarios are written in business language with no Appium / selector details.
 *
 * These are generic scenarios (no `app` field), so they run against any app.
 */
import { scenario } from '../../src/scenario.js';

scenario('Login - success', async (t) => {
  await t.tap('settingsButton');
  await t.type('usernameField', 'test@example.com');
  await t.type('passwordField', 'secret');
  await t.tap('loginButton');
  await t.see('welcomeText', 'Welcome');
});

scenario('Login - wrong password', async (t) => {
  await t.tap('settingsButton');
  await t.type('usernameField', 'test@example.com');
  await t.type('passwordField', 'wrong-password');
  await t.tap('loginButton');
  await t.see('loginError');
});
