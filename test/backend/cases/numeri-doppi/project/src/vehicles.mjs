import { documentsOf } from './documents.mjs';
import { NotFound } from './errors.mjs';

/** The card of a vehicle: its plate, its documents, what was spent on it. */
export function vehicleCard(store, id) {
  const vehicle = store.vehicles.find((item) => item.id === id);
  if (!vehicle) throw new NotFound(`Veicolo ${id} inesistente`);
  const documents = documentsOf(store, id);
  return { plate: vehicle.plate, documents: documents.map((document) => document.id), spent: documents.reduce((total, { cents }) => total + cents, 0) };
}
