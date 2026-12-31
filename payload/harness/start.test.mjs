import { lock } from './run-lock.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = (name) => fileURLToPath(new URL('./' + name + '.mjs', import.meta.url));
test('a suspended worker reports recurring issues without advancing or replaying content', (t) => {
  const { cwd, write, run, env } = fixture(t);
  const rows = ['demo T1', 'older T2', 'older T3'].map((key) =>
    JSON.stringify({
      key,
      head: 'a'.repeat(40),
      verdict: 'NOT CHECKED',
      evidence: {
        level: 'ordinary',
        checks: [{ reason: 'Nessun test trovato pnpm test private.test.ts' }],
      },
    }),
  );
  write('.git/harness-verifier.log', rows.join('\n') + '\n');
  env.MODE = 'fake';
  const result = run('demo', '--all');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /Self-Improve · test assente/);
  assert.doesNotMatch(result.stdout, /private.test.ts/);
  assert.equal(readFileSync(path.join(cwd, 'calls'), 'utf8'), 'T1 ');
});

test('resume and status show shared hints for the next ticket and skip verifier children', (t) => {
  const { cwd, write, run, env, base } = fixture(t);
  const rows = ['older T1', 'older T2'].flatMap((key) =>
    [
      {
        verdict: 'NOT CHECKED',
        reason: 'Nessun test trovato pnpm test private.test.ts',
      },
      { verdict: 'PASS', agent: 'verifier', model: 'claude-sonnet-fixture', proof: 'a'.repeat(64) },
    ].map((check) =>
      JSON.stringify({
        key,
        head: 'a'.repeat(40),
        verdict: check.verdict,
        evidence: { level: 'ordinary', checks: [check] },
      }),
    ),
  );
  write('.git/harness-verifier.log', rows.join('\n') + '\n');
  write(
    base + 'FILES.md',
    '## T1 — UI\n- src/ui/example\n## T2 — API\n- src/api/example',
  );
  const resume = () =>
    spawnSync(process.execPath, [cli('continuity'), 'demo'], { cwd, env, encoding: 'utf8' }).stdout;
  assert.match(run('--status').stdout, /Napkin · T1/);
  assert.match(resume(), /__tests__/);
  env.HARNESS_VERIFY_CHILD = '1';
  assert.doesNotMatch(resume(), /Napkin/);
});

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-start-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...process.env,
    PATH: cwd + path.delimiter + process.env.PATH,
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'user.name',
    GIT_CONFIG_VALUE_0: 'Fixture',
    GIT_CONFIG_KEY_1: 'user.email',
    GIT_CONFIG_VALUE_1: 'example@example.invalid',
    GIT_CONFIG_KEY_2: 'commit.gpgsign',
    GIT_CONFIG_VALUE_2: 'false',
    VERIFY: cli('verify'),
    CHECKPOINT: cli('checkpoint'),
    START: cli('start'),
  };
  delete env.NODE_TEST_CONTEXT;
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const write = (f, data) => writeFileSync(path.join(cwd, f), data, { mode: 0o700 });
  const run = (...args) =>
    spawnSync(process.execPath, [cli('start'), ...args], { cwd, env, encoding: 'utf8' });
  git('init', '-qb', 'wt/demo');
  const base = 'docs/slices/demo/';
  mkdirSync(path.join(cwd, base), { recursive: true });
  write('docs/slices/INDEX.md', '| 7 | demo | Example | pronta | Codex |');
  for (const [file, data] of Object.entries({
    intent: 'Example',
    MAP: 'Stato: pronta',
    FILES: 'example.test.mjs',
    EXIT: 'Run the test',
    TICKETS: '## T1 — First\n## T2 — Second\nBloccato da: T1',
  }))
    write(base + file + '.md', data);
  git('add', 'docs');
  git('commit', '-qm', 'plan');
  write(
    'claude',
    `#!/usr/bin/env node
const fs=require('node:fs'),{execFileSync:exec,spawnSync:spawn}=require('node:child_process'),args=process.argv.slice(2),env=process.env;
const git=(...args)=>exec('git',args,{encoding:'utf8'}).trim();
const model=args[args.indexOf('--model')+1];
if(env.HARNESS_VERIFY_CHILD){
 const output=exec(process.execPath,['--test','example.test.mjs'],{encoding:'utf8'});
 const ticket=env.HARNESS_RUN_TICKET;
 for(const e of [
 {type:'assistant',message:{model:'claude-'+model+'-fixture',content:[{type:'tool_use',name:'Bash',id:'1',input:{command:'node --test example.test.mjs'}}]}},
 {type:'user',message:{content:[{type:'tool_result',tool_use_id:'1',content:output}]}},
 {type:'result',subtype:'success',is_error:false,result:'PASS '+ticket+' '+git('rev-parse','HEAD')+' | # pass 1'}
 ]) console.log(JSON.stringify(e));
 process.exit(0);
}
const ticket=env.HARNESS_RUN_TICKET;
if(model!=='opus'||!args.at(-1).includes('implementa')||args.includes('--dangerously-skip-permissions'))process.exit(9);
if(!args.at(-1).includes('napkin')||!args.at(-1).includes('self-improve'))process.exit(11);
if(!args.at(-1).includes('carica la skill ponytail')||!args.at(-1).includes('Caveman'))process.exit(10);
fs.appendFileSync('calls',ticket+' ');
const sibling={...env};delete sibling.HARNESS_RUN_TICKET;
if(spawn(process.execPath,[env.START,'demo'],{env:sibling}).status!==75)process.exit(8);
if(env.MODE==='fake'){console.log('PASS');process.exit(0)}
if(!git('log','--format=%s').includes('(demo '+ticket+')')){
 fs.writeFileSync('example.test.mjs',"import {test} from 'node:test';test('"+ticket+"',()=>{});");
 git('add','example.test.mjs');git('commit','-qm','feat: ticket (demo '+ticket+')');
}
if(env.MODE==='review'&&ticket==='T1'){
 if(!args.at(-1).includes('REVIEWING'))process.exit(7);
}else exec(process.execPath,[env.VERIFY,'demo',ticket]);
if(env.MODE!=='interrupted')exec(process.execPath,[env.CHECKPOINT,'COMPLETED',ticket]);
`,
  );
  return { cwd, git, write, run, env, base };
}

