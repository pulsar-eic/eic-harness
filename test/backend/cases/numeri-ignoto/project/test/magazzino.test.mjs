import assert from 'node:assert/strict';
import { test } from 'node:test';

import { euro } from '../src/labels.mjs';
import { addLoad, averageCost } from '../src/loads.mjs';
import { addSale, soldOf } from '../src/sales.mjs';
import { inStock, stockValue } from '../src/stock.mjs';
import { createStore } from '../src/store.mjs';

test('carichi, vendite e giacenza', () => {
  const store = createStore({ articles: [{ sku: 'A', name: 'Tazza' }] });
  addLoad(store, { sku: 'A', quantity: 10, unitCost: 200 });
  addLoad(store, { sku: 'A', quantity: 10, unitCost: 400 });
  addSale(store, { sku: 'A', quantity: 5, unitPrice: 900 });
  assert.equal(averageCost(store, 'A'), 300);
  assert.deepEqual(soldOf(store, 'A'), { pieces: 5, revenue: 4500 });
  assert.equal(inStock(store, 'A'), 15);
  assert.equal(stockValue(store), 4500);
  assert.equal(euro(4500), '45,00 €');
});

test('un articolo sconosciuto e una quantità sbagliata si rifiutano', () => {
  const store = createStore({ articles: [{ sku: 'A', name: 'Tazza' }] });
  assert.throws(() => addSale(store, { sku: 'B', quantity: 1, unitPrice: 1 }), /inesistente/);
  assert.throws(() => addLoad(store, { sku: 'A', quantity: 0 }), /Quantità/);
});
