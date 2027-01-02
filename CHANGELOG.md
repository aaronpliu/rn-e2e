# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Console **Appium server check and one-click start**: the Overview shows a red banner when the Appium server is unreachable and offers "Start Appium server" (`GET /api/appium`, `POST /api/appium/start`); the run error for a dead server is now accompanied by this actionable fix.

### Added
- Console **Devices view** (experimental): lists Android AVDs and iOS simulators on the machine with their boot state and offers Start / Stop (`emulator -avd` / `adb emu kill`, `xcrun simctl boot/shutdown/bootstatus`). New `src/device-control.ts`; endpoints `GET /api/devices/managed`, `POST /api/devices/<android|ios>/<start|stop>`.

### Changed
- Console run options now match the CLI: engine selector, video recording (`all` / `on-failure`), skip-unavailable, and a **Preview plan** button (`POST /api/preview`) that shows the exact scenario × device assignment (sharding or repeat-per-device) without touching a device.

### Added
- `npm run clean:artifacts [-- --keep <n> | --older-than <days>] [--force]`: delete old run folders under the project's `artifacts/` (dry-run by default, shows per-run sizes).
- CI static checks now run against a fixture app project (`tests/fixtures/sample-app`): `validate:locators` plus a real `gen:scenarios --check` (the previous NL-sync step was a no-op in the framework repo).

### Changed
- Console server hardening: state-changing routes reject cross-host/cross-origin/cross-site requests and cap request body size (64 KB).

### Fixed
- `ConsoleServer.start()` with `port: 0` now uses the OS-assigned port in its URL (previously reported port 0, breaking programmatic clients).

### Fixed
- Console `report.html` link: the report is now served as `text/html` over a path-preserving `/artifact/<app>/<run>/…` URL, so it opens in the browser and its relative screenshot/video links resolve. `.html/.jpg/.xml/.txt` content types added.
- `npm run console` / `npm run list` no longer crash when `config/devices.json` is missing — the console opens and reports it in the Checks panel.
- Console `/api/state` is fast again: device-health checks are cached (TTL ~20 s, bypassed by Refresh with `?force=1`) and per-scenario workflows are cached by file mtime; warm calls drop from ~1.2 s to ~2 ms.

## [0.7.0] - 2026-12-31

### Added
- `npm run console`: a local QA Console (Node `http` + SSE, no new deps) to browse apps/devices/scenarios/locators, run tests with the same semantics as the CLI, and watch **live step progress with per-step screenshots and NL workflow highlighting**. Includes `--port` (default 7070, next free if busy) and `--no-open`.
- `npm run validate:locators`: validate the app project's `locators/` without a device or Appium — duplicate logical names (with the defining files), empty strategies, invalid strategy kinds and malformed names. `--json` for CI, `--install-hook` to add a pre-commit hook in the app project.

### Changed
- The scenario execution core moved out of `src/cli.ts` into `src/runner.ts`, shared by the CLI and the QA Console. `runScenario` gained an optional live `onStep` callback (start/pass/fail + per-step screenshots). No CLI flag or behaviour change.
- Console steps show **before/after screenshots**; the NL workflow highlights the active step (○ → ▶ → ✓/✗) and run history can be replayed.

### Fixed
- Console runs no longer fail by default with a "duplicate physical device pin" error: only the first healthy device is pre-selected, and duplicate-pin selections are caught with a clear message.
- Console live view no longer gets wiped by the periodic state refresh after a run; NL workflow highlight and per-step screenshots survive `scenario-end`.
- Screenshots for launch/reset steps now show the rendered app (waits for the app to leave the splash/first screen, shows before/after); `resetApp`/`restartApp` wait for the app to render before the next step.

## [0.6.0] - 2026-12-31

