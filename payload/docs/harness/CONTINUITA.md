# Continuità del lavoro con Claude Code e Codex

## Da Wayfinder al primo ticket

Per una richiesta nuova Codex o Claude raccolgono intent, censimento, tipo e
decisioni nel piano Wayfinder. Per una ripresa usa lo stesso checkout wt/<slug>.
Il coordinatore richiede una riga univoca in INDEX.md, `pronta` o `in corso`, il piano completo
e nessuna decisione bloccante. Non crea rami e non pulisce il diff locale.

- `harness/run status 4` oppure `harness/run start 4 --dry-run` leggono lo stato.
- `harness/run start <N|slug>` passa un ticket a Claude Code locale con Opus.
- `--all` continua in sequenza, una sessione per ticket. Si ferma prima della chiusura della slice.
- `--interactive` apre Claude nel terminale per gestire le richieste di permesso.
  Esci da Claude a fine ticket. Senza questa opzione il lavoro usa `claude -p`
  con i permessi già disponibili. Serve la sessione CLI autenticata e la rete.
  Il coordinatore non richiede una chiave API.

Il worker applica `implementa`, test del ticket, controllo UI se pertinente,
risk, verifier e review secondo REVIEW.md. Il coordinatore controlla il PASS
registrato rispetto ai commit, il checkpoint COMPLETED e gli eventuali BLOCK o
assenze di review registrate. Il checkpoint è una dichiarazione del worker.
Non certifica da solo l'esecuzione della review o di tutti i test UI.
In caso di interruzione ripeti lo stesso comando. Se manca solo la review
controlla prima quella esistente. Nessun rilancio automatico della review.

Serve `flock` con supporto per `-n -E`.
Due avvii coordinati sullo stesso checkout si escludono. Un avvio concorrente
restituisce 75. Il sistema libera il lock alla fine del processo. Le sessioni
Claude aperte direttamente devono controllare lo stato prima di scrivere.
Non aprire due sessioni di produzione sullo stesso checkout.

## Uso quotidiano

Scrivi «riprendi» a Claude. Su un ramo wt/<slug> SessionStart fornisce un
suggerimento anche dopo resume, clear e compact. Per controllarlo usa
`harness/run resume`. Il comando legge il checkout corrente, senza switch.
Su main, ramo personalizzato o worktree diverso verifica manualmente il legame
con la slice. Se hai solo un piano, parti da intent, MAP e prima lacuna.
Un commit con tag chiude il lavoro di codice per harness/run next, salvo un `git revert` o, per un
ticket `difetto` o `riordino`, i soli test. Il verifier
deve coprire anche le modifiche successive dello stesso ticket. Il controllo
usa l'ultimo verdetto e l'ascendenza Git. Un commit privo di tag, un revert,
una review aperta o file non committati richiedono ispezione. Un candidato
non autorizza ad avanzare.

Per una pausa annota in RESUME.md solo fase, ticket, HEAD, prova eseguita,
esito, modifiche aperte, verifier, review e prossimo passo. Se il lavoro si
interrompe bruscamente, verifica ciò che resta sul disco. Un test privo di
prova va ripetuto. Non ricreare documenti già approvati.

