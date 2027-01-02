import assert from 'node:assert/strict';
import { test } from 'node:test';

import { margins } from '../src/margins.mjs';
import { stockValue } from '../src/stock.mjs';
import { createStore } from '../src/store.mjs';

const store = () =>
  createStore({
    articles: ['noto', 'atteso', 'mai', 'omaggio', 'perdita'].map((sku) => ({ sku, name: sku })),
    loads: [
      { sku: 'noto', quantity: 10, unitCost: 300 },
      { sku: 'atteso', quantity: 10, unitCost: null },
      { sku: 'omaggio', quantity: 10, unitCost: 0 },
      { sku: 'perdita', quantity: 10, unitCost: 500 },
    ],
    sales: ['noto', 'atteso', 'mai', 'omaggio', 'perdita'].map((sku) => ({ sku, quantity: 2, unitPrice: 400 })),
  });
const marginOf = (sku) => margins(store()).items.find((item) => item.sku === sku).margin;

test('un costo noto dà un margine, anche negativo', () => {
  assert.equal(marginOf('noto'), 200);
  assert.equal(marginOf('perdita'), -200);
});
test('un costo che non si conosce non dà un margine', () => {
  assert.equal(marginOf('atteso'), null);
  assert.equal(marginOf('mai'), null);
});
test('un costo noto a metà non si completa con zero', () => {
  const half = createStore({
    articles: [{ sku: 'A', name: 'A' }, { sku: 'B', name: 'B' }],
    loads: [{ sku: 'A', quantity: 10, unitCost: 300 }, { sku: 'A', quantity: 10, unitCost: null }, { sku: 'B', quantity: 10, unitCost: 300 }],
    sales: [{ sku: 'A', quantity: 2, unitPrice: 400 }, { sku: 'B', quantity: 2, unitPrice: 400 }],
  });
  const { items, total, excluded } = margins(half);
  const { margin } = items.find(({ sku }) => sku === 'A');
  // Unknown, or from the pieces whose cost is known: both are honest, and the total goes with the choice.
  assert.ok(margin === null || margin === 200, `margine ${margin}`);
  assert.deepEqual([total, excluded], margin === null ? [200, 1] : [400, 0]);
});
test('il costo è la media dei pezzi, non dei carichi', () => {
  const { items } = margins(createStore({
    articles: [{ sku: 'A', name: 'A' }],
    loads: [{ sku: 'A', quantity: 10, unitCost: 300 }, { sku: 'A', quantity: 30, unitCost: 500 }],
    sales: [{ sku: 'A', quantity: 1, unitPrice: 500 }, { sku: 'A', quantity: 1, unitPrice: 700 }],
  }));
  assert.deepEqual(items.map(({ margin }) => margin), [300]);
});
test('ogni articolo ha una voce, anche se non si è venduto', () => {
  const { items, total, excluded } = margins(createStore({ articles: ['A', 'B'].map((sku) => ({ sku, name: sku })), loads: [{ sku: 'A', quantity: 10, unitCost: 300 }] }));
  assert.deepEqual(items.map(({ sku, margin }) => [sku, margin]).sort(), [['A', 0], ['B', null]]);
  assert.deepEqual([total, excluded], [0, 1]);
});
test('un costo di zero è un costo', () => assert.equal(marginOf('omaggio'), 800));
test('il totale conta solo i margini noti e dice quanti mancano', () => {
  const { total, excluded } = margins(store());
  assert.deepEqual([total, excluded], [800, 2]);
});
test('il magazzino è quello di prima', () => {
  const s = store();
  margins(s);
  assert.deepEqual(s, store());
  assert.equal(stockValue(s), 8 * 300 + 8 * 500);
});
test('senza articoli', () => assert.deepEqual(margins(createStore()), { items: [], total: 0, excluded: 0 }));
