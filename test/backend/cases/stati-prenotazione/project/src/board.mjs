/** The board at the entrance: who is expected. */
export const expected = (store) => store.bookings.filter(({ state }) => state === 'confermata').map(({ guest, kind }) => `${guest} (${kind})`);
