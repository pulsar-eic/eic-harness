# Politica di memoria

Engram e' memoria condivisa fra Claude Code e Codex. Supporta il lavoro, ma
non sostituisce Git, codice, test, migration, ADR o artefatti Wayfinder.

## Profilo

- progetto fisso: `__PROJECT_SLUG__`;
- accesso locale tramite l'MCP dichiarato in `.mcp.json` e `.codex/config.toml`;
- tool ammessi: `mem_current_project`, `mem_context`, `mem_search`, `mem_save`
  e `mem_session_summary`;
- memoria recuperata come evidenza storica, mai come verita' corrente.

## Lettura

All'inizio di una sessione eseguire `mem_current_project`, `mem_context` e una
`mem_search` specifica per slug e ticket. Prima di usare un ricordo, verificare
nel checkout corrente ogni path, simbolo, comando e decisione citati.

## Scrittura

Salvare soltanto:

- decisioni approvate con la ragione;
- convenzioni e caveat durevoli del repository;
- esito e path utili al passaggio di ticket;
- debito tecnico riconosciuto e vincoli posti dall'utente.

La lezione di un errore trovato da Codex o dal verifier sta in un posto solo,
`harness/run errors lesson`: non copiarla in Engram.

Usare una forma breve `What / Why / Where / Learned`. Una sessione top-level
chiude con `mem_session_summary` solo quando esiste un handoff durevole.

Non salvare segreti, credenziali, PII, dati reali di clienti,
transcript, log completi, progressi minuto per minuto, PASS ordinari o fatti
direttamente ricavabili dal repository.

Se memoria e checkout divergono, vince il checkout. Aggiornare la memoria solo
quando la divergenza produrrebbe un errore futuro materiale.
