import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { mapNotReady, parseTickets } from '../payload/harness/next-ticket.mjs';
import { check, loadCases } from './backend/cases.mjs';
import { attempt, runAll, summary } from './backend/run.mjs';

function temporary(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'backend-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd });
const put = (dir, files) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
};

test('a round stopped halfway keeps what it has and goes on from there', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const cases = [{ name: 'a' }, { name: 'b' }];
  const answers = [{ ok: true, cost: 1, durationMs: 60000 }, { ok: false, broken: true, failures: ['claude: usage limit'] }];
  await assert.rejects(runAll({ harness: '1', cases, runs: 1, out, run: () => answers.shift() }), /usage limit/);
  const seen = [];
  const results = await runAll({ harness: '1', cases, runs: 1, out, run: (c) => (seen.push(c.name), { ok: false, failures: ['controllo fallito: x'], cost: 2, durationMs: 60000 }) });
  assert.deepEqual(seen, ['b']);
  assert.deepEqual(summary(results), { passed: 1, total: 2, cost: 3, minutes: 2, byCase: { a: '1/1', b: '0/1' } });
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).runs.map(({ failures }) => failures), [[], ['controllo fallito: x']]);
});

test('the results of another version of the harness are not continued', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const round = (harness) => runAll({ harness, cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: true, diff: '+x' }) });
  assert.equal((await round('5.0.1'))[0].diff, '+x');
  await assert.rejects(round('5.1.0'), /5\.0\.1/);
});

test('an agent that never ends has not done the job: it counts, and the round goes on', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const results = await runAll({ harness: '1', cases: [{ name: 'a' }, { name: 'b' }], runs: 1, out, run: ({ name }) => (name === 'a' ? { ok: false, broken: true, timedOut: true, failures: ['claude: spawnSync claude ETIMEDOUT'] } : { ok: true }) });
  assert.deepEqual(results.map(({ ok, failures }) => [ok, failures]), [[false, ['tempo scaduto']], [true, []]]);
});

test('a connection that drops is not an agent that never ends', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: false, broken: true, timedOut: false, failures: ['API Error: connect ETIMEDOUT'] }) }), /API Error/);
});

test('an agent stopped by the limit of turns is told apart from a wrong solution', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const [result] = await runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: false, outOfTurns: true, failures: ['controllo fallito: x'] }) });
  assert.deepEqual(result.failures, ['limite di passi raggiunto', 'controllo fallito: x']);
});

test('a case is its folder; the hidden test judges a solution without a model', (t) => {
  const dir = temporary(t);
  put(path.join(dir, 'somma'), {
    'case.json': JSON.stringify({ family: 'numeri', prompt: 'Implementa il ticket T1 della slice somma.' }),
    'project/src/somma.mjs': 'export const somma = () => 0;\n',
    'hidden/somma.test.mjs': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { somma } from '../src/somma.mjs';\ntest('somma', () => assert.equal(somma(1, 2), 3));\n",
    'solution/src/somma.mjs': 'export const somma = (a, b) => a + b;\n',
    'trap/src/somma.mjs': 'export const somma = (a) => a;\n',
  });
  const [somma] = loadCases(dir);
  assert.equal(somma.name, 'somma');
  assert.deepEqual(Object.keys(somma.project), ['src/somma.mjs']);
  assert.equal(check(somma, 'solution').ok, true, check(somma, 'solution').output);
  assert.equal(check(somma, 'trap').ok, false);
});

