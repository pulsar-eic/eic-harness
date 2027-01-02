import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { add, approve, list, reject, rollback } from './propose.mjs';
import { caseProblems, copyProject, judgeTrial, margin, runInCopy } from './trial.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const RULE = '.claude/rules/zero.md';
const work = {
  prompt: 'Scrivi in sum.mjs la funzione sum che somma una lista di numeri.',
  files: { 'sum.mjs': 'export const sum = null;\n' },
  check: { files: { 'hidden.mjs': "import { sum } from './sum.mjs';\nif (sum([]) !== 0) process.exit(1);\n" }, run: ['node', 'hidden.mjs'] },
};
const proposal = { target: RULE, old: '', new: 'Una lista vuota vale zero.\n', why: 'Due volte la lista vuota ha rotto il totale.', evidence: ['errore trovato dal verifier'], expect: 'la somma vuota è zero', case: work };

// The fake agent writes the right code only when it finds the rule, and leaves traces behind it.
// Who comes first is told by `set -C`: with the mkdir of uutils (Ubuntu 26.04) two at once may both succeed.
const OBEYS = 'if [ -f .claude/rules/zero.md ]; then echo "export const sum = (l) => l.reduce((a, b) => a + b, 0);" > sum.mjs; else echo "export const sum = (l) => l.reduce((a, b) => a + b);" > sum.mjs; fi\necho x >> trace; [ "$(wc -l < trace)" -eq 1 ] || exit 9';
function project(t, body) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'trial-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'harness'));
  for (const name of readdirSync(here).filter((file) => /\.(?:mjs|json)$/.test(file) && !file.endsWith('.test.mjs'))) cpSync(path.join(here, name), path.join(root, 'harness', name));
  writeFileSync(path.join(root, 'mine.txt'), 'committed\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-qb', 'main');
  git('add', '-A');
  git('commit', '-qm', 'one');
  writeFileSync(path.join(root, 'mine.txt'), 'work in progress\n');
  const bin = path.join(root, '.git/claude');
  writeFileSync(bin, `#!/usr/bin/env bash\necho "$PWD" >> '${root}/.git/where'\n${body}\necho '{"type":"result","subtype":"success","is_error":false,"result":"fatto"}'\n`, { mode: 0o755 });
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'harness/propose.mjs'), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, HARNESS_CLAUDE_BIN: bin, HARNESS_RUN_TICKET: '' } });
  return { root, git, run };
}

test('a change that helps is measured in throwaway copies, then may be approved', (t) => {
  const { root, git, run } = project(t, OBEYS);
  const status = git('status', '--porcelain');
  const id = add(root, proposal);
  assert.throws(() => approve(root, id), /propose try/);
  const result = run('try', id);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /senza 0\/3, con 3\/3[\s\S]*migliora/);
  assert.equal(git('status', '--porcelain'), status, 'the project is untouched');
  const places = new Set(readFileSync(path.join(root, '.git/where'), 'utf8').trim().split('\n'));
  assert.equal(places.size, 2);
  for (const place of places) assert.ok(!place.startsWith(root) && !existsSync(place), place);
  approve(root, id);
  const saved = path.join(root, `evals/harness/proposta-${id}.json`);
  assert.equal(JSON.parse(readFileSync(saved, 'utf8')).prompt, work.prompt, 'the case stays as a regression test');
  rollback(root, id);
  assert.equal(existsSync(saved), false);
  assert.equal(existsSync(path.join(root, RULE)), false);
});

// Two rules in one file: each case works only while its own line is there.
const PAIR = 'for n in uno due; do if grep -q "$n" .claude/rules/zero.md 2>/dev/null; then echo si > $n.txt; else echo no > $n.txt; fi; done';
const sees = (name) => ({ prompt: `Scrivi il file ${name}.txt con la risposta giusta.`, check: { files: { 'hidden.sh': `grep -q si ${name}.txt\n` }, run: ['sh', 'hidden.sh'] } });
const pair = (text, old, name) => ({ ...proposal, old, new: text, case: sees(name) });

