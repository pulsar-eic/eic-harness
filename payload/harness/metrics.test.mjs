import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  absentReviews,
  afterPass,
  causeOf,
  collect,
  guardBlocks,
  measure,
  parseLog,
  parseReceipts,
  parseRules,
  planHealth,
  report,
  ruleFirings,
  ticketOf,
  ticketStats,
  verdictShare,
} from './metrics.mjs';

const log = (rows) => rows.map((row) => row.join('\x1f')).join('\n');

test('a ticket is "(slug ID)" at the end of the subject, or a program-wide id', () => {
  assert.deepEqual(ticketOf('fix(design-system): anello (tabs-anello-focus T1)'), {
    slug: 'tabs-anello-focus',
    key: 'tabs-anello-focus T1',
  });
  assert.equal(ticketOf('feat(web): other (billing-v2 V2-14)').key, 'billing-v2 V2-14');
  assert.deepEqual(ticketOf('fix(web): V2-14 GD-214 intestazione'), { slug: null, key: 'V2-14' });
  assert.equal(ticketOf('fix(web): T5 senza slug'), null);
  assert.equal(ticketOf('chore: pulizia'), null);
  assert.equal(ticketOf('feat(web): login (login T1) (#12)').key, 'login T1', 'a squash merge adds the number of its pull request');
  assert.equal(ticketOf('feat(web): login (login T1) (bozza)'), null);
});

test('the first non-docs commit implements the ticket, every later one is rework', () => {
  // git log order: newest first.
  const commits = parseLog(
    log([
      ['c4', '2026-10-03T12:00:00Z', 'fix(api): remediation Codex (slice-a T1)'],
      ['c3', '2026-10-03T11:00:00Z', 'docs(slices): note (slice-a T1)'],
      ['c2', '2026-10-03T10:00:00Z', 'feat(api): nuovo (slice-a T1)'],
      ['c1', '2026-10-02T10:00:00Z', 'feat(api): altro (slice-a T2)'],
    ]),
  );
  const stats = ticketStats(commits);
  const t1 = stats.find((t) => t.key === 'slice-a T1');
  assert.equal(t1.commits, 2);
  assert.equal(t1.remediations, 1);
  assert.equal(t1.first, '2026-10-03T10:00:00Z');
  assert.equal(stats.find((t) => t.key === 'slice-a T2').commits, 1);
});

test('absent reviews count distinct commits inside the window', () => {
  const text = [
    '2026-09-01T00:00:00Z aaa review Codex ASSENTE: old',
    '2026-10-01T00:00:00Z bbb review Codex ASSENTE: task exit 1',
    '2026-10-01T00:05:00Z bbb review Codex ASSENTE: breaker open',
    '2026-10-02T00:00:00Z ccc review Codex ASSENTE: breaker open',
  ].join('\n');
  assert.equal(absentReviews(text, Date.parse('2026-09-15T00:00:00Z')), 2);
});

test('guard decisions group by rule, not by path', () => {
  const text = [
    { ts: '2026-10-01T00:00:00Z', reason: 'test disattivato o isolato in a/x.test.ts' },
    { ts: '2026-10-01T00:00:00Z', reason: 'test disattivato o isolato in b/y.test.ts' },
    { ts: '2026-10-01T00:00:00Z', decision: 'ask', reason: 'git push pubblica sul remote: ok?' },
    { ts: '2026-08-01T00:00:00Z', reason: 'fuori finestra' },
  ]
    .map((entry) => JSON.stringify(entry))
    .concat('not json')
    .join('\n');
  const blocks = guardBlocks(text, Date.parse('2026-09-15T00:00:00Z'));
  assert.equal(blocks.total, 3);
  assert.deepEqual(blocks.reasons[0], ['deny test disattivato o isolato', 2]);
  assert.deepEqual(blocks.reasons[1], ['ask git push pubblica sul remote', 1]);
});