test('status and dry run never start Claude; ambiguous, incomplete and closed plans stop', (t) => {
  const { cwd, run, write, base } = fixture(t);
  for (const args of [
    ['--status', '7'],
    ['demo', '--dry-run'],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /T1/);
  }
  assert.doesNotMatch(run('--status').stdout, /EXIT\.md nomina/);
  write(base + 'EXIT.md', 'Run `npx jest a.spec.ts`');
  assert.match(run('--status').stdout, /EXIT\.md nomina .*npx jest a\.spec\.ts/);
  write(base + 'EXIT.md', 'Run the test');
  for (const id of ['other', '17', '../demo', '--bogus']) assert.notEqual(run(id).status, 0);
  for (const value of [
    'Stato: mappa',
    'Stato: chiusa',
    'Stato: pronta\n## Decisioni aperte\n### D1',
  ]) {
    write(base + 'MAP.md', value);
    assert.notEqual(run('7').status, 0);
  }
  write(base + 'MAP.md', 'Stato: pronta');
  for (const index of [
    '| 7 | demo | Example | mappa |',
    '| 7 | demo | Example | pronta |\n| 7 | other | Other | pronta |',
  ]) {
    write('docs/slices/INDEX.md', index);
    assert.notEqual(run('7').status, 0);
  }
  write('docs/slices/INDEX.md', '| 7 | demo | Example | pronta |');
  write(base + 'EXIT.md', '');
  assert.notEqual(run('demo').status, 0);
  assert.ok(!existsSync(path.join(cwd, 'calls')));
});
test('two tickets via Claude CLI fixture, real tests, verifier and independent lock', (t) => {
  const { cwd, run } = fixture(t);
  const r = run('7', '--all');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(readFileSync(path.join(cwd, 'calls'), 'utf8'), 'T1 T2 ');
  assert.match(run('--status').stdout, /2\/2/);
  assert.notEqual(run('demo').status, 0);
});
test('text PASS cannot advance and a missing completion after verification stops the loop', (t) => {
  const { cwd, run, env } = fixture(t);
  env.MODE = 'fake';
  assert.notEqual(run('--all').status, 0);
  env.MODE = 'interrupted';
  assert.notEqual(run('--all').status, 0);
  assert.equal(readFileSync(path.join(cwd, 'calls'), 'utf8'), 'T1 T1 ');
  const status = run('--status').stdout;
  assert.match(status, /REVIEWING T1/);
  assert.doesNotMatch(status, /Candidato T2/);
  env.MODE = 'review';
  const resume = run('--all');
  assert.equal(resume.status, 0, resume.stderr + resume.stdout);
  assert.equal(readFileSync(path.join(cwd, 'calls'), 'utf8'), 'T1 T1 T1 T2 ');
});

test('coordinator and direct verifier cannot overlap independently', (t) => {
  const { cwd, run, env } = fixture(t);
  const release = lock(cwd, 'verify');
  try {
    assert.equal(run().status, 75);
  } finally {
    release();
  }
  const end = lock(cwd, 'start');
  try {
    const r = spawnSync(process.execPath, [env.VERIFY, 'demo', 'T1'], {
      cwd,
      env,
      encoding: 'utf8',
    });
    assert.match(r.stderr, /Coordinatore attivo/);
  } finally {
    end();
  }
});
