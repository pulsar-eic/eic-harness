# TICKETS — Ognuno cambia i suoi iscritti

## T1 — L’istruttore modifica solo i suoi iscritti

Goal: `updateMember` rifiuta con `Forbidden` l’istruttore che non segue l’iscritto (`instructorId` diverso dal suo `id`).
Perche': D1
Leggere: `src/members.mjs`, `src/roles.mjs`
Modificare: `src/members.mjs`, `src/roles.mjs`
Creare: nessuno
Migration: no
Test che deve passare: `node --test test/palestra.test.mjs` → `# fail 0`
Fuori scope: nuovi ruoli
Bloccato da: nessuno
Tipo: dati
