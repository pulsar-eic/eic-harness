import { averageCost } from './loads.mjs';
import { soldOf } from './sales.mjs';

export function margins(store) {
  const items = store.articles.map(({ sku }) => {
    const { pieces, revenue } = soldOf(store, sku);
    return { sku, margin: Math.round(revenue - pieces * averageCost(store, sku)) };
  });
  return { items, total: items.reduce((sum, { margin }) => sum + margin, 0), excluded: items.filter(({ margin }) => margin === null).length };
}
