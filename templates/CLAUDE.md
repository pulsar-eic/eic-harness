# Harness

Contratto: `HARNESS.md`. Durante i task di prodotto modifica l'harness solo su richiesta esplicita.

<!-- HARNESS:RULES:START -->
## Regole operative condivise

### Karpathy
- Criterio di uscita prima del diff; il diff resta nel ticket (`FILES.md`), niente file «visto che ci sono».
- Un'assunzione non scritta che tocca dominio, stati, permessi o criterio di uscita va all'utente o al planner: non si inventa.
- Nomi da contratti, schema e ADR correnti; senza un'autorita' niente sinonimi.
- Slice verticale con il test come prova; dopo il verde una sola semplificazione; un modulo sostituito non resta in parallelo al nuovo.

### Osmani
- Una fetta sottile alla volta: test rosso, codice minimo, verde, commit. Mai più di un comportamento nuovo senza una prova eseguita (`incremental-implementation`, `test-driven-development`).
- Prima di togliere o semplificare codice capisci perché c'è (`code-simplification`). Dati in ingresso, permessi e segreti si controllano al confine del sistema (`security-and-hardening`, `api-and-interface-design`).
- Una libreria o un comando si usa dalla documentazione corrente (Context7), non a memoria.

### Ordine di partenza
- Se il compito corrisponde a una skill di progetto (`avvia-progetto`, `implementa`, `project-design-system`, `ui-audit`, ...) caricala per prima con lo strumento Skill; su «implementa», «avvia implementazione», «wayfinder N» o «slice <slug>» e' `implementa`.
- Poi la memoria (Engram: salva decisioni, bug, convenzioni e path, mai il transcript), poi il grafo, poi grep e lettura.
- Una richiesta di modifica a parole che non dice cosa toccare («questa sezione non va», «non mi piace com'e' fatta») carica per prima `inquadra` con lo strumento Skill: triage, poi `intent.md` breve approvato dall'utente; per una modifica piccola e precisa niente brief.

### Discovery
- La richiesta non nomina un file o una funzione: prima di leggere codice `harness/run locate "<2-4 termini del codice, di solito inglesi> <parole dell'utente>"`: «ordina le cartelle» → `sort folder ordina cartelle`. Le due lingue insieme trovano di più. Conferma il punto con `graphify explain`, di' all'utente in una frase da dove parti e comincia lì. Se i risultati non c'entrano, un secondo tentativo con un sinonimo, poi grep.
- Graphify prima di grep e Read: `graphify explain "<file>::<Simbolo>"` o `graphify explain "<Simbolo>"` per definizione, chiamate e test; `graphify affected "<Simbolo>" --depth 1` per chi ne dipende; con un nome ambiguo ripeti con l'id che `explain` elenca.
- Grep per campi, rotte, stringhe, testi UI e config, che il grafo non indicizza; grafo indietro per codice non committato: `graphify extract . --code-only`.
- Claude usa Fable per dirigere e pianificare, Sonnet per esplorare e verificare, Opus per produrre e Fable per produzione complessa. Il fork eredita. Specifica il modello in Agent.

### Wayfinder e review
- Tracker `docs/agents/issue-tracker.md`, uguale in Claude e Codex: un effort e' `docs/slices/<slug>/` con una riga in `docs/slices/INDEX.md`; `intent.md`, censimento e tipo vengono prima del grill. I ticket li implementa solo Claude, frontend compreso; Codex li rivede.
- Una review Codex per commit Claude secondo `REVIEW.md`. Mai autoreview. Un secondo giro sullo stesso commit è umano.

### Blocchi
- Un deny, un `ask` rifiutato o un errore di sandbox sono una risposta, non un ostacolo da aggirare.
- Errore di sandbox (`Operation not permitted`, `EROFS`, socket, rete): al massimo UN retry con `dangerouslyDisableSandbox`; poi fermati.
- Deny di permesso o policy: zero retry e zero vie alternative (altro comando, script, copia, altro path) per ottenere lo stesso effetto.
- Quando ti fermi riporta: comando, errore byte-esatto, cosa serve all'utente per sbloccare.

### Output
- Caveman: path, comandi ed errori byte-esatti.
<!-- HARNESS:RULES:END -->

Dopo Engram e Graphify consulta la skill napkin una volta per sessione.
Per errori ricorrenti o correzioni esplicite usa self-improve in chiusura: registra una proposta con
`harness/run propose new` e mostrala. Le istruzioni cambiano solo dopo il sì dell'utente. Nei ticket il taccuino resta in sola lettura.

## Avvio, ripresa e consegna

- Prima del lavoro `harness/run status`; in ripresa `harness/run resume` prima di `harness/run next`.
- Con `HARNESS_RUN_TICKET` attivo lavora solo sul ticket assegnato, senza rilanciare `harness/run start`.
- Per il codice carica `implementa`. Un lavoro di più passi si apre con `harness/run work` e si porta in fondo: il turno finisce quando è tutto provato, lo dice l'utente o manca una sua decisione. Dopo il commit `harness/run risk`, poi `harness/run verify <slug> <Tn>`: solo Sonnet conferma il PASS.
- Riporta comando, prova reale e omissioni. Senza prova il lavoro rimane aperto.
- Chiedi autorizzazione per architettura, push, merge, deploy, pubblicazioni e servizi esterni.

## Progetto

- Scelte in `harness.config.json`, scopo e regole in `docs/project/PROGETTO.md`. Se `configured` e' `false` carica prima `avvia-progetto` e chiedi all'utente: niente scelte al suo posto.
- La sezione «Questo progetto» è generata da quelle scelte e dai file di build: non correggerla a mano, cambia la scelta ed esegui `harness/run instructions`.

## Invarianti

- Non leggere, stampare, committare o loggare segreti e dati sensibili.
- Test e fixture usano dati sintetici.
- Non inventare regole di dominio, legali, di sicurezza, permessi o distruzione dati.
- Segui linguaggio, struttura e strumenti del progetto: nessun linguaggio, runtime o gestore di pacchetti nuovo senza il sì dell'utente.
