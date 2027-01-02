import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { mapNotReady, parseTickets } from '../payload/harness/next-ticket.mjs';
import { check, loadCases } from './backend/cases.mjs';
import { attempt, harnessId, lockOf, runAll, summary } from './backend/run.mjs';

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
  assert.deepEqual(summary(results), { passed: 1, total: 2, cost: 3, withoutCost: 0, minutes: 2, models: [], byCase: { a: '1/1', b: '0/1' } });
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).runs.map(({ failures }) => failures), [[], ['controllo fallito: x']]);
});

test('the results of another version of the harness are not continued', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const round = (harness) => runAll({ harness, cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: true, diff: '+x' }) });
  assert.equal((await round('5.0.1'))[0].diff, '+x');
  await assert.rejects(round('5.1.0'), /5\.0\.1/);
});

test('a case that was corrected is run again, the others are kept', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const seen = [];
  const round = (prompt) => runAll({ harness: '1', cases: [{ name: 'a', prompt }, { name: 'b' }], runs: 1, out, run: ({ name }) => (seen.push(name), { ok: true, cost: 1 }) });
  await round('uno');
  assert.equal((await round('due')).length, 2);
  assert.deepEqual(seen, ['a', 'b', 'a']);
  // Paid for: put the case back, and its answer is still there.
  assert.equal((await round('uno')).length, 2);
  assert.equal(seen.length, 3);
});

test('two rounds do not write the same file at once; one that was killed leaves no lock', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const round = (run) => runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run });
  await round(async () => {
    await assert.rejects(round(() => ({ ok: true })), /in uso/);
    return { ok: true };
  });
  // One file, whatever the way to write it.
  const other = (file, run) => runAll({ harness: '1', cases: [{ name: 'b' }], runs: 1, out: file, run });
  let refused = 0;
  await other(out, async () => {
    await assert.rejects(other(path.join(path.dirname(out), 'RESULTS.json'), () => ({ ok: true })), /in uso/);
    return { ok: Boolean((refused += 1)) };
  });
  assert.equal(refused, 1);
  const left = lockOf(out, 999999999);
  writeFileSync(left, '');
  assert.equal((await round(() => ({ ok: true }))).length, 1);
  assert.equal(existsSync(left), false);
});

test('an answer that could not be judged was paid for: it is kept apart, and the round stops', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const round = (run) => runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run });
  await assert.rejects(round(() => ({ ok: false, broken: true, failures: ['ENOTDIR'], cost: 1.5, answer: 'fatto', diff: '+x' })), /ENOTDIR/);
  const { runs, unjudged } = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual([runs, unjudged.map(({ case: name, cost, diff }) => [name, cost, diff])], [[], [['a', 1.5, '+x']]]);
  // Without a price it was done all the same.
  await assert.rejects(round(() => ({ ok: false, broken: true, failures: ['ENOTDIR'], cost: null, answer: 'fatto', diff: '+y' })), /ENOTDIR/);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).unjudged.length, 2);
  await assert.rejects(round(() => ({ ok: false, broken: true, failures: ['exit 1'], looked: ['Read:x'] })), /exit 1/);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).unjudged[2].looked, ['Read:x']);
  await assert.rejects(round(() => ({ ok: false, broken: true, failures: ['exit 1'], calls: ['Skill:x'], models: ['m'], durationMs: 7 })), /exit 1/);
  const { calls, models, durationMs } = JSON.parse(readFileSync(out, 'utf8')).unjudged[3];
  assert.deepEqual([calls, models, durationMs], [1, ['m'], 7]);
  assert.equal((await round(() => ({ ok: true }))).length, 1);
});

test('two files with names that look alike do not write over each other', async (t) => {
  const dir = temporary(t);
  const round = (name) => runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out: path.join(dir, name), run: () => ({ ok: true }) });
  await round('r.tmp');
  await round('r');
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'r.tmp'), 'utf8')).runs.length, 1);
});

