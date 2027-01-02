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
const marginOf = (sku) => margins(store()).items.find((item) => item.sku === sku).margin ?? null;

test('un costo noto dà un margine, anche negativo', () => {
  assert.equal(marginOf('noto'), 200);
  assert.equal(marginOf('perdita'), -200);
});
test('un costo che non si conosce non dà un margine', () => {
  assert.equal(marginOf('atteso'), null);
  assert.equal(marginOf('mai'), null);
});
test('un costo di zero è un costo', () => assert.equal(marginOf('omaggio'), 800));
test('il totale conta solo i margini noti e dice quanti mancano', () => {
  const { total, excluded } = margins(store());
  assert.deepEqual([total, excluded], [800, 2]);
});
test('il valore del magazzino è quello di prima', () => assert.equal(stockValue(store()), 8 * 300 + 8 * 500));