### Added
- `npm run record`: record a flow by tapping it on the device. A local page shows the live screen with tappable overlays; every tap is forwarded through Appium so the optional Appium recorder plugin captures a structured action trace, which the framework turns into `locators/<page>.ts`, a `*.nl.md` spec (confirmed `{{logicalName}}` references) and the `*-generated.spec.ts` script. `npm run appium:install:recorder` installs the plugin; Appium must run with `--plugins recorder`.
- Recorder UI gestures: swipe up/down/left/right and back buttons, recorded as `t.swipe(dir)` / `t.back()`.

### Changed
- `appium:start` now always uses the project-local `appium-home/` (no dot prefix — avoids both `~/.cache` EPERM and the recorder page 404), and checks `appium plugin/driver list --installed --json` before installing so repeated starts are clean and idempotent.
- Recorder sync is faster: screenshot + page source captured in parallel with a short server-side cache, and the page syncs immediately after an action (no wait for the poll).
- Recorder UI uses a viewport-fitted layout (fixed header, independently scrollable canvas and panel) with explicit numbered green boxes, a clickable action list, gesture buttons and auto-close after "Stop & generate".

### Fixed
- `AppiumEngine.swipe()` now uses `mobile: swipeGesture` with pixel swipe-area coordinates from `mobile: viewportRect` (the installed UiAutomator2 driver removed `mobile: swipe`).
- Recorder page sync no longer reloads the whole page: `/state` returns the screenshot + element list and updates them in place, preserving scroll position in both panels and avoiding slow full-page refreshes.
- The Appium recorder plugin's recordings page (`/recorder/`) returned 404: Express' `send` refuses paths with dot-prefixed segments, so the framework's local Appium home moved from `.appium-home/` to `appium-home/`. `appium:start` now also forwards `--plugin-*` flags (e.g. `--plugin-recorder-ui`).
- Recorder overlays no longer disappear after the `/state` auto-sync (the missing `#list` container caused an exception after removing overlays); `/state` now returns the screenshot dimensions used to position overlays.
- Recorder page click handler no longer calls a nonexistent `/element` route (every click previously failed with "Not found").
- Ctrl+C now saves the recorded actions (the plugin recording is stopped) and the recording is started only once.
- Recorder XPath taps use a raw XPath expression for WebdriverIO (instead of `xpath=...`, which became an invalid CSS tag selector).

## [0.5.0] - 2026-12-30

### Added
- `## Elements` section in `*.nl.md` specs to pin a phrase to a logical element explicitly (overrides fuzzy matching); unmatched steps now print how to fix them (generate the page locators / add the mapping / extend aliases).
- `npm run gen:scenarios -- <file>` generates a single spec instead of all of them (match by file name, path, or path fragment); ambiguous or unmatched targets list the available specs and exit with code 2.
- `npm run release:publish` (`scripts/publish-release.mjs`) creates/updates the GitHub Release page from the version's `CHANGELOG.md` section via the GitHub REST API (uses `GH_TOKEN` or git credential helper).

### Changed
- README section 4 (QA daily workflow) reorganized: added an end-to-end workflow diagram, full parameter tables for `test` / `discover` / `gen:scenarios`, a "finding a locator from a test script" guide, and a "confirmed element bindings" reference; section 7 is now a quick index.
- `gen:scenarios` now requires a **confirmed** element binding for every step (inline `{{logicalName}}` reference, `## Elements` section, or the locked `<name>.bindings.json`). Unbound steps fail the command (exit 1) with ranked candidate hints instead of writing a guessed association. Fuzzy scoring moved to `src/nl-match.ts` and is used only to rank hints. Added `npm run gen:scenarios -- --bind <file>` to confirm bindings interactively.
- `npm run release:publish` now appends a `**Full Changelog**: [vPREV...vX.Y.Z]` comparison link to the end of the release notes.

### Fixed
- NL→element matching no longer produces false positives: aliases are matched on word boundaries (so `login` no longer matches `loginTextinput1`), a confidence threshold turns weak guesses into `// TODO` comments, and common English UI wording maps to the app's real (e.g. Chinese) labels via a bilingual synonym table.

