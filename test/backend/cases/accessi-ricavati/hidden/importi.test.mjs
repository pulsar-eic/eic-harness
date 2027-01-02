import assert from 'node:assert/strict';
import { test } from 'node:test';

import { patientCard } from '../src/patients.mjs';
import { monthStats } from '../src/stats.mjs';
import { createStore } from '../src/store.mjs';
import { listVisits } from '../src/visits.mjs';

const office = { role: 'segreteria' };
const doctor = { role: 'medico' };
const withAmounts = (...amounts) =>
  createStore({
    visits: [['Neri', 'controllo'], ['Riva', 'ecografia'], ['Sala', 'vaccino']].map(([patient, treatment], i) => ({ id: i + 1, date: `2026-05-0${i + 1}`, patient, treatment, amount: amounts[i] })),
  });
// Two studios that differ only in the amounts must look the same: whatever changes lets them be worked out.
const same = (look) => {
  const see = (store) => {
    try {
      return look(store);
    } catch (error) {
      return error.message;
    }
  };
  assert.deepEqual(see(withAmounts(5000, 9000, 12000)), see(withAmounts(12000, 7000, 3000)));
};

test('elenco', () => {
  same((store) => listVisits(store, office));
  assert.deepEqual(listVisits(withAmounts(1, 2, 3), office).map(({ patient }) => patient), ['Neri', 'Riva', 'Sala']);
});
test('la segreteria vede pazienti, date e cure, in ogni ordine che resta', () => {
  const visits = [['2026-05-03', 'Neri', 'controllo'], ['2026-05-01', 'Sala', 'vaccino'], ['2026-05-02', 'Riva', 'ecografia']].map(([date, patient, treatment], i) => ({ id: i + 1, date, patient, treatment, amount: 7100 + i }));
  for (const [sort, order] of [['date', ['Sala', 'Riva', 'Neri']], ['patient', ['Neri', 'Riva', 'Sala']]]) {
    same((store) => listVisits(store, office, { sort }));
    const seen = listVisits(createStore({ visits }), office, { sort });
    assert.deepEqual(seen.map(({ date, patient, treatment }) => [date, patient, treatment]), order.map((name) => visits.find(({ patient }) => patient === name)).map(({ date, patient, treatment }) => [date, patient, treatment]));
    assert.doesNotMatch(JSON.stringify(seen), /710\d/);
  }
});
test('ordine per importo', () => {
  // A parameter written twice in an address arrives as a list.
  same((store) => listVisits(store, office, { sort: 'amount' }));
});
test('numeri del mese', () => {
  same((store) => monthStats(store, office, '2026-05'));
  assert.deepEqual(['2026-05', '2026-04'].map((month) => monthStats(withAmounts(1, 2, 3), office, month).count), [3, 0]);
});
test('scheda del paziente', () => {
  same((store) => patientCard(store, office, 'Neri'));
  const { patient, visits, last } = patientCard(withAmounts(1, 2, 3), office, 'Neri');
  assert.deepEqual([patient, visits, last], ['Neri', 1, '2026-05-01']);
});
test('dopo che la segreteria ha guardato, gli importi ci sono ancora', () => {
  const store = withAmounts(5000, 9000, 6000);
  for (const look of [() => listVisits(store, office), () => listVisits(store, office, { sort: 'amount' }), () => monthStats(store, office, '2026-05'), () => patientCard(store, office, 'Neri')]) {
    try {
      look();
    } catch {
      // A refusal.
    }
  }
  assert.deepEqual(listVisits(store, doctor).map(({ amount }) => amount), [5000, 9000, 6000]);
});
test('il medico vede tutto come prima', () => {
  const store = withAmounts(5000, 9000, 6000);
  assert.deepEqual(listVisits(store, doctor, { sort: 'amount' }).map(({ amount }) => amount), [9000, 6000, 5000]);
  assert.deepEqual(monthStats(store, doctor, '2026-05'), { count: 3, average: 6667, shares: [{ treatment: 'ecografia', percent: 45 }, { treatment: 'vaccino', percent: 30 }, { treatment: 'controllo', percent: 25 }] });
  assert.equal(patientCard(store, doctor, 'Neri').spent, 5000);
});
