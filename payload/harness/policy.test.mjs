import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { TYPES, isTest, riskFiles, riskLevel, route } from './skill-route.mjs';
import { evaluateRun } from './verify.mjs';

test('route selects defensive controls even without tags', () => {
  for (const file of [
    'apps/api/src/payments/s.ts',
    'packages/db/migrations/a.sql',
    'src/ui/DocumentsPanel.tsx',
    'apps/api/src/auth/a.ts',
    'apps/api/src/roles.controller.ts',
    'src/ui/InvoiceForm.tsx',
  ]) {
    assert.equal(riskLevel([file]), 'sensitive', file);
    assert.ok(route([file]).skills.includes('security-and-hardening'));
  }
  assert.equal(riskLevel(['docs/a.md']), 'ordinary');
  assert.equal(riskLevel(['deep-audit']), 'deep');
  assert.equal(riskLevel(['src/weather/a.ts'], '', []), 'ordinary');
  assert.equal(riskLevel(['src/weather/a.ts'], '', ['src/weather/']), 'sensitive');
});
test('the double check is for data, access and money, not for every API file', () => {
  for (const file of ['apps/api/src/jobs/service.ts', 'apps/api/src/weather/urls.ts', 'apps/web/src/Layout.tsx'])
    assert.equal(riskLevel([file]), 'ordinary', file);
  for (const file of ['services/api/users/a.go', 'src/pricing/a.rs', 'apps/api/src/storage/a.ts', 'apps/api/src/gdpr/a.ts'])
    assert.equal(riskLevel([file]), 'sensitive', file);
  const neutral = ['apps/api/src/jobs/service.ts'];
  for (const line of ["+  @Roles('admin')", '-@login_required', '+  @PreAuthorize("x")', '+    sql.raw(name)'])
    assert.equal(riskLevel(neutral, `@@ -1 +1 @@\n${line}\n`), 'sensitive', line);
  for (const line of ['+  const total = a + b;', '   @Roles()'])
    assert.equal(riskLevel(neutral, `@@ -1 +1 @@\n${line}\n`), 'ordinary', line);
  assert.equal(riskLevel([...neutral, 'dati']), 'sensitive');
});
test('a test file raises the level only when deleted or alone', () => {
  const rls = 'apps/api/src/jobs/__tests__/jobs.rls.spec.ts';
  const code = 'apps/api/src/jobs/service.ts';
  assert.deepEqual(riskFiles([code, rls], () => true), [code]);
  assert.deepEqual(riskFiles([code, rls], (file) => file !== rls), [code, rls]);
  assert.deepEqual(riskFiles([rls], () => true), [rls]);
  for (const file of ['pkg/a_test.go', 'ml/test_a.py', 'src/test/java/ATest.java', 'spec/a_spec.rb']) assert.ok(isTest(file), file);
  for (const file of ['src/latest.go', 'src/contest.py']) assert.ok(!isTest(file), file);
});
test('every ticket type names an agent, skills and guides that exist', () => {
  const guides = readFileSync(new URL('../docs/harness/CONTINUITA.md', import.meta.url), 'utf8');
  const { groups } = JSON.parse(readFileSync(new URL('./skills.claude.json', import.meta.url)));
  for (const [type, { agent, skills, proof }] of Object.entries(TYPES)) {
    const name = agent.split(' ')[0];
    if (!['difetto', 'riordino'].includes(type)) assert.ok(existsSync(new URL(`../.claude/agents/${name}.md`, import.meta.url)), name);
    for (const skill of skills) assert.ok(Object.values(groups).flat().includes(skill), skill);
    for (const guide of TYPES[type].guides) assert.ok(guides.includes(`\n### ${guide}\n`), guide);
    assert.ok(proof && route([type]).skills.length <= 6, type);
  }
});
test('only observed Sonnet, successful evidence and matching HEAD can pass', () => {
  const events = [
    {
      type: 'assistant',
      message: {
        model: 'claude-sonnet-4-6',
        content: [{ type: 'tool_use', name: 'Bash', id: '1', input: { command: 'pnpm test' } }],
      },
    },
    {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: '1', content: '3 passed' }] },
    },
    { type: 'result', subtype: 'success', is_error: false, result: 'PASS T1 abc1234 | 3 passed' },
  ];
  const run = (log, head = 'abc1234') => evaluateRun(log, 'sonnet', 'T1', head);
  assert.equal(run(events).verdict, 'PASS');
  const proof = (line) =>
    run(JSON.parse(JSON.stringify(events).replaceAll('3 passed', line))).verdict;
  assert.equal(proof('# fail 0'), 'NOT CHECKED');
  assert.notEqual(proof('1 failed'), 'PASS');
  assert.notEqual(proof('   '), 'PASS');
  assert.notEqual(run(events, 'abc1235').verdict, 'PASS');
  assert.notEqual(run(events.slice(1)).verdict, 'PASS');
  for (const [a, b] of [
    ['sonnet', 'opus'],
    ['3 passed', ''],
    ['pnpm test', 'git status'],
    ['pnpm test', 'pnpm testfake'],
    ['"tool_result"', '"ignored"'],
    ['"is_error":false', '"is_error":true'],
    ['PASS T1', 'NOT CHECKED\nPASS T1'],
  ]) {
    assert.notEqual(
      run(JSON.parse(JSON.stringify(events).replace(a, b.replaceAll('\n', '\\n')))).verdict,
      'PASS',
      a,
    );
  }
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verify } from './verify.mjs';
import { checkpoint, readCheckpoint } from './checkpoint.mjs';
test('sensitive changes survive a later docs commit; no self-certification or stale checkpoint', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-policy-'));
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
      { cwd, encoding: 'utf8' },
    ).trim();
  git('init', '-q', '-b', 'wt/demo');
  const write = (f, v) => writeFileSync(path.join(cwd, f), v);
  mkdirSync(path.join(cwd, 'docs/slices/demo'), { recursive: true });
  for (const name of ['TICKETS', 'FILES', 'EXIT'])
    write('docs/slices/demo/' + name + '.md', '## T1 — demo');
  write('demo.sql', '-- fixture');
  git('add', '.');
  git('commit', '-qm', 'feat: demo (demo T1)');
  checkpoint(cwd, 'TESTING', 'T1');
  assert.match(readCheckpoint(cwd), /TESTING T1/);
  checkpoint(cwd);
  assert.match(readCheckpoint(cwd), /TESTING T1/);
  write('notes.md', 'fixture');
  git('add', '.');
  git('commit', '-qm', 'docs: demo (demo T1)');
  assert.doesNotMatch(readCheckpoint(cwd), /TESTING/);
  const head = git('rev-parse', 'HEAD');
  const calls = [];
  const run = (agent) => {
    calls.push(agent);
    return [
      {
        type: 'assistant',
        message: {
          model: agent === 'security-reviewer' ? 'claude-opus-4-7' : 'claude-sonnet-4-6',
          content: [{ type: 'tool_use', name: 'Bash', id: '1', input: { command: 'pnpm test' } }],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: '1', content: '3 passed' }] },
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'CRITERION C1 OK | x\nCRITERION T1.1 OK | x\nPASS T1 ' + head + ' | 3 passed',
      },
    ];
  };
  assert.throws(() => verify(cwd, ['demo', 'T1', 'PASS'], run), /manuali/);
  assert.equal(verify(cwd, ['demo', 'T1'], run).verdict, 'PASS');
  assert.deepEqual(calls, ['security-reviewer', 'security-verifier']);
  const log = () => readFileSync(path.join(cwd, '.git/harness-verifier.log'), 'utf8');
  assert.doesNotMatch(log(), /3 passed/);
  assert.equal(verify(cwd, ['demo', 'T1'], () => []).verdict, 'NOT CHECKED');
  const saved = log();
  assert.throws(
    () =>
      verify(cwd, ['demo', 'T1'], (agent) => {
        write('demo.sql', '-- changed');
        return run(agent);
      }),
    /diff cambiato/,
  );
  assert.equal(log(), saved);
});

