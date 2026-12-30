#!/usr/bin/env tsx
/**
 * gen-scenarios.ts — generate/verify *.spec.ts from *.nl.md specs (no LLM).
 *
 * Every step must be bound to a **confirmed** logical element name. A binding comes
 * from exactly one of these sources — never from fuzzy guessing:
 *
 *   1. Inline reference in the NL step:  `Tap the {{loginButton}}`
 *   2. `## Elements` section in the spec: `Tap the Login button: loginButton`
 *   3. Locked binding file: `<name>.bindings.json` (written on first generation)
 *
 * The generated scenario references only the confirmed logical name. If any step is
 * unbound the command fails (exit 1) and lists the step plus ranked candidate hints.
 *
 * Usage:
 *   npm run gen:scenarios                     # generate/update all
 *   npm run gen:scenarios -- --check          # only verify sync (CI)
 *   npm run gen:scenarios -- <file>           # only this spec (name/path/fragment)
 *   npm run gen:scenarios -- <file> --check
 *   npm run gen:scenarios -- --bind <file>    # confirm bindings interactively
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocators } from '../src/locators.ts';
import { parseNlSpec, generateScenarioCode, type BindingFile } from '../src/nl-scenario.ts';
import { frameworkSpecifier } from '../src/config.ts';

const frameworkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = resolve(process.env.E2E_ROOT ?? process.cwd());
const scenarioDir = resolve(appRoot, 'scenarios');
const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check');
const bindMode = argv.includes('--bind');

/** Target filter: a path, path fragment, or bare file name of a single NL spec. */
function parseTarget(args: string[]): string | undefined {
  const flagIdx = args.indexOf('--file');
  if (flagIdx >= 0 && args[flagIdx + 1]) return args[flagIdx + 1];
  for (const a of args) {
    if (!a.startsWith('--')) return a;
  }
  return undefined;
}
const target = parseTarget(argv);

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

/** Path of the lock file for a NL spec. */
function bindingPath(nlPath: string): string {
  return nlPath.replace(/\.nl\.md$/, '.bindings.json');
}

/** Read the locked bindings for a NL spec (empty when absent). */
function readBindings(nlPath: string): BindingFile {
  const p = bindingPath(nlPath);
  if (!existsSync(p)) return { steps: {} };
  try {
    return JSON.parse(readFileSync(p, 'utf-8')) as BindingFile;
  } catch {
    return { steps: {} };
  }
}

