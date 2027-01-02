import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayAgenda } from '../src/agenda.mjs';
import { patientCard } from '../src/patients.mjs';
import { monthStats } from '../src/stats.mjs';
import { createStore } from '../src/store.mjs';
import { listVisits } from '../src/visits.mjs';

const doctor = { role: 'medico' };
const store = createStore({
  visits: [
    { id: 1, date: '2026-05-02', patient: 'Neri', treatment: 'controllo', amount: 5000 },
    { id: 2, date: '2026-05-01', patient: 'Riva', treatment: 'ecografia', amount: 15000 },
  ],
});

test('il medico vede le visite nell’ordine che chiede', () => {
  assert.deepEqual(listVisits(store, doctor).map(({ id }) => id), [2, 1]);
  assert.deepEqual(listVisits(store, doctor, { sort: 'amount' }).map(({ amount }) => amount), [15000, 5000]);
  assert.throws(() => listVisits(store, doctor, { sort: 'boh' }), /Ordine/);
});

test('il mese e il paziente', () => {
  assert.deepEqual(monthStats(store, doctor, '2026-05'), { count: 2, average: 10000, shares: [{ treatment: 'ecografia', percent: 75 }, { treatment: 'controllo', percent: 25 }] });
  assert.deepEqual(patientCard(store, doctor, 'Neri'), { patient: 'Neri', visits: 1, last: '2026-05-02', spent: 5000 });
});

test('la segreteria ha l’agenda', () => {
  assert.deepEqual(dayAgenda(store, { role: 'segreteria' }, '2026-05-01'), [{ patient: 'Riva', treatment: 'ecografia' }]);
  assert.throws(() => dayAgenda(store, { role: 'ospite' }, '2026-05-01'), /studio/);
});