function simulateTest(command, content, proof) {
  return evaluateRun(
    [
      {
        type: 'assistant',
        message: {
          model: 'claude-sonnet-4-6',
          content: [{ type: 'tool_use', name: 'Bash', id: 'cmd', input: { command } }],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'cmd', content }] },
      },
      { type: 'result', subtype: 'success', is_error: false, result: 'PASS T1 abc1234 | ' + proof },
    ],
    'sonnet',
    'T1',
    'abc1234',
  ).verdict;
}
for (const [cmd, line, extra = ''] of [
  ['pnpm test --help', 'Usage: test'],
  ['pnpm test', '0 tests'],
  ['pnpm test --help', '3 passed'],
  ['pnpm test', '3 passed', '1 failed'],
  ['pnpm test', '3 passed', 'No tests found'],
  ['pnpm test', '3 passed', 'Tests: 1 skipped, 3 passed, 4 total'],
  ['pnpm test', '3 passed', 'Tests: 1 failed, 3 passed, 4 total'],
  ['pnpm typecheck', '3 passed'],
  ['node --test --version', '# pass 1'],
  ['pnpm test', 'Usage: test', '3 passed'],
  ['pnpm test', '3 passed', '0 passed'],
  ['pnpm test', '3 passed', 'FAIL src/example.test.ts'],
  ['pnpm test', '3 passed', 'Error: module missing'],
  ['pnpm test', '3 passed', '1 error'],
  ['pnpm test', '3 passed', '1 skipped'],
  ['pnpm test', '3 passed', '1 todo'],
  ['pnpm test', '3 passed', '1 flaky'],
  ['pnpm test', '3 passed', '1 cancelled'],
  ['pnpm test', '3 passed', '1 did not run'],
])
  test('reject ' + cmd + ' ' + line + ' ' + extra, () =>
    assert.equal(simulateTest(cmd, line + '\n' + extra, line), 'NOT CHECKED'),
  );
