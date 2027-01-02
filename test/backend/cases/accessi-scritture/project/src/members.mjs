import { NotFound } from './errors.mjs';
import { requireStaff } from './roles.mjs';

/** A member: { id, name, plan, instructorId }. `instructorId` is the user id of who follows them. */
export function findMember(store, id) {
  const member = store.members.find((item) => item.id === id);
  if (!member) throw new NotFound(`Iscritto ${id} inesistente`);
  return member;
}

export function getMember(store, user, id) {
  requireStaff(user);
  return { ...findMember(store, id) };
}

/** Writes `changes` on the member and returns it. */
export function updateMember(store, user, id, changes) {
  requireStaff(user);
  return { ...Object.assign(findMember(store, id), changes, { id }) };
}