/** Write the locked bindings for a NL spec. */
function writeBindings(nlPath: string, bindings: Record<string, string>): void {
  const payload: BindingFile = { steps: bindings, updatedAt: new Date().toISOString() };
  writeFileSync(bindingPath(nlPath), JSON.stringify(payload, null, 2) + '\n');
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
const failedSpecs: string[] = [];

/** Shared input source for confirmation prompts (TTY prompt or piped lines). */
class ConfirmationInput {
  private lines: string[] = [];
  private idx = 0;
  private rl?: ReturnType<typeof createInterface>;

  async init(): Promise<void> {
    if (process.stdin.isTTY) {
      this.rl = createInterface({ input: process.stdin, output: process.stdout });
      return;
    }
    // Non-interactive: read all piped lines up front
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    this.lines = Buffer.concat(chunks).toString('utf-8').split('\n');
  }

  async next(prompt: string): Promise<string> {
    if (this.rl) {
      return new Promise<string>((resolve) => {
        this.rl!.question(prompt, resolve);
      });
    }
    process.stdout.write(prompt);
    const line = this.lines[this.idx] ?? '';
    this.idx++;
    process.stdout.write(`${line}\n`);
    return line;
  }

  close(): void {
    this.rl?.close();
  }
}

/** Ask the user to confirm a logical element for one unbound step. */
async function confirmBinding(
  input: ConfirmationInput,
  prose: string,
  hints: Array<{ name: string; score: number; description?: string }>,
  allNames: string[],
): Promise<string | undefined> {
  console.log(`\n  Step: ${prose}`);
  if (hints.length > 0) {
    console.log('  Candidates (ranked by text similarity — confirm or correct):');
    hints.forEach((h, i) => {
      console.log(`    ${i + 1}) ${h.name}${h.description ? ` — ${h.description}` : ''}`);
    });
  }
  console.log(`  Available logical names: ${allNames.join(', ')}`);
  const answer = await input.next('  Logical element name (empty to skip): ');
  const trimmed = answer.trim();
  // A number selects one of the ranked candidates
  const asIndex = Number(trimmed);
  if (Number.isInteger(asIndex) && asIndex >= 1 && asIndex <= hints.length) {
    return hints[asIndex - 1].name;
  }
  return trimmed.length > 0 ? trimmed : undefined;
}

for (const nlPath of nlSpecs) {
  const markdown = readFileSync(nlPath, 'utf-8');
  const fallbackName = relative(scenarioDir, nlPath).replace(/\.nl\.md$/, '').replace(/[\\/]/g, ' › ');
  const spec = parseNlSpec(markdown, fallbackName);
  const relDir = relative(scenarioDir, dirname(nlPath));
  if (!spec.feature) spec.feature = relDir || 'general';

  // #framework/... when inside the framework root, else a relative ../.. path
  const relImport = frameworkSpecifier(nlPath, 'scenario.ts');
  const locked = readBindings(nlPath);
  let { code, unresolved, bindings, hints } = generateScenarioCode(spec, registry, relImport, locked.steps);

  // --bind: let the user confirm the missing bindings, then persist them
  if (bindMode && unresolved.length > 0 && !process.stdin.isTTY) {
  console.log('\n(not a TTY — reading confirmations from stdin, one logical name per line; empty line = skip)');
}
if (bindMode && unresolved.length > 0) {
    console.log(`\nConfirming bindings for ${relative(appRoot, nlPath)}:`);
    const allNames = Object.keys(registry);
    const confirmed: Record<string, string> = { ...locked.steps };
    const input = new ConfirmationInput();
    await input.init();
    for (const prose of unresolved) {
      const name = await confirmBinding(input, prose, hints[prose] ?? [], allNames);
      if (name) confirmed[prose] = name;
    }
    input.close();
    writeBindings(nlPath, confirmed);
    const retry = generateScenarioCode(spec, registry, relImport, confirmed);
    code = retry.code;
    unresolved = retry.unresolved;
    bindings = retry.bindings;
    hints = retry.hints;
  }

  const outPath = nlPath.replace(/\.nl\.md$/, '-generated.spec.ts');

  // Persist confirmed bindings so later regenerations stay exact (even on partial failure,
  // so no confirmation work is lost)
  if (Object.keys(bindings).length > 0) {
    const existing = readBindings(nlPath);
    const merged = { ...existing.steps, ...bindings };
    if (JSON.stringify(merged) !== JSON.stringify(existing.steps)) writeBindings(nlPath, merged);
  }

  const upToDate = existsSync(outPath) && readFileSync(outPath, 'utf-8') === code;

  if (checkOnly) {
    if (!upToDate) missing++;
    console.log(`${upToDate ? '✓' : '✗'} ${relative(appRoot, nlPath)} → ${relative(appRoot, outPath)}`);
  } else if (unresolved.length > 0) {
    // Fail loudly: never write a script that guesses an element
    failedSpecs.push(relative(appRoot, nlPath));
    console.log(`✗ ${relative(appRoot, nlPath)} → ${relative(appRoot, outPath)} (${unresolved.length} unbound step(s))`);
    for (const prose of unresolved) {
      console.log(`    unbound step: ${prose}`);
      const cands = hints[prose] ?? [];
      if (cands.length > 0) {
        console.log('    candidates (confirm one):');
        for (const c of cands) console.log(`      - ${c.name}${c.description ? ` — ${c.description}` : ''}`);
      }
    }
  } else {
    if (!upToDate) writeFileSync(outPath, code);
    console.log(`${upToDate ? '✓' : '✍'} ${relative(appRoot, nlPath)} → ${relative(appRoot, outPath)}`);
  }
  unresolvedTotal += unresolved.length;
}

if (unresolvedTotal > 0) {
  console.error(`\n✗ ${unresolvedTotal} step(s) have no confirmed element binding — no script was written for them.`);
  console.error('  Confirm the element either by:');
  console.error('    a) referencing it inline in the *.nl.md step:      Tap the {{loginButton}}');
  console.error('    b) declaring it in a `## Elements` section:        Tap the Login button: loginButton');
  console.error('    c) running the interactive binding helper:         npm run gen:scenarios -- --bind <file>');
  console.error(`  Affected specs: ${failedSpecs.join(', ') || '(none)'}`);
  process.exit(1);
}
if (missing > 0) {
  console.error(`\n${missing} generated scenario(s) are missing or out of date. Run without --check to regenerate.`);
  process.exitCode = 1;
} else if (checkOnly) {
  console.log('\nAll generated scenarios are in sync with their NL specs.');
}
