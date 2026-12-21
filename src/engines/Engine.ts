/**
 * Engine registry.
 *
 * To integrate Maestro / Detox / agent-device:
 *   1. Create src/engines/xxx.ts implementing the Engine interface;
 *   2. Import and register it here;
 *   3. Write `engine: 'xxx'` in a scenario to switch.
 *
 * Note: scenarios and locators never change — that is the point of pluggability.
 */
import type { Engine } from '../types.ts';
import { AppiumEngine } from './AppiumEngine.ts';
import { VisionEngine } from './VisionEngine.ts';

export const engines: Record<string, () => Engine> = {
  appium: () => new AppiumEngine(),
  // Vision fallback engine for when hierarchy-based locating fails on RN iOS deep trees (see README)
  vision: () => new VisionEngine(),

  // Reserved integration points: implement the Engine interface, import and register above;
  // scenario files need no changes:
  // maestro: () => new MaestroEngine(),
  // detox: () => new DetoxEngine(),
  // agentDevice: () => new AgentDeviceEngine(),
};

export function createEngine(name: string): Engine {
  const factory = engines[name];
  if (!factory) {
    throw new Error(
      `Unknown engine "${name}". Available engines: ${Object.keys(engines).join(', ')}.\n` +
        `To add an engine: register a class implementing Engine in src/engines/Engine.ts.`,
    );
  }
  return factory();
}
