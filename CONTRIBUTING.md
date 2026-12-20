# Contributing

Thanks for your interest in improving this framework!

## Development setup

```bash
npm install
npm run typecheck
npm run doctor
```

## How to contribute

1. Fork the repository and create a feature branch.
2. Make your change. Keep the core principles in mind:
   - Scenarios stay in business language — no Appium API in scenario files.
   - New engines implement the `Engine` interface; no scenario changes required.
   - New apps/devices are added via JSON config only, never hard-coded.
3. Run `npm run typecheck` and add/update a scenario if your change affects behavior.
4. Update `CHANGELOG.md` (or let the release-manager skill do it).
5. Open a pull request using the template.

## Adding an engine

See section 6 of `README.md`: implement `Engine` in `src/engines/xxx.ts`, register it in `src/engines/Engine.ts`.

## Adding an app or device

Edit `config/apps.json` / `config/devices.json` — no code changes needed.

## Releasing

Use the `release-manager` skill in the project root, or run:

```bash
node scripts/bump-version.mjs patch   # or minor / major
```

This updates `package.json`, `package-lock.json`, and `CHANGELOG.md`, then prints the suggested git tag command.

## Code style

- TypeScript strict mode; no implicit `any`.
- Comments and docs in English. Chinese strings are allowed only as app UI test data.
