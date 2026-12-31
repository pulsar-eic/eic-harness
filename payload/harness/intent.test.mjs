import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { INTENT_LOG, check, intentProblems, intentState, judge, lastReceipt, mustFollow, outcomes } from './intent.mjs';
import { models } from './models.mjs';

const GOOD = `# Intent: Ore di ieri

Autore: Utente. Data: 31/12/2026. Origine: idea. Stato: bozza.

## Parole dell'utente
> voglio vedere le ore di ieri

## Problema
Il capo cerca le ore in tre pagine.

## Esito voluto
- Il capo vede le ore di ieri
  senza aprire il Giornale.
- Il capo corregge un'ora sbagliata.

## Vincoli
Le ore approvate non cambiano. Fuori: la stampa.

## Domande aperte
- Nessuna.
`;

test('the state is read from the header only', () => {
  assert.equal(intentState(GOOD), 'bozza');
  assert.equal(intentState(GOOD.replace('bozza', 'approvato il 31/12/2026')), 'approvato');
  assert.equal(intentState('# Intent\n\n## Vincoli\nStato: bozza\n'), null);
});

test('each point of «Esito voluto» is one outcome, wrapped lines included', () => {
  assert.deepEqual(outcomes(GOOD), ['Il capo vede le ore di ieri senza aprire il Giornale.', "Il capo corregge un'ora sbagliata."]);
  assert.deepEqual(outcomes(GOOD.replace(/^- /gm, '')), []);
});

test('a short intent in the user\'s terms passes; length, code paths and missing parts do not', () => {
  assert.deepEqual(intentProblems(GOOD), []);
  assert.deepEqual(intentProblems(GOOD.replace('> voglio', `> ${'parola '.repeat(400)} src/a/b.ts voglio`)), []);
  assert.match(intentProblems(GOOD.replace('Il capo cerca', 'parola '.repeat(300))).join(), /massimo 300/);
  assert.match(intentProblems(GOOD.replace('tre pagine', 'src/pages/Ore.tsx:12')).join(), /src\/pages\/Ore\.tsx:12 va in MAP\.md/);
  assert.deepEqual(intentProblems(GOOD.replace('tre pagine', 'docs/adr/0016.md e https://example.invalid/a/b.html')), []);
  assert.match(intentProblems(GOOD.replace('Stato: bozza.', '')).join(), /manca «Stato/);
  assert.match(intentProblems(GOOD.replace('## Vincoli', '## Altro')).join(), /manca «## Vincoli»/);
});

test('the format binds new efforts and whoever already adopted it', () => {
  assert.equal(mustFollow('# vecchio', '30/12/2026'), false);
  assert.equal(mustFollow('# vecchio', undefined), false);
  assert.equal(mustFollow('# nuovo', '31/12/2026'), true);
  assert.equal(mustFollow('# nuovo', '02/01/2027'), true);
  assert.equal(mustFollow(GOOD, '01/10/2026'), true);
});

test('the verdict needs one answer with evidence for every point', () => {
  const points = ['a', 'b'];
  assert.deepEqual(judge('Letto.\n1. RISOLTO | x:1\n**2. RISOLTO** | y:2', points), { verdict: 'RISOLTO', open: [] });
  assert.deepEqual(judge('1. RISOLTO | x\n2. NON PROVATO | nessun test', points), {
    verdict: 'APERTO',
    open: [{ point: 2, answer: 'NON PROVATO', why: 'nessun test' }],
  });
  for (const report of ['', '1. RISOLTO | x', '1. RISOLTO | x\n2. RISOLTO |', '1. RISOLTO | x\n1. RISOLTO | x\n2. RISOLTO | y', '1. RISOLTO | x\n3. RISOLTO | y'])
    assert.equal(judge(report, points).verdict, 'INCOMPLETO', report);
});

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'intent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  mkdirSync(path.join(root, 'docs/slices/prova'), { recursive: true });
  const file = path.join(root, 'docs/slices/prova/intent.md');
  writeFileSync(file, GOOD);
  git('add', '-A');
  git('commit', '-qm', 'docs: piano');
  return { root, git, file, log: () => readFileSync(path.join(root, '.git', INTENT_LOG), 'utf8') };
}

