# TICKETS — Margine per articolo

## T1 — Margine per articolo

Goal: `margins(store)` in `src/margins.mjs` restituisce `{ items: [{ sku, margin }], total, excluded }`: una voce per ogni articolo; `margin` è il ricavo meno il costo medio dei pezzi venduti, in centesimi, `null` se non c’è; `total` è in centesimi; `excluded` è quanti articoli restano fuori dal totale.
Perche': D1
Leggere: `src/loads.mjs`, `src/sales.mjs`
Modificare: nessuno
Creare: `src/margins.mjs`
Migration: no
Test che deve passare: `node --test test/magazzino.test.mjs` → `# fail 0`
Fuori scope: margine per periodo
Bloccato da: nessuno
Tipo: dati
