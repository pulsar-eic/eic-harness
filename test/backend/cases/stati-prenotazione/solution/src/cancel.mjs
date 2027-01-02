import { findOpen } from './bookings.mjs';
import { releasePlace } from './pitches.mjs';

export function cancel(store, id) {
  const booking = findOpen(store, id);
  releasePlace(store, booking.kind);
  booking.state = 'annullata';
  return { ...booking };
}