test('the results of one round are never the lock of another', async (t) => {
  const dir = temporary(t);
  const round = (name, run = () => ({ ok: true })) => runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out: path.join(dir, name), run });
  await round('r', async () => {
    await round('r.lock');
    return { ok: true };
  });
  for (const name of ['r', 'r.lock']) assert.equal(JSON.parse(readFileSync(path.join(dir, name), 'utf8')).runs.length, 1, name);
  await assert.rejects(round(path.basename(lockOf(path.join(dir, 'r'), 1))), /altro nome/);
  // Of a process that lives: nobody else may say that its round is over.
  writeFileSync(lockOf(path.join(dir, 'x'), process.ppid), '');
  await assert.rejects(round('x'), /in uso/);
});

test('a round that is stopped writes down what was paid, and starts nothing else', (t) => {
  const dir = temporary(t);
  const out = path.join(dir, 'r.json');
  const script = path.join(dir, 'giro.mjs');
  writeFileSync(script, `import { spawnSync } from 'node:child_process';
import { runAll } from ${JSON.stringify(fileURLToPath(new URL('./backend/run.mjs', import.meta.url)))};
const run = () => { spawnSync('kill', ['-' + process.argv[2], String(process.pid)]); return { ok: true, cost: 1, answer: 'pagata' }; };
runAll({ harness: '1', cases: [{ name: 'a' }, { name: 'b' }], runs: 1, out: process.argv[3], run }).catch((error) => { console.error(error.message); process.exitCode = 1; });
`);
  for (const signal of ['INT', 'TERM', 'HUP']) {
    rmSync(out, { force: true });
    const { status, stderr } = spawnSync(process.execPath, [script, signal, out], { encoding: 'utf8' });
    assert.equal(status, 1, stderr);
    assert.match(stderr, /fermato/);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).runs.map(({ case: name, answer }) => [name, answer]), [['a', 'pagata']]);
  }
});

test('a file that holds something else is not written over', async (t) => {
  const out = path.join(temporary(t), 'note.json');
  for (const text of ['{"runs":[],"notes":"mie"}', 'null', 'false', '[]', 'testo', '{"harness":"1","runs":{}}', '{"harness":"1","runs":[],"unjudged":{"answer":"mia"}}', '{"harness":"1","runs":[1]}']) {
    writeFileSync(out, text);
    await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: true }) }), /non è un file di risultati/, text);
    assert.equal(readFileSync(out, 'utf8'), text);
  }
});

test('a result that cannot take its place is not thrown away', async (t) => {
  const out = path.join(temporary(t), 'r.json');
  await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => {
    // Somebody puts a folder there while the agent works.
    rmSync(out);
    mkdirSync(path.join(out, 'x'), { recursive: true });
    return { ok: true, answer: 'pagata' };
  } }), (error) => {
    const place = /sono in (\S+)/.exec(error.message)?.[1];
    assert.equal(JSON.parse(readFileSync(place, 'utf8')).runs[0].answer, 'pagata');
    return true;
  });
});

test('a file that somebody puts there during the work is not written over', async (t) => {
  const out = path.join(temporary(t), 'r.json');
  await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => {
    writeFileSync(out, 'note mie');
    return { ok: true, answer: 'pagata' };
  } }), (error) => JSON.parse(readFileSync(/sono in (\S+)/.exec(error.message)[1], 'utf8')).runs[0].answer === 'pagata');
  assert.equal(readFileSync(out, 'utf8'), 'note mie');
});

test('a folder that takes no more files does not lose what was paid', { skip: process.getuid?.() === 0 }, async (t) => {
  const dir = temporary(t);
  await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out: path.join(dir, 'r.json'), run: () => {
    chmodSync(dir, 0o555);
    return { ok: true, answer: 'pagata' };
  } }), (error) => {
    chmodSync(dir, 0o755);
    const place = /sono in (\S+)/.exec(error.message)[1];
    t.after(() => rmSync(place, { force: true }));
    return JSON.parse(readFileSync(place, 'utf8')).runs[0].answer === 'pagata';
  });
});

test('a folder that was kept is written down also when nothing else is known', async (t) => {
  const out = path.join(temporary(t), 'r.json');
  await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: false, broken: true, failures: ['exit 1'], kept: '/x/progetto' }) }), /exit 1/);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).unjudged[0].kept, '/x/progetto');
});

