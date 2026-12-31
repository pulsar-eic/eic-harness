# Rubric

## The fifteen dimensions

Walk the surface once per dimension, at the widths it is actually used at. Four of them — empty,
loading, error, density — rarely have an automatic gate, and they are where a screen usually breaks
first.

1. **Visual hierarchy** — does the most important thing on the screen read first?
2. **Spacing and rhythm** — the gap between groups is at least twice the gap within one, or the
   grouping reads as noise.
3. **Typography** — scale, weight and leading from the token layer; no size invented at a call site.
4. **Colour** — semantic roles only; state never carried by hue alone.
5. **Alignment and grid** — numbers trailing, text leading; nothing optically adrift.
6. **Components** — canonical ones, from the design system. A local re-implementation of something it
   owns is a finding on its own.
7. **Iconography** — one icon family, the one of the design system. Never an emoji as an icon.
8. **Motion** — see the Frequency rule. On a surface used all day, the correct amount is usually
   none.
9. **Empty state** — does it say what would be here, and offer the one action that creates it?
10. **Loading state** — does it hold the layout, or does the page jump when data lands?
11. **Error state** — does it name the cause and the remedy, or only apologise?
12. **Dark mode** — if the project has one: a full redeclaration, not a filter over light.
13. **Density** — fits where the product is used; it changes heights, never accessibility.
14. **Responsiveness** — 320 · 390 · 768 · 1024 · 1440 · 1920, plus zoom 200% and 400%. Breakpoints
    come from where the content stops fitting, not from a device preset.
15. **Accessibility** — the numbers in `rules.md`. Hand the mechanical half to axe; audit what axe
    cannot see.

## The reduction filter

Before proposing an addition, ask of what is already there: **can this be removed without losing
meaning?** If yes, removing it is the finding. A screen gets better more often by losing an element
than by gaining one.

Then: is this decoration, or does it encode information? Borders, dividers, numbering, eyebrows and
badges earn their place by carrying something. Numbered markers (01 / 02 / 03) are only correct when
the content really is a sequence.

## Severity, strictly

- **Fase 1** — actively hurts usability or breaks consistency. Content clipped, overlapped or
  unreachable at 320px or 200% zoom; a value truncated with no way to read it; a destructive action
  with no confirmation; an error that names no recovery; a state carried by colour alone.
- **Fase 2** — does not hurt, but is clearly below the standard the rest of the product holds.
- **Fase 3** — already correct, not yet excellent.

A finding without a phase is an opinion.

## Writing a finding

Every finding names a measurable change. The difference is not style, it is whether someone else
can execute it without asking you a question.

- **Bad:** "le card sembrano un po' strette"
- **Good:** `OrderCard.tsx:42` — `padding: var(--space-3)` dove il resto della griglia usa
  `--space-4`; il disallineamento è visibile a 1440px accanto a `CustomerCard`.

- **Bad:** "migliorare lo stato vuoto"
- **Good:** `OrderListPage.tsx:118` — lo stato vuoto rende `null` quando `data` è `[]`, quindi chi
  non ha ordini vede una pagina bianca invece di `EmptyState` con l'azione «Crea ordine».

No "feels" without a measurement attached.
