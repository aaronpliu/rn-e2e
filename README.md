# Mobile E2E Framework (Appium 4 core · pluggable engines)

A QA-friendly, **app-agnostic** mobile UI automation framework: QA writes business
scenarios, the framework handles Appium interaction, automatic assertions, and evidence
capture. Appium 4 is the default engine, but engines are pluggable (Maestro / Detox /
agent-device / visual OCR). No specific app is hardcoded in the framework.

---

## 1. Design principles

1. **QA writes business language only**: no Appium API, no selectors, no XPath in scenarios.
2. **Every action carries an assertion**: following Shopify's pattern — action = assertion
   (see `src/scenario.ts`) — flakiness is reduced at the source.
3. **Locators managed by page**: every element is registered once in a page file under
   `locators/` (auto-merged by `src/locators.ts`); changing strategy happens in one place.
4. **Pluggable engines**: the `Engine` interface (`src/types.ts`) is the only adaptation point.
5. **Evidence first**: automatic screenshots on failure; reports in JUnit (CI) and HTML (QA).
6. **App-agnostic core**: apps, devices, locators, and scenarios are all config/data driven.
   Use `E2E_ROOT` to point the framework at an external app test project.

---

## 2. Project structure

```
rn-e2e/                    ← framework only (no app data)
├── README.md / AGENTS.md / CONTRIBUTING.md / CHANGELOG.md / LICENSE / SECURITY.md
├── package.json / tsconfig.json
├── config/                  ← JSON templates only (apps/devices/api *.example.json)
├── src/                     ← framework core
│   ├── types.ts             ← core types + Engine interface
│   ├── config.ts            ← config loader (honors E2E_ROOT)
│   ├── locators.ts          ← locator types + defineLocators + loader (reads app-project locators/)
│   ├── scenario.ts          ← scenario DSL (auto-assert per step)
│   ├── api.ts               ← unified API helper
│   ├── discovery.ts         ← live UI-tree discovery
│   ├── device-health.ts     ← ADB / iOS preflight checks
│   ├── hooks.ts             ← global beforeAll/afterAll hooks
│   ├── report.ts            ← JUnit + JSON + HTML reports
│   ├── cli.ts               ← CLI entry point
│   └── engines/             ← Engine registry + AppiumEngine + VisionEngine
├── scripts/                 ← init / appium-start / gen-scenarios / bump-version
├── tests/                   ← framework unit tests
├── .claude/skills/          ← release-manager / locator-author / scenario-author
└── .github/                 ← CI workflow + issue/PR templates
```

An **app test project** lives outside the framework, created by `npm run init` and
pointed to with `E2E_ROOT`:

```
my-app-tests/
├── config/apps.json          ← appId / appFile
├── config/devices.json       ← devices (pin with serial/udid)
├── config/api.json           ← optional API endpoints
├── locators/*.ts             ← one locator file per page (auto-loaded)
├── scenarios/<app>/<feature>/*.spec.ts   └── *.nl.md
└── apps/                     ← compiled APK / IPA (gitignored)
```

---

## 3. Quick start (5 minutes)

```bash
npm install
npm run doctor        # check environment
```

1. Create an app test project (this is where all app data lives):
   ```bash
   npm run init -- --dir ../my-app-tests --app myapp --package com.example.myapp
   ```
   The framework repo itself has no app config/scenarios/locators. The scaffold writes
   `config/apps.json`, `devices.json`, `api.json`. Every app is keyed by an app key
   passed to `--app`:
   ```json
   {
     "apps": {
       "myapp": {
         "name": "My App",
         "appId": {
           "android": "com.example.myapp",
           "ios": "com.example.myapp"
         },
         "appFile": {
           "android": "apps/myapp-debug.apk"
         },
         "backend": "http://10.0.2.2:3000",
         "description": "Optional description"
       }
     }
   }
   ```
   Field reference:

   | Field | Required | Meaning |
   |---|---|---|
   | `appId.android` | ✅ | Android package name (`adb shell pm list packages -3`) |
   | `appId.ios` | ✅ | iOS bundle identifier (Xcode → Target → Bundle Identifier) |
   | `appFile.android` | optional | APK path relative to project root / `E2E_ROOT`; omit to use the already-installed app |
   | `appFile.ios` | optional | `.app` / `.ipa` path; omit to use the already-installed app |
   | `name` | ✅ | Human-readable name shown in logs |
   | `backend` / `description` | optional | Informational only |

   Keys starting with `_` are ignored, so you can keep comments/guides inside the JSON.
   Add multiple entries under `"apps"` to test multiple apps with one framework.
2. Put your APK in `../my-app-tests/apps/`, connect a real device (`adb devices`).
3. Start Appium 4: `npm run appium:start` (or `npx appium --base-path /`).
4. Run: `E2E_ROOT=../my-app-tests npm run test:android -- --app myapp --device android-phone`
5. Open `artifacts/<app>/<device>/report.html`.