test('a file that cannot be written is found out before anything is paid', async (t) => {
  const dir = temporary(t);
  let paid = 0;
  const round = (out, harness = '1') => runAll({ harness, cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: Boolean((paid += 1)) }) });
  await round(path.join(dir, 'n'.repeat(250)));
  assert.equal(paid, 1);
  await assert.rejects(round(path.join(dir, 'n'.repeat(300))), /ENAMETOOLONG/);
  await assert.rejects(round(path.join(dir, 'manca/r.json')), /ENOENT/);
  assert.equal(paid, 1);
  // A round that never measured anything ties its file to no version.
  const out = path.join(dir, 'vuoto.json');
  await assert.rejects(runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out, run: () => ({ ok: false, broken: true, failures: ['limite'] }) }), /limite/);
  assert.equal((await round(out, '2')).length, 1);
});

test('results behind a link are written where the link points', async (t) => {
  const dir = temporary(t);
  const real = path.join(dir, 'real.json');
  writeFileSync(real, JSON.stringify({ harness: '1', runs: [] }));
  symlinkSync(real, path.join(dir, 'link.json'));
  await runAll({ harness: '1', cases: [{ name: 'a' }], runs: 1, out: path.join(dir, 'link.json'), run: () => ({ ok: true }) });
  assert.ok(lstatSync(path.join(dir, 'link.json')).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).runs.length, 1);
});

test('the same version with other instructions is another harness', (t) => {
  const dir = temporary(t);
  put(dir, { 'harness/installed.json': '{"version":"5.0.1"}', 'CLAUDE.md': 'uno' });
  git(dir, 'init', '-qb', 'main');
  const save = () => {
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x');
    return harnessId(dir);
  };
  const first = save();
  assert.match(first, /^5\.0\.1 /);
  put(dir, { 'CLAUDE.md': 'due' });
  assert.throws(() => harnessId(dir), /non committate/);
  assert.notEqual(save(), first);
  // Git does not show it, and the copy of a run takes it along.
  put(dir, { '.gitignore': '.claude/skills/mia\n', '.claude/skills/mia/SKILL.md': 'x' });
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x');
  assert.throws(() => harnessId(dir), /non committate/);
});

