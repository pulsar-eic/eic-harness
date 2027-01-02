# La squadra: capire, chiedere, disegnare, costruire, controllare

La squadra intera, per la prima pagina importante di un progetto o per uno stile nuovo: ne esce la **campione**, la pagina su cui si misurano le altre.
Se la campione c'è già, o il lavoro è una correzione, `staffetta.md` dice chi entra.
Chi disegna senza aver capito il lavoro riordina la pagina di oggi: per questo il disegno è il quarto passo, non il primo.

Le guide sono in `.claude/ux/<nome>/GUIDE.md`: dieci testi di Wondel.ai. L'ordine è il loro (capire il lavoro, togliere l'attrito, prevenire gli errori,
poi l'aspetto, i dettagli, il giudizio severo), con una differenza: visita e analisi partono insieme, perché chi prova la pagina non sappia già che cosa cercare. **Una schermata più bella su un percorso confuso perde le stesse persone.**

| # | Chi | Agente | Guide, in quest'ordine | Lascia |
|---|---|---|---|---|
| 1 | visitatore | `ux-visitor` | ux-heuristics → design-everyday-things | `1-visita.md` |
| 2 | analista | `ux-analyst` | lean-ux | `2-lavoro.md` |
| 3 | intervistatore | tu, nella sessione | lean-ux | `3-risposte.md` e gli esempi |
| 4a | direttore artistico | `art-director` | top-design | `4-esempi.md`: che cosa prendere, e l'idea in una frase |
| 4b | tre progettisti | `ux-designer`, tre agenti che non si vedono | refactoring-ui; web-typography e microinteractions solo per un dubbio; ios-hig-design nei casi sotto | tre bozze; poi `docs/ux/<nome>.md` |
| 5 | costruttore, che finisce anche aspetto, parole e interazione | `frontend-engineer` | refactoring-ui → web-typography → microinteractions | codice, test, foto |
| 6 | controllori | `interface-reviewer`, e `art-director` accanto agli esempi | le venti leggi → steve-jobs-design-review; hillclimb la leggi tu, che guidi i giri | `docs/ux/leggi/<slug>-<Tn>.md` |

I file dei passi 1–3 stanno in `docs/ux/studio/<nome>/`. 1 e 2 lavorano insieme e **non si leggono**: dove non vanno d'accordo c'è una domanda da fare.
Anche i tre progettisti lavorano insieme e non si leggono. Gli altri sono in fila, e scrive uno solo alla volta (`staffetta.md`). Agli agenti passa `model: "opus"`. Gli agenti in sola lettura ti danno il rapporto, tu lo salvi com'è. Un passo riprende dal file lasciato dal precedente.

**Quando servono le altre**: `ios-hig-design` solo per app iPhone o iPad, e lì viene per prima. `top-design` guida l'aspetto solo per siti vetrina e pagine di presentazione;
in un programma di lavoro il progettista ne prende il momento che resta impresso; profondità, vetro e movimento li dà `materia.md`. Una guida non usata si dichiara con il motivo.

## 1 e 2. Visita e lavoro

Al visitatore dai: indirizzo, accesso di prova, chi deve fingere di essere, i due o tre lavori da finire. Non il codice, non i documenti, non che cosa pensi.
All'analista dai: la richiesta con le parole dell'utente, la pagina e la cartella del progetto. Trova lui PRD, decisioni, regole, rotte, dati.
Per una pagina che non c'è ancora il visitatore usa ciò che la persona usa oggi al suo posto, se si può aprire; altrimenti si salta, e lo dici.
Se l'analista trova un lavoro principale che il visitatore non ha provato, una seconda visita breve solo su quello.

## 3. Le domande

Le fai tu: un agente non può parlare con l'utente. Metti accanto i due rapporti e segna: d'accordo, in contrasto, mancante. Poi chiedi solo ciò che

- cambierebbe il disegno, e
- né la pagina, né il codice, né i documenti sanno dire: che cosa guarda per primo, quale decisione prende lì, che cosa lo fa arrabbiare, che cosa non apre mai.

