---
name: ui-audit
description: Audit one existing product surface against the design system of this project, and hand back at most three proven findings with an implementation plan. Use when asked to review, improve, refine or clean up a screen, to investigate design-system drift, to check a page before shipping it, or when a ticket touches UI and you want to know what is actually wrong with it. Read-only on product source.
---

# UI audit

Audit a surface that exists. Do not design one. Do not build one.

The design system is the one named in `harness.config.json` (`designSystem`). When it is `undecided`
or `none` there is no contract to audit against: say so and stop.

The job is to find where a screen departs from them, prove it, and stop. A finding you cannot prove
is worse than no finding, because it costs someone a day to disprove.

## Procedure

**1. One surface.** A page, a tab, a dialog. Not "the app". Name its route and its composer file.

**2. Reconstruct the local system before judging it.** Read what governs this surface: the
shared components it uses, the tokens it reads, the design system `source` and
`.claude/rules/design-system.md`.

**3. Three proofs, or the finding does not exist.**

- **Contract** — cite a binding decision for this property and this scope, with `file:line`.
  "Prefer", "generally", a name, an omission, a repetition, and the absence of an exception do
  **not** establish a contract.
- **Runtime** — prove the cited owner, value or behaviour actually reaches this surface, through
  rendering, imports, props, resolved configuration, CSS inheritance or a generated artifact the
  surface loads. Shared names, similar tokens and repository proximity prove nothing.
- **Correction** — one change the evidence requires. Not a direction, a change.

**4. Try to break your own findings.** Re-open every source you cited and argue the other side.
Most candidates die here, which is the point.

**5. At most three.** Order by confidence, user impact, reach, and cost of the correction. If
nothing survives, write `Nessun rilievo sostenuto dall'evidenza.` and stop. Padding a report to
look thorough is how a reviewer learns to skim it.

**6. Prefer the cheaper fix**, in this order — and a fix written at step 5 where step 1 was
available is itself a finding, so report the deletion instead:

1. Delete it · 2. Use the platform · 3. Reuse what the project already has · 4. Correct the value ·
5. Extend an existing component in place · 6. Add something new.

**7. Hand back a plan, do not implement it.** One file under `docs/slices/<slug>/`, written so its
executor has no memory of this conversation:

```
Written against: <commit>
## Evidence chain   surface · problem · design evidence (file:line) · owner · scope · uncertainty
## Decision         the one change
## Reuse            the exact existing token/variant/component + an exemplar file:line
## Changes          per path: change / preserve / verify
## Validation       Repository: <exact command> → <expected result>
## Stop conditions  what makes this plan wrong
```

Ask which finding to plan. Never plan all three at once, and never combine two into one.

## Output

Terse, grouped by file, `file:riga`, in the language of the user. State the issue and its location; skip the
explanation unless the fix is non-obvious. No preamble.

## What this skill must never do

1. **Never propose a new palette, font, spacing scale or token prefix.** Changing the design system
   is a request of the user, handled by the `project-design-system` skill.
2. **Copy, numbers and dates follow `userLanguage`** in `harness.config.json`, never the conventions
   of another language.
3. **WCAG is the gate; APCA is at most a tiebreaker.** Never report a contrast value you did not
   measure, and when a check fails, report the pair and its measured value — do not repaint.
4. **Never rewrite visible text silently.** A quote or dash substitution moves sub-pixel ink and
   breaks a 1%-tolerance visual baseline.
5. **Never create a route, a `?variant=` surface or a scratch page.**
6. **Never delete code outside the finding**, and never touch product source at all: this pass is
   read-only, and the plan is the deliverable.

## Reference

- `references/rules.md` — the measurable rules, by category. Read the category you are auditing.
- `references/rubric.md` — the fifteen dimensions, the reduction filter, and the severity phases.

Read a reference file when you reach its category, not before.