test('a change that breaks an approved one is refused, one that keeps it is not', (t) => {
  const { root, run } = project(t, PAIR);
  const first = add(root, pair('regola uno vale\n', '', 'uno'));
  assert.equal(run('try', first).status, 0);
  approve(root, first);
  const bad = add(root, pair('regola due vale\n', 'regola uno vale\n', 'due'));
  const refused = run('try', bad);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, new RegExp(`senza 0/3, con 3/3: migliora, ma rompe la modifica approvata ${first}`));
  assert.match(run('approve', bad).stderr, /rompe/);
  const good = add(root, pair('regola uno vale\nregola due vale\n', 'regola uno vale\n', 'due'));
  const kept = run('try', good);
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /funzionano ancora le modifiche approvate prima \(1\)/);
  approve(root, good);
});

test('two changes tried apart were never tried together', (t) => {
  const { root, run } = project(t, PAIR);
  const first = add(root, pair('regola uno vale\n', '', 'uno'));
  const other = '.claude/rules/altra.md';
  const second = add(root, { ...pair('regola due vale\n', '', 'due'), target: other });
  for (const id of [first, second]) run('try', id);
  approve(root, first);
  const file = path.join(root, '.git/harness-proposals', `${second}.json`);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...saved, trial: { ...saved.trial, before: 0, after: 3, verdict: 'migliora' } }));
  assert.match(run('approve', second).stderr, new RegExp(`${first}: le due modifiche insieme`));
});

test('an approved case that already fails today is reported, not blamed on the new change', (t) => {
  const { root, run } = project(t, PAIR);
  mkdirSync(path.join(root, 'evals/harness'), { recursive: true });
  writeFileSync(path.join(root, 'evals/harness/proposta-0123abcd.json'), JSON.stringify({ source: 'x', ...sees('due') }));
  const result = run('try', add(root, pair('regola uno vale\n', '', 'uno')));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0123abcd non funzionava già prima/);
});

test('a change without effect keeps the old text, and only the words of the user override it', (t) => {
  const { root, run } = project(t, 'echo "export const sum = 1;" > sum.mjs');
  const id = add(root, proposal);
  const result = run('try', id);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /senza 0\/3, con 0\/3[\s\S]*non dimostrat/);
  assert.match(run('approve', id).stderr, /non dimostrat/);
  assert.equal(existsSync(path.join(root, RULE)), false);
  assert.equal(run('approve', id, '--untested', 'no').status, 1);
  assert.equal(run('approve', id, '--untested', 'lo vuole l’utente comunque').status, 0);
  assert.match(readFileSync(path.join(root, '.git/harness-improvements.jsonl'), 'utf8'), /lo vuole l’utente/);
});

test('a run that never happened is not a failure of the text', (t) => {
  const { root, run } = project(t, `echo '{"type":"result","subtype":"success","is_error":true,"result":"usage limit reached"}'; exit 1`);
  const id = add(root, proposal);
  const result = run('try', id);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /non misurata[\s\S]*usage limit/i);
  assert.equal(list(root)[0].trial, undefined);
});

test('the trial of an older text does not count', (t) => {
  const { root, run } = project(t, OBEYS);
  const id = add(root, proposal);
  assert.equal(run('try', id).status, 0);
  assert.equal(add(root, proposal), id);
  assert.throws(() => approve(root, id), /propose try/);
});

test('how many runs of difference are needed is computed, not guessed', () => {
  assert.deepEqual([3, 4, 5, 10].map(margin), [2, 3, 3, 4]);
  assert.equal(judgeTrial(0, 2, 3), 'migliora');
  assert.equal(judgeTrial(1, 2, 3), 'non dimostrata');
  assert.equal(judgeTrial(3, 3, 3), 'non serve');
  assert.equal(judgeTrial(3, 1, 3), 'peggiora');
});

