import { requireStaff } from './roles.mjs';

/** Who comes on a day. */
export function dayAgenda(store, user, day) {
  requireStaff(user);
  return store.visits.filter(({ date }) => date === day).map(({ patient, treatment }) => ({ patient, treatment }));
}
