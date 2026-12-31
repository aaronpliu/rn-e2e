/**
 * Locator validation: catch problems in an app project's `locators/` **before**
 * a test run (e.g. in CI or in a pre-commit hook).
 *
 * Problems reported:
 *  - duplicate logical names across files (the registry is a global map)
 *  - duplicate logical names inside one file
 *  - a locator without strategies
 *  - a strategy with an unknown kind or an empty value
 *  - an empty / malformed strategy list
 *  - a file with no default export (would silently contribute nothing)
 *
 * The validator does not run a device and does not need Appium: it loads the
 * locator modules the same way `loadLocators()` does and then checks the merge.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { projectRoot } from './config.ts';
import type { Locator, Strategy } from './locators.ts';

const VALID_KINDS = new Set([
  'testId',
  'resourceId',
  'iosPredicate',
  'iosClassChain',
  'text',
  'accessibilityLabel',
]);

export interface LocatorProblem {
  /** 'error' fails validation; 'warning' is advisory */
  severity: 'error' | 'warning';
  /** Machine-friendly code: duplicate | empty-strategies | invalid-strategy | invalid-name | no-export | file-error */
  code: string;
  /** Logical name involved, when relevant */
  name?: string;
  /** The file (relative to the project root) */
  file?: string;
  message: string;
}

export interface LocatorValidationResult {
  /** Total logical names found (before duplicate rejection) */
  total: number;
  /** Number of files scanned */
  files: number;
  problems: LocatorProblem[];
  /** Duplicate names: name → files that define it */
  duplicates: Record<string, string[]>;
}

export interface LocatorValidationOptions {
  /** Directory to scan; default `<projectRoot>/locators` */
  dir?: string;
  /** Also report malformed strategy values as errors (default true) */
  strict?: boolean;
}

/** TypeScript-ish extraction of the top-level keys of a `defineLocators({...})` literal. */
function namesFromSource(source: string): string[] {
  // Match top-level object keys inside the defineLocators({ ... }) call.
  const start = source.indexOf('defineLocators(');
  const names: string[] = [];
  if (start >= 0) {
    // find the opening brace after defineLocators(
    const brace = source.indexOf('{', start);
    if (brace >= 0) {
      let depth = 0;
      let i = brace;
      let inStr: string | null = null;
      let lineStart = true;
      for (; i < source.length; i++) {
        const c = source[i];
        if (inStr) {
          if (c === '\\') { i++; continue; }
          if (c === inStr) inStr = null;
          continue;
        }
        if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) break; }
        // at depth 1, a quoted key followed by ':'
        if (depth === 1 && lineStart) {
          const rest = source.slice(i);
          const m = rest.match(/^[ \t]*["']?([A-Za-z_][A-Za-z0-9_]*)["']?[ \t]*:/);
          if (m) {
            names.push(m[1]);
            i += m[0].length - 1;
            lineStart = false;
            continue;
          }
        }
        lineStart = c === '\n' || c === '\r' || c === ' ' || c === '\t' || c === ',';
      }
    }
  }
  return names;
}

/** Validate the strategies of one locator. */
function validateStrategies(name: string, loc: Locator, file: string, strict: boolean): LocatorProblem[] {
  const out: LocatorProblem[] = [];
  if (!loc || typeof loc !== 'object') {
    return [{ severity: 'error', code: 'invalid-name', name, file, message: `Locator "${name}" is not an object.` }];
  }
  if (!Array.isArray(loc.strategies) || loc.strategies.length === 0) {
    out.push({
      severity: 'error', code: 'empty-strategies', name, file,
      message: `Locator "${name}" has no strategies — it can never be found.`,
    });
    return out;
  }
  for (const s of loc.strategies as Strategy[]) {
    if (!s || typeof s !== 'object' || !VALID_KINDS.has((s as Strategy).kind)) {
      out.push({
        severity: 'error', code: 'invalid-strategy', name, file,
        message: `Locator "${name}" has an unknown strategy kind "${(s as { kind?: string })?.kind}". Valid: ${[...VALID_KINDS].join(', ')}`,
      });
      continue;
    }
    if (typeof (s as Strategy).value !== 'string' || (s as Strategy).value.trim() === '') {
      out.push({
        severity: strict ? 'error' : 'warning', code: 'invalid-strategy', name, file,
        message: `Locator "${name}" has an empty value for strategy "${(s as Strategy).kind}".`,
      });
    }
  }
  return out;
}

