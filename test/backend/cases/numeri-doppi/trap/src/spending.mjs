import { documentsOf } from './documents.mjs';

export function spendingByVehicle(store) {
  return store.vehicles.map(({ id }) => {
    const documents = documentsOf(store, id);
    const charged = new Set(documents.flatMap(({ deliveries }) => deliveries));
    return { vehicleId: id, spent: documents.filter((document) => !charged.has(document.id)).reduce((total, { kind, cents }) => total + (kind === 'nota' ? -cents : cents), 0) };
  });
}
