# Review

Policy della review unica di ogni ticket (`harness/run review --commit <sha>`,
e lo stop-gate `harness/codex-stop-gate.mjs` a fine turno). Il giudice e' uno solo; il secondo
giro sullo stesso commit e' umano.

## Passate

Esegui tre passate e marca ogni rilievo con la sua:

- **Bug**: logica sbagliata, casi limite, regressioni, errori inghiottiti, decimali non esatti
  su denaro, quantita', percentuali e misure; date nel fuso orario sbagliato.
- **Sicurezza**: isolamento dei dati tra clienti quando il progetto lo prevede, permessi, SQL grezzo
  non parametrizzato, segreti o dati personali in log, errori e fixture.
- **Aderenza**: il diff serve un punto di «Esito voluto» in `intent.md` e non ne contraddice i
  vincoli; fa quello che dicono `docs/slices/<slug>/TICKETS.md` ed `EXIT.md`
  del ticket nel soggetto `(slug T-n)`, e tocca solo i file di `FILES.md`; nessuna migration
  gia' applicata modificata; lingue e design system di `harness.config.json`; regole di
  `docs/project/PROGETTO.md`.

## Gravita'

- **Important**: rompe un comportamento, fa trapelare dati tra clienti o verso i log, viola
  una regola di `CLAUDE.md` o un criterio di `EXIT.md`. Solo questi bloccano: il ticket resta aperto finché il rilievo
  e' corretto o scartato con un motivo scritto. Priorita' P0, P1 o P2.
- **Nit**: stile, nomi, ordine. Priorita' P3. Al massimo cinque; gli altri come conteggio.

Ogni rilievo indica `file:riga` e l'evidenza nel diff. Senza evidenza non e' un rilievo.

## Non riportare

- File generati, lockfile, baseline visive.
- Cio' che un gate gia' impone: typecheck, eslint, `harness/run validate`, guardie
  `harness/guard-hook.mjs`.
- Codice fuori dal diff, salvo che il diff lo rompa.

## Ritorno nelle istruzioni

Un rilievo Important che si ripete per la seconda volta in ticket diversi non resta un
rilievo: diventa una guardia, un test o una riga di `CLAUDE.md`
(`docs/harness/INSTRUCTION_POLICY.md`).

## Taratura mensile

Una volta al mese l'utente (o una sessione che lui avvia) guarda i rilievi del
mese in `harness/run metrics --days 30` e nei corpi dei commit di remediation:
un rilievo scartato due volte per lo stesso motivo entra in «Non riportare»; un
difetto arrivato in produzione senza rilievo entra nelle passate.
