import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { superviseSync, WORK_FILE } from './supervise.mjs';

const node = (script, options) => superviseSync(process.execPath, ['-e', script], { timeout: 20_000, ...options });
function folder(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'supervise-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('what a program says and how it ends come through', () => {
  const { status, stdout, stderr, error } = node('console.log("fuori"); console.error("dentro"); process.exitCode = 3');
  assert.deepEqual([status, stdout, stderr, error], [3, 'fuori\n', 'dentro\n', undefined]);
});

test('a work already stopped starts nothing', (t) => {
  const dir = folder(t);
  const env = { ...process.env, [WORK_FILE]: path.join(dir, 'lavora') };
  const go = () => node('require("fs").writeFileSync("partito", "")', { cwd: dir, env });
  assert.equal(go().error?.code, 'ECANCELED');
  assert.ok(!existsSync(path.join(dir, 'partito')));
  writeFileSync(env[WORK_FILE], '');
  assert.equal(go().status, 0);
  assert.ok(existsSync(path.join(dir, 'partito')));
});

test('a program that prints its environment is not taken for the end of the work', () => {
  const print = 'console.error(process.env.HARNESS_SUPERVISED);';
  assert.equal(node(print).status, 0);
  const { error, stderr } = node(`${print} console.error("x".repeat(100000)); setTimeout(() => {}, 9000)`, { maxBuffer: 5000 });
  assert.equal(error?.code, 'ENOBUFS');
  assert.match(stderr, /supervise-/);
});

test('what a program started is found also when its PATH is empty', (t) => {
  const dir = folder(t);
  const script = 'const c = require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], { detached: true, stdio: "ignore" }); require("fs").writeFileSync("figlio", String(c.pid)); c.unref()';
  assert.equal(node(script, { cwd: dir, env: { ...process.env, PATH: dir } }).status, 0);
  assert.throws(() => process.kill(Number(readFileSync(path.join(dir, 'figlio'), 'utf8')), 0), { code: 'ESRCH' });
});
