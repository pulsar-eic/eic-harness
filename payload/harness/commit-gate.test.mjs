import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stagedHunks, stagedProblems } from './commit-gate.mjs';

const GATE = fileURLToPath(new URL('./commit-gate.mjs', import.meta.url));
const aws = `AKIA${'Q'.repeat(16)}`;

function repo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'commit-gate-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8' });
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
    git('add', '-f', '--', file);
  };
  git('init', '-q', '-b', 'main');
  put('db/migrations/001.sql', 'create table a (id int);\n');
  put('a.test.ts', "it.skip('gia qui', () => {});\nit('x', () => {});\n");
  git('commit', '-qm', 'init');
  return { root, git, put, reasons: () => stagedProblems(root).map(({ reason }) => reason).join('\n') };
}

test('what a script wrote around the guard is stopped at the commit', (t) => {
  const { root, git, put, reasons } = repo(t);
  put('src/a.ts', 'export const a = 1;\n');
  assert.equal(reasons(), '');
  put('src/k con spazio è.ts', `export const k = '${aws}';\n`);
  assert.match(reasons(), /k con spazio è\.ts: chiave AWS/);
  const gate = spawnSync(process.execPath, [GATE], { cwd: root, encoding: 'utf8' });
  assert.equal(gate.status, 1);
  assert.match(gate.stderr, /Commit fermato/);
  git('reset', '-q', '--hard');
  put('.env', `KEY=${aws}\n`);
  assert.match(reasons(), /non va committato/);
  git('reset', '-q', '--hard');
  put('.env', 'PORT=3000\n');
  assert.equal(reasons(), '');
});

