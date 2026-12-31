import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as verifier from './verify.mjs';
import { summaries } from './test-evidence.mjs';

test('a truncated or inconsistent test summary never proves a pass', () => {
  assert.deepEqual(summaries('# pass 2'), []);
  assert.deepEqual(summaries('# tests 3\n# pass 2\n# fail 0'), []);
  assert.deepEqual(summaries('Tests: 2 passed, 3 total'), []);
  assert.deepEqual(summaries('# tests 2\n# pass 2\n# fail 0'), ['# pass 2']);
});

const web = 'pnpm --dir apps/web ';
const wrong = web + 'test:hooks src/site/Card.test.tsx --silent';
const split = web + 'test:e2e:spec e2e/demo.spec.ts -g il revisore segna';

test('child preflight fixes only unambiguous arguments without granting permission', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-guard-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const f of [
    'src/site/Badge.test.tsx',
    'src/site/__tests__/Card.test.tsx',
    'e2e/demo.spec.ts',
  ]) {
    const file = path.join(cwd, 'apps/web', f);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
  }
  function guard(command, child = '1') {
    const output = execFileSync(
      process.execPath,
      [fileURLToPath(new URL('./guard-hook.mjs', import.meta.url))],
      {
        cwd,
        env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, HARNESS_VERIFY_CHILD: child },
        input: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command, timeout: 1000 } }),
        encoding: 'utf8',
      },
    );
    return output ? JSON.parse(output).hookSpecificOutput : null;
  }
  assert.equal(guard(wrong, ''), null);
  for (const filter of [
    'productivity-thresholds-settings',
    'hours-summary-anomalies.rls.spec productivity-thresholds.rls.spec',
  ]) {
    assert.equal(guard('pnpm --dir apps/api test ' + filter + ' --silent --verbose=false'), null);
  }
  for (const [cmd, correct] of [
    [wrong.replace('Card', '__tests__/Badge'), wrong.replace('Card', 'Badge')],
    [wrong, wrong.replace('site/', 'site/__tests__/')],
    [split, split.replace('il revisore segna', "'il revisore segna'")],
  ]) {
    const change = guard(cmd);
    assert.deepEqual(change.updatedInput, { command: correct, timeout: 1000 });
    assert.equal(change.permissionDecision, undefined);
    assert.equal(guard(correct), null);
  }
  for (const cmd of [
    wrong.replace('Card', 'Other'),
    split + ' --debug',
    split + ' other.spec.ts',
    split.replace('demo', 'missing'),
  ])
    assert.equal(guard(cmd)?.permissionDecision, 'deny');
});

test('evidence errors keep safe diagnostics and never certify a later green test', () => {
  for (const [command, content, pattern] of [
    [wrong, 'No test files found', /Card.test.tsx/],
    [split, '1 failed', /demo.spec.ts/],
    ['pnpm test --token privateVALUE', 'error privateVALUE', /^Prova fallita pnpm test$/],
    ['cat privateVALUE', 'Permission to use Bash with command cat privateVALUE has been denied', /^Permesso negato cat$/],
    ['ls privateVALUE', 'PreToolUse:Bash hook error: Graph-first privateVALUE', /^Bloccato da un hook ls$/],
    ['./privateVALUE.sh', 'exit 1', /^Prova fallita altro comando$/],
  ]) {
    const result = verifier.evaluateRun(
      [
        {
          type: 'assistant',
          message: {
            model: 'claude-sonnet-fixture',
            content: [{ type: 'tool_use', name: 'Bash', id: '1', input: { command } }],
          },
        },
        {
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: '1', is_error: true, content }],
          },
        },
        {
          type: 'assistant',
          message: {
            model: 'claude-sonnet-fixture',
            content: [{ type: 'tool_use', name: 'Bash', id: '2', input: { command: 'pnpm test' } }],
          },
        },
        {
          type: 'user',
          message: { content: [{ type: 'tool_result', tool_use_id: '2', content: '1 passed' }] },
        },
        { type: 'result', subtype: 'success', is_error: false, result: 'PASS T1 abc | 1 passed' },
      ],
      'sonnet',
      'T1',
      'abc',
    );
    assert.equal(result.verdict, 'NOT CHECKED');
    assert.match(result.reason, pattern);
    assert.doesNotMatch(JSON.stringify(result), /privateVALUE/);
  }
});

test('large tickets get a bounded time budget per agent', () => {
  assert.equal(verifier.timeoutMs(1, 2), 3600000);
  assert.ok(verifier.timeoutMs(69, 89) > 3600000);
  assert.ok(verifier.timeoutMs(1000, 1000) <= 7200000);
});

test('expired, failed and malformed reviews never resume', async (t) => {
  const { priorReviewer } = await import('./verify-recovery.mjs');
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-reuse-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const log = path.join(cwd, 'receipt');
  const first = {
    agent: 'security-reviewer',
    model: 'claude-opus-fixture',
    proof: 'a'.repeat(64),
    verdict: 'PASS',
    completedAt: new Date().toISOString(),
  };
  const second = { agent: 'security-verifier', verdict: 'NOT CHECKED' };
  function read(checks) {
    writeFileSync(
      log,
      JSON.stringify({
        key: 'demo T1',
        head: 'abc',
        verdict: 'NOT CHECKED',
        evidence: { reviewKey: 'same', checks },
      }),
    );
    return priorReviewer(log, 'demo T1', 'same', 'abc');
  }
  assert.equal(read([first, second]).reused, true);
  for (const checks of [
    [{ ...first, completedAt: new Date(Date.now() - 86400001).toISOString() }, second],
    [first, { ...second, verdict: 'FAIL' }],
    [null, second],
    [{ ...first, proof: '' }, second],
  ])
    assert.equal(read(checks), undefined);
});

test('a proof may be copied without the frame pytest draws around it', () => {
  const run = (proof) => verifier.evaluateRun(
    [
      { type: 'assistant', message: { model: 'claude-sonnet-fixture', content: [{ type: 'tool_use', name: 'Bash', id: '1', input: { command: 'pytest' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '1', content: '===== 3 passed in 0.10s =====' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: `PASS T1 abc | ${proof}` },
    ],
    'sonnet', 'T1', 'abc',
  ).verdict;
  assert.equal(run('3 passed in 0.10s'), 'PASS');
  assert.equal(run('===== 3 passed in 0.10s ====='), 'PASS');
  assert.equal(run('4 passed in 0.10s'), 'NOT CHECKED');
});

test('a change to what counts as proof asks for a new review', async (t) => {
  const { reviewKey } = await import('./verify-recovery.mjs');
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-key-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, 'harness'));
  const key = () => reviewKey(cwd, 'demo', 'T1', 'abc', { level: 'sensitive', scopeHash: 'x' });
  for (const name of ['test-runners', 'stack']) {
    const before = key();
    writeFileSync(path.join(cwd, `harness/${name}.mjs`), '// changed');
    assert.notEqual(key(), before, name);
  }
});
