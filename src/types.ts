/**
 * Core type definitions of the framework.
 *
 * Design goal: QA writes scenarios against these simple, platform-independent
 * concepts and never touches the native Appium / WebdriverIO APIs directly.
 */

export type Platform = 'ios' | 'android';

/**
 * App configuration (from config/apps.json): decoupled from devices so multiple
 * apps are supported. The same app can have different bundle IDs / packages and
 * install packages on iOS and Android.
 */
export interface AppConfig {
  /** Key in the config file, e.g. "myapp" */
  key: string;
  /** Human-readable name */
  name: string;
  /** App identifiers per platform (iOS bundleId / Android package) */
  appId: { ios: string; android: string };
  /** Install package path per platform (relative to project root); omit to use an already-installed app */
  appFile?: { ios?: string; android?: string };
  /** Optional: test backend URL (informational; scenarios may ignore it) */
  backend?: string;
  description?: string;
}

/** Auth configuration for an API endpoint group (secrets use ${ENV_VAR} placeholders) */
export type ApiAuth =
  | { type: 'none' }
  | { type: 'apiKey'; headerName: string; apiKey: string }
  | { type: 'bearer'; token: string }
  | {
      type: 'session';
      loginPath: string;
      loginMethod?: string;
      loginBody?: Record<string, unknown>;
      /** Dot path in the login response JSON, e.g. "accessToken" or "data.token" */
      tokenPath?: string;
      tokenHeader?: string;
      tokenPrefix?: string;
    };

export interface ApiPathConfig {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path relative to baseUrl; may contain ${var} placeholders */
  path: string;
}

export interface ApiEndpointConfig {
  baseUrl: string;
  auth?: ApiAuth;
  headers?: Record<string, string>;
  paths?: Record<string, ApiPathConfig>;
}

export interface ApiConfig {
  defaultTimeoutMs?: number;
  defaultRetries?: number;
  endpoints: Record<string, ApiEndpointConfig>;
}

/** Configuration of a logical device (simulator, emulator or real device); contains no app information */
export interface DeviceConfig {
  /** Name referenced in scenarios, e.g. "ios-sim" / "android-phone" */
  name: string;
  platform: Platform;
  /** Real device / simulator / cloud device */
  kind: 'simulator' | 'emulator' | 'device' | 'cloud';
  /** Android ADB serial (e.g. "R58M1234567X" or "emulator-5554"); pins this worker to a specific device */
  serial?: string;
  /** iOS device UDID; pins this worker to a specific iPhone */
  udid?: string;
  /** Native capabilities passed to the engine (advanced; QA does not need to touch this) */
  capabilities?: Record<string, unknown>;
}

/** Runtime pair: one device + one app */
export interface DeviceAppPair {
  device: DeviceConfig;
  app: AppConfig;
  /** Appium noReset capability: true = keep app state, false = clean install per session */
  noReset?: boolean;
}

/**
 * Engine interface: every automation backend (Appium / Maestro / agent-device ...)
 * must implement it.
 *
 * This is the only adaptation point in the framework. Adding a new framework means
 * adding one file that implements this interface and registering it; scenario
 * files never change.
 */
export interface Engine {
  readonly name: string;

  /** Start a session; which app to install/open is determined by the app + device pair */
  start(pair: DeviceAppPair): Promise<void>;
  /** End the session */
  stop(): Promise<void>;

  /** Open the app (bring it back from background / cold start) */
  openApp(): Promise<void>;
  /** Restart the app (terminate and relaunch) */
  restartApp(): Promise<void>;
  /** Tap a logical element */
  tap(logicalName: string): Promise<void>;
  /** Long-press a logical element */
  longPress(logicalName: string): Promise<void>;
  /** Type text into an element */
  type(logicalName: string, text: string): Promise<void>;
  /** Clear an input field */
  clear(logicalName: string): Promise<void>;
  /** Scroll until an element is visible */
  scrollUntilVisible(logicalName: string, direction?: 'down' | 'up'): Promise<void>;
  /** Swipe in a direction (without a specific target) */
  swipe(direction: 'down' | 'up' | 'left' | 'right'): Promise<void>;
  /** Check whether an element is visible (query only, no assertion) */
  isVisible(logicalName: string): Promise<boolean>;
  /** Read an element's text value (for assertions) */
  getText(logicalName: string): Promise<string>;
  /** Press back */
  back(): Promise<void>;
  /** Clear app data and relaunch (Android) or terminate/relaunch (iOS) */
  resetApp(): Promise<void>;
  /** Dismiss the on-screen keyboard */
  dismissKeyboard(): Promise<void>;
  /** Open a deep link (e.g. myapp://settings) */
  openDeepLink(url: string): Promise<void>;

  /** Save a screenshot to the given path and return the path */
  screenshot(path: string): Promise<string>;

  /** Optional: start screen recording of this device session */
  startVideo?(options?: { timeLimitSec?: number }): Promise<void>;
  /** Optional: stop screen recording and save the video to the given path */
  stopVideo?(path: string): Promise<string>;

  /** Optional: start recording the actions performed on this session */
  startActionRecording?(): Promise<void>;
  /** Optional: stop recording and return the recorded actions */
  stopActionRecording?(): Promise<RecordedAction[]>;
  /** Optional: the raw WebDriver client, used by the local recorder UI */
  getClient?(): unknown;
}

/** One recorded action (see `src/recorder.ts` for the full shape). */
export interface RecordedAction {
  n: number;
  t: string;
  action: string;
  element?: {
    elementId?: string;
    strategy?: string | null;
    selector?: string | null;
    description?: string;
  };
  value?: string;
  secret?: boolean;
  actions?: unknown;
  what?: string;
}

/** Result of a single step, used in reports */
export interface StepResult {
  name: string;
  status: 'passed' | 'failed';
  durationMs: number;
  /** Start/end time relative to the video recording start (ms), when video is recorded */
  videoStartMs?: number;
  videoEndMs?: number;
  error?: string;
  screenshot?: string;
}

/** One recorded video chunk (for long recordings split at the platform cap) */
export interface VideoChunkInfo {
  path: string;
  /** Start/end offsets relative to the scenario's recording start (wall clock, ms) */
  startMs: number;
  endMs: number;
  /** Actual media duration of the chunk (ms), when known */
  durationMs?: number;
}

/** Result of a scenario execution */
export interface ScenarioResult {
  name: string;
  device: string;
  engine: string;
  status: 'passed' | 'failed';
  durationMs: number;
  steps: StepResult[];
  /** Number of attempts made (1 = no retries) */
  attempts?: number;
  /** Feature folder (used as JUnit classname) */
  feature?: string;
  /** Screen recording video of the scenario (path), when --record is enabled */
  video?: string;
  /** Ordered video chunks when the recording was split (unmerged when ffmpeg is unavailable) */
  videoChunks?: VideoChunkInfo[];
  /** Playlist file path describing the chunks (written when recording is chunked) */
  videoPlaylist?: string;
  /** Timeline of steps relative to video start (ms) for replay/jump-to-step */
  timeline?: Array<{ name: string; status: 'passed' | 'failed'; startMs: number; endMs: number; durationMs: number }>;
}
