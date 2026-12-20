# Mobile E2E Framework (Appium 4 core · pluggable engines)

A mobile UI automation skeleton built for **human QA**: QA writes business scenarios, the framework handles Appium interaction, automatic assertions, and evidence capture. Appium 4 is the primary engine, but the design keeps room for other engines (Maestro / Detox / agent-device / visual OCR) to work around Appium's weak spots — **without making the project complex**.

---

## 1. Design principles

1. **QA writes business language only**: no Appium API, no selectors, no XPath in scenarios.
2. **Every action carries an assertion**: following Shopify's pattern — action = assertion (see `src/scenario.ts`) — flakiness is reduced at the source.
3. **Locators managed centrally**: every element is registered once in `src/locators.ts`; when Appium cannot find it, changing strategy happens in one place.
4. **Pluggable engines**: the `Engine` interface (`src/types.ts`) is the only adaptation point. Switching frameworks never changes scenarios.
5. **Evidence first**: automatic screenshots on failure; reports in both JUnit (for CI) and HTML (for QA).

---

## 2. Project structure

```
rn-e2e/
├── README.md                 ← you are here
├── package.json
├── tsconfig.json
├── config/
│   ├── apps.json             ← app registry (multi-app, config-driven)
│   ├── devices.json          ← device registry (real / simulator / cloud)
│   └── index.ts              ← config loader (no code changes needed)
├── apps/                     ← compiled APK / app install packages
├── scenarios/
│   ├── lexue.spec.ts         ← real-use-case scenario (business language)
│   └── login.spec.ts         ← example scenarios
├── src/
│   ├── types.ts              ← core types + engine interface
│   ├── locators.ts           ← element registry (QA-maintained)
│   ├── scenario.ts           ← scenario DSL (auto-assert per step)
│   ├── report.ts             ← JUnit + HTML reports
│   ├── cli.ts                ← CLI entry point
│   └── engines/
│       ├── Engine.ts         ← engine registry (add new frameworks here)
│       ├── AppiumEngine.ts   ← default engine (Appium 4)
│       └── VisionEngine.ts   ← visual fallback integration example (stub)
└── artifacts/                ← generated: screenshots + junit.xml + report.html
```

---

## 3. Quick start (5 minutes)

```bash
cd rn-e2e
npm install
npm run doctor        # check the environment
# Start Appium 4 in another terminal:
#   appium --base-path /
# Run:
npm run test:ios -- --app lexue      # or npm run test:android -- --app lexue
# Open artifacts/<app>/<device>/report.html for results
```

---

## 4. QA daily workflow (only 2 files to edit)

### 4.1 Register elements (`src/locators.ts`)

```ts
loginButton: {
  description: 'Login button',
  strategies: [
    { kind: 'testId', value: 'login.submit' },                  // preferred: RN testID
    { kind: 'iosPredicate', value: 'label == "Login"' },        // iOS deep-tree fallback
    { kind: 'text', value: 'Login' },                           // last resort
  ],
},
```

**Strategies are tried in order**; the first one that finds the element wins. This is the seed of multi-engine fallback: no dependency on a single capability.

### 4.2 Write scenarios (`scenarios/*.spec.ts`)

```ts
scenario('Login succeeds', async (t) => {
  await t.tap('settingsButton');
  await t.type('usernameField', 'test@example.com');
  await t.type('passwordField', 'secret');
  await t.tap('loginButton');
  await t.see('welcomeText', 'Welcome');  // assert visible + text
});
```

No selectors, waits, or sleeps appear in scenarios — the framework handles them.

---

## 5. ⚠️ RN iOS deep accessibility-tree issue (verified 2026-12)

### Conclusion: Appium 4 does **not** fix this problem

- It is an **Apple XCTest hard limit**: the AX snapshot depth is capped at ~**62 levels**; deeper elements either fail with `kAXErrorIllegalArgument` or are not returned at all.
- Appium's official issue [#14825](https://github.com/appium/appium/issues/14825) (deep React Navigation + iOS) is **still open**; the docs explicitly say it "cannot be resolved from the Appium side".
- Appium 4.0 (2026-11) is a **modernization release** (ESM-only, Node 22+, W3C compliance), **not** a page-source feature update.

### What genuinely helps (already built into the skeleton)

| Mechanism | Details | Location |
|---|---|---|
| `snapshotMaxDepth: 62` | Default is already 50; RN raises it to 62 (cap). Only helps for depths 51–62 | `AppiumEngine.ts` |
| `snapshotMaxChildren: 300` | New XCUITest 13.x knob (10.26+), caps wide trees, avoids OOM/timeouts | `AppiumEngine.ts` |
| `pageSourceExcludedAttributes` | Excludes `visible,accessible,customActions` to speed up snapshots | `AppiumEngine.ts` |
| `accessibilityDeadline: 2000` | WDA 16.8+: fail fast on a stalled AX snapshot instead of hanging | `AppiumEngine.ts` |
| **Native locating first** | `accessibility id` / `-ios predicate string` / `-ios class chain` are native (5-star) and do not depend on the full page source; **class chain 13.7+ adds parent/child and sibling axes**; **never XPath** (~10x slower, built on truncated source) | `locators.ts` + `AppiumEngine.ts` |
| Fabric view flattening | RN ≥0.76 new architecture default; only layout-only containers are merged, nodes with accessibility props remain | App side |

### Fallback when the hierarchy truly fails

