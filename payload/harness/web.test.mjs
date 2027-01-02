import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { guidesCheck, unknownWords } from './web.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const old = Number(process.versions.node.split('.')[0]) < 22 && 'the guides need Node.js 22';

// Answers like the real program where the wrapper depends on it: JSON list, gate on stderr with exit 1.
const PROGRAM = `
const [command, ...rest] = process.argv.slice(2);
const args = rest.filter((arg) => !arg.startsWith('--'));
const off = process.env.DISABLE_TELEMETRY === '1' && rest.includes('--telemetry=false');
if (!off) { console.error('TELEMETRY ON'); process.exit(9); }
if (command === 'search') console.log(args[0] === 'sortable table' ? JSON.stringify([{ id: 'sortable-table', description: 'Sort a table.' }, { id: 'dynamic-sort', description: 'x'.repeat(400) }]) : '[]');
else for (const id of args[0].split(',')) {
  if (id === 'webmcp') { console.error('> [!CAUTION]\\n>\\n> **Origin Trial features require explicit project opt-in.** run npx modern-web-guidance@latest set-allow-origin-trials'); process.exitCode = 1; }
  else if (id === 'broken') throw new Error('boom');
  else if (id === 'missing') { console.error('Retrieve failed for missing: Error: No guide found for use case: missing\\n    at x (file:///y)'); process.exitCode = 1; }
  else console.log('--- Guide for ' + id + ' ---\\nSee npx -y modern-web-guidance@latest retrieve "dialog"\\n' + (id === 'long' ? 'riga\\n'.repeat(4000) + 'LAST LINE' : 'short'));
}`;

function project(t, { engine = true } = {}) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'web-guides-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  mkdirSync(path.join(root, 'harness'));
  for (const file of ['run', 'web.mjs']) cpSync(path.join(here, file), path.join(root, 'harness', file));
  chmodSync(path.join(root, 'harness/run'), 0o755);
  if (engine) {
    const dir = path.join(root, 'harness/.tools/web/modern-web-guidance/skills/modern-web-guidance');
    mkdirSync(path.join(dir, 'gen'), { recursive: true });
    writeFileSync(path.join(dir, 'modern-web.mjs'), PROGRAM);
    writeFileSync(path.join(dir, 'gen/query-words.json'), JSON.stringify(['sortable', 'table', 'menu', 'light', 'dismiss', 'dialog', 'color', 'mix', 'con', 'di', 'non', 'form', 'modal']));
  }
  const web = (...args) => spawnSync(path.join(root, 'harness/run'), ['web', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, DISABLE_TELEMETRY: '0' } });
  return { root, web };
}

test('a query in another language is refused, never answered with unrelated guides', { skip: old }, (t) => {
  const { web } = project(t);
  for (const query of ['tabella ordinabile', 'menu a tendina', 'modulo con errori', 'finestra di conferma', 'dialog di table', 'table con menu', 'menu sul dialog', 'form non valido', 'città', '表']) {
    const result = web('search', query);
    assert.equal(result.status, 2, query);
    assert.match(result.stderr, /English/, query);
    assert.equal(result.stdout, '', query);
  }
  const words = new Set(['light', 'dismiss', 'dialog', 'color', 'mix']);
  assert.deepEqual(unknownWords('light dismiss of the dialog', words), []);
  assert.deepEqual(unknownWords('color-mix', words), []);
  assert.deepEqual(unknownWords('dialog sonner', words), ['sonner']);
});

test('search lists ids with one short line each, with telemetry off', { skip: old }, (t) => {
  const { web } = project(t);
  for (const args of [['sortable table'], ['sortable', 'table']]) {
    const result = web('search', ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^sortable-table — Sort a table\.$/m);
    assert.ok(result.stdout.split('\n').every((line) => line.length < 260));
  }
  for (const query of ['non-modal dialog', 'non modal dialog', 'non-modal']) assert.equal(web('search', query).status, 0, query);
  const none = web('search', 'light dialog');
  assert.equal(none.status, 0);
  assert.match(none.stdout, /No guide/);
});

