#!/usr/bin/env node
/**
 * init-project.mjs — scaffold a standalone app test project for E2E_ROOT.
 *
 * Usage:
 *   npm run init -- --dir ../my-app-tests --app myapp --package com.example.myapp
 *
 * The framework repo contains no app data. `init` creates a complete app project:
 *
 *   my-app-tests/
 *   ├── .gitignore            (apps binaries + artifacts + node_modules)
 *   ├── README.md             (how to run tests against this project)
 *   ├── config/
 *   │   ├── apps.json         (appId / appFile)
 *   │   ├── devices.json      (devices; edit serial/udid)
 *   │   └── api.json          (empty endpoint registry)
 *   ├── locators/             (one file per page; auto-loaded)
 *   ├── scenarios/<app>/      (business-language scenarios)
 *   └── apps/                 (drop the compiled APK/IPA here)
 *
 * Locator types and the scenario DSL are imported from the framework's src/ —
 * nothing is duplicated.
 */
import { mkdirSync, existsSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const frameworkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const frameworkSrc = resolve(frameworkRoot, 'src');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const dir = resolve(arg('dir', './my-app-tests'));
const appKey = arg('app', 'myapp');
const androidPkg = arg('package', 'com.example.myapp');
const iosBundle = arg('ios-bundle', androidPkg);

if (existsSync(resolve(dir, 'config', 'apps.json'))) {
  console.error(`An app project already exists at ${dir} (config/apps.json found).`);
  process.exit(1);
}

for (const sub of ['config', 'locators', `scenarios/${appKey}`, 'apps']) {
  mkdirSync(resolve(dir, sub), { recursive: true });
}

const writeIfMissing = (rel, content) => {
  const p = resolve(dir, rel);
  if (!existsSync(p)) writeFileSync(p, content);
};

writeIfMissing('.gitignore', `node_modules/
artifacts/
apps/*.apk
apps/*.app
apps/*.ipa
*.log
.DS_Store
`);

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

// Seed devices.json from the framework's template
const devicesTemplate = resolve(frameworkRoot, 'config', 'devices.example.json');
if (existsSync(devicesTemplate)) {
  writeFileSync(resolve(dir, 'config', 'devices.json'), readFileSync(devicesTemplate));
}
writeIfMissing('config/api.json', JSON.stringify({
  _comment: 'API endpoint registry. See the framework config/api.example.json for the schema.',
  endpoints: {},
}, null, 2) + '\n');

// Import specifier: `#framework/...` inside the framework root, else a relative path
const toSpec = (fromFile, targetName) => {
  let fromDir = dirname(fromFile);
  try { fromDir = realpathSync(fromDir); } catch { /* ignore */ }
  let root = frameworkRoot;
  try { root = realpathSync(frameworkRoot); } catch { /* ignore */ }
  if (fromDir === root || fromDir.startsWith(root + '/')) return `#framework/${targetName}`;
  let r = relative(fromDir, resolve(frameworkSrc, targetName)).replace(/\\/g, '/');
  return r.startsWith('.') ? r : './' + r;
};
const locatorImport = toSpec(resolve(dir, 'locators', 'login.ts'), 'locators.ts');
const scenarioImport = toSpec(resolve(dir, 'scenarios', appKey, 'smoke.spec.ts'), 'scenario.ts');

writeIfMissing('locators/login.ts', `/**
 * Login page locators. Add one file per page; all files in locators/ are auto-loaded.
 * Logical names must be unique across the whole project.
 */
import { defineLocators } from '${locatorImport}';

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

writeIfMissing(`scenarios/${appKey}/smoke.spec.ts`, `import { scenario } from '${scenarioImport}';

scenario('Smoke: login button visible', async (t) => {
  await t.see('loginButton');
}, { app: '${appKey}', tags: ['smoke'] });
`);

writeIfMissing('apps/.gitkeep', '');
writeIfMissing('README.md', `# ${appKey} — mobile E2E tests

This is an app test project for the rn-e2e framework.

## Run

\`\`\`bash
E2E_ROOT=${dir} npm run test:android -- --app ${appKey} --device <device-name>
# preview matching scenarios:
E2E_ROOT=${dir} npm run test:android -- --app ${appKey} --dry-run
\`\`\`

## Layout

- \`config/apps.json\` — appId / appFile per platform
- \`config/devices.json\` — devices (set \`serial\` for Android / \`udid\` for iOS)
- \`config/api.json\` — optional API endpoints (secrets via \`\${ENV_VAR}\`)
- \`locators/\` — one locator file per page (auto-loaded, names globally unique)
- \`scenarios/<app>/<feature>/\` — business-language scenarios (\`*.spec.ts\`)
- \`apps/\` — compiled APK/IPA (gitignored)
`);

console.log(`Scaffolded app test project at ${dir}`);
console.log('Next steps:');
console.log(`  1. Put your APK in ${resolve(dir, 'apps')}`);
console.log(`  2. Edit ${resolve(dir, 'config/devices.json')} (pin each device with serial/udid)`);
console.log(`  3. Run: E2E_ROOT=${dir} npm run test:android -- --app ${appKey} --device <device-name>`);
