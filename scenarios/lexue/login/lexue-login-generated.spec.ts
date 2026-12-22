/**
 * Generated from lexue-login.nl.md by the scenario-author skill.
 * DO NOT EDIT BY HAND — edit the .nl.md spec and regenerate with the skill.
 * CI runs this file with zero LLM calls.
 */
import { scenario } from '../../../src/scenario.ts';

scenario('Login as student and open the first Chinese task', async (t) => {
  // 1. Select the Student role on the login page
  await t.tap('studentRoleButton');
  // 2. Verify the account and password inputs are filled
  await t.see('usernameField');
  await t.see('passwordField');
  // 3. Tap Login
  await t.tap('loginButton');
  // 4. Verify the home greeting (login succeeded)
  await t.see('welcomeText');
  // 5. Open the Chinese subject
  await t.tap('chineseCard');
  // 6. Verify the School Life unit is visible
  await t.see('schoolLifeUnit');
  // 7. Open the first task
  await t.tap('firstTask');
  // 8. Verify the task title is visible
  await t.see('taskTitle');
}, { app: 'lexue', tags: ['smoke', 'login'], beforeEach: async (t) => t.resetApp() });
