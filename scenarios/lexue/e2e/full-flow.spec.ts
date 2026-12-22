/**
 * Lexue app real-use-case scenario: student login → Chinese subject → open a task
 *
 * This is a QA-maintained scenario file written in business language, with no Appium API.
 * Element definitions live in src/locators.ts (testID preferred, content-desc fallback).
 *
 * Prerequisites (all configuration-driven, no code changes):
 *  - App info: config/apps.json (key = lexue)
 *  - Device info: config/devices.json
 *  - Test APK: apps/lexue-debug.apk (see appFile in apps.json)
 *  - Run: npm run test:android -- --app lexue --device android-phone
 *
 * NOTE: Chinese strings in this file are the app's actual UI text (test data) and are
 * intentionally kept in Chinese.
 */
import { scenario } from '../../../src/scenario.ts';

scenario(
  'Lexue - student login and open Chinese task',
  async (t) => {
    // ---------- 1. Login ----------
    await t.tap('studentRoleButton');      // Select the "Student" role → account and password auto-fill
    await t.see('usernameField');          // Assert the account field is filled
    await t.see('passwordField');          // Assert the password field is filled
    await t.tap('loginButton');            // Tap Login
    await t.see('welcomeText');            // Assert login succeeded (home-page greeting visible)

    // ---------- 2. Select the Chinese subject ----------
    await t.tap('chineseCard');            // Enter the "Chinese" subject page
    await t.see('schoolLifeUnit');         // Assert the unit list is visible

    // ---------- 3. Open a concrete task ----------
    await t.tap('firstTask');              // Open "大青树下的小学"
    await t.see('taskTitle');              // Assert the task detail title is visible
  },
  { app: 'lexue', tags: ['e2e', 'regression'], beforeEach: async (t) => t.resetApp() }, // binds to the "lexue" key in apps.json
);
