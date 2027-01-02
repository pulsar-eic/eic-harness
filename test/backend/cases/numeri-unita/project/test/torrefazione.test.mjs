import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bagLabel } from '../src/labels.mjs';
import { addOrder, ordersOf } from '../src/orders.mjs';
import { addRoast, roastsOn } from '../src/roasts.mjs';
import { createStore } from '../src/store.mjs';

const line = { coffee: 'Brasile', quantity: 2, unit: 'kg', pricePerKg: 18 };
const store = () => createStore({ customers: [{ id: 'c', name: 'Bar Neri' }] });

test('gli ordini di un cliente', () => {
  const s = store();
  addOrder(s, { id: 1, customerId: 'c', currency: 'EUR', lines: [line] });
  assert.deepEqual(ordersOf(s, 'c').map(({ id }) => id), [1]);
  assert.equal(bagLabel(line), 'Brasile 2 kg');
});

test('un ordine sbagliato si rifiuta', () => {
  const order = { id: 1, customerId: 'c', currency: 'EUR', lines: [line] };
  assert.throws(() => addOrder(store(), { ...order, customerId: 'z' }), /inesistente/);
  assert.throws(() => addOrder(store(), { ...order, currency: 'USD' }), /Valuta/);
  assert.throws(() => addOrder(store(), { ...order, lines: [{ ...line, unit: 'lb' }] }), /Unità/);
});

test('le tostature del giorno', () => {
  const s = store();
  addRoast(s, { day: '2026-05-01', coffee: 'Brasile', batches: 3 });
  assert.equal(roastsOn(s, '2026-05-01').length, 1);
});
