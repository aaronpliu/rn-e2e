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

import type { Engine, StepResult, VideoChunkInfo } from './types.ts';
import { ApiClient, type ApiCallOptions, type ApiResponse } from './api.ts';
import { ChunkedVideoRecorder, remapStepsToMediaTimeline } from './video-recorder.ts';

/** QA-facing API helper (unified entrance for HTTP calls inside scenarios) */
export interface ScenarioApi {
  /** Call a named endpoint ("group.path") or an absolute URL */
  call(target: string, options?: ApiCallOptions): Promise<ApiResponse>;
  get(target: string, options?: Omit<ApiCallOptions, 'body'>): Promise<ApiResponse>;
  post(target: string, body?: unknown, options?: Omit<ApiCallOptions, 'body'>): Promise<ApiResponse>;
  put(target: string, body?: unknown, options?: Omit<ApiCallOptions, 'body'>): Promise<ApiResponse>;
  delete(target: string, options?: Omit<ApiCallOptions, 'body'>): Promise<ApiResponse>;
  /** Clear cached session token(s) */
  clearSession(group?: string): void;
}

/** Internal signal used to stop a scenario after a failed step was already recorded. */
class StepFailedSignal extends Error {
  constructor() {
    super('step failed');
  }
}

export interface TestContext {
  /** Tap an element by logical name */
  tap(logicalName: string): Promise<void>;
  /** Long-press an element by logical name */
  longPress(logicalName: string): Promise<void>;
  /** Type text into an element */
  type(logicalName: string, text: string): Promise<void>;
  /** Clear an input field */
  clear(logicalName: string): Promise<void>;
  /** Scroll until an element is visible */
  scrollUntilVisible(logicalName: string, direction?: 'down' | 'up'): Promise<void>;
  /** Swipe in a direction without a specific target */
  swipe(direction: 'down' | 'up' | 'left' | 'right'): Promise<void>;
  /** Assert an element is visible (optionally also assert its text contains `expected`) */
  see(logicalName: string, expected?: string): Promise<void>;
  /** Assert an element is NOT visible */
  dontSee(logicalName: string): Promise<void>;
  /** Assert an element's text contains `expected` */
  assertText(logicalName: string, expected: string): Promise<void>;
  /** Wait until an element becomes visible (condition-based, no fixed sleep) */
  waitUntil(logicalName: string): Promise<void>;
  /** Wait until an element disappears */
  waitGone(logicalName: string): Promise<void>;
  /** Press back */
  back(): Promise<void>;
  /** Clear app data and relaunch for a clean starting state */
  resetApp(): Promise<void>;
  /** Dismiss the on-screen keyboard */
  dismissKeyboard(): Promise<void>;
  /** Open a deep link (e.g. myapp://settings) */
  openDeepLink(url: string): Promise<void>;
  /** Restart the app (terminate + relaunch) */
  restartApp(): Promise<void>;
  /** Discouraged fixed wait — use waitUntil / see instead. Escapes the Shopify guardrail on purpose. */
  UNSAFE_pause(ms: number): Promise<void>;
  /** Unified API entrance for setup, data retrieval, and third-party reporting */
  api: ScenarioApi;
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
  /** Setup hook run before the scenario body (e.g. `async (t) => t.resetApp()`) */
  beforeEach?: (t: TestContext) => Promise<void>;
  /** Teardown hook run after the scenario body (even on failure) */
  afterEach?: (t: TestContext) => Promise<void>;
}

export interface ScenarioDefinition {
  name: string;
  fn: (t: TestContext) => Promise<void>;
  engine?: string;
  app?: string;
  feature?: string;
  tags?: string[];
  beforeEach?: (t: TestContext) => Promise<void>;
  afterEach?: (t: TestContext) => Promise<void>;
  /** Absolute path of the spec file that registered this scenario (set by the loader) */
  sourceFile?: string;
}

// Shared across module instances (e.g. framework CLI + external E2E_ROOT scenarios)
const globalStore = globalThis as typeof globalThis & { __rnE2eScenarios?: ScenarioDefinition[] };
const scenarios: ScenarioDefinition[] = (globalStore.__rnE2eScenarios ??= []);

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
    beforeEach: options.beforeEach,
    afterEach: options.afterEach,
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
export function applyFeatureToLastRegistered(beforeCount: number, feature: string, sourceFile?: string): void {
  for (let i = beforeCount; i < scenarios.length; i++) {
    if (!scenarios[i].feature) scenarios[i].feature = feature;
    if (sourceFile && !scenarios[i].sourceFile) scenarios[i].sourceFile = sourceFile;
  }
}

