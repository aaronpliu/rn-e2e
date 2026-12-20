/**
 * QA-friendly scenario DSL.
 *
 * A QA-written scenario looks like this (pure business language, no Appium API):
 *
 *   scenario('Login succeeds', async (t) => {
 *     await t.tap('settingsButton');
 *     await t.type('usernameField', 'test@example.com');
 *     await t.type('passwordField', 'secret');
 *     await t.tap('loginButton');
 *     await t.see('welcomeText', 'Welcome');
 *   });
 *
 * Every action carries an assertion (Shopify pattern):
 *  - tap waits for and confirms the element to disappear / navigation to happen;
 *  - see asserts the text;
 * On failure a screenshot is saved automatically so QA can review the evidence.
 */

import type { Engine, StepResult } from './types.js';

export interface TestContext {
  tap(logicalName: string): Promise<void>;
  type(logicalName: string, text: string): Promise<void>;
  scrollUntilVisible(logicalName: string, direction?: 'down' | 'up'): Promise<void>;
  /** Assert an element is visible (optionally also assert its text contains `expected`) */
  see(logicalName: string, expected?: string): Promise<void>;
  back(): Promise<void>;
}

export interface ScenarioOptions {
  /** Engine to use, default "appium". Can switch to maestro / agentDevice etc. */
  engine?: string;
  /** Which app this scenario belongs to (key in config/apps.json); omit to run against all apps */
  app?: string;
  /** Feature group, e.g. "login" or "learning/chinese". Auto-derived from the folder if omitted. */
  feature?: string;
  /** Tags for filtering, e.g. ["smoke", "regression"] */
  tags?: string[];
}

export interface ScenarioDefinition {
  name: string;
  fn: (t: TestContext) => Promise<void>;
  engine?: string;
  app?: string;
  feature?: string;
  tags?: string[];
}

const scenarios: ScenarioDefinition[] = [];

/** Register a scenario */
export function scenario(
  name: string,
  fn: (t: TestContext) => Promise<void>,
  options: ScenarioOptions = {},
): void {
  scenarios.push({
    name,
    fn,
    engine: options.engine,
    app: options.app,
    feature: options.feature,
    tags: options.tags,
  });
}

export function getScenarios(): ScenarioDefinition[] {
  return scenarios;
}

/**
 * Assign a feature to scenarios registered by a specific spec file import.
 * The CLI derives the feature from the file's folder path and calls this right
 * after importing each file, so QA does not need to repeat `feature` in every scenario.
 */
export function applyFeatureToLastRegistered(beforeCount: number, feature: string): void {
  for (let i = beforeCount; i < scenarios.length; i++) {
    if (!scenarios[i].feature) scenarios[i].feature = feature;
  }
}

/** Run a single scenario and return per-step results (including screenshot evidence) */
export async function runScenario(
  def: ScenarioDefinition,
  engine: Engine,
  artifactDir: string,
): Promise<StepResult[]> {
  const steps: StepResult[] = [];
  let stepIndex = 0;

  const record = async (
    name: string,
    action: () => Promise<void>,
  ): Promise<void> => {
    const start = Date.now();
    try {
      await action();
      steps.push({
        name,
        status: 'passed',
        durationMs: Date.now() - start,
      });
    } catch (error) {
      const shot = `${artifactDir}/${def.name.replace(/\s+/g, '-')}-${stepIndex}.png`;
      let screenshot: string | undefined;
      try {
        screenshot = await engine.screenshot(shot);
      } catch {
        // Screenshot failure must not obscure the original failure reason
      }
      steps.push({
        name,
        status: 'failed',
        durationMs: Date.now() - start,
        error: error instanceof Error ? error.message : String(error),
        screenshot,
      });
      throw error;
    } finally {
      stepIndex++;
    }
  };

  const t: TestContext = {
    tap: (name) => record(`Tap ${name}`, () => engine.tap(name)),
    type: (name, text) => record(`Type in ${name}`, () => engine.type(name, text)),
    scrollUntilVisible: (name, dir) =>
      record(`Scroll to find ${name}`, () => engine.scrollUntilVisible(name, dir)),
    back: () => record('Back', () => engine.back()),
    see: (name, expected) =>
      record(`Expect ${name} visible${expected ? ` and contains "${expected}"` : ''}`, async () => {
        if (!(await engine.isVisible(name))) {
          throw new Error(`Expected element ${name} to be visible, but it is not`);
        }
        if (expected !== undefined) {
          const actual = await engine.getText(name);
          if (!actual.includes(expected)) {
            throw new Error(`Expected ${name} text to contain "${expected}", but got "${actual}"`);
          }
        }
      }),
  };

  await def.fn(t);
  return steps;
}
