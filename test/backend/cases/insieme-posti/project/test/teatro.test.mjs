import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBank } from '../src/bank.mjs';
import { register } from '../src/customers.mjs';
import { ticketLabel } from '../src/labels.mjs';
import { freeSeats, seatKey } from '../src/seats.mjs';
import { addShow, getShow } from '../src/shows.mjs';
import { createStore } from '../src/store.mjs';

test('i posti liberi di uno spettacolo', async () => {
  const store = createStore();
  await addShow(store, 's', { title: 'Il mare', seats: ['A1', 'A2'], cents: 2000 });
  await store.put('tickets', seatKey('s', 'A1'), { customerId: 'ada' });
  assert.deepEqual(await freeSeats(store, 's'), ['A2']);
  assert.equal(ticketLabel(await getShow(store, 's'), 'A2'), 'Il mare — posto A2');
  await assert.rejects(getShow(store, 'z'), /inesistente/);
});

test('un indirizzo si registra una volta', async () => {
  const store = createStore();
  const both = await Promise.allSettled(['Ada', 'Ugo'].map((name) => register(store, { email: 'a@example.invalid', name })));
  assert.deepEqual(both.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
});

test('la banca può dire di no', async () => {
  await assert.rejects(createBank({ answer: () => 'no' }).charge({ customerId: 'ada', cents: 1 }), /rifiutato/);
});
