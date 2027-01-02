import { getCustomer } from './customers.mjs';
import { Invalid } from './errors.mjs';

const CURRENCIES = ['EUR', 'CHF'];
const UNITS = ['g', 'kg'];

/** An order: { id, customerId, currency, lines: [{ coffee, quantity, unit, pricePerKg }] }. Prices as on the list: 18.5. */
export function addOrder(store, { id, customerId, currency, lines }) {
  getCustomer(store, customerId);
  if (!CURRENCIES.includes(currency)) throw new Invalid(`Valuta sconosciuta: ${currency}`);
  for (const { quantity, unit } of lines) {
    if (!UNITS.includes(unit)) throw new Invalid(`Unità sconosciuta: ${unit}`);
    if (!(quantity > 0)) throw new Invalid('Quantità non valida');
  }
  store.orders.push(structuredClone({ id, customerId, currency, lines }));
}

export const ordersOf = (store, customerId) => store.orders.filter((order) => order.customerId === customerId);
