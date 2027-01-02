# Controlli di sicurezza per ticket

Il comando `harness/run verify <slug> <Tn>` considera tutti i commit raggiungibili
con soggetto che termina esattamente in `(<slug> T1)` per T1. Il classificatore
legge i percorsi, inclusi quelli delle cancellazioni. Esamina anche il contenuto
del diff con `harness/run risk`. Per dipendenze indirette e regole di dominio
che il nome del file non rivela, alza il livello manualmente.

| Livello | Quando | Prova richiesta |
|---|---|---|
| ordinary | Modifica ordinaria | Sonnet verifica EXIT e test sul ticket |
| sensitive | Dati personali, permessi, isolamento, accessi, soldi, file caricati e migration, riconosciuti dal nome dei file, dalle righe cambiate (nomi come `amount`, `iban`, `codiceFiscale`; non nelle schermate) o da `Tipo: dati`; `sensitivePaths` di `harness.config.json`; oppure `--security` | Opus esamina i controlli applicabili, poi Sonnet li verifica indipendentemente |
| deep | `--deep-audit` | Stessi agenti, includendo chiamanti, dipendenze e confini condivisi |

Al primo esito diverso da PASS il ticket rimane aperto. Nessun modello di
riserva assegna il verdetto. La review Codex per codice Claude resta separata.

## Prove da raccogliere

1. Collega ogni requisito a file, riga, test e risultato. Leggi EXIT e FILES.
   Indica omissioni, condizioni non riprodotte e ragioni di non applicabilità.
2. Segui il dato da input a validazione, guard, servizio, query e risposta.
   Conferma identità e ruolo dal contesto autorizzato. Prova con fixture sintetiche
   un caso consentito, un ruolo privo di permesso e, se i dati sono separati, due clienti.
   Controlla che il rifiuto non modifichi dati e non riveli record altrui.
3. Per la persistenza verifica isolamento dei dati, vincoli, query parametrizzate,
   migration in avanti, transazioni e importi decimali esatti dove richiesti.
4. Per file, OCR e processi asincroni verifica autorizzazione anche al recupero,
   separazione dello storage, audit, ritenzione e minimizzazione degli errori.
   Non stampare contenuti privati, credenziali, prompt o payload reali.
5. Con deep mappa anche lettori secondari, esportazioni, cache e job pertinenti.
   Verifica che lo stesso vincolo regga a ogni confine con i test disponibili.
   Documenta la copertura mancante. Non estendere il diff durante la verifica.

Usare solo test esistenti, servizi locali di prova e dati sintetici. Il risultato
del modello deve citare una riga di prova presente nell'output di un comando
riconosciuto. Per esempio, con Node cita `# pass 3` se lo stesso comando ha
prodotto anche `# tests 3` e `# fail 0`. Un aiuto della CLI, zero test,
test saltati, errori degli strumenti e permessi negati impediscono il PASS.
I permessi aggiuntivi sono limitati al processo figlio: i comandi di base sono in
`harness/test-evidence.mjs`, quelli del progetto in `verifyCommands` di
`harness.config.json`.

Il controllo meccanico non stabilisce la sufficienza semantica dei
test. Il registro nel git-common-dir conserva esiti, SHA, modelli osservati,
conteggi e impronte dei percorsi e delle prove. Il report testuale è visibile
in console. I verdetti storici precedenti restano leggibili.

Riferimenti di metodo per la revisione difensiva e la copertura dei controlli
[Trail of Bits](https://github.com/trailofbits/skills),
[Cloudflare](https://github.com/cloudflare/security-audit-skill) ed
[ECC](https://github.com/affaan-m/ECC/tree/main/skills/security-review).
Checklist locale originale. Nessuno script esterno installato.
