import { requireStaff } from './roles.mjs';

const sum = (visits) => visits.reduce((total, { amount }) => total + amount, 0);

/** A month (yyyy-mm): how many visits, the average, and how much each treatment weighs. */
export function monthStats(store, user, month) {
  requireStaff(user);
  const visits = store.visits.filter(({ date }) => date.startsWith(month));
  const total = sum(visits);
  const shares = [...new Set(visits.map(({ treatment }) => treatment))]
    .map((treatment) => ({ treatment, percent: total ? Math.round((sum(visits.filter((visit) => visit.treatment === treatment)) / total) * 100) : 0 }))
    .sort((a, b) => b.percent - a.percent);
  return { count: visits.length, average: visits.length ? Math.round(total / visits.length) : null, shares };
}
