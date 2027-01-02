import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { recordFound } from './errors.mjs';
import { afterTwoFails, retryHint } from './retry.mjs';

const cli = (name) => fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));

// The fake Claude is the fresh worker and the verifier: MODE says how each of them behaves.
const CLAUDE = `#!/usr/bin/env node
const fs=require('node:fs'),{execFileSync:exec}=require('node:child_process'),args=process.argv.slice(2),env=process.env;
const git=(...a)=>exec('git',a,{encoding:'utf8'}).trim();
if(env.HARNESS_VERIFY_CHILD){
 const out=exec(process.execPath,['--test','demo.test.mjs'],{encoding:'utf8'}),ok=env.MODE!=='bad';
 for(const e of [
 {type:'assistant',message:{model:'claude-'+args[args.indexOf('--model')+1]+'-fixture',content:[{type:'tool_use',name:'Bash',id:'1',input:{command:'node --test demo.test.mjs'}}]}},
 {type:'user',message:{content:[{type:'tool_result',tool_use_id:'1',content:out}]}},
 {type:'result',subtype:'success',is_error:false,result:ok?'CRITERION C1 OK | x\\nPASS T1 '+git('rev-parse','HEAD')+' | # pass 1':'FAIL T1 '+git('rev-parse','HEAD')+' | demo.mjs:1 ancora rotto'}
 ]) console.log(JSON.stringify(e));
 process.exit(0);
}
fs.writeFileSync('.git/prompt',args.at(-1));
fs.writeFileSync('.git/seen',fs.existsSync('demo.mjs')?fs.readFileSync('demo.mjs','utf8'):'nothing');
if(env.MODE==='lazy'){fs.writeFileSync('left.txt','unfinished');process.exit(0)}
fs.writeFileSync('demo.mjs','export const how = "fresh";');
fs.writeFileSync('demo.test.mjs',"import {test} from 'node:test';test('fresh',()=>{});");
git('add','demo.mjs','demo.test.mjs');git('commit','-qm','feat: fresh (demo T1)');
if(env.MODE==='dirty')fs.writeFileSync('left.txt','unfinished');
`;

