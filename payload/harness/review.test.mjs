import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { absentReviews, coveredBy } from './metrics.mjs';
import { parseRecovered, recoveredEntry, reviewArgs, reviewPlan } from './review.mjs';

test('--commit reviews one commit and records it as <sha>^..<sha>; default is main..HEAD', () => {
  const refs = { abc: 'abc1', 'abc1^': 'p0', HEAD: 'h9', main: 'm1' };
  const resolve = (ref) => refs[ref] ?? '';
  assert.deepEqual(reviewPlan(['--commit', 'abc'], resolve), {
    args: ['review', '--commit', 'abc1'],
    base: 'p0',
    head: 'abc1',
  });
  assert.deepEqual(reviewPlan([], resolve), { args: ['review', '--base', 'm1'], base: 'm1', head: 'h9' });
  assert.deepEqual(reviewPlan(['--commit', 'nope'], resolve).head, '');
});

test('every review runs in a clean clone: the commit, or HEAD for a range, never the checkout', () => {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'review-it-'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'review.mjs');
  const fake = path.join(repo, 'fake-codex.sh');
  try {
    const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 't@example.invalid');
    git('config', 'user.name', 't');
    writeFileSync(path.join(repo, 'a.txt'), 'old\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'one');
    writeFileSync(path.join(repo, 'a.txt'), 'reviewed\n');
    git('commit', '-qam', 'two');
    const target = git('rev-parse', 'HEAD').stdout.trim();
    writeFileSync(path.join(repo, 'a.txt'), 'later\n');
    git('commit', '-qam', 'three');
    // The fake prints where it runs, what a.txt says there, and whether git sees the commit
    // (a linked worktree failed exactly here: "fatal: not a git repository").
    writeFileSync(
      fake,
      '#!/usr/bin/env bash\necho "cwd=$PWD"; echo "a=$(cat a.txt)"; echo "log=$(git log -1 --format=%s 2>&1)"\n',
    );
    chmodSync(fake, 0o755);
    const run = () =>
      spawnSync(process.execPath, [script, '--commit', target], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, HARNESS_CODEX_BIN: fake },
      });
    const clean = run();
    assert.equal(clean.status, 0, clean.stderr);
    assert.match(clean.stdout, /a=reviewed/);
    assert.match(clean.stdout, /log=two$/m);
    assert.doesNotMatch(clean.stdout, new RegExp(`cwd=${repo}$`, 'm'));
    assert.equal(git('worktree', 'list').stdout.trim().split('\n').length, 1, 'temporary worktree removed');

    // Uncommitted and untracked work in the checkout never reaches Codex, for one commit or a range.
    writeFileSync(path.join(repo, 'a.txt'), 'uncommitted\n');
    writeFileSync(path.join(repo, 'secret-notes.txt'), 'untracked\n');
    writeFileSync(
      fake,
      '#!/usr/bin/env bash\necho "a=$(cat a.txt)"; test -e secret-notes.txt && echo "untracked=seen"; echo "log=$(git log -1 --format=%s)"\n',
    );
    const dirtyCommit = run();
    assert.equal(dirtyCommit.status, 0, dirtyCommit.stderr);
    assert.match(dirtyCommit.stdout, /a=reviewed/);
    assert.doesNotMatch(dirtyCommit.stdout, /untracked=seen/);
    const range = spawnSync(process.execPath, [script, target], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, HARNESS_CODEX_BIN: fake },
    });
    assert.equal(range.status, 0, range.stderr);
    assert.match(range.stdout, /a=later/);
    assert.match(range.stdout, /log=three$/m);
    assert.doesNotMatch(range.stdout, /untracked=seen|a=uncommitted/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('the review runs codex review against the base, and only a clean run counts as recovered', () => {
  assert.deepEqual(reviewArgs('5c6de848'), ['review', '--base', '5c6de848']);
  const log =
    recoveredEntry({ ts: '2026-10-04T00:00:00Z', base: 'aaa', head: 'bbb', exit: 0 }) +
    recoveredEntry({ ts: '2026-10-04T00:10:00Z', base: 'ccc', head: 'ddd', exit: 1 });
  assert.deepEqual(parseRecovered(log), [{ base: 'aaa', head: 'bbb' }]);
});

test('an absent review covered by a recovered range no longer counts', () => {
  // History: base -> c1 -> c2 (head); c0 is older than base.
  const history = { c0: ['c0'], base: ['c0', 'base'], c1: ['c0', 'base', 'c1'], c2: ['c0', 'base', 'c1', 'c2'] };
  const isAncestor = (sha, of) => history[of]?.includes(sha) ?? false;
  const covered = coveredBy([{ base: 'base', head: 'c2' }], isAncestor);
  assert.equal(covered('c1'), true);
  assert.equal(covered('c2'), true);
  assert.equal(covered('c0'), false);
  const absent = ['2026-10-03T22:00:00Z c1 review Codex ASSENTE: x', '2026-10-03T22:00:00Z c0 review Codex ASSENTE: x'].join('\n');
  assert.equal(absentReviews(absent, 0, covered), 1);
  assert.equal(absentReviews(absent, 0), 2);
});

test('a review killed by a signal fails and is logged with a number', (t) => {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'review-kill-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  for (const name of ['one', 'two']) git('commit', '-q', '--allow-empty', '-m', name);
  const fake = path.join(repo, 'fake.sh');
  writeFileSync(fake, '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 });
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'review.mjs');
  const run = spawnSync(process.execPath, [script, '--commit', 'HEAD'], { cwd: repo, encoding: 'utf8', env: { ...process.env, HARNESS_CODEX_BIN: fake } });
  assert.equal(run.status, 128, run.stderr);
  assert.match(readFileSync(path.join(repo, '.git/codex-review-recovered.log'), 'utf8'), / exit 128\n$/);
});
