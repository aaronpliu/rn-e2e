#!/usr/bin/env tsx
/**
 * gen-scenarios.ts — generate/verify *.spec.ts from *.nl.md specs (no LLM).
 *
 * For every `<name>.nl.md` under the app project's `scenarios/`:
 *  - generates `<name>-generated.spec.ts` using the deterministic NL→DSL generator
 *    when the file is missing or stale (the NL spec is the source of truth)
 *  - reports unresolved steps as TODO comments
 *
 * Usage:
 *   npm run gen:scenarios                          # generate/update all
 *   npm run gen:scenarios -- --check               # only verify sync (non-zero if a file is missing/out of date)
 *   npm run gen:scenarios -- <file>                # only this spec (path, path fragment, or file name)
 *   npm run gen:scenarios -- <file> --check        # verify only this spec
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocators } from '../src/locators.ts';
import { parseNlSpec, generateScenarioCode } from '../src/nl-scenario.ts';
import { frameworkSpecifier } from '../src/config.ts';

const frameworkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = resolve(process.env.E2E_ROOT ?? process.cwd());
const scenarioDir = resolve(appRoot, 'scenarios');
const checkOnly = process.argv.includes('--check');

/** Target filter: a path, path fragment, or bare file name of a single NL spec. */
function parseTarget(argv: string[]): string | undefined {
  const flagIdx = argv.indexOf('--file');
  if (flagIdx >= 0 && argv[flagIdx + 1]) return argv[flagIdx + 1];
  // First positional argument (anything that is not a flag) is the target
  for (const a of argv) {
    if (!a.startsWith('--')) return a;
  }
  return undefined;
}
const target = parseTarget(process.argv.slice(2));

/** Match one NL spec against the target filter (path fragment or file name). */
function matchesTarget(nlPath: string, filter: string): boolean {
  const rel = relative(appRoot, nlPath).replace(/\\/g, '/');
  const base = nlPath.split(/[\\/]/).pop() ?? '';
  const f = filter.replace(/\\/g, '/');
  return rel === f || rel.endsWith(`/${f}`) || base === f || rel.includes(f);
}

function collectNlSpecs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectNlSpecs(full));
    else if (entry.endsWith('.nl.md')) out.push(full);
  }
  return out.sort();
}

if (!existsSync(scenarioDir)) {
  console.log('No app test project scenarios/ directory found (E2E_ROOT not set or not initialized). Skipping NL spec generation.');
  process.exit(0);
}

let nlSpecs = collectNlSpecs(scenarioDir);
if (nlSpecs.length === 0) {
  console.log('No *.nl.md specs found. Write a natural-language spec in scenarios/<app>/<feature>/ first.');
  process.exit(0);
}

if (target) {
  const filtered = nlSpecs.filter((p) => matchesTarget(p, target));
  if (filtered.length === 0) {
    console.error(`No *.nl.md spec matched "${target}". Available specs:`);
    for (const p of nlSpecs) console.error(`  ${relative(appRoot, p)}`);
    process.exit(2);
  }
  if (filtered.length > 1) {
    console.error(`"${target}" matched ${filtered.length} specs; please be more specific:`);
    for (const p of filtered) console.error(`  ${relative(appRoot, p)}`);
    process.exit(2);
  }
  nlSpecs = filtered;
  console.log(`Target: ${relative(appRoot, nlSpecs[0])}`);
}

const { registry } = await loadLocators();
let missing = 0;
let unresolvedTotal = 0;

for (const nlPath of nlSpecs) {
  const markdown = readFileSync(nlPath, 'utf-8');
  const fallbackName = relative(scenarioDir, nlPath).replace(/\.nl\.md$/, '').replace(/[\\/]/g, ' › ');
  const spec = parseNlSpec(markdown, fallbackName);
  // Feature comes from the folder path under scenarios/
  const relDir = relative(scenarioDir, dirname(nlPath));
  if (!spec.feature) spec.feature = relDir || 'general';

  // #framework/... when inside the framework root, else a relative ../.. path
  const relImport = frameworkSpecifier(nlPath, 'scenario.ts');
  const { code, unresolved } = generateScenarioCode(spec, registry, relImport);
  unresolvedTotal += unresolved.length;

  const outPath = nlPath.replace(/\.nl\.md$/, '-generated.spec.ts');
  const upToDate = existsSync(outPath) && readFileSync(outPath, 'utf-8') === code;

  if (checkOnly) {
    if (!upToDate) missing++;
    console.log(`${upToDate ? '✓' : '✗'} ${relative(appRoot, nlPath)} → ${relative(appRoot, outPath)}`);
  } else {
    if (!upToDate) writeFileSync(outPath, code);
    console.log(`${upToDate ? '✓' : '✍'} ${relative(appRoot, nlPath)} → ${relative(appRoot, outPath)}${unresolved.length ? ` (${unresolved.length} TODO)` : ''}`);
  }
}

if (unresolvedTotal > 0) {
  console.warn(`\n⚠️ ${unresolvedTotal} step(s) could not be matched deterministically and were left as TODO comments.`);
  console.warn('   Fix by either:');
  console.warn('   a) generating the missing page locators — open the screen and run:');
  console.warn('      npm run discover -- --platform android --device <dev> --generate --page <page> --write');
  console.warn('   b) declaring the mapping explicitly in the *.nl.md spec:');
  console.warn('      ## Elements');
  console.warn('      <phrase from the step>: <logicalName>');
  console.warn('   c) adding English aliases to locators/<page>.ts (aliases: [...]) or using the scenario-author skill.');
}
if (missing > 0) {
  console.error(`\n${missing} generated scenario(s) are missing or out of date. Run without --check to regenerate.`);
  process.exitCode = 1;
} else if (checkOnly) {
  console.log('\nAll generated scenarios are in sync with their NL specs.');
}
