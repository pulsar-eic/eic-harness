# eic-harness

Installa in un progetto Git, con un comando, l'harness completo per Claude Code e Codex: hook, agenti,
skill, memoria, grafi del codice, plugin e controlli. L'harness è vuoto: porta il metodo di lavoro, non le
scelte di un altro progetto. Quelle te le chiede al primo avvio. Ogni componente ha una versione fissata e, alla fine,
l'installatore avvia davvero ciò che ha installato: se qualcosa non funziona lo dice ed esce con errore.

Funziona con ogni linguaggio. Node.js serve a far girare l'harness, non al tuo progetto: non aggiunge
`package.json` né gestori di pacchetti. I comandi sono gli stessi ovunque: `harness/run <comando>`.

## Installazione

Serve macOS o Linux (su Windows, WSL2), Git 2.31 o superiore, Python 3 e Node.js 20 o superiore. Il progetto deve avere almeno un commit.

```bash
git clone https://github.com/pulsar-eic/eic-harness.git eic-harness
./eic-harness/install.sh /percorso/del/tuo/progetto
```

Se manca l'accesso, l'installatore termina con codice 2 e indica i comandi da eseguire:

```bash
claude auth login
codex login
```

Poi verifica, committa i file nuovi e apri `claude` nella cartella del progetto. Al primo avvio Claude chiede
se ti fidi della cartella: accetta, altrimenti ignora i permessi del progetto.

```bash
node eic-harness/bin/eic-harness.mjs doctor /percorso/del/tuo/progetto
```

## Primo avvio

Alla prima richiesta Claude ti fa poche domande, con una risposta consigliata per ciascuna:

1. Che cosa costruisci e per chi?
2. Hai già un design system? Se sì usa il tuo. Se no **lo crea lui**: ti propone una direzione, scrive
   `DESIGN.md` e i token, ne misura i contrasti e te lo mostra. Poi cambia solo quando lo chiedi, per
   esempio «cambia il colore principale».
3. In che lingua sono i testi?
4. Con quale linguaggio e tecnologia, se il progetto non lo dice già?
5. Più clienti useranno la stessa applicazione con dati separati?
6. Ci sono regole che non vanno mai violate?

Le risposte vanno in `harness.config.json` e `docs/project/PROGETTO.md`. Sono file tuoi: un aggiornamento
dell'harness non li tocca. Per ripetere le domande scrivi «avvia progetto».

Da quelle risposte e dai file di build nasce la sezione «Questo progetto» di `CLAUDE.md` e `AGENTS.md`:
linguaggi, parti, comandi e solo le regole che servono a te. Se il progetto cambia, per esempio con un
secondo linguaggio, l'avvio della sessione lo segnala e `harness/run instructions` la riscrive. Ciò che scrivi
tu fuori da quella sezione non viene toccato.

## Schermate

Tutto ciò che l'utente vede passa da una sola skill, `interfaccia`. Si chiede a parole:

- «serve una schermata per…»: prima del codice, due percorsi possibili, una bozza da provare e una prova di chi non ne sa
  nulla. Il percorso che approvi diventa la lista di criteri che i ticket devono dimostrare, uno per uno;
- «controlla la UX di questa pagina»: «pronta» o «non pronta», con i problemi in ordine di gravità e le foto, senza
  modifiche. Prima gli errori che chi usa la pagina non nota;
- «è scomoda», «si sbagliano sempre»: un problema alla volta. Misura e soglia si fissano prima; la versione nuova resta solo
  se un giudice, che non sa quale sia, la preferisce. Togliere qualcosa è sempre una proposta: decidi tu;
- «migliora questa schermata», «non mi piace»: la prima volta lavora la squadra intera. Uno usa la pagina come la useresti tu, uno legge requisiti e codice,
  poi ti arrivano poche domande e la richiesta di esempi; tre disegnano senza vedersi e scegli tu. Poi uno costruisce e altri
  controllano: ogni difetto va a chi è del mestiere, e lo verifica un altro. La pagina che approvi diventa la campione: per le altre entrano solo gli agenti che servono;
- «controlla la UI», «sembrano programmi diversi»: revisione dell'aspetto, senza modifiche. Uno misura, un altro guarda solo le foto; un difetto conta se ha
  una regola, un fatto e una correzione;
- «si rompe sul tablet», «sistema i difetti trovati»: una causa alla volta, nel punto che la corregge ovunque, con le stesse foto prima e dopo;
- «voglio qualcosa come questi esempi»: domande su stile, esempi e librerie, poi `DESIGN.md` e una pagina campione;
- «no, meno bordi»: la correzione diventa una regola di quel progetto e vale anche la volta dopo.

