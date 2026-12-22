/**
 * Generated from lexue-arena.nl.md by the scenario-author skill.
 * DO NOT EDIT BY HAND — edit the .nl.md spec and regenerate.
 * CI runs this file with zero LLM calls.
 */
import { scenario } from '../../../src/scenario.ts';

scenario('Verify the arena page and start a Chinese match', async (t) => {
  // 1. Log in as a student (verify auto-fill before submitting)
  await t.tap('studentRoleButton');
  await t.see('usernameField');
  await t.see('passwordField');
  await t.tap('loginButton');
  // 2. Verify the home page greeting
  await t.see('welcomeText');
  // 3. Open the Arena (ranked match) tab
  await t.tap('arenaTab');
  // 4. Verify the arena page title
  await t.see('arenaTitle');
  // 5. Tap the Chinese 1v1 battle button
  await t.tap('chineseArenaButton');
  // 6. Verify the Chinese match screen is shown
  await t.see('matchingStatus');
}, { app: 'lexue', tags: ['smoke', 'arena'], beforeEach: async (t) => t.resetApp() });
