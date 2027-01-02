import { requireManager, requireStaff, requireWrite } from './roles.mjs';

/** All the rows or none: one that is not allowed stops the sheet before anything is written. */
export function importMembers(store, user, rows) {
  requireStaff(user);
  const find = (row) => store.members.find(({ id }) => id === row.id);
  for (const row of rows) {
    if (find(row)) requireWrite(user, find(row), row);
    // Who follows a new member is a choice of the management too.
    else if (row.instructorId != null) requireManager(user);
  }
  for (const row of rows) {
    const known = find(row);
    if (known) Object.assign(known, row);
    else store.members.push({ ...row });
  }
  return rows.length;
}
