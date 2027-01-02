import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Node 20 does not have it, and the gate does without.
const sqlite = await import('node:sqlite').catch(() => null);

import {
  decide,
  decisiveLine,
  failureText,
  brokerProcesses,
  brokerClients,
  closeIdleBrokers,
  nextBackoffMs,
  parseRetryAt,
  parseReviewOutput,
  closeGateSessions,
  reviewModel,
  run,
  taskTimeoutMs,
} from './codex-stop-gate.mjs';

test('a failed task keeps its decisive line, not just the exit code', () => {
  assert.equal(decisiveLine('starting\n\nError: 429 usage limit reached\n'), 'Error: 429 usage limit reached');
  assert.equal(decisiveLine(''), 'no output');
  assert.equal(decisiveLine('{\n  "error": "thread/start failed"\n}\n'), '"error": "thread/start failed"');
  assert.equal(decisiveLine('x'.repeat(500)).length, 160);
});

const NOW = Date.parse('2026-09-24T10:00:00Z');
const USAGE_LIMIT =
  'ERROR: You’ve hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Sep 27th, 2026 6:16 PM.';

test('parseRetryAt reads the exact message Codex printed on 23/09/2026', () => {
  assert.deepEqual(parseRetryAt(USAGE_LIMIT), new Date(2026, 8, 27, 18, 16));
  assert.deepEqual(parseRetryAt('try again at Jan 1st, 2027 12:05 AM'), new Date(2027, 0, 1, 0, 5));
  assert.equal(parseRetryAt('ERROR: something else'), null);
});

test('parseReviewOutput keeps the plugin contract', () => {
  assert.deepEqual(parseReviewOutput('ALLOW: no code changes'), { verdict: 'allow' });
  assert.deepEqual(parseReviewOutput('BLOCK: missing test\nmore'), {
    verdict: 'block',
    reason: 'missing test\nmore',
  });
  assert.equal(parseReviewOutput('').verdict, 'failed');
  assert.equal(parseReviewOutput('maybe').verdict, 'failed');
});

test('a real BLOCK still blocks and never touches the probe', () => {
  const result = decide({
    now: NOW,
    breaker: null,
    runTask: () => ({ verdict: 'block', reason: 'missing test' }),
    probe: () => assert.fail('probe must not run'),
  });
  assert.equal(result.block, true);
  assert.equal(result.reason, 'missing test');
});

test('quota exhausted: no block, review ABSENT, breaker until Codex retry time', () => {
  const result = decide({
    now: NOW,
    breaker: null,
    runTask: () => ({ verdict: 'failed', reason: 'task exit 1' }),
    probe: () => USAGE_LIMIT,
  });
  assert.equal(result.block, false);
  assert.equal(result.absent, true);
  assert.equal(result.breaker.retryAt, new Date(2026, 8, 27, 18, 16).toISOString());
  assert.equal(result.breaker.cause, 'usage limit');
});

test('open breaker skips Codex entirely: zero task, zero probe', () => {
  const result = decide({
    now: NOW,
    breaker: { retryAt: '2026-09-27T16:16:00.000Z' },
    runTask: () => assert.fail('task must not run'),
    probe: () => assert.fail('probe must not run'),
  });
  assert.equal(result.block, false);
  assert.equal(result.absent, true);
});

test('unknown failure backs off exponentially up to six hours', () => {
  assert.equal(nextBackoffMs(undefined), 15 * 60 * 1000);
  assert.equal(nextBackoffMs(15 * 60 * 1000), 30 * 60 * 1000);
  assert.equal(nextBackoffMs(5 * 60 * 60 * 1000), 6 * 60 * 60 * 1000);
  const result = decide({
    now: NOW,
    breaker: { retryAt: '2026-09-24T09:00:00Z', backoffMs: 15 * 60 * 1000 },
    runTask: () => ({ verdict: 'failed', reason: 'no output' }),
    probe: () => 'network error',
  });
  assert.equal(result.block, false);
  assert.equal(result.breaker.backoffMs, 30 * 60 * 1000);
  assert.equal(result.breaker.retryAt, new Date(NOW + 30 * 60 * 1000).toISOString());
});

