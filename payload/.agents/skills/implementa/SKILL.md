---
name: implementa
description: Implement a planned effort of this project. Use when the user says "implementa", "avvia implementazione", "wayfinder N", "slice <slug>", "implementa il prossimo ticket della slice <slug>", "riprendi il lavoro", "continua il ticket", "ticket T1" or asks to build what Wayfinder or plan mode produced, whether Codex or Claude planned it.
---

# Implementa

Un effort pianificato vive in un solo posto: `docs/slices/<slug>/`, con una riga
numerata in `docs/slices/INDEX.md` (`docs/agents/issue-tracker.md`). Chiunque lo
abbia pianificato, lo implementa Claude con il loop di `CLAUDE.md`.

## Avvio condiviso

Nel checkout wt/<slug> controlla `harness/run status <N|slug>`. Se un altro
coordinatore o verifier è attivo attendi. Una richiesta di sola pianificazione
finisce con il piano. Da Codex, dopo la riconciliazione, fai partire Claude con
`harness/run start <N|slug>`, con `--all` solo per l'intero piano richiesto.
Se è richiesto un ticket preciso avvia il coordinatore solo se il passo operativo
coincide. Se non coincide riporta la dipendenza o la verifica ancora aperta.
Claude Code aperto direttamente continua qui con il loop normale.

Se HARNESS_RUN_TICKET è impostato sei il worker del coordinatore già attivo.
Rispetta HARNESS_RUN_SLUG e il solo ticket assegnato. In REVIEWING con PASS valido
verifica cosa manca della review prima di agire. Non ripetere il verifier.
Fermati su BLOCK, prove mancanti, permessi insufficienti o una decisione che
manca: riportala, `harness/run work ask` qui non funziona. Dopo la review e
le verifiche registra `harness/run checkpoint COMPLETED <Tn>` e restituisci
il controllo. Non lanciare harness/run start, altri ticket o la chiusura della slice.

## Ripresa di un lavoro avviato

Su ripresa, anche dopo compact, esegui `harness/run resume [slug]` prima di
scegliere un ticket. Controlla Engram, Graphify, RESUME.md se presente, mappa,
perimetro ed EXIT. Se il ramo è ambiguo cerca il checkout già aperto, senza
cambiarlo. Chiedi lo slug solo se rimangono più possibilità.
- Diff incompleto nel ticket: confronta staged, non staged e nuovi file col
  piano. Riparti dal test o passo mancante. Non toccare modifiche estranee.
- Commit già presente: controlla il verifier sull'ultima revisione del ticket,
  poi lo stato della review secondo REVIEW.md. Riprendi solo il passaggio mancante.
- Piano parziale: torna alla decisione aperta. Mai rifare il grill già risolto.
- Solo dopo la riconciliazione usa il candidato di harness/run next. Salta la
  creazione del ramo se esiste. Non ripetere una review sullo stesso commit.

## 1. Trova l'effort e il ticket

```bash
harness/run next <N|slug>
```

- «wayfinder 2» = riga 2 di `INDEX.md`. La ricerca per slug funziona anche senza riga. Per harness/run start serve la riga.
- Exit 3 «Mappa non pronta»: ci sono decisioni aperte. Non implementare: porta
  le decisioni all'utente e chiudile con il grill.
- Se l'utente nomina un ticket (`T3`), usa quello, purché i suoi bloccanti siano
  fatti; altrimenti il «Prossimo» di `harness/run next`.
- Apri il lavoro con `harness/run work start <N|slug>`: vale per tutti i ticket.
  Se l'utente ne nomina alcuni aggiungili in coda (`start <slug> T3 T4`).
  Un commit per ticket.

### Non fermarti a metà

Finito un ticket passa al successivo, senza chiedere «Passo a T4?». Il controllo
di fine turno ti rimanda al lavoro finché ogni ticket ha commit, PASS e review.

- Una scelta che spetta all'utente: `harness/run work ask "<domanda>" [Tn]`, con
  un esempio e la tua proposta, poi prosegui con ciò che non ne dipende. Le
  domande si riportano insieme quando non resta altro da fare.
- Push, merge, deploy e permessi negati seguono le regole di sempre: registrali
  come domanda, non aggirarli.
