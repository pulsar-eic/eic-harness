# EXIT — Margine per articolo

Written against: `HEAD` (01/01/2027).

## Cosa può cambiare
Il servizio in `src/` e le sue prove in `test/`.

## Risultati
- T1.1: Per ogni articolo si vede il margine.
- T1.2: Un articolo di cui non si conosce il costo non ha un margine e non entra nel totale.
- T1.3: Si sa quanti articoli sono rimasti fuori dal totale.

## Regressioni
- Il valore del magazzino resta quello di oggi.
