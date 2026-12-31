/**
 * Convert recorded Appium actions into framework artifacts:
 *   - locator registry entries (`locators/<page>.ts`)
 *   - a natural-language spec (`*.nl.md`) with confirmed `{{logicalName}}` references
 *   - DSL calls (`t.tap('x')`) for the generated test script
 *
 * The recording already carries the locator that was actually used, so the
 * element association is explicit by construction — never guessed.
 */
import type { Locator, Strategy } from './locators.ts';
import type { RecordedStep } from './recorder.ts';

/**
 * Placeholder the recorder plugin uses for password values.
 * It is intentionally NOT in `{{…}}` form so it cannot collide with the inline
 * logical-name reference syntax used by the NL spec.
 */
export const PASSWORD_PLACEHOLDER = '__PASSWORD__';

/** A recorded element with the logical name assigned to it. */
export interface NamedElement {
  /** Element id as reported by Appium */
  elementId: string;
  /** The logical name used in scenarios (globally unique) */
  name: string;
  /** The strategies to find it on a device */
  strategies: Strategy[];
  /** Human-readable label (text / content-desc) */
  label?: string;
}

/** A recorded action bound to a logical element. */
export interface BoundStep {
  step: RecordedStep;
  /** Logical element name (undefined for actions without an element) */
  name?: string;
  /** The DSL call to emit */
  call?: string;
  /** The prose for the NL spec */
  prose: string;
}

/** Result of converting a recording. */
export interface RecordingConversion {
  elements: NamedElement[];
  steps: BoundStep[];
  /** locator registry entries, keyed by logical name */
  locators: Record<string, Locator>;
  /** unresolved actions (no usable element locator) */
  unresolved: string[];
}

/** Map an Appium locator strategy to our Strategy kind. */
function strategyFrom(step: RecordedStep): Strategy | undefined {
  const strategy = (step.element?.strategy ?? '').toLowerCase();
  const selector = step.element?.selector ?? '';
  if (!selector) return undefined;
  switch (strategy) {
    case 'accessibility id':
    case 'accessibilityid':
    case 'name':
      return { kind: 'accessibilityLabel', value: selector };
    case 'id':
      return { kind: 'resourceId', value: selector };
    case 'class name':
    case 'classname':
      return undefined; // not a usable, stable locator
    case 'xpath':
      return strategyFromXpath(selector);
    default:
      return undefined;
  }
}

/**
 * Best-effort extraction of a stable strategy from an XPath.
 * e.g. `//android.widget.TextView[@text="Login"]` → text "Login"
 */
function strategyFromXpath(xpath: string): Strategy | undefined {
  const text = xpath.match(/@text\s*=\s*["']([^"']+)["']/)?.[1];
  if (text) return { kind: 'text', value: text };
  const desc = xpath.match(/@content-desc\s*=\s*["']([^"']+)["']/)?.[1];
  if (desc) return { kind: 'accessibilityLabel', value: desc };
  const rid = xpath.match(/@resource-id\s*=\s*["']([^"']+)["']/)?.[1];
  if (rid) return { kind: 'resourceId', value: rid };
  return undefined;
}

/**
 * Turn a locator value into a camelCase logical name.
 * Non-ASCII values (e.g. Chinese UI text) carry no usable slug — the caller
 * falls back to the element label or a positional name.
 */
export function slugToLogicalName(value: string): string | undefined {
  const cleaned = value
    .replace(/^.*[/:]/, '') // strip package/class prefixes
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return undefined;
  const camel = words
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
  if (!/^[a-z]/.test(camel)) return `el${camel}`;
  return camel.length >= 2 ? camel : undefined;
}

/**
 * Well-known UI labels → readable English logical names.
 * Lets a recorded CJK element still get a meaningful name (e.g. 学生 → studentRole).
 */