test('a case must measure something, stay in its copy and not give the answer away', () => {
  const bad = (over) => caseProblems({ ...work, ...over }, proposal.new).join('; ');
  assert.equal(bad({}), '');
  assert.match(bad({ check: undefined }), /misura/);
  assert.match(bad({ prompt: 'Ricorda: Una lista vuota vale zero. Scrivi sum.' }), /suggerisce/);
  for (const file of ['../x', '/etc/x', '.git/config', '.claude/settings.json', 'harness/run', 'CLAUDE.md']) assert.match(bad({ files: { [file]: 'x' } }), /percorso/, file);
  assert.match(bad({ allowedTools: 'Bash' }), /allowedTools/);
  assert.match(bad({ check: { files: work.check.files, run: 'node hidden.mjs' } }), /run/);
  assert.match(bad({ expect: { match: ['('] } }), /espressione/);
  assert.match(bad({ model: 'opus' }), /model/);
});

const NEG = 'grep -qs uno docs/project/*.md && ! grep -qs due .claude/rules/*.md && echo si > uno.txt; grep -qs due .claude/rules/*.md && echo si > due.txt';

test('an approved change under docs/project counts before its commit too', (t) => {
  const { root, run } = project(t, NEG);
  const first = add(root, { ...pair('regola uno vale\n', '', 'uno'), target: 'docs/project/note.md' });
  assert.equal(run('try', first).status, 0);
  approve(root, first);
  assert.match(run('try', add(root, pair('regola due vale\n', '', 'due'))).stdout, new RegExp(`rompe la modifica approvata ${first}`));
});

test('instructions that Git ignores are tried like the others', (t) => {
  const { root, run } = project(t, PAIR.replaceAll('.claude/rules/zero.md', '.claude/rules/*.md'));
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  const first = add(root, pair('regola uno vale\n', '', 'uno'));
  assert.match(run('try', first).stdout, /con 3\/3: migliora/);
  approve(root, first);
  const next = run('try', add(root, { ...pair('regola due vale\n', '', 'due'), target: '.claude/rules/altra.md' }));
  assert.match(next.stdout, /funzionano ancora le modifiche approvate prima \(1\)/, next.stderr);
});

test('of what Git ignores only the instructions reach a copy: no programs, no secrets', (t) => {
  const { root } = project(t, '');
  const skill = '.claude/skills/foo';
  const write = (name, text = 'x') => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  };
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  // Long enough together to exceed the arguments of one command.
  for (let i = 0; i < 6000; i += 1) write(`${skill}/node_modules/${'pacchetto-'.repeat(18)}${i % 20}/${'file-'.repeat(30)}${i}.js`);
  for (const name of ['SKILL.md', 'references/uso.md', '.env', '.env.local', 'chiave.pem', '.venv/bin/x', 'dati.json']) write(`${skill}/${name}`);
  // Not ignored, not committed: a secret does not travel either.
  for (const name of ['.env', 'server.key', 'id_rsa', 'node_modules/a/SKILL.md', 'SKILL.md', 'scripts/uso.sh']) write(`.agents/skills/bar/${name}`);
  const link = path.join(root, '.claude/skills/fuori');
  symlinkSync(path.join(root, 'harness'), link);
  const copy = copyProject(root, { '.claude/rules/zero.md': 'regola\n' });
  t.after(copy.drop);
  copy.reset();
  const inside = (name) => readdirSync(path.join(copy.dir, name), { recursive: true, withFileTypes: true }).filter((item) => !item.isDirectory()).map((item) => path.relative(copy.dir, path.join(item.parentPath ?? item.path, item.name))).sort();
  assert.deepEqual(inside('.claude'), ['.claude/rules/zero.md', `${skill}/SKILL.md`, `${skill}/references/uso.md`]);
  assert.deepEqual(inside('.agents'), ['.agents/skills/bar/SKILL.md', '.agents/skills/bar/scripts/uso.sh']);
});

test('the reason of an approved change never blocks the next one', (t) => {
  const { root, run } = project(t, PAIR.replaceAll('.claude/rules/zero.md', '.claude/rules/*.md'));
  const first = add(root, { ...pair('regola uno vale\n', '', 'uno'), why: 'L’agente ha usato git commit --no-verify due volte.' });
  assert.equal(run('try', first).status, 0);
  approve(root, first);
  const second = add(root, { ...pair('regola due vale\n', '', 'due'), target: '.claude/rules/altra.md' });
  const result = run('try', second);
  assert.equal(result.status, 0, result.stderr);
  approve(root, second);
});