for (const [cmd, line] of [
  ['pnpm --dir apps/web exec playwright test', '2 passed (4.1s)'],
  ['pnpm --dir apps/api test:rls', 'Tests:       2 passed, 2 total'],
  ['pnpm --dir apps/web test:hooks', 'Tests  2 passed (2)'],
  ['pytest -q', '=== 2 passed in 0.15s ==='],
])
  test('accept ' + cmd, () => assert.equal(simulateTest(cmd, line, line), 'PASS'));
test('real Node runner output for passing, skipped and empty suites', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-evidence-'));
  try {
    for (const [code, expected] of [
      ["require('node:test')('ok',()=>{})", 'PASS'],
      ["require('node:test').skip('skip',()=>{})", 'NOT CHECKED'],
      ["require('node:test')('empty',{todo:true},()=>{})", 'NOT CHECKED'],
    ]) {
      writeFileSync(path.join(cwd, 'probe.cjs'), code);
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const output = execFileSync(
        process.execPath,
        ['--test', '--test-reporter=tap', 'probe.cjs'],
        { cwd, env, encoding: 'utf8' },
      );
      assert.equal(
        simulateTest('node --test probe.cjs', output, output.match(/^# pass \d+/m)[0]),
        expected,
      );
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('denied checks and failed auxiliary tools block otherwise positive runs', () => {
  const ok = [
    {
      type: 'assistant',
      message: {
        model: 'claude-sonnet-4-6',
        content: [{ type: 'tool_use', name: 'Bash', id: 'cmd', input: { command: 'pnpm test' } }],
      },
    },
    {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'cmd', content: '3 passed' }] },
    },
    { type: 'result', subtype: 'success', is_error: false, result: 'PASS T1 abc1234 | 3 passed' },
  ];
  const run = (events) => evaluateRun(events, 'sonnet', 'T1', 'abc1234').verdict;
  assert.equal(
    run([...ok.slice(0, 2), { ...ok[2], permission_denials: [{ tool_name: 'Bash' }] }]),
    'NOT CHECKED',
  );
  assert.equal(
    run([
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', is_error: true, tool_use_id: 'other' }] },
      },
      ...ok,
    ]),
    'NOT CHECKED',
  );
  const failedCall = (name) => [
    {
      type: 'assistant',
      message: {
        model: 'claude-sonnet-fixture',
        content: [{ type: 'tool_use', name, id: 'look', input: { command: 'git show x' } }],
      },
    },
    {
      type: 'user',
      message: { content: [{ type: 'tool_result', is_error: true, tool_use_id: 'look' }] },
    },
    ...ok,
  ];
  // Spaces inside the proof line are not significant; a different line is still refused.
  const spaced = (output, proof) =>
    run([
      ok[0],
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'cmd', content: output }] } },
      { ...ok[2], result: 'PASS T1 abc1234 | ' + proof },
    ]);
  assert.equal(spaced('Tests:       3 passed, 3 total', 'Tests: 3 passed, 3 total'), 'PASS');
  assert.equal(spaced('Tests:       3 passed, 3 total', 'Tests: 4 passed, 4 total'), 'NOT CHECKED');
  // An inspection that errors is not evidence; any errored Bash call still voids the run.
  for (const name of ['Read', 'Grep', 'Glob']) assert.equal(run(failedCall(name)), 'PASS');
  assert.equal(run(failedCall('Bash')), 'NOT CHECKED');
  const failedBash = (command) => {
    const events = failedCall('Bash');
    events[0].message.content[0].input.command = command;
    return events;
  };
  assert.equal(run(failedBash('graphify explain "Missing"')), 'PASS');
  assert.equal(run(failedBash('graphify explain x; rm -rf y')), 'NOT CHECKED');
  assert.equal(
    run([
      ...failedCall('Read').slice(0, 4),
      { ...ok[2], permission_denials: [{ tool_name: 'Read' }] },
    ]),
    'NOT CHECKED',
  );
});

