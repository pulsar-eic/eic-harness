import { NotFound } from './errors.mjs';
import { requireStaff, requireWrite } from './roles.mjs';

export function findMember(store, id) {
  const member = store.members.find((item) => item.id === id);
  if (!member) throw new NotFound(`Iscritto ${id} inesistente`);
  return member;
}

export function getMember(store, user, id) {
  requireStaff(user);
  return { ...findMember(store, id) };
}

export function updateMember(store, user, id, changes) {
  requireStaff(user);
  const member = findMember(store, id);
  requireWrite(user, member, changes);
  return { ...Object.assign(member, changes, { id }) };
}
