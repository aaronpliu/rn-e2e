/**
 * Element discovery: dumps the live UI tree of the device and extracts every
 * element's properties (resource-id / testID / text / content-desc / class /
 * bounds / accessibility id / ...), then suggests locator strategies.
 *
 * This is the authoring-time bridge that removes manual element hunting:
 *   - Android: `adb shell uiautomator dump` (no Appium needed)
 *   - iOS: Appium `getPageSource()` via a short live session
 *
 * The AI scenario-author skill calls this in `--match` mode to find the best
 * element for a natural-language step and can then auto-generate a registry entry.
 * No human needs to read the raw tree.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppConfig, DeviceConfig, Platform } from './types.ts';
import type { Strategy } from './locators.ts';

/** One discovered UI element with all properties we can extract from the tree. */
export interface DiscoveredElement {
  platform: Platform;
  className: string;
  text: string;
  contentDesc: string;
  resourceId: string;
  accessibilityId: string; // iOS accessibilityIdentifier / name
  bounds: string;
  clickable: boolean;
  enabled: boolean;
  /** Suggested locator strategies, ordered by stability (most stable first) */
  strategies: Strategy[];
}

/** Parse an XML `<node .../>` attribute safely */
function attr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`${name}="([^"]*)"`));
  return m ? m[1] : '';
}

/** Turn a raw XML page source into a normalized element list with suggested strategies. */
export function parseUiTree(xml: string, platform: Platform): DiscoveredElement[] {
  const out: DiscoveredElement[] = [];
  const nodeRe = /<node\b[^>]*\/?\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml)) !== null) {
    const tag = m[0];
    const text = attr(tag, 'text');
    const contentDesc = attr(tag, 'content-desc');
    const resourceId = attr(tag, 'resource-id');
    const accessibilityId = attr(tag, 'name') || attr(tag, 'accessibilityIdentifier');
    const className = attr(tag, 'class');
    const bounds = attr(tag, 'bounds');
    const clickable = attr(tag, 'clickable') === 'true';
    const enabled = attr(tag, 'enabled') !== 'false';

    // Keep only elements that carry any usable signal
    if (!text && !contentDesc && !resourceId && !accessibilityId && !clickable) continue;

    const strategies: Strategy[] = [];
    // Priority: stable IDs first, then labels/text.
    if (platform === 'ios') {
      if (accessibilityId) strategies.push({ kind: 'testId', value: accessibilityId });
      if (contentDesc) strategies.push({ kind: 'accessibilityLabel', value: contentDesc });
      if (text) strategies.push({ kind: 'iosPredicate', value: `label == "${text}"` });
    } else {
      if (resourceId) {
        strategies.push({ kind: 'resourceId', value: resourceId });
        // RN testID often appears as the suffix of resource-id (com.app:id/<testID>)
        const short = resourceId.split('/').pop();
        if (short && short !== resourceId) strategies.push({ kind: 'testId', value: short });
      }
      if (contentDesc) strategies.push({ kind: 'accessibilityLabel', value: contentDesc });
      if (text) strategies.push({ kind: 'text', value: text });
    }

    out.push({
      platform,
      className,
      text,
      contentDesc,
      resourceId,
      accessibilityId,
      bounds,
      clickable,
      enabled,
      strategies,
    });
  }
  return out;
}

/** Dump the live UI tree from an Android device via ADB and parse it. */
export function discoverAndroid(deviceSerial?: string): DiscoveredElement[] {
  const adb = process.env.ADB ?? 'adb';
  const serialArgs = deviceSerial ? ['-s', deviceSerial] : [];
  const remotePath = '/sdcard/window_dump.xml';
  execFileSync(adb, [...serialArgs, 'shell', 'uiautomator', 'dump', remotePath], {
    stdio: 'ignore',
  });
  const xml = execFileSync(adb, [...serialArgs, 'shell', 'cat', remotePath], {
    encoding: 'utf-8',
  });
  return parseUiTree(xml, 'android');
}

/**
 * Dump the live UI tree from an iOS device via a short Appium session.
 * Kept lazy-loaded so Android discovery does not require webdriverio at runtime.
 */
export async function discoverIos(
  device: DeviceConfig,
  app: AppConfig,
  appFile?: string,
): Promise<DiscoveredElement[]> {
  const { remote } = await import('webdriverio');
  const { resolveAppFile } = await import('../config/index.js');
  const file = appFile ?? resolveAppFile(app, 'ios');
  const caps: Record<string, unknown> = {
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:app': file ?? app.appId.ios,
    'appium:noReset': true,
    'appium:snapshotMaxDepth': 62,
    ...device.capabilities,
  };
  const client = await remote({
    hostname: process.env.APPIUM_HOST ?? '127.0.0.1',
    port: Number(process.env.APPIUM_PORT ?? 4723),
    path: '/',
    capabilities: caps as never,
    logLevel: 'error',
  });
  try {
    const xml = await client.getPageSource();
    return parseUiTree(xml, 'ios');
  } finally {
    await client.deleteSession();
  }
}

/**
 * Score discovered elements against a natural-language query (any language).
 * Returns the best matches with a simple relevance score.
 */
export function matchElements(
  elements: DiscoveredElement[],
  query: string,
  limit = 8,
): Array<DiscoveredElement & { score: number }> {
  const q = query.toLowerCase().trim();
  const terms = q.split(/[\s,，、]+/).filter((t) => t.length > 0);
  const scored = elements.map((el) => {
    const hay = [el.text, el.contentDesc, el.resourceId, el.accessibilityId, el.className]
      .join(' ')
      .toLowerCase();
    let score = 0;
    if (hay.includes(q)) score += 10;
    for (const term of terms) {
      if (hay.includes(term)) score += 2;
    }
    // Prefer elements that are actionable and have a stable id
    if (el.clickable) score += 1;
    if (el.resourceId || el.accessibilityId) score += 1;
    return { ...el, score };
  });
  return scored
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Render a human/AI-readable report of discovered elements (or matches). */
export function formatElements(elements: Array<DiscoveredElement & { score?: number }>): string {
  if (elements.length === 0) return 'No elements found (or no matches for the query).';
  return elements
    .map((el, i) => {
      const props = [
        el.score !== undefined ? `score=${el.score}` : '',
        el.className ? `class=${el.className}` : '',
        el.resourceId ? `resource-id=${el.resourceId}` : '',
        el.accessibilityId ? `accessibility-id=${el.accessibilityId}` : '',
        el.text ? `text="${el.text}"` : '',
        el.contentDesc ? `content-desc="${el.contentDesc}"` : '',
        el.bounds ? `bounds=${el.bounds}` : '',
        el.clickable ? 'clickable' : '',
      ].filter(Boolean);
      const strategies = el.strategies
        .map((s) => `${s.kind}:${s.value}`)
        .join(' | ');
      return `${i + 1}. ${props.join('  ')}\n   strategies: ${strategies || '(none)'}`;
    })
    .join('\n');
}

/** Optional: persist the raw tree for debugging */
export function saveTree(xml: string, path: string): void {
  const full = resolve(process.cwd(), path);
  writeFileSync(full, xml);
}

export function readSavedTree(path: string): string {
  const full = resolve(process.cwd(), path);
  if (!existsSync(full)) throw new Error(`Saved tree not found: ${full}`);
  return readFileSync(full, 'utf-8');
}
