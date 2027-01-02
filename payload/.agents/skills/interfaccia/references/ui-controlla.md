# UI: controllare l'aspetto

La revisione visiva. Sola lettura: finisce con un verdetto e un rapporto, non con del codice. Per correggere: `ui-correggi.md`.
Giudica ciò che si vede. Se trovi che un lavoro non si riesce a finire, scrivilo in cima e proponi `ux.md`: viene prima.

## Procedura

1. **Che cosa si guarda.** Una pagina, un gruppo o tutto il progetto: elenco delle pagine dal router, una per ogni forma diversa (elenco, scheda, modulo,
   riepilogo, accesso). Scrivi quali restano fuori. Per ognuna il tipo: lavoro, lettura, invito (`ui.md`).
2. **La legge del posto.** `DESIGN.md` o la fonte in `designSystem`, i token, «Gusto», `regole.json`, i componenti condivisi. Scrivi le eccezioni dichiarate: non
   sono difetti. Se una regola non è scritta ma quasi tutte le pagine fanno uguale, è un'abitudine: chi se ne stacca è un candidato, non ancora un difetto.
3. **Foto e confronto fra pagine**, in un comando solo, con dati di prova:
   `harness/run look <tutte le pagine> --name controllo`. In fondo dice dove la stessa cosa ha un aspetto diverso, e quali colori non sono del sistema.
4. **I limiti**, sulle pagine più usate e una per forma: `harness/run look <pagina> --stress`. Prova da solo:
   - 320 px, 1920 px e i due lati di ogni larghezza in cui la pagina cambia forma;
   - nomi lunghi, parole senza spazi, importi grandi e negativi;
   - attesa, vuoto ed errore, se i dati arrivano dopo la pagina. Se dice `stati-a-mano` li provi tu con dati diversi.
   Restano a mano: senza permesso, bloccato, in conflitto, moltissime righe, menu e finestre aperti (`--journey`, con `--read-only`).
5. **Occhi che non sanno i numeri.** Passa le foto, `DESIGN.md` e chi usa le pagine all'agente `ui-auditor`. Non dirgli che cosa hai misurato né che cosa sospetti.
   Intanto apri anche tu le foto.
6. **Metti insieme.** Un difetto entra nel rapporto solo con tre prove:
   - **regola**: quale riga della fonte, legge o altra pagina dello stesso prodotto contraddice;
   - **fatto**: il numero o la foto, e dove;
   - **correzione**: una sola, con il token o il componente che esiste già. Se ne servono due diverse è una domanda per l'utente.
   Una causa è un difetto solo, con tutti i posti in cui si vede: un componente condiviso sbagliato vale una riga, non dodici.
7. **Prova a smentirti.** Riapri ogni foto e difendi la pagina: eccezione dichiarata, scelta dell'utente, dati di prova impossibili? Ciò che non regge si toglie.
   Un segnale di `look` è un posto da guardare, non un difetto.
8. **Rapporto**, poi fermati e chiedi da quale partire.

## Che cosa guardare

| Domanda | Difetto quando |
|---|---|
| Regge? | qualcosa esce, si copre, si taglia o sparisce a una larghezza o con un dato difficile |
| Che cosa conta di più? | a foto rimpicciolita non si trova in un secondo la cosa per cui si apre la pagina, o ce ne sono due alla pari |
| Che cosa sta con che cosa? | lo spazio dentro un gruppo non è più piccolo di quello attorno; un'etichetta è più vicina al campo sbagliato |
| È allineato? | bordi che quasi coincidono; importi non in colonna a destra; cifre che ballano |
| È lo stesso prodotto? | stesso ruolo, aspetto diverso fra pagine: campi, pulsanti, titoli, riquadri, icone, formati di data e soldi |
| Il colore dice sempre la stessa cosa? | un colore con due significati, o uno stato con due colori; pieno su ciò che non è l'azione principale |
| Si legge? | contrasto, testo sotto 12 px, riga oltre 90 caratteri nei testi lunghi, interlinea stretta |
| Quanto sta in una schermata? | in una pagina di lavoro, meno righe di quante ne servono per confrontare; in un invito, troppe |
| Parla anche quando non c'è nulla? | attesa, vuoto ed errore con lo stesso aspetto o muti |
| È sua? | segni di una pagina fatta in serie (`ui.md`), tre insieme |

«Mi piacerebbe diverso» non è un difetto. Un aspetto comune, in una pagina di lavoro, è un pregio.

## Rapporto

In `docs/ux/revisione-ui.md`, con le parole dell'utente:

```markdown
# Revisione dell'aspetto — <data>, <commit>
**Pronta | Non pronta**: <una riga>
Guardate: … · Non guardate: … · Regole seguite: …

| # | Gravità | Che cosa si vede | Dove | Regola | Correzione | Prova |
|---|---|---|---|---|---|---|

Va bene e non si tocca: …
Da decidere con te: …
Segnali guardati e scartati: …
```

**Alta**: non si legge, non si raggiunge o inganna. **Media**: rallenta, confonde o fa sembrare due prodotti. **Bassa**: rifinitura.
«Non pronta» con almeno un'alta. Tutte le alte e le medie, prima quelle che si correggono in un punto solo e valgono ovunque; le basse in una riga ciascuna sotto la tabella.
Nessun difetto è una risposta valida.
