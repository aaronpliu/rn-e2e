/**
 * Recording client for the optional Appium recorder plugin.
 *
 * The plugin (`appium-recorder-plugin`, Apache-2.0) records the Appium commands a
 * session executes — whichever client sends them — and exposes the recording
 * through `executeScript('recorder: …')`:
 *
 *   recorder: start | stop | pause | resume | clear | get
 *
 * `recorder: get` returns the recorded steps plus a markdown summary of the
 * locators that were used. Because every action reaches the device through
 * Appium, the recording is a structured action trace (not raw touches), which is
 * what we need to generate a test script.
 *
 * The plugin is optional: `isRecorderAvailable()` probes it and every function
 * fails with an actionable message when it is missing.
 */
import type { Browser } from 'webdriverio';

/** One recorded command from the session. */
export interface RecordedStep {
  /** 1-based sequence number */
  n: number;
  /** ISO timestamp */
  t: string;
  /** The Appium action that was recorded */
  action: 'click' | 'type' | 'clear' | 'gesture' | 'keys' | 'read' | 'execute' | string;
  /** The element the action applied to (with the locator that found it) */
  element?: {
    elementId?: string;
    /** Appium locator strategy, e.g. 'accessibility id', 'id', 'xpath' */
    strategy?: string | null;
    /** The locator value that was used */
    selector?: string | null;
    description?: string;
  };
  /** Text that was typed (password fields are redacted by the plugin) */
  value?: string;
  /** True when the value came from a password field */
  secret?: boolean;
  /** Raw gesture payload (for `gesture` actions) */
  actions?: unknown;
  /** For `read` actions: what was read */
  what?: string;
}

/** The payload returned by `recorder: get`. */
export interface RecordingPayload {
  sessionId?: string;
  state?: string;
  active?: boolean;
  /** Number of recorded steps (the list itself is in `stepList`) */
  steps?: number;
  /** The recorded steps (only present with `includeSteps: true`) */
  stepList?: RecordedStep[];
  /** One compact line per step with its locator */
  locatorsMd?: string;
  /** Supported code formats of the plugin */
  formats?: string[];
  code?: string;
}

/** Raised when the recorder plugin is not available in the current Appium server. */
export class RecorderUnavailableError extends Error {
  /** The original message reported by the Appium server / plugin. */
  readonly detail?: string;

  constructor(detail?: string) {
    super(
      'Appium recorder plugin is not available on this server.' +
        (detail ? ` (${detail})` : '') +
        '\nInstall it with: npm run appium:install:recorder' +
        '\n(or manually: appium plugin install --source=npm appium-recorder-plugin, then start the server with --use-plugins=recorder)',
    );
    this.name = 'RecorderUnavailableError';
    this.detail = detail;
  }
}

/**
 * Call a `recorder: …` command on the session.
 *
 * The plugin intercepts the raw W3C `execute/sync` script when it is exactly
 * `recorder: <command>`. WebdriverIO's `executeScript()` insists on a function
 * body, so we send the raw HTTP request instead.
 */
async function recorderCall(
  client: Browser,
  command: 'start' | 'stop' | 'pause' | 'resume' | 'clear' | 'get',
  args: unknown[] = [],
): Promise<unknown> {
  const sessionId = client.sessionId;
  if (!sessionId) throw new RecorderUnavailableError('no active session');
  const base = process.env.APPIUM_URL ?? `http://${process.env.APPIUM_HOST ?? '127.0.0.1'}:${process.env.APPIUM_PORT ?? 4723}`;
  const url = `${base.replace(/\/$/, '')}/session/${sessionId}/execute/sync`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ script: `recorder: ${command}`, args }),
    });
  } catch (error) {
    throw new RecorderUnavailableError(error instanceof Error ? error.message : String(error));
  }
  const text = await response.text();
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  if (!response.ok) {
    const value = (parsed as { value?: { message?: string } })?.value;
    const message = value?.message ?? (typeof parsed === 'string' ? parsed : `HTTP ${response.status}`);
    if (process.env.E2E_VERBOSE === '1') console.error('[recorder] command', command, '->', response.status, message);
    throw new RecorderUnavailableError(message);
  }
  const value = (parsed as { value?: unknown })?.value;
  if (value && typeof value === 'object' && 'message' in (value as Record<string, unknown>)) {
    throw new RecorderUnavailableError(String((value as { message?: string }).message));
  }
  return value ?? parsed;
}

/**
 * True when the Appium server has the recorder plugin.
 *
 * `recorder: get` fails on a session that is not recording; the plugin's own
 * "This session is not being recorded" message proves the plugin is loaded.
 * We deliberately do NOT start/stop here: a stopped recording is final and
 * cannot be restarted, so probing must not end the recording.
 */
export async function isRecorderAvailable(client: Browser): Promise<boolean> {
  try {
    await recorderCall(client, 'get');
    return true;
  } catch (error) {
    const detail =
      error instanceof RecorderUnavailableError
        ? error.detail ?? ''
        : error instanceof Error
          ? error.message
          : String(error);
    return /not being recorded/i.test(detail);
  }
}

/** Start recording this session. */
export async function startRecording(client: Browser): Promise<void> {
  await recorderCall(client, 'start');
}

/** Stop recording and return the recorded steps. */
export async function stopRecording(client: Browser): Promise<RecordingPayload> {
  await recorderCall(client, 'stop');
  const payload = (await recorderCall(client, 'get', [{ includeSteps: true }])) as RecordingPayload;
  return payload ?? {};
}

/** The recorded steps of a recording payload (the plugin returns them in `stepList`). */
export function recordedSteps(payload: RecordingPayload): RecordedStep[] {
  return payload.stepList ?? [];
}

/** The recorded steps of the current recording (without stopping it). */
export async function getRecording(client: Browser): Promise<RecordingPayload> {
  return ((await recorderCall(client, 'get', [{ includeSteps: true }])) as RecordingPayload) ?? {};
}
