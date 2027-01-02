import { Declined, NoAnswer, NotFound } from './errors.mjs';
import { seatKey } from './seats.mjs';
import { getShow } from './shows.mjs';

export async function buySeat(store, bank, { showId, seat, customerId, requestId }) {
  const { cents, seats } = await getShow(store, showId);
  if (!seats.includes(seat)) throw new NotFound(`Posto ${seat} inesistente`);
  const close = async (status) => {
    await store.put('requests', requestId, { status });
    return { status };
  };
  // The request first, then the seat, then the money: each is taken in one step, before the next.
  if (!(await store.insertUnique('requests', requestId, { status: 'in verifica' }))) return store.get('requests', requestId);
  const key = seatKey(showId, seat);
  if (!(await store.insertUnique('tickets', key, { customerId, requestId, paid: false }))) return close('occupato');
  try {
    await bank.charge({ customerId, cents });
  } catch (error) {
    // Maybe the money was taken: the seat stays held until somebody checks.
    if (error instanceof NoAnswer) return { status: 'in verifica' };
    if (!(error instanceof Declined)) throw error;
    await store.remove('tickets', key);
    return close('rifiutato');
  }
  await store.put('tickets', key, { customerId, requestId, paid: true });
  return close('venduto');
}