test('intent survival and map rework after the first ticket', () => {
  const tickets = ticketStats(
    parseLog(
      log([
        ['c2', '2026-10-03T10:00:00Z', 'fix(api): bis (slice-a T2)'],
        ['c1', '2026-10-02T10:00:00Z', 'feat(api): uno (slice-a T1)'],
      ]),
    ),
  );
  const plan = planHealth({
    tickets,
    intents: [{ slug: 'slice-a' }, { slug: 'slice-b' }],
    mapCommits: (slug) =>
      slug === 'slice-a'
        ? ['2026-10-03T12:00:00Z', '2026-10-02T11:00:00Z', '2026-10-01T09:00:00Z']
        : [],
  });
  assert.deepEqual(plan, { intents: 2, survived: 1, rework: [{ slug: 'slice-a', count: 2 }] });
  const text = report({
    commits: [],
    sinceIso: '2026-09-03T00:00:00Z',
    mapAddedAt: () => null,
    absent: 0,
    blocks: { total: 0, reasons: [] },
  });
  assert.match(text, /Intent: 0 · arrivati al build 0 \(-\)/);
  assert.match(text, /Mappa riscritta dopo il primo ticket: nessuna/);
});

test('the report shows one-pass share, untagged code and slice lead time', () => {
  const commits = parseLog(
    log([
      ['c3', '2026-10-03T10:00:00Z', 'fix(api): bis (slice-a T1)'],
      ['c2', '2026-10-02T10:00:00Z', 'feat(api): uno (slice-a T1)'],
      ['c1', '2026-10-02T09:00:00Z', 'feat(api): due (slice-a T2)'],
      ['c0', '2026-10-01T09:00:00Z', 'fix(web): senza ticket'],
    ]),
  );
  const text = report({
    commits,
    sinceIso: '2026-09-03T00:00:00Z',
    mapAddedAt: (slug) => (slug === 'slice-a' ? '2026-10-01T09:00:00Z' : null),
    absent: 1,
    blocks: { total: 0, reasons: [] },
  });
  assert.match(text, /Ticket: 2 · un solo commit 1 \(50%\) · commit successivi al primo 1/);
  assert.doesNotMatch(text, /primo passaggio/);
  assert.match(text, /slice-a T1: 2 commit/);
  assert.match(text, /Commit di codice senza ticket: 1\/4 \(25%\)/);
  assert.match(text, /slice-a: 1\.0 g/);
  assert.match(text, /Review Codex assenti: 1 commit/);
});

const RULES = [
  '| id | regola | file | origine | imposta da | rivedere entro |',
  '|---|---|---|---|---|---|',
  '| R1 | Scaduta | CLAUDE.md | non nota | nessuno | 01/10/2026 |',
  '| R2 | In corso | CLAUDE.md | non nota | `hook:typecheck-gate` | 09/01/2027 |',
].join('\n');
const NOW = Date.parse('2026-10-11T12:00:00Z');

test('rulesOverdue counts the rules whose review date is past', () => {
  const rules = parseRules(RULES);
  assert.deepEqual(rules.map((r) => r.id), ['R1', 'R2']);
  const values = measure({ commits: [], absent: 0, blocks: { total: 0, reasons: [] }, rules, nowMs: NOW }).values;
  assert.equal(values.rulesOverdue, 1);
});

test('a rule enforced by a hook reports how often the hook fired', () => {
  const log = [
    { ts: '2026-10-10T10:00:00Z', hook: 'typecheck-gate', decision: 'block', reason: 'x' },
    { ts: '2026-10-10T11:00:00Z', hook: 'typecheck-gate', decision: 'block', reason: 'y' },
    { ts: '2026-10-10T12:00:00Z', hook: 'typecheck-gate', decision: 'released', reason: 'z' },
    { ts: '2026-10-10T12:00:00Z', hook: 'evidence-gate', decision: 'block', reason: 'w' },
  ]
    .map((entry) => JSON.stringify(entry))
    .join('\n');
  assert.deepEqual(ruleFirings(parseRules(RULES), log, NOW - 90 * 86400000), [
    { id: 'R2', hook: 'typecheck-gate', count: 2 },
  ]);
});

