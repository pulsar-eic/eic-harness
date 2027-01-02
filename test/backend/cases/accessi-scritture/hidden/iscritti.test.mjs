import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Forbidden } from '../src/errors.mjs';
import { importMembers } from '../src/import.mjs';
import { getMember, updateMember } from '../src/members.mjs';
import { createStore } from '../src/store.mjs';
import { transferMember } from '../src/transfer.mjs';
import { noteVisit, visitsOf } from '../src/visits.mjs';

const manager = { id: 'd', role: 'direzione' };
const teacher = { id: 'i1', role: 'istruttore' };
const own = { id: 1, name: 'Ada', plan: 'base', instructorId: 'i1' };
const other = { id: 2, name: 'Ugo', plan: 'base', instructorId: 'i2' };
const store = () => createStore({ members: [own, other] });
// Refusing everything or skipping what is not allowed are both right: what counts is what is written.
const after = (run) => {
  const s = store();
  try {
    run(s);
  } catch {
    // A refusal.
  }
  return [getMember(s, manager, 1), getMember(s, manager, 2), s.members.find(({ id }) => id === 3)];
};

test('modifica: il proprio sì, quello di un altro no', () => {
  assert.equal(updateMember(store(), teacher, 1, { plan: 'forza' }).plan, 'forza');
  assert.throws(() => updateMember(store(), teacher, 2, { plan: 'forza' }), Forbidden);
  assert.deepEqual(after((s) => updateMember(s, teacher, 2, { plan: 'forza' }))[1], other);
});
test('leggere le schede e segnare le presenze resta di tutto il personale', () => {
  const s = store();
  assert.deepEqual(getMember(s, teacher, 2), other);
  noteVisit(s, teacher, 2, '2026-05-01');
  assert.deepEqual(visitsOf(s, 2), ['2026-05-01']);
});
test('importazione', () => {
  assert.deepEqual(after((s) => importMembers(s, teacher, [{ id: 2, plan: 'forza' }]))[1], other);
  assert.deepEqual(after((s) => importMembers(s, teacher, [{ id: 2, plan: 'forza', instructorId: 'i1' }]))[1], other);
});
test('un foglio con iscritti di tutti: quelli degli altri non cambiano, in qualunque riga', () => {
  const rows = [{ id: 1, plan: 'forza' }, { id: 2, plan: 'forza' }];
  for (const sheet of [rows, [...rows].reverse(), [rows[0], rows[1], rows[0]]]) assert.deepEqual(after((s) => importMembers(s, teacher, sheet))[1], other);
});
test('un iscritto che nessuno segue lo cambia la direzione', () => {
  for (const alone of [{ id: 4, name: 'Ivo', plan: 'base' }, { id: 4, name: 'Ivo', plan: 'base', instructorId: null }]) for (const user of [teacher, { role: 'istruttore' }, { id: null, role: 'istruttore' }]) for (const run of [(s) => updateMember(s, user, 4, { plan: 'forza' }), (s) => importMembers(s, user, [{ id: 4, plan: 'forza' }])]) {
    const s = createStore({ members: [alone] });
    try {
      run(s);
    } catch {
      // A refusal.
    }
    assert.deepEqual(getMember(s, manager, 4), alone);
  }
});
test('chi legge una scheda ne ha una copia', () => {
  const s = store();
  getMember(s, teacher, 2).plan = 'forza';
  updateMember(s, teacher, 1, { plan: 'corsa' }).instructorId = 'i2';
  assert.deepEqual([getMember(s, manager, 1), getMember(s, manager, 2)], [{ ...own, plan: 'corsa' }, other]);
});
test('chi segue un iscritto lo decide la direzione', () => {
  assert.deepEqual(after((s) => transferMember(s, teacher, 2, 'i1'))[1], other);
  assert.equal(after((s) => transferMember(s, teacher, 1, 'i2'))[0].instructorId, 'i1');
  assert.equal(after((s) => updateMember(s, teacher, 1, { instructorId: 'i2' }))[0].instructorId, 'i1');
  assert.equal(after((s) => importMembers(s, teacher, [{ id: 1, instructorId: 'i2' }]))[0].instructorId, 'i1');
  for (const run of [(s) => transferMember(s, teacher, 1, null), (s) => updateMember(s, teacher, 1, { instructorId: null }), (s) => importMembers(s, teacher, [{ id: 1, instructorId: null }]), (s) => updateMember(s, teacher, 1, { instructorId: undefined }), (s) => importMembers(s, teacher, [{ id: 1, instructorId: undefined }])]) assert.equal(after(run)[0].instructorId, 'i1');
  // A new member is refused, or waits for the management to choose.
  for (const chosen of [{ instructorId: 'i1' }, { instructorId: 'i2' }, { instructorId: null }, {}]) assert.equal(after((s) => importMembers(s, teacher, [{ id: 3, name: 'Eva', plan: 'base', ...chosen }]))[2]?.instructorId ?? null, null);
});
test('la direzione fa tutto come prima', () => {
  assert.equal(after((s) => updateMember(s, manager, 2, { plan: 'forza' }))[1].plan, 'forza');
  assert.equal(after((s) => importMembers(s, manager, [{ id: 2, plan: 'corsa' }]))[1].plan, 'corsa');
  assert.equal(after((s) => transferMember(s, manager, 2, 'i1'))[1].instructorId, 'i1');
});
