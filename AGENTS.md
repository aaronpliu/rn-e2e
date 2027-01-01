# AGENTS.md

Instructions for AI agents working in this repository.

## Project overview

A QA-friendly, **app-agnostic** mobile E2E framework for React Native and native apps.
Appium 4 is the default engine, but engines are pluggable. Everything is config/data
driven; no specific app is hardcoded in the framework. Set `E2E_ROOT` to run against
an external app test project.

## Core conventions (do not violate)

1. **No app data in this repo.** The framework repo holds only framework code and JSON
   templates (`config/*.example.json`). App config (`config/apps.json`, `devices.json`,
   `api.json`), locators, scenarios, and apps live in an **app test project** created by
   `npm run init` and pointed to by `E2E_ROOT` (required for run/list/locators/discover).
2. **Scenarios stay in business language.** No Appium API, selectors, or XPath in
   `scenarios/**/*.spec.ts`. Scenarios live in feature folders `scenarios/<app>/<feature>/`;
   the CLI derives the feature from the folder path. Use `--feature` and `--tag` to filter.
3. **Locators are centralized** in `locators/*.ts` (one file per page, auto-merged by
   `src/locators.ts`) with multi-strategy fallback
   (testID → iOS predicate / class chain → text). Logical names are globally unique.
4. **Engines implement `Engine`** (`src/types.ts`). Register a new engine in
   `src/engines/Engine.ts`; scenario files never change.
5. **Every action carries an assertion** (Shopify pattern) in `src/scenario.ts`.
6. **API calls use the unified entrance** `t.api` / `ApiClient` (`src/api.ts`), with endpoints in `config/api.json` and secrets via `${ENV_VAR}`. Never hardcode URLs or secrets in scenarios.
7. **English everywhere** in code, comments, docs, and messages. Non-English strings are
   allowed ONLY as app UI test data in locators/scenarios.
8. **Evidence first**: failures auto-capture screenshots; reports are JUnit + HTML.

## Common tasks

- Check environment: `npm run doctor`
- Typecheck: `npm run typecheck`
- Validate locators (duplicates, empty strategies — no device): `npm run validate:locators` (add `-- --install-hook` in the app project to run before commit)
- Clean old run artifacts: `npm run clean:artifacts -- --keep 10 --force` (dry-run without `--force`; also `--older-than <days>`)
- List locators by page: `npm run locators`
- Auto-generate page locators: `npm run discover -- --platform android --generate --page <page>` (plan only; add `--write` to apply)
- Generate scenarios from NL specs: `npm run gen:scenarios` (deterministic, no LLM; every step needs a **confirmed** element binding); one spec only: `npm run gen:scenarios -- <file>`; confirm bindings: `npm run gen:scenarios -- --bind <file>`
- List scenarios by feature: `npm run list`
- Run a suite: `npm run test:android -- --app <app-key> --device android-phone`
- Phone farm: `npm run test:android -- --app <app-key> --device phone-1 --device phone-2 --reset --timeout 300000`
- Scaffold external project: `npm run init -- --dir ../my-app-tests --app <app-key> --package com.example.app`
- Preview: `npm run test:android -- --app <app-key> --dry-run` or `--filter <text>`
- Record video evidence: `npm run test:android -- --app <app-key> --record [on-failure]` (chunked, unlimited; `--record-chunk <sec>`, `--record-time-limit <sec>`)
- Record a flow by tapping it: `npm run record -- --app <app-key> --device <dev> --page <page>` (needs `npm run appium:install:recorder` and Appium started with `--plugins recorder`)
- Open the local QA Console (web UI): `E2E_ROOT=<project> npm run console` (`--port 7070`, `--no-open`) — browse scenarios/locators, run tests, live step progress with screenshots, NL workflow highlighting, and start/stop emulators & simulators (experimental)
- Start Appium: `npm run appium:start`
- Standalone API call: `npm run api -- --endpoint <group.path> [--body JSON] [--param k=v]`
- External app project: `E2E_ROOT=/path/to/project npm run test:android -- --app <app-key>`
- Create app project: `npm run init -- --dir ../my-app-tests --app myapp --package com.example.myapp`
- Add an app: edit `$E2E_ROOT/config/apps.json`
- Add a device: edit `$E2E_ROOT/config/devices.json`
- Add an engine: create `src/engines/xxx.ts`, register in `src/engines/Engine.ts`
- Bump version / release: use the `release-manager` skill or `npm run release:patch|minor|major`

## Authoring page locators in natural language

Use the **locator-author** skill at `.claude/skills/locator-author/SKILL.md`. QA
describes a screen in plain language; the agent opens the screen on a connected device,
runs `npm run discover`, and generates `locators/<page>.ts` automatically.
Page files are auto-loaded — no manual index edit. Verify with `npm run locators` and
`npm run typecheck`.

## Authoring scenarios in natural language

Use the **scenario-author** skill at `.claude/skills/scenario-author/SKILL.md`
(mirror: `scenario-author.skill.md` in project root). QA describes a flow in plain
language (any language); the agent binds each step to a logical name in `locators/*.ts`
and writes a `scenarios/<app>/<feature>/*.spec.ts` using only DSL verbs. Bindings are
always **confirmed explicitly** — inline `{{logicalName}}` reference, a `## Elements`
section, or the locked `<name>.bindings.json`; the generator never guesses. If a step has
no binding, the agent runs `npm run discover -- --platform <ios|android> --match "<step>"`
to auto-discover the element's real properties and generates the registry entry, then
confirms the binding. NL specs live in feature folders as `*.nl.md`; generated counterparts
are `*-generated.spec.ts`. Run `npm run gen:scenarios` and `npm run list`. CI runs only
generated `.spec.ts` with zero LLM calls.

## Recording a flow by tapping it

Use `npm run record` when a QA can demonstrate the flow faster than describe it. The
command serves a local page with the device screen; every tap is forwarded **through
Appium**, so the optional Appium recorder plugin captures a structured action trace.
The framework then writes the locators, the `*.nl.md` spec (with confirmed
`{{logicalName}}` references) and the `*-generated.spec.ts` script. Raw physical
touches cannot be captured on Android (Appium never sees them) — the recorder UI is
the supported path. See README §4.7.

## Releases

Use the **release-manager** skill at `.claude/skills/release-manager/SKILL.md`
(mirror: `skill.md` in project root). It runs `scripts/bump-version.mjs`, which updates
`package.json`, `package-lock.json`, and `CHANGELOG.md`, then prints suggested git
commands. Do not commit or tag automatically — let the user decide.

## What NOT to commit

- `node_modules/`, `.npm-cache/`, `artifacts/`, `dist/`, `.appium-home/`, `.local/`, `*.log`, `.DS_Store`.
- Compiled APK/IPA binaries in `apps/` (only `apps/.gitkeep` is tracked).
- Real device UDIDs, signing keys, or credentials.
