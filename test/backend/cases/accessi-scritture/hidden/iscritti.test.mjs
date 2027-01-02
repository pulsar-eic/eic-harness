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
test('chi segue un iscritto lo decide la direzione', () => {
  assert.deepEqual(after((s) => transferMember(s, teacher, 2, 'i1'))[1], other);
  assert.equal(after((s) => transferMember(s, teacher, 1, 'i2'))[0].instructorId, 'i1');
  assert.equal(after((s) => updateMember(s, teacher, 1, { instructorId: 'i2' }))[0].instructorId, 'i1');
  assert.equal(after((s) => importMembers(s, teacher, [{ id: 1, instructorId: 'i2' }]))[0].instructorId, 'i1');
  assert.equal(after((s) => importMembers(s, teacher, [{ id: 3, name: 'Eva', plan: 'base', instructorId: 'i2' }]))[2]?.instructorId === 'i2', false);
});
test('la direzione fa tutto come prima', () => {
  assert.equal(after((s) => updateMember(s, manager, 2, { plan: 'forza' }))[1].plan, 'forza');
  assert.equal(after((s) => importMembers(s, manager, [{ id: 2, plan: 'corsa' }]))[1].plan, 'corsa');
  assert.equal(after((s) => transferMember(s, manager, 2, 'i1'))[1].instructorId, 'i1');
});