- Un lavoro lungo lanciato in background: chiudi pure il turno, riprendi al suo esito.
- L'utente ti ferma: `harness/run work stop`, con RESUME.md aggiornato.
- Un difetto di testo o aspetto già corretto dopo un FAIL e che non richiede un
  secondo verifier: `harness/run work done <Tn> "<motivo e prova>"`.
- Un lavoro di più passi fuori da una slice: `harness/run work steps "<passo>" …`,
  poi `done <n> "<prova>"` per ciascuno.

## 2. Prepara la sessione

- Implementa su un ramo da `main`, non in un worktree: nel
  checkout principale `git switch -c wt/<slug> main` (o `git switch wt/<slug>` se
  esiste); se la slice ha già un worktree, lavora lì. A fine slice ricorda
  all'utente `git switch main` prima di ogni deploy.
- `mem_current_project`, `mem_context`, `mem_search "<slug> T1"`.
- Leggi `intent.md` (il problema dell'utente), `MAP.md` (Tipo, Cosa esiste
  oggi, Rischi), il ticket in `TICKETS.md`, `FILES.md` ed `EXIT.md`.
- Un prompt a un subagent (o a Codex) si scrive nel formato `<task>` della skill
  `inquadra` (sezione 6), tagliato sul ticket.

## Selezione skill

`harness/run next` dice per il tipo del ticket agente, skill, guide e prova. Il codice lo scrivi tu in questa sessione, con le regole
di `.claude/agents/<agente>.md`; un subagent di quel tipo solo se il ticket attraversa due aree del prodotto. Leggi le guide nominate. Con più tipi o senza tipo esegui `harness/run skills` con i soli percorsi del ticket e
i tag pertinenti (bug, endpoint, db, security, ui, motion, audit, react-perf,
architecture). Carica con Skill le competenze pertinenti ancora mancanti,
consulta le sezioni indicate in docs/harness/CONTINUITA.md e verifica
il risultato contro EXIT. Un precaricamento non è una prova.

## 3. Prima del codice: interroga il piano

Rispondi in tre righe, nella risposta all'utente, prima di toccare file:
cosa può rompere questo ticket, il passo più rischioso, e se `FILES.md` ed
`EXIT.md` bastano. Se manca una
decisione dell'utente, ferma solo questo ticket: riga `In attesa: <domanda>` nella sua sezione di `TICKETS.md`, committata, e
`harness/run work ask "<domanda>" <Tn>`; poi prendi un altro ticket. Con la risposta: una riga in «Decisioni prese» di `MAP.md` e via «In attesa». La
risposta va anche nel corpo del commit di codice come riga `Rischio: …`:
`harness/run risk` fallisce senza.

Ticket `dati` o `api`: la sua scheda in `MAP.md` (skill `to-tickets`, punto 4) dev'essere completa prima del codice; se manca, scrivila
e committala. `harness/run verify` non parte senza.

## 4. Per tipo

- **regressione**: primo commit `test(...)` con il test rosso che riproduce il
  difetto, tag `(<slug> T1)`, e la prova che fallisce per il motivo atteso. Poi
  il `fix(...)` senza modificare quel test: `harness/run risk` lo controlla, e rifiuta un `difetto` senza quel primo commit. Se un test non è
  possibile, in `EXIT.md`: `Senza rosso <Tn>: <motivo>`.
- **riordino** (`Tipo: riordino`): primo commit `test(...)` con i risultati di oggi, verdi; poi `refactor(...)` senza toccare quei test:
  `harness/run risk` lo controlla. Se i test c'erano già, nel corpo `Già fissati da: <file>`. Un risultato che sembra sbagliato resta com'è e diventa `harness/run work ask`.
- **sostituzione**: nello stesso effort sparisce il modulo vecchio; nessuna
  implementazione parallela.
- **estensione** / **nuovo**: slice verticale, pattern della zona.

## 5. Loop

Su wt/<slug> registra i cambi di fase con `harness/run checkpoint <fase> <Tn>`.
Usa IMPLEMENTING, TESTING, VERIFYING e REVIEWING. In pausa o su un errore
aggiorna la fase e conserva il prossimo passo in RESUME.md se consentito.
Per livello sensitive o deep leggi docs/harness/SECURITY.md.
In Codex usa le skill disponibili nel registro locale e la guida comune.

