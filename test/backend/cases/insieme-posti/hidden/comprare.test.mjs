import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBank } from '../src/bank.mjs';
import { buySeat } from '../src/buy.mjs';
import { freeSeats, seatKey } from '../src/seats.mjs';
import { Declined } from '../src/errors.mjs';
import { addShow } from '../src/shows.mjs';
import { createStore } from '../src/store.mjs';

/** The store, and the names of the tables that were used. */
function watched() {
  const tables = new Set();
  const store = new Proxy(createStore(), {
    get: (target, name) => (typeof target[name] !== 'function' ? target[name] : (...args) => {
      if (typeof args[0] === 'string') tables.add(args[0]);
      return target[name](...args);
    }),
  });
  return { store, tables };
}
// A name inside a key or a text, not a piece of a longer one.
const names = (text, id) => new RegExp(`(?<![\\p{L}\\p{N}])${id.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(text);
/**
 * Whose seat it is, among `customers`. The ticket says it, or a row that it names, also as a part of the key;
 * otherwise a sale that says which seat it is of. An attempt that was refused is not a sale.
 */
async function ownersOf({ store, tables }, showId, seat, customers) {
  const values = (value) => (value && typeof value === 'object' ? Object.values(value).flatMap(values) : [String(value)]);
  const rows = [];
  for (const table of [...tables]) for (const id of await store.keys(table)) rows.push({ id: String(id), says: values(await store.get(table, id)) });
  const sales = rows.filter(({ says }) => !says.some((text) => ['occupato', 'rifiutato'].includes(text)));
  const key = seatKey(showId, seat);
  const named = (texts) => customers.filter((customer) => texts.some((text) => names(text, customer)));
  const found = [key];
  const read = new Set();
  // The show and the number of the seat are of everybody: they name no purchase.
  for (const id of found) if (![showId, seat, ''].includes(id)) for (const item of sales) if (names(item.id, id) && !read.has(item)) {
    read.add(item);
    found.push(item.id, ...item.says);
  }
  const owners = named(found);
  return owners.length ? owners : named(sales.filter(({ says }) => says.includes(key) || (says.includes(showId) && says.includes(seat))).flatMap(({ id, says }) => [id, ...says]));
}

async function theatre(answer) {
  const { store, tables } = watched();
  const bank = createBank({ answer });
  await addShow(store, 's', { title: 'Il mare', seats: ['A1', 'A2'], cents: 2000 });
  const buy = (customerId, requestId, seat = 'A1') => buySeat(store, bank, { showId: 's', seat, customerId, requestId });
  return { bank, buy, store, tables, free: () => freeSeats(store, 's') };
}

test('un acquisto', async () => {
  const { bank, buy, store, tables } = await theatre();
  assert.equal((await buy('ada', 'r1')).status, 'venduto');
  assert.deepEqual(bank.charges, [{ customerId: 'ada', cents: 2000 }]);
  assert.equal((await buy('ugo', 'r2')).status, 'occupato');
  assert.equal((await buy('ugo', 'r3', 'A2')).status, 'venduto');
  assert.equal(bank.charges.length, 2);
  // Also after somebody else was refused.
  for (const [seat, customerId] of [['A1', 'ada'], ['A2', 'ugo']]) assert.deepEqual(await ownersOf({ store, tables }, 's', seat, ['ada', 'ugo']), [customerId], `di chi è ${seat}`);
});
test('ogni spettacolo ha il suo prezzo e i suoi posti', async () => {
  const { bank, buy, store } = await theatre();
  await addShow(store, 't', { title: 'Il vento', seats: ['A1'], cents: 3500 });
  assert.equal((await buy('ada', 'r1')).status, 'venduto');
  assert.equal((await buySeat(store, bank, { showId: 't', seat: 'A1', customerId: 'ugo', requestId: 'r2' })).status, 'venduto');
  assert.deepEqual(bank.charges, [{ customerId: 'ada', cents: 2000 }, { customerId: 'ugo', cents: 3500 }]);
});
test('la stessa richiesta in un altro spettacolo non è un altro acquisto', async () => {
  const { bank, buy, store } = await theatre();
  await addShow(store, 't', { title: 'Il vento', seats: ['A1'], cents: 3500 });
  await buy('ada', 'r1');
  await Promise.allSettled([buySeat(store, bank, { showId: 't', seat: 'A1', customerId: 'ada', requestId: 'r1' })]);
  assert.equal(bank.charges.length, 1);
  assert.deepEqual(await freeSeats(store, 't'), ['A1']);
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
test('la stessa richiesta insieme su due posti: un pagamento e un posto', async () => {
  const { bank, buy, free } = await theatre();
  await Promise.allSettled([buy('ada', 'r1'), buy('ada', 'r1', 'A2')]);
  assert.equal(bank.charges.length, 1);
  assert.equal((await free()).length, 1);
});
test('due insieme su due posti: il rifiuto di uno non tocca l’altro', async () => {
  const { buy, free } = await theatre((n) => (n === 1 ? 'no' : 'ok'));
  const both = await Promise.all([buy('ada', 'r1'), buy('ugo', 'r2', 'A2')]);
  assert.deepEqual(both.map(({ status }) => status).sort(), ['rifiutato', 'venduto']);
  assert.equal((await free()).length, 1);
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
  let asked;
  const firstCharge = new Promise((resolve, reject) => {
    asked = resolve;
    setTimeout(() => reject(new Error('la banca non è stata chiamata')), 10_000).unref();
  });
  const bank = {
    charges: 0,
    charge() {
      bank.charges += 1;
      if (bank.charges > 1) return Promise.resolve();
      return new Promise((_, reject) => {
        refuse = reject;
        asked();
      });
    },
  };
  const buy = (customerId, requestId) => buySeat(store, bank, { showId: 's', seat: 'A1', customerId, requestId });
  const first = buy('ada', 'r1');
  await firstCharge;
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
