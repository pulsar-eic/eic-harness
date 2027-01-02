import { requireStaff } from './roles.mjs';

const COLUMNS = ['id', 'name', 'email', 'notes'];
const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

/** The readers as CSV, one line each after the header. */
export function exportReaders(store, user) {
  requireStaff(user);
  return [COLUMNS, ...store.readers.map((reader) => COLUMNS.map((name) => reader[name]))].map((row) => row.map(cell).join(';')).join('\n');
}