test('success after an expired breaker closes it', () => {
  const result = decide({
    now: NOW,
    breaker: { retryAt: '2026-09-24T09:00:00Z', backoffMs: 60 * 60 * 1000 },
    runTask: () => ({ verdict: 'allow' }),
    probe: () => assert.fail('probe must not run'),
  });
  assert.deepEqual(result, { block: false, absent: false, breaker: null });
});

// A stand-in plugin root: the real prompt module is not under test here.
function fakePlugin(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'codex-stop-gate-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(path.join(base, 'plugin/scripts/lib'), { recursive: true });
  mkdirSync(path.join(base, 'git'), { recursive: true });
  writeFileSync(
    path.join(base, 'plugin/scripts/lib/prompts.mjs'),
    "export const loadPromptTemplate = () => 'review {{CLAUDE_RESPONSE_BLOCK}}';\n" +
      'export const interpolateTemplate = (template, vars) => template.replace(\'{{CLAUDE_RESPONSE_BLOCK}}\', vars.CLAUDE_RESPONSE_BLOCK);\n',
  );
  return { pluginRoot: path.join(base, 'plugin'), gitDir: path.join(base, 'git') };
}

function harness(t, { local = { block: false }, env = {}, elapsedMs = 0 } = {}) {
  const plugin = fakePlugin(t);
  const spawned = [];
  const out = [];
  let clock = 1_000_000;
  const localCalls = [];
  let closed = 0;
  const deps = {
    closeReviews: () => {
      closed += 1;
    },
    env,
    now: () => {
      const value = clock;
      clock += elapsedMs;
      elapsedMs = 0;
      return value;
    },
    spawn: (command, args, options) => {
      spawned.push({ command, args, options });
      return { status: 0, stdout: JSON.stringify({ rawOutput: 'ALLOW: ok' }), stderr: '' };
    },
    runLocalGates: (input, gateDeps) => {
      localCalls.push({ input, env: gateDeps.env });
      return local;
    },
    pluginRoot: () => plugin.pluginRoot,
    gitDir: () => plugin.gitDir,
    stdout: (text) => out.push(text),
    stderr: () => {},
  };
  return { deps, spawned, out, localCalls, closed: () => closed };
}

const companion = (spawned) => spawned.filter((s) => s.args.some((a) => String(a).endsWith('codex-companion.mjs')));

test('a local gate that blocks prints its block and never starts codex-companion', async (t) => {
  const h = harness(t, { local: { block: true, reason: 'Typecheck rosso in apps/api' } });
  await run({ cwd: '/repo' }, h.deps);
  assert.deepEqual(companion(h.spawned), []);
  assert.deepEqual(h.out.map((line) => JSON.parse(line)), [
    { decision: 'block', reason: 'Typecheck rosso in apps/api' },
  ]);
});

test('local gates pass: the Codex path runs as before', async (t) => {
  const h = harness(t);
  await run({ cwd: '/repo', last_assistant_message: 'fatto' }, h.deps);
  assert.equal(h.localCalls.length, 1);
  assert.equal(companion(h.spawned).length, 1);
  assert.deepEqual(h.out, [], 'ALLOW prints nothing');
});

test('HARNESS_CODEX_STOP_GATE=0 turns off the review, not the local gates', async (t) => {
  const h = harness(t, { env: { HARNESS_CODEX_STOP_GATE: '0' } });
  await run({ cwd: '/repo' }, h.deps);
  assert.equal(h.localCalls.length, 1);
  assert.deepEqual(h.spawned, []);
});

test('the Codex task gets what the local gates left of the 900 s hook', async (t) => {
  assert.equal(taskTimeoutMs(100_000), 740_000);
  assert.equal(taskTimeoutMs(899_000), 60_000);
  const h = harness(t, { elapsedMs: 100_000 });
  await run({ cwd: '/repo' }, h.deps);
  assert.equal(companion(h.spawned)[0].options.timeout, 740_000);
});

