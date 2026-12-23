/**
 * Global run hooks.
 *
 * A project can create `scenarios/hooks.ts` (in the framework root or E2E_ROOT) and
 * register setup/teardown that runs once per test run:
 *
 *   import { beforeAll, afterAll } from '#framework/hooks.ts';
 *   import { ApiClient } from '#framework/api.ts';
 *
 *   beforeAll(async (ctx) => {
 *     const api = new ApiClient();
 *     await api.post('backend.seed', { body: { ... } });
 *   });
 *
 *   afterAll(async (ctx) => {
 *     // Push final results to a third-party platform
 *     const api = new ApiClient();
 *     await api.post('reporting.submitRun', { body: ctx.summary });
 *   });
 *
 * Context passed to hooks includes the app key, device(s), runId, artifactDir,
 * and the final summary (afterAll only).
 */
import type { ScenarioResult } from './types.ts';

export interface HookContext {
  appKey: string;
  runId: string;
  artifactDir: string;
  devices: string[];
  /** Populated for afterAll hooks */
  results?: ScenarioResult[];
  summary?: { total: number; passed: number; failed: number };
}

type Hook = (ctx: HookContext) => Promise<void> | void;

const beforeAllHooks: Hook[] = [];
const afterAllHooks: Hook[] = [];

export function beforeAll(fn: Hook): void {
  beforeAllHooks.push(fn);
}
export function afterAll(fn: Hook): void {
  afterAllHooks.push(fn);
}

export async function runBeforeAll(ctx: HookContext): Promise<void> {
  for (const fn of beforeAllHooks) await fn(ctx);
}
export async function runAfterAll(ctx: HookContext): Promise<void> {
  // Run teardown in reverse order; failures must not hide test results
  for (const fn of [...afterAllHooks].reverse()) {
    try {
      await fn(ctx);
    } catch (error) {
      console.error(`  ⚠️ afterAll hook failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
