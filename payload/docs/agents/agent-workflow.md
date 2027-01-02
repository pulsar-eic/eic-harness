# Agent Workflow

Workflow condiviso per Codex e Claude Code. `HARNESS.md`,
`AGENTS.md` e `CLAUDE.md` definiscono le regole stabili; questo file
descrive l'esecuzione di una feature.

Wayfinder può partire da Codex o Claude Code. Per l'esecuzione dal piano pronto
Codex usa `harness/run status <N|slug>` e `harness/run start <N|slug>`.
Claude Code locale segue `implementa`. Per ripresa e limiti vedi
[Continuità](../harness/CONTINUITA.md).

## Fonti di verita'

1. Istruzioni esplicite dell'utente e decisioni approvate.
2. `docs/project/PROGETTO.md`, specifiche canoniche, ADR, schemi e regole di dominio.
3. Codice, test, migration e script correnti.
4. Istruzioni agent e skill selezionate.
5. Engram come storia di supporto, mai come stato corrente.

Il processo non usa un task database, receipt, closer o macchina a fasi.
L'evidenza vive negli artefatti di slice, nei test e nei commit.

## Avvio e ripresa

Si parte da Claude Code. Su «riprendi» controlla il contesto esistente con
`harness/run resume` e la sezione Ripresa di `implementa` per il codice.
Per piani incompleti continua dalla prima decisione aperta. Regole ed esempi in
`docs/harness/CONTINUITA.md`.

## Pianificazione

Il planner (Claude di norma, Codex in Plan mode su richiesta) non scrive
prodotto e segue `docs/agents/issue-tracker.md`:

1. esegue `mem_current_project`, `mem_context` e
   `mem_search "<slug>"`;
2. scrive `docs/slices/<slug>/intent.md` con le parole dell'utente (con la
   skill `inquadra` se la richiesta non dice cosa toccare);
3. censisce l'esistente: Engram, `graphify explain`/`affected`, slice e ADR
   della stessa area, `git log` per una regressione; esegue la skill
   `ricognizione` e scrive in `MAP.md` «Cosa esiste oggi», «Regressioni da
   proteggere» e «Domande aperte», ogni voce con `file:riga`
   (`harness/run validate` rifiuta una slice nuova senza queste sezioni);
4. propone il tipo (nuovo, estensione, sostituzione, regressione) e lo fa
   confermare;
5. apre `/wayfinder` (o, senza nebbia, scrive direttamente una slice corta),
   usando research solo sui nodi densi: ogni ticket nomina la voce di
   «Cosa esiste oggi» che estende o cambia;
6. chiude le decisioni che bloccano il build e scrive i rischi segnalati;
7. crea `MAP.md`, `TICKETS.md`, `FILES.md`, `EXIT.md` (con «Cosa può
   cambiare») e la riga in `docs/slices/INDEX.md`;
8. salva in Engram titolo, ragione e path degli artefatti.

Un ticket deve essere positivo, verticale e verificabile:

```text
## T1 - <nome>
Goal: ...
Perche': ...
Leggere: path:line ...
Modificare: ...
Creare: ...
Migration: si/no + tabella
Test che deve passare: <comando reale>
Fuori scope: ...
Bloccato da: T1, T2 | nessuno
Tipo: dati | api | web | app | documenti | difetto | riordino
```

## Implementazione Claude

Claude apre la sessione su un ticket, per esempio T1, non sulla feature intera:

1. esegue `mem_current_project`, `mem_context` e
   `mem_search "<slug> T1"`;
2. legge `TICKETS.md`, `FILES.md` ed `EXIT.md`;
3. interroga Graphify (`graphify explain`/`affected`) sui simboli del ticket
   prima di leggere il codice;
4. implementa una slice verticale con TDD e senza allargare il diff;
5. esegue il comando del ticket e registra l'esito reale;
6. dopo il verde fa una sola passata di semplificazione;
7. crea un commit convenzionale, uno per ticket, con `(<slug> T1)` in fondo
   al soggetto, e lancia `harness/run risk`: i file fuori da `FILES.md`
   entrano in `FILES.md` o escono dal diff, in un commit nuovo;
8. avvia la review unica nella stessa sessione Claude, secondo `REVIEW.md`,
   senza chiudere il turno;
9. salva esito e file toccati in Engram.

I ticket li implementa solo Claude. Codex pianifica se richiesto e rivede.

## Review

La sola review automatica e':

```text
harness/run review --commit <sha>
```

Si esegue una volta dopo il commit del ticket. Un finding si applica soltanto
se indica `file:riga` ed evidenza presente nel diff. Claude applica al massimo
una remediation, sempre in un commit nuovo `fix: … (<slug> T1)`, mai `--amend`:
il commit rivisto deve restare nella storia. Poi riesegue test e verifier.
Un finding P0, P1 o P2 tiene aperto il ticket finché non è corretto
(`harness/run errors fix <id> <sha>`) o scartato con il fatto che lo smentisce
(`harness/run errors dismiss <id> '<motivo>'`): il motivo arriva all'utente a
fine lavoro. Non si rilancia la review: il secondo
giudizio sullo stesso commit appartiene a un umano.

