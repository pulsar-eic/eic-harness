import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { holdsRed, missingCause, missingRisk, outsidePlan, plannedPaths, redTestsTouched } from './plan-drift.mjs';

test('a code commit of a ticket needs a "Rischio:" line; docs and tests do not', () => {
  assert.equal(missingRisk('feat(api): x (s T1)', 'corpo\n'), true);
  assert.equal(missingRisk('feat(api): x (s T1)', 'corpo\n\nRischio: la cache\n'), false);
  assert.equal(missingRisk('fix(web): y (s T2)', 'Rischio:\n'), true);
  assert.equal(missingRisk('fix(web): y (s T2)', 'Rischio:\nCausa: stati\n'), true);
  assert.equal(missingRisk('docs(slices): z (s T1)', ''), false);
  assert.equal(missingRisk('test(api): rosso (s T1)', ''), false);
});

const FILES = `# FILES — esempio

## Da modificare

- \`packages/ui/Tabs.tsx\` — \`listStyle\` (righe ~123-140).
- \`apps/web/e2e/*.spec.ts\`
- \`apps/api/src/new-module/\`
- Build: \`pnpm --filter @acme/design-system build\`

## Da leggere, non modificare

- \`packages/ui/tokens/layers.css:66-80\` — la regola.
`;

test('only backticked paths of modifiable sections are planned', () => {
  assert.deepEqual(plannedPaths(FILES), [
    'packages/ui/Tabs.tsx',
    'apps/web/e2e/*.spec.ts',
    'apps/api/src/new-module/',
  ]);
});

test('a file of the root without an extension may be planned', () => {
  assert.deepEqual(plannedPaths('## Da modificare\n- `Makefile`, `Dockerfile`, `gradlew`: `createOrder` e `listStyle`'), ['Makefile', 'Dockerfile', 'gradlew']);
});

test('a file outside the plan is reported; a read-only one counts as outside', () => {
  const planned = plannedPaths(FILES);
  assert.deepEqual(
    outsidePlan(
      [
        'packages/ui/Tabs.tsx',
        'apps/web/e2e/tabs.spec.ts',
        'apps/api/src/new-module/deep/service.ts',
        'docs/slices/esempio/EXIT.md',
        'packages/ui/tokens/layers.css',
        'apps/web/e2e/nested/x.spec.ts',
        'package.json',
      ],
      planned,
      'esempio',
    ),
    ['packages/ui/tokens/layers.css', 'apps/web/e2e/nested/x.spec.ts', 'package.json'],
  );
});

test('a fix may not rewrite a test file of the red commit; code and other files pass', () => {
  const red = ['apps/api/src/x/__tests__/x.spec.ts', 'apps/api/src/x/x.service.ts', 'docs/n.md'];
  assert.deepEqual(
    redTestsTouched(['apps/api/src/x/__tests__/x.spec.ts', 'apps/api/src/x/x.service.ts'], red),
    ['apps/api/src/x/__tests__/x.spec.ts'],
  );
  assert.deepEqual(redTestsTouched(['apps/api/src/x/x.service.ts'], red), []);
  for (const file of ['pkg/price_test.go', 'spec/price_spec.rb', 'src/PriceTest.java', 'src/price_test.cpp', 'src/PriceIT.java']) assert.deepEqual(redTestsTouched([file], [file]), [file]);
  assert.deepEqual(redTestsTouched(['apps/ai/tests/test_ocr.py'], ['apps/ai/tests/test_ocr.py']), [
    'apps/ai/tests/test_ocr.py',
  ]);
});

test('a document among the tests is not a test', () => {
  for (const file of ['specs/contract.md', 'tests/README.md', 'test/note.txt']) assert.deepEqual(redTestsTouched([file], [file]), [], file);
});

test('a diff inside the plan is clean', () => {
  assert.deepEqual(outsidePlan(['packages/ui/Tabs.tsx'], plannedPaths(FILES), 'esempio'), []);
});

test('a read-only section covers its subsections; the title of a ticket is not one', () => {
  assert.deepEqual(plannedPaths('## Fuori scope\n### API\n- `src/api.ts`\n#### Altro\n- `src/b.ts`\n## Da modificare\n- `src/c.ts`'), ['src/c.ts']);
  assert.deepEqual(plannedPaths('## T3 — Leggere le note fuori orario\n- `src/notes.ts`\n### Da leggere, non modificare\n- `src/x.ts`\n### Da modificare\n- `src/y.ts`\n## T4b: fuori\n- `src/z.ts`'), ['src/notes.ts', 'src/y.ts', 'src/z.ts']);
  assert.deepEqual(plannedPaths('## Fuori scope\n### T9 — dopo\n- `src/later.ts`'), []);
});

