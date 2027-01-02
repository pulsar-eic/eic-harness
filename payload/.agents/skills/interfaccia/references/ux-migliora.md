# UX: migliorare un percorso che c'è

Un problema alla volta. Parte da una revisione (`ux.md`) o dalle parole dell'utente; se non si sa quale sia il problema, prima la revisione.

## Procedura

1. **Scegli il problema**: il più grave, poi quello che capita più spesso. Scrivi la causa, non il sintomo: la persona non trova come si fa, oppure
   non capisce che cosa è successo? E la causa più semplice che ti darebbe torto.
2. **Fissa la prova prima di toccare il codice**, in `docs/ux/miglioramenti.md`, e poi non cambiarla:

   ```markdown
   ## <data> — <problema>
   Lavoro: … · Oggi: <numero misurato ora> · Riuscito se: <numero> · Non deve peggiorare: <altri lavori, misure di look>
   ```

   Numeri che si possono avere qui: passi e scorrimento fino al risultato, risposte giuste nella prova a freddo, errori, attesa, misure di `look`.
   Visite, abbandoni e vendite li ha solo l'utente: chiedili, non stimarli.
3. **Foto e copia di oggi**: commit pulito, `harness/run look … --name prima`, telefono e computer.
4. **Cambia il meno possibile**, in quest'ordine: togliere un falso segnale · cambiare una parola · spostare · riusare un componente · rifare
   la struttura. Se la causa è la struttura, due alternative diverse (`ui.md`, punti 5 e 6), non una.
   Ciò che vorresti togliere è una **proposta**: che cosa, chi ci perde, dove lo ritrova. Decide l'utente, anche con «fai tu»: fino ad allora resta.
5. **Rimisura** con la stessa prova e rifai gli altri lavori della pagina.
6. **Giudice alla cieca**: `harness/run look --blind prima dopo` mette le foto in `1` e `2` in un ordine tirato a sorte che non ti dice. A un agente nuovo dai
   quella cartella e le parole dell'utente; non che una è nuova, che cosa è cambiato o che cosa speri. Chiedi: quale serve meglio quella persona, netto o lieve,
   con quale prova in quale foto; che cosa fa meglio l'altra; che cosa manca a tutte e due. Niente voti. Poi `--unblind <cartella>`.
7. **Tieni o torna indietro.** Si tiene se la soglia è raggiunta, niente è peggiorato e il giudice la preferisce. Altrimenti torna la versione di
   prima, e il tentativo resta scritto con il motivo. A parità vince la più semplice.

Tre giri al massimo. Due di fila senza guadagno: la forma è sbagliata, quindi un'altra struttura, una volta sola, oppure fermati e di' quanto manca.

## Alla fine

Nel rapporto: prima e dopo con lo stesso numero, che cosa non è stato provato, le proposte di taglio, e che cosa guardare dopo la pubblicazione.
Aggiorna la riga in `miglioramenti.md`: tenuto o annullato. Una lezione che vale per tutto il prodotto va in `impara.md`.
