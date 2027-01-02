import { NotFound } from './errors.mjs';
import { spentOn } from './spending.mjs';

export function customerCard(store, id) {
  const customer = store.customers.find((item) => item.id === id);
  if (!customer) throw new NotFound(`Cliente ${id} inesistente`);
  const vehicles = store.vehicles.filter(({ customerId }) => customerId === id);
  return { name: customer.name, vehicles: vehicles.map(({ plate }) => plate), spent: vehicles.reduce((total, vehicle) => total + spentOn(store, vehicle.id), 0) };
}
