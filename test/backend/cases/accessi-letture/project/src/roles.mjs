import { Forbidden } from './errors.mjs';

const STAFF = ['bibliotecario', 'volontario'];

export const isLibrarian = (user) => user.role === 'bibliotecario';

export function requireStaff(user) {
  if (!STAFF.includes(user?.role)) throw new Forbidden('Serve un accesso del personale');
}
