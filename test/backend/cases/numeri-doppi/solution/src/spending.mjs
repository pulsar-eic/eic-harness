import { documentsOf } from './documents.mjs';

/** What was spent on a vehicle: a bolla already charged is its fattura, a credit note is taken away. */
export function spentOn(store, vehicleId) {
  const documents = documentsOf(store, vehicleId);
  const charged = new Set(documents.flatMap(({ kind, deliveries }) => (kind === 'fattura' ? deliveries : [])));
  return documents.filter(({ kind, id }) => kind !== 'bolla' || !charged.has(id)).reduce((total, { kind, cents }) => total + (kind === 'nota' ? -cents : cents), 0);
}

export const spendingByVehicle = (store) => store.vehicles.map(({ id }) => ({ vehicleId: id, spent: spentOn(store, id) }));
