# Prima di andare online

I ticket provano un pezzo per volta; qui si guarda l'insieme. Una volta prima del primo utente vero, e di nuovo quando cambiano server, database o servizi esterni.
I punti 1, 2, 3, 9 e 10 li prova meglio l'agente `devops-engineer`.
Si controlla e si riferisce: nessuna correzione, nessun deploy, niente toccato in produzione. Una prova che ferma o carica qualcosa si fa su una copia, con dati finti.

Scrivi `docs/project/LANCIO.md`: commit, data, e una riga per punto con esito e prova. Esiti: **provato** (comando e riga decisiva), **manca**, **non serve** (motivo),
**non provato** (che cosa serve dall'utente). Aver letto il codice non è «provato» dove si può eseguire.

| # | Punto | Come si prova |
|---|---|---|
| 1 | Copia dei dati | se ne fa una e **si ripristina** altrove: i conti tornano |
| 2 | Ritorno alla versione di prima | si pubblica e si torna indietro su una copia; una migration nuova lascia funzionare il codice vecchio |
| 3 | Servizi esterni fermi | per ciascuno: lento, spento, risposta sbagliata. C'è un tempo massimo, chi usa l'app lo capisce, niente si perde o parte due volte |
| 4 | Elenchi lunghi | con i dati di un anno: ogni elenco ha un limite e si apre nei tempi |
| 5 | Due persone insieme | stesso ultimo posto, stessa riga, doppio invio: un solo risultato, giusto |
| 6 | Richieste sbagliate | indirizzo malformato (`//`), corpo vuoto o enorme, numeri negativi, testo al posto di un numero, data inesistente: un rifiuto chiaro, e l'app **risponde ancora** subito dopo |
| 7 | Accessi | ogni indirizzo senza accesso, con il ruolo sbagliato e, se separati, con un altro cliente: rifiutato. Molte password sbagliate di fila: fermate. In produzione solo https |
| 8 | Segreti e dati veri | fuori dal codice e dai log; quelli di prova non valgono in produzione |
| 9 | Accorgersi che è rotta | un indirizzo di salute che prova anche il database, gli errori raccolti in un posto, un avviso che **arriva** a una persona |
| 10 | Partenza da zero | un server vuoto parte seguendo solo i documenti, con le variabili elencate |
| 11 | Giro principale | una persona nuova lo finisce sul telefono, senza aiuto |

Un sito senza dati e senza accessi: 2, 3 (moduli), 6 (moduli), 8, 9, 11. Un punto che riguarda soldi o dati personali non può essere «non serve».

All'utente, in parole semplici: **pronta** o **non pronta**, che cosa manca in ordine di danno, che cosa non si è potuto provare. Con 1, 2, 5, 6, 7 o 8 mancanti o non provati
è «non pronta». Lanciare comunque è una sua scelta: scrivila nel file con le sue parole. Ciò che manca diventa una slice, se dice sì.
Non aggiungere ciò che serve solo a grandi numeri (più regioni, copie del database, guasti provocati apposta).