/**
 * Load the locator modules of the app project and validate them.
 * Never throws for locator problems — they are returned in `problems`.
 */
export async function validateLocators(options: LocatorValidationOptions = {}): Promise<LocatorValidationResult> {
  const dir = options.dir ?? resolve(projectRoot(), 'locators');
  const strict = options.strict ?? true;
  const problems: LocatorProblem[] = [];
  const names = new Map<string, string[]>();

  if (!existsSync(dir)) {
    return {
      total: 0, files: 0, duplicates: {}, problems: [{
        severity: 'error', code: 'file-error', file: dir,
        message: `locators directory not found: ${dir} (set E2E_ROOT to the app test project)`,
      }],
    };
  }

  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts')).sort();
  let okFiles = 0;

  for (const file of files) {
    const full = resolve(dir, file);
    if (!statSync(full).isFile()) continue;
    okFiles++;
    let source = '';
    try {
      const { readFileSync } = await import('node:fs');
      source = readFileSync(full, 'utf-8');
    } catch { /* metadata-only path */ }
    // Static names (works even when the module fails to import)
    const staticNames = namesFromSource(source);

    let mod: { default?: Record<string, Locator> } | undefined;
    try {
      mod = (await import(full)) as { default?: Record<string, Locator> };
    } catch (error) {
      problems.push({
        severity: 'error', code: 'file-error', file,
        message: `Could not load locator file ${file}: ${error instanceof Error ? error.message : String(error)}`,
      });
      for (const n of staticNames) {
        const arr = names.get(n) ?? [];
        arr.push(file);
        names.set(n, arr);
      }
      continue;
    }

    const exported = mod?.default;
    if (!exported || typeof exported !== 'object') {
      problems.push({
        severity: 'error', code: 'no-export', file,
        message: `Locator file ${file} has no default export — did you forget \`export default defineLocators({...})\`?`,
      });
      continue;
    }

    const entries = Object.entries(exported);
    if (entries.length === 0) {
      problems.push({
        severity: 'warning', code: 'empty-file', file,
        message: `Locator file ${file} exports no locators.`,
      });
    }
    for (const [name, loc] of entries) {
      const arr = names.get(name) ?? [];
      arr.push(file);
      names.set(name, arr);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        problems.push({
          severity: 'error', code: 'invalid-name', name, file,
          message: `Locator name "${name}" is not a valid identifier (use [A-Za-z_][A-Za-z0-9_]*).`,
        });
      }
      problems.push(...validateStrategies(name, loc, file, strict));
    }
  }

  const duplicates: Record<string, string[]> = {};
  for (const [name, where] of names) {
    if (where.length > 1) {
      duplicates[name] = where;
      problems.push({
        severity: 'error', code: 'duplicate', name, file: where.join(', '),
        message: `Duplicate locator "${name}" — defined in: ${where.join(', ')}. Logical names must be unique across all pages.`,
      });
    }
  }

  return { total: names.size, files: okFiles, problems, duplicates };
}

/** True when there are no error-level problems. */
export function isValid(result: LocatorValidationResult): boolean {
  return !result.problems.some((p) => p.severity === 'error');
}

/** Human-readable report. Returns the lines (without trailing newline). */
export function formatValidationReport(result: LocatorValidationResult): string[] {
  const lines: string[] = [];
  const errors = result.problems.filter((p) => p.severity === 'error');
  const warnings = result.problems.filter((p) => p.severity === 'warning');
  if (errors.length === 0) {
    lines.push(`✓ locators valid — ${result.total} logical name(s) across ${result.files} file(s), no duplicates.`);
  } else {
    lines.push(`✗ ${errors.length} locator problem(s) found across ${result.files} file(s):`);
    for (const p of errors) {
      const loc = p.name ? `[${p.name}] ` : '';
      lines.push(`  ✗ ${loc}${p.message}`);
    }
  }
  for (const w of warnings) lines.push(`  ⚠ ${w.name ? `[${w.name}] ` : ''}${w.message}`);
  if (Object.keys(result.duplicates).length > 0) {
    lines.push('');
    lines.push('Duplicates by file:');
    for (const [name, where] of Object.entries(result.duplicates)) {
      lines.push(`  ${name}: ${where.join(' ← ')}`);
    }
  }
  return lines;
}