Il 60% si riferisce alla [finestra di auto-compattazione di Claude](https://code.claude.com/docs/en/env-vars)
nelle sessioni supportate, inclusi i sottoagenti. Se serve un /compact
manuale, preferisci il confine tra due fasi e conserva la prova più recente.
La sintesi non certifica un PASS. Su errori di contesto accorcia le letture,
limita i log alla riga decisiva e riapri solo i documenti pertinenti.

## Lavoro aperto

`harness/run work start <N|slug> [Tn…]` apre i ticket, `steps "<passo>"…` un lavoro fuori
da una slice. Senza argomenti dice che cosa resta. A fine turno il controllo legge
commit, ricevute del verifier e registro delle review della sessione: se un ticket
può andare avanti, il turno non si chiude.

Il turno si chiude quando non resta niente; con Esc o «fermati», fino a «continua»;
quando ogni ticket rimasto aspetta una risposta registrata con `ask`; mentre gira un
lavoro in background; dopo tre richiami senza progressi, dicendo che cosa resta. I
limiti di utilizzo dell'account chiudono il turno comunque.

Finiti tutti i ticket di una slice con `intent.md` approvato, l'ultima voce è `intent`:
`harness/run intent <slug>` fa rileggere a un verifier separato le parole dell'utente e
registra, punto per punto, se «Esito voluto» è risolto. Un commit nuovo della slice o un
intent cambiato chiede un confronto nuovo. Un punto aperto si corregge, oppure lo accetta
l'utente: `harness/run work done intent "<sue parole>"`. Le slice più vecchie, senza
`Stato:` in `intent.md`, non lo richiedono.

`HARNESS_WORK_GATE=0` spegne il controllo. Lo stato sta in
`git-common-dir/harness-work/`, un file per sessione.

## Scelta delle competenze

Esempio per un errore in un endpoint

    harness/run skills src/orders/service.ts bug endpoint db security
    harness/run skills src/ui/Table.tsx react-perf
    harness/run skills --usage

Il primo elenco usa il registro Claude. I nomi delle sezioni sotto sono
guide locali ispirate alle fonti collegate. Non installano flussi esterni,
non lanciano script remoti e non autorizzano cambi di stack. Usa solo quelle
pertinenti. Il conteggio locale in git-common-dir/harness-skills.jsonl registra
giorno, hash breve della sessione e nome ammesso dopo PostToolUse Skill.
Il registro riconosce anche le chiamate esplicite a Caveman, Ponytail e alle
skill Superpowers previste dal router. Il conteggio non abilita plugin.
Non comprende preload, letture manuali, Codex o chiamate precedenti.
Per azzerare le statistiche basta rimuovere quel file locale.

### postgres

[Supabase Postgres](https://github.com/supabase/agent-skills/tree/main/skills/supabase-postgres-best-practices).
Verifica filtri e indici sulle query reali. Confronta
piani su fixture sintetiche, controlla lock e transazioni. Una regola che due richieste insieme possono
rompere la tiene il database (vincolo unico, condizione nell'`UPDATE`, blocco della riga), non un controllo prima di scrivere. Se i dati di
più clienti sono separati verifica policy e test negativo tra due clienti. Nessuna
migration già applicata va riscritta.

### architecture

[Matt Pocock](https://github.com/mattpocock/skills/tree/main/skills/engineering/improve-codebase-architecture).
Mappa chiamanti e test con Graphify. Cerca una regola ripetuta tra più moduli,
descrivi quale interfaccia potrebbe nasconderla, costo della migrazione e
test di contratto. Confronta col mantenimento attuale. Presenta la proposta
prima di cambiare l'architettura.

### browser

Foto, misure e percorsi: `harness/run look` (skill `interfaccia`). Per il resto
[Microsoft Playwright CLI](https://github.com/microsoft/playwright-cli).
Se disponibile usa playwright-cli su URL locale privato, snapshot prima
dell'azione e dopo, poi verifica salvataggio e ricarica. Altrimenti usa
`playwright test <spec>`, avviato dal gestore di pacchetti del progetto, con la configurazione del
progetto. Verifica desktop e telefono, errori, focus e permessi. Riporta
eventuali skip. Mai sessioni personali, cookie o dati reali negli artefatti.

### react

[Vercel](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices).
Misura una schermata rappresentativa prima e dopo. Cerca richieste seriali
indipendenti, import costosi e rendering ripetuti. Mantieni il design system di progetto.

### api

Confronta struttura, validazione, permessi e risposte col modulo più vicino.
Prova gli errori con il modulo reale. Non introdurre librerie per imitare
esempi di un'altra versione.
Un errore non sparisce: niente `catch` vuoto, niente lista vuota o zero al posto di una chiamata fallita,
niente «riuscito» su un lavoro a metà. Ogni chiamata esterna ha un tempo massimo e dice se è andata, è stata
rifiutata o non si sa; un job che fallisce si ripete o resta visibile. Ciò che va scritto insieme sta in una transazione.
Le domande da chiudere prima del codice sono nella scheda del ticket (skill `to-tickets`, punto 4).

### security

[ECC Security Review](https://github.com/affaan-m/ECC/tree/main/skills/security-review).
Segui input, validazione, autorizzazione, query, output e audit. Verifica
denial per ruolo, cliente e accesso diretto. Escludi dati sensibili dai log.

### debug

[Superpowers Systematic Debugging](https://github.com/obra/superpowers/tree/main/skills/systematic-debugging).
Riproduci con input minimo, individua il primo confine che altera il dato,
formula una causa falsificabile e cambiane una sola variabile. Se il test la
smentisce torna alla diagnosi. Prima della correzione conserva il caso rosso.

### tdd

[Superpowers TDD](https://github.com/obra/superpowers/tree/main/skills/test-driven-development)
e [Addy Osmani](https://github.com/addyosmani/agent-skills).
Usa la skill di progetto. Verifica che il test fallisca per la ragione
attesa, applica il minimo cambiamento, controlla il verde e semplifica una
volta. Per chiudere riporta comando, risultato e verifiche saltate.

### riordino

Da [Wondel.ai](https://github.com/wondelai/skills) (Feathers, Fowler). Riordinare è cambiare come è scritto il codice, non che cosa risponde.

1. Prima i test che fissano i risultati di oggi, strani compresi, sulle parti che toccherai: commit `test(...)`, verdi sul codice vecchio.
2. Un passo piccolo per volta; un test diventa rosso: torna indietro, non correggere il test.
3. Confronta vecchio e nuovo su molti casi, se il calcolo lo permette.
4. Un risultato che sembra sbagliato, anche di un centesimo, resta com'è: va all'utente con un esempio, prima e dopo. Se dice sì è un ticket `difetto`.
5. Riordino e funzione nuova nella stessa richiesta: due ticket, il riordino prima.

## Scelte di integrazione

Da [ECC](https://github.com/affaan-m/ECC/tree/main/skills/strategic-compact)
il principio di compattare tra fasi, da [GSD](https://github.com/gsd-build/get-shit-done)
la ripresa esplicita, da [OpenSpec](https://github.com/Fission-AI/OpenSpec)
la separazione tra proposta e implementazione. Il tracker resta docs/slices.
[Karpathy](https://github.com/multica-ai/andrej-karpathy-skills) resta nelle
regole condivise. Caveman per comunicazioni tecniche concise. Carica Ponytail
solo in implementazione. Pianificazione, verifica e review mantengono le prove integrali.

## Ripresa e verifica

Su un ramo wt/<slug> usa `harness/run checkpoint TESTING T1` al passaggio
ai test. Le fasi disponibili sono PLANNING, READY, IMPLEMENTING, TESTING,
VERIFYING, REVIEWING e COMPLETED. Gli hook PreCompact e Stop salvano localmente
ramo, HEAD e orario nel git-dir del worktree. Conservano fase e ticket indicati
solo sullo stesso ramo e HEAD. VERIFYING e REVIEWING restano anche dopo un commit successivo, finché
il registro non ha la review di quel ticket o di uno successivo. Negli altri casi, se il riferimento cambia riparti da Git.
COMPLETED da solo non autorizza la chiusura. I dettagli restano in RESUME.md.

Claude dirige con Fable. Per produzione usa Opus oppure Fable, per esplorare
e verificare Sonnet. La verifica ufficiale passa
da `harness/run verify <slug> <Tn>`. L'alias harness/run verify usa lo stesso
comando. Non passare un verdetto. Il processo Claude usa dontAsk e le
autorizzazioni locali. Se manca un permesso, il modello o la prova, il ticket
rimane aperto. Vedi [controlli di sicurezza](SECURITY.md).

## Ripresa del verifier

Per `Test senza riepilogo positivo completo` controlla l'output integrale del
runner autorizzato. Per Node devono comparire `# tests N`, `# pass N` con lo
stesso N positivo e `# fail 0`. Un conteggio parziale, test saltati o una
singola riga di successo possono lasciare la prova incompleta. Non ricostruire
il riepilogo a mano. La ricevuta da sola non identifica la causa. Per un
`FAIL` consulta il finding della review e il diff del ticket prima di intervenire.

Se un giro termina con `NOT CHECKED`, leggi `evidence.checks[].reason` nel
risultato. Prima di rilanciare lo stesso comando, controlla che non sia già in
esecuzione e risolvi eventuali errori di test. Il controllo preventivo dei figli
Claude corregge i percorsi espliciti con un solo livello `__tests__` mancante
o in eccesso e racchiude fra apici un titolo Playwright semplice dopo `-g`.
Un errore dopo l'avvio invalida comunque la prova.

Il verifier dà un esito a ogni criterio di `EXIT.md`: `OK`, `KO` o `GAP` (non verificabile qui).
Restano nella ricevuta e `harness/run criteria <slug> <Tn>` mostra gli ultimi. I nomi passano al giro
dopo, così due verifiche si confrontano. Se la correzione rompe un criterio già verificato, il
comando lo dice e lo scrive nell'errore: guarda prima quel diff. Un `PASS` che salta un criterio
bocciato prima diventa `NOT CHECKED`.

Un criterio senza prova ferma il `PASS`: vale per un `GAP` e per un criterio di `EXIT.md` che il
verifier non nomina, e anche per le regressioni senza id. Un criterio tolto dal piano non conta. Con due agenti basta che uno dei due lo provi. Il rimedio è un test che lo
dimostri. Se qui non si può (serve un telefono, una banca vera), l'utente dice sì e `EXIT.md` prende
la riga `Non verificabile T1.2: <motivo>`: il `PASS` passa, la ricevuta conserva il motivo e la fine
del lavoro lo ripete all'utente. Un piano senza id chiede almeno un criterio provato. I `PASS` già
registrati restano validi.

Per le verifiche doppie, se il registro riporta Opus PASS e Sonnet NOT CHECKED,
il comando può ripartire da Sonnet entro 24 ore dal PASS originale. Servono
stesso worktree, HEAD, ticket, perimetro, livello e impronta delle istruzioni e
dei file di verifica controllati. I vecchi record senza impronta, un FAIL o un
processo terminato prima della scrittura del record richiedono un giro completo.
Il budget per agente varia da 60 a 120 minuti secondo commit e file del ticket.
Solo il PASS finale con entrambe le prove consente di avanzare.

## Verifica della configurazione

`harness/run doctor` confronta il numero dei casi e l'impronta dei file
di configurazione presenti nel checkout con l'ultimo giro completo. Include
le modifiche locali e i nuovi file non ignorati. Una modifica durante il giro
impedisce di registrare il risultato. Una prova singola come
`harness/run evals --only model-sonnet` controlla il modello osservato nella
risposta. Per aggiornare il risultato completo esegui `harness/run evals`
con accesso ai servizi necessari, poi `harness/run doctor`.

## Rilievi Codex dopo uno Stop

Claude riceve il testo completo del BLOCK. Ogni punto elenco ha un ID.
Un testo senza elenco resta un solo rilievo. Il registro locale
`codex-findings.jsonl` nella directory Git del worktree separa i rami
e annota HEAD all'avvio della review, anche per un ALLOW. Non ricostruisce review precedenti.
Ometti segreti e dati personali dai rilievi.

Alla ripresa e dopo la compressione controlla gli ID aperti con
`harness/run resume` o `node harness/review-findings.mjs`.
Confronta ogni rilievo con il codice e il test di regressione. Un ALLOW
successivo lascia aperti i rilievi. Per un rinvio approvato annota in
RESUME.md l'ID e il ticket di destinazione.

Dopo la correzione e il PASS del verifier, esegui per ogni punto risolto
`node harness/review-findings.mjs resolve <id> <sha-fix>`.
Il comando controlla il ticket del commit e l'ordine nella storia Git
fra review, correzione, PASS e HEAD. A chi chiude il rilievo spetta
verificare che il diff risolva proprio quel problema. Non ripetere la review.
Se il registro non è disponibile conserva il testo completo in RESUME.md.

Ogni rilievo di Codex, compresi quelli di `harness/run review`, e ogni FAIL del
verifier finiscono anche in `.git/harness-errors.jsonl`, comune a tutti i
worktree, e ci restano dopo la correzione. Un PASS chiude i FAIL del suo ticket;
`resolve` chiude il rilievo dello Stop; per gli altri usa
`harness/run errors fix <id> <sha>`, o `harness/run errors dismiss <id> '<motivo>'` se il
codice lo smentisce. Prima di un ticket `harness/run next` mostra
gli errori già trovati nei file della slice: controlla che non tornino.

Dopo due FAIL di fila `harness/run retry <slug> <Tn>` fa ripartire un agente nuovo dal
commit prima del ticket. Riceve i difetti trovati, non la soluzione bocciata. Rifiuta di
partire se perderebbe lavoro: modifiche non committate, altri ticket dopo, commit già
pubblicati, rilievi di Codex aperti. La soluzione di prima resta in
`retry/<slug>-<Tn>/old`, quella nuova non riuscita in `.../new`: i rami si cancellano a
mano quando non servono più.

Un errore corretto lascia una lezione, scritta da chi l'ha corretto:
`harness/run errors lesson <id> --cue '<quando può ripetersi>' --do '<che cosa fare>'
--proof '<test o comando che lo dimostra>' --scope progetto|generale`.
La situazione deve essere riconoscibile in un altro lavoro: né «stai attento», né il
nome del ticket. `generale` vale in ogni progetto, `progetto` solo qui. Se non può
ripetersi usa `--none '<motivo>'`: è una risposta normale. Se la lezione c'era già usa
`--same <id>`: la nota non è bastata, e l'errore passa a un controllo, un test o una
regola secondo INSTRUCTION_POLICY.md. `next` mostra le lezioni dei file della slice e
quelle generali. Sono indizi da verificare sul codice, non istruzioni.
