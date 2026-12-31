# Politica delle istruzioni agent

`AGENTS.md` e `CLAUDE.md` contengono soltanto regole stabili, verificabili e
trasversali. Non sono memoria, changelog, checklist di una singola feature o
raccolta di consigli generici.

## Test di promozione

Una nuova regola entra nei file root solo se soddisfa tutti questi criteri:

1. previene un errore materiale in piu' ticket o definisce un ruolo runtime;
2. e' verificata contro codice, schema, test, ADR o configurazione correnti;
3. indica un'autorita' reale e non un path, skill o framework immaginato;
4. non duplica una regola path-scoped o una procedura gia' coperta da skill;
5. puo' essere formulata in modo breve senza indebolire invarianti esistenti.

Destinazione corretta:

- `AGENTS.md` / `CLAUDE.md`: invarianti e responsabilita' stabili;
- `.claude/rules/`: vincoli automatici limitati a path reali;
- skill di repo: procedura ripetibile con trigger e criterio di uscita;
- ADR o contratto: decisione architetturale o di dominio;
- lezione di un errore corretto: `harness/run errors lesson`, non Engram;
- Engram: decisione, convenzione e path durevoli;
- ticket: richiesta una tantum o stato di avanzamento.

## Metodo

Criterio di uscita prima del diff, assunzioni esplicite e modifica minima legata al
ticket. Per implementare usa la skill di progetto Ponytail. Test obbligatori, sicurezza,
isolamento dei dati ed evidenze hanno sempre priorità.

## Errore ripetuto

Lo stesso errore dell'agente visto per la seconda volta (in `harness/run errors lessons`, in `.git/harness-blocks.log`,
in `harness/run metrics`, in un rilievo Important di review o corretto
dall'utente) non resta una memoria. Nell'ordine:

1. una guardia o un gate deterministico, se l'errore si riconosce da testo o comando;
2. un test che diventa rosso, se si riconosce dal comportamento;
3. una skill, se e' una procedura con trigger;
4. una riga in `AGENTS.md`/`CLAUDE.md`, solo se passa il test di promozione sopra.

La lezione (`harness/run errors lesson`) conserva la storia dell'errore. Una lezione vista più volte è la prova che la nota non basta.
I file di istruzioni non diventano un elenco di errori.

## Automiglioramento

Un agente propone, l'utente decide, un comando torna indietro.

1. Una correzione dell'utente o un errore ripetuto porta a `self-improve`, che registra una proposta con
   `harness/run propose new`: causa, prova, testo esatto, risultato atteso. Nulla cambia.
2. `harness/run propose try <id>` esegue un caso ricavato dall'errore vero, con e senza la modifica. Se non
   migliora in modo netto resta il testo di prima, salvo la parola dell'utente (`--untested '<motivo>'`).
   Con tre esecuzioni per parte serve una differenza di almeno due: il caso la darebbe al massimo 11 volte su 100.
   Quando migliora, riprova anche i casi delle modifiche approvate prima (`evals/harness/proposta-*.json`), una
   volta ciascuno e di nuovo solo se uno fallisce. Se ne rompe uno, o se dopo la prova ne è stata approvata
   un'altra, non si approva: le modifiche devono funzionare insieme. Restano fuori quelle accettate senza caso.
3. `harness/run propose approve <id>` la applica soltanto dopo il sì dell'utente (la guardia chiede) e
   soltanto se il file non è cambiato nel frattempo.
4. Ogni decisione resta in `.git/harness-improvements.jsonl`; `harness/run propose rollback <id>` ripristina
   il testo precedente.

Una scelta del progetto (lingua dei nomi, una regola dell'utente, un comando) sta invece in
`harness.config.json`: dopo il sì si cambia lì e `harness/run instructions` riscrive le istruzioni.

Non sono mai un bersaglio: guardie, permessi, verifier, test, configurazione e file del pacchetto. Le
istruzioni sempre in contesto hanno un limite di lunghezza: un file pieno chiede di unire o togliere voci.

## Rimozione

Ogni regola di `CLAUDE.md` nelle sezioni «Regole operative condivise» e «Invarianti»
ha una riga in `docs/harness/RULES.md` con origine, chi la impone e una data «rivedere
entro» (90 giorni dalla creazione). Alla
scadenza (`rulesOverdue` in `harness/run metrics`, banda di `harness/run watch`) la regola:

1. si conferma con una data nuova, se nel periodo e' servita;
2. oppure si propone all'utente per la rimozione, con il motivo.

Per le regole imposte da un hook (`hook:<id>`), `harness/run metrics` dice quante volte l'hook e'
scattato in 90 giorni da `.git/harness-blocks.log`: zero volte e' un indizio, non una prova, che la
regola non serva piu'. Una regola non si toglie senza il si' dell'utente.