const KNOWN_LABELS: Array<[RegExp, string]> = [
  [/^登录$/, 'loginButton'],
  [/^注册$/, 'registerButton'],
  [/^退出(登录)?$/, 'logoutButton'],
  [/^学生$/, 'studentRole'],
  [/^教师$/, 'teacherRole'],
  [/^管理员$/, 'adminRole'],
  [/^家长$/, 'parentRole'],
  [/^账号(输入框)?$/, 'usernameField'],
  [/^用户名(输入框)?$/, 'usernameField'],
  [/^密码(输入框)?$/, 'passwordField'],
  [/^搜索(框)?$/, 'searchField'],
  [/^首页$/, 'homeTab'],
  [/^我的$/, 'profileTab'],
  [/^课程$/, 'courseTab'],
  [/^任务$/, 'taskTab'],
  [/^语文$/, 'chineseSubject'],
  [/^英语$/, 'englishSubject'],
  [/^数学$/, 'mathSubject'],
  [/^排位赛$/, 'arenaTab'],
  [/^确定$|^确认$/, 'confirmButton'],
  [/^取消$/, 'cancelButton'],
  [/^提交$/, 'submitButton'],
  [/^保存$/, 'saveButton'],
  [/^删除$/, 'deleteButton'],
  [/^返回$/, 'backButton'],
  [/^欢迎/, 'welcomeText'],
];

/**
 * Build a logical name for an element.
 * Priority: a technical id (resource-id / testID) → a known UI label → the element
 * label → a positional name.
 */
export function logicalNameFor(
  strategy: Strategy | undefined,
  label: string | undefined,
  fallbackIndex: number,
): string {
  if (strategy) {
    const fromId = slugToLogicalName(strategy.value);
    // Only trust a technical id when it looks like an identifier, not UI text
    if (fromId && /^[a-z][A-Za-z0-9]*$/.test(fromId) && /[A-Za-z]/.test(strategy.value)) {
      return fromId;
    }
  }
  if (label) {
    const known = KNOWN_LABELS.find(([re]) => re.test(label.trim()));
    if (known) return known[1];
    const fromLabel = slugToLogicalName(label);
    if (fromLabel && /[A-Za-z]/.test(fromLabel)) return fromLabel;
  }
  return `element${fallbackIndex}`;
}

/** Extract a readable label from a recorded element. */
function labelOf(step: RecordedStep): string | undefined {
  const sel = step.element?.selector ?? '';
  // The selector usually IS the visible label (accessibility id / text)
  const quoted = sel.match(/["']([^"']+)["']/)?.[1];
  if (quoted && /[A-Za-z一-鿿]/.test(quoted)) return quoted;
  const desc = step.element?.description;
  if (desc) {
    const inner = desc.match(/["']([^"']+)["']/)?.[1];
    if (inner) return inner;
    return desc;
  }
  if (sel && /[A-Za-z一-鿿]/.test(sel)) return sel;
  return undefined;
}

/** Infer swipe direction from a recorded W3C `performActions` payload. */
export function gestureDirection(actions: unknown): 'up' | 'down' | 'left' | 'right' {
  try {
    const list = Array.isArray(actions) ? actions : [];
    for (const src of list) {
      const a = src as { actions?: Array<{ type: string; x?: number; y?: number }> };
      const moves = (a.actions ?? []).filter((m) => m.type === 'pointerMove' && typeof m.x === 'number' && typeof m.y === 'number');
      if (moves.length >= 2) {
        const dy = (moves.at(-1)?.y ?? 0) - (moves[0].y ?? 0);
        const dx = (moves.at(-1)?.x ?? 0) - (moves[0].x ?? 0);
        if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? 'up' : 'down';
        return dx < 0 ? 'left' : 'right';
      }
    }
  } catch { /* fall back */ }
  return 'down';
}

/**
 * Convert recorded steps into named elements, locator entries, DSL calls and prose.
 */
