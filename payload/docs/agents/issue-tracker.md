# Issue tracker

Questo è «il tracker che ti è stato fornito» per `/wayfinder` e
`to-tickets`. Vale identico in Claude Code e in Codex: chiunque pianifichi, il
risultato sta in un solo posto e lo implementa Claude.

## Il posto unico

Ogni effort è una cartella `docs/slices/<slug>/` (slug in kebab-case, italiano)
con una riga numerata in `docs/slices/INDEX.md`. «Wayfinder 2» è la riga 2.
Niente issue remote, niente file di pianificazione altrove: `RESUME.md`,
`PROGRAM.md` e simili sono ammessi solo dentro la cartella e non duplicano
decisioni che stanno in `MAP.md`.

| File | Cosa contiene | Chi lo scrive |
|---|---|---|
| `intent.md` | il problema con le parole dell'utente | utente con l'agente, PRIMA di tutto |
| `MAP.md` | la mappa Wayfinder: destinazione, esistente, tipo, decisioni, nebbia, fuori scope, rischi | planner |
| `TICKETS.md` | ticket di build `T1..Tn` con i bloccanti | planner, quando la nebbia è finita |
| `FILES.md` | perimetro del diff | planner |
| `EXIT.md` | criterio di uscita scritto prima del diff | planner |

La pianificazione si committa su `main` (solo `docs/slices/`), così ogni
sessione e ogni worktree la vede. L'implementazione parte su un ramo da `main`
(`git switch -c wt/<slug> main`, poi `claude`), non in un worktree; prima di un deploy il checkout principale torna su
`main`. Un worktree serve solo per lavorare in parallelo a un'altra sessione.

## Wayfinding operations

### 0. Intent

Prima della mappa: `intent.md` con l'utente, nelle sue parole. Se l'utente
arriva con un'idea in chat, scrivilo tu e faglielo correggere prima di andare
avanti.

Se l'idea arriva a parole senza dire cosa toccare, la skill `inquadra` fa le
verifiche iniziali e lo scrive; per una modifica piccola e precisa non serve.
Una schermata: circa 300 parole oltre a quelle dell'utente, niente percorsi di
file o codice (vanno in `MAP.md`). `harness/run validate` lo controlla.

```markdown
# Intent: <titolo>

Autore: <utente>. Data: <gg/mm/aaaa>. Origine: idea | bug | anomalia (harness/run watch) | ticket. Stato: bozza.

## Parole dell'utente
> <testuali>

## Problema
<cosa non si può fare oggi, per chi, con quale costo>

## Esito voluto
- <un risultato osservabile per punto>

## Utenti e sistemi toccati
<ruoli, moduli, superfici>

## Vincoli
<permessi, dati, soldi, mobile, tempi; cosa NON deve cambiare>

## Domande aperte
- <quello che l'autore non sa ancora, oppure «Nessuna.»>
```

Il sì dell'utente all'obiettivo e ai ticket porta `Stato: approvato il
<gg/mm/aaaa>`: su una bozza nessun ticket parte. A fine lavoro
`harness/run intent <slug>` confronta il risultato con ogni punto di «Esito
voluto»; `harness/run work` non chiude la slice senza quel confronto.

### 1. Censimento dell'esistente (prima di ogni domanda)

Il grill fa domande su decisioni, mai su fatti che si possono cercare. Prima del
primo giro, e senza chiedere nulla all'utente:

1. `mem_search` in Engram sui termini dell'intent;
2. `graphify explain`/`affected` sui simboli, rotte e moduli citati;
3. `grep -l` in `docs/slices/*/MAP.md` per slice che toccano la stessa area,
   e ADR/spec vive in `docs/`;
4. per un bug: `git log -S`/`git log -- <path>` per il commit che ha cambiato il
   comportamento.

Il risultato va in `MAP.md`, nelle sezioni della skill `ricognizione`, con
`file:riga`.

### 2. Tipo dell'effort (prima domanda del grill)

Proponi il tipo con la prova del censimento e chiedi conferma:

- **nuovo**: niente di simile esiste; grill completo.
- **estensione**: si allarga una superficie esistente; si riusano i suoi pattern.
- **sostituzione**: si rimpiazza un modulo; la mappa dice cosa si cancella e cosa
  la superficie vecchia sapeva fare (niente due implementazioni in parallelo).
