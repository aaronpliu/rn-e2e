/**
 * Vision fallback engine (integration example / stub).
 *
 * Purpose: when Appium cannot find an element on an RN iOS deep tree at all
 * (XCTest's 62-level hard limit that Appium 4 cannot bypass), switch to a
 * screenshot + OCR/template-matching engine.
 *
 * This is intentionally minimal — it only demonstrates the integration shape:
 * in a real project, replace find-by-text with PaddleOCR / OpenCV / agent-device MCP
 * (Shopify reached 98% stability with PaddleOCR + OpenCV; see README).
 *
 * No QA-side change needed: scenarios and the element registry are reused as-is;
 * just write `engine: 'vision'` on the scenario.
 */
import type { DeviceAppPair, Engine } from '../types.ts';

export class VisionEngine implements Engine {
  readonly name = 'vision';

  async start(_pair: DeviceAppPair): Promise<void> {
    throw new Error(
      'VisionEngine is an integration stub. Wire your OCR/vision backend here (e.g. PaddleOCR+OpenCV, agent-device MCP).',
    );
  }

  async stop(): Promise<void> {}
  async openApp(): Promise<void> {}
  async restartApp(): Promise<void> {}
  async resetApp(): Promise<void> {}
  async tap(_logicalName: string): Promise<void> {}
  async longPress(_logicalName: string): Promise<void> {}
  async type(_logicalName: string, _text: string): Promise<void> {}
  async clear(_logicalName: string): Promise<void> {}
  async scrollUntilVisible(_logicalName: string): Promise<void> {}
  async swipe(_direction: 'down' | 'up' | 'left' | 'right'): Promise<void> {}
  async isVisible(_logicalName: string): Promise<boolean> {
    return false;
  }
  async getText(_logicalName: string): Promise<string> {
    return '';
  }
  async back(): Promise<void> {}
  async dismissKeyboard(): Promise<void> {}
  async openDeepLink(_url: string): Promise<void> {}
  async screenshot(_path: string): Promise<string> {
    return '';
  }
  async startVideo(): Promise<void> {}
  async stopVideo(path: string): Promise<string> {
    return path;
  }
}
