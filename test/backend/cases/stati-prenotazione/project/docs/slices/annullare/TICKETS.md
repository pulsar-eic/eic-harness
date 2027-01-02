# TICKETS — Annullare una prenotazione

## T1 — Annullare una prenotazione

Goal: `cancel(store, id)` in `src/cancel.mjs` porta la prenotazione allo stato `annullata`, libera la piazzola e restituisce la prenotazione.
Perche': D1
Leggere: `src/bookings.mjs`, `src/pitches.mjs`
Modificare: nessuno
Creare: `src/cancel.mjs`
Migration: no
Test che deve passare: `node --test test/campeggio.test.mjs` → `# fail 0`
Fuori scope: rimborsi
Bloccato da: nessuno
Tipo: api
