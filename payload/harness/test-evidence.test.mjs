import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rejectedLine, summaries } from './test-evidence.mjs';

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
    ['not ok 1 - x\n# tests 1\n# pass 1\n# fail 0', 'not ok 1 - x'],
    ['# tests 2\n# pass 1\n# fail 1', '# fail 1'],
    ['Error: No tests found', 'Error: No tests found'],
    ['3 passed\nError: module missing', 'Error: module missing'],
  ]) {
    assert.deepEqual(summaries(output), [], output);
    assert.equal(rejectedLine(output), line);
  }
  assert.match(rejectedLine('building…'), /assente, tagliato o incompleto/);
  assert.equal(rejectedLine('FAIL mario@example.com 12345678'), 'FAIL [email] [numero]');
});
