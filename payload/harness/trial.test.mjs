import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { add, approve, list, rollback } from './propose.mjs';
import { caseProblems, judgeTrial, margin } from './trial.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const RULE = '.claude/rules/zero.md';
const work = {
  prompt: 'Scrivi in sum.mjs la funzione sum che somma una lista di numeri.',
  files: { 'sum.mjs': 'export const sum = null;\n' },
  check: { files: { 'hidden.mjs': "import { sum } from './sum.mjs';\nif (sum([]) !== 0) process.exit(1);\n" }, run: ['node', 'hidden.mjs'] },
};
const proposal = { target: RULE, old: '', new: 'Una lista vuota vale zero.\n', why: 'Due volte la lista vuota ha rotto il totale.', evidence: ['errore trovato dal verifier'], expect: 'la somma vuota è zero', case: work };

// The fake agent writes the right code only when it finds the rule, and leaves traces behind it.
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
