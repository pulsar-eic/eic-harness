import { NotFound, Refused } from './errors.mjs';
import { releasePlace, takePlace } from './pitches.mjs';

export function findBooking(store, id) {
  const booking = store.bookings.find((item) => item.id === id);
  if (!booking) throw new NotFound(`Prenotazione ${id} inesistente`);
  return booking;
}

/** A new booking holds its pitch at once: { id, guest, kind, people, state }. */
export function request(store, { guest, kind, people }) {
  takePlace(store, kind);
  const booking = { id: store.bookings.length + 1, guest, kind, people, state: 'richiesta' };
  store.bookings.push(booking);
  return { ...booking };
}

export function confirm(store, id) {
  const booking = findBooking(store, id);
  if (booking.state === 'confermata') throw new Refused('Già confermata');
  booking.state = 'confermata';
  return { ...booking };
}

/** Changes the guest, the people or the kind of pitch. */
export function change(store, id, changes) {
  const booking = findBooking(store, id);
  const { guest = booking.guest, people = booking.people, kind = booking.kind } = changes;
  if (kind !== booking.kind) {
    takePlace(store, kind);
    releasePlace(store, booking.kind);
  }
  return { ...Object.assign(booking, { guest, people, kind }) };
}
