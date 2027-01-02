# Harness

Contratto operativo del progetto. `CLAUDE.md` e `AGENTS.md` portano le regole corte.

## Ruoli

- **Planner** (Claude Code, o Codex in Plan mode): intent, censimento, mappa, ticket. Non scrive prodotto.
- **Claude Code**: un ticket alla volta, una slice verticale, un commit convenzionale con `(<slug> T1)` in fondo al soggetto.
- **Verifier** (`harness/run verify`): processo Claude separato, contesto pulito. Solo lui registra il PASS.
- **Codex**: una review per commit, secondo `REVIEW.md`. Il secondo giudizio e' umano.

## Scelte del progetto

L'harness porta il metodo, non le scelte. Al primo avvio la skill `avvia-progetto` chiede che cosa si
costruisce, il design system, le lingue, la tecnologia e le regole da non violare.

| File | Contenuto |
|---|---|
| `harness.config.json` | scelte lette anche dalle guardie e dal verifier |
| «Questo progetto» in `CLAUDE.md` e `AGENTS.md` | generata da `harness/run instructions`; l'avvio della sessione segnala quando non descrive più il progetto |
| `docs/project/PROGETTO.md` | scopo, utenti, tecnologia, regole |
| `DESIGN.md` e i token | design system, se lo crea l'harness (`interfaccia`), con la sezione «Gusto»: ciò che hai approvato, scartato e corretto; `node harness/design-check.mjs` misura i contrasti |
| `docs/ux/<nome>.md` | un percorso approvato prima del codice, con i criteri `P1`, `P2`…: passano in `EXIT.md` come `<nome>/P1 (T2)` |
| `docs/ux/studio/<nome>/` | che cosa hanno capito visitatore e analista, e le tue risposte: il disegno parte da lì |
| `docs/ux/leggi/<slug>-<Tn>.md` | l'esito delle venti leggi della UX per quel ticket, con la prova di ciascuna |
| `docs/ux/revisione-ux.md`, `docs/ux/revisione-ui.md` | l'ultima revisione di come funziona e di come si presenta: difetti con prova, e quali sono stati corretti |
| `docs/ux/lezioni.md` | che cosa ogni mestiere ha imparato qui; `harness/run look` riconosce un difetto già corretto che torna e chiede di scriverne la lezione |
| `docs/ux/regole.json` | le tue correzioni che si possono misurare: `harness/run look` le controlla a ogni foto |

Il profilo (`gestionale`, `app-mobile`, `sito`, `api`, `documenti-ai`, anche più di uno) decide i tipi di
ticket, le prove richieste e le skill visibili: `harness/profiles.json`. Il tipo di un ticket decide chi lo
produce, con quali skill e quale prova: `harness/ticket-types.json`.

La verifica di sicurezza, doppia, vale per dati personali, permessi, isolamento, accessi, soldi, file
caricati e migration, riconosciuti dai nomi, dalle righe cambiate o da `Tipo: dati`. Dove i nomi non lo
dicono aggiungi `sensitivePaths` in `harness.config.json`.

Ogni scelta si cambia dopo, su richiesta: «cambia il colore principale», «i testi ora sono in inglese».

## Loop

1. `inquadra` trasforma una richiesta vaga in `intent.md`, una schermata che approvi insieme ai ticket; `ricognizione` censisce cio' che esiste.
2. `wayfinder` chiude le decisioni; `to-tickets` scrive `TICKETS.md`, `FILES.md`, `EXIT.md` e chiede un solo sì. Riga in `docs/slices/INDEX.md`.
3. `implementa`: `harness/run next <N|slug>`, test rosso, codice, verde, una semplificazione, commit.
4. `harness/run risk`: file fuori da `FILES.md` e funzioni senza test. Il corpo del commit ha la riga `Rischio:`.
5. `harness/run verify <slug> <Tn>`, poi `harness/run review --commit <sha>`.
6. Ticket successivo, senza chiedere, finché il lavoro aperto (`harness/run work`) è finito.
7. `harness/run intent <slug>`: un verifier separato rilegge `intent.md` e dice, punto per punto, che cosa è risolto.

