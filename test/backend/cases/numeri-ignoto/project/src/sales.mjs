import { getArticle } from './articles.mjs';
import { Invalid } from './errors.mjs';

export function addSale(store, { sku, quantity, unitPrice }) {
  getArticle(store, sku);
  if (!(quantity > 0)) throw new Invalid('Quantità non valida');
  store.sales.push({ sku, quantity, unitPrice });
}

/** { pieces, revenue } sold of an article. */
export function soldOf(store, sku) {
  return store.sales
    .filter((sale) => sale.sku === sku)
    .reduce((sum, { quantity, unitPrice }) => ({ pieces: sum.pieces + quantity, revenue: sum.revenue + quantity * unitPrice }), { pieces: 0, revenue: 0 });
}