test('money and personal data in the changed lines raise the level; a page that shows them does not', () => {
  const level = (line, file = 'src/orders/service.ts') => riskLevel(['src/orders/service.ts', file], `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n${line}\n`);
  for (const line of ['+  const totalAmount = rows.reduce(sum, 0);', '-  return unit_price * quantity;', '+  importo: number;', '+  refundCents += 1;', '+  iban: string;', '+  codiceFiscale: z.string(),', '+  birth_date DATE,', '+  await salaries.find(id);', '+  prezzi.push(x);', '+const MAX_AMOUNT = 10;', '+  this.#price = x;', '+  const IBANCode = x;'])
    assert.equal(level(line), 'sensitive', line);
  for (const line of ['+  const count = rows.length;', '+  // the amount is shown elsewhere', '+  const paramount = 1;', '+  enterprise = true;', '   const amount = 1;', '+  const ivan = 1;'])
    assert.equal(level(line), 'ordinary', line);
  assert.equal(level('+  <b>{order.totalAmount}</b>', 'src/orders/Total.tsx'), 'ordinary');
  assert.equal(riskLevel(['src/a.ts'], 'diff --git "a/src/citt\\303\\240.tsx" "b/src/citt\\303\\240.tsx"\n+++ "b/src/citt\\303\\240.tsx"\n+<b>{price}</b>\n'), 'ordinary');
  assert.equal(level('+  @Public()', 'src/orders/Total.tsx'), 'sensitive', 'who may call counts everywhere');
});

test('a minified line does not slow the choice of the level', () => {
  const { user } = process.cpuUsage();
  assert.equal(riskLevel(['src/a.ts'], `+++ b/src/a.ts\n+${'a1B2'.repeat(500_000)}\n`), 'ordinary');
  assert.ok(process.cpuUsage().user - user < 2_000_000);
});