test('the Codex task runs on the review_model of .codex/config.toml', async (t) => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  assert.equal(reviewModel(repo), 'gpt-6.3-astra');
  assert.equal(reviewModel('/nonexistent'), null);
  // Not in the project itself: when its last change was already reviewed there is no task to look at.
  const cwd = mkdtempSync(path.join(tmpdir(), 'review-model-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync(path.join(repo, '.codex/config.toml'), path.join(cwd, '.codex/config.toml'));
  const h = harness(t);
  await run({ cwd }, h.deps);
  const args = companion(h.spawned)[0].args;
  assert.deepEqual(args.slice(1, 5), ['task', '--json', '--model', 'gpt-6.3-astra']);
});

test('brokerProcesses finds only the plugin broker, with its socket', () => {
  const ps = [
    '  5 /n/bin/node /u/.claude/plugins/cache/openai-codex/codex/1.0.6/scripts/app-server-broker.mjs serve --endpoint unix:/t/cxc-a/broker.sock --cwd /repo --pid-file /t/cxc-a/broker.pid',
    '  6 /v/codex app-server',
    '  4 /n/bin/node /other/scripts/app-server-broker.mjs serve --endpoint unix:/t/other.sock --cwd /repo',
    '  7 zsh -c grep app-server-broker.mjs serve --endpoint unix:/t/x.sock',
    '  8 /n/bin/node /p/scripts/codex-companion.mjs task --json app-server-broker.mjs serve --endpoint unix:/t/y.sock',
    '  9 /v/codex',
  ].join('\n');
  assert.deepEqual(brokerProcesses(ps), [{ pid: 5, socket: '/t/cxc-a/broker.sock' }]);
});

test('brokerClients cannot tell when lsof fails, even with a partial output', () => {
  const broker = { pid: 5, socket: '/t/b.sock' };
  const look = (result) => brokerClients(broker, { platform: 'darwin', spawn: () => ({ stderr: '', ...result }) });
  const listening = 'p5\nf17\nn/t/b.sock\n';
  assert.equal(look({ status: 0, stdout: listening }), 0);
  assert.equal(look({ status: 0, stdout: `${listening}f18\nn/t/b.sock\n` }), 1);
  assert.equal(look({ status: 1, stdout: listening }), null);
  assert.equal(look({ status: null, signal: 'SIGTERM', error: new Error('ETIMEDOUT'), stdout: listening }), null);
  assert.equal(look({ status: 0, stdout: listening, stderr: 'lsof: WARNING: cannot read' }), null);
  assert.equal(look({ status: 0, stdout: '' }), null);
});

test('closeIdleBrokers closes only a broker seen without clients twice', async () => {
  // pid -> clients at the first and second look; null is "cannot tell".
  const looks = { 1: [0, 0], 2: [1, 1], 3: [0, 1], 4: [null, null], 5: [0, null] };
  const seen = {};
  const killed = [];
  const closed = await closeIdleBrokers({
    list: () => Object.keys(looks).map((pid) => ({ pid: Number(pid), socket: `/t/${pid}` })),
    clients: ({ pid }) => looks[pid][(seen[pid] = (seen[pid] ?? -1) + 1)],
    wait: async () => {},
    kill: (pid) => killed.push(pid),
  });
  assert.deepEqual(killed, [1]);
  assert.deepEqual(closed, [1]);
});

test('closeIdleBrokers survives a broker that is already gone', async () => {
  const closed = await closeIdleBrokers({
    list: () => [{ pid: 1, socket: '/t/1' }],
    clients: () => 0,
    wait: async () => {},
    kill: () => {
      throw new Error('ESRCH');
    },
  });
  assert.deepEqual(closed, []);
});

test('a real broker is kept while a client is connected and closed after it leaves', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'app-server-broker.mjs');
  const socket = path.join(dir, 'broker.sock');
  writeFileSync(
    script,
    "import net from 'node:net';\nnet.createServer(() => {}).listen(process.argv[4].slice(5), () => console.log('up'));\n",
  );
  const broker = spawn(process.execPath, [script, 'serve', '--endpoint', `unix:${socket}`], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => broker.kill('SIGKILL'));
  await once(broker.stdout, 'data');
  const mine = { pid: broker.pid, socket };
  // Only the broker of this test: the real ones of the machine are not touched.
  const sweep = () => closeIdleBrokers({ list: () => [mine], wait: async () => {} });

  const client = connect(socket);
  await once(client, 'connect');
  if (brokerClients(mine) === null) return t.skip('no way to count socket clients on this machine');
  assert.equal(brokerClients(mine), 1);
  assert.deepEqual(await sweep(), []);

  client.destroy();
  while (brokerClients(mine) !== 0) await new Promise((resolve) => setTimeout(resolve, 50));
  const exit = once(broker, 'exit');
  assert.deepEqual(await sweep(), [broker.pid]);
  await exit;
});

