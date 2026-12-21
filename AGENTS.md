# AGENTS.md

Instructions for AI agents working in this repository.

## Project overview

A QA-friendly mobile E2E framework for React Native apps. Appium 4 is the default
engine, but engines are pluggable. The framework is configuration-driven and supports
multiple apps and devices (real devices, simulators, cloud).

## Core conventions (do not violate)

1. **No app is hardcoded in source.** Apps live in `config/apps.json`, devices in
   `config/devices.json`. Adding an app/device = editing JSON only.
2. **Scenarios stay in business language.** No Appium API, selectors, or XPath in
   `scenarios/**/*.spec.ts`. QA writes `t.tap('loginButton')`, not driver calls.
   Scenarios live in feature folders `scenarios/<app>/<feature>/`; the CLI derives the
   feature from the folder path. Use `--feature` and `--tag` to filter runs.
3. **Locators are centralized** in `src/locators/pages/*.ts` (one file per page, auto-merged by `src/locators/index.ts`) with multi-strategy fallback
   (testID → iOS predicate / class chain → text). Change one place, all scenarios benefit.
4. **Engines implement `Engine`** (`src/types.ts`). Register a new engine in
   `src/engines/Engine.ts`; scenario files never change.
5. **Every action carries an assertion** (Shopify pattern) in `src/scenario.ts`.
6. **English everywhere** in code, comments, docs, and messages. Chinese strings are
   allowed ONLY as app UI test data (e.g. `学生`, `语文`) in locators/scenarios.
7. **Evidence first**: failures auto-capture screenshots; reports are JUnit + HTML.

## Common tasks

- Check environment: `npm run doctor`
- Typecheck: `npm run typecheck`
- List locators by page: `npm run locators`
- Run a suite: `npm run test:android -- --app lexue --device android-phone`
- Add an app: edit `config/apps.json`
- Add a device: edit `config/devices.json`
- Add an engine: create `src/engines/xxx.ts`, register in `src/engines/Engine.ts`
- Bump version / release: use the `release-manager` skill (see below) or
  `npm run release:patch|minor|major`

## Authoring page locators in natural language

Use the **locator-author** skill at `.claude/skills/locator-author/SKILL.md`. QA
describes a screen in plain language; the agent opens the screen on a connected device,
runs `npm run discover`, and generates `src/locators/pages/<page>.ts` automatically.
Page files are auto-loaded by `src/locators/index.ts` — no manual index edit. QA never
writes TypeScript by hand. Verify with `npm run locators` and `npm run typecheck`.

## Authoring scenarios in natural language

Use the **scenario-author** skill at `.claude/skills/scenario-author/SKILL.md`
(mirror: `scenario-author.skill.md` in project root). A QA describes a flow in plain
language (any language); the agent maps words to logical names via `description` +
`aliases` in `src/locators/pages/*.ts` and writes a `scenarios/<app>/<feature>/*.spec.ts` using
only DSL verbs. If a step has no matching logical element, the agent runs
`npm run discover -- --platform <ios|android> --match "<step>"` to auto-discover the
element's real properties from the live device and auto-generates the registry entry —
no human property lookup and no invented selectors. NL specs live in feature folders as
`*.nl.md`; their generated counterparts are `*-generated.spec.ts`. Run
`npm run gen:scenarios` to check every NL spec has a generated file, and `npm run list`
to see scenarios grouped by feature. CI runs only generated `.spec.ts` with zero LLM calls.

## Releases

Use the **release-manager** skill located at `.claude/skills/release-manager/SKILL.md`
(mirror: `skill.md` in project root). It runs `scripts/bump-version.mjs`, which updates
`package.json`, `package-lock.json`, and `CHANGELOG.md`, then prints suggested git
commands. Do not commit or tag automatically — let the user decide.

## What NOT to commit

- `node_modules/`, `.npm-cache/`, `artifacts/`, `dist/`, `*.log`, `.DS_Store` (already in `.gitignore`).
- Compiled APK/IPA binaries in `apps/` (only `apps/.gitkeep` is tracked).
- Real device UDIDs, signing keys, or credentials.
