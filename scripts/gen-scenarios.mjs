#!/usr/bin/env node
/**
 * gen-scenarios.mjs — helper for the scenario-author workflow.
 *
 * Scenario generation itself is agent-driven (see the `scenario-author` skill):
 * an AI reads each *.nl.md spec and writes the matching *-generated.spec.ts.
 * This script lists NL specs and checks that each has a generated counterpart,
 * so drift is caught early (CI runs only the generated .spec.ts, with zero LLM calls).
 */
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(process.env.E2E_ROOT ?? process.cwd());
const scenarioDir = resolve(root, 'scenarios');

/** Recursively collect *.nl.md files under scenarios/<feature>/ */
function collectNlSpecs(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectNlSpecs(full));
    else if (entry.endsWith('.nl.md')) out.push(full);
  }
  return out.sort();
}

if (!existsSync(scenarioDir)) {
  console.log('No app test project scenarios/ directory found (E2E_ROOT not set or not initialized). Skipping NL sync check.');
  process.exit(0);
}

const nlSpecs = collectNlSpecs(scenarioDir);

if (nlSpecs.length === 0) {
  console.log('No *.nl.md specs found. Write a natural-language spec in scenarios/<feature>/ first.');
  process.exit(0);
}

let missing = 0;
for (const nl of nlSpecs) {
  const generated = nl.replace(/\.nl\.md$/, '-generated.spec.ts');
  const ok = existsSync(generated);
  console.log(`${ok ? '✓' : '✗'} ${relative(root, nl)} → ${relative(root, generated)}`);
  if (!ok) missing++;
}

if (missing > 0) {
  console.error(`\n${missing} NL spec(s) have no generated scenario. Ask the AI agent to use the scenario-author skill to generate them.`);
  process.exitCode = 1;
} else {
  console.log('\nAll NL specs have generated scenarios. To regenerate after editing a .nl.md, ask the AI agent to use the scenario-author skill.');
}
