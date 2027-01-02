import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { addArgs, baseOf, targetOf } from './claude-worktree-hook.mjs';

const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), 'claude-worktree-hook.mjs');

test('the worktree goes where Claude would put it, on a branch from main', () => {
  assert.equal(targetOf({ name: 'feat' }, '/r'), '/r/.claude/worktrees/feat');
  assert.equal(targetOf({ name: 'a/b c' }, '/r'), '/r/.claude/worktrees/a-b-c');
  assert.equal(targetOf({ worktree_path: '/x/y', name: 'feat' }, '/r'), '/x/y');
  assert.equal(targetOf({}, '/r'), null);
  const target = '/r/.claude/worktrees/feat';
  assert.deepEqual(
    addArgs(target, {}, () => false),
    ['worktree', 'add', '-b', 'worktree-feat', target, 'main'],
  );
  assert.deepEqual(
    addArgs(target, {}, () => true),
    ['worktree', 'add', target, 'worktree-feat'],
  );
  assert.deepEqual(
    addArgs(target, { git_worktree_args: ['-b', 'other'] }, () => false).slice(2, 4),
    ['-b', 'other'],
  );
});

// End to end on a throwaway repository whose worktree.sh is a stub: the hook prints only the
// path, runs setup on it, and the remove hook keeps the branch.
test('create prints only the worktree path after setup; remove keeps the branch', () => {
  const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'claude-wt-')));
  const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'main');
    const commit = () => git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'i');
    commit();
    mkdirSync(path.join(repo, 'harness'));
    const stub = path.join(repo, 'harness/worktree.sh');
    writeFileSync(stub, '#!/bin/sh\necho "setup $2"\ntouch "$2/.setup-done"\n');
    chmodSync(stub, 0o755);
    const target = path.join(repo, '.claude/worktrees/feat');
    const call = (mode, input) =>
      spawnSync('node', [hook, mode], { input: JSON.stringify(input), encoding: 'utf8' });

    // The harness is installed but not committed: a worktree would be born without it.
    const early = call('create', { cwd: repo, name: 'feat' });
    assert.equal(early.status, 1);
    assert.match(early.stderr, /non contiene l'harness/);
    assert.equal(existsSync(target), false);
    assert.notEqual(git('rev-parse', '--verify', '--quiet', 'refs/heads/worktree-feat').status, 0);
    writeFileSync(path.join(repo, 'harness/project.mjs'), '');
    writeFileSync(path.join(repo, '.gitignore'), '.env\n');
    git('add', '.');
    commit();

    // The input Claude Code really sends: no path, only the name.
    const created = call('create', { cwd: repo, hook_event_name: 'WorktreeCreate', name: 'feat' });
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, `${target}\n`);
    assert.match(created.stderr, /setup /);
    assert.ok(existsSync(path.join(target, '.setup-done')));
    assert.equal(git('-C', target, 'branch', '--show-current').stdout.trim(), 'worktree-feat');

    const again = call('create', { cwd: repo, name: 'feat' });
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.stdout, `${target}\n`);

    rmSync(path.join(target, '.setup-done'));
    writeFileSync(path.join(target, '.env'), 'A=1');
    const kept = call('remove', { cwd: target, worktree_path: target });
    assert.equal(kept.status, 1);
    assert.match(kept.stderr, /\.env/);
    assert.ok(existsSync(path.join(target, '.env')));
    rmSync(path.join(target, '.env'));
    const removed = call('remove', { cwd: target, worktree_path: target });
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(existsSync(target), false);
    assert.equal(git('rev-parse', '--verify', '--quiet', 'refs/heads/worktree-feat').status, 0);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('without main the worktree starts from the default branch, or from the one checked out', (t) => {
  const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'claude-wt-base-')));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'trunk');
  git('commit', '-q', '--allow-empty', '-m', 'i');
  assert.equal(baseOf(repo), 'trunk');
  git('update-ref', 'refs/remotes/origin/develop', 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
  assert.equal(baseOf(repo), 'origin/develop');
  git('branch', 'develop');
  assert.equal(baseOf(repo), 'develop');
  git('branch', 'main');
  assert.equal(baseOf(repo), 'main');
});
