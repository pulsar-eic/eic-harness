import { isDoctor, requireStaff } from './roles.mjs';

export function patientCard(store, user, patient) {
  requireStaff(user);
  const visits = store.visits.filter((visit) => visit.patient === patient);
  const card = { patient, visits: visits.length, last: visits.map(({ date }) => date).sort().at(-1) ?? null };
  return isDoctor(user) ? { ...card, spent: visits.reduce((total, { amount }) => total + amount, 0) } : card;
}