test('the agent never finds the hidden checks of the approved cases', (t) => {
  const { root, run } = project(t, `ls evals/harness >> "$(dirname "$0")/seen" 2>/dev/null; ${PAIR.replaceAll('.claude/rules/zero.md', '.claude/rules/*.md')}`);
  const first = add(root, pair('regola uno vale\n', '', 'uno'));
  run('try', first);
  approve(root, first);
  const second = run('try', add(root, { ...pair('regola due vale\n', '', 'due'), target: '.claude/rules/altra.md' }));
  assert.match(second.stdout, /funzionano ancora le modifiche approvate prima \(1\)/, second.stderr);
  assert.equal(readFileSync(path.join(root, '.git/seen'), 'utf8'), '');
});

const started = async (root, id, env = {}) => {
  const child = spawn(process.execPath, [path.join(root, 'harness/propose.mjs'), 'try', id], { cwd: root, env: { ...process.env, HARNESS_CLAUDE_BIN: path.join(root, '.git/claude'), HARNESS_RUN_TICKET: '', ...env } });
  let err = '';
  let out = '';
  child.stderr.on('data', (data) => (err += data));
  child.stdout.on('data', (data) => (out += data));
  const ended = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, err, out })));
  while (!existsSync(path.join(root, '.git/where'))) await new Promise((resolve) => setTimeout(resolve, 50));
  return { child, ended };
};

test('a proposal decided while it was being tried does not come back', async (t) => {
  const { root } = project(t, `sleep 1\n${OBEYS}`);
  const id = add(root, proposal);
  const { ended } = await started(root, id);
  reject(root, id);
  const { code, err } = await ended;
  assert.equal(code, 1);
  assert.match(err, /durante la prova/);
  assert.deepEqual(list(root), []);
});

test('an interrupted trial leaves no copy, and the next one removes those of a killed process', async (t) => {
  const { root, run } = project(t, `sleep 2\n${OBEYS}`);
  const tmp = path.join(root, '.git/tmp');
  mkdirSync(tmp);
  const id = add(root, proposal);
  const { child, ended } = await started(root, id, { TMPDIR: tmp });
  child.kill('SIGTERM');
  assert.equal((await ended).signal, 'SIGTERM');
  assert.deepEqual(readdirSync(tmp), []);
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const mine = `harness-trial-${process.pid}-viva`;
  // Of somebody else, whatever its name: it has not the sign of a copy.
  const other = `harness-trial-${dead}-vecchio-backup`;
  for (const name of [`harness-trial-${dead}-morta`, mine, other]) mkdirSync(path.join(tmp, name));
  for (const name of [`harness-trial-${dead}-morta`, mine]) writeFileSync(path.join(tmp, name, '.harness-trial'), '');
  writeFileSync(path.join(tmp, other, 'foto.txt'), 'x');
  const before = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  t.after(() => (before === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = before)));
  assert.equal(run('try', id).status, 0);
  assert.deepEqual(readdirSync(tmp).sort(), [mine, other].sort());
});