test('only added lines count, and an override above them is honoured', (t) => {
  const { git, put, reasons } = repo(t);
  put('a.test.ts', "it.skip('gia qui', () => {});\nit('y', () => {});\n");
  assert.equal(reasons(), '');
  put('a.test.ts', "it.skip('gia qui', () => {});\nit.only('y', () => {});\n");
  assert.match(reasons(), /test disattivato/);
  put('a.test.ts', "it.skip('gia qui', () => {});\n// harness-allow-test-integrity\nit('x', () => {});\n");
  git('commit', '-qm', 'nota');
  put('a.test.ts', "it.skip('gia qui', () => {});\n// harness-allow-test-integrity\nit.only('x', () => {});\n");
  assert.equal(reasons(), '');
  put('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
  assert.match(reasons(), /indebolisce/);
});

test('a released migration is not changed or removed; one of this branch is', (t) => {
  const { git, put, reasons } = repo(t);
  git('switch', '-qc', 'wt/x');
  put('db/migrations/002.sql', 'create table b (id int);\n');
  git('commit', '-qm', 'due');
  put('db/migrations/002.sql', 'create table b (id bigint);\n');
  assert.equal(reasons(), '');
  put('db/migrations/001.sql', 'create table a (id bigint);\n');
  assert.match(reasons(), /001\.sql e' una migration gia' in main/);
  git('reset', '-q', '--hard');
  git('rm', '-q', 'db/migrations/001.sql');
  assert.match(reasons(), /001\.sql/);
});

test('taking away only the condition of a skip disables the test', (t) => {
  const { git, put, reasons } = repo(t);
  const go = (open, close) => `func TestA(t *testing.T) {\n${open}\t\tt.Skip("x")\n${close}}\n`;
  put('a_test.go', go('\tif testing.Short() {\n', '\t}\n'));
  git('commit', '-qm', 'go');
  put('a_test.go', go('', ''));
  assert.match(reasons(), /a_test\.go: t\.Skip/);
});

test('a merge may bring the released migration as it is, and only so', (t) => {
  const { root, git, put, reasons } = repo(t);
  git('switch', '-qc', 'wt/x');
  put('src/a.ts', 'export const a = 2;\n');
  git('commit', '-qm', 'ours');
  git('switch', '-q', 'main');
  // Before its release a migration may change.
  put('db/migrations/001.sql', 'create table a (id bigint);\n');
  put('db/migrations/002.sql', 'create table b (id int);\n');
  put('src/a.ts', 'export const a = 3;\n');
  git('commit', '-qm', 'theirs');
  git('switch', '-q', 'wt/x');
  assert.notEqual(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'merge', 'main'], { cwd: root }).status, 0);
  put('src/a.ts', 'export const a = 4;\n');
  assert.equal(reasons(), '');
  put('db/migrations/001.sql', 'create table a (id text);\n');
  assert.match(reasons(), /001\.sql e' una migration/);
  put('db/migrations/001.sql', 'create table a (id bigint);\n');
  // Released while this branch was away: here it is a new file, and it is not to be changed all the same.
  assert.equal(reasons(), '');
  put('db/migrations/002.sql', 'create table b (id text);\n');
  assert.match(reasons(), /002\.sql e' una migration/);
});

test('files of the package pass while they are as installed', (t) => {
  const { put, reasons } = repo(t);
  const text = `const k = '${aws}';\n`;
  put('harness/x.test.mjs', text);
  assert.match(reasons(), /AWS/);
  put('harness/installed.json', JSON.stringify({ owned: { 'harness/x.test.mjs': createHash('sha256').update(text).digest('hex') } }));
  assert.equal(reasons(), '');
  put('harness/x.test.mjs', `${text}// cambiato\n`);
  assert.match(reasons(), /AWS/);
});

test('a line that looks like a diff header is content; the first commit and a broken git do not trap', (t) => {
  assert.deepEqual([...stagedHunks('--- a.md\n+++ a.md\n@@ -1 +1,2 @@\n-x\n+++ b.md\n+y\n')], [['a.md', ['++ b.md\ny']]]);
  const empty = realpathSync(mkdtempSync(path.join(tmpdir(), 'commit-gate-')));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  assert.equal(spawnSync(process.execPath, [GATE], { cwd: empty }).status, 0);
  execFileSync('git', ['init', '-q'], { cwd: empty });
  writeFileSync(path.join(empty, 'k.ts'), `'${aws}'\n`);
  execFileSync('git', ['add', 'k.ts'], { cwd: empty });
  assert.equal(spawnSync(process.execPath, [GATE], { cwd: empty }).status, 1);
});

test('what the file already held is not new: a move, another indentation, a line of a condition', (t) => {
  const { git, put, reasons } = repo(t);
  const body = Array.from({ length: 8 }, (_, i) => `  passo(${i});\n`).join('');
  put('old.test.ts', `describe.skip('old', () => {\n${body}});\n`);
  put('c.test.ts', 'const d = process.env.DB\n  ? describe\n  : xdescribe;\n');
  put('tsconfig.json', '{ "compilerOptions": { "strict": false } }\n');
  git('commit', '-qm', 'base');
  git('mv', 'old.test.ts', 'moved.test.ts');
  assert.equal(reasons(), '');
  put('moved.test.ts', `describe.skip('old', () => {\n${body}});\nit.only('q', f);\n`);
  assert.match(reasons(), /moved\.test\.ts: it\.only/);
  git('reset', '-q', '--hard');
  put('old.test.ts', `describe('all', () => {\n  describe.skip('old', () => {\n${body}  });\n});\n`);
  put('c.test.ts', 'const d = process.env.DB\n  ? describe\n  : describe.skip;\n');
  put('tsconfig.json', '{\n  "compilerOptions": {\n    "strict": false,\n    "target": "es2023"\n  }\n}\n');
  assert.equal(reasons(), '');
  put('c.test.ts', 'const d = false\n  ? describe\n  : describe.skip;\n');
  assert.match(reasons(), /c\.test\.ts/, 'the condition was taken away');
});

test('a merge answers for what it adds itself, not for what either side already had', (t) => {
  const { root, git, put, reasons } = repo(t);
  put('src/a.ts', 'export const a = 1;\n');
  git('commit', '-qm', 'base');
  git('switch', '-qc', 'wt/x');
  put('src/a.ts', 'export const a = 2;\n');
  put('ours.test.ts', "it.skip('ours', () => {});\n");
  git('commit', '-qm', 'ours');
  git('switch', '-q', 'main');
  put('src/a.ts', 'export const a = 3;\n');
  put('rel.test.ts', "it.skip('released', () => {});\n");
  put('src/k.ts', `export const k = '${aws}';\n`);
  put('a.test.ts', "it.skip('gia qui', () => {});\nit.skip('x', () => {});\n");
  git('commit', '-qm', 'theirs');
  git('switch', '-q', 'wt/x');
  assert.notEqual(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'merge', 'main'], { cwd: root }).status, 0);
  put('src/a.ts', 'export const a = 4;\n');
  assert.equal(reasons(), '');
  put('rel.test.ts', "it.skip('released', () => {});\nit.only('mine', () => {});\n");
  put('src/a.ts', `export const a = '${aws}';\n`);
  assert.match(reasons(), /rel\.test\.ts: it\.only/);
  assert.match(reasons(), /src\/a\.ts: chiave AWS/);
  assert.doesNotMatch(reasons(), /k\.ts/);
});