## Albero condiviso

Due sessioni possono lavorare nello stesso checkout. In quel caso **l'indice
git e' uno solo** e le forme abituali di commit prendono anche il lavoro
dell'altra sessione.

| Gesto | Cosa prende davvero |
| --- | --- |
| `git add -A` | anche i file dell'altra sessione |
| `git commit` senza pathspec | l'indice intero, incluso lo stage altrui |
| `git commit --amend` | il commit di un altro, se ha committato nel frattempo |
| `git stash` | la lista stash e' condivisa: il `pop` applica quella altrui |

L'unica forma sicura:

```bash
git add -- <file nuovi>            # solo se ce ne sono: Git non li conosce ancora
git commit -F - -- <path> <path>   # solo questi percorsi, indice altrui intatto
```

Regole:

- mai `git add -A`, mai `git commit` senza `--`, mai `--amend`, mai `git stash`;
- `git switch` e `git checkout <ramo>` cambiano l'albero **anche all'altra
  sessione**: non si apre un ramo in un checkout condiviso;
- niente `prettier --write` o `eslint --fix` su percorsi larghi;
- prima di committare, `git status --short` e confronto con i propri file
  attesi;
- nessuna misura di `typecheck`, lint o test descrive `main` mentre un'altra
  sessione ha lavoro a meta' nell'albero: si dichiara quello che si e' visto,
  non lo si attribuisce al ramo;
- se un commit e' gia' uscito sporco e non e' pubblicato, `git reset --soft
  HEAD^` e' l'unico reset sicuro; il commit altrui si ricrea con `git commit -C
  <hash-originale> -- <suoi-path>`, che conserva messaggio, autore e data;
- avvisare l'altra sessione con gli hash prima e dopo, e chiederle di
  verificare da se'.

## Memoria e grafo

Engram conserva soltanto decisioni approvate, cause radice, bug, convenzioni e
path utili al prossimo agente. Non conserva transcript, segreti, log o fatti
banalmente ricavabili dal codice. La policy e'
`docs/harness/MEMORY_POLICY.md`.

La regola Discovery in `AGENTS.md` e `CLAUDE.md` fissa l'ordine: Graphify, poi
righe indicate, poi grep per campi e stringhe esatte. Graphify e' l'unico grafo
di discovery. In Claude lo impone `harness/graph-first-hook.mjs`: nega
alla sessione e a ogni subagent grep, glob e letture di sorgenti finche' non
esegue una query a Graphify (qualsiasi esito), e dopo tre rifiuti apre comunque.
`Explore` e `Plan` non caricano `CLAUDE.md`, quindi per loro l'hook e' l'unica
regola che arriva.

Dopo ogni comando o modifica di Claude `harness/refresh-graphs.sh` confronta il
codice col grafo e, se e' cambiato, aggiorna Graphify in background e sotto
lucchetto, anche prima del commit. Modifiche ravvicinate fanno un solo
aggiornamento. code-review-graph segue solo i commit. Se un aggiornamento
fallisce non si ripete finche' il codice resta uguale: `harness/run doctor` dice
perche', `harness/refresh-graphs.sh` riprova. Dopo un PASS `harness/run verify`
aspetta il grafo. Se `graphify` avvisa che e' indietro, per esempio per file
cambiati fuori da Claude:

```bash
graphify extract . --code-only
```

## Arresto

Durante l'implementazione Claude non rilancia Wayfinder. Se un file assegnato
non esiste o un invariante della mappa e' falso, sospende quel ticket: riga `In attesa: <domanda>` nella sua sezione di `TICKETS.md`, al più dieci righe di fatti verificati in
`decisions/D1.md`, e `harness/run work ask` (il worker del coordinatore la riporta e si ferma) e prosegue con i ticket che non ne dipendono. Una decisione di architettura, sicurezza, soldi, permessi o
distruzione dati torna all'utente.

Il codice lo scrive la sessione, con le regole dell'agente che `harness/run next` nomina per quel tipo.
Un subagent di quel tipo e' ammesso soltanto se un ticket attraversa almeno due
bounded context. Usa lo stesso `FILES.md`; non apre review reciproche.

## Verifica e rapporto

Per il verdetto di un ticket usa `harness/run verify <slug> <Tn>` dal checkout
del commit. La verifica indipendente Sonnet vale anche quando implementa
Codex. Le verifiche di sicurezza sul ticket seguono docs/harness/SECURITY.md.
Il controllo preliminare GPT non emette il verdetto e Codex non rivede il proprio codice.

Il gate del contratto e':

```bash
harness/run validate
```

Il probe locale dei runtime e':

```bash
harness/run mcp:check
```

Il primo verifica configurazione e invarianti tracciati; il secondo avvia
Engram e Context7 e prova anche Graphify e Gentle-AI sulla macchina corrente.

I test del prodotto provengono dagli script reali del package toccato. Un agente
riporta file cambiati, comandi ed esiti, fallimenti preesistenti, omissioni e
blocchi. Non dichiara verificato cio' che non ha eseguito.

Push, merge, deployment, pubblicazione e modifiche a servizi esterni richiedono
autorizzazione esplicita dell'utente.