test('two stars cover the folder itself and those below, not another one', () => {
  assert.deepEqual(outsidePlan(['src/a.ts', 'src/x/y/b.ts', 'srcs/c.ts', 'src/d.js'], ['src/**/*.ts'], 'demo'), ['srcs/c.ts', 'src/d.js']);
  assert.deepEqual(outsidePlan(['src/a.ts', 'src/x/y'], ['src/**'], 'demo'), []);
});

test('file names with accents are compared as they are written', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'drift-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
  const commit = (subject, files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      writeFileSync(path.join(cwd, name), text);
    }
    git('add', '-A');
    git('commit', '-qm', subject, '-m', 'Rischio: nessuno');
  };
  const drift = () => spawnSync(process.execPath, [fileURLToPath(new URL('./plan-drift.mjs', import.meta.url))], { cwd, encoding: 'utf8' });
  git('init', '-qb', 'main');
  commit('plan', { 'docs/slices/demo/FILES.md': '- `docs/città.md`\n- `test/più.test.mjs`' });
  commit('test: rosso (demo T1)', { 'test/più.test.mjs': '1', 'docs/città.md': '1' });
  assert.equal(drift().status, 0, drift().stdout);
  commit('fix: x (demo T1)', { 'test/più.test.mjs': '2', 'altro/perché.md': '1' });
  assert.match(drift().stdout, /rewrites the red test[\s\S]*test\/più\.test\.mjs[\s\S]*1 file outside[\s\S]*altro\/perché\.md/);
  // T-2 is another way to write T2, and a squash merge adds its number.
  for (const [red, fix] of [['(demo T-2)', '(demo T-2)'], ['(demo T-3)', '(demo T3)'], ['(demo T4) (#12)', '(demo T4)'], ['(demo V2-14)', '(demo V2-14)']]) {
    commit(`test: rosso ${red}`, { 'test/più.test.mjs': red });
    commit(`fix: x ${fix}`, { 'test/più.test.mjs': `${fix} cambiato` });
    assert.match(drift().stdout, /rewrites the red test/, red);
  }
  // A file moved into the plan leaves the place it had.
  rmSync(path.join(cwd, 'docs/città.md'));
  commit('chore: base', { 'src/vecchio.md': 'uno\ndue\ntre\n' });
  git('mv', 'src/vecchio.md', 'docs/città.md');
  commit('feat: sposta (demo T6)', {});
  assert.match(drift().stdout, /1 file outside[\s\S]*src\/vecchio\.md/);
  commit('test: altro (demo T44)', { 'test/più.test.mjs': '44' });
  commit('fix: x (demo T5)', { 'test/più.test.mjs': '5' });
  assert.equal(drift().status, 0, 'the red test of another ticket');
});

test('a correction in a new commit is measured with the whole ticket, and putting a test back is no fault', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'drift-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = (subject, files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      writeFileSync(path.join(cwd, name), text);
    }
    git('add', '-A');
    git('commit', '-qm', subject, '-m', 'Rischio: nessuno');
    return git('rev-parse', 'HEAD');
  };
  const drift = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./plan-drift.mjs', import.meta.url)), ...args], { cwd, encoding: 'utf8' });
  git('init', '-qb', 'main');
  const base = commit('plan', { 'docs/slices/demo/FILES.md': '- `a.mjs`\n- `test/a.test.mjs`', 'altro.mjs': '1' });
  commit('test: rosso (demo T1)', { 'test/a.test.mjs': 'rosso' });
  commit('fix: x (demo T1)', { 'a.mjs': '1', 'test/a.test.mjs': 'addolcito', 'altro.mjs': '2' });
  commit('fix: y (demo T1)', { 'a.mjs': '2' });
  assert.match(drift(base).stdout, /rewrites the red test[\s\S]*a\.test\.mjs[\s\S]*1 file outside[\s\S]*altro\.mjs/);
  commit('fix: z (demo T1)', { 'test/a.test.mjs': 'rosso', 'altro.mjs': '1' });
  assert.deepEqual([drift(base).status, drift(base).stdout], [0, '']);
});

test('a fix of a dati or api ticket is asked for its cause; the others are not', () => {
  assert.equal(missingCause('fix(api): x (s T1)', 'Rischio: y', 'dati, web'), true);
  assert.equal(missingCause('fix(api): x (s T1)', 'Causa: accessi', 'dati'), false);
  assert.equal(missingCause('fix(web): x (s T1)', '', 'web'), false);
  assert.equal(missingCause('fix(web): x (s T1)', '', 'web (niente dati)'), false);
  assert.equal(missingCause('feat(api): x (s T1)', '', 'api'), false);
});

