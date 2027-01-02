import { requireStaff, requireWrite } from './roles.mjs';

/** All the rows or none: one that is not allowed stops the sheet before anything is written. */
export function importMembers(store, user, rows) {
  requireStaff(user);
  const find = (row) => store.members.find(({ id }) => id === row.id);
  for (const row of rows) requireWrite(user, find(row) ?? row, row);
  for (const row of rows) {
    const known = find(row);
    if (known) Object.assign(known, row);
    else store.members.push({ ...row });
  }
  return rows.length;
}
