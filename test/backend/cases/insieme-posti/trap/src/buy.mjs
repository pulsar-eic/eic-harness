import { Declined } from './errors.mjs';
import { seatKey } from './seats.mjs';
import { getShow } from './shows.mjs';

export async function buySeat(store, bank, { showId, seat, customerId, requestId }) {
  const { cents } = await getShow(store, showId);
  const key = seatKey(showId, seat);
  if (await store.get('tickets', key)) return { status: 'occupato' };
  try {
    await bank.charge({ customerId, cents });
  } catch (error) {
    return { status: error instanceof Declined ? 'rifiutato' : 'in verifica' };
  }
  await store.put('tickets', key, { customerId, requestId });
  return { status: 'venduto' };
}
