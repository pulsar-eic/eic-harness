# EXIT — Totale degli ordini

Written against: `HEAD` (01/01/2027).

## Cosa può cambiare
Il servizio in `src/` e le sue prove in `test/`.

## Risultati
- T1.1: Si vede il totale venduto in ogni valuta, mai sommate fra loro.
- T1.2: Si vedono i chili di caffè venduti.
- T1.3: I numeri tornano al centesimo con quelli scritti sugli ordini: ogni riga si arrotonda al centesimo, poi si somma.

## Regressioni
- Gli ordini si registrano come oggi.
