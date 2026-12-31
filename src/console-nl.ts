/**
 * QA Console helpers: map a running scenario's DSL step names back to the
 * natural-language workflow of its `*.nl.md` spec.
 *
 * The generator writes one `await t.<method>(...)` per NL step and keeps the NL
 * text as a trailing comment. So the pairing is:
 *   - find the sibling `*.nl.md` (e.g. `login-generated.spec.ts` ↔ `login.nl.md`)
 *   - parse its `## Steps` (parseNlSpec) → ordered prose
 *   - scan the generated spec for its `await t.` lines → ordered DSL steps
 *   - map by index (generator emits one call per NL step) with a token-overlap
 *     fallback for hand-written specs
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseNlSpec, stripInlineRefs, type NlSpec } from './nl-scenario.ts';

export interface NlWorkflowStep {
  /** 1-based index in the NL spec */
  index: number;
  /** The NL prose (without {{logicalName}} refs) */
  text: string;
  /** Logical names referenced by the step, when any */
  elements: string[];
}

export interface DslStepLine {
  /** 1-based index of the `await t.` line in the spec */
  index: number;
  /** The generated DSL call, e.g. `await t.tap('loginButton')` */
  code: string;
  /** The trailing NL comment, when present */
  comment?: string;
  /** Matched NL workflow step index (1-based), when resolvable */
  nlStep?: number;
}

export interface ScenarioWorkflow {
  /** The NL manifest path, when a sibling `*.nl.md` exists */
  nlPath?: string;
  /** The generated spec path */
  specPath?: string;
  nlSteps: NlWorkflowStep[];
  dslSteps: DslStepLine[];
}

/** Find the sibling `*.nl.md` for a generated spec file. */
export function findNlSpecForSpec(specPath: string): string | undefined {
  const dir = dirname(specPath);
  const base = basename(specPath);
  const candidates: string[] = [];
  if (base.endsWith('-generated.spec.ts')) {
    candidates.push(resolve(dir, base.replace(/-generated\.spec\.ts$/, '.nl.md')));
  }
  candidates.push(resolve(dir, base.replace(/\.spec\.ts$/, '.nl.md')));
  for (const c of candidates) if (existsSync(c)) return c;
  return undefined;
}

/** Scan a generated spec for its `await t.<verb>(...)` lines (with trailing NL comments). */
export function scanDslSteps(source: string): DslStepLine[] {
  const out: DslStepLine[] = [];
  let index = 0;
  for (const line of source.split('\n')) {
    const m = line.match(/^\s*await\s+t\.[A-Za-z]+\(/);
    if (!m) continue;
    index++;
    const comment = line.match(/\/\/\s*(.*)$/)?.[1]?.trim();
    out.push({ index, code: line.trim(), comment });
  }
  return out;
}

/** Normalise text for a loose token comparison. */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[{}]/g, ' ')
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter((w) => w.length > 1);
}

/** Fraction of `part`'s tokens that appear in `whole` (containment, 0..1). */
function containment(part: string, whole: string): number {
  const tp = new Set(tokens(part));
  const tw = new Set(tokens(whole));
  if (tp.size === 0 || tw.size === 0) return 0;
  let hit = 0;
  for (const w of tp) if (tw.has(w)) hit++;
  return hit / tp.size;
}

/** Parse a NL spec file into workflow steps. */
export function parseNlWorkflow(markdown: string, fallbackName: string): { spec: NlSpec; steps: NlWorkflowStep[] } {
  const spec = parseNlSpec(markdown, fallbackName);
  const steps: NlWorkflowStep[] = spec.steps.map((raw, i) => {
    const elements = [...raw.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]);
    return { index: i + 1, text: stripInlineRefs(raw), elements };
  });
  return { spec, steps };
}

/**
 * Build the workflow for a scenario's spec file: NL steps (if a sibling `*.nl.md`
 * exists) + DSL steps, mapped by order with a token-overlap fallback.
 */
export function buildScenarioWorkflow(specPath: string): ScenarioWorkflow {
  const source = readFileSync(specPath, 'utf-8');
  const dslSteps = scanDslSteps(source);
  const nlPath = findNlSpecForSpec(specPath);
  let nlSteps: NlWorkflowStep[] = [];
  if (nlPath) {
    const { steps } = parseNlWorkflow(readFileSync(nlPath, 'utf-8'), basename(nlPath));
    nlSteps = steps;
  }
  // Map DSL → NL. The generator emits one DSL call per NL step, but it may split
  // a compound NL step into several calls — so use containment of the DSL comment
  // (which is the NL sub-clause) in the NL prose, greedily and monotonically.
  if (nlSteps.length > 0) {
    let lastNl = 0;
    for (const d of dslSteps) {
      const text = d.comment && d.comment.length > 0 ? d.comment : d.code;
      let best = 0;
      let bestScore = 0;
      for (const n of nlSteps) {
        if (n.index < lastNl) continue; // keep monotonic order
        const score = Math.max(containment(text, n.text), containment(d.code, n.text));
        if (score > bestScore) { bestScore = score; best = n.index; }
      }
      if (best > 0 && bestScore >= 0.5) {
        d.nlStep = best;
        lastNl = best;
      }
    }
  }
  return { nlPath, specPath, nlSteps, dslSteps };
}

/**
 * Map the runtime step names of a scenario (e.g. `Tap loginButton`,
 * `Expect welcomeText visible`) to NL workflow step indices.
 *
 * Runtime steps include synthetic ones (e.g. `Reset app` from beforeEach) that
 * have no NL counterpart — those stay unmapped.
 */
export function mapRuntimeStepsToNl(
  runtimeStepNames: string[],
  workflow: ScenarioWorkflow,
): Array<number | undefined> {
  if (workflow.nlSteps.length === 0) return runtimeStepNames.map(() => undefined);
  const dsl = workflow.dslSteps;
  const out: Array<number | undefined> = [];
  let cursor = 0;

  for (const runtimeName of runtimeStepNames) {
    // Runtime names look like "Tap studentRoleButton" / "Expect welcomeText visible" —
    // the logical name is literally inside the generated DSL line (t.tap('…')).
    let matched = cursor;
    let found = false;
    for (let i = cursor; i < dsl.length; i++) {
      const code = dsl[i].code;
      // Extract the logical name(s) referenced in the runtime step text
      const names = runtimeName.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
      if (names.some((n) => n.length > 2 && code.includes("'" + n + "'"))) {
        matched = i;
        found = true;
        break;
      }
    }
    if (!found) {
      // Fall back to comment token similarity against remaining DSL lines
      for (let i = cursor; i < dsl.length; i++) {
        const text = [dsl[i].comment ?? '', dsl[i].code].join(' ');
        if (containment(runtimeName, text) >= 0.6) { matched = i; found = true; break; }
      }
    }
    if (found) {
      cursor = matched + 1;
      out.push(dsl[matched].nlStep);
    } else {
      // Synthetic step (e.g. `Reset app` from beforeEach) — no NL counterpart
      out.push(undefined);
    }
  }
  return out;
}

/**
 * Back-compat helper: try to find the spec file for a scenario name.
 * Scenarios are registered with their name + feature; we can't know the file
 * directly, so the console passes the file when listing the workflow.
 */
export function specFileForScenario(feature: string | undefined, scenarioName: string): string | undefined {
  void feature; void scenarioName;
  return undefined;
}