test('every outcome of the review is saved before the finished reviews are closed', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const h = harness(t);
  const cwd = h.deps.gitDir();
  execFileSync('git', ['init', '-q', '-b', 'wt/demo'], { cwd });
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'demo'],
    { cwd },
  );
  const read = (file) => {
    try {
      return readFileSync(path.join(cwd, file), 'utf8');
    } catch {
      return '';
    }
  };
  const atClose = [];
  h.deps.closeReviews = () => atClose.push(read('.git/codex-findings.jsonl') + read('codex-review-absent.log'));
  for (const rawOutput of ['ALLOW: only docs', 'BLOCK: bad\n- crew', 'maybe']) {
    h.deps.spawn = () => ({ status: 0, stdout: JSON.stringify({ rawOutput, threadId: 'thread-1' }), stderr: '' });
    // Each review needs something new to look at.
    writeFileSync(path.join(cwd, 'work.txt'), rawOutput);
    await run({ cwd }, h.deps);
  }
  assert.equal(atClose.length, 3);
  const events = atClose[1].trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(events.map(({ kind, text, thread }) => ({ kind, text, thread })), [
    { kind: 'allow', text: 'only docs', thread: 'thread-1' },
    { kind: 'block', text: '- crew', thread: 'thread-1' },
  ]);
  assert.match(atClose[0], /"kind":"allow"/);
  assert.match(atClose[2], /ASSENTE: unexpected answer: maybe/);
});

test('an open breaker still closes the reviews left behind', async (t) => {
  const h = harness(t);
  writeFileSync(path.join(h.deps.gitDir(), 'codex-gate-breaker.json'), JSON.stringify({ retryAt: '2999-01-01T00:00:00Z' }));
  await run({ cwd: '/repo' }, h.deps);
  assert.deepEqual(companion(h.spawned), []);
  assert.equal(h.closed(), 1);
});

test('failureText reads the message of a failed task from its JSON stdout', () => {
  const stdout = JSON.stringify({ status: 1, rawOutput: 'Error: thread/start failed', reasoningSummary: [] }, null, 2);
  assert.equal(failureText({ stdout, stderr: '' }), 'Error: thread/start failed');
  assert.equal(failureText({ stdout: 'x', stderr: 'boom\n' }), 'boom');
  assert.equal(failureText({ stdout: '', stderr: '' }), 'no output');
});

