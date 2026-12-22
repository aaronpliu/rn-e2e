# Mobile E2E Framework (Appium 4 core · pluggable engines)

A mobile UI automation skeleton built for **human QA**: QA writes business scenarios, the framework handles Appium interaction, automatic assertions, and evidence capture. Appium 4 is the primary engine, but the design keeps room for other engines (Maestro / Detox / agent-device / visual OCR) to work around Appium's weak spots — **without making the project complex**.

---

## 1. Design principles

1. **QA writes business language only**: no Appium API, no selectors, no XPath in scenarios.
2. **Every action carries an assertion**: following Shopify's pattern — action = assertion (see `src/scenario.ts`) — flakiness is reduced at the source.
3. **Locators managed by page**: every element is registered once in a page file under `src/locators/pages/` (auto-merged by `src/locators/index.ts`); changing strategy happens in one place.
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
├── scenarios/                ← organized by feature folder
│   ├── <app>/<feature>/*.spec.ts   ← e.g. lexue/login, lexue/e2e
│   ├── <app>/<feature>/*.nl.md     ← natural-language specs (source of truth)
│   └── examples/                   ← generic example scenarios
├── src/
│   ├── types.ts              ← core types + engine interface
│   ├── locators/             ← element registry, one file per page (QA-maintained)
│   │   ├── pages/*.ts        ← login.ts / home.ts / course.ts / profile.ts ...
│   │   ├── index.ts          ← auto-merges pages, detects duplicate names
│   │   └── types.ts          ← locator types + selector conversion
│   ├── locators.ts           ← re-export shim (existing imports keep working)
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

### 4.1 Register elements (`src/locators/pages/<page>.ts`)

Each page has its own file (e.g. `login.ts`, `home.ts`, `course.ts`). Elements from all
page files are auto-merged by `src/locators/index.ts`; **logical names must be unique
across all pages** (duplicates throw at load time).

```ts
// src/locators/pages/login.ts
import { defineLocators } from '../types.ts';

export default defineLocators({
  loginButton: {
    description: 'Login button',
    aliases: ['login', 'sign in', '登录'],
    strategies: [
      { kind: 'testId', value: 'login.submit' },                  // preferred: RN testID
      { kind: 'iosPredicate', value: 'label == "Login"' },        // iOS deep-tree fallback
      { kind: 'text', value: 'Login' },                           // last resort
    ],
  },
});
```

To cover a new screen: QA describes it in plain language and uses the **locator-author**
skill — the agent discovers elements from the live device and generates
`src/locators/pages/<page>.ts` automatically. Page files are **auto-loaded** by
`src/locators/index.ts` (no index edit needed). Run `npm run locators` to see all
registered elements grouped by page.

**Strategies are tried in order**; the first one that finds the element wins. This is the seed of multi-engine fallback: no dependency on a single capability.

#### How a test case resolves a locator (the code path)

A scenario contains **only a logical name**, never a real selector. At runtime:

```
scenario: t.tap('chineseArenaButton')
  → src/scenario.ts        engine.tap('chineseArenaButton')
  → src/engines/AppiumEngine.ts  find(): strategiesFor(name, platform)
  → src/locators/index.ts  registry[name]  (merged from all pages/*.ts at startup)
  → src/locators/pages/arena.ts  actual strategies
  → toWdioSelector()       WebdriverIO selector → device
```

Notes:
- `src/locators/index.ts` auto-loads every `src/locators/pages/*.ts` and merges them into `registry`.
- `strategiesFor()` filters out iOS-only strategies on Android and vice versa, then `find()` tries each strategy in order (with short polling for screens still rendering).
- Because of this indirection, changing a locator (e.g. after adding RN testIDs) needs **only a page-file edit** — no scenario or engine changes.
- `npm run locators` prints every logical name grouped by page with its strategy kinds.

#### Duplicate logical names

A logical name must be **unique across all pages** — it is a global key. If two page files define the same name, the framework **fails fast at load time** with a clear error (before any test runs):

```
Error: Duplicate locator "arenaTitle" (in zz-duplicate-test.ts, already defined in arena).
Logical names must be unique across all pages.
```

How to handle it:
- **Same logical element in both files?** Keep it in one page file only and delete the other.
- **Actually two different elements that happen to share a word?** Give them distinct names, e.g. `loginButton` vs `submitOrderButton`, and update the affected scenarios.
- **Same UI element used across pages?** Keep one definition and reference that logical name from all scenarios (do not duplicate it).

The AI authoring skills check `npm run locators` before adding a name and will reuse an existing one or ask you to choose a different name.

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

#### Available DSL actions (`TestContext`)

| Category | Verb | Purpose |
|---|---|---|
| Actions | `tap(name)` / `longPress(name)` | Tap / long-press an element |
| | `type(name, text)` / `clear(name)` | Type into / clear an input |
| | `scrollUntilVisible(name, dir?)` / `swipe(dir)` | Scroll to a target / free swipe (`down`/`up`/`left`/`right`) |
| | `back()` / `dismissKeyboard()` | Navigate back / hide keyboard |
| | `openDeepLink(url)` / `restartApp()` | Deep link / terminate + relaunch |
| Assertions | `see(name, expected?)` | Assert visible (and optionally text contains `expected`) |
| | `dontSee(name)` | Assert NOT visible |
| | `assertText(name, expected)` | Assert text contains `expected` |
| Condition waits | `waitUntil(name)` / `waitGone(name)` | Wait for element to appear / disappear |
| Escape hatch | `UNSAFE_pause(ms)` | Fixed wait — deliberately discouraged; prefer condition waits |

Every verb is recorded as a step in JUnit / HTML reports; failures auto-capture a screenshot.

### 4.3 Authoring scenarios in natural language (no code needed)

QA does not have to write TypeScript. Use the **scenario-author** skill and just describe
the flow in plain language (any language):

> "Log in as a student, verify the greeting, open the Chinese subject, open the first task, verify the title."

The agent reads `AGENTS.md`, `src/locators/pages/*.ts` (each element has `description` + `aliases`)
and existing scenarios, then writes a `scenarios/*.spec.ts` using only DSL verbs.
If a step has no matching logical element, the agent auto-discovers it from the live
device (`npm run discover`) and generates the registry entry — no invented selectors.

Natural-language specs can be kept as the source of truth:

```
scenarios/lexue-login.nl.md               ← QA writes/edits this (plain language)
scenarios/lexue-login-generated.spec.ts   ← generated by the skill; CI runs this
```

- `npm run gen:scenarios` checks every `*.nl.md` has a generated counterpart.
- CI runs only generated `.spec.ts` with **zero LLM calls** — AI authors once, CI stays deterministic.

Skill locations: `.claude/skills/scenario-author/SKILL.md` (mirror: `scenario-author.skill.md`).

### 4.4 Element auto-discovery (no manual property lookup)

The AI never has to guess element properties. When a natural-language step has no
matching logical element, the `scenario-author` skill discovers it from the **live app**:

```bash
# Ask QA to open the target screen on a connected device, then:
npm run discover -- --platform android --match "login button"
npm run discover -- --platform android                    # every element on the screen
npm run discover -- --platform ios --app lexue --device ios-phone
```

This dumps the real UI tree and prints every element's properties — `resource-id`,
`text`, `content-desc`, `accessibility-id`, `class`, `bounds`, `clickable` — plus
suggested locator strategies ordered by stability. `--match` filters by plain-language
words. The agent picks the best candidate and writes the registry entry automatically.

Example output from the Lexue login screen:
```
class=android.widget.EditText  resource-id=login-textinput-1  text="请输入账号"  content-desc="账号输入框"  clickable
   strategies: resourceId:login-textinput-1 | accessibilityLabel:账号输入框 | text:请输入账号
```

Priority when choosing: stable ID (`resource-id` / `accessibility-id`) → `content-desc`
(use this when several elements share an ID) → text → predicate → class chain.
Android discovery uses ADB directly; iOS discovery uses a short Appium session.

### 4.5 Organizing scenarios by feature

Scenarios are grouped in nested folders so files are not flat:

```
scenarios/
├── lexue/
│   ├── login/lexue-login.nl.md
│   ├── login/lexue-login-generated.spec.ts   feature = lexue/login
│   └── e2e/full-flow.spec.ts                  feature = lexue/e2e
└── examples/login.spec.ts                     feature = examples
```

The CLI discovers `.spec.ts` files recursively and derives each scenario's `feature`
from its folder path — no need to repeat it in code. Add `tags` in scenario options:

```ts
scenario('Login succeeds', async (t) => { ... }, { app: 'lexue', tags: ['smoke', 'login'] });
```

Run subsets:

```bash
npm run locators                                                    # list elements by page
npm run list                                                        # list scenarios by feature
npm run test:android -- --app lexue --feature lexue/login            # one feature
npm run test:android -- --app lexue --tag smoke                      # all smoke tests
```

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

Elements are defined in `src/locators/pages/*.ts` with **dual strategies**:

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
