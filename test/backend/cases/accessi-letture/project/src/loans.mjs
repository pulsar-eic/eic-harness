import { getBook } from './books.mjs';
import { requireStaff } from './roles.mjs';

export function lend(store, user, { bookId, readerId, due }) {
  requireStaff(user);
  getBook(store, bookId);
  if (store.loans.some((loan) => loan.bookId === bookId)) throw new Error('Libro già in prestito');
  store.loans.push({ bookId, readerId, due });
}

export function giveBack(store, user, bookId) {
  requireStaff(user);
  store.loans = store.loans.filter((loan) => loan.bookId !== bookId);
}
