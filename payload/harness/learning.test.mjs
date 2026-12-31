import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, hints, retrospective, compare, shared } from './learning.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('linked worktrees share only catalog advice, without changing the verifier log', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'napkin-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd },
    );
  git('init', '-qb', 'wt/demo');
  git('commit', '--allow-empty', '-qm', 'init');
  git('worktree', 'add', '-q', '-b', 'wt/other', 'other');
  const log = path.join(cwd, '.git', 'harness-verifier.log');
  const rows = [...recover(1), ...recover(2)].join('\n');
  writeFileSync(log, rows);
  const other = shared(path.join(cwd, 'other'));
  assert.deepEqual(other, shared(cwd));
  assert.match(hints(other, 'T1'), /__tests__/);
  assert.equal(readFileSync(log, 'utf8'), rows);
});

const pass = {
  agent: 'verifier',
  model: 'claude-sonnet-test',
  proof: 'a'.repeat(64),
  verdict: 'PASS',
};
function entry(n, reason, head = 'a'.repeat(40)) {
  const verdict = reason ? 'NOT CHECKED' : 'PASS';
  return JSON.stringify({
    key: 'demo T' + n,
    head,
    verdict,
    evidence: { level: 'ordinary', checks: [reason ? { reason, verdict } : pass] },
  });
}
const miss = 'Nessun test trovato pnpm test src/private.spec.ts';
const recover = (n) => [entry(n, miss), entry(n)];

test('shared baseline counts retries separately and never infers a fix across revisions', () => {
  const reason = 'Test senza riepilogo positivo completo';
  const rows = [
    entry(1, reason),
    entry(1, reason),
    entry(1),
    entry(2, reason),
    entry(2, null, 'b'.repeat(40)),
  ];
  const items = analyze(rows.join('\n'));
  assert.match(
    retrospective(items, 'demo'),
    /2 ticket osservati, 0 PASS iniziali, 5 verifiche, 3 tentativi aggiuntivi/,
  );
  assert.match(retrospective(items, 'demo'), /recuperi sullo stesso HEAD 1/);
  assert.equal(hints(items, 'T1'), '');
});

test('same ticket retries and unverified recoveries cannot promote a tip', () => {
  for (const rows of [
    [...recover(1), ...recover(1)],
    [...recover(1), entry(2, miss)],
    [...recover(1), entry(2, miss), entry(2, null, 'b'.repeat(40))],
    [...recover(1), ...recover(2), entry(2, 'Permesso negato')],
  ]) {
    assert.equal(hints(analyze(rows.join('\n')), 'T1'), '');
  }
});

test('two verified recoveries give a hint, three trigger a proposal', () => {
  const rows = [...recover(1), ...recover(2)];
  const result = analyze(rows.join('\n'));
  assert.match(hints(result, 'T1'), /__tests__/);
  assert.equal(hints(result, 'altro'), '');
  assert.doesNotMatch(retrospective(result, 'demo'), /Proposta/);
  const review = retrospective(analyze([...rows, entry(3, miss)].join('\n')), 'demo');
  assert.match(review, /Proposta/);
  assert.doesNotMatch(review, /private/);
});

test('no text injection or advice from denials, invalid proof or corrupt lines', () => {
  const rows = [
    null,
    '{}',
    'bad',
    ...recover(1),
    entry(2, miss),
    entry(2).replace('a'.repeat(64), 'x'.repeat(64)),
    entry(3, 'Permesso negato SECRET'),
    entry(4, 'Permesso negato SECRET'),
  ];
  const result = analyze(rows.join('\n'));
  assert.equal(hints(result, 'T1'), '');
  assert.doesNotMatch(retrospective(result, 'demo'), /SECRET|Proposta/);
});

test('only compare complete cohorts at the same verification level', () => {
  const rows = Array.from({ length: 60 }, (_, i) => (i < 30 ? recover(i) : [entry(i)])).flat();
  assert.match(compare(analyze(rows.join('\n'))), /0\/30.*30\/30/);
  rows[0] = rows[0].replace('ordinary', 'deep');
  rows[1] = rows[1].replace('ordinary', 'deep');
  assert.match(compare(analyze(rows.join('\n'))), /ordinary · 59\/60/);
});
