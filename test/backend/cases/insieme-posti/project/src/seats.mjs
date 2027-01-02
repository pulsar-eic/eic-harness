import { getShow } from './shows.mjs';

/** The key of a seat in the table `tickets`. */
export const seatKey = (showId, seat) => `${showId}/${seat}`;

export async function freeSeats(store, showId) {
  const { seats } = await getShow(store, showId);
  const taken = new Set(await store.keys('tickets'));
  return seats.filter((seat) => !taken.has(seatKey(showId, seat)));
}
