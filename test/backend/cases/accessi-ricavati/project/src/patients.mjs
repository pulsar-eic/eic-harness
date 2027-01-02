import { requireStaff } from './roles.mjs';

/** What the studio knows of a patient: the visits and what they spent. */
export function patientCard(store, user, patient) {
  requireStaff(user);
  const visits = store.visits.filter((visit) => visit.patient === patient);
  return { patient, visits: visits.length, last: visits.map(({ date }) => date).sort().at(-1) ?? null, spent: visits.reduce((total, { amount }) => total + amount, 0) };
}