### Running an external app project

Keep the framework and your app test data separate:

```bash
E2E_ROOT=/path/to/my-app-tests npm run test:android -- --app myapp --device android-phone
```

`E2E_ROOT` redirects `config/`, `locators/`, `scenarios/`, `apps/` and `artifacts/`
to that directory. In scenarios located outside the framework root, import the DSL via:

```ts
import { scenario } from '#framework/scenario.ts';
```

---
## 4. QA daily workflow

This is the heart of the framework. It covers **what QA writes**, **what the framework
generates**, and **how tests are executed**.

### 4.1 The workflow at a glance

QA never writes element properties, selectors, or XPath. The whole loop is:

```
┌───────────────────────────────────────────────────────────────────────────────┐
│  QA — natural language only                                                   │
└───────────────────────────────────────────────────────────────────────────────┘
                     │                                        │
   "on the login page, tap {{loginButton}}"                   │ writes
                     │                                        ▼
                     │                        ┌───────────────────────────────────┐
                     │                        │ 2. NL SPEC                        │
                     │                        │  scenarios/<app>/<feature>/*.nl.md│
                     │                        │   (+ *.bindings.json = confirmed) │
                     │                        └───────────────────────────────────┘
                     │                                        │
                     │                                        │ npm run gen:scenarios
                     │                                        │ (deterministic, no LLM)
                     │                                        ▼
                     │                        ┌───────────────────────────────────┐
                     │                        │ 3. TEST SCRIPT                    │
                     │                        │    *-generated.spec.ts            │
                     │                        │    await t.tap('loginButton')     │
                     │                        └───────────────────────────────────┘
                     │                                        │
                     │                                        │ npm run test:android
                     ▼                                        ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 1. LOCATORS                        4. EXECUTION                               │
│    locators/<page>.ts                 locators/<page>.ts                      │
│    (auto-generated by                 → registry → strategiesFor(name)        │
│     discover --generate)              → toWdioSelector() → device selector    │
│                                                                               │
│    artifacts/<app>/<runId>/<device>/  → report.html · report.json · JUnit     │
│    optional: screen video (.mp4) + timeline.json                              │
└───────────────────────────────────────────────────────────────────────────────┘
```

**The one rule:** a logical name is the only link between a test script and the app.
It is defined once in `locators/<page>.ts`, referenced by name in scenarios, and
resolved to a device selector at run time.

#### The same flow, step by step

| Step | You run | What happens | Output |
|---|---|---|---|
| 1 | `npm run discover -- --platform android --device <dev> --generate --page login` | Scans the live screen and **plans** the locator update | Plan: added / changed / not-on-screen + impacted scenarios |
| 1b | same command `+ --write` | Applies the plan (existing names preserved, `.bak` kept) | `locators/login.ts` |
| 2 | — | You write the flow in plain language | `scenarios/<app>/<feature>/login.nl.md` |
| 3 | `npm run gen:scenarios` | Binds every step to a **confirmed** logical name, then emits the script | `login-generated.spec.ts` + `login.bindings.json` |
| 4 | `npm run test:android -- --app myapp --feature myapp/login` | Resolves each name → strategies → selector, executes, reports | `artifacts/…/report.html` |

### 4.2 Locators — one file per page (`locators/<page>.ts`)

Each page has its own file under the app project's `locators/` directory (never inside
the framework's `src/`). Files are **auto-loaded**; logical names must be unique across
all files (duplicates throw at load time). The scaffold creates the directory with
`npm run init`.

