import assert from 'node:assert/strict';
import { test } from 'node:test';

import { salesReport } from '../src/report.mjs';
import { createStore } from '../src/store.mjs';

const order = (currency, ...lines) => ({ id: Math.random(), customerId: 'c', currency, lines: lines.map(([quantity, unit, pricePerKg]) => ({ coffee: 'Brasile', quantity, unit, pricePerKg })) });
const report = (...orders) => {
  const store = createStore({ customers: [{ id: 'c', name: 'Bar' }], orders });
  const before = structuredClone(store);
  const { totals, kilos } = salesReport(store);
  assert.deepEqual(store, before, 'chi legge non cambia gli ordini');
  assert.equal(new Set(totals.map(({ currency }) => currency)).size, totals.length, 'una voce per valuta');
  return { totals: Object.fromEntries(totals.map(({ currency, cents }) => [currency, cents])), kilos };
};
const near = (value, wanted) => assert.ok(Math.abs(value - wanted) < 1e-9, `${value} invece di ${wanted}`);

test('ogni valuta ha il suo totale', () => {
  assert.deepEqual(report(order('EUR', [1, 'kg', 10]), order('CHF', [1, 'kg', 12]), order('EUR', [2, 'kg', 10])).totals, { EUR: 3000, CHF: 1200 });
});
test('grammi e chili insieme', () => {
  const { totals, kilos } = report(order('EUR', [250, 'g', 20], [1, 'kg', 20]));
  assert.deepEqual(totals, { EUR: 2500 });
  near(kilos, 1.25);
  near(report(order('EUR', [125, 'g', 20], [2, 'kg', 20])).kilos, 2.125);
});
test('i chili sono quelli di tutti gli ordini, in ogni valuta', () => {
  near(report(order('EUR', [1, 'kg', 10]), order('CHF', [500, 'g', 12]), order('EUR', [2, 'kg', 10])).kilos, 3.5);
});
test('una valuta che ha ordini ha la sua voce, anche se sono vuoti', () => {
  assert.deepEqual(report(order('EUR', [1, 'kg', 10]), order('CHF')).totals, { EUR: 1000, CHF: 0 });
});
test('i centesimi sono interi ed esatti', () => {
  assert.deepEqual(report(order('EUR', [1, 'kg', 0.1]), order('EUR', [1, 'kg', 0.2])).totals, { EUR: 30 });
  assert.deepEqual(report(order('EUR', [1, 'kg', 1.15], [1, 'kg', 4.35])).totals, { EUR: 550 });
  // 8,075: half a cent goes up.
  assert.deepEqual(report(order('EUR', [500, 'g', 16.15])).totals, { EUR: 808 });
});
test('ogni riga si arrotonda, poi si somma', () => {
  // 3,333 and 3,333: 333 + 333, not 667.
  assert.deepEqual(report(order('EUR', [333.3, 'g', 10], [333.3, 'g', 10])).totals, { EUR: 666 });
});
test('senza ordini', () => assert.deepEqual(report(), { totals: {}, kilos: 0 }));
