#!/usr/bin/env node
/**
 * gen-scenarios.mjs — helper for the scenario-author workflow.
 *
 * Scenario generation itself is agent-driven (see the `scenario-author` skill):
 * an AI reads each *.nl.md spec and writes the matching *-generated.spec.ts.
 * This script lists NL specs and checks that each has a generated counterpart,
 * so drift is caught early (CI runs only the generated .spec.ts, with zero LLM calls).
 */
import { readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const scenarioDir = resolve(root, 'scenarios');
const nlSpecs = readdirSync(scenarioDir).filter((f) => f.endsWith('.nl.md'));

if (nlSpecs.length === 0) {
  console.log('No *.nl.md specs found. Write a natural-language spec in scenarios/ first.');
  process.exit(0);
}

let missing = 0;
for (const nl of nlSpecs) {
  const generated = nl.replace(/\.nl\.md$/, '-generated.spec.ts');
  const path = resolve(scenarioDir, generated);
  const ok = existsSync(path);
  console.log(`${ok ? '✓' : '✗'} ${nl} → ${generated}`);
  if (!ok) missing++;
}

if (missing > 0) {
  console.error(`\n${missing} NL spec(s) have no generated scenario. Ask the AI agent to use the scenario-author skill to generate them.`);
  process.exitCode = 1;
} else {
  console.log('\nAll NL specs have generated scenarios. To regenerate after editing a .nl.md, ask the AI agent to use the scenario-author skill.');
}
