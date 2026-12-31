---
name: ricognizione
description: Map what already exists on a topic before planning it. Use BEFORE /wayfinder, before writing any docs/slices/<slug>/ artifact, and whenever a feature request touches an area that already has screens, rules, permissions or tests ("arricchire la scheda cliente", "aggiungere X a Y"). Produces the mandatory MAP.md sections «Cosa esiste oggi», «Regressioni da proteggere» and «Domande aperte» that harness/run validate checks.
---

# Ricognizione

Plan nothing until you know what is already there. Wayfinder charts a destination; it does not
look at the ground it starts from, so a plan written without this step proposes tickets for
behaviour that exists, breaks rules nobody listed, and asks the user questions the code already
answers.

The output is three sections at the top of `docs/slices/<slug>/MAP.md`, written BEFORE
`/wayfinder` runs and before any ticket exists. `harness/run validate` refuses a new slice
whose MAP.md lacks them, or whose EXIT.md lacks «Cosa può cambiare».

## Procedure

**1. Memory first.** `mem_current_project`, `mem_context`, then `mem_search "<topic>"` with two
or three synonyms of the topic (the domain word, the screen name, the table name). Past
decisions and known defects are the cheapest facts you will find. Engram is history, not
truth: every fact you keep from it is re-checked in the code.

**2. The graph, then the code.** Graphify is the only discovery graph (CLAUDE.md, Discovery):

- `harness/run locate "<two to four words of the code> <the user's words>"` when the request names no file or symbol:
  it ranks the files to start from. Both languages together find more than either.
- `graphify explain "<entry symbol>"` on each entry point: the page or route composer, the API
  controller, the service, the table.
- `graphify affected "<symbol>" --depth 1` on each: who depends on it, which tests guard it.
- grep only for what the graph does not index: routes, UI strings, permissions, config.

**3. The written rules.** Read what governs the area, and only that:
`docs/project/PROGETTO.md` (purpose and rules), `GLOSSARY.md` (vocabulary) and `docs/adr/`
(decisions) when they exist, and `docs/slices/*/MAP.md` of earlier slices on the same
topic.

**4. Write the three sections**, every claim with `file:riga`:

- `## Cosa esiste oggi` — behaviour a user can observe today: screens and tabs, fields, actions,
  who may do what (roles, guards, data isolation), states and transitions, data it reads and writes.
- `## Regressioni da proteggere` — the tests that guard that behaviour, by path, and the
  behaviours with NO test that must not change anyway. This list becomes the regression half
  of EXIT.md.
- `## Domande aperte` — only what the code and the documents cannot answer. Each question
  carries a concrete example and a recommended answer, so the user can reply in one word.
  Write `Nessuna.` when there is none; do not invent questions.

**5. Then Wayfinder.** Each ticket it produces must name the item of «Cosa esiste oggi» it
extends or changes. A ticket that rebuilds something already listed there is dropped, not
renamed.

## Example — «arricchire la scheda cliente»

The shape, not the findings — run the procedure for the real ones.

Cosa esiste oggi:
- `src/pages/CustomerDetailPage.tsx:84` — the «Dati cliente» Tabs, built from
  `visibleTabs`: which tabs exist, and which role sees which, is read from there, not guessed.
- who reads and writes the record: the guards found with `graphify explain` on the
  controller and the table.
- what `mem_search "scheda cliente"` returns, each item re-checked in the code.

Regressioni da proteggere:
- the customer-detail tests and the permission tests of the customer table, by path.

Domande aperte:
- «I contratti vanno in una scheda nuova o dentro una esistente? Esempio: contratto annuale
  con scadenza. Consiglio: dentro la scheda dei documenti, se la ricognizione la
  trova già con il caricamento file.»

## Never

- Never skip a step because the topic "looks new": the check is what proves it new.
- Never put a claim in «Cosa esiste oggi» without `file:riga` — a remembered fact is a guess.
- Never ask the user what a file can tell you.
