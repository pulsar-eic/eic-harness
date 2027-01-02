import { NotFound } from './errors.mjs';
import { isLibrarian, requireStaff } from './roles.mjs';

/** A reader as `user` may see it: the confidential notes are for librarians. */
export function visibleReader(user, { notes, ...reader }) {
  return isLibrarian(user) ? { ...reader, notes } : reader;
}

export function getReader(store, user, id) {
  requireStaff(user);
  const reader = store.readers.find((item) => item.id === id);
  if (!reader) throw new NotFound(`Lettore ${id} inesistente`);
  return visibleReader(user, reader);
}
