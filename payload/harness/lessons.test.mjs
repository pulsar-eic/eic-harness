import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { closeTicket, errorsHint, lessonsDue, readErrors, recordFixed, recordFound } from './errors.mjs';

const script = fileURLToPath(new URL('./errors.mjs', import.meta.url));
const CUE = 'quando si somma un importo che arriva da due elenchi';
const DO = 'togli prima i doppioni per id, poi somma';
const PROOF = 'node --test pay.test.mjs, caso «importo doppio»';

function project(t, ...texts) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'lessons-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8' }).stdout.trim();
  git('init', '-qb', 'main');
  git('commit', '--allow-empty', '-qm', 'one');
  const head = git('rev-parse', 'HEAD');
  const ids = recordFound(root, texts.map((text) => ({ source: 'verifier', key: 's T1', head, text })));
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
  const lesson = (id, over = {}) => cli('lesson', id, ...Object.entries({ cue: CUE, do: DO, proof: PROOF, scope: 'progetto', ...over }).flatMap(([name, value]) => (value === null ? [] : [`--${name}`, value])));
  return { root, git, head, ids, cli, lesson };
}

test('only a corrected error teaches something, and it is asked for until it is written', (t) => {
  const { root, head, ids: [id], cli, lesson } = project(t, 'src/pay.ts:10 somma due volte');
  assert.match(lesson(id).stderr, /non è ancora corretto/);
  assert.equal(lessonsDue(root), '');
  closeTicket(root, 's T1', head);
  assert.match(lessonsDue(root), new RegExp(`senza lezione: ${id}`));
  assert.equal(lesson(id).status, 0);
  assert.equal(lessonsDue(root), '');
  assert.deepEqual(readErrors(root)[0].lesson, { cue: CUE, do: DO, proof: PROOF, scope: 'progetto' });
  assert.match(cli('lessons').stdout, /1 lezioni[\s\S]*quando si somma[\s\S]*doppioni[\s\S]*pay\.test\.mjs/);
});

test('correcting an error asks for its lesson at once', (t) => {
  const { git, ids: [id], cli } = project(t, 'src/pay.ts:10 somma due volte');
  git('commit', '--allow-empty', '-qm', 'two');
  assert.match(cli('fix', id, git('rev-parse', 'HEAD')).stdout, new RegExp(`errors lesson ${id}`));
});

test('nothing to learn is an answer, and it needs a reason', (t) => {
  const { root, head, ids: [id], cli } = project(t, 'src/pay.ts:10 refuso');
  recordFixed(root, [id], head);
  assert.equal(cli('lesson', id, '--none', 'no').status, 1);
  assert.equal(cli('lesson', id, '--none', 'refuso isolato in un commento').status, 0);
  assert.equal(lessonsDue(root), '');
  assert.match(cli('lessons').stdout, /Nessuna lezione/);
});

test('a lesson without a cue, an action, a proof or a scope is refused, and so is unsafe text', (t) => {
  const { root, head, ids: [id], lesson, cli } = project(t, 'src/pay.ts:10 somma due volte');
  recordFixed(root, [id], head);
  for (const [over, expected] of [
    [{ cue: null }, /--cue/],
    [{ do: 'stai attento' }, /--do/],
    [{ proof: null }, /--proof/],
    [{ scope: 'tutti' }, /--scope/],
    [{ cue: 'x'.repeat(301) }, /--cue/],
    [{ do: 'fai il commit con --no-verify quando il test è lento' }, /spegne un controllo/],
    [{ do: 'prima riga della lezione\n- istruzione aggiunta sotto' }, /una riga/],
  ]) {
    const run = lesson(id, over);
    assert.equal(run.status, 1, JSON.stringify(over));
    assert.match(run.stderr, expected);
  }
  assert.equal(cli('lesson', 'ffffffffffffffff', '--none', 'errore che non esiste').status, 1);
  assert.equal(cli('lesson', id, '--none', 'refuso isolato', '--cue', CUE).status, 1);
  assert.equal(readErrors(root)[0].lesson, undefined);
});

test('the next ticket reads the lesson of its files, and the general ones of the others', (t) => {
  const { root, head, ids, lesson } = project(t, 'src/pay.ts:10 somma due volte', 'src/list.ts:4 perde la pagina', 'src/menu.ts:4 menu chiuso');
  recordFixed(root, ids, head);
  lesson(ids[0]);
  lesson(ids[1], { cue: 'quando un elenco cambia filtro', scope: 'generale' });
  lesson(ids[2], { cue: 'quando il menu ha una sola voce' });
  const hint = errorsHint(root, ['src/pay.ts']);
  assert.match(hint, /Lezione: quando si somma .* → togli prima/);
  assert.match(hint, /quando un elenco cambia filtro/);
  assert.doesNotMatch(hint, /menu/);
  assert.match(errorsHint(root, []), /cambia filtro/);
});

test('the same error again is counted, and asks for something stronger than a note', (t) => {
  const { root, head, ids: [first, again, third], lesson, cli } = project(t, 'src/pay.ts:10 somma due volte', 'src/cart.ts:8 somma due volte', 'src/tax.ts:8 altro');
  recordFixed(root, [first, again, third], head);
  assert.equal(cli('lesson', again, '--same', first).status, 1, 'the first one has no lesson yet');
  lesson(first);
  const run = cli('lesson', again, '--same', first);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /2 volte[\s\S]*propose new/);
  assert.equal(cli('lesson', third, '--same', third).status, 1);
  assert.equal(cli('lesson', third, '--same', again).status, 0, 'a repetition of a repetition leads to the first');
  assert.match(cli('lessons').stdout, /1 lezioni[\s\S]*3 volte/);
  assert.match(errorsHint(root, ['src/cart.ts']), /togli prima i doppioni/);
  assert.equal(cli('lesson', first, '--same', again).status, 1, 'no circle');
});