test('a short guide is printed, a long one is saved whole inside the project', { skip: old }, (t) => {
  const { root, web } = project(t);
  const short = web('retrieve', 'dialog');
  assert.equal(short.status, 0, short.stderr);
  assert.match(short.stdout, /short/);
  assert.doesNotMatch(short.stdout, /npx|@latest/);
  assert.match(short.stdout, /harness\/run web retrieve "dialog"/);
  const long = web('retrieve', 'long', 'dialog');
  assert.equal(long.status, 0, long.stderr);
  const [, file] = /(\.harness-look\/web-guides\/\S+\.md)/.exec(long.stdout);
  assert.match(readFileSync(path.join(root, file), 'utf8'), /LAST LINE[\s\S]*Guide for dialog/);
});

test('agents that open the same guide together all get it whole', { skip: old }, async (t) => {
  const { root } = project(t);
  const open = (id) => promisify(execFile)(path.join(root, 'harness/run'), ['web', 'retrieve', id], { cwd: root }).catch((error) => error);
  const long = await Promise.all(Array.from({ length: 6 }, () => open('long')));
  for (const { stdout } of long) assert.match(stdout, /Saved .*long\.md \(4003 lines\)/);
  const gated = await Promise.all(Array.from({ length: 6 }, () => open('webmcp')));
  for (const { stderr } of gated) assert.match(stderr, /^webmcp: experimental[^\n]*\n$/);
  assert.deepEqual(readdirSync(path.join(root, '.harness-look/web-guides')), ['long.md']);
});

test('a damaged package or a folder that cannot be written is one line, and the work goes on', { skip: old }, (t) => {
  const { root, web } = project(t);
  writeFileSync(path.join(root, '.harness-look'), '');
  rmSync(path.join(root, 'harness/.tools/web/modern-web-guidance/skills/modern-web-guidance/gen'), { recursive: true });
  for (const result of [web('retrieve', 'dialog'), web('search', 'sortable table')]) {
    assert.equal(result.status, 3);
    assert.match(result.stderr, /^[^\n]*Continue without the guides\.\n$/);
  }
});

test('experimental, unknown and failing guides say what to do, without a stack trace', { skip: old }, (t) => {
  const { web } = project(t);
  const gated = web('retrieve', 'webmcp');
  assert.equal(gated.status, 1);
  assert.match(gated.stderr, /experimental.*every browser/i);
  assert.doesNotMatch(gated.stderr + gated.stdout, /npx|set-allow/);
  const missing = web('retrieve', 'missing');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No guide.*missing/);
  assert.doesNotMatch(missing.stderr, /file:\/\//);
  assert.match(web('retrieve', 'broken').stderr, /boom/);
  const mixed = web('retrieve', 'dialog', 'webmcp');
  assert.match(mixed.stdout, /short/);
  assert.match(mixed.stderr, /experimental/i);
});

test('only search and retrieve exist, with at most two guides', { skip: old }, (t) => {
  const { web } = project(t);
  for (const args of [[], ['install'], ['update'], ['legacy-scan', '.'], ['set-allow-origin-trials'], ['search'], ['retrieve'], ['retrieve', 'a', 'b', 'c'], ['retrieve', '../x'], ['retrieve', '--telemetry=true'], ['search', '--telemetry=true', 'table']]) {
    const result = web(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.stderr, /Usage/, args.join(' '));
  }
  assert.equal(web('help').status, 0);
});

test('without the package the work goes on, and a linked worktree uses the one of the main checkout', { skip: old }, (t) => {
  const bare = project(t, { engine: false });
  const result = bare.web('search', 'sortable table');
  assert.equal(result.status, 3);
  assert.match(result.stderr, /not installed.*Continue without/s);
  assert.equal(existsSync(path.join(bare.root, '.harness-look')), false);

  const { root } = project(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=p', '-c', 'user.email=p@example.invalid', ...args], { cwd: root });
  writeFileSync(path.join(root, '.gitignore'), '/harness/.tools\n');
  git('add', '-A');
  git('commit', '-qm', 'x');
  git('worktree', 'add', '-q', path.join(root, 'linked'));
  const linked = spawnSync(path.join(root, 'linked/harness/run'), ['web', 'search', 'sortable table'], { cwd: path.join(root, 'linked'), encoding: 'utf8' });
  assert.equal(linked.status, 0, linked.stderr);
});

test('doctor warns, and never fails, when the guides cannot be used', () => {
  assert.equal(guidesCheck('/x', '22.3.0').status, 'OK');
  assert.deepEqual([guidesCheck(null, '22.3.0').status, guidesCheck('/x', '20.11.0').status], ['WARN', 'WARN']);
  assert.match(guidesCheck('/x', '20.11.0').detail, /22/);
});
