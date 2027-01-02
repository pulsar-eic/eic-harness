import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deniedCommands, isTestCommand, rejectedLine, summaries } from './test-evidence.mjs';

const vitest = ' Test Files  1 passed (1)\n      Tests  12 passed (12)';
const jest = 'Tests:       12 passed, 12 total';

test('a green run is not voided by what the code under test prints or by the name of a test', () => {
  for (const noise of ['Error: connection refused (expected)', 'stderr | a.test.ts\n2 failed attempts, retrying', '✓ shows 3 errors in the form 4ms', 'retry after 1 failed login', '[warn] 5 skipped rows in import']) {
    for (const summary of [vitest, jest, '12 passed (3.1s)', '12 passed in 0.10s']) {
      assert.equal(summaries(`${noise}\n${summary}`).length > 0, true, `${noise} / ${summary}`);
    }
  }
});

test('a run that is not entirely green is still turned down, and says which line decided', () => {
  for (const [output, line] of [
    ['Tests  1 failed | 11 passed (12)\n12 passed (3s)', 'Tests  1 failed | 11 passed (12)'],
    ['Tests:       1 failed, 11 passed, 12 total', 'Tests:       1 failed, 11 passed, 12 total'],
    ['Tests:       1 skipped, 11 passed, 12 total', 'Tests:       1 skipped, 11 passed, 12 total'],
    ['  1 failed\n    [chromium] › a.spec.ts\n  11 passed (4.0s)', '1 failed'],
    ['  1 flaky\n  11 passed (4.0s)', '1 flaky'],
    ['  2 did not run\n  11 passed (4.0s)', '2 did not run'],
    ['=== 1 failed, 2 passed in 0.10s ===', '=== 1 failed, 2 passed in 0.10s ==='],
    ['=== 2 passed, 1 error in 0.10s ===', '=== 2 passed, 1 error in 0.10s ==='],
    [`     Errors  1 error\n${vitest}`, 'Errors  1 error'],
    [`FAIL src/a.test.ts\n${jest}`, 'FAIL src/a.test.ts'],
    ['not ok 1 - x\n# tests 1\n# pass 1\n# fail 0', 'not ok 1'],
    ['# tests 2\n# pass 1\n# fail 1', '# fail 1'],
    ['Error: No tests found', 'Error: No tests found'],
    ['3 passed\nError: module missing', 'Error: [testo omesso]'],
  ]) {
    assert.deepEqual(summaries(output), [], output);
    assert.equal(rejectedLine(output), line);
  }
  assert.match(rejectedLine('building…'), /assente, tagliato o incompleto/);
  // The receipt stays on disk and is read again: what a test prints or is called may be somebody's data.
  for (const [output, line] of [
    ['FAIL accesso di Mario Rossi password=Segreta!9', 'FAIL [testo omesso]'],
    ['FAIL  |web| src/a.test.ts > accesso di Mario Rossi', 'FAIL src/a.test.ts [testo omesso]'],
    ['not ok 12 - accesso di Mario Rossi', 'not ok 12'],
    ['Error: Mario Rossi password=Segreta!9', 'Error: [testo omesso]'],
    ['Error: No tests found for Mario Rossi', 'Error: No tests found'],
    ['1 failed (Mario Rossi)', '1 failed'],
    ['# fail 12', '# fail 12'],
  ]) assert.equal(rejectedLine(output), line, output);
});

test('a test about zero or about failing does not void the run; a run of zero tests does', () => {
  for (const noise of ['# Subtest: a list with 0 tests shows a hint', '✔ a list with 0 tests shows a hint (0.2ms)', '✓ badge shows 0 passed when empty 2ms', 'fail: retry policy', 'Not ok yet, retrying', 'ran 0 tests of the import, as expected'])
    for (const summary of [vitest, jest, '12 passed (3.1s)', 'ℹ tests 1\nℹ pass 1\nℹ fail 0']) assert.equal(summaries(`${noise}\n${summary}`).length > 0, true, `${noise} / ${summary}`);
  assert.equal(summaries('Test Suites: 1 passed, 1 total\nTests:       3 passed, 3 total\nSnapshots:   0 total\nTime:        0.5 s').length, 1);
  for (const output of ['# tests 0\n# pass 0\n# fail 0', '0 passed (0)\n3 passed', '0 tests\n3 passed', 'Ran 0 tests in 0.00s\n3 passed', 'ran 0 tests\n3 passed', '3 passed\nRan 0 tests across 1 file. [5.00ms]', 'not ok 2 - x\n3 passed', 'FAIL a.test.ts\n3 passed']) assert.deepEqual(summaries(output), [], output);
});

test('pytest: warnings, a filter and a long run are green; skipped and failed are not', () => {
  for (const end of ['3 passed, 1 warning in 0.10s', '3 passed, 2 warnings in 0.10s', '3 passed in 65.12s (0:01:05)', '1 passed, 5 deselected in 0.02s', '1 passed, 5 deselected, 1 warning in 75.00s (0:01:15)'])
    for (const line of [end, `===== ${end} =====`]) assert.deepEqual(summaries(line, 'pytest tests/test_a.py'), [line]);
  for (const end of ['5 deselected in 0.02s', '2 passed, 1 skipped, 1 warning in 0.10s', '1 failed, 2 passed, 1 warning in 0.10s', '2 passed, 1 xfailed in 0.10s', '2 passed, 1 xpassed in 0.10s', '2 passed, 1 warning, 1 error in 0.10s'])
    assert.deepEqual(summaries(`===== ${end} =====`, 'pytest'), [], end);
});

test('verbose pytest and a disabled watch run tests; the version and a real watch do not', () => {
  for (const command of ['pytest -v', 'pytest tests/test_a.py -v', 'python3 -m pytest -v', 'uv run pytest -v', 'npm test -- --watchAll=false', 'npx vitest run --watch=false']) assert.equal(isTestCommand(command), true, command);
  for (const command of ['pytest -V', 'pytest --version', 'pytest -v --collect-only', 'npx jest -v', 'npm test -- --watchAll', 'npx vitest run --watch', 'npx vitest run --watch=true', 'npm test -- --watch=false --watchAll']) assert.equal(isTestCommand(command), false, command);
  const grants = ['Bash(npx vitest run:*)'];
  assert.deepEqual(deniedCommands('`npx vitest run --watch=false` `npx vitest run --watch`', grants), ['npx vitest run --watch']);
});

test('two unittest runs, one of them empty, prove nothing', () => {
  assert.deepEqual(summaries('Ran 0 tests in 0.000s\n\nOK\nRan 3 tests in 0.010s\n\nOK', 'python3 -m unittest'), []);
  assert.equal(summaries('Ran 3 tests in 0.010s\n\nOK', 'python3 -m unittest').length, 1);
});