test('a migration not released yet is judged whole, also when its protection was only taken away', (t) => {
  const { git, put, reasons } = repo(t);
  put('harness.config.json', JSON.stringify({ tenantColumn: 'tenant_id' }));
  git('commit', '-qm', 'config');
  git('switch', '-qc', 'lavoro');
  const table = 'create table b (id int, tenant_id uuid not null, unique (tenant_id, id));\nalter table b enable row level security;\nalter table b force row level security;\n';
  put('db/migrations/002.sql', `${table}create policy p on b using (tenant_id = app.t());\n`);
  assert.equal(reasons(), '');
  git('commit', '-qm', 'tabella');
  put('db/migrations/002.sql', table);
  assert.match(reasons(), /b: manca policy/);
  put('db/migrations/002.sql', `${table}create policy p on b using (true);\n`);
  assert.match(reasons(), /b: manca policy/);
  git('rm', '-qf', 'db/migrations/002.sql');
  assert.equal(reasons(), '');
});

test('a migration already released, a file that Git calls binary and one too long to read', (t) => {
  const { git, put, reasons } = repo(t);
  put('harness.config.json', JSON.stringify({ tenantColumn: 'tenant_id' }));
  git('commit', '-qm', 'config');
  git('switch', '-qc', 'lavoro');
  git('switch', '-q', 'main');
  put('db/migrations/009.sql', 'create table old (id int);\n');
  git('commit', '-qm', 'di prima', '--no-verify');
  git('switch', '-q', 'lavoro');
  git('checkout', 'main', '--', 'db/migrations/009.sql');
  assert.equal(reasons(), '');
  put('.gitattributes', '*.sql -diff\n*.test.ts -diff\n');
  put('db/migrations/010.sql', 'create table loose (id int);\n');
  put('b.test.ts', "it.only('x', () => {});\n");
  assert.match(reasons(), /loose: manca/);
  assert.match(reasons(), /b\.test\.ts/);
  put('db/migrations/010.sql', `create table loose (id int);\n${'-- riempie\n'.repeat(6_200_000)}`);
  assert.match(reasons(), /010\.sql: non si riesce a leggerlo/);
});

test('a test file too long to read does not hide what else is wrong, nor stops the commit', (t) => {
  const { put, reasons } = repo(t);
  put('tests/fixtures/grande.bin', Buffer.alloc(66 << 20));
  assert.equal(reasons(), '');
  put('db/migrations/001.sql', 'create table a (id text);\n');
  assert.match(reasons(), /001\.sql e' una migration/);
});

test('a diff too long to read at once is read file by file', (t) => {
  const { root, git, put } = repo(t);
  const reasons = () => stagedProblems(root, { limit: 20_000 }).map(({ reason }) => reason).join('\n');
  put('grande.test.ts', `${'// riempie\n'.repeat(7_000_000)}`);
  git('commit', '-qm', 'grande');
  put('grande.test.ts', "it.only('x', () => {});\n");
  put('lungo.txt', 'testo\n'.repeat(20_000));
  put('chiavi.ts', `const k = '${aws}';\n`);
  put('db/migrations/001.sql', 'create table a (id text);\n');
  const found = reasons();
  for (const what of [/grande\.test\.ts/, /chiavi\.ts/, /001\.sql e' una migration/]) assert.match(found, what);
});
