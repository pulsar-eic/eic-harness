import { NotFound } from './errors.mjs';

export function getArticle(store, sku) {
  const article = store.articles.find((item) => item.sku === sku);
  if (!article) throw new NotFound(`Articolo ${sku} inesistente`);
  return article;
}
