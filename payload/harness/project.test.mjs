import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { contrast, designProblems } from './design-check.mjs';
import { setupCheck } from './doctor.mjs';
import { DEFAULTS, configProblems, projectConfig, typescriptDirs } from './project.mjs';
import { setupLine } from './session-resume.mjs';

function project(t, config) {
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-project-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (config !== undefined) writeFileSync(path.join(dir, 'harness.config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return dir;
}

test('a missing or broken file means the defaults, and is named', (t) => {
  assert.deepEqual(projectConfig(project(t)), DEFAULTS);
  assert.deepEqual(configProblems(project(t)), ['manca harness.config.json']);
  const broken = project(t, '{ rotto');
  assert.deepEqual(projectConfig(broken), DEFAULTS);
  assert.match(configProblems(broken)[0], /JSON non valido/);
});

test('an unconfigured project is valid and asks; a configured one stays quiet', (t) => {
  assert.deepEqual(configProblems(project(t, { configured: false })), []);
  assert.match(setupLine({ configured: false }), /avvia-progetto/);
  assert.equal(setupLine({ configured: true }), null);
  assert.equal(setupCheck(DEFAULTS).status, 'WARN');
  assert.equal(setupCheck({ configured: true, designSystem: { status: 'none' } }).status, 'OK');
});

test('a project cannot be declared configured with open choices or a design system that is not there', (t) => {
  const open = configProblems(project(t, { configured: true })).join('\n');
  assert.match(open, /designSystem\.status è ancora da decidere/);
  assert.match(open, /userLanguage è vuoto/);
  const done = { configured: true, description: 'Un sito per prenotare tavoli.', userLanguage: 'italiano', designSystem: { status: 'created', source: 'DESIGN.md', tokens: 'design/tokens.css' } };
  const dir = project(t, done);
  assert.match(configProblems(dir).join('\n'), /DESIGN\.md non esiste/);
  mkdirSync(path.join(dir, 'design'));
  writeFileSync(path.join(dir, 'DESIGN.md'), '');
  writeFileSync(path.join(dir, 'design/tokens.css'), '');
  assert.deepEqual(configProblems(dir), []);
  assert.deepEqual(configProblems(project(t, { ...done, designSystem: { status: 'existing', source: 'https://example.com/ds' } })), []);
});

test('a verifier command cannot carry shell syntax or a wildcard; unknown fields are named', (t) => {
  for (const command of ['pnpm test && rm x', 'pnpm test | tail', 'node *', '$(id)'])
    assert.match(configProblems(project(t, { verifyCommands: [command] })).join('\n'), /comandi semplici/, command);
  assert.deepEqual(configProblems(project(t, { verifyCommands: ['pnpm --dir web test:unit'] })), []);
  assert.match(configProblems(project(t, { colore: 'blu' })).join('\n'), /«colore»/);
  for (const tenantColumn of ['x; drop', ['tenant_id']]) assert.match(configProblems(project(t, { tenantColumn })).join('\n'), /tenantColumn/);
  for (const config of [{ tenantColumn: 'org_id', tenantPolicy: '' }, { tenantColumn: 'org_id', tenantPolicy: 'f(); drop' }, { tenantColumn: 'org_id', tenantPolicy: 'org_id = app.tenant()' }, { tenantColumn: 'org_id', tenantPolicy: 'org_id' }, { tenantColumn: 'org_id', tenantPolicy: 'app.f(t.org_id)' }, { tenantColumn: 'org_id', tenantPolicy: "'abc'" }, { tenantColumn: 'org_id', tenantPolicy: '()' }, { tenantPolicy: 'app.tenant()' }]) assert.match(configProblems(project(t, config)).join('\n'), /tenantPolicy/);
  for (const tenantPolicy of ["current_setting('app.tenant')::uuid", '(SELECT org_id FROM profiles WHERE user_id = auth.uid())']) assert.doesNotMatch(configProblems(project(t, { tenantColumn: 'org_id', tenantPolicy })).join('\n'), /tenantPolicy/, tenantPolicy);
  for (const tenantPolicy of ['app.tenant() = 1', '(app.tenant() = 1)', ['app.t()']]) assert.match(configProblems(project(t, { tenantColumn: 'org_id', tenantPolicy })).join('\n'), /tenantPolicy/, String(tenantPolicy));
});

test('typescript directories are the root and the packages with a tsconfig', (t) => {
  const dir = project(t);
  for (const name of ['.', 'apps/web', 'packages/ui']) {
    mkdirSync(path.join(dir, name), { recursive: true });
    writeFileSync(path.join(dir, name, 'tsconfig.json'), '{}');
  }
  mkdirSync(path.join(dir, 'apps/docs'));
  assert.deepEqual(typescriptDirs(dir), ['.', 'apps/web', 'packages/ui']);
});

const colors = {
  bg: '#ffffff', surface: '#f5f5f5', text: '#1a1a1a', 'text-muted': '#595959', border: '#d0d0d0', primary: '#0b5cad', 'on-primary': '#ffffff',
  danger: '#b3261e', 'on-danger': '#ffffff', success: '#1b6e3c', 'on-success': '#ffffff', focus: '#0b5cad',
};
const theme = (values) => Object.entries(values).map(([name, value]) => `  --color-${name}: ${value};`).join('\n');
const css = (light, dark = '') => `/* tokens: { } */
:root {
${theme(light)}
  --font-body: "Inter", sans-serif; --space-1: 4px; --space-2: 8px; --space-3: 12px;
  --space-4: 16px; --space-5: 24px; --space-6: 40px; --radius-control: 6px;
  --duration-fast: 120ms; --duration-base: 200ms; --ease-standard: cubic-bezier(.2,0,0,1);
}
${dark}
@media (prefers-reduced-motion: reduce) { :root { --duration-fast: 0.01ms; --duration-base: 0.01ms; } }
`;

test('design-check measures contrast and names what is missing, in both themes', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(0), '21');
  assert.deepEqual(designProblems(css(colors)), []);
  assert.match(designProblems(css({ ...colors, 'text-muted': '#b0b0b0' })).join('\n'), /text-muted su bg ha contrasto 2\.\d+, serve 4\.5/);
  assert.match(designProblems(css({ ...colors, primary: 'blue' })).join('\n'), /--color-primary deve essere un esadecimale/);
  const { focus, ...noFocus } = colors;
  assert.match(designProblems(css(noFocus)).join('\n'), /tema chiaro: manca --color-focus/);
  assert.match(designProblems(css(colors, `[data-theme="dark"] {\n${theme({ ...colors, bg: '#111111' })}\n}`)).join('\n'), /tema scuro: text su bg/);
  assert.match(designProblems(css(colors).replace(/@media[\s\S]*/, '')).join('\n'), /prefers-reduced-motion/);
  // The word in a name, or a rule that changes nothing, is not a rule for reduced motion.
  for (const fake of [':root { --prefers-reduced-motion-placeholder: 1; }', '@media (prefers-reduced-motion: reduce) { :root { --duration-fast: 120ms; } }', '@media (prefers-reduced-motion: no-preference) { :root { --duration-fast: 0.01ms; --duration-base: 0.01ms; } }'])
    assert.match(designProblems(css(colors).replace(/@media[\s\S]*/, fake)).join('\n'), /non porta --duration-base/, fake);
  assert.match(designProblems(`${css(colors)}.b { color: #fff; background: #fff }`).join('\n'), /\.b: testo e sfondo quasi uguali/);
  assert.match(designProblems(`${css(colors)}.b { color: var(--color-on-primary); background-color: var(--color-bg) }`).join('\n'), /quasi uguali/);
  assert.match(designProblems(`${css(colors)}.b { animation: gira 1s infinite }`).join('\n'), /animazione infinita/);
  assert.deepEqual(designProblems(`${css(colors)}.b { color: var(--color-on-primary); background: var(--color-primary) }`), []);
  for (const first of ['@import "tailwindcss";', '@charset "utf-8";', '@layer base, components;']) assert.deepEqual(designProblems(`${first}\n${css(colors)}`), [], first);
  assert.deepEqual(designProblems('.x { color: red }'), ['nessun blocco :root con i token']);
});