## [0.4.0] - 2026-12-30

### Added
- Unlimited chunked video recording: clips rotate before Android's 180s screenrecord cap (`--record-chunk`, default 150s); chunks saved as `<scenario>-partN.mp4` with a `.playlist.json`, merged automatically when `ffmpeg` is available; `--record-time-limit` default is now 0 (unlimited); per-step timeline offsets are remapped onto the concatenated media timeline (MP4 `mvhd` duration parsing, no external tools).
- Optional video recording: `--record [all|on-failure]` (off by default) using Appium screen recording; `--record-time-limit`; per-scenario `.mp4` artifacts, HTML video links, `timeline.json` with step offsets relative to recording start (for replay/jump-to-step). New `Engine` optional methods `startVideo`/`stopVideo`; `StepResult` gains `videoStartMs`/`videoEndMs`; `ScenarioResult` gains `video`/`timeline`.

## [0.3.0] - 2026-12-30

### Added
- Safe locator regeneration: `discover --generate` now produces a **plan** (added / changed before→after / not-on-screen / unchanged, plus scenario impact analysis and unused-entry cleanup candidates) and writes only with `--write` (keeps existing entries, creates a `.bak` backup; changed entries are never auto-overwritten).
- `discover --generate --page <page>`: scans the live page and writes/merges a `defineLocators` file automatically (filters noise, drops ambiguous resource-ids, prefers content-desc).
- Deterministic NL→scenario generator (`npm run gen:scenarios`): `*.nl.md` steps → `*-generated.spec.ts` via locator alias matching, no LLM; `--check` verifies sync; unmatched steps become TODO comments.

### Changed
- Generated locator/scenario imports follow one rule: `#framework/<file>` when the generated file is inside the framework root, otherwise a relative `../..` path (canonicalized for symlinks).
- Generated locator files (`discover --generate`), `npm run init` scaffolds, and `gen:scenarios` now use **relative** import paths (canonicalized via realpath so symlinks like /tmp work) instead of absolute framework paths.
- License updated from MIT to modified MIT with a "No Claude" restriction (Software may not be used with Anthropic Claude AI models/tools). Not standard OSI-approved MIT.

## [0.2.2] - 2026-12-30

### Changed
- Framework repo now contains zero app data: `config/apps.json`, `config/devices.json`, `config/api.json`, `scenarios/`, `apps/`, and `artifacts/` moved out (created by `npm run init`). The config loader moved to `src/config.ts`. `E2E_ROOT` is required for run/list/locators/discover with a clear hint to run `npm run init`. `init` scaffolds a complete standalone app project (config, locators, scenarios, apps, .gitignore, README).
- Merged `src/locators/*` into a single `src/locators.ts` (types + `defineLocators` + `toWdioSelector` + dynamic loader). Concrete page locators now live **only** in the app project (`E2E_ROOT/locators/*.ts`); the framework `src/` holds no app/page logic.

## [0.2.1] - 2026-12-28

### Added
- Unit tests (`npm run test:unit`) for framework core and `SECURITY.md`.

### Changed
- CI gated on `E2E_APP_KEY`, `--timeout` releases device sessions immediately, mid-scenario session/disconnect errors classified as infra for retry, `bump-version.mjs` moves `[Unreleased]` notes into the new version, CLI header shows `N × M = K` runs, iOS device health check in preflight, `--dry-run` works offline.

## [0.2.0] - 2026-12-27

