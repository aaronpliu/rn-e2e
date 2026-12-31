---
name: record-author
description: Record a mobile flow by tapping it on a device and turn the recording into locators, a natural-language spec and a test script. Use when the user asks to record a scenario, capture a user flow, or generate a script from a demonstration.
---

# Record Author

Turn a **demonstration** into a test script: a QA performs the flow, the framework
writes the locators, the natural-language spec and the runnable script.

## When to use

- "Record this flow", "capture what I do on the phone", "generate a script from my demo"
- Faster than describing a flow in words — especially for long or visual flows

## When NOT to use

- The flow must be reproducible from a clean state on every run → write the NL spec
  (`*.nl.md`) instead; recordings capture incidental taps.
- The element set is already known → use `npm run discover -- --generate` for locators
  and `npm run gen:scenarios` for the script (no recording needed).

## Prerequisites

```bash
npm run appium:install:recorder                              # install the plugin (once)
npm run appium:start -- --port 4723 --plugins recorder        # start Appium with it
```

Without the plugin the command explains what is missing and exits — nothing else breaks.

## Procedure

1. Start the recorder:

   ```bash
   npm run record -- --app <app-key> --device <device-name> --page <page> --name "<title>"
   ```

   It opens a local page (e.g. `http://127.0.0.1:52558/`) showing the device screen
   with numbered clickable overlays and an action-button list on the right.

2. Ask the user to **perform the flow in that page**. Clicking an overlay sends the
   action through Appium, so the recorder plugin captures it.

3. The user presses **"Stop & generate"** (or Ctrl+C). Three artifacts are written:

   | Artifact | Path |
   |---|---|
   | Locators | `locators/<page>.ts` (merged; existing names are kept, a `.bak` is kept) |
   | NL spec | `scenarios/<app>/<feature>/<page>.nl.md` (confirmed `{{logicalName}}` refs) |
   | Script | `scenarios/<app>/<feature>/<page>-generated.spec.ts` |

4. Review the artifacts with the user:
   - Rename the generated logical names (`element1` → a meaningful name) — the
     `aliases` keep the real UI text.
   - Re-word the NL steps if they read mechanically.
   - Re-run `npm run gen:scenarios -- <page>.nl.md` after editing the spec.

5. Verify the generated script really runs:

   ```bash
   npm run test:android -- --app <app-key> --feature <app>/<page>
   ```

## Important facts

- **Raw physical touches cannot be captured.** Appium never sees a finger on the
  screen (Android does not even re-emit injected gestures to `getevent`). The recorder
  UI is the supported path: every action is an Appium command, which is what the
  plugin records.
- **Bindings are confirmed, not guessed.** The recording yields the locator that was
  actually used, so the generated `{{logicalName}}` references are exact.
- **Passwords are never stored.** The plugin redacts them; the spec says
  "the secret" and the value must be supplied separately.
- The recorder writes into the **app project** (`E2E_ROOT`), never into the framework repo.
