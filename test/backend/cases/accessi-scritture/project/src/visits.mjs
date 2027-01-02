import { findMember } from './members.mjs';
import { requireStaff } from './roles.mjs';

/** The front desk notes who came in, whoever is on duty. */
export function noteVisit(store, user, memberId, day) {
  requireStaff(user);
  findMember(store, memberId);
  store.visits.push({ memberId, day });
}

export const visitsOf = (store, memberId) => store.visits.filter((visit) => visit.memberId === memberId).map(({ day }) => day);
