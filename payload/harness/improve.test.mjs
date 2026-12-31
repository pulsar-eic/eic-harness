import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { route } from './skill-route.mjs';

const vendor = (name) => readFileSync(new URL('./vendor/self-improve/' + name, import.meta.url));
const run = (input) =>
  spawnSync('python3', ['-IB', 'improve.py'], {
    cwd: new URL('.', import.meta.url),
    input,
    encoding: 'utf8',
  });

test('project learning skills do not trigger coding strategies', () => {
  for (const name of ['self-improve', 'napkin']) {
    assert.deepEqual(route([name]), { skills: [name], guides: [] });
  }
});

test('pinned upstream extractor reports only event positions and types', () => {
  const script = vendor('extract_session_failures.py');
  assert.equal(
    createHash('sha1').update('blob ' + script.length + '\0').update(script).digest('hex'),
    '2684ca56d08df69882f8dabe476a15bfafa8afec',
  );
  const result = run(vendor('session-with-friction.jsonl'));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    total: 4,
    events: [
      { line: 2, kind: 'ERROR' },
      { line: 3, kind: 'CORRECTION' },
      { line: 5, kind: 'INTERRUPTED' },
      { line: 6, kind: 'CORRECTION' },
    ],
  });
});

test('Italian hints and malformed records never echo supplied text', () => {
  const input = JSON.stringify({ type: 'user', message: { content: 'Hai sbagliato FAKE_VALUE' } });
  const result = run(input);
  assert.equal(JSON.parse(result.stdout).total, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_VALUE/);
  for (const invalid of ['', 'FAKE_VALUE', 'null', 'x'.repeat(4194305)]) {
    const failure = run(invalid);
    assert.equal(failure.status, 1);
    assert.equal(failure.stdout, '');
    assert.doesNotMatch(failure.stderr, /FAKE_VALUE|Traceback/);
  }
});
