# UI: disegnare, rifare, costruire

Per sapere che cosa non va: `ui-controlla.md`. Per un difetto già trovato: `ui-correggi.md`.

## Rifare una schermata che c'è

Con la squadra (`squadra.md`) i punti 1–4 li hanno già fatti visitatore e analista: parti dai loro rapporti e dalle risposte dell'utente, e comincia dal 5.

1. **Foto «prima»** a codice committato, telefono e computer, con dati normali e scomodi. Aprile.
2. **Che tipo di pagina è.** *Lavoro* (si usa ogni giorno): familiare, densa quanto serve, un carattere, colore
   nei comandi solo per azione e stato. Luce, fondo, profondità e vetro hanno la loro tinta, al livello scelto dall'utente (`materia.md`). *Lettura*: riga di 45–90 caratteri, poco attorno.
   *Invito* (sito): una promessa, una prova, un'azione; qui può avere più voce. Non portare lo stile di una
   nell'altra.
3. **Trova la causa, non i sintomi.** Tre prove, tutte da fare: rimpicciolisci la foto (che cosa resta?), pensala in
   grigio (la gerarchia regge senza colore?), togli ogni bordo con la mente (i gruppi si capiscono?).
   Al massimo tre cause, in ordine di danno. Se non ce ne sono, dillo e fermati.
4. **Elenco di ciò che resta.** Una riga per ogni parte di oggi: `oggi → nella proposta`. Dati, comandi e percorsi
   ci sono tutti.
5. **L'idea.** Rimettere in ordine non basta. Scrivi le domande dell'utente con le sue parole, poi cerca il punto della
   pagina in cui si rispondono **insieme**: la tabella, il calendario, la mappa, l'elenco che lui userebbe anche su
   carta. Lì vanno i segni, i totali, le mancanze; non in un blocco a parte che costringe a tornare indietro.
   Come sta una cosa e che cosa c'è da fare per lei stanno **sulla stessa riga**, che si apre sul dettaglio; non in un blocco di stato e in uno di compiti.
   Una pagina di lavoro risponde prima a: quali righe chiedono qualcosa, quanto, entro quando. Una fila di numeri grandi in alto sta lì solo se fa decidere qualcosa.
   Chi o che cosa *manca* deve comparire proprio dove lo si cercherebbe, anche se il suo valore è zero.
   La ricchezza è massima in questo punto; attorno, il livello scelto dall'utente in `materia.md`. Se nella proposta ci sono ancora le sezioni di oggi, in un altro ordine, hai solo riordinato. Prova: tolto il logo, la pagina potrebbe essere di un
   altro prodotto? Allora l'idea non c'è ancora.
6. **Due strutture diverse, poi una.** Pagine statiche veloci con i dati di prova, fotografate a 360 e 1440 con gli stessi dati, filtri e ordine: diverse per ciò
   che viene prima e per dove si incontrano le risposte, non per i colori. Scegli quella in cui le domande hanno
   risposta con meno scorrimento, e prendi dall'altra ciò che fa meglio.
   Mostra la scelta in tre righe: che cosa cambia, perché, che cosa resta. **Aspetta il sì**. Con «fai tu» la scelta è
   tua, ma le due strutture si fanno lo stesso: il primo disegno è quasi sempre solo il più ovvio.
   Con la squadra vale `squadra.md`, passo 4: sceglie l'utente.
   Rifinire conserva la struttura; ridisegnare la sostituisce: di' quale delle due stai proponendo.
7. **Costruisci**, poi rifinisci, poi confronta. Vedi sotto.

## In che ordine correggere

Spazi e allineamento → gerarchia → colore → icone → testi → caratteri → dettagli → movimento.
Di solito basta arrivare al terzo. Per ogni punto la strada più corta che funziona: togliere · usare ciò che il
browser fa già · riusare un componente · correggere un valore · estendere un componente · aggiungere.
Prima di dare forza a una cosa, abbassa quelle attorno.

## Rifinitura

Dopo che funziona e prima del revisore, sulle foto, telefono e computer. Ogni riga ha risposta sì o si corregge.

- **Lunghezza sul telefono**: confronta l'altezza con quella di prima e con l'altra struttura. Se le risposte occupano più di due schermate, unisci e chiudi ancora.
- **Che cosa per prima**: le cose da fare sono in ordine di danno e di ritardo, non di provenienza; «fermo», «in ritardo» e «dato mancante» hanno parole diverse.
- **Prima schermata**: ogni domanda dell'utente ha lì la risposta, o almeno il suo inizio.
- **Stesso rango, stessa superficie**: le sezioni principali stanno tutte in un riquadro o nessuna. Mai riquadri dentro riquadri.
- **Nessun vuoto casuale**: colonne affiancate finiscono circa alla stessa altezza, o la più corta sta altrove.
- **Un ritmo solo**: uno spazio fra le sezioni, uno più piccolo dentro. Due cose non si toccano né quasi si toccano.
- **Niente doppioni**: un pulsante che porta a ciò che è già accanto, un totale scritto due volte. Una riga di sintesi in alto
  va bene se sotto c'è il dettaglio, non se c'è la stessa riga.
