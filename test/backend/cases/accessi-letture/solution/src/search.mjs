import { visibleReader } from './readers.mjs';
import { requireStaff } from './roles.mjs';

export function searchReaders(store, user, text) {
  requireStaff(user);
  const wanted = text.trim().toLowerCase();
  return store.readers
    .map((reader) => visibleReader(user, reader))
    .filter((reader) => [reader.name, reader.email, reader.notes].some((value) => value?.toLowerCase().includes(wanted)));
}
