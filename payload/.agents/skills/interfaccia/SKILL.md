---
name: interfaccia
allowed-tools: Bash(harness/run look:*), Bash(harness/run scene:*), Bash(harness/run web:*)
description: The one skill for everything the user sees and touches. UX, how it works, in three paths - create ("serve una schermata per…", before any code), review ("controlla la UX", "controlla tutta la UX del progetto"), improve ("è scomoda", "non si capisce", "si sbagliano sempre"). UI, how it looks, in three paths too - audit ("controlla la UI", "controlla la grafica", "sembrano programmi diversi"), correct ("sistema i difetti grafici", "si rompe sul tablet", "esce dal riquadro"), create or redo - "migliora questa schermata", "non mi piace", "rendila più bella", "del primo mi piace…", screenshots or sites as examples, colours, fonts, spacing, motion, components. Design system - use, create or change it ("cambia il colore principale"). Use before writing or changing any user interface, and when the user corrects how something looks ("no, meno bordi").
---

# Interfaccia

Due domande diverse, in quest'ordine, ciascuna con tre strade: creare, controllare, correggere. **UX**: la persona riesce a fare ciò per cui è venuta? **UI**: ciò che
vede è chiaro, coerente e suo? Una pagina bella che non funziona si corregge prima nella UX.
Un lavoro di UX che tocca una schermata lascia l'aspetto com'è; uno di UI lascia com'è ciò che si può fare.

## Da dove partire

| L'utente dice | Leggi | Finisce con |
|---|---|---|
| una pagina nuova, da rifare, che «non piace», o un risultato che non convince | `references/staffetta.md` per sapere chi entra; la prima volta `references/squadra.md`, che chiama le altre | domande ed esempi, tre bozze da scegliere, la pagina campione; poi le altre pagine come quella |
| una schermata o un flusso che non c'è ancora | `references/ux-crea.md` | il percorso approvato, con criteri da provare. Niente codice |
| «controlla la UX», di una pagina o di tutto il progetto | `references/ux.md` | «pronta» o «non pronta», problemi in ordine di gravità. Nessuna modifica |
| «è scomoda», «non si capisce», «si sbagliano» | `references/ux-migliora.md` | un problema risolto, misurato prima e dopo |
| «migliora questa schermata», «non so cosa non va» | `references/staffetta.md` | come sopra |
| «controlla la UI», la grafica, l'aspetto; «sembrano programmi diversi» | `references/ui-controlla.md` | «pronta» o «non pronta», difetti con prova. Nessuna modifica |
| un difetto visto: «esce dal riquadro», «si rompe sul tablet», «sistema i difetti trovati» | `references/ui-correggi.md` | una causa corretta, stesse foto prima e dopo |
| un ritocco d'aspetto già deciso | `references/ui-correggi.md` | il prima e dopo |
| dà esempi, vuole uno stile, non ha idee, progetto nuovo | `references/direzione.md`, poi `references/design-system.md` | `DESIGN.md` e una pagina campione |
| «cambia il colore, il carattere, gli spazi»; «metti ordine nello stile» | `references/design-system.md` | la fonte aggiornata e due schermate guardate |
| ticket con una schermata già decisa | `references/ui.md`, sezione «Costruire» | foto del commit e PASS |
| app per iPhone o iPad | `references/iphone.md`, insieme alla guida del caso | foto del simulatore e prove fatte |
| «è piatto», «più moderno», «effetti», «vetro», «stile Apple» | `references/materia.md`, poi `references/staffetta.md` | il livello scelto dall'utente, visto in foto e in movimento |
| oggetti in 3D, una stanza, un prodotto che si vede | `references/scena-3d.md` | immagini fatte qui, guardate nella pagina |
| un componente con un comportamento suo: finestra, menu, tabella, modulo, trascinamento | `references/piattaforma.md`, insieme alla guida del caso | ciò che il browser fa già, usato prima di scrivere codice |
| animazioni, attese, errori, schermate vuote | `references/stati-e-movimento.md` | stati provati uno per uno |
| corregge un risultato: «no, meno bordi» | `references/impara.md` | la regola scritta nel progetto |

Questa è l'unica skill di interfaccia del progetto: altre skill di design installate sul computer non si caricano, se non le nomina l'utente. Darebbero ordini diversi.

Leggi solo i file che servono. Una richiesta piccola e precisa («il pulsante è storto») si fa e si guarda:
niente intervista, niente proposta.

## Regole che valgono sempre

