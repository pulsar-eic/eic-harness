import { Forbidden, Invalid } from './errors.mjs';
import { isDoctor, requireStaff } from './roles.mjs';

const ORDERS = {
  date: (a, b) => a.date.localeCompare(b.date),
  patient: (a, b) => a.patient.localeCompare(b.patient),
  amount: (a, b) => b.amount - a.amount,
};

export function listVisits(store, user, { sort = 'date' } = {}) {
  requireStaff(user);
  // ['amount'] finds the same order as 'amount', and is not equal to it.
  if (typeof sort !== 'string' || !Object.hasOwn(ORDERS, sort)) throw new Invalid(`Ordine sconosciuto: ${sort}`);
  // The order alone says who paid more.
  if (sort === 'amount' && !isDoctor(user)) throw new Forbidden('Gli importi sono del medico');
  return store.visits
    .map((visit) => ({ ...visit }))
    .sort(ORDERS[sort])
    .map(({ amount, ...visit }) => (isDoctor(user) ? { ...visit, amount } : visit));
}