- **regressione**: qualcosa funzionava; la mappa nomina il commit o la data, il
  primo ticket è un test rosso che riproduce il difetto, nessun disegno nuovo.

Se il censimento mostra che non c'è nebbia (lavoro da una sessione), non serve la
mappa a ticket di decisione: scrivi direttamente `MAP.md` corta, un `T1` in
`TICKETS.md`, `FILES.md` ed `EXIT.md`.

### 3. La mappa

`MAP.md` è la mappa Wayfinder. Le decisioni non sono issue: sono voci `D1`, `D2`…
dentro la mappa.

```markdown
# MAP — <titolo>

Written against: `<sha>` (<data>). Stato: mappa | pronta | in corso | chiusa.
Planner: Codex | Claude. Intent: `intent.md`.

## Destinazione
## Note
<skill da consultare, preferenze>
## Cosa esiste oggi
<censimento con file:riga>
## Regressioni da proteggere
## Domande aperte
## Tipo
<nuovo | estensione | sostituzione | regressione, con la prova>
## Decisioni aperte
### D1 — <titolo> (grilling | research | prototype | task; HITL | AFK)
Domanda: ...
Bloccata da: D1 | nessuna
Presa da: <runtime, data> | libera
## Decisioni prese
- **D1 — <titolo>**: <risposta in una riga> (<data>)
## Non ancora specificato
## Fuori scope
## Schede backend
<un `### T2` per ogni ticket `dati` o `api`: formato nella skill `to-tickets`, punto 4>
## Rischi segnalati
<regole in conflitto (sicurezza, dati, soldi, design system), da chiudere con l'utente prima del build>
```

- **Prendere** una decisione: scrivi `Presa da:` prima di lavorarci.
- **Chiudere**: sposta la voce in `Decisioni prese` con la risposta; i dettagli
  lunghi vanno in `docs/slices/<slug>/decisions/D1.md`, linkati.
- **Frontiera**: le `Decisioni aperte` libere con i bloccanti già presi.
- Il grill va avanti a giri nella stessa sessione finché la mappa non ha più
  decisioni aperte né nebbia. Vince sul limite di un ticket per sessione della
  skill `wayfinder`. Ogni risposta si scrive subito in `MAP.md`: una
  compattazione non la perde.

### 4. Dalla mappa ai ticket

Quando `Decisioni aperte` e `Non ancora specificato` sono vuote parte da sola
`to-tickets`: scrive `TICKETS.md` (l'ordine nel file è quello di esecuzione),
`FILES.md` ed `EXIT.md`, mostra l'elenco e chiede un solo sì.
Prima di accettare il piano, il planner risponde per iscritto in `MAP.md`
(sezione `Rischi segnalati`): cosa può rompere, quale ticket è più rischioso,
quali alternative ha scartato. Il piano è pronto quando chi non ha visto la
conversazione potrebbe eseguirlo. Con il sì: `Stato: pronta` in `MAP.md` e in
`INDEX.md`, poi Claude implementa tutti i ticket senza fermarsi. Se l'utente ha
chiesto solo il piano, finisce qui.

### 5. Implementazione

Solo Claude, con la skill `implementa`: «avvia implementazione di wayfinder 2»
oppure «implementa <slug> T3». `harness/run next <n|slug>` dice il prossimo
ticket. Una riga `In attesa: <domanda>` nella sezione di un ticket ferma lui e chi ne dipende, non la slice. Un ticket è fatto quando esiste un commit con `(<slug> T1)` in fondo al
soggetto, non annullato da un revert. Per un `difetto` o un `riordino` i soli test non bastano.

## Numerazione

`docs/slices/INDEX.md` ha una riga per effort, numeri in ordine di creazione e
mai riusati:

```markdown
| N | Slug | Titolo | Stato | Planner | Creata |
|---|------|--------|-------|---------|--------|
| 2 | ordini-ricorrenti | Ordini ricorrenti | pronta | Claude | 04/01/2027 |
```

Chi crea la cartella aggiunge la riga nello stesso commit.