Da tre a sette, tutte insieme (con AskUserQuestion, se c'è, quattro per volta), con parole semplici; ciascuna con la risposta che consigli e che cosa cambia se è un'altra. Mai «ti piace?», mai una domanda di cui hai già la risposta.
Insieme alle domande chiedi **gli esempi**: tre–cinque schermate o siti che gli piacciono, e che cosa di ciascuno; uno che non sopporta. E **il livello** (`materia.md`): quieto, vivo o scena, mostrati con la stessa pagina. Non scriverlo tu al posto suo. Salvali in `docs/ux/studio/<nome>/esempi/`.
Se non ne ha, cercane tu sei dello stesso genere di programma, pubblici, mostrali e fagli dire sì o no. Senza nessun esempio si va avanti lo stesso, e lo dici.
**Fermati e aspetta.** Scrivi le risposte con le sue parole; ciò che resta senza risposta è un'ipotesi, con che cosa la smentirebbe.
Chiudi con: la promessa della pagina in una frase, e il numero che dirà se è riuscita, misurato oggi.
Con «fai tu» fai lo stesso le domande, una volta: servono a capire, non a chiedere permesso. Se non risponde, segui le risposte consigliate e dillo.

## 4. Il disegno

Prima `art-director`: dagli esempi prende qualità, non pagine, e scrive l'idea in una frase. Se non c'è nessuno stile scritto propone anche la direzione (`direzione.md`).

Poi le bozze. Partono dal lavoro, mai dalle sezioni di oggi. A ciascuno dei tre progettisti dai gli stessi materiali e gli stessi dati, e una domanda diversa da mettere per prima, presa dalle risposte.
Tre bozze che cambiano che cosa viene prima e dove si incontrano le risposte; prima in grigio, poi con lo stile del progetto. Se lo stile non c'è ancora cambiano anche **nel carattere**: una calma come gli esempi; una che nasce dal segno del mestiere; una **libera**, a cui dai risposte ed esempi ma non `4-esempi.md` (se lavora un agente solo, la conosce già: la bozza libera parte allora da un'idea diversa da quella scritta). Con la stessa idea in mano le bozze escono con lo stesso scheletro, e resta da scegliere solo l'ordine dei blocchi. Almeno una delle tre è al livello «vivo» o «scena», anche se l'utente non ne ha parlato, a meno che l'abbia escluso.
Due bozze che si somigliano a colpo d'occhio valgono una: se ne rifà una prima di mostrarle;
telefono e computer. Per ognuna: a quale risposta dell'utente o problema della visita serve ogni parte, e dove è finito ciò che c'era.
Mostra le foto delle tre bozze con la raccomandazione di `art-director`. **Sceglie l'utente, prima del codice**, e può mescolare («la tabella della prima»); anche con «fai tu», se è presente. Il sì va in `docs/ux/<nome>.md` (`ux-crea.md`), con la bozza scelta e ciò che ha detto.

Scrivi lì anche ciò che si prende dalle altre bozze e il punto più debole della scelta: li mette e lo corregge il costruttore, che riceve tutto insieme. Una fila di specialisti sulla bozza, provata, ha dato la stessa pagina in quasi il doppio del tempo: entrano dopo, sui difetti trovati.
Poi il lavoro torna nel loop: `to-tickets` porta i criteri in `EXIT.md`, `implementa` li realizza. `validate` ferma un piano con lo studio ma senza le risposte.

## 5. La costruzione

La bozza scelta, le parole esatte e gli stati sono decisi: chi costruisce non li cambia, segnala. Se il progetto non ha ancora uno stile, i token nascono qui con i nomi di `design-system.md`, «Creare». Ogni comando è provato premendolo.

## 6. Il controllo

Esito con prova per **tutte e venti** le leggi di `ux.md`, in `docs/ux/leggi/<slug>-<Tn>.md`:

```markdown
# Leggi: <slug> <Tn>
Commit: <sha>
| # | Esito | Prova |
|---|---|---|
| 1 | rispettata | visto: dashboard-360.png, nessun testo fuori margine |
| 15 | non applicabile | nessun lavoro a passi in questa pagina |
| 16 | violata, senza danno | visto: la voce più usata è quinta; si trova lo stesso |
```

Esiti ammessi: `rispettata`, `non applicabile`, `violata, senza danno`, `violata, danno`. La prova dice misurato, visto o provato, e dove.
**`harness/run verify` non parte** se il file manca, se una legge non ha esito o prova, se il codice è cambiato dopo, o con una sola `violata, danno`.
Dopo una correzione si riguardano le leggi che la correzione può aver toccato, e si aggiornano le loro prove e il commit; le altre restano.
Poi il giudizio severo: la pagina fa bene la sua cosa sola? che cosa toglieresti? I tagli sono proposte, decide l'utente.
I rilievi vanno ai padroni, in staffetta (`staffetta.md`, «Correggere»).
Se non basta, leggi «Climb» e «Judging» in `.claude/ux/hillclimb/GUIDE.md`: una correzione alla volta, foto, `--blind` con la versione di prima, si tiene solo ciò che vince. Tre giri al massimo.

## 7. La campione

Quando l'utente approva la pagina costruita, scrivi `docs/ux/campione.md`:

```markdown
# Campione
Stato: approvata il <gg/mm/aaaa>, con le parole «…»
Pagina: <rotta> · Commit: <sha> · Foto: docs/ux/foto/campione-360.png, campione-1440.png
Che cosa la rende giusta: <tre righe che si possono vedere>
Che cosa le altre pagine ripetono: <testata, griglia, tabella, stati, tono delle parole>
Che cosa vale solo qui: <il momento suo, che altrove sarebbe una copia>
```

Poi `visual-designer` ne ricava token, misure e componenti in `DESIGN.md` (`design-system.md`), e si scrivono le lezioni (`staffetta.md`). Da qui in avanti la squadra è corta.
