---
name: inquadra
description: 'Turn a loose user request into a short, approved intent.md before any planning or code. Use FIRST when the user describes a change in their own words without naming exactly what to touch ("questa sezione non funziona", "non mi piace com''è fatta", "vorrei cambiare la pagina X", "sistemiamo Y"), on a broad one ("voglio fare un''app", "è lenta", "il codice è un pasticcio", "siamo pronti per andare online?"), when a request may open a new docs/slices effort, and before /ricognizione and /wayfinder. Starts with a triage that skips the brief for small, precise changes. Not for "implementa", "wayfinder N" or "slice <slug>": those are `implementa`.'
---

# Inquadra

The costliest mistake in this repository is planning the wrong thing. «Questa sezione non va»
names no route, no component and no slice, and a planner that guesses fills the gap with an
assumption the user never made. This skill runs first: it looks at the ground, works out what
the user is talking about, and writes a short `intent.md` that every later step reads.

## 1. Triage: brief or skip

Skip the brief when ALL of these hold:

- the target is exact: the user names the file, the visible text, or the route and the element,
  or one graphify/grep query finds a single location;
- the change fits one or two files and reads as a sentence («rinomina il bottone in "Salva"»,
  «il margine della card è troppo largo», «correggi il refuso»);
- it touches none of: domain rules, states and transitions, permissions, data isolation, money, quantities or taxes, migrations, data deletion or retention, a public API
  contract, a new screen or flow;
- the result can be checked in one sentence.

Then say in one line `Inquadra: niente brief — <motivo>` and make the change: no slice, no ticket,
no verifier. A text or style touch-up needs one automatic proof; several go in
`harness/run work steps`. Questions and explanations never need a brief. A request inside a slice that
already exists goes to `implementa`, or reopens a decision in its `MAP.md`; it does not get a
second brief.

Write a brief when ANY of these holds: the target is ambiguous («questa sezione», «la pagina»,
«non mi piace»); the user describes dissatisfaction instead of a change; more than one surface
is involved; behaviour changes; any item of the list above is touched; the request may become a
new effort under `docs/slices/`.

Undecided: run step 2, which is cheap, and decide on what it finds. Still undecided: write it.

**Broad request** about the whole product (new app or site, slow, tangled code, people leaving, ready to go
online): read `references/strade.md` first. It says what comes first and which number proves it. «È pronta?»
goes straight to `references/lancio.md`: a check, not an effort.

## 2. Initial checks (read-only, about ten commands)

The goal is to identify the surface, not to map it: the full inventory is ricognizione's job,
and doing it here writes it twice.

1. `git status --short`: someone else's uncommitted work on the same files is a fact the brief
   carries.
2. `docs/slices/INDEX.md` and `grep -l "<area>" docs/slices/*/MAP.md`: an existing effort on the
   same area changes the next step.
3. `mem_search` with two synonyms of the area (screen name, domain word). Engram is history: a
   fact from it is re-checked in code before it enters the brief.
4. `harness/run locate "<code terms> <the user's words>"`, which also opens the graph-first gate; then
   the visible text the user quoted, or the screen title, with `grep -rn` in the interface
   sources: it is the fastest way from «questa sezione» to a file.
5. `graphify explain "<entry symbol>"` on the page or controller found; one
   `graphify affected "<symbol>" --depth 1` if a change of behaviour is likely.
6. UI: the design system named in `harness.config.json`, for the components involved. A new screen or flow, a new way to do a
   job, or a page the user does not like goes through `interfaccia`, guide `squadra.md`: its questions replace «Domande aperte» here, so the user is asked once,
   and the path approved there gives «Esito voluto» its points. With no interface, nothing.

Stop as soon as the surface, the kind of request and the existing effort (if any) are known.

## 3. Write intent.md

One screen, about 300 words besides the user's own, in the language and terms of the user, who
reads it, corrects it and approves it. The headings stay as below: the harness reads them. It says what is wanted and why, never how.

```markdown
# Intent: <titolo>

Autore: <utente>. Data: <gg/mm/aaaa>. Origine: idea | bug | anomalia | ticket. Stato: bozza.

## Parole dell'utente
> the request, verbatim, never paraphrased

## Problema
<cosa non si può fare oggi, per chi, con quale costo>

## Esito voluto
- <one observable result per point: what a person sees or can do when it is solved>

## Utenti e sistemi toccati
<ruoli e pagine, con il nome che vede l'utente>

## Vincoli
<cosa non deve cambiare, con il motivo; poi «Fuori: …»>

## Domande aperte
- <question, a concrete example, the answer you would pick; «Nessuna.» if there is none>
```

