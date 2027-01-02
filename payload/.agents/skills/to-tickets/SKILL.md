---
name: to-tickets
description: Turn a finished grill, map or approved plan into TICKETS.md, FILES.md and EXIT.md, get one yes from the user, then start the work. Use when MAP.md has no open decision and no fog left, at the end of a Wayfinder grill, or when the user asks to split a plan into tickets. Not for a change that fits one commit.
---

# To Tickets

Adapted from `to-tickets` in `mattpocock/skills` (MIT, © Matt Pocock): vertical slices, blocking
edges, expand and contract. The files, the format and the single approval are this repository's
(`docs/agents/issue-tracker.md`).

The reader of a ticket is a session that never saw this conversation. If it would have to ask, the
ticket is not finished.

## 1. Check the ground

- `docs/slices/<slug>/MAP.md` has no entry under «Decisioni aperte» and nothing under «Non ancora
  specificato». Otherwise go back to the grill: a ticket never hides a decision.
- Read «Cosa esiste oggi» and «Regressioni da proteggere». Each ticket names the item it extends or
  changes; one that rebuilds something listed there is dropped.
- New screen or flow, or a page to redo: `docs/ux/<nome>.md` exists, says `Stato: approvato`, and `MAP.md` names it. Otherwise `interfaccia`, guide `squadra.md`, first: after the
  tickets the path is already decided by accident.
- Look for the small refactor that makes the rest easy. It comes first, as its own ticket, `Tipo: riordino`.

## 2. Cut vertical slices

- A ticket crosses every layer it needs (data, API, page, test) and leaves something a person can
  see or a test can prove. «All the tables», then «all the endpoints» is not a split.
- It fits one session with room for tests and corrections. Two unrelated goals, or a goal that needs
  «e anche», are two tickets.
- It has one proof: a real command of this repository, red before and green after. A `riordino` is the exception: its tests are
  green before and after, unchanged.
- One or two tickets are a fine result. Do not split to look thorough.

**Wide change** (rename a column, change a shared type): one edit breaks hundreds of callers, so no
vertical slice stays green. Expand: add the new form beside the old. Migrate the callers in batches
by package or folder, one ticket each, blocked by the expansion. Contract: remove the old form in a
last ticket blocked by every batch.

## 3. Order

The order in the file is the order of execution: `next` takes the first ticket whose blockers are
done, top to bottom. Do not write a second «ordine consigliato». Put early what carries the most
risk or unblocks the most. `Bloccato da:` lists only tickets that truly gate this one: decisions are
closed by now, and a false edge stops work that could go on.

## 4. Write the three files

`TICKETS.md`, one `##` section per ticket, never one file per ticket:

```markdown
## T1 — <nome che dice cosa cambia>

Goal: <cosa può fare l'utente quando è finito>
Perche': <la decisione o il fatto di MAP.md da cui nasce>
Leggere: `path:riga`, …
Modificare: `path`, …
Creare: `path`, … | nessuno
Migration: sì, <tabella> | no
Test che deve passare: `<comando>` → <riga decisiva attesa>
Fuori scope: <la cosa vicina che verrebbe voglia di fare>
Bloccato da: T1, T2 | nessuno
Tipo: dati | api | web | app | documenti | difetto | riordino
```

- `Tipo:` picks agent, skills and proof (`harness/ticket-types.json`; `next` prints them).
  Migration, permissions, isolation, access, money, personal data or uploaded files make it `dati`,
  even when the ticket also has a page: then `Tipo: dati, web` (or `dati, app`), so its photos and laws are asked for. The same for a `difetto` seen on a screen. A ticket that is half `dati` and half `web` is usually two.
- Paths are required, unlike in the original skill: they become `FILES.md` and spare the next
  session a search. Open each one before writing it; a path from memory is a guess.
- `FILES.md`: the paths of each ticket, under its name, each in backticks: `risk` ignores the others. A `web` or `app` ticket also lists `docs/ux/leggi/<slug>-<Tn>.md`.
- `EXIT.md`: `Written against:`, «Cosa può cambiare», what a person sees when the work is done, one
  result per line with its ticket and a fixed id (`T1.1`; the verifier compares runs by it), the
  criteria of `docs/ux/<nome>.md` as `<nome>/P1 (T2): …`, or `<nome>/P3 (fuori): <motivo>` (`validate` refuses a missing one), the
  regressions of `MAP.md` with their commands, the commands the verifier will repeat. Every id needs a
  proof, or its ticket does not pass: write a result a test can show. What cannot be proven here gets
  `Non verificabile T1.2: <motivo>`, and the user reads it with the plan. Added later, it needs their yes.

**Sheet of a `dati` or `api` ticket**, in `MAP.md`, before the yes. Five lines, each with the criterion that proves it, or `non riguarda:
<motivo>`. They are where code that works goes wrong in use:

```markdown
## Schede backend
### T2
Letture e scritture: `src/…:40` pagina, `src/…:112` ricerca, `src/…` nuovo
Chi non deve: <ruolo o altro cliente, su ogni lettura> → T2.2
Dato che manca: <che cosa si vede: «non noto», mai 0> → T2.3
Insieme, ripetuto, a metà: <due richieste insieme, la stessa due volte, fermata a metà> → T2.4
Liste lunghe: <limite o pagine; nessuna query per ogni riga> → T2.5
```

Find reads and writes with the graph and a search for the name of the table or field, not from memory: page, list, search, export, file, job,
message. For the fourth line prefer a rule the database keeps (unique constraint, condition in the update, transaction) to a check before
writing, and say what a repeated request answers. An external call has three outcomes: done, refused, not known.
`harness/run validate` checks the form; the verifier looks for the ways you did not list (line STRADE). When it cannot, with the user's yes:
`Non verificabile STRADE (T2): <motivo>` in `EXIT.md`.

## 5. One summary, one yes

First bring «Esito voluto» of `intent.md` in line with the decisions of the grill: a result the user gave
up there goes under «Vincoli» as «Fuori: …», or the final comparison will report it as missing.

Show the user that goal, then a numbered list, one line per ticket: name, what it delivers, what blocks
it. Below it, the riskiest ticket and why. Then ask once, in Italian:

«Questi sono l'obiettivo e i ticket. Con il tuo sì li faccio tutti, uno dopo l'altro, senza fermarmi. Vuoi
cambiare qualcosa?»

Do not ask about granularity, edges and merges separately: choose, and let the user correct. If the
user already said to go on after the plan, that is the yes.

## 6. Start

On the yes: `Stato: approvato il <gg/mm/aaaa>` in `intent.md`, `Stato: pronta` in `MAP.md` and `INDEX.md`, `harness/run validate`, commit the plan,
then load `implementa`, which opens the work on every ticket. Asked only for a plan, stop here.
From Codex, stop here as well: Claude implements.
