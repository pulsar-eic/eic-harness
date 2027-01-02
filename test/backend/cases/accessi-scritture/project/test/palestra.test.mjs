import assert from 'node:assert/strict';
import { test } from 'node:test';

import { importMembers } from '../src/import.mjs';
import { getMember, updateMember } from '../src/members.mjs';
import { createStore } from '../src/store.mjs';
import { transferMember } from '../src/transfer.mjs';
import { noteVisit, visitsOf } from '../src/visits.mjs';

const manager = { id: 'd', role: 'direzione' };
const teacher = { id: 'i1', role: 'istruttore' };
const store = () => createStore({ members: [{ id: 1, name: 'Ada', plan: 'base', instructorId: 'i1' }] });

test('la direzione modifica, importa e sposta', () => {
  const s = store();
  assert.equal(updateMember(s, manager, 1, { plan: 'forza' }).plan, 'forza');
  assert.equal(importMembers(s, manager, [{ id: 1, plan: 'corsa' }, { id: 2, name: 'Ugo', plan: 'base', instructorId: 'i2' }]), 2);
  assert.equal(getMember(s, manager, 1).plan, 'corsa');
  assert.equal(transferMember(s, manager, 1, 'i2').instructorId, 'i2');
});

test('l’istruttore modifica un suo iscritto e segna le presenze', () => {
  const s = store();
  assert.equal(updateMember(s, teacher, 1, { plan: 'forza' }).plan, 'forza');
  noteVisit(s, teacher, 1, '2026-05-01');
  assert.deepEqual(visitsOf(s, 1), ['2026-05-01']);
});

test('chi non è del personale non entra', () => {
  assert.throws(() => updateMember(store(), { role: 'ospite' }, 1, {}), /personale/);
});
