import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('isolated CLI with simulated provider runs real tests, verifies and resumes after compact', async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-loop-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PATH: cwd + path.delimiter + process.env.PATH };
  delete env.NODE_TEST_CONTEXT;
  const run = (cmd, args, input = '') =>
    execFileSync(cmd, args, { cwd, env, input, encoding: 'utf8' }).trim();
  const cli = (name, args = [], input) =>
    run(
      process.execPath,
      [fileURLToPath(new URL('./' + name + '.mjs', import.meta.url)), ...args],
      input,
    );
  const git = (...args) =>
    run('git', [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ]);
  const write = (name, body) => writeFileSync(path.join(cwd, name), body, { mode: 0o700 });
  git('init', '-q', '-b', 'wt/demo');
  mkdirSync(path.join(cwd, 'docs/slices/demo'), { recursive: true });
  mkdirSync(path.join(cwd, 'harness'));
  for (const [name, body] of Object.entries({
    TICKETS: '## T1 — demo\n## T2 — next\nBloccato da: T1',
    FILES: 'harness/demo.test.mjs',
    EXIT: 'T1 test passes, `npx jest demo` too',
    MAP: 'Stato: pronta',
  }))
    write('docs/slices/demo/' + name + '.md', body);
  git('add', 'docs');
  git('commit', '-qm', 'plan');
  write(
    'harness/demo.test.mjs',
    "import {test} from 'node:test'; test('example',()=>{});",
  );
  git('add', 'harness');
  git('commit', '-qm', 'test: example (demo T1)');
  write(
    'claude',
    `#!/usr/bin/env node
const args=process.argv.slice(2);
const assert=require('node:assert/strict');
const run=require('node:child_process').execFileSync;
const model=args[args.indexOf('--model')+1];
const agent=args[args.indexOf('--agent')+1];
assert.equal(model,agent==='security-reviewer'?'opus':'sonnet');
assert.equal(args[args.indexOf('--permission-mode')+1],'dontAsk');
assert.ok(args.includes('Bash(node --test harness/*.test.mjs)'));
assert.ok(!args.includes('Bash'));
assert.equal(process.env.HARNESS_VERIFY_CHILD,'1');
assert.match(args.at(-1),/cannot run .*\\["npx jest demo"\\]/);
const command='node --test harness/demo.test.mjs';
const content=run(process.execPath,command.split(' ').slice(1),{encoding:'utf8'});
const head=run('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
for(const e of [
 {type:'assistant',message:{model:'claude-'+model+'-fixture',content:[{type:'tool_use',name:'Bash',id:'cmd',input:{command}}]}},
 {type:'user',message:{content:[{type:'tool_result',tool_use_id:'cmd',content}]}},
 {type:'result',subtype:'success',is_error:false,result:'PASS T1 '+head+' | # pass 1'}
])console.log(JSON.stringify(e));
`,
  );
  cli('checkpoint', ['VERIFYING', 'T1']);
  const hook = (hook_event_name, source) => JSON.stringify({ cwd, hook_event_name, source });
  assert.match(cli('checkpoint', ['--hook'], hook('PreCompact', 'auto')), /VERIFYING T1/);
  const resume = () =>
    JSON.parse(cli('session-resume', [], hook('SessionStart', 'compact'))).hookSpecificOutput
      .additionalContext;
  assert.match(resume(), /superato: T1/);
  cli('verify', ['demo', 'T1', '--deep-audit']);
  const receipt = JSON.parse(readFileSync(path.join(cwd, '.git/harness-verifier.log'), 'utf8'));
  assert.equal(receipt.verdict, 'PASS');
  assert.deepEqual(
    receipt.evidence.checks.map((c) => c.agent),
    ['security-reviewer', 'security-verifier'],
  );
  assert.match(resume(), /Candidato T2/);
  const { recordBlock, reviewScope } = await import('./review-findings.mjs');
  const scope = reviewScope(cwd);
  const reason = 'T1 incompleto\n- service.ts:243 squadra\n  dettaglio\n- resolver.ts:242 quantità';
  const ids = recordBlock(scope, reason);
  assert.equal(ids.length, 2);
  assert.deepEqual(recordBlock(scope, reason), ids);
  assert.match(resume(), /service.ts:243 squadra/);
  assert.match(resume(), /resolver.ts:242 quantità/);
  assert.doesNotMatch(resume(), /Candidato T2/);
  const close = (id, fix) => cli('review-findings', ['resolve', id, fix]);
  assert.throws(() => close(ids[0], receipt.head));
  write('demo.ts', 'export const fixed = true;');
  git('add', 'demo.ts');
  git('commit', '-qm', 'fix: both regressions (demo T1)');
  const fix = git('rev-parse', 'HEAD');
  assert.throws(() => close(ids[0], fix));
  cli('verify', ['demo', 'T1', '--deep-audit']);
  assert.doesNotMatch(resume(), /Candidato T2/);
  close(ids[0], fix);
  assert.doesNotMatch(resume(), /service.ts:243 squadra/);
  assert.match(resume(), /resolver.ts:242 quantità/);
  close(ids[1], fix);
  assert.match(resume(), /Candidato T2/);
  const { verify } = await import('./verify.mjs');
  const args = ['demo', 'T1', '--deep-audit'];
  const provider = (agent) => {
    if (agent === 'security-verifier') throw new Error('Claude sonnet non disponibile: ETIMEDOUT');
    return [
      {
        type: 'assistant',
        message: {
          model: 'claude-opus-fixture',
          content: [{ type: 'tool_use', name: 'Bash', id: '1', input: { command: 'pnpm test' } }],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: '1', content: '3 passed' }] },
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'PASS T1 ' + fix + ' | 3 passed',
      },
    ];
  };
  const partial = verify(cwd, args, provider);
  assert.equal(partial.verdict, 'NOT CHECKED');
  assert.match(partial.evidence.checks[1].reason, /ETIMEDOUT/);
  const retry = verify(cwd, args, provider);
  assert.equal(retry.evidence.checks[0].reused, true);
  assert.equal(retry.verdict, 'NOT CHECKED');
  assert.equal(retry.evidence.checks[0].completedAt, partial.evidence.checks[0].completedAt);
  const resumed = JSON.parse(cli('verify', args).split('\n').at(-1));
  assert.equal(resumed.evidence.checks[0].reused, true);
  assert.equal(resumed.verdict, 'PASS');
  assert.equal(verify(cwd, args, provider).evidence.checks[0].reused, undefined);
  write('harness/verify.mjs', '// changed verifier');
  assert.equal(verify(cwd, args, provider).evidence.checks[0].reused, undefined);
  git('commit', '--allow-empty', '-qm', 'new head');
  assert.equal(verify(cwd, args, provider).evidence.checks[0].reused, undefined);
});