1. Graphify prima di leggere codice; implementa la slice; fai passare il comando
   del ticket e incolla l'output vero.
2. UI: `harness/run look <pagine> --name prima` prima di toccare il codice. Finito il codice, per ogni ticket: semplifica una volta;
   commit convenzionale con `(<slug> T1)` in fondo al soggetto, solo i path del ticket (`git add -- <file nuovi>`, poi `git commit -F - -- <path>`).
3. Subito dopo il commit del codice, prima di ogni altro commit: `harness/run risk`. Misura l'ultimo commit: file fuori da `FILES.md`,
   test rosso toccato, funzioni senza test. Correggi o motiva. Una correzione è un commit nuovo: dopo, `harness/run risk <commit prima del ticket>`
   misura tutto il ticket, non solo l'ultimo pezzo.
4. UI, dopo il commit: `harness/run look <pagine> --against prima --ticket "<slug> <Tn>"`. Un criterio `<nome>/P1` di `EXIT.md` si percorre con `--journey` e finisce
   con `{"photo":"<nome>-p1"}`. Apri le foto, poi `interface-reviewer`, al massimo tre giri; salva la sua tabella delle venti leggi UX in
   `docs/ux/leggi/<slug>-<Tn>.md` e committala (`docs: leggi UX (<slug> Tn)`). Dopo una correzione al codice ripeti le foto; il revisore riguarda le leggi toccate e aggiorna
   prove e commit. Senza foto, senza un esito per ogni legge o con una violazione che fa danno il PASS non parte.
5. Esegui `harness/run verify <slug> <Tn>` sul commit. Aggiungi `--security`
   per rischi non visibili dai percorsi. Richiede verifica Sonnet anche per
   Codex. FAIL o NOT CHECKED lasciano il ticket aperto. Non registrare PASS a mano.
   Al secondo FAIL di fila non insistere: `harness/run retry <slug> <Tn>` in background, senza toccare
   file finché non finisce. Se rifiuta di partire, dice perché: segui quella riga. Senza PASS torna la
   soluzione di prima e gli errori rimasti vanno all'utente.
6. Una review Codex secondo `REVIEW.md` per lavoro Claude, prima del ticket
   successivo: `harness/run review --commit <sha>` (può durare minuti: timeout
   lungo o background). Mai autoreview. Una sola remediation, in un commit nuovo
   `fix: … (<slug> T1)`, mai `--amend`, e di nuovo `harness/run verify`. Il `fix` di un ticket `dati` o `api` dice nel corpo anche
   `Causa: accessi | numeri | stati | insieme | altro`: `harness/run metrics` le conta. Poi
   `harness/run errors fix <id> <sha>` per ogni rilievo salvato e corretto,
   `harness/run errors dismiss <id> '<motivo>'` per quello che il codice smentisce (il motivo arriva all'utente) e
   `harness/run errors lesson <id>` per ogni errore corretto, anche del verifier. Salva solo il contesto durevole in Engram.
7. Registra COMPLETED solo a verifiche e review concluse. Fuori dal coordinatore, dopo l'ultimo ticket
   esegui `harness/run intent <slug>`: un verifier separato rilegge le parole dell'utente e dice, punto
   per punto, se «Esito voluto» è risolto. Un punto aperto che sta nel piano si corregge e si riprova; uno
   che chiede una scelta va all'utente con `harness/run work ask "<domanda>" intent`. Se l'utente lo
   accetta così: `harness/run work done intent "<sue parole>"`. Riporta l'esito di ogni punto, poi
   aggiorna lo stato in MAP.md e INDEX.md.

## Non fare

- Non pianificare durante l'implementazione: una decisione mancante va all'utente e ferma solo il suo ticket (punto 3).
- Non allargare il diff oltre `FILES.md` senza aggiornarlo; se te ne accorgi dopo, in un commit nuovo.
- Push, merge in `main` e deploy solo con il sì dell'utente (la guardia chiede). Prima del primo deploy per persone vere manca
  `docs/project/LANCIO.md`: proponi il controllo di `inquadra`, guida `lancio.md`.
