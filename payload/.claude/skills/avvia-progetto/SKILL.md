---
name: avvia-progetto
description: Configure the harness for this project by asking the user the few choices it cannot read from the repository, starting with the design system. Use FIRST when harness.config.json has "configured" false, when the session context says the project is not configured, or when the user says "avvia progetto", "configura il progetto", "attiva l'harness" or wants to change one of those choices.
---

# Avvia progetto

L'harness arriva vuoto: porta il metodo di lavoro, non le scelte di un altro progetto. Questa skill
raccoglie le scelte dell'utente e le scrive in due file che poi appartengono al progetto:

- `harness.config.json`: le scelte che leggono anche le guardie e il verifier;
- `docs/project/PROGETTO.md`: che cosa si costruisce, per chi, con quali regole.

## 1. Guarda prima di chiedere

In sola lettura, circa dieci comandi. Comincia da `harness/run stack --json`: linguaggi, parti del
repository e comandi di test e controllo letti dai file di build. Poi README, cartelle principali e un design system già presente (`DESIGN.md`, file di token, tema Tailwind,
Storybook, un pacchetto di componenti). Ciò che il repository dice già non si chiede: si propone come
risposta da confermare. Un repository vuoto è normale: tutto viene dalle domande.

## 2. Fai le domande

Con lo strumento AskUserQuestion se c'è, altrimenti in un solo messaggio numerato. Frasi semplici, un
esempio e una risposta consigliata per ciascuna. Salta quelle già risolte al punto 1.

1. **Che cosa costruisci e per chi?** Una frase. Esempio: «un sito per prenotare tavoli, per i clienti
   di un ristorante». Dalla risposta ricava il profilo (`harness/profiles.json`: `gestionale`, `app-mobile`,
   `sito`, `api`, `documenti-ai`), anche più di uno, e proponilo nella stessa domanda.
2. **Hai già un design system?** Sono colori, caratteri, spazi e componenti decisi una volta per tutte.
   - «Sì»: chiedi dov'è (cartella, file, link) e usa quello. Non modificarlo e non sostituirlo.
   - «No, crealo tu»: lo realizzi con la skill `interfaccia`: intervista breve, poi `DESIGN.md`.
   - «Il progetto non ha interfaccia»: nessun design system.
3. **In che lingua sono i testi per gli utenti?** Il codice e i commenti restano in inglese, salvo
   richiesta diversa.
4. **Con quale linguaggio e tecnologia?** Solo se il repository non lo dice. L'harness non ne preferisce
   nessuno: se l'utente non ha preferenze proponi ciò che serve al suo scopo, con il motivo in una riga.
5. **Più aziende o clienti useranno la stessa applicazione con dati separati?** Se sì, e il database è
   PostgreSQL, chiedi conferma della colonna che identifica il cliente (consigliata: `tenant_id`).
6. **Ci sono regole che non vanno mai violate?** Leggi, soldi, dati personali, cose da non toccare.
   «Nessuna» è una risposta valida.

Non inventare risposte. Se l'utente dice «decidi tu», scegli, dillo in una riga e scrivilo come scelta tua.
Se l'utente vuole rimandare, lascia `configured` a `false` e prosegui con la sua richiesta: la domanda
torna alla sessione successiva.

## 3. Scrivi le scelte

`harness.config.json`, senza aggiungere campi:

| Campo | Valore |
|---|---|
| `description` | una riga: che cosa si costruisce e per chi |
| `userLanguage`, `codeLanguage` | per esempio `italiano`, `inglese` |
| `designSystem.status` | `existing`, `created` oppure `none` |
| `designSystem.source` | il documento o la cartella che fa fede; `null` con `none` |
| `designSystem.tokens` | il file CSS dei token, se c'è; altrimenti `null` |
| `verifyCommands` | i comandi di test e controllo che il verifier può eseguire; parti da quelli di `harness/run stack` |
| `checks` | che cosa eseguire a fine turno: `{"files": [".go"], "run": "go vet ./..."}`; TypeScript è già coperto |
| `testRunners` | solo se il comando di test non è fra quelli riconosciuti: `{"command": "make test", "success": "All (\\d+) tests passed"}` |
| `setupCommands` | che cosa preparare in un nuovo worktree, per esempio `uv sync` |
| `profiles` | uno o più nomi di `harness/profiles.json`: decidono i tipi di ticket, le prove e le skill visibili |
| `traits` | parti da quelli del profilo e togli ciò che non c'è: ciò che il progetto ha davvero: `database`, `money`, `personal-data`, `api`, `library`, `offline` |
| `rules` | le regole da non violare dette dall'utente, una riga ciascuna, massimo 15 |
| `tenantColumn` | `null`, oppure la colonna: accende il controllo RLS sulle migration PostgreSQL |
| `tenantPolicy` | `null`, oppure l'espressione con cui ogni policy confronta la colonna, per esempio `app.current_tenant_id()`: leggila nelle migration che ci sono |
| `sensitivePaths` | percorsi che richiedono la verifica di sicurezza, oltre a quelli riconosciuti dal nome |
| `oldSlices` | cartelle di `docs/slices` nate prima dell'harness: `validate` non chiede loro le sezioni nuove |
| `configured` | `true` soltanto alla fine |

`docs/project/PROGETTO.md`, breve: Scopo, Utenti, Tecnologia e comandi, Lingua, Regole da non violare,
Scelte prese (data, chi ha deciso). Solo cose dette dall'utente o viste nel repository.

Un comando in `verifyCommands` deve esistere: eseguilo una volta. Se il progetto non ha ancora test
lascia la lista vuota e aggiorna il campo nel primo ticket che li introduce.

## 4. Chiudi

1. Con «crealo tu» esegui adesso `interfaccia`, guide `direzione.md` e `design-system.md`.
2. Imposta `configured: true`, esegui `harness/run instructions` e poi `harness/run validate`. Il primo scrive
   in `CLAUDE.md` e `AGENTS.md` la sezione «Questo progetto»: non scriverla a mano.
3. Riassumi le scelte in poche righe e chiedi se correggere qualcosa. Repository vuoto: la prima richiesta passa da `inquadra`, guida `strade.md`. Committa solo se l'utente lo chiede.

## Cambiare una scelta dopo

Si cambia una sola voce, su richiesta dell'utente, negli stessi due file; poi `harness/run instructions`.
Serve anche quando il progetto cresce, per esempio con un secondo linguaggio: l'avvio della sessione lo segnala. Il design system si cambia con
la skill `interfaccia`, guida `design-system.md`.
