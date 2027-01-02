import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// A space in the name of the project folder becomes %20 there, and the file is not found.
test('no file of the harness takes its own path from the address', () => {
  const here = new URL('.', import.meta.url);
  const wrong = readdirSync(here).filter((name) => name.endsWith('.mjs') && /import\.meta\.url\)\s*\.pathname/.test(readFileSync(new URL(name, here), 'utf8')));
  assert.deepEqual(wrong, [], 'usa fileURLToPath');
});
