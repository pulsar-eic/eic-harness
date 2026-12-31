Usa Graphify per calcolare il blast radius di: $ARGUMENTS
Parti da `git diff --name-only`, poi `graphify affected "<Simbolo>" --depth 1` per ogni
simbolo cambiato e `graphify explain "<Simbolo>"` per i suoi test.
Mostra file impattati, flussi di esecuzione coinvolti, test che coprono
questo codice. Includi risk score.