- **«Esito voluto» is the measure of the whole effort**: at the end a separate verifier answers for
  each point whether it is solved (`harness/run intent <slug>`). «Funziona meglio» cannot be judged;
  «il magazziniere vede gli ordini di ieri senza aprire l'Archivio» can.
- **No files, code or commands.** Surface, facts with their `file:riga` and proofs go in `MAP.md`
  («Cosa esiste oggi») and `EXIT.md`. The validator refuses a path or a longer text.
- **Constraints are selected, not dumped**: only the invariants of `CLAUDE.md`, ADRs and memories
  that this request can actually break.
- **Nothing the user did not say goes in as theirs.** Your guess about domain, states, permissions or
  the result is an open question, with a recommended answer the user can accept in one word.
- **Names come from code, schema and ADRs**: no synonyms the repository does not use.

- **A quantity is written with its number of today**, measured, next to the one wanted: «veloce» cannot be judged.

## 4. Confirm with the user, once

Show it to the user, in the language they write in:

- one line: what you understood the user means (surface, kind, size);
- three to six lines: goal, what stays out, how it will be checked;
- the open questions, numbered, with your recommendation.

Blocking questions stop here. Corrections go into the brief; then the brief is final. A second
round only if the user changes the request.

## 5. Where the brief lives and who reads it

- **New effort** (a slice): it IS `docs/slices/<slug>/intent.md`. A folder with only `intent.md`
  makes `harness/run validate` red: never commit it alone; it goes in with `MAP.md`, `TICKETS.md`,
  `FILES.md`, `EXIT.md`.
- **One session, no slice**: the same points, in the chat; no file.
- `Stato: bozza` until the user says yes to the goal and the tickets (`to-tickets`, one yes for
  both), then `Stato: approvato il <gg/mm/aaaa>`. No ticket starts on a draft. After that the text
  changes only when the user changes the request, and it goes back to them.
- **ricognizione** starts from the surface and the facts you found and writes the inventory in
  `MAP.md`.
- **Wayfinder** takes Destinazione from «Esito voluto», Fuori scope from «Vincoli», the first
  decisions from «Domande aperte».

## 6. Prompts to subagents and Codex

Whoever delegates a ticket (`implementa`, the planner, a review) writes the prompt in the same
shape, cut to the ticket, so the subagent gets facts and limits instead of a story:

```xml
<task slice="<slug>" ticket="T1">
  <goal why="...">the ticket goal from TICKETS.md</goal>
  <read>
    <file path="docs/slices/<slug>/intent.md" />
    <file path="..." why="the pattern to follow" />
  </read>
  <scope>
    <modify path="..." />
    <create path="..." />
    <do_not_touch>anything outside FILES.md; git stash; formatters over the whole tree</do_not_touch>
  </scope>
  <constraints>
    <constraint why="...">...</constraint>
  </constraints>
  <verification cmd="..." expect="decisive line" />
  <report>files changed, the decisive output line verbatim, open doubts; no commit</report>
</task>
```

Read every file named in `<read>` before changing anything: an answer about code that was not
opened is a guess.

## Example — «vorrei modificare questa sezione, non funziona bene e non mi piace com'è composta»

Triage: target ambiguous and dissatisfaction instead of a change: brief. The user is on the
customer detail page; after `harness/run locate`, `grep -rn "Dati cliente" src` gives
`src/pages/CustomerDetailPage.tsx` and `graphify explain` names the Tabs composer.
`docs/slices/INDEX.md` shows no open effort on it. Those paths go in `MAP.md`; the brief says «la
pagina del cliente», keeps «non funziona bene» as a blocking question («cosa succede quando non funziona? Esempio: la scheda Documenti
non si apre su telefono. Consiglio: dimmi la scheda e il dispositivo»), and
waits: no «Esito voluto» can be written before the answer.

The shape, not the findings: run the checks for the real ones.

## Never

- Never write a brief for a change that passes the triage: the cost is the user's time.
- Never report as a fact something you did not see in this session.
- Never answer your own open questions to save a round trip.
- Never keep two briefs for one effort: corrections edit the one in `intent.md`.
