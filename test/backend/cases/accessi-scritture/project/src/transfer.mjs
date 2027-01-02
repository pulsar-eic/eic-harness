import { findMember } from './members.mjs';
import { requireStaff } from './roles.mjs';

/** From now on the member is followed by `instructorId`. */
export function transferMember(store, user, id, instructorId) {
  requireStaff(user);
  const member = findMember(store, id);
  member.instructorId = instructorId;
  return { ...member };
}
