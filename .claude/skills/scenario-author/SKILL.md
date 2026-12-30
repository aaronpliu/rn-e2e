---
name: scenario-author
description: Generate or update a test scenario (.spec.ts) from a QA's natural-language description. Use when a QA asks to "write a test", "create a scenario", "add a test case", or describes a UI flow in plain language for this project.
---

# Scenario Author

Turn a natural-language test request into a committed, deterministic scenario file.
The AI authors the test once; CI runs only plain TypeScript with **no LLM in the loop**.

## When to use

- "Write a test that logs in as a student and opens the first Chinese task"
- "Add a scenario for wrong password"
- "用自然语言写一个登录测试" (any language is fine)
- Update an existing scenario described in plain language

## Hard rules (never violate)

1. **Emit only the DSL verbs** from `TestContext` (`src/scenario.ts`):
   - Actions: `tap`, `longPress`, `type`, `clear`, `scrollUntilVisible`, `swipe`, `back`,
     `dismissKeyboard`, `openDeepLink`, `restartApp`
   - Assertions: `see`, `dontSee`, `assertText`
   - Condition waits: `waitUntil`, `waitGone`
   - API: `t.api.call/get/post/put/delete` (named endpoints from `config/api.json`, never hardcoded URLs/secrets)
   - Discouraged escape hatch: `UNSAFE_pause` (avoid; prefer `waitUntil` / `see`)
   No Appium API, no selectors, no XPath in the generated file.
2. **Use only logical names registered in `locators/*.ts`.** Map the QA's words to
   a logical name via that entry's `description` and `aliases`.
3. **If a step has no matching logical element, DISCOVER IT from the live app** (see
   "Element auto-discovery" below). Never invent a selector from imagination.
4. Every action should be followed by a `see` assertion where a logical element exists
   (Shopify pattern: action = assertion).
5. Bind the scenario to an app with `{ app: '<key>' }` matching `config/apps.json`
   and add `tags` (e.g. `['smoke', 'login']`) for `--tag` filtering.
6. Comments and scenario names in English; Chinese strings only as app UI test data.

## Element auto-discovery (no human property lookup)

When a step has no matching logical element in `locators/*.ts`, ask the QA to
navigate the app (via a connected real device / emulator) to the screen containing
that element, then run:

```bash
npm run discover -- --platform android --match "<the step in plain language>"
# or, for the full list of every element on the current screen:
npm run discover -- --platform android
# iOS: npm run discover -- --platform ios --app <key> --device ios-phone
```

This dumps the live UI tree (Android via ADB `uiautomator dump`, iOS via a short
Appium session), prints **every element's real properties** — `resource-id`,
`text`, `content-desc`, `accessibility-id`, `class`, `bounds`, `clickable` — and
suggests locator strategies in stability order. `--match` filters by the QA's
natural-language words.

Then:
1. Pick the candidate that best fits the step (prefer `clickable` elements with a
   stable `resource-id` / `accessibility-id`; if several elements share a resource-id,
   prefer `content-desc` to disambiguate).
2. Add a new entry to the **correct page file** under `locators/<page>.ts`
   (e.g. `login.ts`, `home.ts`, `course.ts`). For a brand-new page, use the
   **locator-author** skill — it creates the page file from live discovery; no manual
   index edit is needed (page files are auto-loaded). The entry needs:
   - a descriptive logical name (must be unique across ALL pages — duplicate names throw at load time),
   - `description` + `aliases` (include the QA's words and any language variants),
   - the suggested `strategies` (copy from the discovery output; keep them in order).
3. Continue generating the scenario. Show the user the new registry entry and the
   generated scenario for review. Do not commit unless asked.

If the QA cannot navigate to the screen or no device is connected, STOP and ask
for the screen state — do not guess element properties.

## Procedure

1. Read `AGENTS.md`, `locators/*.ts`, and 1–2 existing `scenarios/*.spec.ts` for style.
2. Break the user's request into ordered steps.
3. For each step, find the logical element whose `description` or `aliases` best matches
   the user's words (case-insensitive; match any language).
4. Write the scenario using the template below.
5. Place the file in a feature folder: `scenarios/<app>/<feature>/<name>.spec.ts`
   (e.g. `scenarios/myapp/login/`, `scenarios/myapp/learning/`). The CLI derives the
   feature from the folder path automatically; do NOT repeat it in the scenario options.
   Import path from `scenarios/<app>/<feature>/` is `../../../src/scenario.ts`.
6. Run `npm run typecheck` and `npm run list`. If typecheck fails, fix and re-run before reporting done.
7. Show the user the generated file and explain any assumptions. Do not commit unless asked.

## Template

```ts
// scenarios/<app>/<feature>/<name>.spec.ts
import { scenario } from '../../../src/scenario.ts';

scenario('<English scenario name>', async (t) => {
  // 1. <business step in English>
  await t.tap('<logicalName>');
  await t.see('<logicalName>');
  // 2. ...
}, { app: '<app key>', tags: ['<tag1>', '<tag2>'] });
```

## If the user provided a `.nl.md` spec

A natural-language spec lives next to its generated scenario, e.g.:

```
scenarios/<app>/<feature>/login.nl.md               ← human-maintained, plain language
scenarios/<app>/<feature>/login-generated.spec.ts  ← generated from it, committed, run by CI
```

`npm run gen:scenarios` (all specs) or `npm run gen:scenarios -- <file>` (a single spec, by file
name / path / path fragment) **deterministically generates** the matching `*-generated.spec.ts`
from each `*.nl.md` (no LLM): it splits compound steps, maps verbs (tap/see/type/scroll/
wait/reset) and matches elements via locator `aliases`/`description`. Unmatched steps are
emitted as `// TODO` comments. `--check` verifies sync (CI). If a step is unmapped, refine
the locator aliases (see locator-author) or edit the generated file manually.

### Pinning a phrase to a logical element

Element bindings are always **confirmed explicitly** — the generator never guesses.
Use an inline reference in the step:

```markdown
1. Tap the {{loginButton}}.
```

…or a `## Elements` section in the spec:

```markdown
## Elements

home page greeting: welcomeText
Chinese subject: chineseCard
```

…or run `npm run gen:scenarios -- --bind <file>` to confirm interactively (writes
`<name>.bindings.json`). If a step has no confirmed binding the command fails with
ranked candidate hints — fix the binding, then regenerate.

## Notes

- The `aliases` field in `locators/*.ts` is the NL→logical-name vocabulary. When the
  team uses a new phrase for an element, add it there — not in the scenario.
- For live app exploration to discover new elements, use agent-device MCP; that is an
  authoring-time aid only, never part of CI execution.