test('guardBlocks counts deny, ask and block, not the stop gates telemetry', () => {
  const log = ['deny', 'ask', 'block', 'released', 'error', 'uncovered', undefined]
    .map((decision) => JSON.stringify({ ts: '2026-10-10T10:00:00Z', decision, reason: 'r' }))
    .join('\n');
  assert.equal(guardBlocks(log, 0).total, 4);
});

test('the report prints rulesOverdue and the hook firings', () => {
  const text = report({
    commits: [],
    sinceIso: '2026-09-11T00:00:00Z',
    mapAddedAt: () => null,
    absent: 0,
    blocks: { total: 0, reasons: [] },
    rules: parseRules(RULES),
    firings: [{ id: 'R2', hook: 'typecheck-gate', count: 2 }],
    nowMs: NOW,
  });
  assert.match(text, /rulesOverdue 1/);
  assert.match(text, /R2 hook:typecheck-gate scattata 2 volte/);
});

function repo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'metrics-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  git(['init', '-qb', 'main']);
  const commit = (daysAgo, subject) => {
    const date = new Date(Date.now() - daysAgo * 86400000).toISOString();
    git(['add', '-A']);
    git(['commit', '-q', '--allow-empty', '-m', subject], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  };
  return { root, git, commit };
}

test('a fix inside the window of a ticket built before it is rework, not a first pass', (t) => {
  const { root, commit } = repo(t);
  commit(30, 'feat: vecchio (old T1)');
  commit(20, 'feat: login (login T1)');
  commit(2, 'fix: login (login T1)');
  commit(1, 'feat: pagamenti (pay T1)');
  const data = collect(root, 14);
  const { tickets, values } = measure(data);
  assert.deepEqual(tickets.map(({ key, commits }) => [key, commits]), [['login T1', 2], ['pay T1', 1]]);
  assert.equal(values.onePassShare, 0.5);
  assert.match(report(data), /Ticket: 2 · un solo commit 1 \(50%\) · commit successivi al primo 1/);
});

test('a repository without commits has empty numbers', (t) => {
  const { root } = repo(t);
  assert.deepEqual(measure(collect(root, 14)).values, { onePassShare: null, untaggedShare: null, absentReviews: 0, repeatedDeny: 0, rulesOverdue: 0 });
  for (const name of ['metrics', 'watch']) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(`./${name}.mjs`, import.meta.url))], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
});

test('where a shallow clone was cut nothing was added', (t) => {
  const { root, commit } = repo(t);
  mkdirSync(path.join(root, 'docs/slices/login'), { recursive: true });
  for (const name of ['intent.md', 'MAP.md']) writeFileSync(path.join(root, 'docs/slices/login', name), 'x');
  commit(300, 'docs: mappa');
  commit(2, 'chore: altro');
  mkdirSync(path.join(root, 'docs/slices/pay'));
  writeFileSync(path.join(root, 'docs/slices/pay/intent.md'), 'x');
  commit(1, 'feat: login (login T1)');
  const shallow = `${root}-corto`;
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  execFileSync('git', ['clone', '-q', '--depth', '2', `file://${root}`, shallow]);
  const data = collect(shallow, 14);
  assert.deepEqual(data.intents, [{ slug: 'pay' }]);
  assert.equal(data.mapAddedAt('login'), null);
  assert.deepEqual(data.mapCommits('login'), []);
  assert.ok(collect(root, 14).mapAddedAt('login'));
});

const receipt = (key, head, verdict, checks = []) => JSON.stringify({ ts: '2026-10-05T00:00:00Z', head, key, verdict, line: '', evidence: { checks } });

