#!/usr/bin/env node
/**
 * publish-release.mjs — create the GitHub Release page for the current version tag.
 *
 * Usage:
 *   node scripts/publish-release.mjs [version]
 *
 * Reads the release notes for [version] (default: package.json version) from
 * CHANGELOG.md, then creates a GitHub Release via the REST API. Re-running for an
 * existing release updates its body instead of failing.
 *
 * Authentication (in order):
 *   1. GH_TOKEN / GITHUB_TOKEN environment variable
 *   2. macOS git credential helper (`git credential fill` for github.com)
 *
 * Requires `repo` scope (classic PAT). No `gh` CLI needed.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'));
const version = process.argv[2] ?? pkg.version;
const tag = `v${version}`;
const repo = (process.env.GITHUB_REPOSITORY ?? 'aaronpliu/rn-e2e').trim();

/** Extract the section for `version` from CHANGELOG.md (Keep a Changelog format). */
export function extractChangelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`).test(l));
  if (start < 0) return '';
  let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').trim();
}

/** Find the previous release tag before `tag`, from git tags or CHANGELOG headings. */
export function previousTag(changelog, tag) {
  try {
    const tags = execFileSync('git', ['tag', '--list', 'v*', '--sort=-v:refname'], {
      cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'],
    }).split('\n').map((s) => s.trim()).filter(Boolean);
    const idx = tags.indexOf(tag);
    const prev = idx >= 0 ? tags[idx + 1] : tags.find((t) => t !== tag);
    if (prev) return prev;
  } catch { /* fall back to changelog */ }
  const versions = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => `v${m[1]}`);
  const idx = versions.indexOf(tag);
  return idx >= 0 ? versions[idx + 1] : versions.find((t) => t !== tag);
}

/** Get a GitHub token from env or the git credential helper. */
function getToken() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) {
    return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  }
  try {
    const out = execFileSync('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const m = out.match(/^password=(.+)$/m);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

async function api(path, token, options = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'rn-e2e-release-script',
      ...(options.headers ?? {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${typeof data === 'string' ? data : data.message}`);
  return data;
}

const token = getToken();
if (!token) {
  console.error('No GitHub token found. Set GH_TOKEN (repo scope) or configure git credential helper.');
  process.exit(1);
}

const changelog = readFileSync(resolve(root, 'CHANGELOG.md'), 'utf-8');
const body = extractChangelogSection(changelog, version);
if (!body) {
  console.error(`No [${version}] section found in CHANGELOG.md`);
  process.exit(1);
}
const prev = previousTag(changelog, tag);
const compareUrl = `https://github.com/${repo}/compare/${prev}...${tag}`;
const fullBody = `${body}\n\n---\n**Full Changelog**: [${prev}...${tag}](${compareUrl})`;

try {
  const existing = await api(`/releases/tags/${tag}`, token);
  const release = await api(`/releases/${existing.id}`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: tag, body: fullBody, draft: false, prerelease: false }),
  });
  console.log(`Updated GitHub Release ${tag}: ${release.html_url}`);
} catch (err) {
  if (!/404/.test(err.message)) throw err;
  const release = await api('/releases', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: tag, body: fullBody, draft: false, prerelease: false }),
  });
  console.log(`Published GitHub Release ${tag}: ${release.html_url}`);
}
