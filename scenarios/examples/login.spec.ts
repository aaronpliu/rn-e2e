/**
 * Example scenarios demonstrating the DSL syntax.
 *
 * These are bound to the `lexue` app so they work out of the box with the included
 * locator registry. Forkers can use them as a template and replace the app/logical
 * names for their own project.
 *
 * NOTE: these are illustrative examples, not business test cases — the real Lexue
 * scenarios live under scenarios/lexue/<feature>/.
 */
import { scenario } from '../../src/scenario.ts';

scenario('Example - student login and home greeting', async (t) => {
  await t.tap('studentRoleButton');
  await t.see('usernameField');
  await t.see('passwordField');
  await t.tap('loginButton');
  await t.see('welcomeText');
}, { app: 'lexue', tags: ['example'], beforeEach: async (t) => t.resetApp() });

scenario('Example - login then open Chinese subject', async (t) => {
  await t.tap('studentRoleButton');
  await t.tap('loginButton');
  await t.waitUntil('welcomeText');
  await t.tap('chineseCard');
  await t.see('schoolLifeUnit');
}, { app: 'lexue', tags: ['example'], beforeEach: async (t) => t.resetApp() });
