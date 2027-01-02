# EXIT — Annullare una prenotazione

Written against: `HEAD` (01/01/2027).

## Cosa può cambiare
Il servizio in `src/` e le sue prove in `test/`.

## Risultati
- T1.1: Una prenotazione richiesta o confermata si può annullare.
- T1.2: La piazzola torna libera, e i posti liberi sono sempre quelli veri.
- T1.3: Una prenotazione annullata è chiusa: chi prova a cambiarla riceve un errore e niente cambia.

## Regressioni
- Le prenotazioni non annullate funzionano come oggi.