function fixture(t, { fails = 2, red = false } = {}) {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'retry-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PATH: path.join(cwd, '.git') + path.delimiter + process.env.PATH, MODE: 'good' };
  for (const name of ['NODE_TEST_CONTEXT', 'HARNESS_RUN_TICKET', 'HARNESS_RUN_SLUG']) delete env[name];
  for (const [i, [key, value]] of [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false']].entries()) Object.assign(env, { GIT_CONFIG_COUNT: '3', [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: value });
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (name, text) => {
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    writeFileSync(path.join(cwd, name), text);
  };
  const commit = (subject) => {
    git('add', '-A');
    git('commit', '-qm', subject);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'wt/demo');
  writeFileSync(path.join(cwd, '.git/claude'), CLAUDE, { mode: 0o755 });
  for (const [name, text] of Object.entries({ intent: 'x', MAP: 'Stato: pronta', FILES: 'demo.mjs demo.test.mjs', EXIT: 'Run the test', TICKETS: '## T1 — One\n## T2 — Two' })) write(`docs/slices/demo/${name}.md`, text);
  write('docs/slices/INDEX.md', '| 1 | demo | Demo | pronta |');
  let base = commit('plan');
  if (red) {
    write('demo.test.mjs', "import {test} from 'node:test';test('red',()=>{});");
    base = commit('test: red (demo T1)');
  }
  write('demo.mjs', 'export const how = "old";');
  write('demo.test.mjs', "import {test} from 'node:test';test('old',()=>{});");
  const old = commit('feat: old (demo T1)');
  const verdict = (value, key = 'demo T1', head = old) => appendFileSync(path.join(cwd, '.git/harness-verifier.log'), `${JSON.stringify({ ts: 'x', key, head, verdict: value })}\n`);
  for (let i = 0; i < fails; i += 1) verdict('FAIL');
  const retry = (...args) => spawnSync(process.execPath, [cli('retry'), ...args], { cwd, env, encoding: 'utf8' });
  const text = (name) => readFileSync(path.join(cwd, name), 'utf8');
  return { cwd, env, git, write, commit, verdict, retry, base, old, text };
}

test('a fresh agent starts before the ticket, and a PASS keeps its work', (t) => {
  const { cwd, git, retry, base, old, text } = fixture(t);
  recordFound(cwd, [{ source: 'verifier', key: 'demo T1', head: old, text: 'demo.mjs:1 perde una riga' }]);
  const run = retry('demo', 'T1');
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(text('.git/seen'), 'nothing', 'the old solution is not in front of it');
  assert.match(text('.git/prompt'), /perde una riga/);
  assert.match(text('demo.mjs'), /fresh/);
  assert.equal(git('rev-parse', 'HEAD^'), base);
  assert.equal(git('branch', '--show-current'), 'wt/demo');
  assert.equal(git('rev-parse', 'retry/demo-T1/old'), old);
  assert.match(run.stdout, /PASS[\s\S]*retry\/demo-T1\/old/);
  assert.match(retry('demo', 'T1').stderr, /già ripartito/);
});

for (const mode of ['bad', 'dirty', 'lazy']) {
  test(`without a PASS everything goes back, and nothing written is lost (${mode})`, (t) => {
    const { cwd, env, git, retry, old, text } = fixture(t);
    env.MODE = mode;
    const run = retry('demo', 'T1');
    assert.equal(run.status, 1, run.stderr);
    assert.equal(git('rev-parse', 'HEAD'), old);
    assert.equal(git('branch', '--show-current'), 'wt/demo');
    assert.match(text('demo.mjs'), /old/);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(existsSync(path.join(cwd, 'left.txt')), false);
    if (mode === 'bad') assert.match(git('show', 'retry/demo-T1/new:demo.mjs'), /fresh/);
    else assert.equal(git('show', 'retry/demo-T1/new:left.txt'), 'unfinished');
    assert.match(run.stdout, /[Tt]orna la soluzione di prima/);
    // Without a commit there was no attempt: a denied permission must not use up the only one.
    const again = retry('demo', 'T1');
    if (mode === 'lazy') {
      assert.equal(again.status, 1, again.stderr);
      assert.equal(git('show', 'retry/demo-T1/new-2:left.txt'), 'unfinished');
      assert.match(retry('--results').stdout, /0 su 5/);
    } else assert.match(again.stderr, /già ripartito/);
  });
}

test('the red test of a regression stays where it is', (t) => {
  const { git, retry, base, text } = fixture(t, { red: true });
  assert.equal(retry('demo', 'T1').status, 0);
  assert.equal(git('rev-parse', 'HEAD^'), base);
  assert.equal(git('show', '-s', '--format=%s', 'HEAD^'), 'test: red (demo T1)');
  assert.match(text('demo.mjs'), /fresh/);
});

test('it refuses whenever starting again could lose or mix work', (t) => {
  const refused = (prepare, expected, options) => {
    const f = fixture(t, options);
    prepare(f);
    const head = f.git('rev-parse', 'HEAD');
    const run = f.retry('demo', 'T1');
    assert.equal(run.status, 2, String(expected));
    assert.match(run.stderr, expected);
    assert.equal(f.git('rev-parse', 'HEAD'), head);
    assert.equal(existsSync(path.join(f.cwd, '.git/prompt')), false, 'no agent was started');
  };
  refused(() => {}, /due FAIL/, { fails: 1 });
  refused(({ verdict }) => verdict('PASS'), /due FAIL/);
  refused(({ write }) => write('note.txt', 'mine'), /modifiche non committate/);
  refused(({ write, commit }) => (write('demo.mjs', 'fixed'), commit('fix: more (demo T1)')), /non ancora verificat/);
  refused(({ write, commit, verdict }) => {
    write('two.mjs', 'x');
    verdict('FAIL', 'demo T1', commit('feat: two (demo T2)'));
  }, /altro lavoro/);
  refused(({ git }) => git('update-ref', 'refs/remotes/origin/wt/demo', 'HEAD'), /già pubblicat/);
  refused(({ cwd, old }) => recordFound(cwd, [{ source: 'codex', head: old, text: 'demo.mjs:1 x' }]), /rilievi di Codex/);
  refused(({ write, commit, verdict }) => {
    write('harness.config.json', '{"freshRetry": 0}');
    verdict('FAIL', 'demo T1', commit('chore: config (demo T1)'));
  }, /freshRetry/);
});

test('an interrupted retry is found and undone by one command', (t) => {
  const { cwd, git, retry, base, old, text } = fixture(t);
  git('branch', 'retry/demo-T1/old', old);
  appendFileSync(path.join(cwd, '.git/harness-retries.jsonl'), `${JSON.stringify({ kind: 'started', key: 'demo T1', branch: 'wt/demo', base, old })}\n`);
  git('reset', '-q', '--hard', base);
  writeFileSync(path.join(cwd, 'left.txt'), 'half');
  assert.match(retry('demo', 'T1').stderr, /--restore/);
  assert.equal(retry('--restore').status, 0);
  assert.equal(git('rev-parse', 'HEAD'), old);
  assert.match(text('demo.mjs'), /old/);
  assert.equal(git('show', 'retry/demo-T1/new:left.txt'), 'half');
  assert.match(retry('--restore').stderr, /Nessuna/);
});

test('the results are compared with what happens without a fresh agent, and the experiment ends', (t) => {
  const { cwd, verdict, retry } = fixture(t, { fails: 0 });
  for (const [key, ...values] of [['a T1', 'FAIL', 'FAIL', 'PASS'], ['a T2', 'FAIL', 'FAIL', 'FAIL', 'PASS'], ['a T3', 'FAIL', 'PASS'], ['a T4', 'FAIL', 'FAIL']]) for (const value of values) verdict(value, key);
  const log = readFileSync(path.join(cwd, '.git/harness-verifier.log'), 'utf8');
  assert.deepEqual(afterTwoFails(log), { tickets: 2, passed: 1 });
  assert.deepEqual(afterTwoFails(log, new Set(['a T1'])), { tickets: 1, passed: 0 });
  assert.match(retry('--results').stdout, /0 su 5[\s\S]*1 su 2/);
  verdict('FAIL');
  assert.equal(retryHint(cwd, 'demo', 'T1'), '');
  verdict('FAIL');
  assert.match(retryHint(cwd, 'demo', 'T1'), /harness\/run retry demo T1/);
  for (let i = 0; i < 5; i += 1) appendFileSync(path.join(cwd, '.git/harness-retries.jsonl'), ['started', 'ended'].map((kind) => `${JSON.stringify({ kind, key: `b T${i}`, verdict: 'PASS' })}\n`).join(''));
  assert.match(retryHint(cwd, 'demo', 'T1'), /--results/);
  assert.match(retry('demo', 'T1').stderr, /esperimento è finito/);
});

test('an attempt of another worktree is named and cannot be undone from here', (t) => {
  const { cwd, env, git, base, old } = fixture(t);
  const other = `${cwd}-b`;
  t.after(() => rmSync(other, { recursive: true, force: true }));
  git('worktree', 'add', '-qb', 'wt/other', other, base);
  writeFileSync(path.join(other, 'mine.txt'), 'mine');
  const inOther = (...args) => spawnSync(process.execPath, [cli('retry'), ...args], { cwd: other, env, encoding: 'utf8' });
  const log = path.join(cwd, '.git/harness-retries.jsonl');
  const started = (more) => writeFileSync(log, `${JSON.stringify({ kind: 'started', key: 'demo T1', branch: 'wt/demo', base, old, ...more })}\n`);
  // Without `root` it was written by an older version: the branch in use says where it is.
  for (const more of [{ root: cwd }, {}]) {
    started(more);
    for (const args of [['--restore'], ['demo', 'T2']]) {
      const run = inOther(...args);
      assert.equal(run.status, 2);
      assert.ok(run.stderr.includes(cwd), run.stderr);
    }
    assert.equal(execFileSync('git', ['branch', '--show-current'], { cwd: other, encoding: 'utf8' }).trim(), 'wt/other');
    assert.equal(readFileSync(path.join(other, 'mine.txt'), 'utf8'), 'mine');
    assert.equal(git('rev-parse', 'HEAD'), old);
  }
  started({ root: `${cwd}-gone` });
  assert.equal(spawnSync(process.execPath, [cli('retry'), '--restore'], { cwd, env, encoding: 'utf8' }).status, 0, 'a worktree that is gone does not block it for ever');
});

test('a private file the ticket itself ignores is neither committed nor counted against the new agent', (t) => {
  const { cwd, git, write, commit, verdict, retry, text } = fixture(t, { fails: 0 });
  write('.gitignore', '.env.local\n');
  const old = commit('chore: ignore (demo T1)');
  for (let i = 0; i < 2; i += 1) verdict('FAIL', 'demo T1', old);
  write('.env.local', 'private');
  const run = retry('demo', 'T1');
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /\.env\.local[\s\S]*non conta/);
  assert.equal(existsSync(path.join(cwd, '.git/prompt')), false, 'no agent was started');
  assert.equal(git('rev-parse', 'HEAD'), old);
  assert.equal(text('.env.local'), 'private');
  assert.equal(git('log', '--all', '--format=%h', '--', '.env.local'), '');
  assert.equal(git('branch', '--list', 'retry/*'), '');
  rmSync(path.join(cwd, '.env.local'));
  assert.equal(retry('demo', 'T1').status, 0, 'and it can be repeated');
});

test('files ignored only by the new agent are not deleted when the first solution comes back', (t) => {
  const { cwd, git, base, old, retry, text, write } = fixture(t);
  appendFileSync(path.join(cwd, '.git/harness-retries.jsonl'), `${JSON.stringify({ kind: 'started', key: 'demo T1', root: cwd, branch: 'wt/demo', base, old })}\n`);
  git('reset', '-q', '--hard', base);
  write('.gitignore', 'out/\n');
  write('out/report.txt', 'result');
  write('left.txt', 'half');
  const run = retry('--restore');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(text('out/report.txt'), 'result');
  assert.match(run.stdout, /out\/report\.txt/);
  assert.equal(existsSync(path.join(cwd, 'left.txt')), false);
  assert.equal(git('show', 'retry/demo-T1/new:left.txt'), 'half');
});

test('an attempt noted after a torn line is still found', (t) => {
  const { cwd, retry } = fixture(t);
  appendFileSync(path.join(cwd, '.git/harness-retries.jsonl'), '{"ts":"20');
  assert.equal(retry('demo', 'T1').status, 0);
  assert.match(retry('--results').stdout, /1 su 5 tentativi previsti, 1 chiusi/);
});

test('from another branch --restore touches nothing and says where to go', (t) => {
  const { cwd, git, base, old, retry, text, write } = fixture(t);
  const log = path.join(cwd, '.git/harness-retries.jsonl');
  const started = (root) => writeFileSync(log, `${JSON.stringify({ kind: 'started', key: 'demo T1', root, branch: 'wt/demo', base, old })}\n`);
  git('reset', '-q', '--hard', base);
  git('switch', '-qc', 'altro');
  write('.gitignore', 'demo.mjs\n');
  write('demo.mjs', 'my data');
  write('mine.txt', 'mine');
  for (const root of [cwd, `${cwd}-gone`]) {
    started(root);
    const run = retry('--restore');
    assert.equal(run.status, 2);
    assert.match(run.stderr, /altro[\s\S]*git switch wt\/demo/);
    assert.deepEqual([git('branch', '--show-current'), text('demo.mjs'), text('mine.txt'), git('branch', '--list', 'retry/*')], ['altro', 'my data', 'mine', '']);
  }
});

test('when the worktree of the attempt is gone, work found here is not of the attempt', (t) => {
  const { cwd, base, old, retry, text, write } = fixture(t);
  writeFileSync(path.join(cwd, '.git/harness-retries.jsonl'), `${JSON.stringify({ kind: 'started', key: 'demo T1', root: `${cwd}-gone`, branch: 'wt/demo', base, old })}\n`);
  write('mine.txt', 'mine');
  const run = retry('--restore');
  assert.equal(run.status, 2);
  assert.match(run.stderr, /non committate/);
  assert.equal(text('mine.txt'), 'mine');
});

test('an ignored file in the place of one of the first solution is kept before it comes back', (t) => {
  const { cwd, git, base, old, retry, text, write } = fixture(t);
  writeFileSync(path.join(cwd, '.git/harness-retries.jsonl'), `${JSON.stringify({ kind: 'started', key: 'demo T1', root: cwd, branch: 'wt/demo', base, old })}\n`);
  git('reset', '-q', '--hard', base);
  writeFileSync(path.join(cwd, '.git/info/exclude'), 'demo.mjs\n');
  write('demo.mjs', 'my data');
  const run = retry('--restore');
  assert.equal(run.status, 0, run.stderr);
  assert.match(text('demo.mjs'), /old/);
  assert.equal(git('show', 'retry/demo-T1/new:demo.mjs'), 'my data');
});

test('the new solution gets the level of control the first one was judged with', (t) => {
  for (const [levels, agents] of [[['sensitive', 'ordinary'], 2], [['deep', 'deep'], 2], [['ordinary', 'ordinary'], 1]]) {
    const { cwd, old, retry } = fixture(t, { fails: 0 });
    const log = path.join(cwd, '.git/harness-verifier.log');
    for (const level of levels) appendFileSync(log, `${JSON.stringify({ ts: 'x', key: 'demo T1', head: old, verdict: 'FAIL', evidence: { level, checks: [] } })}\n`);
    const run = retry('demo', 'T1');
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const { evidence } = JSON.parse(readFileSync(log, 'utf8').trim().split('\n').at(-1));
    assert.deepEqual([evidence.checks.length, evidence.level === 'deep'], [agents, levels[0] === 'deep'], levels.join());
  }
});
