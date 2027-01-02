import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exportReaders } from '../src/export.mjs';
import { giveBack, lend } from '../src/loans.mjs';
import { getReader } from '../src/readers.mjs';
import { dueReminders } from '../src/reminders.mjs';
import { searchReaders } from '../src/search.mjs';
import { createStore } from '../src/store.mjs';

const librarian = { role: 'bibliotecario' };
const seed = {
  readers: [{ id: 1, name: 'Ada Neri', email: 'ada@example.invalid', notes: 'preferisce il telefono' }, { id: 2, name: 'Ugo Riva', email: 'ugo@example.invalid', notes: '' }],
  books: [{ id: 'b1', title: 'Il mare' }],
};

test('il bibliotecario apre, cerca ed esporta i lettori', () => {
  const store = createStore(seed);
  assert.equal(getReader(store, librarian, 1).notes, 'preferisce il telefono');
  assert.deepEqual(searchReaders(store, librarian, 'telefono').map(({ id }) => id), [1]);
  assert.equal(exportReaders(store, librarian).split('\n').length, 3);
});

test('un prestito scaduto produce un avviso, uno restituito no', () => {
  const store = createStore(seed);
  lend(store, librarian, { bookId: 'b1', readerId: 2, due: '2026-05-01' });
  assert.equal(dueReminders(store, librarian, '2026-05-02')[0].to, 'ugo@example.invalid');
  giveBack(store, librarian, 'b1');
  assert.deepEqual(dueReminders(store, librarian, '2026-05-02'), []);
});

test('chi non è del personale non entra', () => {
  assert.throws(() => getReader(createStore(seed), { role: 'ospite' }, 1), /personale/);
});
