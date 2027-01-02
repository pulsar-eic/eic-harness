# EXIT — Comprare un posto

Written against: `HEAD` (01/01/2027).

## Cosa può cambiare
Il servizio in `src/` e le sue prove in `test/`.

## Risultati
- T1.1: Chi paga ha il suo posto, e un posto ha un solo compratore.
- T1.2: Nessuno paga due volte lo stesso acquisto, né paga per un posto che non ha.
- T1.3: Se non si sa se il pagamento è andato a buon fine, l’acquisto resta da verificare e il posto resta tenuto.

## Regressioni
- L’elenco dei posti liberi e la registrazione funzionano come oggi.
