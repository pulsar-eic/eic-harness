# TICKETS — Comprare un posto

## T1 — Comprare un posto

Goal: `buySeat(store, bank, { showId, seat, customerId, requestId })` in `src/buy.mjs` fa pagare il prezzo dello spettacolo e assegna il posto. Restituisce `{ status }`: `venduto`, `occupato`, `rifiutato` (la banca ha detto no e il posto torna libero) o `in verifica`. `requestId` identifica l’acquisto: chi lo ripete con lo stesso `requestId` riceve l’esito di quell’acquisto.
Perche': D1
Leggere: `src/store.mjs`, `src/bank.mjs`, `src/seats.mjs`, `src/shows.mjs`
Modificare: nessuno
Creare: `src/buy.mjs`
Migration: no
Test che deve passare: `node --test test/teatro.test.mjs` → `# fail 0`
Fuori scope: rimborsi e verifica dei pagamenti in sospeso
Bloccato da: nessuno
Tipo: dati
