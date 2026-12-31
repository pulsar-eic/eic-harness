import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cloneLine, dailyWatch, inboxLine, sessionContext } from './session-resume.mjs';

test('the first session of the day runs harness:watch, later ones do not', () => {
  let runs = 0;
  const run = () => {
    runs += 1;
    return {
      status: 0,
      stdout: 'onePassShare: 77%\nevalsStale: 0\nharness:watch: tutte le bande rispettate\n',
    };
  };
  const first = dailyWatch({ today: '2026-10-04', lastRun: '2026-10-03', run });
  assert.equal(first.ran, true);
  assert.equal(first.ok, true);
  assert.deepEqual(first.lines, [
    'harness:watch di oggi: onePassShare: 77%, evalsStale: 0. harness:watch: tutte le bande rispettate',
  ]);
  assert.deepEqual(dailyWatch({ today: '2026-10-04', lastRun: '2026-10-04', run }), { ran: false, lines: [] });
  assert.equal(runs, 1);
});

test('a failing or timed-out watch is one warning line, never a broken session', () => {
  const timeout = dailyWatch({ today: 'd', lastRun: null, run: () => ({ error: new Error('spawnSync node ETIMEDOUT') }) });
  assert.deepEqual(timeout.lines, ["harness:watch non e' partito: spawnSync node ETIMEDOUT"]);
  // Not ok: no stamp, so the next session today tries again.
  assert.equal(timeout.ok, false);
  const failed = dailyWatch({ today: 'd', lastRun: null, run: () => ({ status: 1, stdout: 'x\ngit log: fatal' }) });
  assert.match(failed.lines[0], /non e' partito: git log: fatal/);
});

test('open draft intents are listed for triage; the README is not a draft', () => {
  assert.equal(inboxLine(['README.md']), null);
  assert.match(inboxLine(['README.md', '2026-10-03-absentReviews.md']), /\(1\): 2026-10-03-absentReviews\.md/);
});

const worktrees = [
  { path: '/repo', branch: 'trunk-a' },
  { path: '/wt/other', branch: 'feature-b' },
];

test('every session start names its root, its branch and the other worktrees', () => {
  const text = sessionContext({ source: 'startup', root: '/repo', branch: 'trunk-a', worktrees });
  assert.match(text, /Sessione radicata in \/repo, ramo trunk-a/);
  assert.match(text, /- \/wt\/other \(feature-b\)/);
  assert.doesNotMatch(text, /- \/repo /);
  assert.doesNotMatch(text, /compattazione/);
});

test('after a compaction the loop entry points come back too', () => {
  const text = sessionContext({
    source: 'compact',
    root: '/wt/other',
    branch: 'feature-b',
    worktrees,
  });
  assert.match(text, /ramo feature-b/);
  assert.match(text, /- \/repo \(trunk-a\)/);
  assert.match(text, /mem_current_project, mem_context/);
});

test('a clone without the programs says so, with the command for a worktree', () => {
  assert.match(cloneLine('/missing', false), /install\.sh/);
  assert.match(cloneLine('/missing', true), /worktree\.sh setup \/missing/);
});

const script = fileURLToPath(new URL('./session-resume.mjs', import.meta.url));
const context = (input) => {
  const run = spawnSync(process.execPath, [script], { cwd: tmpdir(), input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout).hookSpecificOutput.additionalContext;
};
function project(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'session-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'wt/demo');
  mkdirSync(path.join(root, 'harness/.tools/bin'), { recursive: true });
  writeFileSync(path.join(root, 'harness/.tools/bin/engram'), '');
  mkdirSync(path.join(root, 'docs/slices/demo'), { recursive: true });
  mkdirSync(path.join(root, 'src/deep'), { recursive: true });
  writeFileSync(path.join(root, 'harness.config.json'), '{"configured":true}');
  writeFileSync(path.join(root, 'docs/slices/demo/MAP.md'), 'Stato: pronta');
  writeFileSync(path.join(root, 'docs/slices/demo/TICKETS.md'), '## T1 — Uno\n');
  git('add', '-A');
  git('commit', '-qm', 'docs: piano');
  return { root, git };
}

test('a session that moved into a subfolder gets the context of its checkout', (t) => {
  const { root } = project(t);
  const deep = context({ source: 'compact', cwd: path.join(root, 'src/deep') });
  assert.equal(deep, context({ source: 'compact', cwd: root }));
  assert.doesNotMatch(deep, /install\.sh|avvia-progetto|Altri worktree/);
  assert.match(context(null), /Sessione radicata/);
});

test('open work that cannot be read does not hide where to resume', (t) => {
  const { root } = project(t);
  mkdirSync(path.join(root, '.git/harness-work'));
  writeFileSync(path.join(root, '.git/harness-work/s1.json'), JSON.stringify({ root: `${root}-gone`, since: '2026-01-01T00:00:00Z', armedAt: '2026-01-01T00:00:00Z', slug: 'demo', steps: [], questions: [], tickets: null }));
  const text = context({ source: 'compact', cwd: root, session_id: 's1' });
  assert.match(text, /non esiste più/);
  assert.match(text, /Candidato T1/);
});
