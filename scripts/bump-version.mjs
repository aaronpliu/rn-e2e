#!/usr/bin/env node
/**
 * bump-version.mjs — bump the project version and update CHANGELOG.md.
 *
 * Usage:
 *   node scripts/bump-version.mjs patch|minor|major [1.2.3]
 *
 * - Reads the current version from package.json
 * - Computes the next version (or accepts an explicit one)
 * - Updates package.json and package-lock.json
 * - Moves CHANGELOG's [Unreleased] section under the new version with today's date
 * - Prints the suggested git tag command
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkgPath = resolve(root, 'package.json');
const lockPath = resolve(root, 'package-lock.json');
const changelogPath = resolve(root, 'CHANGELOG.md');

const part = process.argv[2] ?? 'patch';
const explicit = process.argv[3];

const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
const current = pkg.version;
const [ma, mi, pa] = current.split('.').map(Number);
let next;
if (explicit) {
  next = explicit;
} else if (part === 'major') {
  next = `${ma + 1}.0.0`;
} else if (part === 'minor') {
  next = `${ma}.${mi + 1}.0`;
} else {
  next = `${ma}.${mi}.${pa + 1}`;
}

pkg.version = next;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

if (existsSync(lockPath)) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf-8'));
  lock.version = next;
  if (lock.packages?.['']) lock.packages[''].version = next;
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
}

if (existsSync(changelogPath)) {
  const changelog = readFileSync(changelogPath, 'utf-8');
  const today = new Date().toISOString().slice(0, 10);
  const lines = changelog.split('\n');
  const uIdx = lines.findIndex((l) => /^## \[Unreleased\]/.test(l));
  if (uIdx >= 0) {
    // Find the next version heading after [Unreleased]
    let nextHeading = lines.findIndex((l, i) => i > uIdx && /^## \[/.test(l));
    if (nextHeading < 0) nextHeading = lines.length;
    const unreleasedBody = lines.slice(uIdx + 1, nextHeading).join('\n').trim();
    const header = `## [${next}] - ${today}`;
    const rest = lines.slice(nextHeading).join('\n');
    const updated = [
      ...lines.slice(0, uIdx + 1),
      '',
      header,
      unreleasedBody ? `\n${unreleasedBody}\n` : '',
      rest,
    ].join('\n').replace(/\n{3,}/g, '\n\n');
    writeFileSync(changelogPath, updated);
  }
}

console.log(`Version bumped: ${current} → ${next}`);
console.log(`Suggested next steps:`);
console.log(`  git add package.json package-lock.json CHANGELOG.md`);
console.log(`  git commit -m "chore: release v${next}"`);
console.log(`  git tag v${next}`);