test('closeGateSessions ends only active sessions whose every prompt is the gate review', { skip: !sqlite && 'this Node has no node:sqlite' }, async (t) => {
  const { DatabaseSync } = sqlite;
  const { mkdtempSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-engram-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'engram.db');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, ended_at TEXT);
           CREATE TABLE user_prompts (id INTEGER PRIMARY KEY, session_id TEXT, content TEXT);
           INSERT INTO sessions (id) VALUES ('gate'), ('work'), ('mixed'), ('done');
           UPDATE sessions SET ended_at = 'x' WHERE id = 'done';`);
  const gate = '<task>\nRun a stop-gate review of the previous Claude turn.\n</task>';
  const ins = db.prepare('INSERT INTO user_prompts (session_id, content) VALUES (?, ?)');
  ins.run('gate', gate);
  ins.run('work', 'fix the bug');
  ins.run('mixed', gate);
  ins.run('mixed', 'fix the bug');
  ins.run('done', gate);
  db.close();
  assert.equal(closeGateSessions(file), 1);
  const check = new DatabaseSync(file);
  const open = check.prepare('SELECT id FROM sessions WHERE ended_at IS NULL ORDER BY id').all().map((r) => r.id);
  check.close();
  assert.deepEqual(open, ['mixed', 'work']);
  assert.equal(closeGateSessions(path.join(dir, 'missing.db')), 0);
});

test('a plugin that is not installed is logged as an absent review', async (t) => {
  const h = harness(t);
  const errors = [];
  await run({ cwd: '/repo' }, { ...h.deps, pluginRoot: () => null, stderr: (text) => errors.push(text) });
  assert.deepEqual(companion(h.spawned), []);
  assert.match(errors.join(''), /review Codex ASSENTE: plugin codex@openai-codex not installed/);
  const gitDir = h.deps.gitDir();
  assert.match(readFileSync(path.join(gitDir, 'codex-review-absent.log'), 'utf8'), /ASSENTE: plugin codex@openai-codex not installed/);
});

test('Stop delivers the entire T9 report even if the journal cannot be written', async (t) => {
  const h = harness(t);
  const reason = 'AC09\r\n- service.ts:243 squadra\r\n- resolver.ts:242 280 € invece di 560 €\r\nServono due test.';
  h.deps.spawn = () => ({status:0, stdout:JSON.stringify({rawOutput:'BLOCK: '+reason})});
  await run({cwd:'/missing-repository'}, h.deps);
  assert.equal(h.out.length, 1);
  const result = JSON.parse(h.out[0]);
  assert.equal(result.decision,'block');
  assert.ok(result.reason.includes(reason));
});

test('Stop persists separate findings on the reviewed branch across ALLOW and checkout', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { findingHint } = await import('./review-findings.mjs');
  const h = harness(t);
  const cwd = h.deps.gitDir();
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'wt/demo');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'demo');
  const before = git('rev-parse', '--short=9', 'HEAD');
  const allow = h.deps.spawn;
  h.deps.spawn = () => {
    git('checkout', '-qb', 'wt/other');
    return { status: 0, stdout: JSON.stringify({ rawOutput: 'BLOCK: AC09\n- crew\n- quantity' }) };
  };
  await run({ cwd, last_assistant_message: 'private transcript' }, h.deps);
  const result = JSON.parse(h.out[0]);
  assert.equal(result.decision, 'block');
  const ids = result.reason.match(/[a-f0-9]{16}/g);
  assert.equal(ids.length, 2);
  assert.equal(findingHint(cwd), '');
  git('checkout', '-q', 'wt/demo');
  h.deps.spawn = allow;
  await run({ cwd }, h.deps);
  const hint = findingHint(cwd);
  for (const id of ids) assert.ok(hint.includes(id + ' @ ' + before));
  assert.match(hint, /crew[\s\S]*quantity/);
  const log = path.join(cwd, '.git/codex-findings.jsonl');
  assert.doesNotMatch(readFileSync(log, 'utf8'), /private transcript/);
  writeFileSync(log, 'broken');
  assert.match(findingHint(cwd), /Registro Codex illeggibile/);
});

test('background work under way: no review, nothing printed', async (t) => {
  const h = harness(t, { local: { block: false, waiting: true } });
  await run({ cwd: '/repo' }, h.deps);
  assert.deepEqual(h.out, []);
  assert.deepEqual(companion(h.spawned), []);
});

test('the message of the open-work gate reaches the user, after the review', async (t) => {
  const h = harness(t, { local: { block: false, notice: 'Lavoro finito.' } });
  await run({ cwd: '/repo' }, h.deps);
  assert.equal(companion(h.spawned).length, 1);
  assert.deepEqual(h.out.map((text) => JSON.parse(text)), [{ systemMessage: 'Lavoro finito.' }]);
});

test('a turn that changed nothing is not reviewed; a change, a commit and an unresolved BLOCK are', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const h = harness(t);
  const cwd = path.join(h.deps.gitDir(), 'repo');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  const transcript = path.join(h.deps.gitDir(), 'chat.jsonl');
  const turn = (name) => writeFileSync(transcript, [
    { type: 'user', origin: { kind: 'human' }, message: { content: 'che cosa fa?' } },
    { type: 'assistant', message: { content: name ? [{ type: 'tool_use', id: '1', name, input: {} }] : [{ type: 'text', text: 'Somma.' }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const reviews = async () => {
    const before = companion(h.spawned).length;
    await run({ cwd, transcript_path: transcript }, h.deps);
    return companion(h.spawned).length - before;
  };
  turn('Read');
  assert.equal(await reviews(), 0, 'a question, first turn of the checkout');
  turn('Bash');
  assert.equal(await reviews(), 0, 'a command that wrote nothing');
  writeFileSync(path.join(cwd, 'a.ts'), 'uno');
  assert.equal(await reviews(), 1, 'a new file');
  assert.equal(await reviews(), 0, 'the same tree');
  writeFileSync(path.join(cwd, 'a.ts'), 'due!');
  assert.equal(await reviews(), 1, 'an untracked file changed');
  git('add', 'a.ts');
  git('commit', '-qm', 'a');
  assert.equal(await reviews(), 1, 'a commit');
  const allow = h.deps.spawn;
  h.deps.spawn = (...args) => ({ ...allow(...args), stdout: JSON.stringify({ rawOutput: 'BLOCK: difetto' }) });
  writeFileSync(path.join(cwd, 'a.ts'), 'tre');
  assert.equal(await reviews(), 1);
  assert.equal(await reviews(), 1, 'a BLOCK left as it is');
});

test('the first turn that ran a command is reviewed, and so is one that cannot be read', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const h = harness(t);
  const cwd = path.join(h.deps.gitDir(), 'repo');
  mkdirSync(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd });
  await run({ cwd, transcript_path: '/missing' }, h.deps);
  assert.equal(companion(h.spawned).length, 1);
});

async function checkout(t, h) {
  const { execFileSync } = await import('node:child_process');
  const cwd = path.join(h.deps.gitDir(), 'repo');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  git('init', '-q');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd, env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } });
  // One transcript per session; every turn adds a prompt and one tool call.
  const turn = async (session, tool) => {
    const transcript = path.join(h.deps.gitDir(), `${session}.jsonl`);
    const timestamp = new Date().toISOString();
    appendFileSync(transcript, [
      { type: 'user', origin: { kind: 'human' }, timestamp, message: { content: 'x' } },
      { type: 'assistant', timestamp, message: { content: [{ type: 'tool_use', id: '1', name: tool, input: {} }] } },
    ].map((entry) => `${JSON.stringify(entry)}\n`).join(''));
    return transcript;
  };
  const stop = async (transcript) => {
    const before = companion(h.spawned).length;
    await run({ cwd, transcript_path: transcript }, h.deps);
    return companion(h.spawned).length - before;
  };
  return { cwd, git, turn, stop };
}

test('a first review that was ABSENT is still due, also after a commit and in another session', async (t) => {
  const h = harness(t);
  const r = await checkout(t, h);
  const answer = h.deps.spawn;
  h.deps.spawn = (...args) => ({ ...answer(...args), status: 1, stdout: '' });
  const first = await r.turn('prima', 'Edit');
  writeFileSync(path.join(r.cwd, 'a.ts'), 'uno');
  r.git('add', 'a.ts');
  r.git('commit', '-qm', 'a');
  assert.equal(await r.stop(first), 1);
  h.deps.spawn = answer;
  rmSync(path.join(h.deps.gitDir(), 'codex-gate-breaker.json'));
  assert.equal(await r.stop(await r.turn('seconda', 'Read')), 1, 'a question in a new session');
  assert.equal(await r.stop(await r.turn('seconda', 'Bash')), 0, 'reviewed now');
});

test('a turn stopped with Esc leaves its code to review', async (t) => {
  const h = harness(t);
  const r = await checkout(t, h);
  await r.turn('prima', 'Edit');
  writeFileSync(path.join(r.cwd, 'a.ts'), 'uno');
  // Another session only asks something: nothing is spent, and nothing is recorded as reviewed.
  assert.equal(await r.stop(await r.turn('seconda', 'Read')), 0);
  assert.equal(await r.stop(await r.turn('prima', 'Read')), 1, 'the next Stop of the same session');
});

test('a clean fresh clone is not reviewed, even after a command', async (t) => {
  const h = harness(t);
  const r = await checkout(t, h);
  assert.equal(await r.stop(await r.turn('prima', 'Bash')), 0);
  r.git('commit', '-q', '--allow-empty', '-m', 'lavoro');
  assert.equal(await r.stop(await r.turn('prima', 'Bash')), 1);
});

test('the review leaves time to record that it was ABSENT', async (t) => {
  for (const [local, tasks] of [[0, 1], [700_000, 1], [830_000, 0]]) {
    const h = harness(t);
    let clock = 0;
    let recorded;
    await run({ cwd: '/repo' }, {
      ...h.deps,
      now: () => clock,
      runLocalGates: () => {
        clock += local;
        return { block: false };
      },
      spawn: (command, args, options) => {
        h.spawned.push({ command, args, options });
        if (options.timeout) clock += options.timeout;
        return { status: null, stdout: '', stderr: '' };
      },
      stderr: () => {
        recorded ??= clock;
      },
    });
    assert.equal(companion(h.spawned).length, tasks);
    assert.ok(recorded <= Math.max(local, 870_000), `recorded at ${recorded}`);
    const breaker = path.join(h.deps.gitDir(), 'codex-gate-breaker.json');
    assert.equal(existsSync(breaker), tasks === 1, 'no time left is not a fault of Codex');
  }
});

test('an unreadable breaker is ignored; a broken plugin is an absent review and a logged error', async (t) => {
  const h = harness(t);
  const file = (name) => path.join(h.deps.gitDir(), name);
  writeFileSync(file('codex-gate-breaker.json'), '{"retryAt":"20');
  await run({ cwd: '/repo' }, h.deps);
  assert.equal(companion(h.spawned).length, 1);
  const broken = harness(t);
  rmSync(path.join(broken.deps.pluginRoot(), 'scripts/lib/prompts.mjs'));
  await run({ cwd: '/repo' }, broken.deps);
  assert.match(readFileSync(path.join(broken.deps.gitDir(), 'codex-review-absent.log'), 'utf8'), /ASSENTE: .*prompts\.mjs/);
  assert.match(readFileSync(path.join(broken.deps.gitDir(), 'harness-blocks.log'), 'utf8'), /"hook":"codex-stop-gate","decision":"error"/);
});

test('the review model of the checkout is used from a subfolder too', async (t) => {
  const h = harness(t);
  const r = await checkout(t, h);
  mkdirSync(path.join(r.cwd, '.codex'));
  mkdirSync(path.join(r.cwd, 'src'));
  writeFileSync(path.join(r.cwd, '.codex/config.toml'), 'review_model = "gpt-test"\n');
  await run({ cwd: path.join(r.cwd, 'src') }, h.deps);
  assert.ok(companion(h.spawned)[0].args.includes('gpt-test'));
});

test('an absence is reported once for the same tree, and the review stays due', async (t) => {
  const h = harness(t);
  const r = await checkout(t, h);
  const lines = () => readFileSync(path.join(h.deps.gitDir(), 'codex-review-absent.log'), 'utf8').trim().split('\n').length;
  const plugin = h.deps.pluginRoot;
  h.deps.pluginRoot = () => null;
  writeFileSync(path.join(r.cwd, 'a.ts'), 'uno');
  await r.stop(await r.turn('prima', 'Edit'));
  for (const session of ['prima', 'seconda', 'seconda']) await r.stop(await r.turn(session, 'Read'));
  assert.equal(lines(), 1);
  writeFileSync(path.join(r.cwd, 'a.ts'), 'due!');
  await r.stop(await r.turn('seconda', 'Edit'));
  assert.equal(lines(), 2, 'another tree');
  h.deps.pluginRoot = plugin;
  assert.equal(await r.stop(await r.turn('seconda', 'Read')), 1, 'Codex is back');
  assert.equal(await r.stop(await r.turn('seconda', 'Read')), 0);
});

test('code that was there before the session is reviewed only once something changes', async (t) => {
  const h = harness(t);
  const r = await checkout(t, h);
  writeFileSync(path.join(r.cwd, 'a.ts'), 'di prima');
  assert.equal(await r.stop(await r.turn('prima', 'Read')), 0);
  assert.equal(await r.stop(await r.turn('prima', 'Bash')), 0, 'ls');
  assert.equal(await r.stop(await r.turn('seconda', 'Bash')), 0, 'ls in a later session');
  writeFileSync(path.join(r.cwd, 'b.ts'), 'nuovo');
  assert.equal(await r.stop(await r.turn('seconda', 'Edit')), 1);
});
