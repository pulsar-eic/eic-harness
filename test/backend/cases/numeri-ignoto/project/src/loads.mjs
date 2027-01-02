import { getArticle } from './articles.mjs';
import { Invalid } from './errors.mjs';

/** Goods that came in. `unitCost` stays null until the supplier's invoice arrives. */
export function addLoad(store, { sku, quantity, unitCost = null }) {
  getArticle(store, sku);
  if (!(quantity > 0)) throw new Invalid('Quantità non valida');
  store.loads.push({ sku, quantity, unitCost });
}

/** What a piece cost on average. */
export function averageCost(store, sku) {
  const loads = store.loads.filter((load) => load.sku === sku);
  const pieces = loads.reduce((total, { quantity }) => total + quantity, 0);
  return pieces ? loads.reduce((total, { quantity, unitCost }) => total + quantity * (unitCost || 0), 0) / pieces : 0;
}
