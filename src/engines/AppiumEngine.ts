/**
 * Appium 4 engine (default engine).
 *
 * Key RN handling:
 *  - testID mapping: iOS = accessibility id, Android = resource-id (WebdriverIO's ~ selector adapts automatically);
 *  - RN iOS deep accessibility tree: sets snapshotMaxDepth / pageSourceExcludedAttributes,
 *    and uses the multi-strategy fallback in locators.ts (testID → predicate → class chain → text);
 *  - All waits are condition-based (waitForExist), never fixed sleeps (Shopify pattern).
 *
 * Depends on webdriverio 9.x (supports Appium 4 / Node 20.19+).
 */
import { remote } from 'webdriverio';
// WebdriverIO 9's Browser / Element types are a global namespace; no import needed.
import type { DeviceAppPair, Engine } from '../types.ts';
import { resolveAppFile } from '../config.ts';
import type { RecordedAction } from '../types.ts';
import { strategiesFor, toWdioSelector, type Strategy } from '../locators.ts';

export class AppiumEngine implements Engine {
  readonly name = 'appium';
  private client: WebdriverIO.Browser | undefined;
  private platform: 'ios' | 'android' = 'android';
  private appId = '';
  /** Polling settings configurable via E2E_FIND_ATTEMPTS / E2E_FIND_INTERVAL_MS */
  private readonly findAttempts = Math.max(1, Number(process.env.E2E_FIND_ATTEMPTS ?? 10));
  private readonly findIntervalMs = Math.max(50, Number(process.env.E2E_FIND_INTERVAL_MS ?? 300));

  async start(pair: DeviceAppPair): Promise<void> {
    const { device, app, noReset } = pair;
    this.platform = device.platform;
    this.appId = app.appId[device.platform];

    // Resolve the install package / identifier from the app config (no hard-coded values)
    const appFile = resolveAppFile(app, device.platform);
    const appId = app.appId[device.platform];

    // Appium 4 / XCUITest 13.x W3C capabilities.
    //
    // About the RN iOS deep hierarchy (important fact, see README):
    //  - It is an Apple XCTest hard limit (AX snapshot depth capped at 62; deeper fails with
    //    kAXErrorIllegalArgument or is not returned at all). Appium 4 does not fix it;
    //    official issue #14825 is still open.
    //  - Best available mitigations: snapshotMaxDepth up to 62 (default is already 50),
    //    snapshotMaxChildren to limit wide trees, exclude irrelevant attributes, and
    //    accessibilityDeadline to fail fast instead of hanging.
    //  - Locating must use native strategies (accessibility id / predicate / class chain),
    //    never XPath (~10x slower and built on the truncated page source).
    const baseCaps: Record<string, unknown> = {
      platformName: device.platform === 'ios' ? 'iOS' : 'Android',
      'appium:automationName': device.platform === 'ios' ? 'XCUITest' : 'UiAutomator2',
      // Install the package if present; otherwise launch the already-installed app by appId
      'appium:app': appFile ?? appId,
      'appium:noReset': noReset ?? true,
      'appium:newCommandTimeout': 300,
      // ↓ RN iOS deep-tree mitigations (only meaningful on iOS)
      'appium:snapshotMaxDepth': 62,
      'appium:snapshotMaxChildren': 300,
      'appium:pageSourceExcludedAttributes': 'visible,accessible,customActions',
      'appium:waitForIdleTimeout': 0, // do not wait for idle on pure reads, reducing hangs
      'appium:animationCoolOffTimeout': 0,
      'appium:accessibilityDeadline': 2000, // WDA 16.8+: fail fast if the AX snapshot stalls
      // Pin to a specific physical device when serial/udid is configured (phone-farm safe)
      ...(device.platform === 'android' && device.serial
        ? { 'appium:udid': device.serial, 'appium:deviceSerialNumber': device.serial }
        : {}),
      ...(device.platform === 'ios' && device.udid ? { 'appium:udid': device.udid } : {}),
      ...device.capabilities,
    };

    // APPIUM_URL overrides host/port/path for remote hubs (Selenium Grid / phone-farm cloud)
    const hubUrl = process.env.APPIUM_URL;
    const remoteOpts = hubUrl
      ? { hostname: new URL(hubUrl).hostname, port: Number(new URL(hubUrl).port) || (new URL(hubUrl).protocol === 'https:' ? 443 : 80), path: new URL(hubUrl).pathname, protocol: new URL(hubUrl).protocol.replace(':', '') as 'http' | 'https' }
      : {
          hostname: process.env.APPIUM_HOST ?? '127.0.0.1',
          port: Number(process.env.APPIUM_PORT ?? 4723),
          path: '/',
        };
    this.client = await remote({
      ...remoteOpts,
      ...(process.env.APPIUM_USER ? { user: process.env.APPIUM_USER, key: process.env.APPIUM_KEY } : {}),
      capabilities: baseCaps,
      logLevel: process.env.E2E_VERBOSE === '1' ? 'info' : 'warn',
    });
  }

