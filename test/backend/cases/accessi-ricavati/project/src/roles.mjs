import { Forbidden } from './errors.mjs';

const STAFF = ['medico', 'segreteria'];

export const isDoctor = (user) => user.role === 'medico';

export function requireStaff(user) {
  if (!STAFF.includes(user?.role)) throw new Forbidden('Serve un accesso dello studio');
}
