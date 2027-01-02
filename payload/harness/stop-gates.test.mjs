import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { writeWork } from './work.mjs';
import { claimedLines, countBlock, errorsOnTouched, evidenceTexts, resetCounter, runLocalGates, typecheckGate, typecheckPlan } from './stop-gates.mjs';

// Synthetic transcripts only: the shapes match a real Claude Code transcript (type, origin,
// timestamp, cwd, message.content[].tool_use), the contents are invented.
const SESSION = 'session-test';
let clock = Date.parse('2026-10-11T10:00:00Z');
const ts = () => new Date((clock += 1000)).toISOString();

function human() {
  return { type: 'user', origin: { kind: 'human' }, timestamp: ts(), message: { role: 'user', content: 'vai' } };
}

function toolUse(root, name, input) {
  return {
    type: 'assistant',
    cwd: root,
    timestamp: ts(),
    message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${clock}`, name, input }] },
  };
}

function fixture(t, { nodeModules = ['.'] } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'stop-gates-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  const gitDir = path.join(base, 'git');
  const projects = path.join(base, 'projects');
  for (const dir of nodeModules) mkdirSync(path.join(root, dir, 'node_modules'), { recursive: true });
  for (const dir of ['apps/api', 'apps/web', 'packages/schemas']) {
    mkdirSync(path.join(root, dir), { recursive: true });
    writeFileSync(path.join(root, dir, 'tsconfig.json'), '{}');
  }
  writeFileSync(path.join(root, 'packages/schemas/package.json'), '{"scripts":{"build":"tsc"}}');
  mkdirSync(gitDir, { recursive: true });
  mkdirSync(path.join(projects, SESSION, 'subagents'), { recursive: true });
  const transcript = path.join(projects, `${SESSION}.jsonl`);
  const write = (entries, file = transcript) =>
    writeFileSync(file, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const writeSubagent = (entries) => write(entries, path.join(projects, SESSION, 'subagents', 'agent-x.jsonl'));
  const calls = [];
  const results = [];
  const run = (command, args, options) => {
    calls.push({ command, args, cwd: path.relative(root, options.cwd) });
    return results.shift() ?? { status: 0, stdout: '', stderr: '' };
  };
  const gates = (env = {}, message = undefined) =>
    runLocalGates(
      { cwd: root, session_id: SESSION, transcript_path: transcript, last_assistant_message: message },
      { env, run, gitDir: () => gitDir, repoRoot: () => root, now: () => clock },
    );
  const log = () => {
    try {
      return readFileSync(path.join(gitDir, 'harness-blocks.log'), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    } catch {
      return [];
    }
  };
  const tscCalls = () => calls.filter((c) => c.args.includes('tsc')).map((c) => c.cwd);
  return { root, gitDir, projects, write, writeSubagent, calls, results, gates, log, tscCalls };
}

const tscError = (file, code = 'TS2322') => ({
  status: 2,
  stdout: `${file}(3,7): error ${code}: Type 'string' is not assignable to type 'number'.\n  continuation detail\n`,
  stderr: '',
});

test('no edit in the turn: no tsc, no block', (t) => {
  const f = fixture(t);
  f.write([human(), { type: 'assistant', timestamp: ts(), message: { content: [{ type: 'text', text: 'ok' }] } }]);
  assert.deepEqual(f.gates(), { block: false });
  assert.deepEqual(f.calls, []);
});

test('an edit to a markdown file: no tsc', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'docs/a.md') })]);
  assert.deepEqual(f.gates(), { block: false });
  assert.deepEqual(f.calls, []);
});

test('an Edit in apps/api/src runs tsc for api only', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  assert.deepEqual(f.gates(), { block: false });
  assert.deepEqual(f.tscCalls(), ['apps/api']);
});

test('only edits after the last human prompt count', (t) => {
  const f = fixture(t);
  f.write([
    human(),
    toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') }),
    human(),
  ]);
  f.gates();
  assert.deepEqual(f.calls, []);
});

test('an Edit made by a subagent in this turn is seen', (t) => {
  const f = fixture(t);
  f.write([human()]);
  f.writeSubagent([toolUse(f.root, 'Write', { file_path: path.join(f.root, 'apps/web/src/b.tsx') })]);
  f.gates();
  assert.deepEqual(f.tscCalls(), ['apps/web']);
});

test('sed -i through Bash on apps/web/src runs tsc for web', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Bash', { command: "sed -i 's/a/b/' apps/web/src/x.ts" })]);
  f.gates();
  assert.deepEqual(f.tscCalls(), ['apps/web']);
});

test('a Bash write to an unexpanded variable is not a touched file', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Bash', { command: 'echo x > "$TMPDIR/a.ts"; sed -i s/a/b/ $f' })]);
  assert.deepEqual(f.gates(), { block: false });
  assert.deepEqual(f.log(), []);
});

test('a package and its consumer: build the package, then check both', (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.root, 'pnpm-lock.yaml'), '');
  f.write([
    human(),
    toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'packages/schemas/src/s.ts') }),
    toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') }),
  ]);
  f.gates();
  assert.deepEqual(
    f.calls.map((c) => c.args.join(' ')),
    ['--filter ./packages/schemas build', '--no-install tsc --noEmit -p tsconfig.json', '--no-install tsc --noEmit -p tsconfig.json'],
  );
});

test('a directory without tsconfig.json: logged as uncovered, no tsc', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/admin/src/a.tsx') })]);
  assert.deepEqual(f.gates(), { block: false });
  assert.deepEqual(f.calls, []);
  assert.equal(f.log()[0].decision, 'uncovered');
  assert.equal(f.log()[0].hook, 'typecheck-gate');
});

test('a tsc error on a touched file blocks, with the error lines', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  f.results.push(tscError('src/a.ts'));
  const result = f.gates();
  assert.equal(result.block, true);
  assert.match(result.reason, /Typecheck rosso in apps\/api/);
  assert.match(result.reason, /src\/a\.ts\(3,7\): error TS2322/);
  assert.match(result.reason, /continuation detail/);
  assert.equal(f.log().at(-1).decision, 'block');
});

test('a tsc error only on files nobody touched: pass, logged', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  f.results.push(tscError('src/someone-else.ts'));
  assert.deepEqual(f.gates(), { block: false });
  assert.equal(f.log().at(-1).decision, 'uncovered');
});

test('node_modules missing: pass, logged as error, no tsc', (t) => {
  const f = fixture(t, { nodeModules: [] });
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  assert.deepEqual(f.gates(), { block: false });
  assert.deepEqual(f.calls, []);
  assert.equal(f.log().at(-1).decision, 'error');
});

test('tsc timeout: pass, logged as error', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  f.results.push({ status: null, signal: 'SIGTERM', error: Object.assign(new Error('spawnSync npx ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
  assert.deepEqual(f.gates(), { block: false });
  assert.equal(f.log().at(-1).decision, 'error');
  assert.match(f.log().at(-1).reason, /ETIMEDOUT/);
});

test('the fourth consecutive block is released and logged', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  for (let i = 0; i < 4; i += 1) f.results.push(tscError('src/a.ts'));
  assert.equal(f.gates().block, true);
  assert.equal(f.gates().block, true);
  assert.equal(f.gates().block, true);
  assert.deepEqual(f.gates(), { block: false });
  assert.equal(f.log().at(-1).decision, 'released');
  // A pass resets the counter: the next red blocks again.
  f.results.push({ status: 0, stdout: '' });
  f.gates();
  f.results.push(tscError('src/a.ts'));
  assert.equal(f.gates().block, true);
});

test('an unreadable transcript: pass, logged as error', (t) => {
  const f = fixture(t);
  const result = runLocalGates(
    { cwd: f.root, session_id: SESSION, transcript_path: path.join(f.root, 'missing.jsonl') },
    { env: {}, run: () => assert.fail('no tsc'), gitDir: () => path.join(path.dirname(f.root), 'git'), repoRoot: () => f.root },
  );
  assert.deepEqual(result, { block: false });
  assert.equal(f.log().at(-1).decision, 'error');
});

test('a verifier child has no transcript by design: pass, nothing logged', (t) => {
  const f = fixture(t);
  const result = runLocalGates(
    { cwd: f.root, session_id: SESSION, transcript_path: path.join(f.root, 'missing.jsonl') },
    { env: { HARNESS_VERIFY_CHILD: '1' }, run: () => assert.fail('no tsc'), gitDir: () => path.join(path.dirname(f.root), 'git'), repoRoot: () => f.root },
  );
  assert.deepEqual(result, { block: false });
  assert.deepEqual(f.log(), []);
});

test('HARNESS_TYPECHECK_GATE=0 skips the gate', (t) => {
  const f = fixture(t);
  f.write([human(), toolUse(f.root, 'Edit', { file_path: path.join(f.root, 'apps/api/src/a.ts') })]);
  f.results.push(tscError('src/a.ts'));
  assert.deepEqual(f.gates({ HARNESS_TYPECHECK_GATE: '0' }), { block: false });
  assert.deepEqual(f.calls, []);
});

test('typecheckPlan and errorsOnTouched on their own', () => {
  assert.deepEqual(typecheckPlan(['src/a.ts', 'apps/web/b.tsx', 'README.md'], ['.', 'apps/web']), {
    targets: ['.', 'apps/web'],
    builds: [],
    uncovered: [],
  });
  assert.deepEqual(typecheckPlan(['src/a.ts'], ['apps/web']).uncovered, ['src/a.ts']);
  const output = 'src/a.ts(1,1): error TS1: x\n  more\nsrc/b.ts(2,2): error TS2: y\n  other\n';
  assert.deepEqual(errorsOnTouched(output, 'apps/api', new Set(['apps/api/src/b.ts'])), [
    'src/b.ts(2,2): error TS2: y',
    '  other',
  ]);
});

// ── Evidence gate (T4) ──────────────────────────────────────────────────────────────────────────

const JEST = 'Tests:       8 passed, 8 total';
const CLAIM = `Verde:\n\n\`\`\`\n${JEST}\n\`\`\``;

function toolResult(id, content, extra = {}) {
  return {
    type: 'user',
    timestamp: ts(),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
    ...extra,
  };
}

function bashCall(root, id, command = 'npx jest a.spec.ts') {
  const entry = toolUse(root, 'Bash', { command });
  entry.message.content[0].id = id;
  return entry;
}

function readCall(root, id, file) {
  const entry = toolUse(root, 'Read', { file_path: file });
  entry.message.content[0].id = id;
  return entry;
}

test('evidence: the line in a Bash tool_result passes', (t) => {
  const f = fixture(t);
  f.write([human(), bashCall(f.root, 'b1'), toolResult('b1', `PASS a.spec.ts\n${JEST}\nTime: 1 s`)]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: the line in toolUseResult.stdout passes', (t) => {
  const f = fixture(t);
  f.write([human(), bashCall(f.root, 'b1'), toolResult('b1', '', { toolUseResult: { stdout: JEST, stderr: '' } })]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: the line only in the persisted output file of a long result passes', (t) => {
  const f = fixture(t);
  const persisted = path.join(f.projects, SESSION, 'tool-results', 'b1.txt');
  mkdirSync(path.dirname(persisted), { recursive: true });
  writeFileSync(persisted, `${'x\n'.repeat(10)}${JEST}\n`);
  f.write([
    human(),
    bashCall(f.root, 'b1'),
    toolResult('b1', 'Output too large, saved to file', { toolUseResult: { persistedOutputPath: persisted } }),
  ]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: the line in a subagent tool_result passes', (t) => {
  const f = fixture(t);
  f.write([human()]);
  f.writeSubagent([bashCall(f.root, 's1'), toolResult('s1', [{ type: 'text', text: JEST }])]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: the line in the <result> of a task notification passes', (t) => {
  const f = fixture(t);
  f.write([
    human(),
    {
      type: 'attachment',
      timestamp: ts(),
      attachment: {
        type: 'queued_command',
        origin: { kind: 'task-notification' },
        prompt: `<task-notification>\n<status>completed</status>\n<result>Esito: ${JEST}</result>\n</task-notification>`,
      },
    },
  ]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: a Read of CLAUDE.md does not vouch for the line', (t) => {
  const f = fixture(t);
  const claude = path.join(f.root, 'CLAUDE.md');
  f.write([human(), readCall(f.root, 'r1', claude), toolResult('r1', `| npx jest | \`${JEST}\` |\n${JEST}`)]);
  const result = f.gates({}, CLAIM);
  assert.equal(result.block, true);
  assert.equal(f.log().at(-1).hook, 'evidence-gate');
});

test('evidence: a Read of saved tool output does vouch for the line', (t) => {
  const f = fixture(t);
  const saved = path.join(f.projects, SESSION, 'tool-results', 'b9.txt');
  f.write([human(), readCall(f.root, 'r1', saved), toolResult('r1', JEST)]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: a missing line blocks and is quoted in the reason', (t) => {
  const f = fixture(t);
  f.write([human(), bashCall(f.root, 'b1'), toolResult('b1', 'Tests:       7 passed, 7 total')]);
  const result = f.gates({}, CLAIM);
  assert.equal(result.block, true);
  assert.match(result.reason, /«Tests: 8 passed, 8 total»/);
  assert.match(result.reason, /backtick inline/);
});

test('evidence: different spacing still matches', (t) => {
  const f = fixture(t);
  f.write([human(), bashCall(f.root, 'b1'), toolResult('b1', 'Tests:  8 passed,   8 total')]);
  assert.deepEqual(f.gates({}, `${JEST}`), { block: false });
});

test('evidence: a line proved in an earlier turn of the session still counts', (t) => {
  const f = fixture(t);
  f.write([human(), bashCall(f.root, 'b1'), toolResult('b1', JEST), human()]);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
});

test('evidence: table rows and inline backticks are quotes, not claims', (t) => {
  const f = fixture(t);
  f.write([human()]);
  const message = [
    '| `npx jest <spec>` (api) | `Tests:       8 passed, 8 total` |',
    'La tabella dice `Tests:       8 passed, 8 total` come uscita sana.',
    '- `# fail 0` atteso',
  ].join('\n');
  assert.deepEqual(claimedLines(message), []);
  assert.deepEqual(f.gates({}, message), { block: false });
});

test('evidence: a message without decisive patterns passes', (t) => {
  const f = fixture(t);
  f.write([human()]);
  assert.deepEqual(f.gates({}, 'Fatto. Ho aggiornato la documentazione.'), { block: false });
});

test('evidence: the fourth consecutive block is released', (t) => {
  const f = fixture(t);
  f.write([human()]);
  assert.equal(f.gates({}, CLAIM).block, true);
  assert.equal(f.gates({}, CLAIM).block, true);
  assert.equal(f.gates({}, CLAIM).block, true);
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
  assert.equal(f.log().at(-1).decision, 'released');
});

test('evidence: HARNESS_EVIDENCE_GATE=0 skips the gate', (t) => {
  const f = fixture(t);
  f.write([human()]);
  assert.deepEqual(f.gates({ HARNESS_EVIDENCE_GATE: '0' }, CLAIM), { block: false });
});

test('claimedLines: starts-with in prose, anywhere inside a fence', () => {
  assert.deepEqual(claimedLines('# pass 3\n# fail 0'), ['# fail 0']);
  assert.deepEqual(claimedLines('Harness validation passed (T5)'), ['Harness validation passed (T5)']);
  assert.deepEqual(claimedLines('```\n$ harness/run evals\nresult harness:evals 10/10\n```'), [
    'result harness:evals 10/10',
  ]);
  assert.deepEqual(claimedLines('Ho visto harness:evals 10/10 ieri'), []);
});

test('two sessions that block in turn keep their own count', (t) => {
  const f = fixture(t);
  const turns = [1, 2, 3, 4].flatMap(() => ['A', 'B'].map((session) => countBlock(f.gitDir, 'evidence-gate', session).released));
  assert.deepEqual(turns, [false, false, false, false, false, false, true, true]);
  countBlock(f.gitDir, 'evidence-gate', 'A');
  resetCounter(f.gitDir, 'evidence-gate', 'B');
  assert.equal(countBlock(f.gitDir, 'evidence-gate', 'A').consecutive, 2);
});

test('a counter that cannot be written lets the Stop go and logs the error', (t) => {
  const f = fixture(t);
  f.write([human()]);
  // The counter directory is a file: mkdir fails as it would on a read-only .git.
  writeFileSync(path.join(path.dirname(f.root), 'git', 'harness-stop-gates'), '');
  assert.deepEqual(f.gates({}, CLAIM), { block: false });
  assert.match(f.log().at(-1).reason, /contatore/);
});

test('open work blocks after the other gates; a ticket worker, a verifier child and the switch skip it', (t) => {
  const f = fixture(t);
  f.write([human()]);
  const at = '2026-01-01T00:00:00Z';
  mkdirSync(f.root, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: f.root });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: f.root });
  writeWork(f.gitDir, SESSION, { root: f.root, since: at, armedAt: at, slug: null, steps: [{ text: 'lancia i test' }], questions: [] });
  assert.match(f.gates().reason, /Ora: 1 — lancia i test/);
  for (const env of [{ HARNESS_RUN_TICKET: 'T1' }, { HARNESS_VERIFY_CHILD: '1' }, { HARNESS_WORK_GATE: '0' }]) assert.deepEqual(f.gates(env), { block: false });
  writeFileSync(path.join(f.gitDir, 'harness-work', `${SESSION}.json`), '{');
  assert.deepEqual(f.gates(), { block: false });
  assert.equal(f.log().at(-1).decision, 'error');
});

test('a tsconfig that only points to others checks them, not nothing', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'solution-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'node_modules'));
  mkdirSync(path.join(root, 'lib'));
  const config = (text) => writeFileSync(path.join(root, 'tsconfig.json'), text);
  const calls = [];
  const gate = (out) =>
    typecheckGate({
      root,
      touched: [path.join(root, 'src/a.ts')],
      run: (command, args) => (calls.push(args.at(-1)), args.at(-1).includes('app') ? { status: 2, stdout: out } : { status: 0, stdout: '' }),
    });
  config('{\n  // the template of Vite\n  "files": [],\n  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./lib" }],\n}');
  const red = gate('src/a.ts(1,1): error TS2322: x');
  assert.equal(red.block, true);
  assert.deepEqual(calls.splice(0), ['./tsconfig.app.json']);
  assert.notEqual(gate("src/a.ts(1,1): error TS6305: Output file 'lib/b.d.ts' has not been built").block, true, 'not an error of the code');
  assert.deepEqual(calls.splice(0), ['./tsconfig.app.json', './lib']);
  assert.notEqual(gate("src/a.ts(2,17): error TS2307: Cannot find module './App.vue' or its corresponding type declarations.").block, true, 'tsc does not read the files of Vue');
  calls.length = 0;
  config('{ "include": ["src"], "references": [{ "path": "./lib" }] }');
  gate('');
  assert.deepEqual(calls, ['tsconfig.json'], 'it has files of its own');
});

test('a package is built with the package manager of the project', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'workspaces-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'node_modules'));
  const builds = () => {
    const calls = [];
    typecheckGate({
      root,
      dirs: ['.', 'packages/ui'],
      hasBuild: () => true,
      touched: [path.join(root, 'src/a.ts'), path.join(root, 'packages/ui/b.ts')],
      run: (command, args, { cwd }) => (calls.push([command, path.relative(root, cwd)]), { status: 0, stdout: '' }),
    });
    return calls[0];
  };
  assert.deepEqual(builds(), ['npm', 'packages/ui']);
  writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
  assert.deepEqual(builds(), ['pnpm', '']);
});

test('the saved output of a background command counts as a proof on macOS too', () => {
  const texts = (file) =>
    evidenceTexts(
      [
        { type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'Read', input: { file_path: file } }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '1', content: '# pass 3' }] } },
      ],
      '/x/s.jsonl',
    ).join('');
  assert.match(texts('/private/tmp/claude-501/p/s/tasks/b1.output'), /# pass 3/);
  assert.match(texts('/tmp/claude-501/p/s/tasks/b1.output'), /# pass 3/);
  assert.equal(texts('/x/private/tmp/claude-501/p/s/tasks/b1.output'), '');
});
