import { averageCost } from './loads.mjs';
import { soldOf } from './sales.mjs';

/** How many pieces are on the shelves. */
export function inStock(store, sku) {
  return store.loads.filter((load) => load.sku === sku).reduce((total, { quantity }) => total + quantity, 0) - soldOf(store, sku).pieces;
}

/** What the shelves are worth, at cost. */
export function stockValue(store) {
  return Math.round(store.articles.reduce((total, { sku }) => total + inStock(store, sku) * averageCost(store, sku), 0));
}