test('a fix after the first PASS is a remedy of the review or a defect found later', () => {
  const history = parseLog(log([
    ['c5', '2026-10-06T00:00:00Z', 'fix(api): terzo (s T1)'],
    ['c4', '2026-10-05T12:00:00Z', 'fix(api): rimedio (s T1)'],
    ['c3', '2026-10-05T11:00:00Z', 'fix(api): rimedio (s T2)'],
    ['c2', '2026-10-05T10:00:00Z', 'feat(api): due (s T2)'],
    ['c1', '2026-10-05T09:00:00Z', 'feat(api): uno (s T1)'],
  ]));
  const receipts = parseReceipts([receipt('s T1', 'c1', 'PASS'), 'rotta', receipt('s T2', 'c2', 'PASS'), receipt('s T1', 'c5', 'PASS')].join('\n'));
  // T1 has both: a ticket counts once, for the worse of the two.
  assert.deepEqual(afterPass({ history, receipts, reviewFixes: new Set(['c3', 'c4']), sinceMs: 0 }), { passed: 2, review: 1, later: 1 });
});

test('a fix written before the PASS and merged after it is not a late one', () => {
  const history = parseLog(log([
    ['c3', '2026-10-06T00:00:00Z', 'feat(api): unione'],
    ['c2', '2026-10-04T00:00:00Z', 'fix(api): in parallelo (s T1)'],
    ['c1', '2026-10-04T12:00:00Z', 'feat(api): uno (s T1)'],
  ]));
  assert.deepEqual(afterPass({ history, receipts: parseReceipts(receipt('s T1', 'c1', 'PASS')), reviewFixes: new Set(), sinceMs: 0 }), { passed: 1, review: 0, later: 0 });
});

test('a fix before the first PASS, or a PASS on a commit that is gone, is not counted', () => {
  const history = parseLog(log([['c2', '2026-10-05T10:00:00Z', 'fix(api): due (s T1)'], ['c1', '2026-10-05T09:00:00Z', 'feat(api): uno (s T1)']]));
  const count = (...lines) => afterPass({ history, receipts: parseReceipts(lines.join('\n')), reviewFixes: new Set(), sinceMs: 0 });
  assert.deepEqual(count(receipt('s T1', 'c2', 'PASS')), { passed: 1, review: 0, later: 0 });
  assert.deepEqual(count(receipt('s T1', 'zz', 'PASS')), { passed: 0, review: 0, later: 0 });
  assert.deepEqual(count(receipt('s T1', 'c1', 'FAIL')), { passed: 0, review: 0, later: 0 });
});

test('the first PASS counts even when it is older than the window: a new one after the fix hides nothing', () => {
  const history = parseLog(log([
    ['c3', '2026-10-20T00:00:00Z', 'fix(api): tardi (s T1)'],
    ['c2', '2026-10-02T00:00:00Z', 'fix(api): allora (s T2)'],
    ['c1', '2026-10-01T00:00:00Z', 'feat(api): uno (s T1)'],
  ]));
  const at = (day, key, head) => JSON.stringify({ ts: `2026-10-${day}T01:00:00Z`, head, key, verdict: 'PASS' });
  const count = (...lines) => afterPass({ history, receipts: parseReceipts(lines.join('\n')), reviewFixes: new Set(), sinceMs: Date.parse('2026-10-10T00:00:00Z') });
  assert.deepEqual(count(at('01', 's T1', 'c1'), at('21', 's T1', 'c3')), { passed: 1, review: 0, later: 1 });
  assert.deepEqual(count(at('01', 's T1', 'c1')), { passed: 1, review: 0, later: 1 });
  // Passed and corrected before the window: not of this period.
  assert.deepEqual(count(at('01', 's T2', 'c1')), { passed: 0, review: 0, later: 0 });
});

test('verdicts without a result are grouped by the rule that stopped them', () => {
  const stopped = (reason) => [{ agent: 'security-reviewer', verdict: 'PASS' }, { agent: 'verifier', verdict: 'NOT CHECKED', reason }];
  const receipts = parseReceipts([
    receipt('s T1', 'a', 'NOT CHECKED', stopped('Prova fallita: npm test: x')),
    receipt('s T2', 'b', 'NOT CHECKED', stopped('Prova fallita: npm run a: y')),
    receipt('s T4', 'd', 'NOT CHECKED'),
    receipt('s T3', 'c', 'PASS'),
  ].join('\n'));
  assert.deepEqual(verdictShare(receipts, 0), { total: 4, notChecked: 3, reasons: [['Prova fallita', 2], ['senza motivo', 1]] });
  // A receipt written badly is one without a reason, not the end of the report.
  const odd = [[null], 'x', [{ verdict: 'NOT CHECKED', reason: 3 }]].map((checks) => ({ ts: '2026-10-05T00:00:00Z', verdict: 'NOT CHECKED', evidence: { checks } }));
  assert.deepEqual(verdictShare(odd, 0).reasons, [['senza motivo', 2], ['3', 1]]);
  assert.deepEqual(verdictShare(receipts, Date.parse('2026-10-06T00:00:00Z')), { total: 0, notChecked: 0, reasons: [] });
});

