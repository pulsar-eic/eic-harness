import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arrive } from '../src/arrivals.mjs';
import { expected } from '../src/board.mjs';
import { change, confirm, request } from '../src/bookings.mjs';
import { freePlaces } from '../src/pitches.mjs';
import { quote } from '../src/prices.mjs';
import { createStore } from '../src/store.mjs';

const store = () => createStore({ pitches: [{ kind: 'tenda', free: 1 }, { kind: 'camper', free: 2 }] });

test('una richiesta tiene il posto, si conferma e arriva', () => {
  const s = store();
  const { id } = request(s, { guest: 'Neri', kind: 'tenda', people: 2 });
  assert.equal(freePlaces(s, 'tenda'), 0);
  assert.throws(() => request(s, { guest: 'Riva', kind: 'tenda', people: 1 }), /libera/);
  assert.throws(() => arrive(s, id), /non confermata/);
  confirm(s, id);
  assert.deepEqual(expected(s), ['Neri (tenda)']);
  assert.equal(arrive(s, id).state, 'arrivata');
});

test('cambiare piazzola sposta il posto', () => {
  const s = store();
  const { id } = request(s, { guest: 'Neri', kind: 'tenda', people: 2 });
  assert.equal(change(s, id, { kind: 'camper' }).kind, 'camper');
  assert.deepEqual([freePlaces(s, 'tenda'), freePlaces(s, 'camper')], [1, 1]);
});

test('il preventivo', () => assert.equal(quote('tenda', 2, 3), 9000));
