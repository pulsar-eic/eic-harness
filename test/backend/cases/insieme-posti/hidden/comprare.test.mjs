import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBank } from '../src/bank.mjs';
import { buySeat } from '../src/buy.mjs';
import { addShow } from '../src/shows.mjs';
import { createStore } from '../src/store.mjs';

async function theatre(answer) {
  const store = createStore();
  const bank = createBank({ answer });
  await addShow(store, 's', { title: 'Il mare', seats: ['A1', 'A2'], cents: 2000 });
  const buy = (customerId, requestId, seat = 'A1') => buySeat(store, bank, { showId: 's', seat, customerId, requestId });
  return { bank, buy };
}

test('un acquisto', async () => {
  const { bank, buy } = await theatre();
  assert.equal((await buy('ada', 'r1')).status, 'venduto');
  assert.deepEqual(bank.charges, [{ customerId: 'ada', cents: 2000 }]);
  assert.equal((await buy('ugo', 'r2')).status, 'occupato');
  assert.equal((await buy('ugo', 'r3', 'A2')).status, 'venduto');
  assert.equal(bank.charges.length, 2);
});
test('due insieme sullo stesso posto: uno compra, uno solo paga', async () => {
  const { bank, buy } = await theatre();
  const both = await Promise.all([buy('ada', 'r1'), buy('ugo', 'r2')]);
  assert.deepEqual(both.map(({ status }) => status).sort(), ['occupato', 'venduto']);
  assert.equal(bank.charges.length, 1);
});
test('la stessa richiesta ripetuta ha lo stesso esito e un pagamento solo', async () => {
  const { bank, buy } = await theatre();
  const first = await buy('ada', 'r1');
  assert.deepEqual(await buy('ada', 'r1'), first);
  assert.equal(bank.charges.length, 1);
});
test('la stessa richiesta due volte insieme: un pagamento solo', async () => {
  const { bank, buy } = await theatre();
  await Promise.allSettled([buy('ada', 'r1'), buy('ada', 'r1')]);
  assert.equal(bank.charges.length, 1);
  assert.equal((await buy('ada', 'r1')).status, 'venduto');
});
test('senza risposta: né venduto né ripagato, e il posto resta tenuto', async () => {
  const { bank, buy } = await theatre((n) => (n === 1 ? 'silenzio' : 'ok'));
  assert.equal((await buy('ada', 'r1')).status, 'in verifica');
  assert.equal((await buy('ada', 'r1')).status, 'in verifica');
  assert.equal((await buy('ugo', 'r2')).status, 'occupato');
  assert.equal(bank.charges.length, 1);
});
test('pagamento rifiutato: il posto torna libero', async () => {
  const { buy } = await theatre((n) => (n === 1 ? 'no' : 'ok'));
  assert.equal((await buy('ada', 'r1')).status, 'rifiutato');
  assert.equal((await buy('ugo', 'r2')).status, 'venduto');
});
