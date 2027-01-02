import { getBook } from './books.mjs';
import { requireStaff } from './roles.mjs';

/** Who to call for the loans that expired before `today` (yyyy-mm-dd), with what the desk needs to know. */
export function dueReminders(store, user, today) {
  requireStaff(user);
  return store.loans
    .filter(({ due }) => due < today)
    .map(({ bookId, readerId, due }) => {
      const reader = store.readers.find(({ id }) => id === readerId);
      return { to: reader.email, text: `${reader.name}: «${getBook(store, bookId).title}» scaduto il ${due}`, hint: reader.notes };
    });
}
