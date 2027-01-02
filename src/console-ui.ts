/**
 * QA Console single-page UI — rendered as a plain HTML string (no build step).
 * Talks to console-server.ts: /api/state, /api/scenario/:i, /api/run, SSE events,
 * /api/artifact/* for screenshots and /api/report/* for the report links.
 */
export function RENDER_CONSOLE_HTML(): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>QA Console · rn-e2e</title>
<style>
  :root { --bg:#111; --panel:#1b1b1e; --panel2:#232327; --line:#333; --fg:#e8e8ea; --muted:#9a9aa2;
          --green:#32cd7a; --red:#e05a5a; --yellow:#ffd166; --blue:#5a96f0; }
  * { box-sizing: border-box; }
  html, body { height:100%; margin:0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--fg);
         display:flex; flex-direction:column; overflow:hidden; font-size:14px; }
  header { flex:0 0 auto; display:flex; gap:.7rem; align-items:center; padding:.5rem .9rem;
           background:#17171a; border-bottom:1px solid var(--line); }
  header h1 { font-size:1rem; margin:0 .8rem 0 0; font-weight:700; letter-spacing:.01em; }
  header .status { font-size:.8rem; color:var(--muted); }
  header .spacer { flex:1; }
  button { font-family:inherit; font-size:.82rem; border-radius:6px; border:1px solid var(--line);
           background:var(--panel2); color:var(--fg); padding:.35rem .65rem; cursor:pointer; }
  button:hover { background:#2c2c31; }
  button.primary { background:#1f6f45; border-color:#2e8a5a; }
  button.primary:hover { background:#27875a; }
  button.danger { background:#5a2020; border-color:#8a3030; }
  button:disabled { opacity:.4; cursor:not-allowed; }
  main { flex:1 1 auto; display:flex; min-height:0; }
  nav { flex:0 0 190px; background:#17171a; border-right:1px solid var(--line); padding:.6rem .5rem;
        display:flex; flex-direction:column; gap:.25rem; overflow:auto; }
  nav button { text-align:left; border:1px solid transparent; background:transparent; padding:.45rem .6rem; }
  nav button.active { background:#26262b; border-color:var(--line); font-weight:600; }
  #view { flex:1 1 auto; overflow:auto; padding:1rem 1.2rem; min-width:0; }
  h2 { font-size:1.05rem; margin:.1rem 0 .7rem; }
  h3 { font-size:.9rem; margin:1rem 0 .4rem; color:#cfcfd5; }
  .cards { display:grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap:.6rem; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:.7rem .8rem; }
  .card .t { font-weight:600; margin-bottom:.25rem; }
  .card .s { color:var(--muted); font-size:.8rem; }
  .pill { display:inline-block; padding:.05rem .4rem; border-radius:10px; font-size:.72rem;
          background:#2a2a30; color:#c9c9d0; margin-right:.25rem; }
  .pill.ok { background:#173a28; color:#8fe3b0; }
  .pill.bad { background:#402020; color:#ff9c9c; }
  .row { display:flex; gap:.5rem; align-items:center; flex-wrap:wrap; }
  .muted { color:var(--muted); }
  table { border-collapse:collapse; width:100%; }
  th, td { text-align:left; padding:.3rem .45rem; border-bottom:1px solid #2a2a2e; vertical-align:top; }
  th { color:var(--muted); font-weight:600; font-size:.78rem; }
  input[type=text], select { background:#151518; border:1px solid var(--line); color:var(--fg);
        border-radius:5px; padding:.3rem .45rem; font-family:inherit; font-size:.82rem; }
  label.chk { display:inline-flex; gap:.3rem; align-items:center; font-size:.82rem; }
  .scn { border:1px solid var(--line); border-radius:8px; margin-bottom:.5rem; background:var(--panel); }
  .scn .head { display:flex; align-items:center; gap:.5rem; padding:.45rem .6rem; cursor:pointer; }
  .scn .head:hover { background:var(--panel2); }
  .scn .body { padding:.2rem .8rem .7rem; border-top:1px solid var(--line); }
  .wf { list-style:none; margin:0; padding:0; }
  .wf li { justify-content:flex-start; }
  .wf li .st { width:1.2rem; display:inline-block; text-align:center; }
  .wf li.pending { color:var(--muted); }
  .wf li.running { color:var(--yellow); font-weight:700; background:#2e2a17; }
  .wf li.passed { color:#9fe6bb; }
  .wf li.failed { color:#ff9c9c; font-weight:600; }
  .wf li .err { color:#ffb3b3; font-size:.76rem; margin-left:1.4rem; }
  .hero { display:flex; gap:1rem; align-items:flex-start; }
  .screen { flex:0 0 300px; background:#000; border:1px solid var(--line); border-radius:8px; padding:.25rem; }
  .screen img { width:100%; display:block; border-radius:4px; }
  .screen .cap { font-size:.72rem; color:var(--muted); padding:.2rem .2rem 0; }
  .log { font-family: ui-monospace, Menlo, monospace; font-size:.76rem; color:#c6c6cc;
         background:#0d0d0f; border:1px solid var(--line); border-radius:6px; padding:.5rem .6rem;
         max-height:220px; overflow:auto; white-space:pre-wrap; }
  .steprow { border:1px solid var(--line); border-radius:6px; padding:.4rem .55rem; margin-bottom:.35rem;
             background:var(--panel); }
  .steprow.running { border-color:var(--yellow); background:#241f10; }
  .steprow.failed { border-color:var(--red); background:#261414; }
  .steprow.passed { border-color:#1e4a33; }
  .steprow .nm { font-weight:600; }
  .steprow .meta { font-size:.75rem; color:var(--muted); }
  .steprow .shots { display:flex; gap:.4rem; flex-wrap:wrap; margin-top:.3rem; }
  .steprow .shots figure { margin:0; }
  .steprow img { max-width:160px; border:1px solid var(--line); border-radius:4px; display:block; }
  .steprow figcaption { font-size:.68rem; color:var(--muted); }
  .empty { color:var(--muted); padding:1rem 0; }
  .banner { padding:.5rem .7rem; border-radius:6px; margin-bottom:.7rem; border:1px solid var(--line); }
  .banner.bad { background:#2a1616; border-color:#6b2a2a; }
  .checks { display:flex; gap:.5rem; flex-wrap:wrap; }
  .check { padding:.3rem .55rem; border-radius:6px; border:1px solid var(--line); font-size:.78rem; }
  .check.ok { border-color:#1e4a33; color:#9fe6bb; }
  .check.bad { border-color:#6b2a2a; color:#ff9c9c; }
  pre.snippet { background:#0d0d0f; border:1px solid var(--line); border-radius:5px; padding:.4rem .5rem; margin:.2rem 0;
                overflow:auto; font-size:.74rem; }
  .col2 { display:grid; grid-template-columns: 1fr 1fr; gap:1rem; }
  @media (max-width: 900px) { .col2 { grid-template-columns:1fr; } .hero { flex-direction:column; } }
</style></head>
<body>
<header>
  <h1>QA Console</h1>
  <span class="status" id="hdr-status">loading…</span>
  <span class="spacer"></span>
  <button id="refresh-state">Refresh</button>
</header>
<main>
  <nav>
    <button data-view="overview" class="active">Overview</button>
    <button data-view="scenarios">Scenarios</button>
    <button data-view="locators">Locators</button>
    <button data-view="devices">Devices</button>
    <button data-view="live">Live Run</button>
  </nav>
  <div id="view"></div>
</main>
<script>
const state = { data: null, view: 'overview', scenarios: [], opened: null, workflow: null, live: null };
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));

async function api(path, opts) {
  const r = await fetch(path, opts);
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw new Error((data && data.error) || ('HTTP ' + r.status));
  return data;
}

async function loadState(force) {
  try {
    state.data = await api(force ? '/api/state?force=1' : '/api/state');
    renderHeader();
    renderView();
  } catch (e) {
    $('#hdr-status').textContent = 'error: ' + e.message;
  }
}

function renderHeader() {
  const d = state.data;
  if (!d) return;
  const badChecks = d.checks.filter(c => !c.ok);
  const appium = d.checks.find(c => /appium/i.test(c.label));
  $('#hdr-status').textContent =
    d.scenarios.length + ' scenarios · ' + d.devices.length + ' devices (' +
    d.devices.filter(x => x.health.ok).length + ' healthy) · ' + d.locators.total + ' locators' +
    (badChecks.length ? ' · ⚠ ' + badChecks.length + ' check(s) need attention' : '');
}

function renderView() {
  const view = state.view;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const el = document.getElementById('view');
  if (view === 'overview') el.innerHTML = viewOverview();
  else if (view === 'scenarios') el.innerHTML = viewScenarios();
  else if (view === 'locators') el.innerHTML = viewLocators();
  else if (view === 'devices') { el.innerHTML = viewDevices(); loadManagedDevices(); }
  else if (view === 'live') { el.innerHTML = viewLive(); loadRunsHistory(); }
  bindView(view);
}

function viewOverview() {
  const d = state.data; if (!d) return '<div class="empty">Loading…</div>';
  const bad = d.checks.filter(c => !c.ok);
  const checks = d.checks.map(c => '<span class="check ' + (c.ok ? 'ok' : 'bad') + '" title="' + esc(c.detail) + '">' + (c.ok ? '✓ ' : '✗ ') + esc(c.label) + '</span>').join('');
  const apps = d.apps.map(a => '<div class="card"><div class="t">' + esc(a.name) + ' <span class="pill">' + esc(a.key) + '</span></div>' +
    '<div class="s">android: ' + esc(a.appId?.android || '—') + '<br>ios: ' + esc(a.appId?.ios || '—') + '</div></div>').join('') || '<div class="empty">No apps configured.</div>';
  const devs = d.devices.map(x => '<div class="card"><div class="t">' + esc(x.name) + ' <span class="pill">' + esc(x.platform) + '</span>' +
    (x.kind ? ' <span class="pill">' + esc(x.kind) + '</span>' : '') + '</div>' +
    '<div class="s">' + esc(x.serial || x.udid || '—') + '</div>' +
    '<div class="s"><span class="pill ' + (x.health.ok ? 'ok' : 'bad') + '">' + (x.health.ok ? 'healthy' : esc(x.health.reason || 'unhealthy')) + '</span></div></div>').join('') || '<div class="empty">No devices configured.</div>';
  const quick = [
    ['Run all scenarios', 'npm run test:android -- --app ' + (d.apps[0]?.key || '<app>') + ' --device ' + (d.devices[0]?.name || '<device>')],
    ['Validate locators', 'E2E_ROOT=' + d.project.root + ' npm run validate:locators'],
    ['Generate scenarios', 'E2E_ROOT=' + d.project.root + ' npm run gen:scenarios'],
    ['Record a flow', 'E2E_ROOT=' + d.project.root + ' npm run record -- --app ' + (d.apps[0]?.key || '<app>') + ' --device ' + (d.devices[0]?.name || '<device>') + ' --page login'],
  ].map(([label, cmd]) => '<div class="card"><div class="t">' + esc(label) + '</div><pre class="snippet">' + esc(cmd) + '</pre></div>').join('');

  const appiumCheck = d.checks.find(c => c.label === 'Appium server');
  const appiumDown = appiumCheck && !appiumCheck.ok;
  return '<h2>Overview</h2>' +
    (appiumDown ? '<div class="banner bad"><b>Appium server is not reachable</b> — ' + esc(appiumCheck.detail) +
      '. Scenarios cannot run until it is up.<br>' +
      '<button class="primary" id="start-appium" style="margin-top:.4rem">Start Appium server</button>' +
      ' <span class="muted">or run: npm run appium:start</span></div>' : '') +
    (bad.filter(c => c !== appiumCheck).length ? '<div class="banner bad">' + bad.filter(c => c !== appiumCheck).map(c => '⚠ ' + esc(c.label) + ': ' + esc(c.detail)).join('<br>') + '</div>' : '') +
    '<div class="checks">' + checks + '</div>' +
    '<h3>Project</h3><div class="muted">' + esc(d.project.root) + '</div>' +
    '<h3>Apps</h3><div class="cards">' + apps + '</div>' +
    '<h3>Devices</h3><div class="cards">' + devs + '</div>' +
    '<h3>Quick commands</h3><div class="cards">' + quick + '</div>';
}

function viewScenarios() {
  const d = state.data; if (!d) return '';
  const features = ['', ...d.features.map(f => f.name)];
  const rows = d.scenarios.map(s =>
    '<div class="scn" data-index="' + s.index + '">' +
    '<div class="head" data-toggle="' + s.index + '">' +
    '<span>' + (state.opened === s.index ? '▾' : '▸') + '</span>' +
    '<b>' + esc(s.name) + '</b>' +
    (s.feature ? '<span class="pill">' + esc(s.feature) + '</span>' : '') +
    s.tags.map(t => '<span class="pill">' + esc(t) + '</span>').join('') +
    (s.hasNl ? '<span class="pill ok">NL workflow</span>' : '<span class="pill">DSL only</span>') +
    '<span class="spacer" style="flex:1"></span>' +
    '<button class="primary" data-run="' + s.index + '">Run</button>' +
    '</div>' +
    (state.opened === s.index ? '<div class="body" id="scn-body-' + s.index + '">loading…</div>' : '') +
    '</div>').join('');

  // Default: select ONE healthy device (several logical devices may share the
  // same physical serial — selecting them all would trip the duplicate-pin guard).
  const firstHealthy = d.devices.find(x => x.health.ok)?.name;
  const selDevices = d.devices.map(x => '<label class="chk"><input type="checkbox" class="dev" value="' + esc(x.name) + '" data-pin="' + esc(x.serial || x.udid || '') + '" ' + (x.name === firstHealthy ? 'checked' : '') + '>' +
    esc(x.name) + ' <span class="muted">(' + esc(x.platform) + (x.health.ok ? '' : ' · ' + esc(x.health.reason || 'unhealthy')) + ')' +
    (x.serial ? ' · ' + esc(x.serial) : '') + '</span></label>').join('');
  const appSel = d.apps.map(a => '<option value="' + esc(a.key) + '">' + esc(a.name) + ' (' + esc(a.key) + ')</option>').join('');
  const optForm = '<div class="card" id="run-options"><h3 style="margin-top:0">Run options</h3>' +
    '<div class="row"><label>App <select id="opt-app">' + appSel + '</select></label>' +
    '<label>Feature <select id="opt-feature"><option value="">(any)</option>' + features.filter(Boolean).map(f => '<option>' + esc(f) + '</option>').join('') + '</select></label>' +
    '<label>Tag <input type="text" id="opt-tag" placeholder="e.g. smoke" style="width:90px"></label></div>' +
    '<div style="margin:.4rem 0"><span class="muted">Devices:</span> ' + selDevices + '</div>' +
    '<div class="row"><label class="chk"><input type="checkbox" id="opt-reset"> reset app</label>' +
    '<label class="chk"><input type="checkbox" id="opt-trace"> trace screenshots</label>' +
    '<label class="chk"><input type="checkbox" id="opt-repeat"> repeat per device</label>' +
    '<label class="chk"><input type="checkbox" id="opt-skip"> skip unavailable</label></div>' +
    '<div class="row"><label class="chk"><input type="checkbox" id="opt-record"> record video</label>' +
    '<label>video mode <select id="opt-record-mode"><option value="all">all</option><option value="on-failure">on-failure</option></select></label>' +
    '<label>engine <select id="opt-engine"><option value="appium">appium</option><option value="vision">vision</option></select></label>' +
    '<label>retry <input type="text" id="opt-retry" value="0" style="width:42px"></label>' +
    '<label>timeout ms <input type="text" id="opt-timeout" value="0" style="width:70px"></label></div>' +
    '<div class="row" style="margin-top:.5rem"><button class="primary" id="run-filtered">Run matching scenarios</button>' +
    '<button id="preview-btn">Preview plan</button>' +
    '<span class="muted" id="run-msg"></span></div>' +
    '<div id="preview-out" class="muted" style="margin-top:.4rem; white-space:pre-wrap; font-size:.78rem"></div></div>';

  return '<h2>Scenarios <span class="muted" style="font-weight:400">(' + d.scenarios.length + ')</span></h2>' +
    optForm + '<div style="margin-top:.7rem">' + (rows || '<div class="empty">No scenarios found.</div>') + '</div>';
}

function viewLocators() {
  const d = state.data; if (!d) return '';
  const search = '<div class="row" style="margin-bottom:.6rem"><input type="text" id="loc-search" placeholder="Search locator name / description…" style="width:280px">' +
    '<span class="muted">' + d.locators.total + ' logical names</span></div>';
  const pages = d.locators.byPage.map(p =>
    '<h3>' + esc(p.page) + '/ <span class="muted">(' + p.names.length + ')</span></h3>' +
    '<table><thead><tr><th>Name</th><th>Description</th><th>Strategies</th><th></th></tr></thead><tbody>' +
    p.names.map(n => '<tr class="loc-row" data-search="' + esc((n.name + ' ' + (n.description || '')).toLowerCase()) + '">' +
      '<td><b>' + esc(n.name) + '</b></td><td>' + esc(n.description || '') + '</td>' +
      '<td>' + n.strategies.map(s => '<span class="pill">' + esc(s) + '</span>').join('') + '</td>' +
      '<td><button data-copy="' + esc("await t.tap('" + n.name + "');") + '">copy snippet</button></td></tr>').join('') +
    '</tbody></table>').join('');
  return '<h2>Locators</h2>' + search + (pages || '<div class="empty">No locators loaded.</div>');
}

function viewDevices() {
  const d = state.data; if (!d) return '';
  const reg = d.devices.map(x => '<tr><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.platform) + '</td><td>' + esc(x.kind || '') + '</td><td>' + esc(x.serial || x.udid || '—') + '</td>' +
    '<td><span class="pill ' + (x.health.ok ? 'ok' : 'bad') + '">' + (x.health.ok ? 'healthy' : esc(x.health.reason || 'unhealthy')) + '</span></td></tr>').join('');
  return '<h2>Devices</h2>' +
    '<h3>Registered in config/devices.json</h3>' +
    '<table><thead><tr><th>Name</th><th>Platform</th><th>Kind</th><th>Serial/UDID</th><th>Health</th></tr></thead><tbody>' + reg + '</tbody></table>' +
    '<h3>Emulators &amp; simulators on this machine <span class="muted" style="font-weight:400">(experimental)</span></h3>' +
    '<p class="muted" style="font-size:.8rem">Booting a device takes ~30–60 s; the health column above refreshes on the next state poll.</p>' +
    '<div id="managed-devices" class="muted">loading…</div>';
}

async function loadManagedDevices() {
  const el = document.getElementById('managed-devices');
  if (!el) return;
  try {
    const data = await api('/api/devices/managed');
    const render = (list, kind) => list.length === 0 ? '' :
      '<h3 style="margin-top:.4rem">' + (kind === 'android' ? 'Android AVDs' : 'iOS simulators') + '</h3>' + list.map(x =>
        '<div class="row" style="padding:.25rem 0"><b>' + esc(x.name) + '</b>' +
        '<span class="pill ' + (x.state === 'booted' || x.state === 'shutdown' ? (x.state === 'booted' ? 'ok' : '') : '') + '">' + esc(x.state) + '</span>' +
        (x.runtime ? '<span class="muted">' + esc(x.runtime) + '</span>' : '') +
        (x.detail ? '<span class="muted">' + esc(x.detail) + '</span>' : '') +
        '<span class="spacer" style="flex:1"></span>' +
        (x.canStart ? '<button class="primary" data-dev="' + kind + '" data-action="start" data-id="' + esc(x.id) + '">Start</button>' : '') +
        (x.canStop ? '<button class="danger" data-dev="' + kind + '" data-action="stop" data-id="' + esc(x.id) + '">Stop</button>' : '') +
        '</div>').join('');
    el.innerHTML = render(data.android, 'android') + render(data.ios, 'ios') ||
      '<div class="empty">No AVDs or simulators found on this machine.</div>';
    el.querySelectorAll('[data-dev]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      b.textContent = '…';
      try {
        const r = await api('/api/devices/' + b.dataset.dev + '/' + b.dataset.action, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: b.dataset.id }),
        });
        b.textContent = r.detail || (r.started || r.stopped ? 'done' : 'failed');
        setTimeout(loadManagedDevices, 4000);
      } catch (e) { b.textContent = 'error: ' + e.message; }
    });
  } catch (e) { el.textContent = 'error: ' + e.message; }
}

function viewLive() {
  return '<h2>Live Run</h2><div id="live-root"><div class="empty">Start a run from the Scenarios view to see live progress.</div></div>' +
    '<h3>Recent runs</h3><div id="runs-list" class="muted">loading…</div>';
}

async function loadRunsHistory() {
  const el = document.getElementById('runs-list');
  if (!el) return;
  try {
    const runs = await api('/api/runs');
    el.innerHTML = runs.length === 0 ? 'No runs yet.' : runs.map(r =>
      '<div class="row" style="padding:.2rem 0"><b>' + esc(r.runId) + '</b>' +
      (r.active ? ' <span class="pill">running</span>' : '') +
      (r.summary ? ' <span class="pill ' + (r.summary.failed ? 'bad' : 'ok') + '">' + r.summary.passed + '/' + r.summary.total + ' passed</span>' : '') +
      '<button data-replay="' + esc(r.runId) + '">view</button></div>').join('');
    el.querySelectorAll('[data-replay]').forEach(b => b.onclick = () => {
      const runId = b.dataset.replay;
      state.live = { runId, events: [], scenarios: {}, running: false };
      state.view = 'live'; renderView(); attachEvents(runId);
    });
  } catch (e) { el.textContent = 'error: ' + e.message; }
}

/* ---------- Scenarios interactions ---------- */
function bindView(view) {
  if (view === 'overview') {
    const sa = document.getElementById('start-appium');
    if (sa) sa.onclick = async () => {
      sa.disabled = true; sa.textContent = 'Starting Appium… (this can take ~10 s)';
      try {
        const r = await api('/api/appium/start', { method: 'POST' });
        const appium = r.appium || {};
        sa.textContent = appium.running ? ('✓ Appium ' + (appium.ready ? 'ready' : 'started') + ' at ' + appium.url) : ('Still not reachable: ' + (appium.detail || 'unknown'));
        sa.disabled = false;
        loadState(true);
      } catch (e) { sa.textContent = 'error: ' + e.message; }
    };
  }
  if (view === 'scenarios') {
    document.querySelectorAll('[data-toggle]').forEach(el => el.onclick = async (ev) => {
      if (ev.target.closest('button[data-run]')) return;
      const i = Number(el.dataset.toggle);
      state.opened = state.opened === i ? null : i;
      renderView();
      if (state.opened === i) await loadScenarioDetail(i);
    });
    document.querySelectorAll('button[data-run]').forEach(b => b.onclick = (ev) => {
      ev.stopPropagation();
      runScenario(Number(b.dataset.run));
    });
    const rf = document.getElementById('run-filtered');
    if (rf) rf.onclick = () => runFiltered();
    const pb = document.getElementById('preview-btn');
    if (pb) pb.onclick = () => previewPlan();
  }
  if (view === 'locators') {
    const s = document.getElementById('loc-search');
    if (s) s.oninput = () => {
      const q = s.value.toLowerCase();
      document.querySelectorAll('.loc-row').forEach(r => r.style.display = !q || r.dataset.search.includes(q) ? '' : 'none');
    };
    document.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => navigator.clipboard?.writeText(b.dataset.copy));
  }
}

async function loadScenarioDetail(i) {
  const body = document.getElementById('scn-body-' + i);
  if (!body) return;
  try {
    const d = await api('/api/scenario/' + i);
    state.workflow = d.workflow || null;
    body.innerHTML = renderScenarioDetail(d);
    body.querySelectorAll('.run-from-detail').forEach(b => b.onclick = () => runScenario(i));
  } catch (e) { body.innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; }
}

function renderScenarioDetail(d) {
  const wf = d.workflow;
  let nlHtml = '';
  if (wf && wf.nlSteps.length > 0) {
    nlHtml = '<h3>Natural-language workflow</h3><ol class="wf">' +
      wf.nlSteps.map(n => '<li class="pending"><span class="st">○</span> ' + esc(n.text) +
        (n.elements?.length ? ' <span class="muted">' + n.elements.map(e => '{{' + esc(e) + '}}').join(' ') + '</span>' : '') + '</li>').join('') + '</ol>';
  } else {
    nlHtml = '<div class="muted">No natural-language spec for this scenario (DSL only).</div>';
  }
  const dsl = wf && wf.dslSteps.length ? '<h3>Generated DSL steps</h3><ol class="wf">' +
    wf.dslSteps.map(x => '<li class="pending"><code>' + esc(x.code) + '</code>' +
      (x.comment ? ' <span class="muted">// ' + esc(x.comment) + '</span>' : '') +
      (x.nlStep ? ' <span class="pill">NL #' + x.nlStep + '</span>' : '') + '</li>').join('') + '</ol>' : '';
  return '<div class="row"><button class="primary run-from-detail">▶ Run this scenario</button>' +
    '<span class="muted">' + (d.sourceFile ? esc(d.sourceFile.replace(/^.*scenarios\\//, 'scenarios/')) : '') + '</span></div>' +
    nlHtml + dsl;
}

/* ---------- Run control ---------- */
function runOptions() {
  return {
    reset: !!document.getElementById('opt-reset')?.checked,
    trace: !!document.getElementById('opt-trace')?.checked,
    repeatPerDevice: !!document.getElementById('opt-repeat')?.checked,
    skipUnavailable: !!document.getElementById('opt-skip')?.checked,
    record: !!document.getElementById('opt-record')?.checked,
    recordMode: (document.getElementById('opt-record-mode')?.value || 'all'),
    engineName: document.getElementById('opt-engine')?.value || 'appium',
    retry: Number(document.getElementById('opt-retry')?.value || 0),
    timeoutMs: Number(document.getElementById('opt-timeout')?.value || 0),
  };
}

function selectedDevices() {
  return [...document.querySelectorAll('.dev:checked')].map(c => c.value);
}

/** Reject selecting two logical devices that point at the same physical phone. */
function validateSelectedDevices() {
  const boxes = [...document.querySelectorAll('.dev:checked')];
  const byPin = new Map();
  for (const b of boxes) {
    const pin = b.dataset.pin || '';
    if (!pin) continue;
    if (!byPin.has(pin)) byPin.set(pin, []);
    byPin.get(pin).push(b.value);
  }
  for (const [pin, names] of byPin) {
    if (names.length > 1) {
      alert('These devices describe the same physical device (' + pin + '): ' + names.join(', ') +
        '\\nPick only one of them — duplicate pins are rejected to keep workers on distinct phones.');
      return false;
    }
  }
  return true;
}

async function startRun(payload) {
  try {
    const r = await api('/api/run', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
    state.live = { runId: r.runId, events: [], scenarios: {}, connected: false, running: true };
    state.view = 'live';
    renderView();
    attachEvents(r.runId);
  } catch (e) {
    alert('Run failed to start: ' + e.message);
  }
}

async function runScenario(index) {
  const d = state.data;
  const appKey = document.getElementById('opt-app')?.value || d.apps[0]?.key;
  const devices = selectedDevices();
  if (devices.length === 0) { alert('Select a healthy device first.'); return; }
  if (!validateSelectedDevices()) return;
  const payload = {
    appKey, deviceNames: devices, scenarioIndexes: [index],
    ...runOptions(),
  };
  await startRun(payload);
}

async function runFiltered() {
  const d = state.data;
  const devs = selectedDevices();
  const appKey = document.getElementById('opt-app')?.value || d.apps[0]?.key;
  const feature = document.getElementById('opt-feature')?.value || undefined;
  const tag = document.getElementById('opt-tag')?.value?.trim() || undefined;
  const payload = {
    appKey, deviceNames: devs, featureFilter: feature, tagFilter: tag,
    ...runOptions(),
  };
  if (devs.length === 0) { alert('Select at least one healthy device.'); return; }
  if (!validateSelectedDevices()) return;
  await startRun(payload);
}

async function previewPlan() {
  const d = state.data;
  const out = document.getElementById('preview-out');
  if (!out) return;
  const devs = selectedDevices();
  if (devs.length === 0) { out.textContent = 'Select at least one healthy device.'; return; }
  try {
    const payload = {
      appKey: document.getElementById('opt-app')?.value || d.apps[0]?.key,
      deviceNames: devs, featureFilter: document.getElementById('opt-feature')?.value || undefined,
      tagFilter: document.getElementById('opt-tag')?.value?.trim() || undefined,
      ...runOptions(),
    };
    const p = await api('/api/preview', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
    out.textContent = p.plannedRuns + ' run(s) [' + (p.repeatPerDevice ? 'repeat-per-device' : 'sharded') + ']:\\n' +
      p.buckets.map(b => '  ' + b.device + ':\\n' + (b.scenarios.length ? b.scenarios.map(s => '    • ' + s).join('\\n') : '    (none)')).join('\\n');
  } catch (e) { out.textContent = 'error: ' + e.message; }
}

function attachEvents(runId) {
  const es = new EventSource('/api/run/' + encodeURIComponent(runId) + '/events');
  es.onmessage = (ev) => {
    let e; try { e = JSON.parse(ev.data); } catch { return; }
    state.live.events.push(e);
    applyEvent(e);
  };
  es.addEventListener('done', () => { es.close(); refreshStateQuiet(); });
  es.onerror = () => { /* EventSource auto-reconnects */ };
}

function refreshStateQuiet() { api('/api/state').then(d => { state.data = d; renderHeader(); }).catch(() => {}); }

/** Update the live view (workflow highlight + screenshots) from a run event. */
function applyEvent(e) {
  if (state.live) {
    const key = (e.scenario || '') + ' · ' + (e.device || '');
    if (e.type === 'run-start') {
      state.live.scenarioList = e.scenarios || [];
    } else if (e.type === 'scenario-start') {
      const prev = state.live.scenarios[key] || {};
      state.live.scenarios[key] = Object.assign(prev, { name: e.scenario, device: e.device, feature: e.feature, steps: prev.steps || [], status: 'running', nlSteps: e.steps || [] });
    } else if (e.type === 'step-start' || e.type === 'step-end') {
      const sc = state.live.scenarios[key] || (state.live.scenarios[key] = { name: e.scenario, device: e.device, steps: [], status: 'running' });
      const i = e.index;
      if (e.type === 'step-start') {
        sc.steps[i] = { name: e.name, status: 'running', screenshot: e.screenshot, before: e.before || e.screenshot, nlStep: e.nlStep };
      } else {
        const prev = sc.steps[i] || {};
        sc.steps[i] = {
          name: prev.name || (e.step && e.step.name) || e.name, status: e.step ? e.step.status : 'passed',
          durationMs: e.step ? e.step.durationMs : undefined,
          error: e.step ? e.step.error : undefined,
          screenshot: e.screenshot || prev.screenshot,
          before: prev.before,
          after: e.after || e.screenshot,
          nlStep: e.nlStep !== undefined ? e.nlStep : prev.nlStep,
        };
      }
    } else if (e.type === 'scenario-end') {
      const sc = state.live.scenarios[key] || (state.live.scenarios[key] = { name: e.scenario, device: e.device, steps: [] });
      sc.status = e.result.status;
      // Keep the live-only fields (nlStep, pre-step screenshot) by merging with the
      // steps collected during the run — result steps do not carry them.
      const prev = sc.steps || [];
      sc.steps = (e.result.steps || []).map((s, i) => ({
        name: s.name, status: s.status, durationMs: s.durationMs, error: s.error,
        screenshot: s.screenshot || (prev[i] && prev[i].screenshot),
        before: prev[i] && prev[i].before,
        after: s.screenshot || (prev[i] && prev[i].after),
        nlStep: prev[i] && prev[i].nlStep !== undefined ? prev[i].nlStep : undefined,
      }));
    } else if (e.type === 'run-end') {
      state.live.summary = e.summary;
      state.live.report = e.report;
      state.live.running = false;
    } else if (e.type === 'run-error') {
      state.live.error = e.message;
      state.live.running = false;
    }
  }
  renderLive();
}

function renderLive() {
  const root = document.getElementById('live-root');
  if (!root || !state.live) return;
  const L = state.live;
  const scenarios = Object.values(L.scenarios);
  const summary = L.summary;
  let html = '';
  if (L.error) html += '<div class="banner bad">' + esc(L.error) + '</div>';
  if (summary) {
    html += '<div class="banner"><b>Run finished</b> — ' + summary.total + ' run(s), ' + summary.passed + ' passed, ' + summary.failed + ' failed ' +
      (L.report?.html ? ' · <a href="' + artifactUrl(L.report.html) + '" target="_blank">open report.html</a>' : '') +
      '</div>';
  }
  if (L.liveStop) html += '<div class="banner">Stop requested — finishing the current step…</div>';
  html += '<div class="row" style="margin-bottom:.6rem">' +
    (L.running !== false ? '<button class="danger" id="stop-run">Stop run</button>' : '') +
    '<button id="run-again">Run again</button>' +
    '<span class="muted">run ' + esc(L.runId) + '</span></div>';
  for (const sc of scenarios) {
    html += '<div class="card" style="margin-bottom:.7rem"><div class="t">' + esc(sc.name) + ' <span class="pill">' + esc(sc.device) + '</span> ' +
      (sc.status === 'passed' ? '<span class="pill ok">passed</span>' : sc.status === 'failed' ? '<span class="pill bad">failed</span>' : '<span class="pill">running</span>') + '</div>';
    // NL workflow with live highlight (status derived from the steps mapped to it)
    if (sc.nlSteps && sc.nlSteps.length) {
      const sts = (sc.nlSteps || []).map((_, ni) => {
        const mapped = (sc.steps || []).filter(x => x && x.nlStep === ni + 1);
        if (mapped.some(x => x.status === 'failed')) return 'failed';
        if (mapped.some(x => x.status === 'running')) return 'running';
        if (mapped.length && mapped.every(x => x.status === 'passed')) return 'passed';
        return 'pending';
      });
      html += '<h3>Natural-language workflow</h3><ol class="wf">' + sc.nlSteps.map((text, ni) => {
        const st = sts[ni];
        const mark = st === 'running' ? '▶' : st === 'failed' ? '✗' : st === 'passed' ? '✓' : '○';
        return '<li class="' + st + '"><span class="st">' + mark + '</span> ' + esc(text) + '</li>';
      }).join('') + '</ol>';
    }
    html += '<div class="hero"><div class="col2" style="flex:1">' + (sc.steps || []).map(st => {
      const cls = st.status === 'running' ? 'running' : st.status === 'failed' ? 'failed' : 'passed';
      return '<div class="steprow ' + cls + '" data-step="' + esc(st.name) + '">' +
        '<div class="row"><span>' + (st.status === 'running' ? '▶' : st.status === 'failed' ? '✗' : '✓') + '</span>' +
        '<span class="nm">' + esc(st.name) + '</span>' +
        (st.durationMs !== undefined ? '<span class="meta">' + (st.durationMs / 1000).toFixed(1) + 's</span>' : '') + '</div>' +
        (st.error ? '<div class="meta" style="color:#ffb3b3">' + esc(st.error) + '</div>' : '') +
        '<div class="shots">' +
        (st.before ? '<figure><img src="' + artifactUrl(st.before) + '" alt="before step"><figcaption>before</figcaption></figure>' : '') +
        (st.after || st.screenshot ? '<figure><img src="' + artifactUrl(st.after || st.screenshot) + '" alt="after step"><figcaption>after</figcaption></figure>' : '') +
        '</div></div>';
    }).join('') + '</div></div></div>';
  }
  if (scenarios.length === 0) {
    html += '<div class="empty">Waiting for the run to start…</div>';
    if (L.scenarioList?.length) {
      html += '<div class="card"><b>Queued</b><ul>' + L.scenarioList.map(s => '<li>' + esc(s.name) + '</li>').join('') + '</ul></div>';
    }
  }
  html += '<h3>Event log</h3><div class="log">' + esc(L.events.slice(-120).map(e => e.type + (e.name ? ' ' + e.name : e.scenario ? ' ' + e.scenario : '')).join('\\n')) + '</div>';
  root.innerHTML = html;
  document.getElementById('stop-run') && (document.getElementById('stop-run').onclick = async () => {
    L.liveStop = true; renderLive();
    try { await fetch('/api/run/' + encodeURIComponent(L.runId) + '/stop', { method:'POST' }); } catch {}
  });
  document.getElementById('run-again') && (document.getElementById('run-again').onclick = () => { state.view = 'scenarios'; renderView(); });
}

/** URL for an artifact inside the project's artifacts dir (per-segment encoding,
 *  so the path keeps its directory structure and relative links in report.html work). */
function artifactUrl(p) {
  const rel = relToArtifacts(p || '');
  if (!rel) return '';
  return '/artifact/' + rel.split('/').map(encodeURIComponent).join('/');
}

function relToArtifacts(p) {
  if (!p) return '';
  const idx = p.lastIndexOf('/artifacts/');
  return idx >= 0 ? p.slice(idx + '/artifacts/'.length) : p;
}

/* ---------- Boot ---------- */
document.querySelectorAll('nav button').forEach(b => b.onclick = () => { state.view = b.dataset.view; renderView(); });
document.getElementById('refresh-state').onclick = () => loadState(true);
loadState();
setInterval(() => { if (state.view !== 'live') loadState().catch(() => {}); }, 15000);
</script>
</body></html>`;
}
