#!/usr/bin/env node
/**
 * init-project.mjs — scaffold an external app test project for E2E_ROOT.
 *
 * Usage:
 *   npm run init -- --dir /path/to/my-app-tests --app myapp --package com.example.myapp
 *
 * Creates config/, locators/pages/, scenarios/<app>/, apps/ and the required
 * locator types file so the project is self-contained and immediately usable.
 */
import { mkdirSync, existsSync, writeFileSync, copyFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const frameworkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const dir = resolve(arg('dir', './my-app-tests'));
const appKey = arg('app', 'myapp');
const androidPkg = arg('package', 'com.example.myapp');
const iosBundle = arg('ios-bundle', androidPkg);

if (existsSync(dir) && argv.length === 0) {
  console.error(`Directory already exists: ${dir}`);
  process.exit(1);
}

for (const sub of ['config', 'locators/pages', `scenarios/${appKey}`, 'apps']) {
  mkdirSync(resolve(dir, sub), { recursive: true });
}

const writeIfMissing = (rel, content) => {
  const p = resolve(dir, rel);
  if (!existsSync(p)) writeFileSync(p, content);
  else console.log(`  (kept existing) ${rel}`);
};

writeIfMissing('config/apps.json', JSON.stringify({
  _comment: 'Register your apps here; each key is passed to --app.',
  apps: {
    [appKey]: {
      name: appKey,
      appId: { android: androidPkg, ios: iosBundle },
      appFile: { android: `apps/${appKey}-debug.apk` },
    },
  },
}, null, 2) + '\n');

copyFileSync(resolve(frameworkRoot, 'config/devices.example.json'), resolve(dir, 'config/devices.json'));
writeIfMissing('config/api.json', JSON.stringify({
  _comment: 'API endpoint registry; copy config/api.example.json from the framework as a template.',
  endpoints: {},
}, null, 2) + '\n');
copyFileSync(resolve(frameworkRoot, 'src/locators/types.ts'), resolve(dir, 'locators/types.ts'));
writeIfMissing('locators/pages/login.ts', `import { defineLocators } from '../types.ts';

export default defineLocators({
  loginButton: {
    description: 'Login button',
    aliases: ['login', 'sign in'],
    strategies: [
      { kind: 'testId', value: 'login.submit' },
      { kind: 'text', value: 'Login' },
    ],
  },
});
`);
// Absolute path to the framework DSL avoids symlink issues (e.g. /tmp → /private/tmp)
const importPath = resolve(frameworkRoot, 'src', 'scenario.ts');
writeIfMissing(`scenarios/${appKey}/smoke.spec.ts`, `import { scenario } from '${importPath}';

scenario('Smoke: login button visible', async (t) => {
  await t.see('loginButton');
}, { app: '${appKey}', tags: ['smoke'] });
`);

console.log(`Scaffolded app test project at ${dir}`);
console.log(`Run with: E2E_ROOT=${dir} npm run test:android -- --app ${appKey} --device android-phone`);
