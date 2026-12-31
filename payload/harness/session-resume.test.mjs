import assert from 'node:assert/strict';
import { test } from 'node:test';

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
