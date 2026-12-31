/**
 * Live run events — emitted while scenarios execute and streamed to the console
 * (Server-Sent Events). The CLI ignores them; the console renders them.
 */
import type { ScenarioResult, StepResult } from './types.ts';

export type RunPhase = 'start' | 'pass' | 'fail';

export interface RunStartEvent {
  type: 'run-start';
  runId: string;
  app: string;
  devices: string[];
  total: number;
  scenarios: Array<{ name: string; feature?: string; steps: string[] }>;
}
export interface ScenarioStartEvent {
  type: 'scenario-start';
  runId: string;
  scenario: string;
  device: string;
  feature?: string;
  /** Step names the scenario is expected to run (from the DSL body) */
  steps: string[];
  attempt: number;
}
export interface StepStartEvent {
  type: 'step-start';
  runId: string;
  scenario: string;
  device: string;
  index: number;
  name: string;
  /** Screenshot taken just before the step ran (artifact path) */
  screenshot?: string;
  /** Alias of `screenshot` — the before-state image of this step */
  before?: string;
  /** Matching NL workflow step index (1-based), when the scenario has a *.nl.md */
  nlStep?: number;
}
export interface StepEndEvent {
  type: 'step-end';
  runId: string;
  scenario: string;
  device: string;
  index: number;
  step: StepResult;
  /** Screenshot taken after the step (artifact path) */
  screenshot?: string;
  /** Alias of `screenshot` — the after-state image of this step */
  after?: string;
  /** Matching NL workflow step index (1-based), when the scenario has a *.nl.md */
  nlStep?: number;
}
export interface ScenarioEndEvent {
  type: 'scenario-end';
  runId: string;
  scenario: string;
  device: string;
  result: ScenarioResult;
}
export interface RunEndEvent {
  type: 'run-end';
  runId: string;
  summary: { total: number; passed: number; failed: number };
  results: ScenarioResult[];
  report?: { html?: string; json?: string; junit?: string };
}
export interface RunErrorEvent {
  type: 'run-error';
  runId: string;
  message: string;
}

export type RunEvent =
  | RunStartEvent
  | ScenarioStartEvent
  | StepStartEvent
  | StepEndEvent
  | ScenarioEndEvent
  | RunEndEvent
  | RunErrorEvent;

/** Callback invoked for every live run event. */
export type OnRunEvent = (event: RunEvent) => void;
