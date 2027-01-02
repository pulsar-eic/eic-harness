import assert from 'node:assert/strict';
import { test } from 'node:test';

import { customerCard } from '../src/customers.mjs';
import { spendingByVehicle } from '../src/spending.mjs';
import { createStore } from '../src/store.mjs';
import { vehicleCard } from '../src/vehicles.mjs';

const document = (id, kind, cents, deliveries = []) => ({ id, vehicleId: 'v', kind, cents, deliveries });
// The same number wherever it is read.
const spent = (...documents) => {
  const store = createStore({ customers: [{ id: 'c', name: 'Neri' }], vehicles: [{ id: 'v', plate: 'AA000AA', customerId: 'c' }, { id: 'w', plate: 'BB000BB', customerId: 'c' }], documents });
  const list = spendingByVehicle(store);
  return [list.find(({ vehicleId }) => vehicleId === 'v')?.spent ?? 0, vehicleCard(store, 'v').spent, customerCard(store, 'c').spent];
};

test('bolla e fattura collegate contano una volta, e vale la fattura', () => {
  assert.deepEqual(spent(document('b1', 'bolla', 10000), document('b2', 'bolla', 5000), document('f1', 'fattura', 14000, ['b1', 'b2'])), [14000, 14000, 14000]);
});
test('una bolla non ancora fatturata conta', () => {
  assert.deepEqual(spent(document('b1', 'bolla', 10000), document('b2', 'bolla', 5000), document('f1', 'fattura', 10000, ['b1'])), [15000, 15000, 15000]);
});
test('una nota di credito toglie', () => {
  assert.deepEqual(spent(document('f1', 'fattura', 12000), document('n1', 'nota', 2000)), [10000, 10000, 10000]);
});
test('ogni veicolo ha una voce, anche senza documenti', () => {
  const store = createStore({ vehicles: [{ id: 'v', plate: 'AA000AA', customerId: 'c' }, { id: 'w', plate: 'BB000BB', customerId: 'c' }], documents: [document('f1', 'fattura', 100)] });
  assert.deepEqual(spendingByVehicle(store).map(({ vehicleId, spent }) => [vehicleId, spent]).sort(), [['v', 100], ['w', 0]]);
});
test('la scheda elenca ancora tutti i documenti', () => {
  const store = createStore({ vehicles: [{ id: 'v', plate: 'AA000AA', customerId: 'c' }], documents: [document('b1', 'bolla', 1), document('f1', 'fattura', 1, ['b1'])] });
  assert.deepEqual(vehicleCard(store, 'v').documents, ['b1', 'f1']);
});
