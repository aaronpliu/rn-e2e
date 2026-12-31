/**
 * Local recorder UI: a tiny web page that shows the device screen and lets a QA
 * tap elements. Every action is forwarded to the device **through Appium**, which
 * is what makes the recording a structured action trace (the Appium recorder
 * plugin records the commands) instead of raw, unobservable touches.
 *
 * The server binds to 127.0.0.1 only and is meant as an authoring convenience.
 */
import { createServer, type Server } from 'node:http';
import type { Socket } from 'node:net';
import type { Browser } from 'webdriverio';

export interface RecordElement {
  /** Stable id used by the UI to reference the element */
  id: string;
  /** Label shown in the UI */
  label: string;
  /** The locator strategy + selector used to find it again */
  strategy: string;
  selector: string;
  /** Bounds in screenshot pixels (x, y, w, h) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Whether the element accepts text */
  editable: boolean;
}

export interface RecordServerOptions {
  client: Browser;
  /** Called when the user presses "Stop & generate" */
  onStop: () => void;
  /** Called when the user closes the page */
  onClose?: () => void;
}

/** Read PNG width/height from the IHDR chunk (no image library needed). */
function pngDimensions(base64: string): { width: number; height: number } {
  try {
    const buf = Buffer.from(base64, 'base64');
    if (buf.toString('ascii', 1, 4) === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } catch { /* ignore */ }
  return { width: 1080, height: 2400 };
}

/** Read an XML attribute (single or double quoted). */
function attrOf(tag: string, name: string): string {
  const v =
    tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ??
    tag.match(new RegExp(`${name}='([^']*)'`))?.[1] ??
    '';
  return v
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Parse the Android/iOS page source into tappable elements with bounds. */
export function parseTappableElements(xml: string, platform: 'android' | 'ios'): RecordElement[] {
  const out: RecordElement[] = [];
  // Resource-ids used by more than one widget cannot identify a single element
  const idCounts = new Map<string, number>();
  for (const tag of xml.match(/<(?:node|[A-Za-z][\w.]*)\b[^>]*\/?\s*>/g) ?? []) {
    const rid = attrOf(tag, 'resource-id');
    if (rid) idCounts.set(rid, (idCounts.get(rid) ?? 0) + 1);
  }
  const ambiguousIds = new Set([...idCounts.entries()].filter(([, n]) => n > 1).map(([id]) => id));
  // Appium's UiAutomator2 page source uses the widget class as the tag
  // (<android.widget.Button …>); other sources use <node …>.
  const nodeRe = /<(?:node|[A-Za-z][\w.]*)\b[^>]*\/?\s*>/g;
  let m: RegExpExecArray | null;
  let index = 0;

  // Attributes may be quoted with ' or " (Appium's page source uses single quotes)
  const attr = (tag: string, name: string): string => attrOf(tag, name);

  while ((m = nodeRe.exec(xml)) !== null) {
    const tag = m[0];
    const text = attr(tag, 'text');
    const contentDesc = attr(tag, 'content-desc');
    const resourceId = attr(tag, 'resource-id');
    const name = attr(tag, 'name');
    const className = attr(tag, 'class');
    const clickable = attr(tag, 'clickable') === 'true';
    const editable = attr(tag, 'class').includes('EditText') || attr(tag, 'editable') === 'true';
    const bounds = attr(tag, 'bounds');

    const label = contentDesc || text || name;
    if (!label && !clickable && !editable) continue;
    // skip the root containers (they cover the whole screen)
    if (!contentDesc && !text && !name && !clickable && !editable) continue;

    const b = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    let x = 0, y = 0, w = 0, h = 0;
    if (b) {
      x = Number(b[1]); y = Number(b[2]); w = Number(b[3]) - Number(b[1]); h = Number(b[4]) - Number(b[2]);
    } else if (platform === 'ios') {
      // iOS uses x/y/width/height attributes
      x = Number(attr(tag, 'x')); y = Number(attr(tag, 'y'));
      w = Number(attr(tag, 'width')); h = Number(attr(tag, 'height'));
    }
    if (w <= 0 || h <= 0) continue;

    let strategy = '';
    let selector = '';
    if (platform === 'android') {
      // A resource-id shared by several widgets is ambiguous for `id=` lookups:
      // prefer the content-desc (accessibility id) in that case.
      if (resourceId && !ambiguousIds.has(resourceId)) { strategy = 'id'; selector = resourceId; }
      else if (contentDesc) { strategy = 'accessibility id'; selector = contentDesc; }
      else if (name) { strategy = 'accessibility id'; selector = name; }
      else if (resourceId) { strategy = 'id'; selector = resourceId; }
      else if (text) { strategy = 'xpath'; selector = `//*[@text="${text}"]`; }
    } else {
      if (name) { strategy = 'accessibility id'; selector = name; }
      else if (label) { strategy = 'accessibility id'; selector = label; }
      else if (text) { strategy = 'xpath'; selector = `//*[@name="${text}"]`; }
    }
    if (!strategy) continue;

    out.push({
      id: `el${++index}`,
      label: label || selector,
      strategy,
      selector,
      x, y, w, h,
      editable,
    });
  }
  return out;
}

/** HTML page: the screenshot plus tappable overlays. */
function renderPage(
  elements: RecordElement[],
  status: string,
  naturalWidth: number,
  naturalHeight: number,
  recordedCount: number,
): string {
  const px = (v: number, total: number) => ((v / (total || 1)) * 100).toFixed(3) + '%';
  // Visible, numbered green buttons on the screenshot
  const overlays = elements
    .map((e, i) => {
      const style =
        `left:${px(e.x, naturalWidth)};top:${px(e.y, naturalHeight)};` +
        `width:${px(e.w, naturalWidth)};height:${px(e.h, naturalHeight)};`;
      const cls = e.editable ? 'el editable' : 'el';
      return `<button type="button" class="${cls}" style="${style}" data-id="${e.id}" ` +
        `data-selector="${escapeAttr(e.selector)}" data-strategy="${e.strategy}" ` +
        `data-editable="${e.editable}" title="${escapeAttr(e.label)}">${i + 1}</button>`;
    })
    .join('\n');
  // The same actions as explicit clickable buttons in the right-hand panel
  const listButtons = elements
    .map((e, i) => {
      const verb = e.editable ? 'Type into' : 'Tap';
      return `<div class="row"><button type="button" class="act${e.editable ? ' input' : ''}" ` +
        `data-id="${e.id}" data-selector="${escapeAttr(e.selector)}" ` +
        `data-strategy="${e.strategy}" data-editable="${e.editable}">` +
        `${i + 1}. ${verb} ${escapeHtml(e.label || e.selector)}</button></div>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>rn-e2e Recorder</title>
<style>
  html, body { height: 100%; }
  body { font-family: system-ui, sans-serif; margin: 0; background: #111; color: #eee;
         display: flex; flex-direction: column; overflow: hidden; }
  header { flex: 0 0 auto; padding: .5rem .9rem; background: #1d1d1f; display: flex;
           gap: .6rem; align-items: center; flex-wrap: wrap; border-bottom: 1px solid #333; }
  button { font-family: inherit; }
  .ctrl { padding: .4rem .8rem; border-radius: 6px; border: 0; cursor: pointer; font-weight: 600; }
  #stop { background: #d33; color: #fff; }
  #refresh { background: #3a3a3c; color: #eee; }
  #status { font-size: .85rem; opacity: .85; }
  #hint { font-size: .85rem; color: #7fe0a0; margin-left: auto; }
  #steps { font-size: .9rem; font-weight: 700; color: #ffd166; }
  #main { flex: 1 1 auto; display: flex; min-height: 0; }
  #canvas { flex: 1 1 auto; overflow: auto; padding: .8rem; }
  #stage { position: relative; display: inline-block; }
  #shot { display: block; width: 360px; height: auto; }
  .el { position: absolute; margin: 0; padding: 0; border: 2px solid #32cd7a;
        background: rgba(50,205,122,.35); border-radius: 4px; cursor: pointer;
        color: #fff; font-weight: 800; font-size: 13px; text-shadow: 0 1px 2px #000;
        box-sizing: border-box; overflow: hidden; }
  .el:hover { background: rgba(50,205,122,.75); }
  .el.editable { border-color: #5a96f0; background: rgba(90,150,240,.4); }
  #side { flex: 0 0 320px; overflow-y: auto; background: #1d1d1f; padding: .8rem;
          font-size: .82rem; box-sizing: border-box; border-left: 1px solid #333; }
  #side h3 { margin: .3rem 0 .6rem; font-size: .95rem; }
  .gestures { display: flex; gap: .4rem; flex-wrap: wrap; margin-bottom: .7rem; }
  .gesture { padding: .35rem .6rem; border-radius: 5px; border: 1px solid #c98a2e;
             background: #3a2b12; color: #ffe4b5; cursor: pointer; font-weight: 600; }
  .gesture:hover { background: #5a421c; }
  .section { font-size: .78rem; color: #999; margin: .6rem 0 .3rem; text-transform: uppercase; letter-spacing: .04em; }
  .row { margin-bottom: .35rem; }
  .act { display: block; width: 100%; text-align: left; padding: .4rem .5rem; border-radius: 5px;
         border: 1px solid #32cd7a; background: #183a2a; color: #dfffe9; cursor: pointer; }
  .act:hover { background: #245a40; }
  .act.input { border-color: #5a96f0; background: #1b2c48; color: #dceaff; }
  .act.input:hover { background: #27436f; }
  #none { color: #999; font-size: .85rem; }
</style></head>
<body>
<header>
  <button type="button" id="refresh" class="ctrl">Refresh screen</button>
  <button type="button" id="stop" class="ctrl">Stop &amp; generate</button>
  <span id="status">${escapeHtml(status)}</span>
  <span id="hint">Click a green number / button to record an action →</span>
  <span id="steps">Actions recorded: ${recordedCount}</span>
</header>
<div id="main">
  <div id="canvas">
    <div id="stage">
      <img id="shot" alt="device screen">
      ${overlays}
    </div>
  </div>
  <div id="side">
    <h3>Actions (click to record)</h3>
    <div class="section">Gestures</div>
    <div class="gestures">
      <button type="button" class="gesture" data-dir="up">Swipe up ↓</button>
      <button type="button" class="gesture" data-dir="down">Swipe down ↑</button>
      <button type="button" class="gesture" data-dir="left">Swipe left ←</button>
      <button type="button" class="gesture" data-dir="right">Swipe right →</button>
      <button type="button" class="gesture" data-dir="back">Back</button>
    </div>
    <div class="section">Elements on screen</div>
    <div id="list">${listButtons}</div>
    <div id="none" style="display:${listButtons ? 'none' : 'block'}">No tappable elements found. Press Refresh screen.</div>
  </div>
</div>
<script>
let busy = false;
function runAction(el) {
  const id = el.dataset.id;
  const sel = el.dataset.selector;
  const strategy = el.dataset.strategy;
  const editable = el.dataset.editable === 'true';
  const status = document.getElementById('status');
  busy = true;
  const body = { strategy, selector: sel };
  const perform = () => {
    const action = editable ? '/type' : '/tap';
    fetch(action, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify(body)
    }).then(r => r.json()).then(res => {
      if (!res || !res.ok) throw new Error((res && res.error) || 'action failed');
      status.textContent = (editable ? 'Typed into ' : 'Tapped ') + id;
      busy = false;
      syncNow(); // refresh the screen right away (no wait for the next poll)
    }).catch(e => { busy = false; status.textContent = 'Error: ' + e.message; });
  };
  if (editable) {
    const text = prompt('Text for ' + id + ' (' + sel + '):');
    if (text === null) { busy = false; return; }
    body.text = text;
  }
  perform();
}
document.querySelectorAll('.el, .act').forEach(el => { el.onclick = () => runAction(el); });
document.querySelectorAll('.gesture').forEach(el => {
  el.onclick = () => {
    busy = true;
    const dir = el.dataset.dir;
    fetch(dir === 'back' ? '/back' : '/swipe', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ direction: dir })
    }).then(r => r.json()).then(res => {
      if (!res || !res.ok) throw new Error((res && res.error) || 'gesture failed');
      document.getElementById('status').textContent = dir === 'back' ? 'Back' : 'Swiped ' + dir;
      busy = false;
      syncNow();
    }).catch(e => { busy = false; document.getElementById('status').textContent = 'Error: ' + e.message; });
  };
});
document.getElementById('refresh').onclick = () => location.reload();
document.getElementById('stop').onclick = async () => {
  const status = document.getElementById('status');
  status.textContent = 'Recording stopped — generating files…';
  busy = true;
  const res = await fetch('/stop', { method: 'POST' });
  const body = await res.json();
  if (!res.ok || !body.ok) { busy = false; throw new Error((body && body.error) || 'stop failed'); }
  status.textContent = 'Done — check the terminal for generated files.';
  // Close the auto-opened recorder window/tab
  setTimeout(() => window.close(), 300);
};
// In-place sync: update the screenshot and element list WITHOUT reloading the
// page, so scroll position in both panels is preserved. Only poll when idle.
let syncing = false;
function renderItems(items, naturalWidth, naturalHeight) {
  const stage = document.getElementById('stage');
  const list = document.getElementById('list');
  if (!stage || !list) return;
  stage.querySelectorAll('.el').forEach(e => e.remove());
  list.innerHTML = '';
  const px = (v, total) => ((v / (total || 1)) * 100).toFixed(3) + '%';
  items.forEach((e, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'el' + (e.editable ? ' editable' : '');
    b.style.left = px(e.x, naturalWidth);
    b.style.top = px(e.y, naturalHeight);
    b.style.width = px(e.w, naturalWidth);
    b.style.height = px(e.h, naturalHeight);
    b.dataset.id = e.id;
    b.dataset.selector = e.selector;
    b.dataset.strategy = e.strategy;
    b.dataset.editable = String(e.editable);
    b.title = e.label;
    b.textContent = String(i + 1);
    b.onclick = () => runAction(b);
    stage.appendChild(b);
    const row = document.createElement('div');
    row.className = 'row';
    const act = document.createElement('button');
    act.type = 'button';
    act.className = 'act' + (e.editable ? ' input' : '');
    act.dataset.id = e.id;
    act.dataset.selector = e.selector;
    act.dataset.strategy = e.strategy;
    act.dataset.editable = String(e.editable);
    act.textContent = (i + 1) + '. ' + (e.editable ? 'Type into ' : 'Tap ') + (e.label || e.selector);
    act.onclick = () => runAction(act);
    row.appendChild(act);
    list.appendChild(row);
  });
}
async function syncNow() {
  if (syncing || document.visibilityState !== 'visible') return;
  syncing = true;
  try {
    const r = await fetch('/state');
    if (!r.ok) return;
    const d = await r.json();
    const img = document.getElementById('shot');
    const w = d.width || img.naturalWidth || 1080;
    const h = d.height || img.naturalHeight || 2400;
    // Rebuild overlays using authoritative dimensions first, then update the image
    renderItems(d.elements || [], w, h);
    const src = 'data:image/png;base64,' + d.shot;
    if (img.src !== src) img.src = src;
    document.getElementById('status').textContent = d.status;
    document.getElementById('steps').textContent = 'Actions recorded: ' + d.recordedCount;
  } catch { /* ignore transient polling errors */ }
  finally { syncing = false; }
}
setInterval(() => { if (!busy) syncNow(); }, 2000);
</script>
</body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}
function escapeAttr(s: string): string {
  return escapeHtml(s);
}

/** A running recorder UI. */
export class RecordServer {
  private server: Server;
  private sockets = new Set<Socket>();
  private client: Browser;
  private options: RecordServerOptions;
  private elements: RecordElement[] = [];
  private status = 'Recording…';
  private busy = 0;
  private stopping = false;
  private recordedCount = 0;
  /** Port the server listens on (0 = random). */
  port = 0;

  constructor(options: RecordServerOptions) {
    this.client = options.client;
    this.options = options;
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
  }

  /** Start listening; returns the URL to open. */
  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    this.port = typeof address === 'object' && address ? address.port : 0;
    return `http://127.0.0.1:${this.port}/`;
  }

  /** Stop the server immediately (close keep-alive sockets so close() cannot hang). */
  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Perform a directional swipe through Appium's W3C actions. */
  private async performSwipe(direction: 'up' | 'down' | 'left' | 'right'): Promise<void> {
    const { width, height } = pngDimensions(await this.screenshotBase64());
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    const dx = direction === 'left' ? -width * 0.35 : direction === 'right' ? width * 0.35 : 0;
    const dy = direction === 'up' ? -height * 0.35 : direction === 'down' ? height * 0.35 : 0;
    await this.client.performActions([{
      type: 'pointer',
      id: 'finger1',
      parameters: { pointerType: 'touch' },
      actions: [
        { type: 'pointerMove', duration: 0, x: cx, y: cy },
        { type: 'pointerDown', button: 0 },
        { type: 'pointerMove', duration: 400, x: Math.round(cx + dx), y: Math.round(cy + dy) },
        { type: 'pointerUp', button: 0 },
      ],
    }]);
    await this.client.releaseActions();
  }

  /** Refresh the element list from the live screen. */
  async refresh(): Promise<RecordElement[]> {
    const xml = await this.client.getPageSource();
    const platform = String(this.client.capabilities?.platformName ?? 'android').toLowerCase() === 'ios' ? 'ios' : 'android';
    this.elements = parseTappableElements(xml, platform);
    return this.elements;
  }

  /** Last captured state + when it was captured (short cache to coalesce polls). */
  private stateCache?: {
    at: number; shot: string; width: number; height: number;
    elements: RecordElement[]; status: string; recordedCount: number;
  };

  /**
   * Capture the current screen (screenshot + page source) in parallel and cache it
   * briefly so a poll does not redo the work. Element overlays come from the page
   * source; the two Appium round-trips run concurrently to keep the UI responsive.
   */
  private async getState(force = false): Promise<{
    shot: string; width: number; height: number;
    elements: RecordElement[]; status: string; recordedCount: number;
  }> {
    const now = Date.now();
    if (!force && this.stateCache && now - this.stateCache.at < 500) {
      return this.stateCache;
    }
    const platform = String(this.client.capabilities?.platformName ?? 'android').toLowerCase() === 'ios' ? 'ios' : 'android';
    const [xml, shot] = await Promise.all([
      this.client.getPageSource(),
      this.screenshotBase64(),
    ]);
    this.elements = parseTappableElements(xml, platform);
    const { width, height } = pngDimensions(shot);
    this.stateCache = {
      at: now, shot, width, height,
      elements: this.elements, status: this.status, recordedCount: this.recordedCount,
    };
    return this.stateCache;
  }

  /** Invalidate the cached state (after an action changes the screen). */
  private invalidateState(): void {
    this.stateCache = undefined;
  }

  private async screenshotBase64(): Promise<string> {
    return this.client.takeScreenshot();
  }

  private async handle(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
    const url = req.url ?? '/';
    try {
      if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
        const state = await this.getState(true);
        const html = renderPage(state.elements, state.status, state.width, state.height, state.recordedCount).replace(
          '<img id="shot" alt="device screen">',
          `<img id="shot" alt="device screen" src="data:image/png;base64,${state.shot}">`,
        );
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && url === '/state') {
        const state = await this.getState();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(state));
        return;
      }
      if (req.method === 'GET' && url === '/screenshot') {
        const shot = await this.screenshotBase64();
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(Buffer.from(shot, 'base64'));
        return;
      }
      if (req.method === 'POST' && url === '/stop') {
        this.stopping = true;
        this.status = 'Stopping…';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        // Signal the CLI only after any in-flight action has completed (so its
        // Appium command is in the recording). Keep the server alive briefly so
        // the browser receives the response before the CLI closes it.
        const signal = () => {
          if (this.busy > 0) setTimeout(signal, 50);
          else setTimeout(() => this.options.onStop(), 400);
        };
        signal();
        return;
      }
      if (req.method === 'POST' && (url === '/swipe' || url === '/back')) {
        const body = await readBody(req);
        const payload = body ? (JSON.parse(body) as { direction?: string }) : {};
        this.busy++;
        try {
          if (url === '/back') {
            await this.client.back();
            this.status = 'Back';
          } else {
            const dir = (payload.direction ?? 'down') as 'up' | 'down' | 'left' | 'right';
            await this.performSwipe(dir);
            this.status = `Swiped ${dir}`;
          }
          this.recordedCount++;
          this.invalidateState();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } finally {
          this.busy--;
        }
        return;
      }
      if (req.method === 'POST' && (url === '/tap' || url === '/type')) {
        const body = await readBody(req);
        const payload = body
          ? (JSON.parse(body) as { strategy: string; selector: string; text?: string })
          : undefined;
        if (!payload) {
          res.writeHead(400).end('bad request');
          return;
        }
        // Wait for any in-flight action to finish before shutting down
        this.busy++;
        try {
          const selector = buildSelector(payload.strategy, payload.selector);
          const el = await this.client.$(selector);
          if (url === '/tap') {
            await el.click();
            this.status = `Tapped ${payload.selector}`;
          } else {
            await el.setValue(payload.text ?? '');
            this.status = `Typed into ${payload.selector}`;
          }
          this.recordedCount++;
          this.invalidateState();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } finally {
          this.busy--;
        }
        return;
      }
      res.writeHead(404).end('not found');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.status = `Error: ${message}`;
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: message }));
    }
  }
}

/** Build a WebdriverIO selector from a strategy + selector pair. */
export function buildSelector(strategy: string, selector: string): string {
  switch (strategy) {
    case 'accessibility id':
      return `~${selector}`;
    case 'id':
      return `id=${selector}`;
    case 'xpath':
      // WebdriverIO's `$` expects a raw XPath expression (starting with // or .//),
      // NOT `xpath=...` (that becomes a CSS tag named `xpath`).
      return selector;
    case 'class name':
      return `.${selector}`;
    default:
      return selector;
  }
}

/** Read a request body as a string. */
async function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf-8');
}
