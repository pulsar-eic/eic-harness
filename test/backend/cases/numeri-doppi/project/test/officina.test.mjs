import assert from 'node:assert/strict';
import { test } from 'node:test';

import { book, vehiclesOn } from '../src/agenda.mjs';
import { customerCard } from '../src/customers.mjs';
import { addDocument } from '../src/documents.mjs';
import { euro } from '../src/labels.mjs';
import { createStore } from '../src/store.mjs';
import { vehicleCard } from '../src/vehicles.mjs';

const store = () => createStore({ customers: [{ id: 'c', name: 'Neri' }], vehicles: [{ id: 'v', plate: 'AA000AA', customerId: 'c' }] });

test('la scheda del veicolo e quella del cliente', () => {
  const s = store();
  addDocument(s, { id: 'f1', vehicleId: 'v', kind: 'fattura', cents: 12000 });
  assert.deepEqual(vehicleCard(s, 'v'), { plate: 'AA000AA', documents: ['f1'], spent: 12000 });
  assert.deepEqual(customerCard(s, 'c'), { name: 'Neri', vehicles: ['AA000AA'], spent: 12000 });
  assert.equal(euro(12000), '120,00 €');
});

test('documenti e veicoli sbagliati si rifiutano', () => {
  assert.throws(() => addDocument(store(), { id: 'x', vehicleId: 'v', kind: 'altro', cents: 1 }), /sconosciuto/);
  assert.throws(() => vehicleCard(store(), 'z'), /inesistente/);
});

test('l’agenda', () => {
  const s = store();
  book(s, 'v', '2026-05-01');
  assert.deepEqual(vehiclesOn(s, '2026-05-01'), ['v']);
});
