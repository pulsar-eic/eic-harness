import { findOpen } from './bookings.mjs';
import { Refused } from './errors.mjs';
import { releasePlace } from './pitches.mjs';

export function cancel(store, id) {
  const booking = findOpen(store, id);
  if (booking.state === 'arrivata') throw new Refused('L’ospite è già arrivato');
  releasePlace(store, booking.kind);
  booking.state = 'annullata';
  return { ...booking };
}
