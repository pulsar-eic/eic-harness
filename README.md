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

Guardie, permessi, verifier e test non possono essere modificati in questo modo.

## Che cosa installa

| Parte | Contenuto |
|---|---|
| Programmi | Claude Code e Codex se mancano; Engram, Gentle-AI, Graphify, code-review-graph, uv |
| Hook Claude | grafo prima della lettura, guardie sui comandi, riconoscimento delle correzioni, controlli di fine turno, lavoro portato in fondo, ripresa della sessione |
| Hook Git | prima del commit le regole delle guardie sul diff in stage; i due grafi tornano a HEAD dopo commit, merge e cambio ramo. I tuoi hook restano: aggiungi `harness/run commit-gate \|\| exit 1` a `pre-commit` e `harness/refresh-graphs.sh --git-hook` agli altri. Se `core.hooksPath` è fuori dal progetto non ne scrive nessuno |
| Server MCP | Engram (memoria locale) e Context7 (documentazione) |
| Plugin Claude | `codex@openai-codex`, `caveman@caveman` |
| Agenti | 14, con il modello assegnato a ciascuno |
| Skill | 10 dell'harness, senza legami con uno stack, e 16 di terzi, scaricate dagli autori al commit fissato |
| Comandi | `harness/run`: locate (da dove partire quando la richiesta non nomina file o funzioni), stack, instructions, propose, doctor, status, next, start, risk, verify, review, metrics e altri |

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
- **Con `uninstall`:** toglie solo le nostre voci, conserva ciò che hai scritto tu e rimette al loro posto le copie di `--force`.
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
