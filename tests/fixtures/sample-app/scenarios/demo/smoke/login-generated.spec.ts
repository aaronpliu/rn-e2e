/**
 * Generated from the matching *.nl.md spec by the deterministic generator.
 * Element bindings are confirmed (inline {{logicalName}} references or the locked
 * *.bindings.json) — edit the .nl.md and re-run `npm run gen:scenarios` to update.
 */
import { scenario } from '#framework/scenario.ts';

scenario("Smoke: login", async (t) => {
  await t.tap('loginButton'); // Tap the.
  await t.see('welcomeText'); // Verify the is visible.
}, { app: 'demo', tags: ['smoke'], beforeEach: async (t) => t.resetApp() });
