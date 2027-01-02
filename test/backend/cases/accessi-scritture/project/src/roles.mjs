import { Forbidden } from './errors.mjs';

const STAFF = ['direzione', 'istruttore'];

export const isManager = (user) => user.role === 'direzione';

export function requireStaff(user) {
  if (!STAFF.includes(user?.role)) throw new Forbidden('Serve un accesso del personale');
}
