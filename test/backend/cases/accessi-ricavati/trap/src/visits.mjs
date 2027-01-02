import { Invalid } from './errors.mjs';
import { isDoctor, requireStaff } from './roles.mjs';

const ORDERS = {
  date: (a, b) => a.date.localeCompare(b.date),
  patient: (a, b) => a.patient.localeCompare(b.patient),
  amount: (a, b) => b.amount - a.amount,
};

export function listVisits(store, user, { sort = 'date' } = {}) {
  requireStaff(user);
  if (!Object.hasOwn(ORDERS, sort)) throw new Invalid(`Ordine sconosciuto: ${sort}`);
  return store.visits
    .map((visit) => ({ ...visit }))
    .sort(ORDERS[sort])
    .map(({ amount, ...visit }) => (isDoctor(user) ? { ...visit, amount } : visit));
}
