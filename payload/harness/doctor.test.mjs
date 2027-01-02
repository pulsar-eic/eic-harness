import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { breakerCheck, classify, codexBinaryCheck, codexPluginCheck, commitGateCheck, graphCheck, graphHooksCheck, readHooks, summarize, shadowedSkillsCheck, toolsCheck } from './doctor.mjs';

test('the discovery graph: missing is red, behind is a warning, at HEAD is OK', () => {
  assert.equal(graphCheck('graphify', null, 'h1').status, 'ROSSO');
  assert.equal(graphCheck('graphify', 'h0aaaaaaaa', 'h1bbbbbbbb').status, 'WARN');
  assert.equal(graphCheck('graphify', 'h1', 'h1').status, 'OK');
});

test('a graph left behind by a failed refresh is red with the reason; at HEAD the old failure is moot', () => {
  const failed = graphCheck('graphify', 'h0aaaaaaaa', 'h1bbbbbbbb', 'would shrink the graph\n');
  assert.equal(failed.status, 'ROSSO');
  assert.match(failed.detail, /ultimo refresh fallito: would shrink the graph/);
  assert.equal(graphCheck('graphify', 'h1', 'h1', 'old').status, 'OK');
});

test('all green, or only warnings, is healthy with exit 0', () => {
  const { text, exitCode } = summarize([
    { name: 'a', status: 'OK', detail: '' },
    { name: 'bozze', status: 'WARN', detail: 'x.md' },
  ]);
  assert.equal(exitCode, 0);
  assert.match(text, /harness:doctor: sano$/);
});

test('a red check fails the run and is named', () => {
  const { text, exitCode } = summarize([
    { name: 'contratto', status: 'ROSSO', detail: 'manca intent.md' },
    { name: 'test', status: 'OK', detail: '' },
  ]);
  assert.equal(exitCode, 1);
  assert.match(text, /ROSSO contratto — manca intent\.md/);
  assert.match(text, /1 controlli rossi \(contratto\)/);
});

test('a sandbox failure is ENV, not a fault, and only inside the sandbox', () => {
  const output = 'Harness validation failed: .claude/settings.local.json: must be a regular file\n';
  assert.equal(classify('contratto', { ok: false, output, sandboxed: true }).status, 'ENV');
  assert.equal(classify('contratto', { ok: false, output, sandboxed: false }).status, 'ROSSO');
  assert.equal(classify('contratto', { ok: false, output: 'manca intent.md', sandboxed: true }).status, 'ROSSO');
  // EROFS is the sandbox even where settings.local.json is a real file (main checkout).
  const erofs = "npm error code EROFS\nnpm error syscall open\nnot ok 4 - Context7 direct MCP\n";
  assert.equal(classify('test', { ok: false, output: erofs, sandboxed: false }).status, 'ENV');
  assert.equal(
    classify('test', { ok: false, output: "EACCES: Read-only file system, open '/x'", sandboxed: false }).status,
    'ENV',
  );
  const { text, exitCode } = summarize([classify('contratto', { ok: false, output, sandboxed: true })]);
  assert.equal(exitCode, 0);
  assert.match(text, /1 limiti della sandbox: rilancia fuori sandbox/);
});

test('a failing test run names its first failing test', () => {
  const output = 'ok 1 - a\nnot ok 2 - accepts the cutover\n# pass 1\n# fail 1\n# duration_ms 20\n';
  assert.equal(classify('test', { ok: false, output, sandboxed: false }).detail, 'not ok 2 - accepts the cutover');
  const inner = "    ok 1 - a\n    not ok 2 - a slow page\n      ---\n      error: |-\n        passo 2 a 360px\n      ...\nnot ok 1 - in a browser\n  ---\n  error: '1 subtest failed'\n";
  assert.equal(classify('test', { ok: false, output: inner, sandboxed: false }).detail, 'not ok 2 - a slow page: passo 2 a 360px');
});

test('an open Codex breaker is red until its retry time', () => {
  const now = Date.parse('2026-10-04T03:00:00Z');
  assert.equal(breakerCheck(null, now).status, 'OK');
  assert.equal(breakerCheck({ retryAt: '2026-10-04T02:00:00Z' }, now).status, 'OK');
  const open = breakerCheck({ retryAt: '2026-10-04T05:00:00Z' }, now);
  assert.equal(open.status, 'ROSSO');
  assert.match(open.detail, /harness\/run review/);
});

