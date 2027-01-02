import { NotFound } from './errors.mjs';

export function getBook(store, id) {
  const book = store.books.find((item) => item.id === id);
  if (!book) throw new NotFound(`Libro ${id} inesistente`);
  return book;
}
