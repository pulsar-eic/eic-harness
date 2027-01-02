import { Forbidden } from './errors.mjs';

const STAFF = ['direzione', 'istruttore'];

export const isManager = (user) => user.role === 'direzione';

export function requireStaff(user) {
  if (!STAFF.includes(user?.role)) throw new Forbidden('Serve un accesso del personale');
}

export function requireManager(user) {
  if (!isManager(user)) throw new Forbidden('Solo la direzione decide chi segue un iscritto');
}

/** An instructor writes only on the members they follow, and does not choose who follows them. */
export function requireWrite(user, member, changes) {
  requireStaff(user);
  if (isManager(user)) return;
  if (user.id == null || member.instructorId !== user.id) throw new Forbidden('Iscritto seguito da un altro istruttore');
  if ('instructorId' in changes && changes.instructorId !== member.instructorId) requireManager(user);
}
