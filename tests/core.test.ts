/**
 * Unit tests for framework internals (no device required).
 * Run with: npm run test:unit
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { toWdioSelector, defineLocators } from '../src/locators/types.ts';
import { loadApps, loadDevices } from '../config/index.ts';
import { writeJUnit, writeHtml, writeJson } from '../src/report.ts';
import { parseUiTree, matchElements } from '../src/discovery.ts';
import { resolveSecret } from '../src/api.ts';

test('locator strategy: testId uses ~ selector', () => {
  assert.deepEqual(toWdioSelector({ kind: 'testId', value: 'login.submit' }, 'android'), {
    selector: '~', value: 'login.submit',
  });
});

test('locator strategy: Android text uses UiSelector (Unicode safe)', () => {
  const r = toWdioSelector({ kind: 'text', value: '登录' }, 'android');
  assert.ok(r.selector.startsWith('android=new UiSelector().textContains('));
});

test('locator strategy: iOS text uses predicate', () => {
  const r = toWdioSelector({ kind: 'text', value: 'Login' }, 'ios');
  assert.equal(r.selector, '-ios predicate string');
  assert.match(r.value, /label CONTAINS/);
});

test('locator strategy: iOS predicate and class chain', () => {
  assert.equal(toWdioSelector({ kind: 'iosPredicate', value: 'label == "X"' }, 'ios').selector, '-ios predicate string');
  assert.equal(toWdioSelector({ kind: 'iosClassChain', value: '**/XCUIElementTypeButton' }, 'ios').selector, '-ios class chain');
});

test('defineLocators is identity helper', () => {
  const loc = defineLocators({ btn: { strategies: [{ kind: 'testId', value: 'btn' }] } });
  assert.equal(loc.btn.strategies[0].value, 'btn');
});

test('config validation: loadApps accepts valid apps and ignores _ keys', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-cfg-'));
  process.env.E2E_ROOT = dir;
  try {
    const cfgDir = resolve(dir, 'config');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(resolve(cfgDir, 'apps.json'), JSON.stringify({
      _comment: 'ignored',
      apps: { demo: { name: 'Demo', appId: { android: 'com.demo', ios: 'com.demo' } } },
    }));
    const apps = loadApps();
    assert.deepEqual(Object.keys(apps), ['demo']);
    assert.equal(apps.demo.key, 'demo');
  } finally {
    delete process.env.E2E_ROOT;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('config validation: loadDevices rejects bad platform', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-dev-'));
  process.env.E2E_ROOT = dir;
  try {
    const cfgDir = resolve(dir, 'config');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(resolve(cfgDir, 'devices.json'), JSON.stringify({
      devices: { bad: { name: 'bad', platform: 'windows', kind: 'device' } },
    }));
    assert.throws(() => loadDevices(), /invalid platform/);
  } finally {
    delete process.env.E2E_ROOT;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reports: JUnit standard structure + JSON + HTML relative links', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-rep-'));
  try {
    const results = [{
      name: 'Login', device: 'phone-1', engine: 'appium', status: 'failed' as const,
      durationMs: 1200, feature: 'demo/login', attempts: 1,
      steps: [
        { name: 'Tap login', status: 'passed' as const, durationMs: 200 },
        { name: 'See home', status: 'failed' as const, durationMs: 1000, error: 'not visible', screenshot: resolve(dir, 'fail.png') },
      ],
    }];
    const junit = readFileSync(writeJUnit(results, dir), 'utf-8');
    assert.match(junit, /<testcase classname="demo\/login" name="Login"/);
    assert.match(junit, /<failure message="not visible">/);
    assert.match(junit, /<system-out>/);
    const json = JSON.parse(readFileSync(writeJson(results, dir), 'utf-8'));
    assert.equal(json.total, 1);
    assert.equal(json.failed, 1);
    const html = readFileSync(writeHtml(results, dir), 'utf-8');
    assert.match(html, /<html lang="en">/);
    assert.match(html, /href="fail\.png"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('discovery: parse UI tree and match by natural language', () => {
  const xml = `<hierarchy><node text="Login" resource-id="com.app:id/login_btn" class="android.widget.Button" content-desc="登录" clickable="true" bounds="[0,0][100,50]" /></hierarchy>`;
  const els = parseUiTree(xml, 'android');
  assert.equal(els.length, 1);
  assert.equal(els[0].strategies[0].kind, 'resourceId');
  const matched = matchElements(els, '登录');
  assert.equal(matched.length, 1);
  assert.equal(matched[0].score, 14);
});

test('API: resolveSecret requires env var and registers secret', () => {
  process.env.TEST_SECRET_VAL = 'verysecret123';
  try {
    assert.equal(resolveSecret('Bearer ${TEST_SECRET_VAL}'), 'Bearer verysecret123');
    assert.throws(() => resolveSecret('${MISSING_ENV_VAR_XYZ}'), /Missing environment variable/);
  } finally {
    delete process.env.TEST_SECRET_VAL;
  }
});
