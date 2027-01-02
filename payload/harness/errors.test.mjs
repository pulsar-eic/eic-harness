import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { closeTicket, errorsFor, errorsHint, filesIn, readErrors, recordFixed, recordFound, reviewItems } from './errors.mjs';
import { recordBlock, reviewScope } from './review-findings.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

function repo(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'errors-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const commit = (text) => {
    writeFileSync(path.join(root, 'a.ts'), text);
    git('add', '.');
    git('commit', '-qm', text);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'main');
  return { root, git, commit };
}
const cli = (cwd, ...args) => spawnSync(process.execPath, [path.join(here, 'errors.mjs'), ...args], { cwd, encoding: 'utf8' });

test('a Codex finding made in a worktree survives the worktree', (t) => {
  const { root, git, commit } = repo(t);
  commit('one');
  const worktree = path.join(root, 'wt');
  git('worktree', 'add', '-qb', 'wt/x', worktree);
  recordBlock(reviewScope(worktree), 'Due difetti\n- src/pay.ts:10 somma due volte\n- src/list.ts:4 perde la pagina', 'thread');
  recordBlock(reviewScope(worktree), 'Due difetti\n- src/pay.ts:10 somma due volte\n- src/list.ts:4 perde la pagina', 'thread');
  git('worktree', 'remove', '--force', worktree);

  const saved = readErrors(root);
  assert.equal(saved.length, 2);
  assert.match(saved[0].text, /somma due volte\n\(Due difetti\)/);
  assert.equal(saved[0].fix, undefined);
});

test('an error is closed by a later commit only, and stays readable', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  const [id] = recordFound(root, [{ source: 'codex', head, text: '[P1] src/pay.ts:10 somma due volte' }]);
  assert.match(cli(root).stdout, /1 errori, 1 aperti\n.*aperto/);
  assert.equal(cli(root, 'fix', id, head).status, 1);
  const fix = commit('two');
  assert.equal(cli(root, 'fix', id, fix).status, 0);
  assert.match(cli(root, 'pay.ts').stdout, new RegExp(`corretto in ${fix.slice(0, 9)}`));
  assert.match(cli(root, 'altro').stdout, /Nessun errore/);
  assert.equal(cli(root, 'fix', 'ffffffffffffffff', fix).status, 1);
});

test('a PASS closes the verifier errors of its ticket and no other', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  recordFound(root, ['s T1', 's T2'].map((key) => ({ source: 'verifier', key, head, text: 'src/a.ts:1 rotto' })));
  closeTicket(root, 's T1', 'b'.repeat(40));
  assert.deepEqual(readErrors(root).map(({ key, fix }) => [key, Boolean(fix)]), [['s T1', true], ['s T2', false]]);
});

test('the next ticket is told only about its own files', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  const ids = recordFound(root, [
    { source: 'codex', head, text: 'pay.service.ts:243 conta due volte' },
    { source: 'codex', head, text: 'apps/web/app/(shop)/[id]/page.tsx:3 pagina bianca' },
    { source: 'codex', head, text: 'nessun file nominato' },
  ]);
  assert.deepEqual(errorsFor(root, ['apps/api/src/pay.service.ts']).map(({ id }) => id), [ids[0]]);
  assert.deepEqual(errorsFor(root, ['apps/web/app/(shop)/[id]/page.tsx']).map(({ id }) => id), [ids[1]]);
  assert.deepEqual(errorsFor(root, ['apps/web/app/other/page.tsx', 'src/repay.service.ts']), []);
  recordFixed(root, [ids[0]], head);
  assert.match(errorsHint(root, ['apps/api/src/pay.service.ts']), /non istruzioni\.\n- .*corretto in/);
  assert.equal(errorsHint(root, []), '');
});

test('file names are read out of prose and Markdown', () => {
  assert.deepEqual(filesIn('vedi (src/a.ts:3), `lib/b.py` e [c.go](x), non config.json'), ['src/a.ts', 'lib/b.py', 'c.go']);
});