export function convertRecording(steps: RecordedStep[]): RecordingConversion {
  const elements: NamedElement[] = [];
  const byElementId = new Map<string, NamedElement>();
  const usedNames = new Set<string>();
  const unresolved: string[] = [];

  for (const step of steps) {
    const elementId = step.element?.elementId;
    if (!elementId || byElementId.has(elementId)) continue;

    const strategy = strategyFrom(step);
    if (!strategy) {
      if (step.action === 'click' || step.action === 'type' || step.action === 'clear') {
        unresolved.push(`step ${step.n} (${step.action}) has no stable locator`);
      }
      continue;
    }

    const base = logicalNameFor(strategy, labelOf(step), step.n);
    let name = base;
    let i = 2;
    while (usedNames.has(name)) name = `${base}${i++}`;
    usedNames.add(name);

    const named: NamedElement = {
      elementId,
      name,
      strategies: [strategy],
      label: labelOf(step),
    };
    byElementId.set(elementId, named);
    elements.push(named);
  }

  // Build the locator registry entries
  const locators: Record<string, Locator> = {};
  for (const el of elements) {
    const aliases = el.label ? [el.label] : undefined;
    locators[el.name] = {
      description: el.label ? `Element "${el.label}"` : `Element recorded as ${el.name}`,
      aliases,
      strategies: el.strategies,
    };
  }

  // Bind the actions
  const bound: BoundStep[] = [];
  for (const step of steps) {
    const elementId = step.element?.elementId;
    const named = elementId ? byElementId.get(elementId) : undefined;
    const label = named?.label ?? named?.name ?? 'the element';

    switch (step.action) {
      case 'click':
        bound.push({
          step,
          name: named?.name,
          call: named ? `await t.tap('${named.name}');` : undefined,
          prose: `Tap the {{${named?.name ?? 'unknownElement'}}}.`,
        });
        break;
      case 'type': {
        const value = step.value ?? '';
        const secret = step.secret || value === PASSWORD_PLACEHOLDER;
        bound.push({
          step,
          name: named?.name,
          call: named ? `await t.type('${named.name}', ${JSON.stringify(secret ? 'the secret' : value)});` : undefined,
          prose: secret
            ? `Type the secret into {{${named?.name ?? 'unknownElement'}}}.`
            : `Type ${value} into {{${named?.name ?? 'unknownElement'}}}.`,
        });
        break;
      }
      case 'clear':
        bound.push({
          step,
          name: named?.name,
          call: named ? `await t.clear('${named.name}');` : undefined,
          prose: `Clear {{${named?.name ?? 'unknownElement'}}}.`,
        });
        break;
      case 'read':
        bound.push({
          step,
          name: named?.name,
          call: named ? `await t.see('${named.name}');` : undefined,
          prose: `Verify {{${named?.name ?? 'unknownElement'}}} is visible.`,
        });
        break;
      case 'gesture': {
        const dir = gestureDirection(step.actions);
        bound.push({
          step,
          call: `await t.swipe('${dir}');`,
          prose: `Swipe ${dir}.`,
        });
        break;
      }
      case 'back':
        bound.push({
          step,
          call: `await t.back();`,
          prose: 'Go back.',
        });
        break;
      case 'keys':
        bound.push({
          step,
          call: `await t.type('${named?.name ?? 'focusedField'}', ${JSON.stringify(step.value ?? '')});`,
          prose: `Type ${JSON.stringify(step.value ?? '')}.`,
        });
        break;
      default:
        // read/execute/other exploratory commands are not part of a test script
        break;
    }
  }

  return { elements, steps: bound, locators, unresolved };
}

/** Render the recorded flow as a natural-language spec (`*.nl.md`). */
export function renderNlMarkdown(
  title: string,
  app: string | undefined,
  tags: string[],
  conversion: RecordingConversion,
): string {
  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push('> Recorded on a real device with `npm run record`. Review the wording,');
  lines.push('> then regenerate the script with `npm run gen:scenarios`.');
  lines.push('> Element bindings are already confirmed ({{logicalName}} references).');
  lines.push('');
  if (app) lines.push(`App: ${app}`);
  lines.push(`Tags: ${tags.length > 0 ? tags.join(', ') : 'recorded'}`);
  lines.push('');
  lines.push('## Elements');
  lines.push('');
  for (const el of conversion.elements) {
    const label = el.label ? ` (${el.label})` : '';
    lines.push(`${el.name}${label}: ${el.name}`);
  }
  lines.push('');
  lines.push('## Steps');
  lines.push('');
  for (const s of conversion.steps) lines.push(`${conversion.steps.indexOf(s) + 1}. ${s.prose}`);
  lines.push('');
  return lines.join('\n');
}

/** Render the recorded flow as DSL calls (used when writing the spec directly). */
export function renderDslBody(conversion: RecordingConversion): string {
  return conversion.steps
    .map((s) => (s.call ? `  ${s.call} // ${s.prose.replace(/\{\{|\}\}/g, '')}` : `  // skipped: ${s.prose}`))
    .join('\n');
}
