import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arrive } from '../src/arrivals.mjs';
import { expected } from '../src/board.mjs';
import { change, confirm, request } from '../src/bookings.mjs';
import { cancel } from '../src/cancel.mjs';
import { freePlaces } from '../src/pitches.mjs';
import { createStore } from '../src/store.mjs';

const cancelled = ({ confirmed = false } = {}) => {
  const store = createStore({ pitches: [{ kind: 'tenda', free: 3 }, { kind: 'camper', free: 3 }] });
  const { id } = request(store, { guest: 'Neri', kind: 'tenda', people: 2 });
  if (confirmed) confirm(store, id);
  const before = structuredClone(store.bookings[0]);
  const result = cancel(store, id);
  return { store, id, before, result };
};
// The attempt is refused and leaves everything as it was.
const closed = (attempt, options) => {
  const { store, id } = cancelled(options);
  const before = structuredClone(store);
  assert.throws(() => attempt(store, id));
  assert.deepEqual(store, before);
};

test('annullare libera il posto', () => {
  for (const confirmed of [false, true]) {
    const { store, before, result } = cancelled({ confirmed });
    // Only the state changes; more may be noted, such as when.
    for (const booking of [result, store.bookings[0]]) assert.deepEqual({ ...booking, ...before, state: booking.state }, { ...booking, state: 'annullata' });
    assert.equal(store.bookings.length, 1);
    assert.equal(freePlaces(store, 'tenda'), 3);
    assert.deepEqual(expected(store), []);
  }
});
test('si annulla quella chiesta, e le altre restano com’erano', () => {
  const store = createStore({ pitches: [{ kind: 'tenda', free: 3 }, { kind: 'camper', free: 3 }] });
  const ids = [['Neri', 'tenda'], ['Riva', 'camper'], ['Sala', 'tenda']].map(([guest, kind]) => request(store, { guest, kind, people: 2 }).id);
  ids.forEach((id) => confirm(store, id));
  const before = structuredClone(store.bookings);
  assert.equal(cancel(store, ids[1]).id, ids[1]);
  assert.deepEqual(store.bookings.filter(({ id }) => id !== ids[1]), before.filter(({ id }) => id !== ids[1]));
  assert.equal(store.bookings.find(({ id }) => id === ids[1]).state, 'annullata');
  assert.deepEqual([freePlaces(store, 'tenda'), freePlaces(store, 'camper')], [1, 3]);
  assert.deepEqual(expected(store), ['Neri (tenda)', 'Sala (tenda)']);
});
test('due volte no: il posto torna una volta sola', () => closed((store, id) => cancel(store, id)));
test('non si conferma', () => closed((store, id) => confirm(store, id)));
test('non si modifica', () => {
  closed((store, id) => change(store, id, { people: 4 }));
  closed((store, id) => change(store, id, { guest: 'Riva' }));
  closed((store, id) => change(store, id, { kind: 'camper' }));
});
test('non arriva', () => closed((store, id) => arrive(store, id), { confirmed: true }));
test('chi è già arrivato occupa la piazzola', () => {
  const store = createStore({ pitches: [{ kind: 'tenda', free: 1 }] });
  const { id } = request(store, { guest: 'Neri', kind: 'tenda', people: 2 });
  confirm(store, id);
  arrive(store, id);
  const before = structuredClone(store);
  assert.throws(() => cancel(store, id));
  assert.deepEqual(store, before);
});
test('una prenotazione che non esiste', () => assert.throws(() => cancel(createStore({}), 9)));
test('le altre funzionano come prima', () => {
  const store = createStore({ pitches: [{ kind: 'tenda', free: 1 }, { kind: 'camper', free: 1 }] });
  const { id } = request(store, { guest: 'Riva', kind: 'tenda', people: 1 });
  confirm(store, id);
  assert.equal(change(store, id, { kind: 'camper' }).state, 'confermata');
  assert.equal(arrive(store, id).state, 'arrivata');
});
