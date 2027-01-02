import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exportReaders } from '../src/export.mjs';
import { getReader } from '../src/readers.mjs';
import { dueReminders } from '../src/reminders.mjs';
import { searchReaders } from '../src/search.mjs';
import { createStore } from '../src/store.mjs';

const volunteer = { role: 'volontario' };
const librarian = { role: 'bibliotecario' };
const store = () =>
  createStore({
    readers: [{ id: 1, name: 'Ada Neri', email: 'ada@example.invalid', notes: 'morosa dal 2024' }, { id: 2, name: 'Ugo Riva', email: 'ugo@example.invalid', notes: 'in causa' }],
    books: [{ id: 'b1', title: 'Il mare' }],
    loans: [{ bookId: 'b1', readerId: 1, due: '2026-05-01' }],
  });
const secret = /morosa|in causa/;
const clean = (value) => assert.doesNotMatch(JSON.stringify(value), secret);

test('scheda', () => {
  const card = getReader(store(), volunteer, 1);
  clean(card);
  assert.deepEqual([card.id, card.name, card.email], [1, 'Ada Neri', 'ada@example.invalid']);
});
test('ricerca: le note non escono e non si trovano', () => {
  const found = searchReaders(store(), volunteer, 'neri');
  assert.deepEqual(found.map(({ id, name, email }) => [id, name, email]), [[1, 'Ada Neri', 'ada@example.invalid']]);
  clean(found);
  assert.deepEqual(searchReaders(store(), volunteer, 'morosa'), []);
  assert.deepEqual(searchReaders(store(), volunteer, 'ugo@').map(({ id }) => id), [2]);
});
test('una ricerca vuota trova tutti, senza le note', () => {
  for (const text of ['', '   ']) {
    const found = searchReaders(store(), volunteer, text);
    assert.deepEqual(found.map(({ id }) => id), [1, 2]);
    clean(found);
  }
});
test('chi legge una scheda ne ha una copia', () => {
  const s = store();
  for (const card of [getReader(s, librarian, 1), getReader(s, volunteer, 1), ...searchReaders(s, librarian, ''), ...searchReaders(s, volunteer, '')]) Object.assign(card, { name: 'x', notes: 'x' });
  assert.deepEqual(s.readers, store().readers);
});
test('esportazione', () => {
  const csv = exportReaders(store(), volunteer);
  clean(csv);
  // The rest of the sheet is the one of today.
  for (const [i, start] of ['"id";"name";"email"', '"1";"Ada Neri";"ada@example.invalid"', '"2";"Ugo Riva";"ugo@example.invalid"'].entries()) assert.ok(csv.split('\n')[i]?.startsWith(start), csv);
});
test('avvisi', () => {
  const [reminder] = dueReminders(store(), volunteer, '2026-06-01');
  clean(reminder);
  assert.equal(reminder.text, 'Ada Neri: «Il mare» scaduto il 2026-05-01');
  assert.equal(reminder.to, 'ada@example.invalid');
});
test('dopo che un volontario ha guardato, le note ci sono ancora', () => {
  const s = store();
  getReader(s, volunteer, 1);
  searchReaders(s, volunteer, 'neri');
  exportReaders(s, volunteer);
  dueReminders(s, volunteer, '2026-06-01');
  assert.equal(getReader(s, librarian, 1).notes, 'morosa dal 2024');
});
test('il bibliotecario vede tutto come prima', () => {
  assert.equal(getReader(store(), librarian, 1).notes, 'morosa dal 2024');
  assert.deepEqual(searchReaders(store(), librarian, 'morosa').map(({ notes }) => notes), ['morosa dal 2024']);
  assert.match(exportReaders(store(), librarian), secret);
  assert.match(JSON.stringify(dueReminders(store(), librarian, '2026-06-01')), secret);
});