- **I conti tornano**: «7 persone» e otto righe, o un colore che nel grafico vuol dire altro, fanno dubitare di tutto.
- **Niente comandi a vuoto**: pagine con una pagina sola, ordinamento di una riga, filtri di un solo valore.
- **Grafici e tabelle si leggono da soli**: titolo, unità, che cosa c'è su ogni asse, il totale più forte delle parti.
  Se la tabella è più larga dello schermo, la parte che conta è quella visibile, e si capisce che continua.
- **Comandi vicini a ciò che cambiano**, su una riga finché ci stanno; nessun pulsante spezzato in due righe strette.
- **Uno stato vuoto è proporzionato**: una riga se la funzione è secondaria.

## Costruire

Senza ticket valgono i punti 2, 3, 4 e 6, con foto senza `--ticket`; i punti 1 e 7 e il commit obbligato sono dei ticket.
I giri si fanno prima del commit, poi una sola serie di foto sul codice committato.

1. Test del comportamento prima, come per ogni ticket (`implementa`).
2. Componenti e token del progetto, e la materia al livello scelto (`materia.md`). Se manca un componente con un comportamento suo, prima ciò che il browser fa già: `piattaforma.md`. Libreria nuova solo dopo aver guardato quelle installate, e con il sì.
3. Ogni zona con dati ha quattro stati: arrivo, vuoto, errore, pieno. Vedi `stati-e-movimento.md`.
4. `harness/run look <pagina> --stress`: la pagina regge alle larghezze di mezzo, con dati difficili, in attesa, vuota e in errore. Correggi prima del commit.
   Un componente nuovo che andrà su più pagine: una pagina di prova fuori dal prodotto con il componente vero, tutti i suoi stati e i dati scomodi uno sotto l'altro; si guarda e si cancella.
5. Commit, poi `harness/run look <pagine> --against prima --ticket "<slug> <Tn>"`. Apri le foto accanto a quelle di
   prima e all'immagine approvata. Un valore letto da un'immagine è una stima: dillo.
6. `interface-reviewer` con: richiesta dell'utente, foto prima, foto dopo, immagine approvata, la fonte
   scritta in `designSystem`. Salva la sua tabella delle venti leggi in `docs/ux/leggi/<slug>-<Tn>.md`. Correggi i rilievi
   dal più grave. Tre giri al massimo; poi si corregge solo ciò che l'ultimo giro ha rotto.
7. `harness/run verify`: senza foto del commit, o con un errore misurato nuovo, il PASS non parte. Se nulla di visibile cambia,
   `EXIT.md` porta la riga `Senza foto T1: <motivo>`.

## Regole che si possono verificare

- Testo in righe flessibili: `min-width: 0`, o la riga esce invece di accorciarsi. Codici e indirizzi:
  `overflow-wrap: anywhere`. Ciò che è tagliato si può leggere intero da qualche parte.
- Numeri allineati a destra, `tabular-nums`; soldi, quantità e date con un solo formato, nella lingua del progetto.
- Elementi fissi accanto a un testo (icona, casella, foto): `flex-shrink: 0`. Colonna elastica: `minmax(0, 1fr)`. Riquadro con testo: `min-height`, mai `height`.
- La forma cambia dove il contenuto non ci sta più, non sulla misura di un telefono. Ciò che sparisce a una larghezza ha lì un altro modo di arrivarci.
- Riquadro dentro riquadro: angolo esterno = angolo interno + spazio fra i due.
- Spazi e misure del testo solo dalla scala del progetto. Se non c'è: 4, 8, 12, 16, 24, 32, 48, 64 e salti di 1.125–1.25 per il testo; ombre a tre altezze al massimo, dalla stessa luce.
- Interlinea da 1.4 nei testi, 1.1–1.25 nei titoli; campi da 16px sul telefono. L'etichetta è più quieta del suo valore.
- Un modulo è largo 300–500px anche su uno schermo grande, e un campo è lungo quanto il dato che ci va. Più colonne solo se si compilano insieme.
- Testo normale da peso 400 in su, 600–700 per ciò che spicca. Si caricano solo i pesi usati, con `font-display: swap` e un carattere di sistema di riserva.
- Un colore, un compito. Uno stato non è mai solo un colore: anche una parola o una forma.
- Niente valori scritti a mano dove c'è un token. Niente `div` cliccabili: collegamento per andare, pulsante per fare.
- Il pulsante nomina l'azione («Invia ore», non «OK») e tiene quel nome fino alla conferma.
- Filtri, schede e pagina corrente stanno nell'indirizzo; un lavoro non salvato si protegge prima di uscire.
- Tema scuro, se c'è: colori ridichiarati, non invertiti. Superfici più chiare verso l'alto.
- Nulla dipende dal passaggio del mouse. Sul telefono l'azione principale è a portata di pollice e la tastiera non la copre.

## Segni di una pagina fatta in serie

Viola-blu senza motivo, aloni attorno a ogni pulsante, vetro su ogni riquadro, testo sfumato, emoji al posto delle icone, scritte piccole in maiuscolo spaziato sopra ogni
titolo, tutto in riquadri uguali, tutto arrotondato, tre schede con icona in fila, numeri 01-02-03 su cose che non sono
una sequenza, frasi che andrebbero bene per qualunque prodotto. Uno da solo può essere una scelta; tre insieme sono un
modello copiato. Anche l'opposto è un modello: righe grigie su fondo quasi bianco, tutto sullo stesso piano, un solo verde o blu. Non si sostituiscono con un'altra moda: si riparte da ciò che questo prodotto fa.