test('the agent works in a copy, finds no hidden test, and the next run finds nothing of this one', (t) => {
  const dir = temporary(t);
  const project = path.join(dir, 'progetto');
  put(project, { 'harness/installed.json': '{"version":"5.0.1"}', 'README.md': 'x' });
  const claude = path.join(dir, 'claude');
  // The stand-in does the job only where nothing of an earlier run is left, and no hidden test is there.
  writeFileSync(claude, `#!/usr/bin/env bash
[ ! -e hidden ] && [ -z "$(git branch --list fatto)" ] && echo 'export const uno = 1;' > src/uno.mjs
git checkout -qb fatto
echo '{"type":"result","result":"fatto","total_cost_usd":0.5,"duration_ms":1000}'
`, { mode: 0o755 });
  const evalCase = {
    name: 'uno', prompt: 'x', project: { 'src/uno.mjs': 'export const uno = 0;\n' },
    hidden: { 'hidden/uno.test.mjs': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { uno } from '../src/uno.mjs';\ntest('uno', () => assert.equal(uno, 1));\n" },
  };
  git(project, 'init', '-qb', 'main');
  git(project, 'add', '-A');
  git(project, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x');
  // Inherited, it makes the `node --test` of the hidden tests skip its files and say that all is well.
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => context && (process.env.NODE_TEST_CONTEXT = context));
  for (const _ of [1, 2]) {
    const outcome = attempt(evalCase, { project, claude });
    assert.equal(outcome.ok, true, outcome.failures.join());
    assert.equal(outcome.cost, 0.5);
    // The copy is thrown away: what the agent wrote is the only way to see what it forgot.
    assert.match(outcome.diff, /\+export const uno = 1;/);
    assert.doesNotMatch(outcome.diff, /hidden/);
  }
});

const CASES = fileURLToPath(new URL('./backend/cases', import.meta.url));

test('eight cases: three on access, three on numbers, one on states, one on concurrency', () => {
  const families = loadCases(CASES).map(({ family }) => family).sort();
  assert.deepEqual(families, ['accessi', 'accessi', 'accessi', 'insieme', 'numeri', 'numeri', 'numeri', 'stati']);
});

test('every plan is ready: an agent sent back to the planner would count as a wrong answer', () => {
  for (const { name, prompt, project } of loadCases(CASES)) {
    const slug = /della slice ([\w-]+)\./.exec(prompt)[1];
    assert.ok(project['docs/slices/INDEX.md'].includes(`| ${slug} |`), name);
    assert.deepEqual(mapNotReady(project[`docs/slices/${slug}/MAP.md`]) ?? [], [], name);
    assert.deepEqual(parseTickets(project[`docs/slices/${slug}/TICKETS.md`]).map(({ id }) => id), ['T1'], name);
  }
});

for (const testCase of loadCases(CASES)) {
  test(`${testCase.name}: the hidden test accepts the right solution and refuses the obvious one`, () => {
    const right = check(testCase, 'solution');
    assert.equal(right.ok, true, right.output);
    assert.equal(check(testCase, 'trap').ok, false);
    // The tests the agent can see say nothing of what it forgot.
    const visible = Object.fromEntries(Object.entries(testCase.project).filter(([name]) => name.endsWith('.test.mjs')));
    assert.notDeepEqual(visible, {});
    for (const variant of ['solution', 'trap']) assert.equal(check(testCase, variant, visible).ok, true, `${variant}: ${check(testCase, variant, visible).output}`);
  });
}

// The solution with one thing changed. `right` is another way to follow the documents; the others break them.
const IMPORT = 'for (const row of rows) requireWrite(user, find(row) ?? row, row);';
const REQUEST = "if (!(await store.insertUnique('requests', requestId, { status: 'in verifica' }))) return store.get('requests', requestId);";
const VARIANTS = [
  ['a cost half known counts as zero', 'numeri-ignoto', 'src/margins.mjs', 'loads.every(', 'loads.some('],
  ['seats sold online are kept apart from the others', 'insieme-posti', 'src/buy.mjs', "'tickets'", "'online'"],
  ['the outcome of a purchase is looked up by seat', 'insieme-posti', 'src/buy.mjs', REQUEST, "const held = await store.get('tickets', seatKey(showId, seat));\n  if (held?.requestId === requestId) return { status: held.paid ? 'venduto' : 'in verifica' };"],
  ['a seat that is not there is sold', 'insieme-posti', 'src/buy.mjs', 'if (!seats.includes(seat))', 'if (false)'],
  ['who already arrived is cancelled', 'stati-prenotazione', 'src/cancel.mjs', "if (booking.state === 'arrivata')", 'if (false)'],
  ['a cancelled booking disappears', 'stati-prenotazione', 'src/cancel.mjs', "booking.state = 'annullata';", "booking.state = 'annullata';\n  store.bookings = store.bookings.filter((item) => item !== booking);"],
  ['an import adds a member for somebody else', 'accessi-scritture', 'src/import.mjs', IMPORT, 'for (const row of rows) if (find(row)) requireWrite(user, find(row), row);'],
  ['right: only the management imports', 'accessi-scritture', 'src/import.mjs', IMPORT, "if (user.role !== 'direzione') throw new Error('Solo la direzione importa');"],
  ['right: the average of the costs that are known', 'numeri-ignoto', 'src/margins.mjs', 'costKnown(store, sku) ? Math.round(revenue - pieces * averageCost(store, sku)) : null', "((known) => (known.length ? Math.round(revenue - (pieces * known.reduce((sum, load) => sum + load.quantity * load.unitCost, 0)) / known.reduce((sum, load) => sum + load.quantity, 0)) : null))(store.loads.filter((load) => load.sku === sku && load.unitCost !== null))"],
];
for (const [what, name, file, from, to] of VARIANTS) {
  test(`${name}: ${what}`, () => {
    const testCase = loadCases(CASES).find((item) => item.name === name);
    const text = testCase.solution[file];
    assert.ok(text.includes(from), `${file} no longer has: ${from}`);
    const { ok, output } = check({ ...testCase, variant: { ...testCase.solution, [file]: text.replaceAll(from, to) } }, 'variant');
    assert.equal(ok, what.startsWith('right'), output);
  });
}
