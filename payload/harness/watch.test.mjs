import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { CONFIG_PATHS, evalsStale } from './evals.mjs';
import { breaches, draftIntent, evalsState, verdict, watch } from './watch.mjs';

const bands = [
  { metric: 'onePassShare', below: 0.6, title: 'Primo passaggio basso', hint: 'h1' },
  { metric: 'absentReviews', above: 3, title: 'Review assenti', hint: 'h2' },
];

test('inside every band nothing is written', () => {
  const files = new Map();
  const written = watch({
    values: { onePassShare: 0.8, absentReviews: 1 },
    bands,
    windowDays: 14,
    inbox: '/inbox',
    date: '2026-10-03',
    exists: (f) => files.has(f),
    write: (f, t) => files.set(f, t),
  });
  assert.deepEqual(written, []);
  assert.equal(breaches({ onePassShare: null }, bands).length, 0);
});

test('a breached band writes one draft intent with metric, value, band and evidence', () => {
  const files = new Map();
  const run = () =>
    watch({
      values: { onePassShare: 0.51, absentReviews: 5 },
      bands,
      windowDays: 14,
      inbox: '/inbox',
      date: '2026-10-03',
      evidence: { absentReviews: '5 commit in .git/codex-review-absent.log' },
      exists: (f) => files.has(f),
      write: (f, t) => files.set(f, t),
    });
  assert.deepEqual(run(), ['/inbox/2026-10-03-onePassShare.md', '/inbox/2026-10-03-absentReviews.md']);
  const intent = files.get('/inbox/2026-10-03-onePassShare.md');
  assert.match(intent, /^# Intent: Primo passaggio basso/);
  assert.match(intent, /`onePassShare` vale 51% negli ultimi 14 giorni, soglia sotto 60%/);
  assert.match(files.get('/inbox/2026-10-03-absentReviews.md'), /Prova: 5 commit/);
  assert.deepEqual(run(), [], 'same day: no duplicate drafts');
});

test('evals are stale without a run, after a red run, or after a configuration change', () => {
  assert.equal(evalsStale(null, []), 1);
  assert.equal(evalsStale({ commit: 'a', passed: 8, total: 9 }, []), 1);
  assert.equal(evalsStale({ commit: 'a', passed: 9, total: 9 }, []), 0);
  assert.equal(evalsStale({ commit: 'a', passed: 9, total: 9 }, ['CLAUDE.md']), 1);
  assert.equal(evalsStale({ commit: 'a', passed: 0, total: 0 }, []), 1);
  // Only configuration paths are diffed, so product code never makes evals stale.
  for (const file of ['CLAUDE.md', '.claude/skills/implementa/SKILL.md', 'harness/guard-hook.mjs']) {
    assert.ok(CONFIG_PATHS.some((p) => file === p || file.startsWith(p)), file);
  }
  assert.ok(!CONFIG_PATHS.some((p) => 'apps/api/src/main.ts'.startsWith(p)));
});

test('an untriaged draft from an earlier day blocks a new one for the same metric', () => {
  const files = new Map();
  const written = watch({
    values: { onePassShare: 0.4, absentReviews: 9 },
    bands,
    windowDays: 14,
    inbox: '/inbox',
    date: '2026-10-04',
    pending: ['README.md', '2026-10-03-absentReviews.md'],
    exists: (f) => files.has(f),
    write: (f, t) => files.set(f, t),
  });
  assert.deepEqual(written, ['/inbox/2026-10-04-onePassShare.md']);
});

test('the draft follows the intent template of the issue tracker', () => {
  const text = draftIntent({ ...bands[1], value: 4 }, { date: '2026-10-03', windowDays: 14 });
  for (const heading of ['## Problema', '## Esito voluto', '## Utenti e sistemi toccati', '## Vincoli', '## Domande aperte']) {
    assert.ok(text.includes(heading), heading);
  }
  assert.match(text, /Origine: anomalia \(harness:watch\)/);
});

test('the verdict never says all bands hold while one is breached under an old draft', () => {
  const pending = ['README.md', '2026-10-03-onePassShare.md', '2026-10-02-absentReviews.md', '2026-10-03-absentReviews.md', '2026-10-03-billing-todo.md'];
  const text = verdict({ values: { onePassShare: 0.19, absentReviews: 0 }, bands, written: [], pending });
  assert.match(text, /^harness:watch: fuori banda onePassShare 19%/);
  assert.match(text, /rientrate, scartabili: 2026-10-02-absentReviews\.md, 2026-10-03-absentReviews\.md$/);
  assert.doesNotMatch(text, /rispettate|billing/);
  assert.doesNotMatch(text, /\n/, 'the SessionStart hook keeps only the first line');
});

test('the verdict is green only inside every band, and an unmeasured metric recovers nothing', () => {
  const ok = { onePassShare: 0.8, absentReviews: 0 };
  assert.equal(verdict({ values: ok, bands, written: [], pending: [] }), 'harness:watch: tutte le bande rispettate');
  const unknown = verdict({ values: { ...ok, onePassShare: null }, bands, written: [], pending: ['2026-10-03-onePassShare.md'] });
  assert.doesNotMatch(unknown, /scartabili/);
});

test('a project that never ran the evals gets no draft about them', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'harness-watch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'evals/harness'), { recursive: true });
  assert.deepEqual(evalsState(root), { stale: null, evidence: null });
  writeFileSync(path.join(root, '.git/harness-evals.json'), JSON.stringify({ commit: 'a', passed: 1, total: 2 }));
  assert.equal(evalsState(root).stale, 1);
});

test('a project without the folder of the cases has no cases', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'harness-watch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  assert.deepEqual(evalsState(root), { stale: null, evidence: null });
});