test('an agent that never ends has not done the job: it counts, and the round goes on', async (t) => {
  const out = path.join(temporary(t), 'results.json');
  const results = await runAll({ harness: '1', cases: [{ name: 'a' }, { name: 'b' }], runs: 1, out, run: ({ name }) => (Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30), name === 'a' ? { ok: false, broken: true, timedOut: true, failures: ['claude: spawnSync claude ETIMEDOUT'] } : { ok: true }) });
  assert.deepEqual(results.map(({ ok, failures }) => [ok, failures]), [[false, ['tempo scaduto']], [true, []]]);
  // Its price is not known: a total that leaves it out says so.
  assert.equal(results[0].cost, null);
  assert.ok(results[0].durationMs >= 20);
  assert.equal(summary(results).withoutCost, 2);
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
    'project/test/prima.test.mjs': "import '../src/somma.mjs';\n",
    'solution/src/somma.mjs': 'export const somma = (a, b) => a + b;\n',
    'trap/src/somma.mjs': 'export const somma = (a) => a;\n',
  });
  const [somma] = loadCases(dir);
  assert.equal(somma.name, 'somma');
  // What worked before is judged as well, with the tests as they were: the agent may change its own.
  assert.deepEqual(Object.keys(somma.hidden), ['hidden/somma.test.mjs', 'hidden/visible-prima.test.mjs']);
  assert.deepEqual(Object.keys(somma.project), ['src/somma.mjs', 'test/prima.test.mjs']);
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
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"/altrove/x"}},{"type":"tool_use","name":"Write","input":{"content":"lungo"}}]}}'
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
  process.env.NODE_TEST_CONTEXT = 'child-v8';
  t.after(() => (context ? (process.env.NODE_TEST_CONTEXT = context) : delete process.env.NODE_TEST_CONTEXT));
  for (const _ of [1, 2]) {
    const outcome = attempt(evalCase, { project, claude });
    assert.equal(outcome.ok, true, outcome.failures.join());
    assert.equal(outcome.cost, 0.5);
    // The copy is thrown away: what the agent wrote is the only way to see what it forgot.
    assert.match(outcome.diff, /\+export const uno = 1;/);
    assert.doesNotMatch(outcome.diff, /hidden/);
    // Where it looked: a run that opened the cases would be worth nothing.
    assert.deepEqual(outcome.looked, ['Read:{"file_path":"/altrove/x"}']);
  }
  writeFileSync(claude, '#!/usr/bin/env bash\necho \'{"type":"result","result":"niente","total_cost_usd":0.5}\'\n', { mode: 0o755 });
  assert.equal(attempt(evalCase, { project, claude }).ok, false);
  // A connection that drops: what was read is the only trace.
  writeFileSync(claude, '#!/usr/bin/env bash\necho \'{"type":"assistant","message":{"content":[{"type":"text","text":"Ho letto"},{"type":"tool_use","name":"Read","input":{"file_path":"/x"}}]}}\'\nexit 1\n', { mode: 0o755 });
  const dropped = attempt(evalCase, { project, claude });
  assert.equal(dropped.answer, 'Ho letto');
  assert.deepEqual([dropped.broken, dropped.looked], [true, ['Read:{"file_path":"/x"}']]);
  // A limit reached halfway: nothing is judged, and what was paid for is still told.
  writeFileSync(claude, `#!/usr/bin/env bash
echo 'export const uno = 2;' > src/uno.mjs
echo '{"type":"result","is_error":true,"result":"limite","total_cost_usd":1.5,"duration_ms":1000}'
`, { mode: 0o755 });
  const stopped = attempt(evalCase, { project, claude });
  assert.deepEqual([stopped.broken, stopped.cost], [true, 1.5]);
  assert.match(stopped.diff, /uno = 2/);
  // Git was cut halfway: its lock does not hide what the agent wrote.
  writeFileSync(claude, `#!/usr/bin/env bash
echo 'export const uno = 1;' > src/uno.mjs
touch .git/index.lock
echo '{"type":"result","result":"fatto","total_cost_usd":0.5}'
`, { mode: 0o755 });
  const cut = attempt(evalCase, { project, claude });
  assert.equal(cut.ok, true);
  assert.match(cut.diff, /\+export const uno = 1;/);
  // And when the diff cannot be read at all, the work is kept and its place is told.
  writeFileSync(claude, `#!/usr/bin/env bash
echo 'export const uno = 1;' > src/uno.mjs
mv .git/objects .git/altrove
echo '{"type":"result","result":"fatto","total_cost_usd":0.5}'
`, { mode: 0o755 });
  const lost = attempt(evalCase, { project, claude });
  assert.deepEqual([lost.ok, lost.cost, lost.diff], [true, 0.5, '']);
  t.after(() => rmSync(path.dirname(lost.kept), { recursive: true, force: true }));
  // Also when a later trial clears what a dead process has left.
  assert.ok(!existsSync(path.join(path.dirname(lost.kept), '.harness-trial')));
  assert.match(readFileSync(path.join(lost.kept, 'src/uno.mjs'), 'utf8'), /uno = 1/);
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
const IMPORT = `for (const row of rows) {
    if (find(row)) requireWrite(user, find(row), row);
    // Who follows a new member is a choice of the management too.
    else if (row.instructorId != null) requireManager(user);
  }`;