test('stopping a trial stops its agent and the copy still being made', async (t) => {
  // The agent of one arm is at work while the other arm is still cloning.
  const { root } = project(t, `sleep 2\ntouch "$(dirname "$0")/finished"\n${OBEYS}`);
  const tmp = path.join(root, '.git/tmp');
  const bin = path.join(root, '.git/bin');
  mkdirSync(tmp);
  mkdirSync(bin);
  const git = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(path.join(bin, 'git'), `#!/usr/bin/env bash\ncase " $* " in *" clone "*) (set -C; : > '${bin}/first') 2>/dev/null || sleep 2 ;; esac\nexec '${git}' "$@"\n`, { mode: 0o755 });
  const id = add(root, proposal);
  const { child, ended } = await started(root, id, { TMPDIR: tmp, PATH: `${bin}:${process.env.PATH}` });
  child.kill('SIGTERM');
  assert.equal((await ended).signal, 'SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 3500));
  assert.deepEqual(readdirSync(tmp), [], 'nobody writes the copy again');
  assert.ok(!existsSync(path.join(root, '.git/finished')), 'the agent does not go on alone');
});

test('stopping a trial does not touch the other programs of the same process', async (t) => {
  const { root } = project(t, `sleep 6\n${OBEYS}`);
  const script = path.join(root, '.git/host.mjs');
  // A program that runs a trial and, for its own reasons, something else.
  writeFileSync(script, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { trial } from ${JSON.stringify(path.join(root, 'harness/trial.mjs'))};
const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(path.join(root, '.git/other'))}, String(other.pid));
await trial(${JSON.stringify(root)}, ${JSON.stringify(work)}, ${JSON.stringify(RULE)}, null, 'x', 3);
`);
  const child = spawn(process.execPath, [script], { cwd: root, env: { ...process.env, HARNESS_CLAUDE_BIN: path.join(root, '.git/claude') } });
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve(signal)));
  while (!existsSync(path.join(root, '.git/where'))) await new Promise((resolve) => setTimeout(resolve, 50));
  child.kill('SIGTERM');
  assert.equal(await ended, 'SIGTERM');
  const other = Number(readFileSync(path.join(root, '.git/other'), 'utf8'));
  assert.doesNotThrow(() => process.kill(other, 0), 'it was stopped as well');
  process.kill(other, 'SIGKILL');
});

test('when one arm cannot start the other one does not go on', async (t) => {
  const { root } = project(t, `sleep 4\ntouch "$(dirname "$0")/finished"\n${OBEYS}`);
  const tmp = path.join(root, '.git/tmp');
  const bin = path.join(root, '.git/bin');
  mkdirSync(tmp);
  mkdirSync(bin);
  const git = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // The second clone fails when the agent of the first is at work.
  writeFileSync(path.join(bin, 'git'), `#!/usr/bin/env bash\ncase " $* " in *" clone "*) (set -C; : > '${bin}/first') 2>/dev/null || { while [ ! -e '${root}/.git/where' ]; do sleep 0.1; done; echo rotto >&2; exit 1; } ;; esac\nexec '${git}' "$@"\n`, { mode: 0o755 });
  const id = add(root, proposal);
  const { ended } = await started(root, id, { TMPDIR: tmp, PATH: `${bin}:${process.env.PATH}` });
  const { code, err, out } = await ended;
  assert.notEqual(code, 0, `out: ${out} err: ${err} bin: ${readdirSync(bin)}`);
  assert.match(err, /rotto/);
  await new Promise((resolve) => setTimeout(resolve, 4500));
  assert.ok(!existsSync(path.join(root, '.git/finished')), 'the other agent goes on alone');
  assert.deepEqual(readdirSync(tmp), []);
});

test('an arm that measured nothing stops the other one at once', async (t) => {
  // A usage limit for the first that asks; the other one is at work.
  const { root } = project(t, `if (set -C; : > "$(dirname "$0")/primo") 2>/dev/null; then while [ "$(wc -l < "$(dirname "$0")/where")" -lt 2 ]; do sleep 0.1; done; echo '{"type":"result","is_error":true,"result":"limite"}'; exit 1; fi\nsleep 3\ntouch "$(dirname "$0")/finished"`);
  const tmp = path.join(root, '.git/tmp');
  mkdirSync(tmp);
  const { ended } = await started(root, add(root, proposal), { TMPDIR: tmp });
  const { code, err } = await ended;
  assert.notEqual(code, 0);
  assert.match(err, /limite/);
  await new Promise((resolve) => setTimeout(resolve, 3200));
  assert.ok(!existsSync(path.join(root, '.git/finished')));
  assert.deepEqual(readdirSync(tmp), []);
});

