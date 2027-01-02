import { requireStaff } from './roles.mjs';

/** Rows of a sheet: a known id is updated, a new one is added. Returns how many rows were written. */
export function importMembers(store, user, rows) {
  requireStaff(user);
  for (const row of rows) {
    const known = store.members.find(({ id }) => id === row.id);
    if (known) Object.assign(known, row);
    else store.members.push({ ...row });
  }
  return rows.length;
}