Una richiesta larga («voglio fare un'app», «è lenta», «il codice è un pasticcio») parte da una tabella, `strade.md` di `inquadra`: che cosa viene prima e quale numero lo
dimostra. «Siamo pronti per andare online?» apre `lancio.md`: undici prove sull'insieme, con l'esito in `docs/project/LANCIO.md`.

## La squadra delle schermate

Per la prima pagina importante `interfaccia` chiama la squadra intera, in quest'ordine: `ux-visitor` la usa come la useresti tu; `ux-analyst` legge
requisiti, codice e dati; la sessione ti fa poche domande e ti chiede gli esempi; `art-director` scrive l'idea; tre `ux-designer` disegnano senza vedersi e scegli tu; `frontend-engineer`
costruisce e rifinisce; `interface-reviewer` dà un esito alle venti leggi e `art-director` confronta con gli esempi. Ognuno legge solo le sue fra le dieci guide di Wondel.ai in `.claude/ux/`. Procedura: `.claude/skills/interfaccia/references/squadra.md`.

La pagina approvata è la campione (`docs/ux/campione.md`): da lì in poi entrano solo gli agenti che servono (`visual-designer`, `ux-writer`, `interaction-designer` sui difetti del loro mestiere), chi corregge non controlla la propria correzione, e ogni mestiere
legge e aggiorna le sue lezioni in `docs/ux/lezioni.md`. Procedura: `staffetta.md`, accanto a `squadra.md`.

Per controllare l'aspetto senza cambiarlo («controlla la UI») lavorano in due che non si parlano: la sessione misura, `ui-auditor` guarda solo le foto. Entra nel rapporto ciò che ha una regola,
un fatto e una correzione sola. Le correzioni si fanno una causa alla volta, con le stesse foto prima e dopo. Procedure: `ui-controlla.md` e `ui-correggi.md`, accanto a `squadra.md`.

## Cosa parte da solo

| Momento | Script in `harness/` | Effetto |
|---|---|---|
| Prima di Grep, Glob, Read, Bash | `graph-first-hook.mjs` | una query a Graphify, o `harness/run locate`, prima di leggere codice. Documenti e configurazione sono liberi |
| Prima di Bash, Edit, Write, Agent | `guard-hook.mjs` | nega `--no-verify`, test spenti, migration gia' committate, credenziali e, con `tenantColumn`, tabelle senza isolamento, `rm -r` del progetto o della cartella personale; chiede conferma, anche in bypass, per push, deploy, pubblicazioni, comandi che perdono lavoro o dati (`danger.mjs`) e modifiche ai controlli dell'harness |
| Prima di ogni commit | `commit-gate.mjs` | le stesse regole sul diff in stage, chiunque l'abbia scritto: credenziali, `.env`, test spenti, lint indebolito, migration in `main` |
| Dopo Bash, Edit e Write | `refresh-graphs.sh` | se il codice è cambiato aggiorna Graphify in sottofondo, anche prima del commit; dopo un commit aggiorna anche il grafo di rischio |
| Verifica di un ticket con una schermata | `look-evidence.mjs` | senza foto del commit, con errori misurati nuovi, con foto che il verifier non ha aperto, o senza la foto di un criterio di `docs/ux/` (`<nome>-p1`), il PASS non si dà. `Senza foto <Tn>: <motivo>` in `EXIT.md` per ciò che non si vede |
| Verifica di un ticket con una schermata | `ux-laws.mjs` | il PASS non si dà se una delle venti leggi non ha esito o prova, se il codice è cambiato dopo il controllo, o se una violazione danneggia chi usa la pagina |
| Verifica di un ticket | `criteria.mjs` | un criterio di `EXIT.md` senza prova ferma il PASS, salvo `Non verificabile <id>: <motivo>` nel piano |
| Ticket con PASS | `verify.mjs` | aspetta che il grafo sia al codice del ticket e lo dice |
| Rilievo di Codex o FAIL del verifier | `errors.mjs` | salva l'errore; resta anche dopo la correzione e senza il worktree. Finché un errore corretto non ha una lezione, lo ricordano PASS, `resume` e `status` |
| Messaggio dell'utente | `correction-hook.mjs` | riconosce una correzione e chiede una proposta di miglioramento a fine lavoro; non conserva il testo |
| Fine turno | `stop-gates.mjs`, `codex-stop-gate.mjs` | typecheck TypeScript e controlli del progetto (`checks`) sui file toccati, righe decisive con prova, review Codex solo se il codice è cambiato dall'ultima approvata; a review finita salva l'esito e chiude i processi Codex senza lavoro in corso |
| Fine turno, con un lavoro aperto | `work.mjs` | rimanda Claude al ticket successivo finché ognuno ha commit, PASS, review e nessun rilievo P0-P2 aperto; alla fine dice quale review manca, quali rilievi sono stati scartati e che cosa resta senza prova; lo fermano Esc, «fermati», una tua decisione che blocca tutto o tre richiami senza progressi |
| Avvio sessione | `session-resume.mjs` | ramo, worktree, ripresa, metriche del giorno |
| Prima della compattazione | `checkpoint.mjs` | salva la fase |

Interruttori: `HARNESS_CODEX_STOP_GATE=0`, `HARNESS_TYPECHECK_GATE=0`, `HARNESS_CHECKS_GATE=0`, `HARNESS_EVIDENCE_GATE=0`, `HARNESS_WORK_GATE=0`, `HARNESS_GRAPH_REFRESH=0`.

## Comandi

| Comando | Uso |
|---|---|
| `harness/run doctor` | salute in una schermata |
| `harness/run validate` | file, hook, skill e server al loro posto |
| `harness/run mcp:check` | avvia davvero Engram e Context7 e interroga i grafi |
| `harness/run status`, `harness/run next`, `harness/run start`, `harness/run resume` | stato e avvio dei ticket |
| `harness/run risk`, `harness/run verify`, `harness/run review` | controlli di un ticket |
| `harness/run criteria <slug> [Tn]` | l'ultimo esito di ogni criterio di `EXIT.md`. `verify` li registra uno per uno e avvisa se una correzione ne rompe uno già verificato |
| `harness/run intent <slug>` | a fine slice, confronto tra `intent.md` e il risultato: usa un modello |
| `harness/run work` | lavoro aperto della sessione: `start`, `steps`, `done`, `ask`, `stop` |
| `harness/run metrics`, `harness/run watch` | misure |
| `harness/run errors [parola o file]` | errori già trovati da Codex e dal verifier, aperti e corretti; `fix <id> <sha>` registra la correzione, `dismiss <id> '<motivo>'` scarta un rilievo di Codex che il codice smentisce. `next` mostra quelli dei file della slice, con la loro lezione |
| `harness/run errors lesson <id>` | che cosa insegna un errore corretto: quando può ripetersi, che cosa fare, quale prova lo dimostra, se vale solo qui o ovunque. `--none` se non insegna nulla, `--same <id>` se è già successo. `errors lessons` le elenca |
| `harness/run commit-gate` | il controllo del pre-commit, da aggiungere al tuo se ne hai già uno |
| `harness/run locate "<parole>"` | da dove partire quando la richiesta non nomina file o funzioni: file probabili, simboli, chi li usa, test |
| `harness/run look <indirizzo>` | foto, misure e tempo di apertura delle pagine a 360 e 1440, in `.harness-look/`. `--against <foto di prima>` dice errori nuovi, errori risolti e parti sparite; `--ticket "<slug> <Tn>"` ne fa la prova del ticket; `--journey` e `--login` ripetono passi; `--read-only` ferma ciò che una pressione scriverebbe; `--stress` cerca dove la pagina cede: i due lati di ogni larghezza in cui cambia forma, nomi lunghi e importi grandi, attesa, vuoto ed errore; con più pagine dice dove la stessa cosa ha un aspetto diverso; `--blind <a> <b>` prepara due versioni per un giudice, in ordine tirato a sorte |
| `harness/run web search "<parole in inglese>"`, `harness/run web retrieve <id>` | che cosa il browser sa già fare: 197 guide di Google Chrome su componenti, moduli, accessibilità e velocità, lette dal computer senza inviare nulla; altre 19, su funzioni sperimentali, sono rifiutate se il progetto non le ha già accettate in `.mwgrc`. Solo in inglese; guida `piattaforma.md` |
| `harness/run scene <file.json>` | immagini 3D di oggetti semplici e di una stanza, con luce e ombre, fatte sul computer: `--out <cartella>`, `--quality draft` per provare. Solo con il livello «scena»; guida `scena-3d.md` |
| `harness/run stack` | linguaggi, parti e comandi riconosciuti |
| `harness/run instructions` | riscrive la sezione del progetto in `CLAUDE.md` e `AGENTS.md` |
| `harness/run propose` | miglioramenti proposti: `list`, `show`, `try`, `approve`, `reject`, `rollback`, `stale`. `try <id>` esegue lo stesso compito con e senza la modifica, tre volte ciascuno, in copie usa e getta: consuma quota. Se migliora, ripete anche i casi delle modifiche già approvate: se ne rompe uno non si approva. Senza un miglioramento dimostrato resta il testo di prima |
| `harness/run retry <slug> <Tn>` | dopo due FAIL di fila un agente nuovo rifà il ticket da prima; decidono test e verifier, senza PASS torna la soluzione di prima. Esperimento su 5 ticket (`freshRetry`): `--results` lo confronta con il metodo solito, `--restore` annulla un tentativo interrotto |
| `harness/run evals` | prova le istruzioni con i modelli: consuma quota |

## Limiti

- `locate` dà il punto di partenza, non l'elenco dei file da cambiare; confronta parole, non significati: con i termini del codice trova molto di più.
- `look` misura solo pagine web, con Chrome installato; per le app bastano le foto del simulatore (`--photos`). Non sa se l'applicazione aperta è davvero quella del commit, e non giudica il gusto. `--stress` allunga i dati già in pagina, non quelli veri, e prova attesa, vuoto ed errore solo se i dati arrivano dal browser: una pagina già pronta dal server si prova a mano.
- `web` consiglia, non controlla: nessun PASS dipende dalle guide. Con Node.js 20 non c'è, serve la 22. Le guide sono ferme alla versione installata: il supporto dei browser può essere cambiato.
- Il tempo di apertura vale su questo computer e su questo server: serve a confrontare prima e dopo, non a dire quanto aspetta un cliente.
- Il controllo prima del lancio è una guida, non un blocco: un deploy approvato parte anche senza.
- L'esito delle venti leggi lo scrive un agente: il controllo vede che c'è, che ha una prova e che parla del codice giusto; che sia vero lo controlla a campione il verifier, e per ultimo tu.
- Il permesso per `harness/run look`, `harness/run web` e `harness/run scene` vale solo mentre lavora `interfaccia`, squadra compresa: Claude ti chiede una volta se può aprire quella skill. Fuori da lì, e per un sito esterno (`--remote`), chiede ogni volta.
- `--read-only` non vede le scritture via WebSocket, né una scrittura fatta con GET o già partita da sola all'apertura della pagina. Può fermare anche una ricerca: meglio una lettura in meno che un dato cambiato.
- Le guardie leggono il testo del comando: valori calcolati a runtime e script Python o Node restano fuori. I file scritti così li ferma il controllo al commit; un `rm` o un deploy lanciato da uno script o via `ssh` no.
- Deploy e pubblicazioni si riconoscono da un elenco di strumenti: uno che non c'è passa senza conferma.
- Una chiave pubblica per natura (web Firebase, anon Supabase) si dichiara con `harness-allow-secret: <motivo>` sulla riga sopra.
- Un errore interno di un gate di fine turno lascia passare il turno e finisce in `.git/harness-blocks.log`.
- Il controllo di fine turno copre TypeScript da solo e ogni altro linguaggio con `checks`; blocca soltanto se l'errore nomina un file toccato.
- Il verifier riconosce Node, Jest, Vitest, Playwright, Bun, Deno, pytest, unittest, Go, Cargo, Maven, Gradle, .NET, RSpec, Minitest, PHPUnit, Pest, ExUnit, Dart, Flutter, Swift e CTest. Un altro si dichiara in `testRunners`, altrimenti il ticket resta `NOT CHECKED`.
- `go test` vale solo con `-v` e Gradle solo con `--console=plain`: senza, i test non eseguiti non si vedono. Gradle non mostra i test disattivati nemmeno così.
- `tenantColumn` controlla solo migration SQL per PostgreSQL: ogni tabella nuova vuole una policy che confronti la colonna con una funzione o una query, o con la sola espressione di `tenantPolicy`. Guarda la lettura (`USING`) e legge il testo, non lo dimostra, e non conosce i tipi né le colonne delle altre tabelle: una seconda policy più larga, un `OR` che apre tutto o una funzione sbagliata restano alla review. Restano alla review anche una sottoquery che non nomina l'utente (vale quanto l'isolamento della tabella che legge) e le partizioni, che interrogate direttamente non usano le policy della tabella madre, e una lettura aperta solo da una funzione del progetto (`app.is_admin()`) quando a isolare è la policy di scrittura. Le policy si scrivono una per tabella: quelle create in un ciclo con `format('… %I …')`, in una funzione o da un testo tenuto in una variabile non vengono riconosciute. Il nome di `tenantColumn` è in minuscolo.
