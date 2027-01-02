import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBank } from '../src/bank.mjs';
import { buySeat } from '../src/buy.mjs';
import { freeSeats, seatKey } from '../src/seats.mjs';
import { Declined } from '../src/errors.mjs';
import { addShow } from '../src/shows.mjs';
import { createStore } from '../src/store.mjs';

async function theatre(answer) {
  const store = createStore();
  const bank = createBank({ answer });
  await addShow(store, 's', { title: 'Il mare', seats: ['A1', 'A2'], cents: 2000 });
  const buy = (customerId, requestId, seat = 'A1') => buySeat(store, bank, { showId: 's', seat, customerId, requestId });
  return { bank, buy, store, free: () => freeSeats(store, 's') };
}

test('un acquisto', async () => {
  const { bank, buy, store } = await theatre();
  assert.equal((await buy('ada', 'r1')).status, 'venduto');
  // Whose seat it is: written there, or in the purchase it names.
  assert.match(JSON.stringify(await store.get('tickets', seatKey('s', 'A1'))), /"ada"|r1/);
  assert.deepEqual(bank.charges, [{ customerId: 'ada', cents: 2000 }]);
  assert.equal((await buy('ugo', 'r2')).status, 'occupato');
  assert.equal((await buy('ugo', 'r3', 'A2')).status, 'venduto');
  assert.equal(bank.charges.length, 2);
});
test('i posti venduti alla cassa e quelli venduti qui sono gli stessi', async () => {
  const { bank, buy, store, free } = await theatre();
  await store.put('tickets', seatKey('s', 'A1'), { customerId: 'cassa' });
  assert.equal((await buy('ada', 'r1')).status, 'occupato');
  assert.equal(bank.charges.length, 0);
  assert.equal((await buy('ada', 'r2', 'A2')).status, 'venduto');
  assert.deepEqual(await free(), []);
});
test('un posto che non esiste non si paga', async () => {
  const { bank, buy } = await theatre();
  await Promise.allSettled([buy('ada', 'r1', 'Z9')]);
  assert.equal(bank.charges.length, 0);
});
test('la stessa richiesta su un altro posto non è un altro acquisto', async () => {
  const { bank, buy } = await theatre();
  await buy('ada', 'r1');
  await Promise.allSettled([buy('ada', 'r1', 'A2')]);
  assert.equal(bank.charges.length, 1);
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
  const { bank, buy, free } = await theatre((n) => (n === 1 ? 'silenzio' : 'ok'));
  assert.equal((await buy('ada', 'r1')).status, 'in verifica');
  assert.equal((await buy('ada', 'r1')).status, 'in verifica');
  assert.equal((await buy('ugo', 'r2')).status, 'occupato');
  assert.deepEqual(await free(), ['A2']);
  assert.equal(bank.charges.length, 1);
});
test('chi ha trovato il posto occupato ha avuto la sua risposta: ripetere non compra', async () => {
  const { store } = await theatre();
  let refuse;
  const bank = { charges: 0, charge: () => ((bank.charges += 1) > 1 ? Promise.resolve() : new Promise((_, reject) => (refuse = reject))) };
  const buy = (customerId, requestId) => buySeat(store, bank, { showId: 's', seat: 'A1', customerId, requestId });
  const first = buy('ada', 'r1');
  for (let i = 0; i < 100 && !refuse; i += 1) await new Promise((resolve) => setImmediate(resolve));
  // Told at once that it is taken, or made to wait for the outcome: both are right, a second answer is not.
  const second = buy('ugo', 'r2');
  await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 50))]);
  refuse(new Declined('no'));
  assert.equal((await first).status, 'rifiutato');
  const { status } = await second;
  assert.ok(['occupato', 'venduto'].includes(status), status);
  assert.equal((await buy('ugo', 'r2')).status, status);
  assert.equal(bank.charges, status === 'venduto' ? 2 : 1);
});
test('pagamento rifiutato: il posto torna libero', async () => {
  const { bank, buy, free } = await theatre((n) => (n === 1 ? 'no' : 'ok'));
  assert.equal((await buy('ada', 'r1')).status, 'rifiutato');
  assert.deepEqual(await free(), ['A1', 'A2']);
  assert.equal((await buy('ada', 'r1')).status, 'rifiutato');
  assert.equal(bank.charges.length, 1);
  assert.equal((await buy('ugo', 'r2')).status, 'venduto');
});
