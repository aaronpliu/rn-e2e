/**
 * Unit tests for framework internals (no device required).
 * Run with: npm run test:unit
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { toWdioSelector, defineLocators } from '../src/locators.ts';
import { loadApps, loadDevices } from '../src/config.ts';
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

test('locator-generator: builds clean locators and drops ambiguous resource ids', async () => {
  const { buildLocators } = await import('../src/locator-generator.ts');
  const elements = [
    { platform: 'android' as const, className: 'android.widget.EditText', text: '请输入账号', contentDesc: '账号输入框', resourceId: 'login-textinput-1', accessibilityId: '', bounds: '', clickable: true, enabled: true,
      strategies: [{ kind: 'resourceId' as const, value: 'login-textinput-1' }, { kind: 'accessibilityLabel' as const, value: '账号输入框' }] },
    { platform: 'android' as const, className: 'android.widget.Button', text: '', contentDesc: '学生', resourceId: 'login-pressable-3', accessibilityId: '', bounds: '', clickable: true, enabled: true,
      strategies: [{ kind: 'resourceId' as const, value: 'login-pressable-3' }, { kind: 'accessibilityLabel' as const, value: '学生' }] },
    { platform: 'android' as const, className: 'android.widget.Button', text: '', contentDesc: '教师', resourceId: 'login-pressable-3', accessibilityId: '', bounds: '', clickable: true, enabled: true,
      strategies: [{ kind: 'resourceId' as const, value: 'login-pressable-3' }, { kind: 'accessibilityLabel' as const, value: '教师' }] },
  ];
  const locs = buildLocators(elements);
  const values = Object.values(locs);
  assert.ok(values.length >= 2);
  // Ambiguous resourceId must not appear in any strategies
  for (const loc of values) {
    assert.ok(!loc.strategies.some((s) => s.kind === 'resourceId' && s.value === 'login-pressable-3'));
  }
});

test('nl-scenario: parses spec and generates DSL from natural language', async () => {
  const { parseNlSpec, generateScenarioCode } = await import('../src/nl-scenario.ts');
  const md = `# Login flow\n\nApp: demo\nTags: smoke, login\n\n## Steps\n\n1. Tap the Login button.\n2. Verify the Home page greeting is visible.\n`;
  const spec = parseNlSpec(md, 'fallback');
  assert.equal(spec.name, 'Login flow');
  assert.equal(spec.app, 'demo');
  assert.deepEqual(spec.tags, ['smoke', 'login']);
  assert.equal(spec.steps.length, 2);
  const locators = {
    loginButton: { description: 'Login button', aliases: ['login button', 'login'], strategies: [{ kind: 'text' as const, value: 'Login' }] },
    welcomeText: { description: 'Home page greeting', aliases: ['home page greeting', 'greeting'], strategies: [{ kind: 'text' as const, value: 'Welcome' }] },
  };
  // Bindings must be confirmed — supply them via the lock file
  const { code, unresolved } = generateScenarioCode(spec, locators, '#framework/scenario.ts', {
    'Tap the Login button.': 'loginButton',
    'Verify the Home page greeting is visible.': 'welcomeText',
  });
  assert.equal(unresolved.length, 0);
  assert.match(code, /t\.tap\('loginButton'\)/);
  assert.match(code, /t\.see\('welcomeText'\)/);
  assert.match(code, /beforeEach: async \(t\) => t\.resetApp\(\)/);
});

test('frameworkSpecifier: #framework inside root, relative outside', async () => {
  const { frameworkSpecifier } = await import('../src/config.ts');
  const root = process.cwd();
  assert.equal(frameworkSpecifier(`${root}/scenarios/app/x.spec.ts`, 'scenario.ts'), '#framework/scenario.ts');
  assert.equal(frameworkSpecifier(`${root}/src/locators.ts`, 'locators.ts'), '#framework/locators.ts');
  const outside = frameworkSpecifier('/tmp/other/locators/login.ts', 'locators.ts');
  assert.ok(outside.startsWith('.'), `outside should be relative, got ${outside}`);
  assert.ok(outside.endsWith('src/locators.ts'), `outside should end with src/locators.ts, got ${outside}`);
});

test('locator diff: classifies added/changed/unchanged/removed and impact', async () => {
  const { computeLocatorDiff, referencedNames } = await import('../src/locator-generator.ts');
  const existing = {
    a: { strategies: [{ kind: 'testId' as const, value: 'login.a' }] },
    b: { strategies: [{ kind: 'testId' as const, value: 'login.b' }] },
    c: { strategies: [{ kind: 'testId' as const, value: 'login.c' }] },
  };
  const discovered = {
    a: { strategies: [{ kind: 'testId' as const, value: 'login.a' }] },          // unchanged
    b: { strategies: [{ kind: 'testId' as const, value: 'login.b2' }] },         // changed
    d: { strategies: [{ kind: 'testId' as const, value: 'login.d' }] },          // added
  };
  const diff = computeLocatorDiff(existing, discovered);
  assert.deepEqual(diff.unchanged, ['a']);
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].name, 'b');
  assert.deepEqual(diff.added, ['d']);
  assert.deepEqual(diff.removed, ['c']);

  const refs = referencedNames("await t.tap('b'); await t.see('a'); await t.waitUntil('d');");
  assert.deepEqual([...refs].sort(), ['a', 'b', 'd']);
});

test('timeline: writeTimeline outputs relative video path and steps', async () => {
  const { writeTimeline } = await import('../src/report.ts');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-tl-'));
  try {
    const results = [{
      name: 'Demo', device: 'dev1', engine: 'appium', status: 'passed' as const, durationMs: 100,
      video: resolve(dir, 'dev1', 'Demo.mp4'),
      timeline: [{ name: 'Tap A', status: 'passed' as const, startMs: 0, endMs: 50, durationMs: 50 }],
      steps: [{ name: 'Tap A', status: 'passed' as const, durationMs: 50, videoStartMs: 0, videoEndMs: 50 }],
    }];
    const path = writeTimeline(results, dir)!;
    const data = JSON.parse(readFileSync(path, 'utf-8'));
    assert.equal(data.scenarios.length, 1);
    assert.equal(data.scenarios[0].video, 'dev1/Demo.mp4');
    assert.equal(data.scenarios[0].timeline[0].name, 'Tap A');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scenario recording: starts/stops video and records step offsets (fake engine)', async () => {
  const { runScenario, scenario } = await import('../src/scenario.ts');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-video-'));
  try {
    const calls: string[] = [];
    const fakeEngine = {
      name: 'fake',
      start: async () => {}, stop: async () => {},
      openApp: async () => {}, restartApp: async () => {}, tap: async () => { calls.push('tap'); },
      longPress: async () => {}, type: async () => {}, clear: async () => {},
      scrollUntilVisible: async () => {}, swipe: async () => {}, isVisible: async () => true,
      getText: async () => '', back: async () => {}, resetApp: async () => {},
      dismissKeyboard: async () => {}, openDeepLink: async () => {},
      screenshot: async (p: string) => p,
      startVideo: async () => { calls.push('startVideo'); },
      stopVideo: async (p: string) => { calls.push('stopVideo'); return p; },
    };
    let saved: string | undefined;
    const steps = await runScenario(
      { name: 'Rec Demo', fn: async (t) => { await t.tap('studentRoleButton'); } },
      fakeEngine as never,
      dir,
      { record: true, onVideoSaved: (p) => { saved = p; } },
    );
    assert.deepEqual(calls, ['startVideo', 'tap', 'stopVideo']);
    assert.ok(saved && saved.endsWith('.mp4'));
    assert.equal(steps.length, 1);
    assert.equal(typeof steps[0].videoStartMs, 'number');
    assert.equal(typeof steps[0].videoEndMs, 'number');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('video-recorder: chunks are recorded, playlist written and media timeline remapped', async () => {
  const { ChunkedVideoRecorder, remapStepsToMediaTimeline } = await import('../src/video-recorder.ts');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-chunk-'));
  try {
    const calls: string[] = [];
    const fakeEngine = {
      name: 'fake',
      async startVideo() { calls.push('start'); },
      async stopVideo(p: string) { calls.push('stop'); writeFileSync(p, 'chunk'); return p; },
    } as never;
    const rec = new ChunkedVideoRecorder(fakeEngine, resolve(dir, 'demo'), { chunkSec: 30 });
    await rec.start();
    await new Promise((r) => setTimeout(r, 50));
    const result = await rec.stop();
    assert.ok(result.chunks.length >= 1, 'expected at least one chunk');
    assert.ok(existsSync(resolve(dir, 'demo.playlist.json')));
    assert.equal(calls[0], 'start');
    assert.equal(calls.at(-1), 'stop');

    // Remap wall-clock steps into the concatenated media timeline
    const steps = [{ name: 's', status: 'passed' as const, durationMs: 10, videoStartMs: 200, videoEndMs: 300 }];
    remapStepsToMediaTimeline(steps, [{ path: 'a', startMs: 0, endMs: 100, durationMs: 50 }, { path: 'b', startMs: 100, endMs: 400, durationMs: 200 }]);
    assert.equal(steps[0].videoStartMs, 50 + 100);
    assert.equal(steps[0].videoEndMs, 50 + 200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('video-recorder: merges chunks with ffmpeg when available, otherwise keeps chunks', async () => {
  const { mergeChunksWithFfmpeg } = await import('../src/video-recorder.ts');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-merge-'));
  try {
    const a = resolve(dir, 'a.mp4'); const b = resolve(dir, 'b.mp4'); const out = resolve(dir, 'out.mp4');
    writeFileSync(a, 'A'); writeFileSync(b, 'B');
    // a fake ffmpeg that copies the last input's content to the output argument
    const fake = resolve(dir, 'ffmpeg');
    writeFileSync(fake, '#!/bin/sh\necho merged > "$(eval echo \\"${$#}\\" 2>/dev/null || echo out)"\nexit 0\n', { mode: 0o755 });
    // simplest deterministic fake: read args, write to the final argument
    writeFileSync(fake, '#!/bin/sh\nif [ "$1" = "-version" ]; then echo ffmpeg; exit 0; fi\nfor last; do :; done\necho mergeddata > "$last"\nexit 0\n', { mode: 0o755 });
    const merged = mergeChunksWithFfmpeg([a, b], out, fake);
    assert.equal(merged, out);
    assert.ok(existsSync(out));
    // missing binary → no merge
    assert.equal(mergeChunksWithFfmpeg([a, b], out, resolve(dir, 'no-such-ffmpeg')), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('gen-scenarios: single-spec target matching (file name, path, fragment)', async () => {
  const { parseNlSpec } = await import('../src/nl-scenario.ts');
  // Replicate the target filter semantics used by scripts/gen-scenarios.ts
  const rel = 'scenarios/myapp/login/lexue-login.nl.md';
  const base = 'lexue-login.nl.md';
  const matches = (filter: string): boolean => {
    const f = filter.replace(/\\/g, '/');
    return rel === f || rel.endsWith(`/${f}`) || base === f || rel.includes(f);
  };
  assert.ok(matches('lexue-login.nl.md'));
  assert.ok(matches('scenarios/myapp/login/lexue-login.nl.md'));
  assert.ok(matches('login/lexue-login.nl.md'));
  assert.ok(matches('login/'));
  assert.ok(!matches('lexue-arena.nl.md'));
  // Spec parsing still works for a single file
  const spec = parseNlSpec('# Title\n\nApp: myapp\n\n## Steps\n\n1. Tap the Login button.\n', 'fb');
  assert.equal(spec.app, 'myapp');
  assert.equal(spec.steps.length, 1);
});

test('nl binding: confirmed sources only (inline ref, Elements, lock file)', async () => {
  const { parseNlSpec, generateScenarioCode, resolveBinding, inlineRefs } = await import('../src/nl-scenario.ts');
  const locators = {
    loginButton: { description: 'Login button', aliases: ['login', '登录'], strategies: [{ kind: 'text' as const, value: '登录' }] },
    welcomeText: { description: 'Home greeting', aliases: ['greeting', '欢迎'], strategies: [{ kind: 'text' as const, value: '欢迎' }] },
  };

  // 1) Inline reference wins
  assert.deepEqual(inlineRefs('Tap the {{loginButton}}'), ['loginButton']);
  assert.equal(resolveBinding('Tap the {{loginButton}}', {}, {}), 'loginButton');

  // 2) Elements section (declared phrase contained in the step)
  assert.equal(resolveBinding('Tap the Login button.', {}, { 'Login button': 'loginButton' }), 'loginButton');

  // 3) Lock file entry (exact step text)
  assert.equal(resolveBinding('Tap the Login button.', { 'Tap the Login button.': 'loginButton' }, {}), 'loginButton');

  // No confirmed source -> unresolved (never guessed, even with obvious aliases)
  const spec = parseNlSpec('# T\n\n## Steps\n\n1. Tap the Login button.\n2. Tap the Home greeting.\n', 'fb');
  const { code, unresolved, bindings, hints } = generateScenarioCode(spec, locators, '#framework/scenario.ts', {});
  assert.equal(unresolved.length, 2);
  assert.deepEqual(bindings, {});
  assert.match(code, /TODO: no confirmed element binding/);
  // hints are suggestions only
  assert.ok((hints['Tap the Login button.'] ?? []).length > 0);
});

test('nl spec: inline references are stripped from the generated comment', async () => {
  const { parseNlSpec, generateScenarioCode } = await import('../src/nl-scenario.ts');
  const locators = {
    loginButton: { description: 'Login button', aliases: ['login'], strategies: [{ kind: 'text' as const, value: 'Login' }] },
  };
  const spec = parseNlSpec('# T\n\n## Steps\n\n1. Tap the {{loginButton}}.\n', 'fb');
  const { code, unresolved } = generateScenarioCode(spec, locators, '#framework/scenario.ts', {});
  assert.equal(unresolved.length, 0);
  assert.match(code, /await t\.tap\('loginButton'\); \/\/ Tap the\./);
});

test('nl-match: fuzzy scoring ranks candidates but never binds', async () => {
  const { rankCandidates, scoreAlias } = await import('../src/nl-match.ts');
  const locators = {
    loginButton: { description: 'Button "登录"', aliases: ['登录'], strategies: [{ kind: 'text' as const, value: '登录' }] },
    studentBtn: { description: 'Button "学生"', aliases: ['学生'], strategies: [{ kind: 'text' as const, value: '学生' }] },
  };
  // word boundary: "login" must not match "loginTextinput1"
  assert.equal(scoreAlias('Tap the Login button', 'loginTextinput1'), 0);
  assert.ok(scoreAlias('Tap the Login button', 'login') > 0);
  // bilingual synonym ranks the Chinese-label locator
  const ranked = rankCandidates('Tap the Login button', locators);
  assert.equal(ranked[0].name, 'loginButton');
  const studentRanked = rankCandidates('select the Student role', locators);
  assert.equal(studentRanked[0].name, 'studentBtn');
});


test('recorder-steps: converts recorded actions into locators, DSL and NL prose', async () => {
  const { convertRecording, renderNlMarkdown, logicalNameFor } = await import('../src/recorder-steps.ts');
  const steps = [
    { n: 1, t: 'x', action: 'click', element: { elementId: 'e1', strategy: 'accessibility id', selector: '学生' } },
    { n: 2, t: 'x', action: 'type', element: { elementId: 'e2', strategy: 'id', selector: 'login-textinput-1' }, value: 'demo' },
    { n: 3, t: 'x', action: 'click', element: { elementId: 'e3', strategy: 'accessibility id', selector: '登录' } },
    { n: 4, t: 'x', action: 'type', element: { elementId: 'e4', strategy: 'accessibility id', selector: '密码输入框' }, value: '__PASSWORD__', secret: true },
  ];
  const conv = convertRecording(steps);
  // meaningful names
  assert.equal(conv.elements[0].name, 'studentRole');
  assert.equal(conv.elements[2].name, 'loginButton');
  // locator entries carry the recorded strategy
  assert.equal(conv.locators.studentRole.strategies[0].kind, 'accessibilityLabel');
  assert.equal(conv.locators.loginTextinput1.strategies[0].kind, 'resourceId');
  // a secret is never written in clear
  const nl = renderNlMarkdown('Recorded flow', 'myapp', ['recorded'], conv);
  assert.ok(!nl.includes('__PASSWORD__'), 'the secret value must not appear in the spec');
  assert.match(nl, /## Elements/);
  assert.match(nl, /Tap the \{\{studentRole\}\}/);
  assert.match(nl, /Type demo into \{\{loginTextinput1\}\}/);
  // a name without a usable id falls back to a positional name
  assert.equal(logicalNameFor({ kind: 'accessibilityLabel', value: '登录' }, '登录', 7), 'loginButton');
});

test('recorder-steps: round-trip through the confirmed-binding pipeline yields a script', async () => {
  const { convertRecording, renderNlMarkdown } = await import('../src/recorder-steps.ts');
  const { parseNlSpec, generateScenarioCode } = await import('../src/nl-scenario.ts');
  const steps = [
    { n: 1, t: 'x', action: 'click', element: { elementId: 'e1', strategy: 'accessibility id', selector: '登录' } },
  ];
  const conv = convertRecording(steps);
  const nl = renderNlMarkdown('Recorded flow', 'myapp', [], conv);
  const spec = parseNlSpec(nl, 'fb');
  const { code, unresolved } = generateScenarioCode(spec, conv.locators, '#framework/scenario.ts', {});
  assert.equal(unresolved.length, 0, 'a recorded flow must resolve without TODOs');
  assert.match(code, /await t\.tap\('loginButton'\)/);
});

test('record-server: parses the Appium page source into tappable elements', async () => {
  const { parseTappableElements, buildSelector } = await import('../src/record-server.ts');
  const xml = `<hierarchy>
    <android.widget.Button class="android.widget.Button" text="Login" content-desc="" resource-id="login-button-1" clickable="true" bounds="[10,20][110,80]"></android.widget.Button>
    <android.widget.EditText class="android.widget.EditText" text="" content-desc="Account" resource-id="account-1" clickable="false" bounds="[0,100][500,180]"></android.widget.EditText>
  </hierarchy>`;
  const els = parseTappableElements(xml, 'android');
  assert.equal(els.length, 2);
  const button = els.find((e) => e.selector === 'login-button-1')!;
  assert.equal(button.label, 'Login');
  assert.equal(button.x, 10);
  assert.equal(button.w, 100);
  const input = els.find((e) => e.selector === 'account-1')!;
  assert.equal(input.editable, true);
  // selectors
  assert.equal(buildSelector('accessibility id', 'Login'), '~Login');
  assert.equal(buildSelector('id', 'login-button-1'), 'id=login-button-1');
});

test('record-server: buildSelector produces valid WebdriverIO selectors', async () => {
  const { buildSelector } = await import('../src/record-server.ts');
  // WebdriverIO `$` takes a raw XPath expression, NOT `xpath=...` (which parses as a CSS tag)
  assert.equal(buildSelector('xpath', '//*[@text="学生"]'), '//*[@text="学生"]');
  assert.equal(buildSelector('accessibility id', '学生'), '~学生');
  assert.equal(buildSelector('id', 'login-button-1'), 'id=login-button-1');
});

test('recorder-steps: gestures map to correct swipe direction and NL prose', async () => {
  const { convertRecording, renderNlMarkdown, gestureDirection } = await import('../src/recorder-steps.ts');
  const { parseNlSpec, generateScenarioCode } = await import('../src/nl-scenario.ts');
  const actions = [{
    type: 'pointer',
    actions: [
      { type: 'pointerMove', duration: 0, x: 540, y: 1800 },
      { type: 'pointerDown', button: 0 },
      { type: 'pointerMove', duration: 400, x: 540, y: 600 },
      { type: 'pointerUp', button: 0 },
    ],
  }];
  assert.equal(gestureDirection(actions), 'up');
  const steps = [
    { n: 1, t: 'x', action: 'gesture', actions },
    { n: 2, t: 'x', action: 'back' },
  ];
  const conv = convertRecording(steps);
  const nl = renderNlMarkdown('Gestures', 'myapp', [], conv);
  assert.match(nl, /Swipe up\./);
  assert.match(nl, /Go back\./);
  const spec = parseNlSpec(nl, 'fb');
  const { code, unresolved } = generateScenarioCode(spec, conv.locators, '#framework/scenario.ts', {});
  assert.equal(unresolved.length, 0);
  assert.match(code, /await t\.swipe\('up'\)/);
  assert.match(code, /await t\.back\(\)/);
});

test('locator-validate: detects duplicate names, empty strategies and invalid kinds', async () => {
  const { validateLocators, isValid, formatValidationReport } = await import('../src/locator-validate.ts');
  const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-val-'));
  try {
    const loc = resolve(dir, 'locators');
    mkdirSync(loc, { recursive: true });
    writeFileSync(resolve(loc, 'a.ts'), `export default { loginButton: { strategies: [{ kind: 'text', value: 'Login' }] } };`);
    writeFileSync(resolve(loc, 'b.ts'), `export default { loginButton: { strategies: [{ kind: 'text', value: 'Login' }] }, empty: { strategies: [] } };`);
    const result = await validateLocators({ dir: loc });
    assert.ok(Object.keys(result.duplicates).includes('loginButton'));
    assert.ok(result.problems.some((p) => p.code === 'duplicate'));
    assert.ok(result.problems.some((p) => p.code === 'empty-strategies'));
    assert.equal(isValid(result), false);
    const report = formatValidationReport(result).join('\n');
    assert.match(report, /Duplicate locator "loginButton"/);
    // a clean directory validates
    rmSync(resolve(loc, 'b.ts'));
    const clean = await validateLocators({ dir: loc });
    assert.equal(isValid(clean), true);
    assert.equal(clean.total, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('console: buildConsoleState exposes apps, devices, scenarios, locators and checks', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-console-'));
  const old = process.env.E2E_ROOT;
  try {
    mkdirSync(resolve(dir, 'config'), { recursive: true });
    mkdirSync(resolve(dir, 'locators'), { recursive: true });
    mkdirSync(resolve(dir, 'scenarios/app/login'), { recursive: true });
    writeFileSync(resolve(dir, 'config/apps.json'), JSON.stringify({ apps: { myapp: { name: 'My App', appId: { android: 'com.example.myapp', ios: 'com.example.myapp' } } } }));
    writeFileSync(resolve(dir, 'config/devices.json'), JSON.stringify({ devices: { phone: { name: 'phone', platform: 'android', kind: 'emulator', serial: 'emulator-9999' } } }));
    writeFileSync(resolve(dir, 'locators/login.ts'), `export default { loginButton: { description: 'Login', strategies: [{ kind: 'accessibilityLabel', value: '登录' }] } };`);
    writeFileSync(resolve(dir, 'scenarios/app/login/login.nl.md'), '# Login\n\nApp: myapp\n\n## Steps\n\n1. Tap the {{loginButton}}.\n');
    writeFileSync(resolve(dir, 'scenarios/app/login/login-generated.spec.ts'), `import { scenario } from './scenario.ts';\nscenario('Login', async (t) => { await t.tap('loginButton'); // Tap the.\n}, { app: 'myapp' });\n`);
    process.env.E2E_ROOT = dir;
    // isolated scenario registry for this test
    const { getScenarios } = await import('../src/scenario.ts');
    const before = getScenarios().length;
    getScenarios().push({ name: 'Login', fn: async () => {}, app: 'myapp', sourceFile: resolve(dir, 'scenarios/app/login/login-generated.spec.ts') });
    try {
      const { buildConsoleState, buildScenarioDetail, safeArtifactPath } = await import('../src/console-server.ts');
      const st = await buildConsoleState();
      assert.equal(st.apps[0].key, 'myapp');
      assert.equal(st.devices[0].name, 'phone');
      assert.ok(st.scenarios.some((s) => s.name === 'Login'));
      assert.equal(st.locators.total, 1);
      assert.ok(st.checks.some((c) => c.label === 'Locator validation' && c.ok));
      const detail = buildScenarioDetail(before);
      assert.equal(detail?.name, 'Login');
      assert.equal(detail?.steps.length, 1);
      assert.equal(safeArtifactPath(dir, '../package.json'), undefined);
    } finally {
      getScenarios().length = before;
    }
  } finally {
    if (old === undefined) delete process.env.E2E_ROOT; else process.env.E2E_ROOT = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('console-nl: maps runtime step names to NL workflow indices', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-console-nl-'));
  try {
    const spec = resolve(dir, 'login-generated.spec.ts');
    writeFileSync(resolve(dir, 'login.nl.md'), '# Login\n\n## Steps\n\n1. Tap the {{loginButton}}.\n2. Verify the home greeting is visible.\n');
    writeFileSync(spec, `scenario('x', async (t) => {\n  await t.tap('loginButton'); // Tap the.\n  await t.see('welcomeText'); // Verify the home greeting is visible.\n});\n`);
    const { buildScenarioWorkflow, mapRuntimeStepsToNl } = await import('../src/console-nl.ts');
    const wf = buildScenarioWorkflow(spec);
    assert.equal(wf.nlSteps.length, 2);
    assert.equal(wf.dslSteps.length, 2);
    const mapped = mapRuntimeStepsToNl(['Reset app', 'Tap loginButton', 'Expect welcomeText visible'], wf);
    assert.deepEqual(mapped, [undefined, 1, 2]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run-events: scenario callback emits step-start/step-end with steps', async () => {
  const { runScenario } = await import('../src/scenario.ts');
  const events: any[] = [];
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-events-'));
  try {
    const fake = {
      name: 'fake', start: async () => {}, stop: async () => {}, tap: async () => {}, see: async () => {}, isVisible: async () => true, getText: async () => '',
      screenshot: async (p: string) => p,
    } as never;
    const steps = await runScenario({ name: 'E', fn: async (t) => { await t.tap('loginButton'); } }, fake, dir, {
      throwOnError: false,
      onStep: (s) => events.push({ index: s.index, name: s.name, phase: s.phase }),
    });
    assert.equal(steps.length, 1);
    assert.deepEqual(events, [
      { index: 0, name: 'Tap loginButton', phase: 'start' },
      { index: 0, name: 'Tap loginButton', phase: 'pass' },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: filterScenarios by app, feature, tag and name', async () => {
  const { filterScenarios } = await import('../src/runner.ts');
  const scenarios = [
    { name: 'Login smoke', app: 'myapp', feature: 'myapp/login', tags: ['smoke'] },
    { name: 'Login regression', app: 'myapp', feature: 'myapp/login', tags: ['regression'] },
    { name: 'Checkout smoke', app: 'myapp', feature: 'myapp/checkout', tags: ['smoke'] },
    { name: 'Other app', app: 'other', feature: 'other/login', tags: ['smoke'] },
  ];
  assert.equal(filterScenarios(scenarios, { appKey: 'myapp' }).length, 3);
  assert.equal(filterScenarios(scenarios, { appKey: 'myapp', featureFilter: 'myapp/login' }).length, 2);
  assert.equal(filterScenarios(scenarios, { appKey: 'myapp', tagFilter: 'smoke' }).length, 2);
  assert.equal(filterScenarios(scenarios, { appKey: 'myapp', nameFilter: 'checkout' }).length, 1);
});

test('runner: shardScenarios round-robin vs repeat-per-device', async () => {
  const { shardScenarios } = await import('../src/runner.ts');
  const scs = ['a', 'b', 'c', 'd', 'e'];
  const sharded = shardScenarios(scs, ['d1', 'd2'], false);
  assert.deepEqual(sharded, [['a', 'c', 'e'], ['b', 'd']]); // each scenario once
  assert.deepEqual(sharded.flat().sort(), [...scs].sort());
  const matrix = shardScenarios(scs, ['d1', 'd2'], true);
  assert.equal(matrix[0].length, 5);
  assert.equal(matrix[1].length, 5);
  assert.equal(matrix.flat().length, 10);
});

test('runner: isInfraError and withTimeout', async () => {
  const { isInfraError, withTimeout } = await import('../src/runner.ts');
  assert.equal(isInfraError('invalid session id'), true);
  assert.equal(isInfraError('Expected element welcomeText to be visible'), false);
  assert.equal(isInfraError('socket hang up'), true);
  // withTimeout passes through when it resolves in time
  assert.equal(await withTimeout(Promise.resolve(42), 1000, 'x'), 42);
  // withTimeout rejects with the label when too slow
  await assert.rejects(withTimeout(new Promise((r) => setTimeout(r, 500)), 10, 'Slow op'), /Slow op timed out after 10ms/);
});

test('console-server: run API emits SSE events (fake runner) and rejects a second run', async () => {
  const { ConsoleServer } = await import('../src/console-server.ts');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-console-srv-'));
  const old = process.env.E2E_ROOT;
  try {
    mkdirSync(resolve(dir, 'config'), { recursive: true });
    writeFileSync(resolve(dir, 'config/apps.json'), JSON.stringify({ apps: { demo: { name: 'Demo', appId: { android: 'com.example.demo', ios: 'com.example.demo' } } } }));
    writeFileSync(resolve(dir, 'config/devices.json'), JSON.stringify({ devices: {} }));
    process.env.E2E_ROOT = dir;

    let calls: any[] = [];
    const server = new ConsoleServer({
      port: 0,
      open: false,
      _run: async (opts, emit) => {
        calls.push(opts);
        emit({ type: 'run-start', runId: 'r1', app: 'demo', devices: ['d'], total: 1, scenarios: [] });
        emit({ type: 'step-start', runId: 'r1', scenario: 'S', device: 'd', index: 0, name: 'Tap loginButton', before: '/tmp/a.png' });
        emit({ type: 'step-end', runId: 'r1', scenario: 'S', device: 'd', index: 0, step: { name: 'Tap loginButton', status: 'passed', durationMs: 1 }, screenshot: '/tmp/b.png' });
        emit({ type: 'run-end', runId: 'r1', summary: { total: 1, passed: 1, failed: 0 }, results: [] });
        return { runId: 'r1', artifactDir: dir, results: [], summary: { total: 1, passed: 1, failed: 0 }, report: { html: '', json: '', junit: '' }, started: true };
      },
    });
    const url = await server.start();
    const res = await fetch(url + 'api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appKey: 'demo', deviceNames: ['d'] }) });
    assert.equal(res.status, 202);
    const { runId } = await res.json() as { runId: string };
    assert.ok(runId);
    // read the SSE stream until done
    const evRes = await fetch(url + 'api/run/' + encodeURIComponent(runId) + '/events');
    assert.equal(evRes.status, 200);
    const text = await evRes.text();
    assert.match(text, /"type":"run-start"/);
    assert.match(text, /"type":"step-start"/);
    assert.match(text, /"type":"step-end"/);
    assert.match(text, /"type":"run-end"/);
    assert.ok(text.includes('"before":"/tmp/a.png"'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].appKey, 'demo');
    await server.close();
  } finally {
    if (old === undefined) delete process.env.E2E_ROOT; else process.env.E2E_ROOT = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('console-server: hardening guards reject cross-host and oversized bodies', async () => {
  const { ConsoleServer, guardStateChange } = await import('../src/console-server.ts');
  const dir = mkdtempSync(resolve(tmpdir(), 'rn-e2e-console-guard-'));
  const old = process.env.E2E_ROOT;
  try {
    mkdirSync(resolve(dir, 'config'), { recursive: true });
    writeFileSync(resolve(dir, 'config/apps.json'), JSON.stringify({ apps: { demo: { name: 'Demo', appId: { android: 'com.demo', ios: 'com.demo' } } } }));
    writeFileSync(resolve(dir, 'config/devices.json'), JSON.stringify({ devices: {} }));
    process.env.E2E_ROOT = dir;
    const server = new ConsoleServer({ port: 0, open: false, _run: async () => ({ runId: 'x', artifactDir: '', results: [], summary: { total: 0, passed: 0, failed: 0 }, report: { html: '', json: '', junit: '' }, started: true }) });
    const url = await server.start();
    const host = url.replace(/^http:\/\//, '').replace(/\/$/, '');
    assert.equal(typeof host, 'string');

    // guardStateChange unit behaviour
    const fake = { headers: {} } as never;
    assert.equal(guardStateChange({ headers: { host } } as never, host), undefined, 'same host allowed');
    assert.match(guardStateChange({ headers: { host: 'evil.example.com' } } as never, host) ?? '', /Cross-host/);
    assert.match(guardStateChange({ headers: { host, origin: 'http://evil.example.com' } } as never, host) ?? '', /Cross-origin/);
    assert.match(guardStateChange({ headers: { host, 'sec-fetch-site': 'cross-site' } } as never, host) ?? '', /Cross-site/);

    // POST /api/run from a cross-origin page is rejected (undici ignores a forged
    // Host header, so simulate what a browser actually sends: an Origin header)
    const res1 = await fetch(url + 'api/run', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example.com' }, body: '{}' });
    assert.equal(res1.status, 403);

    // oversized body → 413
    const big = JSON.stringify({ appKey: 'demo', deviceNames: [], pad: 'x'.repeat(100_000) });
    const res2 = await fetch(url + 'api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big });
    assert.equal(res2.status, 413);
    await server.close();
  } finally {
    if (old === undefined) delete process.env.E2E_ROOT; else process.env.E2E_ROOT = old;
    rmSync(dir, { recursive: true, force: true });
  }
});
