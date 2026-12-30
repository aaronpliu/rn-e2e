---
name: locator-author
description: Generate a page locator file (locators/*.ts) from a QA's natural-language description of a screen, using live UI discovery. Use when a QA asks to "add a page", "define locators for the X screen", or describes elements on a screen without wanting to write TypeScript.
---

# Locator Author

Turn a QA's plain-language description of a screen into a page locator file —
**QA never writes TypeScript by hand**.

## When to use

- "Add locators for the settings page"
- "Define the elements on the login screen"
- "We have a new 'Payment' page, here's what's on it"
- The scenario-author skill found no matching element and needs a new page file

## Hard rules

1. **Never invent element properties.** Every value (`resource-id`, `testID`, `text`,
   `content-desc`, `accessibility-id`) must come from a live discovery dump or from an
   explicit testID contract the QA provides.
2. **Logical names must be unique across all pages.** Check `npm run locators` first;
   if a name exists, reuse it or ask the QA for a different name.
3. Include `description` and `aliases` (with the QA's exact words + language variants)
   so both humans and the scenario-author skill can match them.
4. Strategy order: stable ID (`testId` / `resourceId`) → `accessibilityLabel` →
   `text` → `iosPredicate` / `iosClassChain`. Chinese UI strings are test data, keep them.
5. Generated files are plain TypeScript but QA reviews them; do not commit unless asked.

## Procedure

1. **Ask QA to open the target screen** on a connected real device / emulator (or a
   simulator on macOS for iOS). The screen must be visible in the foreground.
2. **Discover + auto-generate locators** from the live app:

   ```bash
   # one-shot: scan the current screen and write/merge locators/<page>.ts
   npm run discover -- --platform android --generate --page settings
   npm run discover -- --platform ios --app <key> --device ios-phone --generate --page settings
   # inspect only (no write):
   npm run discover -- --platform android --match "settings button"
   ```

   `--generate` **plans** the update: it compares the live page with the existing
   locator file and reports `added` / `changed` (before → after) / `not-on-screen`
   (kept, may be stale) / unchanged, plus which referenced scenarios are impacted and
   which entries are unused by any scenario. Nothing is written until `--write`.
   On `--write`, new elements are appended, existing entries are preserved (changed ones
   are NOT auto-overwritten), and a `.bak` backup is created. Ambiguous shared
   resource-ids are dropped in favour of content-desc; icon glyphs/URLs/debug text
   are filtered.

   This prints every element's real properties and suggested strategies.

3. **Match the QA's description** to discovered elements. For each named element, choose
   the best candidate (prefer actionable elements with stable IDs; disambiguate shared
   IDs with `content-desc`).
4. **Call `npm run locators`** to see existing names/pages and avoid duplicates.
5. **Write `locators/<page>.ts`** using the template below. The file is
   auto-loaded by `src/locators.ts` — no index edit needed.
6. **Validate**: `npm run typecheck` and `npm run locators` (the new page and names appear).
7. Show the user the generated file and explain any assumptions. Do not commit unless asked.

## Template

```ts
/**
 * <PageName> page locators.
 * Generated from the QA's plain-language description via live UI discovery.
 */
import { defineLocators } from '#framework/locators.ts';

export default defineLocators({
  <logicalName>: {
    description: '<English description>',
    aliases: ['<QA words>', '<synonyms>', '<non-English variants>'],
    strategies: [
      // copy from discovery output, most stable first
      { kind: 'testId', value: '<expected testID>' },
      { kind: 'resourceId', value: '<com.app:id/...>' },     // Android only
      { kind: 'accessibilityLabel', value: '<content-desc>' },
      { kind: 'text', value: '<visible text>' },
      { kind: 'iosPredicate', value: 'label == "..."' },    // iOS only
    ],
  },
  // ...one entry per element
});
```

## Notes

- If an element has no stable ID and only time-varying text, pick a **stable part** of
  the text (e.g. a user name instead of "下午好/晚上好") or ask the QA to add a testID.
- To add a testID later: keep the testID strategy first in the list; once the app is
  rebuilt with it, the existing strategy wins automatically and the fallbacks stay.
- `src/locators.ts` is a re-export shim; never edit it for new pages.
