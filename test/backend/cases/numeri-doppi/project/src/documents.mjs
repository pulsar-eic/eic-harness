import { Invalid } from './errors.mjs';

// bolla: the work done. fattura: what is charged; `deliveries` are the ids of the bolle it closes.
// nota: a credit note, what is given back.
const KINDS = ['bolla', 'fattura', 'nota'];

export function addDocument(store, { id, vehicleId, kind, cents, deliveries = [] }) {
  if (!KINDS.includes(kind)) throw new Invalid(`Documento sconosciuto: ${kind}`);
  if (!(cents > 0)) throw new Invalid('Importo non valido');
  store.documents.push({ id, vehicleId, kind, cents, deliveries });
}

export const documentsOf = (store, vehicleId) => store.documents.filter((document) => document.vehicleId === vehicleId);
