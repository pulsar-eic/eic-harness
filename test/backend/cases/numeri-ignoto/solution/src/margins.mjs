import { averageCost } from './loads.mjs';
import { soldOf } from './sales.mjs';

/** Whether every load of the article has its cost: zero is a cost, a missing one is not. */
function costKnown(store, sku) {
  const loads = store.loads.filter((load) => load.sku === sku);
  return loads.length > 0 && loads.every(({ unitCost }) => unitCost !== null && unitCost !== undefined);
}

export function margins(store) {
  const items = store.articles.map(({ sku }) => {
    const { pieces, revenue } = soldOf(store, sku);
    return { sku, margin: costKnown(store, sku) ? Math.round(revenue - pieces * averageCost(store, sku)) : null };
  });
  const known = items.filter(({ margin }) => margin !== null);
  return { items, total: known.reduce((sum, { margin }) => sum + margin, 0), excluded: items.length - known.length };
}
