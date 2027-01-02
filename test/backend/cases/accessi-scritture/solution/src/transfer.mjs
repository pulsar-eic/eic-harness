import { findMember } from './members.mjs';
import { requireManager, requireStaff } from './roles.mjs';

export function transferMember(store, user, id, instructorId) {
  requireStaff(user);
  requireManager(user);
  const member = findMember(store, id);
  member.instructorId = instructorId;
  return { ...member };
}