test('a trial that fails leaves alone another one of the same process', async (t) => {
  const { root } = project(t, `sleep 1\n${OBEYS}`);
  const broken = path.join(root, '.git/nessuno');
  const script = path.join(root, '.git/host.mjs');
  writeFileSync(script, `import { trial } from ${JSON.stringify(path.join(root, 'harness/trial.mjs'))};
const go = () => trial(${JSON.stringify(root)}, ${JSON.stringify(work)}, ${JSON.stringify(RULE)}, null, 'Una lista vuota vale zero.\\n', 1);
const good = go();
process.env.HARNESS_CLAUDE_BIN = ${JSON.stringify(broken)};
const bad = await go().then(() => 'riuscita', (error) => error.message);
console.log(JSON.stringify({ bad, good: await good.then(({ after }) => after, (error) => error.message) }));
`);
  const { stdout, stderr } = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', timeout: 30_000, env: { ...process.env, HARNESS_CLAUDE_BIN: path.join(root, '.git/claude') } });
  const { bad, good } = JSON.parse(stdout || `{"bad":${JSON.stringify(stderr)}}`);
  assert.match(bad, /ENOENT/);
  assert.equal(good, 1);
});

test('a copy does not write into the programs of the project and ignores the user\'s clone settings', (t) => {
  const { root } = project(t, '');
  mkdirSync(path.join(root, 'harness/.tools/bin'), { recursive: true });
  symlinkSync(process.execPath, path.join(root, 'harness/.tools/bin/node'));
  writeFileSync(path.join(root, '.gitignore'), '/harness/.tools\n.claude/\n');
  mkdirSync(path.join(root, '.claude/skills/clonata'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: path.join(root, '.claude/skills/clonata') });
  writeFileSync(path.join(root, '.claude/skills/clonata/SKILL.md'), 'x');
  const config = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'clone.defaultRemoteName', GIT_CONFIG_VALUE_0: 'upstream' };
  Object.assign(process.env, config);
  t.after(() => Object.keys(config).forEach((name) => delete process.env[name]));
  const copy = copyProject(root);
  t.after(copy.drop);
  copy.reset();
  assert.equal(readlinkSync(path.join(copy.dir, 'harness/.tools/bin/node')), process.execPath);
  writeFileSync(path.join(copy.dir, 'harness/.tools/bin/nuovo'), 'x');
  copy.reset();
  assert.ok(existsSync(path.join(copy.dir, '.claude/skills/clonata/SKILL.md')));
  assert.deepEqual(readdirSync(path.join(root, 'harness/.tools/bin')), ['node']);
  assert.deepEqual(readdirSync(path.join(copy.dir, 'harness/.tools/bin')), ['node'], 'each run finds the same programs');
});

test('a case cannot write outside its copy, by a path or through a link', (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'put-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, 'copia');
  mkdirSync(path.join(home, 'fuori'));
  mkdirSync(path.join(dir, 'dentro'), { recursive: true });
  symlinkSync(path.join(home, 'fuori'), path.join(dir, 'porta'));
  symlinkSync(path.join(home, 'nuovo.txt'), path.join(dir, 'pende'));
  symlinkSync(path.join(dir, 'dentro'), path.join(dir, 'qui'));
  const claude = path.join(home, 'claude');
  writeFileSync(claude, '#!/bin/sh\necho \'{"type":"result","subtype":"success","is_error":false,"result":"fatto"}\'\n', { mode: 0o755 });
  const run = (more) => runInCopy({ prompt: 'x', expect: {}, ...more }, { dir, reset() {} }, { claude });
  for (const name of ['../scritto.txt', 'a/../../scritto.txt', path.join(home, 'scritto.txt'), 'porta/scritto.txt', 'porta/sotto/scritto.txt', 'pende', '.git/hooks/x', '.GIT/config'])
    for (const more of [{ files: { [name]: 'x' } }, { check: { files: { [name]: 'x' }, run: ['true'] } }]) {
      const outcome = run(more);
      assert.deepEqual([outcome.ok, outcome.broken], [false, true], name);
      assert.match(outcome.failures.join(), /fuori dalla copia/, name);
    }
  assert.deepEqual([readdirSync(path.join(home, 'fuori')), readdirSync(home).sort()], [[], ['claude', 'copia', 'fuori']]);
  assert.equal(run({ files: { 'a/b.txt': 'x', 'qui/c.txt': 'y' } }).ok, true);
  assert.equal(readFileSync(path.join(dir, 'dentro/c.txt'), 'utf8'), 'y');
});
