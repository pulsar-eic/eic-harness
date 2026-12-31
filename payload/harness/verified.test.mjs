import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TICKET_PATTERN, passedTickets, verifierEntry } from './verified.mjs';

test('the latest verdict per ticket wins; only PASS counts', () => {
  const log = [
    verifierEntry({ ts: 't1', head: 'a', slug: 's', ticket: 'T1', verdict: 'FAIL', line: 'x' }),
    verifierEntry({
      ts: 't2',
      head: 'b',
      slug: 's',
      ticket: 'T1',
      verdict: 'PASS',
      line: '# fail 0',
    }),
    verifierEntry({ ts: 't3', head: 'c', slug: 's', ticket: 'T2', verdict: 'PASS', line: 'ok' }),
    verifierEntry({ ts: 't4', head: 'd', slug: 's', ticket: 'T2', verdict: 'FAIL', line: 'rosso' }),
    'not json',
  ].join('');
  assert.deepEqual([...passedTickets(log)], [['s T1', 'b']]);
});

test('lettered sub-tickets can be recorded, malformed ones cannot', () => {
  for (const ok of ['T1', 'T6', 'T6b', 'T21']) assert.ok(TICKET_PATTERN.test(ok), ok);
  for (const bad of ['6', 'T', 'T6B', 'T6bc', 'T6-b', 't6b', ''])
    assert.ok(!TICKET_PATTERN.test(bad), bad);
});

test('incomplete or wrong-model structured receipts cannot unlock a ticket', () => {
  const receipt = (checks) =>
    verifierEntry({
      ts: 't',
      head: 'a',
      slug: 's',
      ticket: 'T1',
      verdict: 'PASS',
      evidence: { level: 'ordinary', checks },
    });
  const check = {
    agent: 'verifier',
    model: 'claude-sonnet-4-6',
    verdict: 'PASS',
    proof: 'a'.repeat(64),
  };
  assert.equal(passedTickets(receipt([check])).size, 1);
  assert.equal(passedTickets(receipt([])).size, 0);
  assert.equal(passedTickets(receipt([{ ...check, model: 'claude-opus-4-7' }])).size, 0);
});