**Quanto deve avere effetti lo scegli tu**, guardando tre immagini della stessa pagina: *quieto*, *vivo* (luce, vetro, profondità) o *scena*
(in più un momento costruito per quel prodotto). Il vetro sta sui comandi, mai sotto una tabella; contrasto, velocità e «riduci movimento» si misurano.
`harness/run scene <file.json>` disegna oggetti e stanze in 3D con luce e ombre vere, sul tuo computer, senza librerie nel prodotto.

Venti leggi della UX (Hick, Fitts, Jakob, Miller, Doherty…) sono una regola: ogni schermata di un ticket ha un esito con prova per ciascuna, e una
violazione che danneggia chi usa la pagina blocca il `PASS`. Gli agenti della squadra usano le dieci guide di design di
[Wondel.ai](https://skills.wondel.ai/skills/design/), ognuno le sue e in ordine.

Per le app iPhone e iPad c'è una guida a parte, con le prove da fare sul simulatore. Per un lavoro importante prepara anche
una breve prova con persone vere: un agente che riesce non dimostra che riesca una persona.

`harness/run look <indirizzo>` fotografa la pagina da telefono e da computer e la misura: scorrimento laterale, testo
tagliato, contrasto, pulsanti troppo piccoli, comandi da tastiera, movimento, tempo di apertura. Con `--against` confronta due versioni e
dice che cosa non c'è più. Con `--stress` cerca da solo dove la pagina cede: larghezze di mezzo, nomi lunghi, importi grandi, attesa, vuoto, errore. Usa Chrome, Chromium o Edge già installati. Un ticket con una schermata non può avere
`PASS` senza foto del suo codice, e il giudizio sull'aspetto è di un agente che non l'ha disegnata.

## Da dove partire

Per una richiesta larga l'harness sceglie prima la strada, poi misura: «voglio fare un'app», «è lenta», «il codice è un pasticcio», «la gente se
ne va». Un riordino non cambia i risultati: i test li fissano prima, e un risultato che sembra sbagliato te lo chiede. «Siamo pronti per andare
online?» fa undici prove sull'insieme, dalla copia dei dati ripristinata davvero ai servizi esterni spenti, e risponde «pronta» o «non pronta».

## Linguaggi

| Riconosciuto da solo | Prove accettate dal verifier |
|---|---|
| JavaScript, TypeScript, Deno, Bun | Node, Jest, Vitest, Playwright, Bun, Deno |
| Python | pytest, unittest |
| Go, Rust | `go test -v`, `cargo test`, nextest |
| Java, Kotlin, Android | Maven, Gradle con `--console=plain` |
| .NET, Ruby, PHP, Elixir | `dotnet test`, RSpec, Minitest, PHPUnit, Pest, ExUnit |
| Dart e Flutter, Swift, C e C++ con CMake | `dart test`, `flutter test`, `swift test`, CTest |

Un linguaggio che non è in tabella si usa lo stesso: indichi in `harness.config.json` il comando di test e come
si legge il suo riepilogo (`testRunners`), e che cosa controllare a fine turno (`checks`).

## Automiglioramento

Quando correggi l'agente, o un errore si ripete, a fine lavoro l'agente registra una proposta: causa, prova,
testo esatto e risultato atteso. Le istruzioni cambiano solo dopo il tuo sì e un comando le riporta indietro.

```bash
harness/run propose list
harness/run propose show <id>
harness/run propose rollback <id>
```

Anche le schermate imparano: se un difetto già corretto torna, `harness/run look` se ne accorge e chiede la lezione. Gli agenti la leggono
prima del lavoro successivo, e ciò che si può misurare diventa un controllo.

Guardie, permessi, verifier e test non possono essere modificati in questo modo.

## Che cosa installa

| Parte | Contenuto |
|---|---|
| Programmi | Claude Code e Codex se mancano; Engram, Gentle-AI, Graphify, code-review-graph, uv |
| Hook Claude | grafo prima della lettura, guardie sui comandi, riconoscimento delle correzioni, controlli di fine turno, lavoro portato in fondo, ripresa della sessione |
| Hook Git | prima del commit le regole delle guardie sul diff in stage; i due grafi tornano a HEAD dopo commit, merge e cambio ramo. I tuoi hook restano: aggiungi `harness/run commit-gate \|\| exit 1` a `pre-commit` e `harness/refresh-graphs.sh --git-hook` agli altri. Se `core.hooksPath` è fuori dal progetto non ne scrive nessuno |
| Server MCP | Engram (memoria locale) e Context7 (documentazione) |
| Plugin Claude | `codex@openai-codex`, `caveman@caveman` |
| Agenti | 22, con il modello assegnato a ciascuno |
| Skill | 8 dell'harness, senza legami con uno stack, e 11 di terzi, scaricate dagli autori al commit fissato |
| Comandi | `harness/run`: locate (da dove partire quando la richiesta non nomina file o funzioni), look (foto e misure di una schermata), web (che cosa il browser sa già fare, in inglese), stack, instructions, propose, doctor, status, next, start, risk, verify, review, metrics e altri |

Il funzionamento quotidiano è in `HARNESS.md`, che trovi nel progetto dopo l'installazione.

## In team

Nel repository viaggiano i file dell'harness, non i programmi, i grafi e gli hook Git. Chi clona il progetto esegue
una volta, dal proprio eic-harness, lo stesso comando: `./eic-harness/install.sh /percorso/del/clone`. Finché non lo
fa, l'avvio della sessione e `doctor` lo dicono. `harness/installed.json` va committato: conserva il nome del progetto,
anche se la cartella del clone ne ha un altro, e permette di aggiornare da qualunque clone senza falsi conflitti.
Un progetto installato prima della 4.2 lo aggiorna una volta chi l'ha installato, e committa il risultato.

## Che cosa succede ai tuoi file

- **Uniti:** `.claude/settings.json`, `.mcp.json`, `.codex/config.toml`, `CLAUDE.md`, `AGENTS.md`, `.gitignore`. I tuoi valori vincono sempre.
- **Diversi dai nostri:** l'installatore si ferma prima di scrivere e li elenca. Con `--force` li sostituisce e ne tiene una copia in `.git/harness-install/backup/`.
- **Con `uninstall`:** toglie solo le nostre voci, conserva ciò che hai scritto tu e rimette al loro posto i file che c'erano prima, anche quelli già uguali ai nostri.
- **Con un pacchetto più vecchio del progetto:** si ferma prima di scrivere, salvo `--force`.
- **Mai:** commit, push o modifiche ai rami.

Fuori dal progetto scrive in `~/.local/share/eic-harness`, aggiunge `~/.local/bin/graphify` se il comando
manca, registra i due plugin in Claude Code e installa i programmi mancanti con `npm install -g` e, su macOS, con Homebrew.
`--dry-run` mostra che cosa farebbe al progetto senza toccarlo.

## Comandi

```bash
eic-harness install [cartella] [--dry-run] [--force]   # installa o aggiorna
eic-harness doctor [cartella]                          # 0 pronto, 1 guasto, 2 manca solo l'accesso
eic-harness uninstall [cartella]                       # toglie i file e ripristina i tuoi
```

`eic-harness` è `node <repo>/bin/eic-harness.mjs`. Per averlo come comando: `npm link` in questa cartella.

## Limiti

- Il controllo di fine turno copre TypeScript da solo; per gli altri linguaggi esegue i `checks` scelti all'avvio.
- Gradle non mostra i test disattivati: un ticket può passare anche se qualcuno è spento. Le guardie fermano chi li spegne.
- Senza `testRunners`, con un runner non riconosciuto il ticket resta `NOT CHECKED`: mai un PASS senza prova.
- Il filtro sulle proposte di miglioramento ferma errori, non un attacco: la protezione è la tua approvazione.
- Il controllo dei dati separati per cliente vale per migration SQL di PostgreSQL.
- Le istruzioni dell'harness sono in italiano; i testi del tuo prodotto seguono la lingua che scegli.
- `harness/run evals` non parte da solo: usa i modelli e consuma la tua quota.
- Le skill occupano meno di 1 MB nel progetto.
- `look` misura pagine web. Per iPhone e Android accetta le foto del simulatore, senza misure.
- Le misure dicono se una schermata è rotta, non se è bella: quel giudizio resta tuo.

## Sicurezza

Gli archivi dei programmi sono verificati con SHA-256, le skill con l'identificativo del commit Git. I pacchetti
Python e npm sono fissati per versione, non per hash. Gli hook eseguono script del progetto a ogni sessione: leggili
in `harness/` prima di fidarti di una copia ricevuta da altri.

## Sviluppo

```bash
npm test            # test dell'installatore
npm run test:e2e    # installazione completa e isolata in un progetto vuoto
bash test/linux.sh  # la stessa prova in un Linux pulito, serve Docker
```

`payload/` contiene i file che finiscono nel progetto, `templates/` quelli uniti ai tuoi. Per aggiornare una
skill di terzi cambia il suo `ref` in `lock.json`: se una correzione in `patches/` non si applica più,
l'installazione si ferma. Fonti e licenze in [THIRD_PARTY.md](THIRD_PARTY.md).

## Licenza

[Apache 2.0](LICENSE). I componenti di terzi restano sotto la propria licenza: vedi [THIRD_PARTY.md](THIRD_PARTY.md).
