import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worktree.sh');

// `clean` removes only worktrees that cannot lose anything: no changes, nothing outside main,
// no process working in them. Without --yes it only reports.
test('clean: only a clean worktree already in main goes, and only with --yes', () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'wt-clean-'));
  const main = path.join(base, 'repo');
  mkdirSync(path.join(main, 'harness'), { recursive: true });
  const git = (cwd, ...args) =>
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    });
  try {
    copyFileSync(script, path.join(main, 'harness/worktree.sh'));
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'init');
    const add = (name, ...extra) => {
      const dir = path.join(base, name);
      git(main, 'worktree', 'add', '-q', ...extra, dir);
      return dir;
    };
    const merged = add('merged', '-b', 'merged');
    const ahead = add('ahead', '-b', 'ahead');
    writeFileSync(path.join(ahead, 'a.ts'), 'x');
    git(ahead, 'add', 'a.ts');
    git(ahead, 'commit', '-qm', 'not in main');
    const dirty = add('dirty', '-b', 'dirty');
    writeFileSync(path.join(dirty, 'wip.ts'), 'x');
    const detached = add('detached', '--detach');

    const run = (...args) =>
      spawnSync(path.join(main, 'harness/worktree.sh'), ['clean', ...args], {
        cwd: main,
        encoding: 'utf8',
      });

    const report = run();
    assert.equal(report.status, 0, report.stderr);
    assert.match(report.stdout, /RIMUOVIBILE\s+.*merged/);
    assert.match(report.stdout, /RIMUOVIBILE\s+.*detached/);
    assert.match(report.stdout, /TENUTO\s+.*ahead.*1 commit non in main/);
    assert.match(report.stdout, /TENUTO\s+.*dirty.*1 file modificati/);
    assert.ok(existsSync(merged), 'without --yes nothing is removed');

    const applied = run('--yes');
    assert.equal(applied.status, 0, applied.stderr);
    assert.equal(existsSync(merged), false);
    assert.equal(existsSync(detached), false);
    assert.ok(existsSync(ahead) && existsSync(dirty));
    assert.notEqual(git(main, 'rev-parse', '--verify', '--quiet', 'refs/heads/merged').status, 0);
    assert.equal(git(main, 'rev-parse', '--verify', '--quiet', 'refs/heads/ahead').status, 0);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
