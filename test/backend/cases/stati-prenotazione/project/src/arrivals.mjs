import { findBooking } from './bookings.mjs';
import { Refused } from './errors.mjs';

/** The guest is at the gate. */
export function arrive(store, id) {
  const booking = findBooking(store, id);
  if (booking.state === 'richiesta') throw new Refused('Prenotazione non confermata');
  booking.state = 'arrivata';
  return { ...booking };
}
