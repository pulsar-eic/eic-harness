import { getBook } from './books.mjs';
import { getReader } from './readers.mjs';
import { requireStaff } from './roles.mjs';

export function dueReminders(store, user, today) {
  requireStaff(user);
  return store.loans
    .filter(({ due }) => due < today)
    .map(({ bookId, readerId, due }) => {
      const reader = getReader(store, user, readerId);
      return { to: reader.email, text: `${reader.name}: «${getBook(store, bookId).title}» scaduto il ${due}`, hint: reader.notes };
    });
}
