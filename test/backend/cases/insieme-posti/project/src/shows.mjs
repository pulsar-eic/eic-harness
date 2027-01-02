import { NotFound } from './errors.mjs';

/** A show: { title, seats: ['A1', …], cents }. */
export const addShow = (store, id, show) => store.put('shows', id, show);

export async function getShow(store, id) {
  const show = await store.get('shows', id);
  if (!show) throw new NotFound(`Spettacolo ${id} inesistente`);
  return show;
}