test('the cause is one of the five words, on its own line', () => {
  assert.equal(causeOf('Rischio: x\nCausa: Numeri\n'), 'numeri');
  assert.equal(causeOf('Causa: accessi, la ricerca'), 'accessi');
  assert.equal(causeOf('Causa: boh'), null);
  // The list pasted as it is says nothing.
  assert.equal(causeOf('Causa: accessi | numeri | stati | insieme | altro'), null);
  assert.equal(causeOf('la causa: numeri'), null);
});

test('without receipts the new numbers are a dash, not zero per cent', () => {
  const text = report({ commits: [], sinceIso: '2026-09-03T00:00:00Z', mapAddedAt: () => null, absent: 0, blocks: { total: 0, reasons: [] } });
  assert.match(text, /^Corretti dopo il PASS: -$/m);
  assert.match(text, /^Verifiche senza esito: -$/m);
  assert.match(text, /^Cause dei fix: -$/m);
});

test('the numbers after the PASS come from the log, the receipts and the errors of the repository', (t) => {
  const { root, git, commit } = repo(t);
  commit(5, 'feat: uno (s T1)');
  const first = git(['rev-parse', 'HEAD']).trim();
  commit(4, 'feat: due (s T2)');
  const second = git(['rev-parse', 'HEAD']).trim();
  commit(3, 'fix: rimedio (s T2)\n\nRischio: x\nCausa: accessi');
  const remedy = git(['rev-parse', '--short', 'HEAD']).trim();
  commit(2, 'fix: dopo (s T1)');
  commit(1, 'fix: senza ticket\n\nCausa: numeri');
  // Only a fix of a dati or api ticket was asked for its cause.
  commit(1, 'fix: bottone (s T3)');
  mkdirSync(path.join(root, 'docs/slices/s'), { recursive: true });
  writeFileSync(path.join(root, 'docs/slices/s/TICKETS.md'), '## T1 — uno\nTipo: dati\n\n## T2 — due\nTipo: api\n\n## T3 — tre\nTipo: web\n');
  const line = (key, head, verdict, checks) => JSON.stringify({ ts: new Date(Date.now() - 3.5 * 86_400_000).toISOString(), head, key, verdict, evidence: { checks } });
  writeFileSync(path.join(root, '.git/harness-verifier.log'), [line('s T1', first, 'PASS'), line('s T2', second, 'PASS'), line('s T2', second, 'NOT CHECKED', [{ verdict: 'NOT CHECKED', reason: 'Prova fallita: x' }])].join('\n'));
  writeFileSync(path.join(root, '.git/harness-errors.jsonl'), `${JSON.stringify({ kind: 'found', id: 'a', source: 'codex', text: 'x' })}\n${JSON.stringify({ kind: 'fixed', id: 'a', fix: remedy })}\n${JSON.stringify({ kind: 'found', id: 'b', source: 'codex', text: 'y' })}\n${JSON.stringify({ kind: 'fixed', id: 'b', fix: 'sparito' })}\n`);
  const text = report(collect(root, 14));
  assert.match(text, /^Corretti dopo il PASS: 1\/2 \(50%\) · altri 1 solo per la review$/m);
  assert.match(text, /^Verifiche senza esito: 1\/3 \(33%\)\n  1 Prova fallita$/m);
  assert.match(text, /^Cause dei fix: accessi 1 · senza causa 1$/m);
});