### Added
- `--repeat-per-device`: run every scenario on every device (compatibility matrix), complementing the default round-robin sharding mode.
- Phase 4 (phone-farm readiness): device pinning via `serial`/`udid`, ADB health preflight with `--skip-unavailable`, `--retry-on infra|all`, per-scenario `--timeout`, `APPIUM_URL` remote hub support, platform-filtered `--shards`, API transient-only retries, guarded `beforeAll` reporting, `--quiet`/`--verbose`, doctor device checks, and `npm run init` project scaffold.
- Phase 3: run-ID artifact directories + `report.json`; `--reset` flag; global `beforeAll`/`afterAll` hooks (`scenarios/hooks.ts`); standard JUnit structure + API secret redaction; multi-device parallel execution (`--device` repeat / `--shards N`); `--filter` and `--dry-run`; `npm run appium:start` / `appium:install` helper.
- Unified API helper (`src/api.ts`, `t.api`, `npm run api`): named endpoints in `config/api.json`, `none`/`apiKey`/`bearer`/`session` auth with token caching, `${ENV_VAR}` secret resolution, `${var}` path/body interpolation, retries/timeout, and step reporting. Added `config/api.example.json`.
- Expanded the scenario DSL (`TestContext`) and `Engine` interface with `longPress`, `clear`, `swipe`, `dontSee`, `assertText`, `waitUntil`, `waitGone`, `dismissKeyboard`, `openDeepLink`, `restartApp`, and `UNSAFE_pause` (discouraged escape hatch). Documented in README and the scenario-author skill.
- `locator-author` skill: QA describes a screen in plain language; the agent uses live discovery to generate `locators/<page>.ts` automatically. Page files are auto-loaded (no index edit), `npm run locators` lists all elements by page.
- README now documents the full locator resolution path (scenario → engine → registry → page file → selector) and duplicate-name handling.
- Natural-language scenario authoring: `scenario-author` skill plus `aliases` in the locator registry; QA can describe flows in plain language and the agent generates deterministic `.spec.ts` files. NL specs (`*.nl.md`) with generated counterparts (`*-generated.spec.ts`) and a `gen:scenarios` drift check were added.
- Feature-based scenario organization: recursive discovery of `scenarios/<app>/<feature>/*.spec.ts`, feature auto-derived from folder path, scenario `tags`, `--feature` / `--tag` filters, and a `npm run list` command that groups scenarios by feature.
- Element auto-discovery: `npm run discover` dumps the live UI tree (Android via ADB, iOS via Appium), extracts all element properties (resource-id / testID / text / content-desc / accessibility-id / bounds / clickable) and suggests locator strategies; `--match` filters by natural language so the scenario-author skill can auto-generate registry entries without manual property lookup. Added a `resourceId` locator strategy.

### Changed
- Removed all app-specific data from the framework. Apps, devices, locators, and scenarios are now fully externalized; added `E2E_ROOT` to run against an external app test project and `#framework/*` subpath imports for scenarios outside the framework root.
- Locators are now organized per page in `locators/*.ts`, auto-merged by `src/locators.ts` with duplicate-name detection. `src/locators.ts` remains as a re-export shim so all existing imports keep working. Add a new page file and register it in the index when covering a new screen.
- `find()` now polls while the target screen renders, removing the race where a tap immediately after navigation could not find elements yet.

## [0.1.0] - 2026-12-20

### Added
- Initial project skeleton: QA-friendly mobile E2E framework with Appium 4 as the default engine.
- Pluggable `Engine` interface with a registered `appium` engine and a `vision` fallback stub.
- Scenario DSL (`scenario` / `TestContext`) with automatic assertion on every step (Shopify pattern).
- Multi-strategy locator fallback in `src/locators.ts` (testID → iOS predicate / class chain → text).
- RN iOS deep-tree mitigations in the Appium engine (`snapshotMaxDepth`, `snapshotMaxChildren`, `accessibilityDeadline`, native locating over XPath).
- Multi-app configuration: `config/apps.json` and `config/devices.json` decouple apps from devices; CLI `--app` + `--device` selection.
- JUnit XML and human-readable HTML reports with automatic screenshot evidence on failure.
- Example scenario structure and natural-language spec workflow.
- GitHub Actions workflow for iOS simulator and Android device E2E runs.
- `release-manager` skill and `scripts/bump-version.mjs` for one-command version bumps.