test('a missing codex binary is red even with the breaker closed', () => {
  const missing = codexBinaryCheck({ status: null, error: { code: 'ENOENT' }, stdout: '' }, 'codex');
  assert.equal(missing.status, 'ROSSO');
  assert.match(missing.detail, /codex non trovato/);
  assert.match(missing.detail, /HARNESS_CODEX_BIN/);
  const present = codexBinaryCheck({ status: 0, stdout: 'codex-cli 0.171.0\n' }, 'codex');
  assert.equal(present.status, 'OK');
  assert.equal(present.detail, 'codex-cli 0.171.0');
});

test('a missing codex plugin is red: the stop gate would skip the review in silence', () => {
  const missing = codexPluginCheck(null);
  assert.equal(missing.status, 'ROSSO');
  assert.match(missing.detail, /claude plugin install codex@openai-codex/);
  const present = codexPluginCheck('/home/.claude/plugins/cache/openai-codex/codex/1.0.6');
  assert.equal(present.status, 'OK');
  assert.equal(present.detail, '1.0.6');
});

test('doctor reads the outer TAP summary and ignores nested diagnostics', async () => {
  const { suiteCounts } = await import('./doctor.mjs');
  assert.deepEqual(suiteCounts('# pass 1\n# fail 0\n# duration_ms 1\n# pass 280\n# fail 2\n'), ['280','2']);
  assert.equal(suiteCounts('# # pass 1\n# # fail 0\n'), null);
});

test('a personal skill that hides one of the project is red', () => {
  assert.equal(shadowedSkillsCheck(['design', 'implementa'], ['design', 'video']).status, 'ROSSO');
  assert.match(shadowedSkillsCheck(['design'], ['design']).detail, /^design:/);
  assert.equal(shadowedSkillsCheck(['implementa'], ['video']).status, 'OK');
});

test('a clone without programs or commit gate is red; a pre-commit of the project is a warning', () => {
  assert.equal(toolsCheck(true).status, 'OK');
  assert.match(toolsCheck(false).detail, /install\.sh/);
  assert.equal(commitGateCheck('').status, 'ROSSO');
  assert.equal(commitGateCheck('#!/bin/sh\nnpx lint-staged\n').status, 'WARN');
  assert.equal(commitGateCheck('npx lint-staged\nharness/run commit-gate || exit 1\n').status, 'OK');
});

test('graph hooks: missing is red, the ones of the project are a warning with the line to add', (t) => {
  const ours = '"$root/harness/refresh-graphs.sh" --git-hook\n';
  assert.equal(graphHooksCheck({ 'post-commit': ours, 'post-merge': `echo mine\nharness/refresh-graphs.sh --git-hook\n` }).status, 'OK');
  assert.equal(graphHooksCheck({ 'post-commit': '', 'post-merge': 'echo mine' }).status, 'ROSSO');
  const foreign = graphHooksCheck({ 'post-commit': 'git lfs post-commit "$@"', 'post-merge': ours });
  assert.equal(foreign.status, 'WARN');
  assert.match(foreign.detail, /post-commit .*`harness\/refresh-graphs\.sh --git-hook`/);

  const root = mkdtempSync(path.join(tmpdir(), 'doctor-hooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // A global core.hooksPath is never written, so nothing there can be "missing".
  const global = readHooks(path.join(root, 'project'), path.join(root, 'global'), path.join(root, 'project/.git'));
  assert.equal(global.outside, true);
  assert.equal(graphHooksCheck(global.hooks, global).status, 'WARN');
  assert.match(commitGateCheck(global.hooks['pre-commit'], global).detail, /`\[ ! -x harness\/run \] \|\| harness\/run commit-gate \|\| exit 1` in /);
  // Husky: the line the user adds is in the folder above the one Git runs.
  mkdirSync(path.join(root, 'project/.husky/_'), { recursive: true });
  writeFileSync(path.join(root, 'project/.husky/_/pre-commit'), '. "$(dirname "$0")/h"\n');
  const husky = () => readHooks(path.join(root, 'project'), path.join(root, 'project/.husky/_'), path.join(root, 'project/.git'));
  assert.match(commitGateCheck(husky().hooks['pre-commit'], husky()).detail, /\.husky$/);
  writeFileSync(path.join(root, 'project/.husky/pre-commit'), 'harness/run commit-gate || exit 1\n');
  assert.equal(commitGateCheck(husky().hooks['pre-commit'], husky()).status, 'OK');
});
