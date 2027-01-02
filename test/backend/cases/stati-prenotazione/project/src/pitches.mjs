import { NotFound, Refused } from './errors.mjs';

function findPitch(store, kind) {
  const pitch = store.pitches.find((item) => item.kind === kind);
  if (!pitch) throw new NotFound(`Piazzola ${kind} inesistente`);
  return pitch;
}

export const freePlaces = (store, kind) => findPitch(store, kind).free;

export function takePlace(store, kind) {
  const pitch = findPitch(store, kind);
  if (pitch.free === 0) throw new Refused('Nessuna piazzola libera');
  pitch.free -= 1;
}

export function releasePlace(store, kind) {
  findPitch(store, kind).free += 1;
}
