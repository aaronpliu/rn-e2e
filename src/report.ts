/**
 * Report output: JUnit XML (for CI) + human-readable HTML (for QA).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { basename, relative } from 'node:path';
import type { ScenarioResult } from './types.ts';

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  );
}

export function writeJUnit(results: ScenarioResult[], outDir: string): string {
  mkdirSync(outDir, { recursive: true });
  const failures = results.filter((r) => r.status === 'failed').length;
  // Standard JUnit: one <testcase> per scenario, with step details in <system-out>
  // and any failed step in <failure>. Compatible with all CI parsers.
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites tests="${results.length}" failures="${failures}">`,
    `  <testsuite name="rn-e2e" tests="${results.length}" failures="${failures}">`,
    ...results.map((r) => {
      const failedStep = r.steps.find((s) => s.status === 'failed');
      const stepLog = r.steps
        .map((s) => `${s.status === 'passed' ? '✓' : '✗'} ${s.name} (${(s.durationMs / 1000).toFixed(2)}s)`)
        .join('\n');
      const failure = failedStep
        ? `\n      <failure message="${escapeXml(failedStep.error ?? '')}">${escapeXml(failedStep.error ?? '')}</failure>`
        : '';
      return `    <testcase classname="${escapeXml(r.feature ?? r.device)}" name="${escapeXml(r.name)}" time="${(r.durationMs / 1000).toFixed(2)}">${failure}\n      <system-out>${escapeXml(stepLog)}</system-out>\n    </testcase>`;
    }),
    '  </testsuite>',
    '</testsuites>',
  ].join('\n');
  const path = `${outDir}/junit.xml`;
  writeFileSync(path, xml);
  return path;
}

export function writeHtml(results: ScenarioResult[], outDir: string): string {
  mkdirSync(outDir, { recursive: true });
  const passed = results.filter((r) => r.status === 'passed').length;
  const rows = results
    .map((r) => {
      const color = r.status === 'passed' ? '#2e7d32' : '#c62828';
      const steps = r.steps
        .map(
          (s) =>
            `<li style="color:${s.status === 'passed' ? '#333' : '#c62828'}">` +
            `${s.status === 'passed' ? '✓' : '✗'} ${escapeHtml(s.name)} ` +
            `<small>(${(s.durationMs / 1000).toFixed(1)}s)</small>` +
            (s.error ? `<br><small>${escapeHtml(s.error)}</small>` : '') +
            (s.screenshot
              ? `<br><a href="${escapeHtml(relative(outDir, s.screenshot))}">Screenshot evidence</a>`
              : '') +
            `</li>`,
        )
        .join('');
      let video = '';
      if (r.video) {
        video += `<p><a href="${escapeHtml(relative(outDir, r.video))}">🎥 Watch recording</a>` +
          (r.timeline?.length ? ` <small>(${r.timeline.length} steps)</small>` : '') + `</p>`;
      } else if (r.videoChunks?.length) {
        const parts = r.videoChunks
          .map((c, i) => `<a href="${escapeHtml(relative(outDir, c.path))}">part ${i + 1}</a>`)
          .join(' · ');
        video += `<p>🎥 Recording parts: ${parts}` +
          (r.videoPlaylist ? ` · <a href="${escapeHtml(relative(outDir, r.videoPlaylist))}">playlist</a>` : '') +
          (r.timeline?.length ? ` <small>(${r.timeline.length} steps)</small>` : '') + `</p>`;
      }
      return `<section><h3 style="color:${color}">${r.status === 'passed' ? '✅' : '❌'} ${escapeHtml(r.name)}</h3>` +
        `<p><small>Engine: ${escapeHtml(r.engine)} · Device: ${escapeHtml(r.device)} · ` +
        `${(r.durationMs / 1000).toFixed(1)}s</small></p>${video}<ul>${steps}</ul></section>`;
    })
    .join('');

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>Mobile E2E Test Report</title>
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem}
ul{line-height:1.8}section{border-bottom:1px solid #eee;padding:1rem 0}</style></head>
<body><h1>Mobile E2E Test Report</h1>
<p>Passed ${passed} / ${results.length}</p>${rows || '<p>No scenarios to run</p>'}</body></html>`;
  const path = `${outDir}/report.html`;
  writeFileSync(path, html);
  return path;
}

/** Per-scenario step timeline relative to the video start (for replay/jump-to-step). */
export function writeTimeline(results: ScenarioResult[], outDir: string): string | undefined {
  const entries = results
    .filter((r) => r.video || r.videoChunks?.length || r.timeline?.length)
    .map((r) => ({
      scenario: r.name,
      device: r.device,
      video: r.video ? relative(outDir, r.video) : undefined,
      videoChunks: r.videoChunks?.map((c) => ({ path: relative(outDir, c.path), startMs: c.startMs, endMs: c.endMs })),
      videoPlaylist: r.videoPlaylist ? relative(outDir, r.videoPlaylist) : undefined,
      timeline: r.timeline ?? [],
    }));
  if (entries.length === 0) return undefined;
  mkdirSync(outDir, { recursive: true });
  const path = `${outDir}/timeline.json`;
  writeFileSync(path, JSON.stringify({ generatedAt: new Date().toISOString(), scenarios: entries }, null, 2));
  return path;
}

/** Machine-readable JSON report for dashboards and third-party reporting. */
export function writeJson(results: ScenarioResult[], outDir: string): string {
  mkdirSync(outDir, { recursive: true });
  const passed = results.filter((r) => r.status === 'passed').length;
  const payload = {
    generatedAt: new Date().toISOString(),
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
  const path = `${outDir}/report.json`;
  writeFileSync(path, JSON.stringify(payload, null, 2));
  return path;
}

function escapeHtml(s: string): string {
  return s.replace(/[<>&"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] ?? c,
  );
}