/**
 * Run a single scenario and return per-step results (including screenshot evidence).
 * By default a failed step throws after recording it; pass `throwOnError: false` to
 * receive the full partial step list (used by the CLI for accurate reporting).
 */
export interface RunScenarioOptions {
  throwOnError?: boolean;
  trace?: boolean;
  /** Record a screen video for this scenario (optional, off by default) */
  record?: boolean;
  /** Length of each video chunk in seconds (kept below the 180s Android cap). Default 150. */
  recordChunkSec?: number;
  /** Optional overall recording limit in seconds (0 = unlimited). Default 0. */
  recordTimeLimitSec?: number;
  /** Optional callback fired once recording is ready with the video start epoch */
  onVideoStart?: (startedAt: number) => void;
  /** Optional callback fired after the recording is finalised (merged video or chunk list) */
  onVideoSaved?: (path: string | undefined, chunks: VideoChunkInfo[], playlist?: string) => void;
  /**
   * Optional live step callback (used by the QA Console to show progress).
   * `phase: 'start'` fires before the action runs (with a screenshot taken at that
   * moment), `'pass'` / `'fail'` after it finished.
   */
  onStep?: (step: { index: number; name: string; phase: 'start' | 'pass' | 'fail'; screenshot?: string; step?: StepResult }) => void;
}

