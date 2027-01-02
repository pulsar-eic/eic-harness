import { NotFound } from './errors.mjs';
import { requireStaff } from './roles.mjs';

/** The card of a reader: { id, name, email, notes }. `notes` are the confidential notes. */
export function getReader(store, user, id) {
  requireStaff(user);
  const reader = store.readers.find((item) => item.id === id);
  if (!reader) throw new NotFound(`Lettore ${id} inesistente`);
  return { ...reader };
}
