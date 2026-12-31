---
name: motion-craft
description: Motion and interaction craft. Use when adding or reviewing transitions, animations, press feedback, popovers, drawers, toasts, list entrances or any UI that feels static. Binds every choice to the motion tokens of the project design system.
---

# Motion craft

Distilled from `emilkowalski/skills` (MIT, © 2026 Emil Kowalski: `emil-design-eng`,
`animate/RECIPES.md`, `review-animations/STANDARDS.md`). The project's design system
(`harness.config.json`, `designSystem`) wins over every default below.

## Decide before animating

Ask in order; stop at the first "no".

1. **Frequency.** Used 100+ times a day (row click, filter, keyboard action)? **No animation.**
2. **Purpose.** Does it explain a change of place or state? Decoration alone is not a purpose.
3. **Data.** Numbers or text the user is reading or acting on do not move for style.

## Durations and curves

Take them from the design system tokens. When it has none, propose these there instead of writing
them at a call site:

| Use                        | Duration  | Curve    |
| -------------------------- | --------- | -------- |
| press / hover feedback     | 100–150ms | ease-out |
| tooltip, dropdown, popover | 150–200ms | ease-out |
| dialog, sheet, drawer      | 250–300ms | ease-out |

## Rules

- **Properties:** `transform` and `opacity` only; `height` only for an accordion. Never `width`,
  `top`, `left`, `margin`, `box-shadow` or `filter`.
- **Never from nothing:** enter from `scale(0.95–0.97)` + `opacity: 0`, never `scale(0)`.
- **Origin:** popovers and menus grow from their trigger; dialogs stay centred.
- **Exit faster than enter** (about 75% of the enter duration).
- **Hover** effects only under `@media (hover: hover) and (pointer: fine)`.
- **Interruptible:** repeatable things (toast, toggle, disclosure) use `transition`, not `@keyframes`.
- **Stagger** 30–50ms, only on first load of a small group, never blocking input.
- **Reduced motion:** opacity may stay, movement goes.
- Prefer CSS, then `@starting-style`, then WAAPI; a motion library only for springs, layout or gestures.

## Review checklist (block if any fails)

1. Passes the frequency, purpose and data questions.
2. Tokens only; no literal curve or duration in product code.
3. `transform`/`opacity` only; no `scale(0)`.
4. Correct under `prefers-reduced-motion`, checked in a browser.
5. Interruptible; exit shorter than enter.
6. Nothing depends on hover.