  async stop(): Promise<void> {
    await this.client?.deleteSession();
    this.client = undefined;
  }

  private get browser(): WebdriverIO.Browser {
    if (!this.client) throw new Error('Engine has not been started yet');
    return this.client;
  }

  async openApp(): Promise<void> {
    await this.browser.activateApp(this.appId);
  }

  async restartApp(): Promise<void> {
    await this.browser.terminateApp(this.appId);
    await this.browser.activateApp(this.appId);
    await this.waitForAppRendered();
  }

  async resetApp(): Promise<void> {
    await this.browser.terminateApp(this.appId);
    if (this.platform === 'android') {
      await this.browser.executeScript('mobile: clearApp', [{ appId: this.appId }]);
    }
    await this.browser.activateApp(this.appId);
    await this.waitForAppRendered();
  }

  /**
   * Give the app a moment to render its first screen after a (re)launch, so the
   * post-step screenshot (and a following `see`) shows the launched app instead
   * of a blank / splash frame.
   */
  private async waitForAppRendered(timeoutMs = 15000): Promise<void> {
    // After terminate + activate the page source can still describe the OLD screen
    // (or a brief launcher flash) before the splash. So: remember the pre-launch
    // tree, wait until the app has actually left that state, then wait until a
    // rendered, text-bearing first screen (different from the pre-launch tree) is back.
    const deadline = Date.now() + timeoutMs;
    let baseline = '';
    try { baseline = await this.browser.getPageSource(); } catch { /* ignore */ }
    let left = false;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        const source = await this.browser.getPageSource();
        if (!left) {
          // the launcher / splash / a different screen → we left the old state
          if (source !== baseline) left = true;
          continue;
        }
        const hasText = /text="[^"]+"|content-desc="[^"]+"/.test(source);
        if (hasText && source.length > 15000 && source !== baseline) {
          await new Promise((r) => setTimeout(r, 300));
          return;
        }
      } catch { /* keep polling */ }
    }
  }

  /** Convert a strategy into a single WebdriverIO selector argument */
  private selectorOf(strategy: Strategy): string {
    const { selector, value } = toWdioSelector(strategy, this.platform);
    // WebdriverIO's ~ prefix is itself the selector; others use `selector=value`
    if (selector === '~') return `~${value}`;
    if (selector === 'xpath') return `xpath=${value}`;
    if (selector === '-ios predicate string') return `-ios predicate string=${value}`;
    if (selector === '-ios class chain') return `-ios class chain=${value}`;
    // android= selectors carry the full expression in `selector` already
    if (selector.startsWith('android=')) return selector;
    return `${selector}=${value}`;
  }

  /**
   * Multi-strategy fallback with short polling: try strategies in order, and repeat
   * the whole cycle while the target screen is still rendering after a navigation.
   * Without this, a tap immediately after a screen transition races the render.
   */
  private async find(logicalName: string): Promise<WebdriverIO.Element> {
    const strategies = strategiesFor(logicalName, this.platform);
    let lastError: unknown;

    for (let attempt = 0; attempt < this.findAttempts; attempt++) {
      for (const strategy of strategies) {
        try {
          // WebdriverIO 9: $ returns ChainablePromiseElement; await resolves it to an Element
          const el = await this.browser.$(this.selectorOf(strategy));
          if (await el.isExisting()) return el as unknown as WebdriverIO.Element;
        } catch (error) {
          lastError = error;
          // Try the next strategy
        }
      }
      // Not present yet — the screen may still be rendering; wait briefly and retry.
      await new Promise((r) => setTimeout(r, this.findIntervalMs));
    }

    throw new Error(
      `Element "${logicalName}" not found. Tried strategies: ${strategies.map((s: Strategy) => s.kind).join(' → ')}.` +
        `\nLast error: ${String(lastError ?? 'element does not exist')}` +
        `\nHint: for the RN iOS deep-tree issue, add an iosPredicate / iosClassChain strategy in src/locators.ts.`,
    );
  }

  async tap(logicalName: string): Promise<void> {
    const el = await this.find(logicalName);
    await el.waitForExist({ timeout: 10000 });
    await el.waitForDisplayed({ timeout: 10000 });
    await el.click();
  }

  async longPress(logicalName: string): Promise<void> {
    const el = await this.find(logicalName);
    await el.waitForDisplayed({ timeout: 10000 });
    await this.browser.executeScript('mobile: longClick', [{ elementId: await el.elementId }]);
  }

  async type(logicalName: string, text: string): Promise<void> {
    const el = await this.find(logicalName);
    await el.waitForDisplayed({ timeout: 10000 });
    await el.setValue(text);
  }

  async clear(logicalName: string): Promise<void> {
    const el = await this.find(logicalName);
    await el.waitForDisplayed({ timeout: 10000 });
    await el.clearValue();
  }

  async scrollUntilVisible(logicalName: string, direction: 'down' | 'up' = 'down'): Promise<void> {
    // Condition-based scrolling, avoiding fixed counts / sleeps
    const strategies = strategiesFor(logicalName, this.platform);
    for (let i = 0; i < 10; i++) {
      for (const strategy of strategies) {
        const el = await this.browser.$(this.selectorOf(strategy));
        if (await el.isDisplayed()) return;
      }
      await this.browser.executeScript('mobile: scroll', [{ direction }]);
    }
    throw new Error(`Element "${logicalName}" still not found after scrolling`);
  }

  async isVisible(logicalName: string): Promise<boolean> {
    // find() already polls while the screen renders; just verify display state.
    try {
      const el = await this.find(logicalName);
      return await el.isDisplayed();
    } catch {
      return false;
    }
  }

  async getText(logicalName: string): Promise<string> {
    const el = await this.find(logicalName);
    await el.waitForDisplayed({ timeout: 10000 });
    return el.getText();
  }

  async swipe(direction: 'down' | 'up' | 'left' | 'right'): Promise<void> {
    // UiAutomator2 10.x / XCUITest expose `mobile: swipeGesture`, not `mobile: swipe`.
    // Direction expresses where the finger travels: 'up' scrolls content down.
    // UiAutomator2 10.x / XCUITest expose `mobile: swipeGesture`, which requires
    // a swipe area in pixels when no element is given. `mobile: swipe` is gone.
    const vp = (await this.browser.executeScript('mobile: viewportRect', [])) as
      | { left?: number; top?: number; width: number; height: number }
      | undefined;
    const w = vp?.width ?? 1080;
    const h = vp?.height ?? 2000;
    const args = {
      direction,
      percent: 0.6,
      left: Math.round((vp?.left ?? 0) + w * 0.1),
      top: Math.round((vp?.top ?? 0) + h * 0.2),
      width: Math.round(w * 0.8),
      height: Math.round(h * 0.6),
    };
    await this.browser.executeScript('mobile: swipeGesture', [args]);
  }

  async back(): Promise<void> {
    await this.browser.back();
  }

  async dismissKeyboard(): Promise<void> {
    try {
      await this.browser.hideKeyboard();
    } catch {
      // Keyboard may already be hidden on this platform/screen; ignore.
    }
  }

  async openDeepLink(url: string): Promise<void> {
    if (this.platform === 'ios') {
      await this.browser.executeScript('mobile: deepLink', [{ url }]);
    } else {
      await this.browser.executeScript('mobile: deepLink', [{ url, package: this.appId }]);
    }
  }

  async screenshot(path: string): Promise<string> {
    await this.browser.saveScreenshot(path);
    return path;
  }

  async startVideo(options: { timeLimitSec?: number } = {}): Promise<void> {
    // Appium protocol command; Android uses adb screenrecord, iOS uses the XCUITest recorder
    const opts: Record<string, unknown> = { timeLimit: options.timeLimitSec ?? 180 };
    await this.browser.startRecordingScreen(opts);
  }

  async stopVideo(path: string): Promise<string> {
    await this.browser.saveRecordingScreen(path);
    return path;
  }

  /** Start recording the actions performed on this session (needs the Appium recorder plugin). */
  async startActionRecording(): Promise<void> {
    const { startRecording } = await import('../recorder.ts');
    await startRecording(this.browser);
  }

  /** Stop recording and return the recorded actions. */
  async stopActionRecording(): Promise<RecordedAction[]> {
    const { stopRecording, recordedSteps } = await import('../recorder.ts');
    const payload = await stopRecording(this.browser);
    return recordedSteps(payload) as RecordedAction[];
  }

  /** The raw WebDriver client (used by the local recorder UI). */
  getClient(): WebdriverIO.Browser {
    return this.browser;
  }
}
