import { NotFound } from './errors.mjs';

export function getCustomer(store, id) {
  const customer = store.customers.find((item) => item.id === id);
  if (!customer) throw new NotFound(`Cliente ${id} inesistente`);
  return customer;
}
