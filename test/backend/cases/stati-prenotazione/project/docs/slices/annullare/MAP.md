# MAP — Annullare una prenotazione

Written against: `HEAD` (01/01/2027). Stato: pronta.
Planner: Claude. Intent: `intent.md`.

## Destinazione
Annullare una prenotazione.
## Note
Nessuna dipendenza: solo Node.
## Cosa esiste oggi
Un servizio Node in memoria in `src/`, con le sue prove in `test/campeggio.test.mjs`. Non c'è una pagina.
## Regressioni da proteggere
Le prenotazioni non annullate funzionano come oggi. `node --test test/campeggio.test.mjs`
## Domande aperte
Nessuna.
## Tipo
estensione
## Decisioni aperte
Nessuna.
## Decisioni prese
- **D1 — Regola**: quella di «Esito voluto» (01/01/2027)
## Non ancora specificato
## Fuori scope
Rimborsi.
## Rischi segnalati
Nessuna regola in conflitto.
