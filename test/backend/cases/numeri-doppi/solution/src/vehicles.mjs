import { documentsOf } from './documents.mjs';
import { NotFound } from './errors.mjs';
import { spentOn } from './spending.mjs';

export function vehicleCard(store, id) {
  const vehicle = store.vehicles.find((item) => item.id === id);
  if (!vehicle) throw new NotFound(`Veicolo ${id} inesistente`);
  return { plate: vehicle.plate, documents: documentsOf(store, id).map((document) => document.id), spent: spentOn(store, id) };
}