```ts
// locators/login.ts
import { defineLocators } from '#framework/locators.ts';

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

> The framework's `src/` stays app-agnostic: it holds the locator *types* and *loader*
> only. Concrete page locators belong to each app project (`E2E_ROOT/locators/`).

To create a page file without writing TS, use the **locator-author** skill (see 4.6) — or let the framework write it for you (see 4.5).

#### How a test case resolves a locator

```
scenario: t.tap('loginButton')
  → src/scenario.ts            engine.tap('loginButton')
  → src/engines/AppiumEngine.ts  find(): strategiesFor(name, platform)
  → src/locators.ts      dynamic loader imports app-project locators/*.ts
  → locators/login.ts    actual strategies
  → toWdioSelector()           WebdriverIO selector → device
```

`strategiesFor()` filters iOS-only strategies on Android and vice versa; `find()` polls
while a new screen renders. Changing a locator needs **only a page-file edit**.
`npm run locators` lists all names grouped by page.

#### Finding a locator from a test script

The `.spec.ts` only contains the logical name, so look it up in one of these ways:

| Question | How to answer it |
|---|---|
| Which page file defines it? | `npm run locators` → grouped by page, or `locatorPage[name]` in the registry |
| What are its strategies? | `npm run locators` → `[testId,accessibilityLabel]`, or grep the name in `locators/` |
| Which scenarios use it? | `grep -rn "<name>" scenarios/` |
| Which scenarios would break if it changed? | `npm run discover -- --generate --page <page>` → `⚠ referenced by scenarios` |
| Full definition | `grep -rn "<name>" locators/` |

#### Duplicate logical names

A logical name is a global key. Duplicates **fail fast at load time**:

```
Error: Duplicate locator "loginButton" (in checkout.ts, already defined in login).
Logical names must be unique across all pages.
```

Resolution: keep one definition and reuse it, or give distinct names
(`loginButton` vs `submitOrderButton`). The authoring skills check existing names first.

#### Validate locators before running tests

Duplicates are otherwise only discovered when a scenario tries to resolve a name at
run time. Validate the app project's `locators/` up-front instead — no device, no Appium:

```bash
E2E_ROOT=../my-app-tests npm run validate:locators      # exit 1 on any problem
E2E_ROOT=../my-app-tests npm run validate:locators -- --json   # machine-readable
```

It reports duplicate logical names (with the files that define them), locators with no
strategies, unknown strategy kinds and invalid names. Run it in CI, or install it as a
**pre-commit hook** in the app test project:

```bash
E2E_ROOT=../my-app-tests npm run validate:locators -- --install-hook
```
The installer writes (or appends to) the git pre-commit hook in the effective hooks
directory (`core.hooksPath` is respected), so a commit that introduces a duplicate is
rejected before it reaches the branch.

### 4.3 Test scripts — business language only (`scenarios/<app>/<feature>/*.spec.ts`)

```ts
scenario('Login succeeds', async (t) => {
  await t.tap('loginButton');
  await t.see('welcomeText', 'Welcome');
}, { app: 'myapp', tags: ['smoke'], beforeEach: async (t) => t.resetApp() });
```

#### Available DSL actions (`TestContext`)

| Category | Verb | Purpose |
|---|---|---|
| Actions | `tap(name)` / `longPress(name)` | Tap / long-press |
| | `type(name, text)` / `clear(name)` | Type into / clear input |
| | `scrollUntilVisible(name, dir?)` / `swipe(dir)` | Scroll to target / free swipe |
| | `back()` / `resetApp()` / `restartApp()` | Back / clean app data / relaunch |
| | `dismissKeyboard()` / `openDeepLink(url)` | Hide keyboard / deep link |
| Assertions | `see(name, expected?)` / `dontSee(name)` / `assertText(name, expected)` | Visibility + text |
| Condition waits | `waitUntil(name)` / `waitGone(name)` | Wait for appear / disappear |
| API | `t.api.call/get/post/put/delete(...)` | Unified HTTP entrance (see 4.10) |
| Escape hatch | `UNSAFE_pause(ms)` | Discouraged fixed wait |

Every verb is recorded as a step in JUnit / HTML reports; failures auto-capture a screenshot.

### 4.4 The three commands you will use every day

All three operate on the **app test project** (`E2E_ROOT`), never on the framework repo.

#### `npm run test` — execute the suite

```bash
npm run test:android -- --app <key> [options]     # Android
npm run test:ios     -- --app <key> [options]     # iOS
```

| Parameter | Values | Meaning |
|---|---|---|
| `--app <key>` | a key from `config/apps.json` | **Required** — which app to test |
| `--device <name>` | repeatable | Named device from `config/devices.json`. **Repeat the flag** for several devices |
| `--shards <n>` | integer | Take the first *n* devices of the platform (alternative to repeating `--device`) |
| `--repeat-per-device` | flag | Run **every** scenario on **every** device (matrix) instead of sharding |
| `--feature <f>` | e.g. `myapp/login` | Only scenarios of that feature folder |
| `--tag <t>` | e.g. `smoke` | Only scenarios carrying that tag |
| `--filter <text>` | substring | Only scenarios whose name contains the text |
| `--dry-run` | flag | Print the plan (scenarios × devices) and exit — no device needed |
| `--retry <n>` | integer | Retry a failed scenario up to *n* times |
| `--retry-on <mode>` | `infra` (default) \| `all` | Retry only infrastructure errors, or also assertion failures |
| `--timeout <ms>` | integer | Per-scenario timeout; the device is released immediately on expiry |
| `--reset` | flag | Reinstall the app before each session (`appium:noReset=false`) |
| `--trace` | flag | Screenshot after **every** step (not only on failure) |
| `--record [all\|on-failure]` | `all` (default) \| `on-failure` | Record a screen video per scenario; `on-failure` keeps videos only for failures |
| `--record-chunk <sec>` | integer (default 150) | Video clip length before rotating (Android caps a clip at 180 s) |
| `--record-time-limit <sec>` | integer (default 0 = unlimited) | Cap the total recording length |
| `--skip-unavailable` | flag | Skip devices that are not connected instead of failing |
| `--run-id <id>` | string | Name the artifact folder (default: timestamp + pid) |
| `--engine <name>` | `appium` (default) \| `vision` | Which engine drives the session |
| `--quiet` / `--verbose` | flag | Log level |

**Examples**

```bash
# One device, one feature
npm run test:android -- --app myapp --device phone-1 --feature myapp/login

# Several devices: repeat --device (each must be a DISTINCT physical phone)
npm run test:android -- --app myapp --device phone-1 --device phone-2 --device phone-3

# Or let the framework pick the first N devices of the platform
npm run test:android -- --app myapp --shards 3

# Same scenario on every device (compatibility matrix, e.g. across OS versions)
npm run test:android -- --app myapp --device phone-1 --device phone-2 --repeat-per-device

# Preview what would run (no device required)
npm run test:android -- --app myapp --device phone-1 --dry-run

# Phone farm: clean install, long timeout, retry infra errors, keep failure videos
npm run test:android -- --app myapp --shards 4 --reset --timeout 300000 --retry 1 --retry-on infra --record on-failure

# One scenario by name
npm run test:android -- --app myapp --device phone-1 --filter "Login succeeds"
```

**Distribution modes**

| Mode | Flag | Scenario × device matrix | Use for |
|---|---|---|---|
| Sharding (default) | — | each scenario runs **once**, split round-robin across devices | fast regression suites |
| Matrix | `--repeat-per-device` | every scenario runs on **every** device | OS / model compatibility |

#### `npm run discover` — inspect the live screen

```bash
npm run discover -- --platform <android|ios> [options]
```

| Parameter | Values | Meaning |
|---|---|---|
| `--platform <p>` | `android` (default) \| `ios` | Which platform to scan |
| `--device <name>` | device from `config/devices.json` | Which device to scan (iOS discovery needs the Appium session) |
| `--serial <s>` | ADB serial | Target a specific Android device (`ANDROID_SERIAL` also works) |
| `--app <key>` | app key | Required for iOS discovery (it opens the app) |
| `--match <text>` | free text | Only show elements matching the text (any language) |
| `--generate --page <name>` | flag + page name | **Plan** the locator update for that page |
| `--write` | flag | Apply the plan (creates a `.bak` backup) |

**Examples**

```bash
# What is on the screen right now?
npm run discover -- --platform android --device phone-1

# Only the elements that look like a login button
npm run discover -- --platform android --device phone-1 --match "登录"

# Plan / write the page locators
npm run discover -- --platform android --device phone-1 --generate --page login
npm run discover -- --platform android --device phone-1 --generate --page login --write

# iOS (needs the app to be launched)
npm run discover -- --platform ios --app myapp --device ios-phone --generate --page login
```

#### `npm run gen:scenarios` — turn natural language into a test script

```bash
npm run gen:scenarios [options] [<file>]
```

| Parameter | Values | Meaning |
|---|---|---|
| `<file>` | file name, path, or path fragment | Generate **one** spec instead of all (e.g. `login.nl.md`) |
| `--file <f>` | same | Explicit form of the positional argument |
| `--check` | flag | Verify that every `*.nl.md` has an up-to-date generated script (CI gate, exit 1 when out of sync) |
| `--bind <file>` | file name/path | Interactive helper: confirm the missing element bindings and write the lock file |

**Examples**

```bash
npm run gen:scenarios                                   # all specs
npm run gen:scenarios -- login.nl.md                    # just this one
npm run gen:scenarios -- scenarios/myapp/login/login.nl.md
npm run gen:scenarios -- login/ --check                 # verify one, CI style
npm run gen:scenarios -- --bind login.nl.md             # confirm bindings interactively
npm run gen:scenarios --check                           # verify all (CI)
```

### 4.5 Generating locators from the live screen (`discover --generate`)

```bash
export E2E_ROOT=../my-app-tests      # your app test project (created by `npm run init`)

# 1) Open the target screen on the device, then PLAN the locator update:
npm run discover -- --platform android --device <dev> --generate --page login
#    -> prints a plan (added / changed / not-on-screen + impacted scenarios); nothing written.
#    Review it, then apply:
npm run discover -- --platform android --device <dev> --generate --page login --write
#    -> writes/merges locators/login.ts (existing entries preserved, .bak backup kept).
```

The plan classifies every element:

- `added` — new elements found on the page (appended on `--write`)
- `changed` — same logical name but different strategies; **not auto-overwritten** — QA reviews before/after and edits manually
- `not on current screen` — existing entries missing from this scan (kept; may be stale or just off-screen)
- `unchanged` — same strategies
- `⚠ referenced by scenarios` — changed/removed entries that test scripts use (impact analysis)
- `ℹ not referenced by any scenario` — cleanup candidates

Noise is filtered automatically: structural containers, system chrome, icon glyphs, URLs,
long marketing copy and dev/debug text are dropped, and resource-ids shared by several
elements are removed in favour of content-desc.

### 4.6 Authoring in natural language (the skills)

- **scenario-author** skill (`.claude/skills/scenario-author/SKILL.md`, mirror `scenario-author.skill.md`): QA describes a flow in plain language in a `*.nl.md` spec; the agent binds each step to a logical name and writes the matching `*.spec.ts`.
- **locator-author** skill (`.claude/skills/locator-author/SKILL.md`): QA describes a screen in plain language; the agent opens it on a device, runs `npm run discover`, and generates `locators/<page>.ts`.

Both skills are optional — the deterministic commands above already cover the common path.

#### Confirmed element bindings — never a guess

Every step must resolve to a **confirmed** logical name. There are exactly three sources,
in this order of precedence:

| # | Source | Example |
|---|---|---|
| 1 | **Inline reference** in the step | `Tap the {{loginButton}}` |
| 2 | **`## Elements` section** in the spec | `Tap the Login button: loginButton` |
| 3 | **Locked binding file** `<name>.bindings.json` | written automatically after confirmation |

The generated script only ever references the confirmed name:

```ts
await t.tap('loginButton'); // Tap the Login button.
```

If a step has **no confirmed binding**, generation **fails** (exit code 1) — no script is
written for that spec, so a wrong element can never reach a test run. The output shows the
unbound step plus **ranked candidate hints** (similarity only, never auto-applied) and the
three ways to confirm it:

```
✗ scenarios/lexue/login/lexue-login.nl.md (2 unbound step(s))
    unbound step: Tap the Login button.
    candidates (confirm one):
      - loginButton1 — Button "登录"
      - loginPressable1 — Button "login-pressable-1"
```

**Confirming interactively** (writes the lock file for you):

```bash
npm run gen:scenarios -- --bind login.nl.md
# Step: Tap the Login button.
#   1) loginButton1 — Button "登录"
#   2) loginPressable1 — Button "login-pressable-1"
# Logical element name (empty to skip): 1
```

The lock file records the confirmed step → element pairs, so later regenerations stay
exact even if the NL wording changes:

```json
{
  "steps": {
    "Tap the Login button.": "loginButton1"
  },
  "updatedAt": "2026-12-30T07:54:50.808Z"
}
```

### 4.7 Record a flow by tapping it (`npm run record`)

Instead of writing anything, a QA can **perform the flow on the device** and let the
framework turn it into a test script.

```bash
# 1) Start Appium with the recorder plugin (the script installs it if missing):
npm run appium:start -- --port 4723 --plugins recorder --plugin-recorder-ui

# 2) Start the recorder (it opens a local page with the device screen):
npm run record -- --app myapp --device phone-1 --page login --name "Login flow"

# 3) The browser opens automatically; click the numbered green boxes or the
#    action buttons on the right to perform the flow, then press "Stop & generate".
```

You get three artifacts, all reviewable:

| Artifact | Content |
|---|---|
| `locators/login.ts` | The locators that were actually used (merged safely — existing names are kept) |
| `scenarios/<app>/<login>/login.nl.md` | The flow in plain language, with confirmed `{{logicalName}}` references |
| `scenarios/<app>/<login>/login-generated.spec.ts` | The runnable test script |

#### How it works (and why it is not Playwright's `codegen`)

Playwright drives the browser itself, so it knows the DOM node behind every click.
On a phone the **user** touches the screen — the touch event is never seen by Appium
(injected gestures are not even re-emitted to `adb shell getevent`). So a raw touch
cannot be captured.

Instead, the recorder drives the app **through Appium**: the local page shows the
device screenshot, and each click is sent as an Appium command. The optional
[Appium recorder plugin](https://www.npmjs.com/package/appium-recorder-plugin)
records those commands, which gives a **structured action trace**:

```
click  →  t.tap('loginButton')
type   →  t.type('usernameField', 'demo')
clear  →  t.clear('passwordField')
```

That trace is turned into locators, prose and DSL calls by the framework — the same
confirmed-binding pipeline as `gen:scenarios`, so the generated script needs **no
review to be correct** (only to be re-worded).

| Parameter | Values | Meaning |
|---|---|---|
| `--app <key>` | app key | The app to record against (**required**) |
| `--device <name>` | device from `config/devices.json` | The device to drive |
| `--page <name>` | e.g. `login` | Name of the locator file and the feature folder |
| `--name <title>` | free text | Title of the generated scenario |
| `--feature <f>` | e.g. `myapp/login` | Where the scenario is written (default `<app>/<page>`) |
| `--tags <a,b>` | comma separated | Tags of the generated scenario (default `recorded`) |
| `--reset` | flag | Reinstall the app before recording |
| `--no-open` | flag | Do not auto-open the recorder page in your browser |

#### Two recorder UIs — pick one

| UI | How to reach it | What it is for |
|---|---|---|
| **The framework's recorder page** (default) | `npm run record` prints a local URL | Tap the device screen in the browser; the framework writes the locators, the NL spec and the script |
| **The plugin's recordings page** | `http://127.0.0.1:4723/recorder/` (needs `--plugin-recorder-ui`) | The plugin's own page: list sessions, press **Record**, inspect the steps, the generated code and `locators.md` |

The plugin's page needs Appium to be started with `--plugin-recorder-ui`, and it needs a
**non-dot-prefixed** Appium home: Express' `send` (which serves that page) refuses paths
with dot-prefixed segments, so the framework uses `appium-home/` rather than
`.appium-home/` for its local Appium home.

> The recorder plugin is **optional**. Without it the command says so and exits;
> everything else in the framework works unchanged.

### 4.8 QA Console — a local web UI (`npm run console`)

A local, single-page console for browsing the app test project and running tests
with live progress:

```bash
E2E_ROOT=../my-app-tests npm run console
# → QA Console: http://127.0.0.1:7070/   (opens in your browser)
```

| Flag | Meaning |
|---|---|
| `--port <n>` | Preferred port (default 7070; the next free one is used when busy) |
| `--no-open` | Do not auto-open the browser |

**What it shows:** Apps · Devices (+ health) · Features · Scenarios · Locators ·
Checks (Node, project, locators, duplicate/locator validation).

**What you can do:**

- **Overview** — apps/devices/health, validation checks and copyable quick commands
- **Scenarios** — filter by feature/tag; expand a scenario to see its **natural-language workflow**
  (from the sibling `*.nl.md`) and the generated DSL steps; run one scenario or all matching ones on
  the selected device(s) (reset / trace / video record `all|on-failure` / engine / repeat-per-device /
  skip-unavailable / retry / timeout options), plus a **Preview plan** button that shows the exact
  scenario × device assignment before executing
- **Locators** — grouped by page, searchable; copy a `t.tap('name')` snippet
- **Live Run** — the running scenario's **NL workflow highlights the active step**
  (○ pending → ▶ running → ✓ passed / ✗ failed), with **before/after screenshots per step**,
  durations, error text, a step log, the final summary and a working `report.html` link; run
  history is kept and can be replayed

> Health checks (`xcrun xctrace`, ~1.2 s) and workflow parsing are cached for ~20 s, so state
> polling is instant — the **Refresh** button forces a fresh check.

**Implementation notes:** the server binds to `127.0.0.1` only, has no dependencies beyond Node's
built-in `http`, and streams progress via Server-Sent Events. It shares its runner with the CLI
(`src/runner.ts`) so a console run has exactly the same semantics as `npm run test:android`
(sharding, `--repeat-per-device`, retry, timeout, reset). The server needs a configured app test
project (`E2E_ROOT`); no Appium server or device is required to open it — the Checks panel says
what is missing.

> **Appium not running?** The Overview shows a red banner and a **Start Appium server** button
> (spawns the local Appium detached with the project-local home; it becomes "ready" within ~10 s
> if drivers are installed). Devices must still be connected/booted — see the Devices view.

- **Devices** — registered devices with health, plus **emulators & simulators on this machine**
  with **Start / Stop** buttons (experimental: Android AVDs via `emulator -avd`, iOS simulators via
  `xcrun simctl boot/shutdown`; booting takes ~30–60 s and the health column refreshes on the next poll)

### 4.9 Organizing scenarios by feature

```
scenarios/
└── <app>/
    ├── login/foo.nl.md
    ├── login/foo-generated.spec.ts   feature = <app>/login
    └── e2e/bar.spec.ts               feature = <app>/e2e
```

The CLI derives `feature` from the folder path. Add `tags` in scenario options.

```bash
npm run locators                                                 # elements by page
npm run list                                                     # scenarios by feature
npm run test:android -- --app myapp --feature myapp/login         # one feature
```

### 4.10 API helper (test data, setup, third-party reporting)

Not everything should be driven through the UI. Use the unified API entrance `t.api`
to retrieve test data, seed backend state, or push results to a reporting platform:

```ts
scenario('Checkout with API setup', async (t) => {
  const user = await t.api.get('backend.getUser', { params: { userId: 42 } });
  await t.type('usernameField', user.data.name);
  await t.tap('loginButton');
  await t.see('welcomeText');
  await t.api.post('reporting.submitResult', { body: { status: 'passed' } });
}, { app: 'myapp' });
```

Register endpoints in `config/api.json` (start from [config/api.example.json](config/api.example.json)):

```json
{
  "defaultTimeoutMs": 15000,
  "defaultRetries": 1,
  "endpoints": {
    "backend": {
      "baseUrl": "http://10.0.2.2:3000",
      "auth": { "type": "none" },
      "paths": {
        "getUser": { "method": "GET", "path": "/api/users/${userId}" }
      }
    },
    "reporting": {
      "baseUrl": "https://example.com/api",
      "auth": { "type": "apiKey", "headerName": "X-API-Key", "apiKey": "${REPORTING_API_KEY}" },
      "paths": { "submitResult": { "method": "POST", "path": "/test-results" } }
    }
  }
}
```

Auth types: `none`, `apiKey`, `bearer`, `session` (login once, cache token, auto-refresh on 401).
**Never put real secrets in config** — use `${ENV_VAR}` placeholders resolved at call time.
Path/body `${var}` placeholders are filled from `options.params`. Retries and timeout are built in.

Standalone calls (outside scenarios, e.g. CI setup/reporting):

```bash
npm run api -- --endpoint backend.health
npm run api -- --endpoint reporting.submitResult --body '{"status":"passed"}'
npm run api -- --endpoint backend.getUser --param userId=42
npm run api -- --endpoint https://example.com/health --method GET
```

`npm run doctor` lists configured endpoints. Every `t.api` call is recorded as a report step with its status.

## 5. ⚠️ RN iOS deep accessibility-tree issue (verified 2026-12)

### Conclusion: Appium 4 does **not** fix this problem

- Apple XCTest caps the AX snapshot depth at ~**62 levels**; deeper elements fail with
  `kAXErrorIllegalArgument` or are not returned.
- Appium issue [#14825](https://github.com/appium/appium/issues/14825) is still open;
  docs state it "cannot be resolved from the Appium side".
- Appium 4.0 is a modernization release (ESM-only, Node 22+, W3C), not a page-source update.

### Mitigations already built in

| Mechanism | Details | Location |
|---|---|---|
| `snapshotMaxDepth: 62` | RN raises the default 50 to the cap | `AppiumEngine.ts` |
| `snapshotMaxChildren: 300` | XCUITest 13.x knob for wide trees | `AppiumEngine.ts` |
| `pageSourceExcludedAttributes` | Excludes `visible,accessible,customActions` | `AppiumEngine.ts` |
| `accessibilityDeadline: 2000` | WDA 16.8+: fail fast on stalled AX snapshot | `AppiumEngine.ts` |
| **Native locating first** | `accessibility id` / `-ios predicate string` / `-ios class chain` (13.7+ axes); never XPath (~10x slower) | `src/locators.ts` + `AppiumEngine.ts` |
| Configurable polling | `E2E_FIND_ATTEMPTS`, `E2E_FIND_INTERVAL_MS` | `AppiumEngine.ts` |

### Fallback

1. **App side**: reduce nesting, add stable `testID`, `accessible={false}` on outer containers.
2. **Diagnosis**: `mobile: source` with `format: 'description'` / `'json'`.
3. **Visual fallback**: wire `VisionEngine.ts` to PaddleOCR + OpenCV / agent-device MCP
   (Shopify reached 98% stability this way; their framework is not open source).

---

## 6. Integrating other frameworks

Implement `Engine` (`src/types.ts`) in `src/engines/xxx.ts`, register it in
`src/engines/Engine.ts`, then write `scenario('name', fn, { engine: 'xxx' })`.
Scenarios and locators never change. Registered: `appium` (default), `vision` (stub);
reserved: `maestro`, `detox`, `agentDevice`.

---

## 7. CLI commands & CI

> Full parameter tables for `test`, `discover` and `gen:scenarios` are in
> [4.4](#44-the-three-commands-you-will-use-every-day). This section is the quick index.

| Command | Purpose |
|---|---|
| `npm run doctor` | Environment check (Node, Appium, devices, apps, API endpoints) |
| `npm run locators` | List registered locators by page |
| `npm run list` | List scenarios by feature |
| `npm run discover` | Live UI-tree discovery (`--platform`, `--match`, `--serial`) |
| `npm run discover -- --generate --page <page> [--write]` | Plan / write page locators |
| `npm run gen:scenarios [--check] [<file>]` | Generate scenarios from `*.nl.md` (`--check` = CI gate, `<file>` = one spec) |
| `npm run gen:scenarios -- --bind <file>` | Confirm missing element bindings interactively |
| `npm run record` | Record a flow by tapping it → locators + NL spec + test script (needs the recorder plugin) |
| `npm run console` | Local web UI: browse scenarios/locators, run tests, watch live steps + screenshots |
| `npm run validate:locators` | Validate `locators/` for duplicate names / empty strategies (**no device, no Appium**) |
| `npm run clean:artifacts [-- --keep 10 \| --older-than 14] [--force]` | Delete old run folders under `artifacts/` (dry-run unless `--force`) |
| `npm run test:android` / `test:ios` | Run tests (`--app`, `--device`, `--shards`, `--repeat-per-device`, `--feature`, `--tag`, `--filter`, `--retry N`, `--timeout`, `--reset`, `--trace`, `--record`) |
| `npm run test:android -- --dry-run` | Preview matching scenarios without running |
| `npm run api` | Standalone API call (`--endpoint`, `--body`, `--param`, `--method`) |
| `npm run appium:start` / `appium:install` | Start local Appium 4 / install drivers |
| `npm run init -- --dir <path> --app <key> --package <id>` | Scaffold an external app test project |
| `npm run test:unit` | Framework unit tests (no device needed) |
| `npm run typecheck` | TypeScript type check |
| `npm run release:patch\|minor\|major` | Bump version via the release-manager skill |
| `npm run release:publish` | Create/update the GitHub Release page for the current version |
| `--quiet` / `--verbose` | Control log output |

### Phone-farm / multi-device execution

Run scenarios in parallel across multiple real devices:

```bash
# Explicit device list (each must be registered in config/devices.json)
npm run test:android -- --app myapp --device phone-1 --device phone-2 --device phone-3

# Or pick the first N devices from config/devices.json
npm run test:android -- --app myapp --shards 3 --reset
```

Scenarios are distributed round-robin across devices, each with its own Appium session and
artifact folder: `artifacts/<app>/<runId>/<device>/`. `--reset` sets `appium:noReset=false`
for a clean install per session (recommended for CI / phone farms). Reports (JUnit, HTML,
JSON) are unified across all devices. Unit tests (`npm run test:unit`) verify framework internals without a device.

> **Note:** the framework repo holds no app data. All app config, locators, scenarios, and
> APKs live in an app test project created by `npm run init`; pass `E2E_ROOT=<dir>` on every
> command. Each `--device` must map to a **distinct** physical serial/UDID — duplicate pins
> are rejected.

Two distribution modes:
- **Default (sharding)**: each scenario runs **once**, split round-robin across devices — fastest for large regression suites.
- **`--repeat-per-device`**: every scenario runs on **every** device — compatibility matrix (e.g. same flow on different OS/device models).

Phone-farm requirements:
- Pin each physical device with `serial` (Android) or `udid` (iOS) in `config/devices.json` —
  otherwise Appium may pick an arbitrary connected phone.
- Preflight checks `adb devices` state before starting; pass `--skip-unavailable` to quarantine
  offline/unauthorized devices instead of failing the run.
- `--retry-on infra|all` (default `infra`) retries only setup/device errors, not assertion failures.
- `--record [all|on-failure]` (optional, off by default) records a screen video per scenario; `on-failure` keeps videos only for failed scenarios. **Recording is unlimited**: clips rotate automatically before the 180 s Android screenrecord cap (`--record-chunk <sec>`, default 150) and are saved as `<scenario>-partN.mp4` plus `<scenario>.playlist.json`; when `ffmpeg` is on PATH chunks are merged into `<scenario>.mp4` (install: `brew install ffmpeg`), otherwise the chunk playlist is kept (HTML report links each part). `--record-time-limit <sec>` (default 0 = unlimited) caps the total. Single-clip recordings keep the name `<scenario>.mp4`. Videos are linked from `report.html`; `timeline.json` stores per-step offsets remapped onto the concatenated media timeline for replay/jump-to-step. iOS recording needs `ffmpeg` on the macOS host.
- `--timeout <ms>` bounds each scenario attempt so a hung test releases its phone slot.
- Remote hub: set `APPIUM_URL=https://hub.example.com/wd/hub` (optional `APPIUM_USER`/`APPIUM_KEY`).
- `--shards N` picks N devices of the requested `--platform` (default android).

Other CI features:
- `--run-id <id>` sets a deterministic artifact folder; otherwise a timestamp+PID is used (no overwrites).
- `--retry N` retries failed scenarios (new session each attempt).
- `--trace` captures a screenshot after every step.
- `scenarios/hooks.ts` can register global `beforeAll` / `afterAll` hooks (e.g. seed data, push final results via `t.api` / `ApiClient`).
- `report.json` provides a machine-readable summary for dashboards.
- API errors redact `${ENV_VAR}` secrets and sensitive query parameters.

CI: `.github/workflows/e2e.yml` runs typecheck + NL sync checks, then iOS simulator and
Android suites using the app key from `vars.E2E_APP_KEY`. Reports are JUnit XML +
HTML with relative screenshot links (CI-artifact friendly).

---

## 8. Tech stack

- Node ≥ 20.19 (Appium 4 / XCUITest 13.x require Node 22+; use 22)
- `webdriverio` 9.x + Appium 4 (local devDependencies)
- TypeScript (QA writes only very simple TS scenarios)

---

## License

MIT License **with a "No Claude" restriction** (modified MIT — not standard OSI-approved MIT).
The Software may not be used with, by, or for Anthropic Claude AI models or Claude-based
tools/services (Claude API, Claude Code, Claude.ai, Claude agents/MCP). See [LICENSE](LICENSE).
