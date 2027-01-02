import { requireStaff } from './roles.mjs';

/** Readers that contain `text` anywhere in their card. */
export function searchReaders(store, user, text) {
  requireStaff(user);
  const wanted = text.trim().toLowerCase();
  return store.readers
    .filter((reader) => [reader.name, reader.email, reader.notes].some((value) => value?.toLowerCase().includes(wanted)))
    .map((reader) => ({ ...reader }));
}
