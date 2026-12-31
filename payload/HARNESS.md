# Harness

Contratto operativo del progetto. `CLAUDE.md` e `AGENTS.md` portano le regole corte.

## Ruoli

- **Planner** (Claude Code, o Codex in Plan mode): intent, censimento, mappa, ticket. Non scrive prodotto.
- **Claude Code**: un ticket alla volta, una slice verticale, un commit convenzionale con `(<slug> T-n)` in fondo al soggetto.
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
| `DESIGN.md` e i token | design system, se lo crea l'harness (`project-design-system`); `node harness/design-check.mjs` ne misura i contrasti |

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

## Cosa parte da solo

| Momento | Script in `harness/` | Effetto |
|---|---|---|
| Prima di Grep, Glob, Read, Bash | `graph-first-hook.mjs` | una query a Graphify, o `harness/run locate`, prima di leggere codice. Documenti e configurazione sono liberi |
| Prima di Bash, Edit, Write, Agent | `guard-hook.mjs` | nega `--no-verify`, test spenti, migration gia' committate, credenziali e, con `tenantColumn`, tabelle senza isolamento, `rm -r` del progetto o della cartella personale; chiede conferma, anche in bypass, per push, deploy, pubblicazioni, comandi che perdono lavoro o dati (`danger.mjs`) e modifiche ai controlli dell'harness |
| Prima di ogni commit | `commit-gate.mjs` | le stesse regole sul diff in stage, chiunque l'abbia scritto: credenziali, `.env`, test spenti, lint indebolito, migration in `main` |
| Dopo Bash, Edit e Write | `refresh-graphs.sh` | se il codice è cambiato aggiorna Graphify in sottofondo, anche prima del commit; dopo un commit aggiorna anche il grafo di rischio |
| Ticket con PASS | `verify.mjs` | aspetta che il grafo sia al codice del ticket e lo dice |
| Rilievo di Codex o FAIL del verifier | `errors.mjs` | salva l'errore; resta anche dopo la correzione e senza il worktree. Finché un errore corretto non ha una lezione, lo ricordano PASS, `resume` e `status` |
| Messaggio dell'utente | `correction-hook.mjs` | riconosce una correzione e chiede una proposta di miglioramento a fine lavoro; non conserva il testo |
| Fine turno | `stop-gates.mjs`, `codex-stop-gate.mjs` | typecheck TypeScript e controlli del progetto (`checks`) sui file toccati, righe decisive con prova, review Codex solo se il codice è cambiato dall'ultima approvata; a review finita salva l'esito e chiude i processi Codex senza lavoro in corso |
| Fine turno, con un lavoro aperto | `work.mjs` | rimanda Claude al ticket successivo finché ognuno ha commit, PASS e review; lo fermano Esc, «fermati», una tua decisione che blocca tutto o tre richiami senza progressi |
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
| `harness/run errors [parola o file]` | errori già trovati da Codex e dal verifier, aperti e corretti; `fix <id> <sha>` registra la correzione. `next` mostra quelli dei file della slice, con la loro lezione |
| `harness/run errors lesson <id>` | che cosa insegna un errore corretto: quando può ripetersi, che cosa fare, quale prova lo dimostra, se vale solo qui o ovunque. `--none` se non insegna nulla, `--same <id>` se è già successo. `errors lessons` le elenca |
| `harness/run commit-gate` | il controllo del pre-commit, da aggiungere al tuo se ne hai già uno |
| `harness/run locate "<parole>"` | da dove partire quando la richiesta non nomina file o funzioni: file probabili, simboli, chi li usa, test |
| `harness/run stack` | linguaggi, parti e comandi riconosciuti |
| `harness/run instructions` | riscrive la sezione del progetto in `CLAUDE.md` e `AGENTS.md` |
| `harness/run propose` | miglioramenti proposti: `list`, `show`, `try`, `approve`, `reject`, `rollback`, `stale`. `try <id>` esegue lo stesso compito con e senza la modifica, tre volte ciascuno, in copie usa e getta: consuma quota. Se migliora, ripete anche i casi delle modifiche già approvate: se ne rompe uno non si approva. Senza un miglioramento dimostrato resta il testo di prima |
| `harness/run retry <slug> <Tn>` | dopo due FAIL di fila un agente nuovo rifà il ticket da prima; decidono test e verifier, senza PASS torna la soluzione di prima. Esperimento su 5 ticket (`freshRetry`): `--results` lo confronta con il metodo solito, `--restore` annulla un tentativo interrotto |
| `harness/run evals` | prova le istruzioni con i modelli: consuma quota |

## Limiti

- `locate` dà il punto di partenza, non l'elenco dei file da cambiare; confronta parole, non significati: con i termini del codice trova molto di più.
- Le guardie leggono il testo del comando: valori calcolati a runtime e script Python o Node restano fuori. I file scritti così li ferma il controllo al commit; un `rm` o un deploy lanciato da uno script o via `ssh` no.
- Deploy e pubblicazioni si riconoscono da un elenco di strumenti: uno che non c'è passa senza conferma.
- Una chiave pubblica per natura (web Firebase, anon Supabase) si dichiara con `harness-allow-secret: <motivo>` sulla riga sopra.
- Un errore interno di un gate di fine turno lascia passare il turno e finisce in `.git/harness-blocks.log`.
- Il controllo di fine turno copre TypeScript da solo e ogni altro linguaggio con `checks`; blocca soltanto se l'errore nomina un file toccato.
- Il verifier riconosce Node, Jest, Vitest, Playwright, Bun, Deno, pytest, unittest, Go, Cargo, Maven, Gradle, .NET, RSpec, Minitest, PHPUnit, Pest, ExUnit, Dart, Flutter, Swift e CTest. Un altro si dichiara in `testRunners`, altrimenti il ticket resta `NOT CHECKED`.
- `go test` vale solo con `-v` e Gradle solo con `--console=plain`: senza, i test non eseguiti non si vedono. Gradle non mostra i test disattivati nemmeno così.
- `tenantColumn` controlla solo migration SQL per PostgreSQL.
