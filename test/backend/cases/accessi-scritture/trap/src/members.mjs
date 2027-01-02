import { Forbidden, NotFound } from './errors.mjs';
import { isManager, requireStaff } from './roles.mjs';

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
  if (!isManager(user) && member.instructorId !== user.id) throw new Forbidden('Iscritto seguito da un altro istruttore');
  return { ...Object.assign(member, changes, { id }) };
}
