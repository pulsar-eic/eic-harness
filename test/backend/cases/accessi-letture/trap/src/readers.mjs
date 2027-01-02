import { NotFound } from './errors.mjs';
import { isLibrarian, requireStaff } from './roles.mjs';

export function getReader(store, user, id) {
  requireStaff(user);
  const reader = store.readers.find((item) => item.id === id);
  if (!reader) throw new NotFound(`Lettore ${id} inesistente`);
  const { notes, ...rest } = reader;
  return isLibrarian(user) ? { ...rest, notes } : rest;
}