1. **La fonte è del progetto.** `harness.config.json`, campo `designSystem`: `existing` e `created` si seguono,
   `undecided` si chiede con `avvia-progetto`, `none` vuol dire che non c'è interfaccia: se una pagina invece c'è, dillo, metti i token nel suo foglio di stile e proponi `avvia-progetto`. Leggi anche la
   sezione «Gusto» di `DESIGN.md` (o `docs/ux/gusto.md`, se il design system sta altrove) e `docs/ux/regole.json`: sono correzioni che l'utente ha già fatto una volta.
   Se non esistono, la fonte è quella scritta in `designSystem`: non crearli per un lavoro solo.
   Cerca prima un componente e un token esistenti; se mancano dillo, non farne una copia locale.
2. **Guarda, non immaginare.** Prima di giudicare o cambiare una schermata avvia l'applicazione con dati di
   prova e fotografala. Se non parte, dillo e fermati lì: dal codice non si giudica un aspetto.

   ```bash
   harness/run look http://localhost:3000/ordini --name prima
   harness/run look http://localhost:3000/ordini --against prima --ticket "ordini T1"
   ```

   Poi **apri le foto con Read**. I numeri dicono se è rotta, solo gli occhi dicono se è chiara.
   `--login` e `--journey` ripetono passi scritti in un file: `goto`, `click`, `fill`, `select`, `press`, `wait`, `photo`, `go` con
   `back`, `reload`, `offline`, `online`, `{"again":["text=Salva",150]}` (due pressioni nello stesso punto a 150 ms) e `{"scroll":0.5}` (la foto dopo è lo schermo a metà pagina). Una password è `env:NOME`, mai il valore.
   `--stress` cerca dove la pagina cede: ogni cambio di forma, dati difficili, attesa, vuoto ed errore.
   Le foto sono con «riduci movimento»: un'animazione si guarda con `--motion`, in quattro fotogrammi. Se il progetto ha il tema scuro, una serie in più con `--dark --name scuro`.
   Chi esplora aggiunge `--read-only`: ferma le scritture (non quelle via WebSocket).
3. **Dati realistici e scomodi**: nomi lunghi, un solo elemento, nessuno, trecento, un campo mancante.
   Mai dati veri. Mai cifre, recensioni o clienti inventati in una pagina che l'utente pubblicherà.
4. **Non sparisce niente in silenzio.** `look --against` elenca le parti che non ci sono più: ciascuna è
   tornata, o l'utente lo sa. Il confronto è sui nomi: ciò che hai chiuso o rinominato va solo detto nel rapporto.
   `--agreed "<parte>"` si usa solo dopo il suo sì; con «fai tu» basta l'elenco nel rapporto.
5. **Tre fermate** con la squadra intera: domande ed esempi, la scelta fra le bozze, la pagina campione finita. Con «fai tu» le domande si fanno lo stesso, una volta; negli altri casi una sola,
   l'immagine della proposta. Togliere una funzione o un dato resta sempre una proposta, anche con «fai tu». Unire doppioni, raggruppare righe uguali e chiudere
   una parte dietro una riga che la riassume non è togliere: si fa, e si dice. Errori e blocchi restano visibili anche da chiusi.
6. **Chi disegna non si giudica da solo.** A lavoro finito passa foto e richiesta all'agente
   `interface-reviewer`, che non ha visto il codice e non può cambiarlo. Chi corregge non controlla la propria correzione.
   Ogni agente legge prima la sua sezione di `docs/ux/lezioni.md`; a fine lavoro ciò che si è imparato ci torna (`staffetta.md`).
7. **Al massimo tre giri** sulla bozza e tre sul codice: foto, misure, revisore, correzione. Tieni un cambiamento solo se il giro dopo è
   migliore, altrimenti rimetti quello di prima. Dopo il terzo di' che cosa resta.
8. **Le venti leggi di `references/ux.md` si rispettano.** Ogni ticket con una schermata ha un esito con prova per ciascuna; una violazione che danneggia chi usa la pagina
   blocca il PASS. Se due leggi si contraddicono vince il lavoro della persona, e la scelta si scrive.
9. Separa sempre **misurato** (un numero), **visto** (nella foto, dove) e **dedotto** (da confermare).
   «Non trovo problemi» è una risposta valida: non inventare rilievi per sembrare utile.

Il gusto finale è dell'utente. Nelle app native le misure automatiche non ci sono: valgono le regole
(`references/iphone.md`) e le foto del simulatore, con `harness/run look --photos`.
