---
name: release-manager
description: Manage version bumps and releases for this project. Use when the user asks to bump the version, prepare a release, update the changelog, or tag a new version of the rn-e2e framework.
---

# Release Manager

Use this skill to bump the project version and prepare a release consistently.

## When to use

- "Bump the version"
- "Prepare a release"
- "Update the changelog"
- "Tag a new version"

## Procedure

1. Determine the bump type from the user's request:
   - `patch` for bug fixes / small changes (default)
   - `minor` for new features (new engine, new config field, new DSL capability)
   - `major` for breaking changes (Engine interface, config schema, scenario DSL)
   - If the user gives an explicit version (e.g. `1.2.3`), use it directly.

2. Run the bump script from the project root:

   ```bash
   node scripts/bump-version.mjs patch   # or minor / major / explicit version
   ```

   The script:
   - reads the current version from `package.json`
   - updates `package.json` and `package-lock.json`
   - inserts a new dated section into `CHANGELOG.md` under `[Unreleased]`
   - prints the suggested git commands

3. Review the changes (`git diff package.json package-lock.json CHANGELOG.md`).
   If the release contains notable changes, add them under the new version section in `CHANGELOG.md`.

4. Report the suggested commands to the user:

   ```bash
   git add package.json package-lock.json CHANGELOG.md
   git commit -m "chore: release vX.Y.Z"
   git tag vX.Y.Z
   git push origin main vX.Y.Z
   npm run release:publish
   ```

   `npm run release:publish` runs `scripts/publish-release.mjs`, which extracts the
   `[X.Y.Z]` section from `CHANGELOG.md`, appends a `**Full Changelog**: [vPREV...vX.Y.Z]`
   comparison link (previous tag from `git tag` or CHANGELOG), and creates (or updates)
   the GitHub Release page via the REST API using `GH_TOKEN` / `GITHUB_TOKEN` or the
   macOS git credential helper (`repo` scope). Do NOT commit, tag, or publish automatically
   — let the user decide.

## Notes

- Always keep `CHANGELOG.md` in Keep a Changelog format and versions in SemVer.
- Comments and docs stay in English; Non-English strings are only app UI test data.