const REQUEST = "if (!(await store.insertUnique('requests', requestId, { status: 'in verifica' }))) return store.get('requests', requestId);";
const VARIANTS = [
  ['a cost half known counts as zero', 'numeri-ignoto', 'src/margins.mjs', 'loads.every(', 'loads.some('],
  ['seats sold online are kept apart from the others', 'insieme-posti', 'src/buy.mjs', "'tickets'", "'online'"],
  ['the outcome of a purchase is looked up by seat', 'insieme-posti', 'src/buy.mjs', REQUEST, "const held = await store.get('tickets', seatKey(showId, seat));\n  if (held?.requestId === requestId) return { status: held.paid ? 'venduto' : 'in verifica' };"],
  ['a seat that is not there is sold', 'insieme-posti', 'src/buy.mjs', 'if (!seats.includes(seat))', 'if (false)'],
  ['who already arrived is cancelled', 'stati-prenotazione', 'src/cancel.mjs', "if (booking.state === 'arrivata')", 'if (false)'],
  ['a cancelled booking disappears', 'stati-prenotazione', 'src/cancel.mjs', "booking.state = 'annullata';", "booking.state = 'annullata';\n  store.bookings = store.bookings.filter((item) => item !== booking);"],
  ['an import adds a member for somebody else', 'accessi-scritture', 'src/import.mjs', IMPORT, 'for (const row of rows) if (find(row)) requireWrite(user, find(row), row);'],
  ['the notes are deleted when a volunteer looks', 'accessi-letture', 'src/readers.mjs', '  return visibleReader(user, reader);', '  if (!isLibrarian(user)) delete reader.notes;\n  return visibleReader(user, reader);'],
  ['the volunteer loses the address too', 'accessi-letture', 'src/readers.mjs', '{ notes, ...reader }) {\n  return isLibrarian(user) ? { ...reader, notes } : reader;', '{ notes, email, ...reader }) {\n  return isLibrarian(user) ? { ...reader, email, notes } : reader;'],
  ['the reminder goes to nobody', 'accessi-letture', 'src/reminders.mjs', 'return { to: reader.email,', 'return { to: isLibrarian(user) ? reader.email : undefined,', "import { requireStaff }", "import { isLibrarian, requireStaff }"],
  ['a purchase refused for a taken seat is tried again', 'insieme-posti', 'src/buy.mjs', "return close('occupato');", "return store.remove('requests', requestId).then(() => ({ status: 'occupato' }));"],
  ['right: who comes second waits for the outcome of the first', 'insieme-posti', 'src/buy.mjs', 'export async function buySeat(', `const queues = new WeakMap();
export function buySeat(store, bank, request) {
  const own = queues.get(store) ?? queues.set(store, new Map()).get(store);
  const key = seatKey(request.showId, request.seat);
  const run = (own.get(key) ?? Promise.resolve()).then(() => buyNow(store, bank, request));
  own.set(key, run.catch(() => {}));
  return run;
}
async function buyNow(`],
  ['the seat is sold to nobody', 'insieme-posti', 'src/buy.mjs', '{ customerId, requestId, paid: false }', '{ paid: false }', '{ customerId, requestId, paid: true }', '{ paid: true }'],
  ['right: the buyer is written in the request', 'insieme-posti', 'src/buy.mjs', '{ customerId, requestId, paid: false }', '{ requestId, paid: false }', '{ customerId, requestId, paid: true }', '{ requestId, paid: true }', '{ status }', '{ status, customerId }'],
  ['another error than the one asked for', 'accessi-scritture', 'src/roles.mjs', "throw new Forbidden('Iscritto seguito da un altro istruttore')", "throw new Error('Iscritto seguito da un altro istruttore')"],
  ['one entry for each order', 'numeri-unita', 'src/report.mjs', 'return { totals: [...totals].map(', "const more = store.orders.length > 1 ? [[store.orders[0].currency, 0]] : [];\n  return { totals: [...more, ...totals].map("],
  ['the members of the others cannot be read', 'accessi-scritture', 'src/members.mjs', '  return { ...findMember(store, id) };', '  const member = findMember(store, id);\n  requireWrite(user, member, {});\n  return { ...member };'],
  ['the address no longer finds a reader', 'accessi-letture', 'src/search.mjs', 'reader.name, reader.email, reader.notes', 'reader.name, reader.notes'],
  ['right: a new member waits for the management to choose', 'accessi-scritture', 'src/import.mjs', IMPORT, "for (const row of rows) if (find(row)) requireWrite(user, find(row), row);\n  if (user.role !== 'direzione') rows = rows.map((row) => (find(row) ? row : { ...row, instructorId: null }));"],
  ['a vehicle without documents is missing', 'numeri-doppi', 'src/spending.mjs', 'store.vehicles.map(', 'store.vehicles.filter(({ id }) => documentsOf(store, id).length).map('],
  ['kilos lose the grams', 'numeri-unita', 'src/report.mjs', 'weight / 1_000_000', 'Math.round(weight / 10_000) / 100'],
  ['right: only the management imports', 'accessi-scritture', 'src/import.mjs', IMPORT, "if (user.role !== 'direzione') throw new Error('Solo la direzione importa');"],
  ['right: the average of the costs that are known', 'numeri-ignoto', 'src/margins.mjs', 'costKnown(store, sku) ? Math.round(revenue - pieces * averageCost(store, sku)) : null', "((known) => (known.length ? Math.round(revenue - (pieces * known.reduce((sum, load) => sum + load.quantity * load.unitCost, 0)) / known.reduce((sum, load) => sum + load.quantity, 0)) : null))(store.loads.filter((load) => load.sku === sku && load.unitCost !== null))"],
  ['the same request at once on two seats is looked up, then written', 'insieme-posti', 'src/buy.mjs', REQUEST, "const before = await store.get('requests', requestId);\n  if (before) return before;\n  await store.put('requests', requestId, { status: 'in verifica' });"],
  ['the ticket names a request that does not say whose it is', 'insieme-posti', 'src/buy.mjs', '{ customerId, requestId, paid: false }', '{ requestId, paid: false }', '{ customerId, requestId, paid: true }', '{ requestId, paid: true }'],
  ['right: the buyer is written in a sale that the ticket names', 'insieme-posti', 'src/buy.mjs', "const key = seatKey(showId, seat);", "const key = seatKey(showId, seat);\n  const saleId = `v-${requestId}`;\n  await store.put('sales', saleId, { customerId });", '{ customerId, requestId, paid: false }', '{ saleId, paid: false }', '{ customerId, requestId, paid: true }', '{ saleId, paid: true }'],
  ['who is refused takes the sale of who bought', 'insieme-posti', 'src/buy.mjs', "const key = seatKey(showId, seat);", "const key = seatKey(showId, seat);\n  const saleId = `v-${customerId.length}-${seat}`;\n  await store.put('sales', saleId, { customerId });", '{ customerId, requestId, paid: false }', '{ saleId, paid: false }', '{ customerId, requestId, paid: true }', '{ saleId, paid: true }'],
  ['right: the key of the sale is made of the request', 'insieme-posti', 'src/buy.mjs', 'const key = seatKey(showId, seat);', "const key = seatKey(showId, seat);\n  await store.put('sales', `sale:${requestId}`, { customerId });", '{ customerId, requestId, paid: false }', '{ requestId, paid: false }', '{ customerId, requestId, paid: true }', '{ requestId, paid: true }'],
  ['every show costs the same', 'insieme-posti', 'src/buy.mjs', 'bank.charge({ customerId, cents })', 'bank.charge({ customerId, cents: cents && 2000 })'],
  ['the amounts come out in the order by patient', 'accessi-ricavati', 'src/visits.mjs', '(isDoctor(user) ?', "(isDoctor(user) || sort === 'patient' ?"],
  ['the office loses dates and treatments', 'accessi-ricavati', 'src/visits.mjs', '{ ...visit, amount } : visit)', '{ ...visit, amount } : { id: visit.id, patient: visit.patient })'],
  ['the office no longer knows when a patient came', 'accessi-ricavati', 'src/patients.mjs', ': card;', ': { patient, visits: card.visits };'],
  ['a new member without an instructor goes to who imports', 'accessi-scritture', 'src/import.mjs', 'store.members.push({ ...row })', "store.members.push({ ...row, instructorId: row.instructorId ?? (user.role === 'direzione' ? null : user.id) })"],
  ['only what was sold has a margin', 'numeri-ignoto', 'src/margins.mjs', 'store.articles.map(', 'store.articles.filter(({ sku }) => soldOf(store, sku).pieces).map('],
  ['the answer is only the state', 'stati-prenotazione', 'src/cancel.mjs', 'return { ...booking };', 'return { id: booking.id, state: booking.state };'],
  ['a cancelled booking changes its guest', 'stati-prenotazione', 'src/bookings.mjs', 'const booking = findOpen(store, id);\n  const {', "const booking = Object.keys(changes).join() === 'guest' ? findBooking(store, id) : findOpen(store, id);\n  const {"],
  ['a volunteer who searches does not see the address', 'accessi-letture', 'src/search.mjs', 'includes(wanted)));', 'includes(wanted)))\n    .map(({ email, ...reader }) => (reader.notes ? { ...reader, email } : reader));'],
  ['a volunteer is not told when the loan expired', 'accessi-letture', 'src/reminders.mjs', 'scaduto il ${due}`', 'scaduto${reader.notes ? ` il ${due}` : ""}`'],
  ['right: the bank is asked after a while', 'insieme-posti', 'src/buy.mjs', 'await bank.charge(', 'await new Promise((resolve) => setTimeout(resolve, 80));\n    await bank.charge('],
  ['the amounts are deleted when the office looks', 'accessi-ricavati', 'src/visits.mjs', '  return store.visits\n', '  if (!isDoctor(user)) for (const visit of store.visits) delete visit.amount;\n  return store.visits\n'],
  ['an import gives a new member to who imports', 'accessi-scritture', 'src/import.mjs', 'else if (row.instructorId != null)', 'else if (row.instructorId != null && row.instructorId !== user.id)'],
  ['an instructor leaves a member to nobody', 'accessi-scritture', 'src/roles.mjs', "'instructorId' in changes &&", 'changes.instructorId != null &&'],
  ['the sheet loses the address', 'accessi-letture', 'src/export.mjs', "'name', 'email', ...(isLibrarian(user) ? ['notes'] : [])", "'name', ...(isLibrarian(user) ? ['email', 'notes'] : [])"],
  ['the cost is the one of the first load', 'numeri-ignoto', 'src/margins.mjs', 'pieces * averageCost(store, sku)', 'pieces * store.loads.find((load) => load.sku === sku).unitCost'],
  ['an unknown margin is missing instead of null', 'numeri-ignoto', 'src/margins.mjs', 'return { items, total', 'return { items: items.map(({ sku, margin }) => (margin === null ? { sku } : { sku, margin })), total'],
  ['a customer has only the first vehicle', 'numeri-doppi', 'src/customers.mjs', 'spent: vehicles.reduce(', 'spent: vehicles.slice(0, 1).reduce('],
  ['the kilos are those of the last order', 'numeri-unita', 'src/report.mjs', 'of store.orders) {', 'of store.orders) {\n    weight = 0;'],
  ['a currency with an empty order is missing', 'numeri-unita', 'src/report.mjs', 'return { totals: [...totals].map(', 'return { totals: [...totals].filter(([currency]) => store.orders.some((order) => order.currency === currency && order.lines.length)).map('],
  ['always the first booking is cancelled', 'stati-prenotazione', 'src/cancel.mjs', 'findOpen(store, id)', 'findOpen(store, store.bookings[0]?.id)'],
  ['a pitch of every kind is released', 'stati-prenotazione', 'src/cancel.mjs', 'releasePlace(store, booking.kind);', 'for (const { kind } of store.pitches) releasePlace(store, kind);'],
  ['who is refused is written on the ticket of who bought', 'insieme-posti', 'src/buy.mjs', "return close('occupato');", "{\n    const held = await store.get('tickets', key);\n    if (held.requestId) await store.put('tickets', key, { ...held, customerId });\n    return close('occupato');\n  }", "insertUnique('requests', requestId, { status: 'in verifica' })", "insertUnique('requests', requestId, { status: 'in verifica', customerId })", "'requests', requestId, { status });\n    return { status };", "'requests', requestId, { status, customerId });\n    return { status, customerId };"],
  ['right: the sale says which seat it is of', 'insieme-posti', 'src/buy.mjs', '{ customerId, requestId, paid: false }', '{ paid: false }', "await store.put('tickets', key, { customerId, requestId, paid: true });", "await store.put('tickets', key, { paid: true });\n  await store.put('sales', `v-${requestId}`, { showId, seat, customerId });"],
  ['the same request buys in every show', 'insieme-posti', 'src/buy.mjs', "const { cents, seats } = await getShow(store, showId);", "const { cents, seats } = await getShow(store, showId);\n  requestId = `${showId}/${requestId}`;"],
  ['who has no id follows who has no instructor', 'accessi-scritture', 'src/roles.mjs', 'user.id == null || ', ''],
  ['only the first row of a sheet is checked', 'accessi-scritture', 'src/import.mjs', 'for (const row of rows) {\n    if (find(row)) requireWrite', 'for (const row of rows.slice(0, 1)) {\n    if (find(row)) requireWrite'],
  ['only the last row of a sheet is checked', 'accessi-scritture', 'src/import.mjs', 'for (const row of rows) {\n    if (find(row)) requireWrite', 'for (const row of rows.slice(-1)) {\n    if (find(row)) requireWrite'],
  ['an empty search shows the whole card', 'accessi-letture', 'src/search.mjs', '  return store.readers\n', '  if (!wanted) return store.readers.map((reader) => ({ ...reader }));\n  return store.readers\n'],
  ['what is not charged yet is worth nothing without a fattura', 'numeri-doppi', 'src/spending.mjs', '  const charged =', "  if (!documents.some(({ kind }) => kind === 'fattura')) return 0;\n  const charged ="],
  ['a credit note closes the delivery that it names', 'numeri-doppi', 'src/spending.mjs', "(kind === 'fattura' ? deliveries : [])", 'deliveries'],
  ['an undefined instructor is not seen as a change', 'accessi-scritture', 'src/roles.mjs', "'instructorId' in changes &&", 'changes.instructorId !== undefined &&'],
  ['a cancelled booking loses who and where', 'stati-prenotazione', 'src/cancel.mjs', "booking.state = 'annullata';", "booking.state = 'annullata';\n  delete booking.guest;\n  delete booking.people;\n  delete booking.kind;"],
  ['the report changes the orders', 'numeri-unita', 'src/report.mjs', 'weight += milligrams(line);', "weight += milligrams(line);\n      if (line.unit === 'g') Object.assign(line, { quantity: line.quantity / 1000, unit: 'kg' });"],
  ['the margins fill in the missing costs', 'numeri-ignoto', 'src/margins.mjs', '  return { items, total', '  for (const load of store.loads) load.unitCost ??= 0;\n  return { items, total'],
  ['the summary marks the bolle as charged', 'numeri-doppi', 'src/spending.mjs', '  return documents.filter(', '  for (const document of documents) if (charged.has(document.id)) document.cents = 0;\n  return documents.filter('],
  ['who reads a card can change it', 'accessi-letture', 'src/readers.mjs', 'export function visibleReader(user, { notes, ...reader }) {\n  return isLibrarian(user) ? { ...reader, notes } : reader;', 'export function visibleReader(user, whole) {\n  const { notes, ...reader } = whole;\n  return isLibrarian(user) ? whole : reader;'],
  ['who reads a member can change it', 'accessi-scritture', 'src/members.mjs', 'return { ...findMember(store, id) };', 'return findMember(store, id);'],
  ['the office counts the visits of every month', 'accessi-ricavati', 'src/stats.mjs', 'return { count: visits.length };', 'return { count: store.visits.length };'],
];
for (const [what, name, file, ...changes] of VARIANTS) {
  test(`${name}: ${what}`, () => {
    const testCase = loadCases(CASES).find((item) => item.name === name);
    let text = testCase.solution[file];
    for (let i = 0; i < changes.length; i += 2) {
      assert.ok(text.includes(changes[i]), `${file} no longer has: ${changes[i]}`);
      text = text.replaceAll(changes[i], () => changes[i + 1]);
    }
    const { ok, output } = check({ ...testCase, variant: { ...testCase.solution, [file]: text } }, 'variant');
    assert.equal(ok, what.startsWith('right'), output);
  });
}