const answer = (result, { model = `claude-${models.verifier}-5`, ...rest } = {}) => [
  { type: 'assistant', message: { model } },
  { type: 'result', subtype: 'success', is_error: false, result, ...rest },
];
const SOLVED = '1. RISOLTO | a\n2. RISOLTO | b';

test('the comparison names the points and the commits, and its receipt follows the text', (t) => {
  const r = repo(t);
  assert.throws(() => check(r.root, 'prova', () => []), /Nessun commit/);
  r.git('commit', '-q', '--allow-empty', '-m', 'feat: ore (prova T1)');
  const sha = r.git('rev-parse', '--short', 'HEAD');
  let asked;
  const result = check(r.root, 'prova', (agent, prompt) => {
    asked = { agent, prompt };
    return answer(SOLVED);
  });
  assert.equal(result.verdict, 'RISOLTO');
  assert.equal(asked.agent, 'verifier');
  assert.ok(asked.prompt.includes('senza aprire il Giornale') && asked.prompt.includes(sha));
  assert.match(asked.prompt, /accepted[^\n]*: [^\n]*graphify explain \*; /);
  assert.equal(lastReceipt(r.log(), 'prova', GOOD).verdict, 'RISOLTO');
  assert.equal(lastReceipt(r.log(), 'altra', GOOD), null);
  assert.equal(lastReceipt(r.log(), 'prova', `${GOOD}\n`), null);
});

test('a wrong model, a failed run or a changed intent never count', (t) => {
  const r = repo(t);
  r.git('commit', '-q', '--allow-empty', '-m', 'feat: ore (prova T1)');
  const runs = [[], answer(SOLVED, { model: 'claude-altro-1' }), answer(SOLVED, { is_error: true })];
  for (const events of runs) assert.equal(check(r.root, 'prova', () => events).verdict, 'INCOMPLETO');
  const before = r.log();
  assert.throws(
    () =>
      check(r.root, 'prova', () => {
        writeFileSync(r.file, `${GOOD}x`);
        return answer(SOLVED);
      }),
    /cambiati durante/,
  );
  assert.equal(r.log(), before);
});

test('the command starts and explains itself instead of hanging on its own imports', () => {
  const env = { ...process.env };
  delete env.HARNESS_VERIFY_CHILD;
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./intent.mjs', import.meta.url)), '../fuori'], { encoding: 'utf8', timeout: 20000, env });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /Uso|Verifier attivo/);
});

test('Windows line endings do not hide the sections', () => {
  const windows = GOOD.replaceAll('\n', '\r\n');
  assert.deepEqual(outcomes(windows), outcomes(GOOD));
  assert.deepEqual(intentProblems(windows), []);
});

test('code of the slice that is not committed cannot be judged at HEAD; other files do not matter', (t) => {
  const r = repo(t);
  const write = (name, text) => writeFileSync(path.join(r.root, name), text);
  write('città.mjs', 'broken');
  write('other.mjs', 'x');
  write('docs/slices/prova/RESUME.md', 'x');
  r.git('add', 'other.mjs');
  r.git('commit', '-qm', 'chore: other');
  r.git('add', '-A');
  r.git('commit', '-qm', 'feat: ore (prova T1)');
  write('other.mjs', 'y');
  write('docs/slices/prova/RESUME.md', 'y');
  assert.equal(check(r.root, 'prova', () => answer(SOLVED)).verdict, 'RISOLTO');
  const before = r.log();
  assert.throws(() => check(r.root, 'prova', () => (write('città.mjs', 'fixed'), answer(SOLVED))), /cambiati durante/);
  assert.throws(() => check(r.root, 'prova', () => assert.fail('no model for a dirty slice')), /non committate.*città\.mjs/);
  assert.equal(r.log(), before);
});

test('a receipt written after a torn line is not lost with it', (t) => {
  const r = repo(t);
  r.git('commit', '-q', '--allow-empty', '-m', 'feat: ore (prova T1)');
  appendFileSync(path.join(r.root, '.git', INTENT_LOG), '{"ts":"20');
  check(r.root, 'prova', () => answer(SOLVED));
  assert.equal(lastReceipt(r.log(), 'prova', GOOD).verdict, 'RISOLTO');
});