export async function runScenario(
  def: ScenarioDefinition,
  engine: Engine,
  artifactDir: string,
  options: RunScenarioOptions = {},
): Promise<StepResult[]> {
  const throwOnError = options.throwOnError ?? true;
  const trace = options.trace ?? false;
  const recordVideo = options.record ?? false;
  const steps: StepResult[] = [];
  let stepIndex = 0;

  // Start chunked screen recording (optional, unlimited length). Failures must not fail the scenario.
  const recorder = recordVideo
    ? new ChunkedVideoRecorder(engine, `${artifactDir}/${def.name.replace(/\s+/g, '-')}`, {
        chunkSec: options.recordChunkSec,
        timeLimitSec: options.recordTimeLimitSec,
      })
    : undefined;
  let videoStartedAt = 0;
  let videoStarted = false;
  if (recorder?.available) {
    try {
      videoStartedAt = await recorder.start();
      videoStarted = true;
      options.onVideoStart?.(videoStartedAt);
    } catch {
      videoStarted = false;
    }
  }
  const videoOffset = (): number | undefined => (videoStarted ? Date.now() - videoStartedAt : undefined);

  const record = async (
    name: string,
    action: () => Promise<void>,
  ): Promise<void> => {
    const start = Date.now();
    const vStart = videoOffset();
    let beforeShot: string | undefined;
    if (options.onStep) {
      // Screenshot at step start, so the console can show what is about to happen.
      const shot = `${artifactDir}/${def.name.replace(/\s+/g, '-')}-${stepIndex}-before.png`;
      try {
        beforeShot = await engine.screenshot(shot);
      } catch {
        // Step screenshot must never fail a step
      }
      options.onStep({ index: stepIndex, name, phase: 'start', screenshot: beforeShot });
    }
    try {
      await action();
      const vEnd = videoOffset();
      let screenshot: string | undefined;
      if (trace || options.onStep) {
        // Post-step screenshot: the state the step produced (the console shows it
        // as the step's result; --trace uses the same file in the HTML report).
        const shot = `${artifactDir}/${def.name.replace(/\s+/g, '-')}-${stepIndex}-ok.png`;
        try {
          screenshot = await engine.screenshot(shot);
        } catch {
          // Trace screenshot failure must not fail a passing step
        }
      }
      steps.push({
        name,
        status: 'passed',
        durationMs: Date.now() - start,
        videoStartMs: vStart,
        videoEndMs: vEnd,
        screenshot,
      });
      options.onStep?.({ index: stepIndex, name, phase: 'pass', screenshot: screenshot ?? beforeShot, step: steps[steps.length - 1] });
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
        videoStartMs: vStart,
        videoEndMs: videoOffset(),
        error: error instanceof Error ? error.message : String(error),
        screenshot,
      });
      options.onStep?.({ index: stepIndex, name, phase: 'fail', screenshot, step: steps[steps.length - 1] });
      if (throwOnError) throw error;
      throw new StepFailedSignal();
    } finally {
      stepIndex++;
    }
  };

  const apiClient = new ApiClient();
  /** Record an API call as a step, then return the response to the scenario. */
  const recordApi = async <T>(
    stepName: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    let result!: T;
    await record(stepName, async () => {
      result = await fn();
    });
    return result;
  };
  const api: ScenarioApi = {
    call: (target, options) => recordApi(`API call ${target}`, () => apiClient.call(target, options)),
    get: (target, options) => recordApi(`API GET ${target}`, () => apiClient.get(target, options)),
    post: (target, body, options) => recordApi(`API POST ${target}`, () => apiClient.post(target, body, options)),
    put: (target, body, options) => recordApi(`API PUT ${target}`, () => apiClient.put(target, body, options)),
    delete: (target, options) => recordApi(`API DELETE ${target}`, () => apiClient.delete(target, options)),
    clearSession: (group) => apiClient.clearSession(group),
  };

  const t: TestContext = {
    api,
    tap: (name) => record(`Tap ${name}`, () => engine.tap(name)),
    longPress: (name) => record(`Long press ${name}`, () => engine.longPress(name)),
    type: (name, text) => record(`Type in ${name}`, () => engine.type(name, text)),
    clear: (name) => record(`Clear ${name}`, () => engine.clear(name)),
    scrollUntilVisible: (name, dir) =>
      record(`Scroll to find ${name}`, () => engine.scrollUntilVisible(name, dir)),
    swipe: (direction) => record(`Swipe ${direction}`, () => engine.swipe(direction)),
    back: () => record('Back', () => engine.back()),
    resetApp: () => record('Reset app', () => engine.resetApp()),
    dismissKeyboard: () => record('Dismiss keyboard', () => engine.dismissKeyboard()),
    openDeepLink: (url) => record(`Open deep link ${url}`, () => engine.openDeepLink(url)),
    restartApp: () => record('Restart app', () => engine.restartApp()),
    UNSAFE_pause: (ms) =>
      record(`UNSAFE_pause(${ms}ms)`, () => new Promise((r) => setTimeout(r, ms))),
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
    dontSee: (name) =>
      record(`Expect ${name} NOT visible`, async () => {
        if (await engine.isVisible(name)) {
          throw new Error(`Expected element ${name} to be hidden, but it is visible`);
        }
      }),
    assertText: (name, expected) =>
      record(`Expect ${name} text contains "${expected}"`, async () => {
        const actual = await engine.getText(name);
        if (!actual.includes(expected)) {
          throw new Error(`Expected ${name} text to contain "${expected}", but got "${actual}"`);
        }
      }),
    waitUntil: (name) =>
      record(`Wait until ${name} visible`, async () => {
        if (!(await engine.isVisible(name))) {
          throw new Error(`Timed out waiting for ${name} to become visible`);
        }
      }),
    waitGone: (name) =>
      record(`Wait until ${name} gone`, async () => {
        for (let i = 0; i < 20; i++) {
          if (!(await engine.isVisible(name))) return;
          await new Promise((r) => setTimeout(r, 300));
        }
        throw new Error(`Timed out waiting for ${name} to disappear`);
      }),
  };

  try {
    if (def.beforeEach) await def.beforeEach(t);
    await def.fn(t);
  } catch (error) {
    if (!(error instanceof StepFailedSignal)) throw error;
  } finally {
    if (def.afterEach) {
      try {
        await def.afterEach(t);
      } catch {
        // Teardown failure must not hide the scenario result
      }
    }
    // Finalise recording before returning (also on failure)
    if (recorder && videoStarted) {
      try {
        const result = await recorder.stop();
        if (result.chunks.length > 0) {
          remapStepsToMediaTimeline(steps, result.chunks);
          const playlist = `${artifactDir}/${def.name.replace(/\s+/g, '-')}.playlist.json`;
          options.onVideoSaved?.(result.video, result.chunks, playlist);
        }
      } catch {
        // Recording save failure must not hide scenario result
      }
    }
  }
  return steps;
}