test('a fix without its cause is told, and nothing stops', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'drift-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd });
  const drift = () => spawnSync(process.execPath, [fileURLToPath(new URL('./plan-drift.mjs', import.meta.url))], { cwd, encoding: 'utf8' });
  const slice = path.join(cwd, 'docs/slices/demo');
  mkdirSync(slice, { recursive: true });
  writeFileSync(path.join(slice, 'FILES.md'), '- `a.mjs`');
  writeFileSync(path.join(slice, 'TICKETS.md'), '## T1 — uno\nTipo: web\n\n## T2 — due\nTipo: dati\n');
  git('init', '-qb', 'main');
  git('add', '-A');
  git('commit', '-qm', 'plan');
  const fix = (ticket, body) => {
    git('commit', '-q', '--allow-empty', '-m', `fix: x (demo ${ticket})`, '-m', body);
    const { status, stderr } = drift();
    return [status, stderr.includes('manca «Causa: accessi | numeri | stati | insieme | altro»')];
  };
  assert.deepEqual(fix('T2', 'Rischio: y'), [0, true]);
  assert.deepEqual(fix('T2', 'Rischio: y\nCausa: stati'), [0, false]);
  assert.deepEqual(fix('T1', 'Rischio: y'), [0, false]);
});

test('a difetto needs its red test before the correction, or the reason there is none', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'drift-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = (subject, files, body = 'Rischio: nessuno') => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      writeFileSync(path.join(cwd, name), text);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : []));
    return git('rev-parse', 'HEAD');
  };
  const drift = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./plan-drift.mjs', import.meta.url)), ...args], { cwd, encoding: 'utf8' });
  const slice = 'docs/slices/demo/';
  git('init', '-qb', 'main');
  const base = commit('plan', { [`${slice}FILES.md`]: '- `a.mjs`\n- `test/a.test.mjs`', [`${slice}TICKETS.md`]: '## T1 — uno\nTipo: difetto, api\n\n## T2 — due\nTipo: difetto\n\n## T3 — tre\nTipo: api\n', [`${slice}EXIT.md`]: '- T1.1: x' });
  commit('fix: x (demo T1)', { 'a.mjs': '1' });
  assert.equal(drift().status, 1);
  assert.match(drift().stdout, /T1 è un difetto e nessun commit test\(\.\.\.\) prima della correzione[\s\S]*Senza rosso T1: <motivo>/);
  assert.match(drift().stdout, /commit nuovo[\s\S]*fix: …[\s\S]*\(demo T1\)[\s\S]*Rischio:/, 'a revert of the revert has no tag');
  commit('test: dopo (demo T1)', { 'test/a.test.mjs': '1' });
  commit('fix: y (demo T2)', { 'a.mjs': '2' });
  assert.equal(drift().status, 1, 'the test of another ticket');
  commit('docs: motivo', { [`${slice}EXIT.md`]: 'Senza rosso T2: no' });
  commit('fix: z (demo T2)', { 'a.mjs': '3' });
  assert.equal(drift().status, 1, 'not a reason');
  commit('docs: motivo', { [`${slice}EXIT.md`]: '- Senza rosso T2: il difetto si vede solo sul servizio esterno' });
  commit('fix: k (demo T2)', { 'a.mjs': '4' });
  assert.equal(drift().status, 0, drift().stdout);
  commit('test: rosso (demo T1)', { 'test/a.test.mjs': '2' });
  commit('fix: w (demo T1)', { 'a.mjs': '5' });
  assert.equal(drift().status, 0, drift().stdout);
  commit('feat: w (demo T3)', { 'a.mjs': '6' });
  assert.equal(drift().status, 0, 'not a difetto');
  // What is missing is added in a new commit: amending is forbidden.
  commit('feat: senza (demo T3)', { 'a.mjs': '7' }, '');
  assert.match(drift().stdout, /no "Rischio:" line[\s\S]*git commit --allow-empty/);
  assert.doesNotMatch(drift().stdout, /amend/);
  commit('feat: nota (demo T3)', {});
  assert.equal(drift('HEAD~2').status, 0, drift('HEAD~2').stdout);
  assert.ok(base);
});

test('the red test of a difetto is known in the languages that keep it elsewhere', () => {
  for (const file of ['src/lib.rs', 'cypress/login.cy.ts', 'features/x.feature', 'Foo.Tests/Bar.cs', 'test/a.test.mjs']) assert.ok(holdsRed(file), file);
  for (const file of ['src/a.ts', 'docs/test.md', 'Foo/Bar.cs']) assert.ok(!holdsRed(file), file);
});
