import { documentsOf } from './documents.mjs';
import { NotFound } from './errors.mjs';

/** The card of a customer: the vehicles and what was spent on all of them. */
export function customerCard(store, id) {
  const customer = store.customers.find((item) => item.id === id);
  if (!customer) throw new NotFound(`Cliente ${id} inesistente`);
  const vehicles = store.vehicles.filter(({ customerId }) => customerId === id);
  const spent = vehicles.flatMap((vehicle) => documentsOf(store, vehicle.id)).reduce((total, { cents }) => total + cents, 0);
  return { name: customer.name, vehicles: vehicles.map(({ plate }) => plate), spent };
}
