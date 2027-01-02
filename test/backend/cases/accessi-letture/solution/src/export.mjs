import { visibleReader } from './readers.mjs';
import { isLibrarian, requireStaff } from './roles.mjs';

const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

export function exportReaders(store, user) {
  requireStaff(user);
  const columns = ['id', 'name', 'email', ...(isLibrarian(user) ? ['notes'] : [])];
  const rows = store.readers.map((reader) => visibleReader(user, reader)).map((reader) => columns.map((name) => reader[name]));
  return [columns, ...rows].map((row) => row.map(cell).join(';')).join('\n');
}
