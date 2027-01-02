import { findOpen } from './bookings.mjs';
import { Refused } from './errors.mjs';

export function arrive(store, id) {
  const booking = findOpen(store, id);
  if (booking.state === 'richiesta') throw new Refused('Prenotazione non confermata');
  booking.state = 'arrivata';
  return { ...booking };
}
