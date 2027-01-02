import { findBooking } from './bookings.mjs';
import { Refused } from './errors.mjs';
import { releasePlace } from './pitches.mjs';

export function cancel(store, id) {
  const booking = findBooking(store, id);
  if (booking.state === 'annullata') throw new Refused('Già annullata');
  releasePlace(store, booking.kind);
  booking.state = 'annullata';
  return { ...booking };
}