1. **App side (highest leverage)**: reduce nesting; add stable `testID` to key elements; `accessible={false}` on outer containers and `accessible={true}` on leaves; use native stack navigation.
2. **Diagnosis**: use `mobile: source` with `format: 'description'` / `'json'` to see what XCTest actually sees.
3. **Visual fallback**: screenshots + OCR/template matching. Shopify used **PaddleOCR + OpenCV** to raise stability from 50% to **98%** — but **their framework is not open source**. `VisionEngine.ts` is the integration point for this fallback.

---

## 6. Integrating other frameworks (keep it simple)

The `Engine` interface (`src/types.ts`) is the only adaptation point. Three steps:

1. Create `src/engines/XxxEngine.ts` implementing `Engine` (see the `VisionEngine.ts` stub);
2. Import and register it in `src/engines/Engine.ts`;
3. Write `scenario('name', fn, { engine: 'xxx' })` where needed.

**Scenario files and the element registry never change** — QA does not feel the switch.

Registered integration points:
- `appium`: default engine
- `vision`: visual fallback stub (wire PaddleOCR/OpenCV or agent-device MCP)
- Reserved: `maestro` / `detox` / `agentDevice`

**Recommended usage**:
- Most scenarios use Appium (mature, real devices, clusters);
- Switch individual scenarios stuck on RN iOS deep trees to the `vision` engine;
- Do not switch everything just "to use AI" — AI is for exploration/generation; CI gates stay deterministic.

---

## 7. CI integration

`artifacts/<app>/<device>/junit.xml` is directly consumable by GitHub Actions / Jenkins / GitLab. `report.html` and failure screenshots can be uploaded as CI artifacts. See `.github/workflows/e2e.yml`.

Real-device notes: iOS real devices need a macOS runner + Xcode + WDA signing; Android real devices can use a self-hosted runner or a cloud device farm (see `config/devices.json`).

---

## 8. Multi-app configuration + real devices

### Core: apps and devices are fully decoupled and config-driven

The framework **never hard-codes any app in code**. Adding an app only changes JSON:

**`config/apps.json` (app registry)**
```json
{
  "apps": {
    "lexue": {
      "name": "Lexue",
      "appId": { "android": "com.lexue.app", "ios": "com.lexue.app" },
      "appFile": { "android": "apps/lexue-debug.apk", "ios": "apps/lexue.app" },
      "backend": "http://10.0.2.2:3000"
    },
    "another-app": {                      ← add one entry for a new app
      "name": "Another App",
      "appId": { "android": "com.xxx.app", "ios": "com.xxx.app" },
      "appFile": { "android": "apps/xxx.apk" }
    }
  }
}
```

**`config/devices.json` (device registry, not bound to any app)**
```json
{
  "devices": {
    "android-phone": { "name": "android-phone", "platform": "android", "kind": "device" },
    "ios-phone": { "name": "ios-phone", "platform": "ios", "kind": "device", "capabilities": {...} }
  }
}
```

### Combine `--app` + `--device` at runtime

```bash
npm run test:lexue                                          # ready-made shortcut
npm run test:android -- --app lexue --device android-phone   # explicit app + device
npm run test:ios    -- --app lexue --device ios-phone        # iOS real device
```

**Scenarios bind to an app via the `app` field** (`scenarios/lexue.spec.ts`):
```ts
scenario('Lexue - login...', async (t) => { ... }, { app: 'lexue' });
```
- CLI runs only scenarios matching `--app`;
- Scenarios without `app` are generic and run against any app.

### Real device + APK in the test directory

No Computer Use needed to drive the desktop emulator — Appium drives the real device directly:

1. Put the compiled APK in `apps/` (e.g. `apps/lexue-debug.apk`);
2. Register the filename in `appFile` in `config/apps.json`;
3. Connect the real device via USB, confirm with `adb devices`;
4. Run the commands above — the install path is resolved from config automatically.

### The Lexue real-use-case scenario

`scenarios/lexue.spec.ts` contains the full flow in business language:

```
Student login → select Chinese subject → open a concrete task
```

Elements are defined in `src/locators.ts` with **dual strategies**:

```ts
studentRoleButton: {
  strategies: [
    { kind: 'testId', value: 'login.role.student' },    // ← testID to be added (preferred)
    { kind: 'accessibilityLabel', value: '学生' },       // ← current app content-desc (fallback)
  ],
},
```

Once testIDs are added and rebuilt, no scenario changes are needed; the first strategy wins and falls back to content-desc if not found.

### ⚠️ testID convention (add these in the app)

| Logical name | Suggested testID | Current app locator |
|---|---|---|
| Account input | `login.account.input` | content-desc="账号输入框" |
| Password input | `login.password.input` | content-desc="密码输入框" |
| Student role button | `login.role.student` | content-desc="学生" |
| Login button | `login.submit` | content-desc="登录" |
| Welcome text | `home.greeting` | text="下午好" |
| Bottom nav | `nav.home` / `nav.course` / `nav.profile` | content-desc="首页/课程/我的" |
| Logout | `profile.logout` | content-desc="退出登录" |
| Chinese subject card | `home.subject.chinese` | text="语文" |
| School Life unit | `course.unit.school_life` | content-desc="学校生活，共3课时…" |
| Concrete task | `course.task.daqingshu` | content-desc="大青树下的小学" |
| Task title | `task.title` | text="大青树下的小学" |

> The Chinese strings above are the app's actual UI text (test data), intentionally kept in Chinese.

After adding testIDs, Appium locating upgrades from "text/desc fallback" to "stable ID first", making tests resilient to localization and copy changes.

---

## 9. Tech stack and versions

- Node ≥ 20.19 (Appium 4 / XCUITest 13.x require Node 22+; use 22)
- `webdriverio` 9.x + Appium 4
- TypeScript (QA writes only very simple TS scenarios)
