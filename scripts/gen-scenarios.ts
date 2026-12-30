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
 *   npm run gen:scenarios            # generate/update all
 *   npm run gen:scenarios -- --check # only verify sync (non-zero if a file is missing/out of date)
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocators } from '../src/locators.ts';
import { parseNlSpec, generateScenarioCode } from '../src/nl-scenario.ts';

const frameworkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = resolve(process.env.E2E_ROOT ?? process.cwd());
const scenarioDir = resolve(appRoot, 'scenarios');
const checkOnly = process.argv.includes('--check');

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

const nlSpecs = collectNlSpecs(scenarioDir);
if (nlSpecs.length === 0) {
  console.log('No *.nl.md specs found. Write a natural-language spec in scenarios/<app>/<feature>/ first.');
  process.exit(0);
}

const { registry } = await loadLocators();
const frameworkScenario = resolve(frameworkRoot, 'src', 'scenario.ts');
let missing = 0;
let unresolvedTotal = 0;

for (const nlPath of nlSpecs) {
  const markdown = readFileSync(nlPath, 'utf-8');
  const fallbackName = relative(scenarioDir, nlPath).replace(/\.nl\.md$/, '').replace(/[\\/]/g, ' › ');
  const spec = parseNlSpec(markdown, fallbackName);
  // Feature comes from the folder path under scenarios/
  const relDir = relative(scenarioDir, dirname(nlPath));
  if (!spec.feature) spec.feature = relDir || 'general';

  // Relative import from the generated spec to the framework's scenario.ts
  let fromDir = dirname(nlPath);
  try { fromDir = realpathSync(fromDir); } catch { /* ignore */ }
  let relImport = relative(fromDir, frameworkScenario).replace(/\\/g, '/');
  if (!relImport.startsWith('.')) relImport = './' + relImport;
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
  console.warn(`\n⚠️ ${unresolvedTotal} step(s) could not be matched deterministically and were left as TODO comments. Refine aliases/locators or use the scenario-author skill.`);
}
if (missing > 0) {
  console.error(`\n${missing} generated scenario(s) are missing or out of date. Run without --check to regenerate.`);
  process.exitCode = 1;
} else if (checkOnly) {
  console.log('\nAll generated scenarios are in sync with their NL specs.');
}