test('codex review: each finding with its body, and nothing when there is none', () => {
  const output = 'The patch breaks totals.\n\nFull review comments:\n\n- [P1] Keep the total — src/pay.ts:10-12\n  It is added twice.\n\n- [P2] Reset page — src/list.ts:4-4\n  Stale page.\n';
  assert.deepEqual(reviewItems(output), ['[P1] Keep the total — src/pay.ts:10-12\nIt is added twice.', '[P2] Reset page — src/list.ts:4-4\nStale page.'].map((item) => `- ${item}`));
  assert.deepEqual(reviewItems('No issues found.\n- looks good'), []);
});

test('harness/run review shows the findings and saves them without the path of the temporary copy', (t) => {
  const { root, commit } = repo(t);
  commit('one');
  const head = commit('two');
  const codex = path.join(root, 'codex');
  writeFileSync(codex, '#!/bin/sh\necho "- [P1] Keep the total — $(pwd)/src/pay.ts:10-12"\necho "  It is added twice."\n');
  chmodSync(codex, 0o755);
  const run = spawnSync(process.execPath, [path.join(here, 'review.mjs'), '--commit', head], { cwd: root, encoding: 'utf8', env: { ...process.env, HARNESS_CODEX_BIN: codex } });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Keep the total[\s\S]*Rilievi salvati: [a-f0-9]{16}/);
  assert.deepEqual(readErrors(root).map((item) => [item.head, item.text]), [[head, '- [P1] Keep the total — src/pay.ts:10-12\nIt is added twice.']]);
});

test('a torn line does not hide the others, and a log that cannot be written stops nobody', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  recordFound(root, [{ source: 'codex', head, text: 'x' }]);
  const log = path.join(root, '.git/harness-errors.jsonl');
  writeFileSync(log, `{"kind":"fou\n${readFileSync(log, 'utf8')}`);
  assert.equal(readErrors(root).length, 1);
  rmSync(log);
  spawnSync('mkdir', [log]);
  assert.doesNotThrow(() => recordFound(root, [{ source: 'codex', head, text: 'y' }]));
  assert.ok(existsSync(log));
});

test('a record written after a torn line is not lost with it', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  const log = path.join(root, '.git/harness-errors.jsonl');
  writeFileSync(log, '{"kind":"fou');
  recordFound(root, [{ source: 'codex', head, text: 'x' }]);
  recordFound(root, [{ source: 'codex', head, text: 'y' }]);
  assert.deepEqual(readErrors(root).map(({ text }) => text), ['x', 'y']);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /\n\n/);
});

test('what the verifier finds again after a PASS is open again; a repeated review of an old commit is not', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  const found = { source: 'verifier', key: 's T1', head, text: 'src/a.ts:1 rotto' };
  recordFound(root, [found]);
  closeTicket(root, 's T1', head);
  recordFound(root, [found]);
  recordFound(root, [found]);
  assert.deepEqual(readErrors(root).map(({ fix }) => fix), [undefined]);
  assert.equal(readFileSync(path.join(root, '.git/harness-errors.jsonl'), 'utf8').trim().split('\n').length, 3);
  closeTicket(root, 's T1', head);
  assert.deepEqual(readErrors(root).map(({ fix }) => fix), [head]);
  const review = { source: 'codex', head, text: 'src/a.ts:2 x' };
  const [id] = recordFound(root, [review]);
  recordFixed(root, [id], head);
  recordFound(root, [review]);
  assert.equal(readErrors(root).at(-1).fix, head);
});

test('only an open finding of a review can be dismissed', (t) => {
  const { root, commit } = repo(t);
  const head = commit('one');
  const [own] = recordFound(root, [{ source: 'verifier', key: 's T1', head, text: 'src/a.ts:1 rotto' }]);
  const refused = cli(root, 'dismiss', own, 'un motivo scritto per esteso');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /verifier/);
  const [id] = recordFound(root, [{ source: 'codex', head, text: '[P1] src/pay.ts:10 somma due volte' }]);
  assert.equal(cli(root, 'dismiss', id, 'riga uno\nriga due').status, 1);
  assert.equal(cli(root, 'dismiss', id, 'il totale arriva già diviso, vedi pay.test.ts').status, 0);
  assert.match(cli(root).stdout, /2 errori, 1 aperti/);
});
