# Measurable rules

Only rules that can be decided by looking. The design system of the project wins where it says
something different. What a gate of the project already enforces is not reported again.

## Structure and content handling

- Flex children that hold text need `min-width: 0`, or the row blows out instead of truncating.
- Long ids, codes and URLs need `overflow-wrap: anywhere`; never `word-break: break-all` on prose.
- Truncation hides content. When the hidden part matters, the full value stays reachable.
- Empty and broken are not the same state and must not render the same. `data ?? []` turns a failed
  load into an empty list.
- User-generated content is audited at three lengths: short, average, and ten times the realistic one.

## Accessibility

- Interactive targets ≥ **24×24 CSS px** (WCAG 2.5.8), 44–48px where fingers are the main input.
- A focused control must not be covered by a sticky header, footer or overlay (2.4.11).
- The focus ring is ≥2px **and** ≥3:1 against every background it lands on.
- Focus returns to the trigger when an overlay closes; the background is `inert`; Escape unwinds
  innermost-first.
- `prefers-reduced-motion` sets durations to `0.01ms`, not `none`, so `transitionend` still fires.
- Reflow at **320px** and zoom at **200%/400%** with no horizontal scrolling.
- Errors appear beside their field, `aria-invalid="true"`, `aria-describedby` pointing at the message,
  and focus moves to the first invalid field on submit.
- Icon-only controls carry an accessible name. State is never carried by colour alone.

## Data and typography

- `font-variant-numeric: tabular-nums` on values that change; numbers align to the trailing edge.
- Money, quantities and dates go through one shared formatter, in the locale of the project.
- Line-height ≥ 1.4 for text of three lines or more. Long-form measure 45–90 characters.
- Inputs ≥ 16px on mobile, or iOS Safari zooms the page on focus.
- No raw colour and no raw size in components where a token exists.

## Motion

- **Frequency decides.** A control used 100+ times a day gets no animation at all.
- Animate `transform` and `opacity` only. Never `transition: all`.
- Exits run 20–30% faster than entrances. The state survives the animation not running.

## State, navigation and loss

- URL reflects state: filters, tabs, pagination, expanded panels.
- Destructive actions get a confirmation or an undo window.
- Unsaved work is guarded before navigation. A silent save failure is never success.
- Links are links; actions are buttons. Never a clickable `div`.

## Text

- The button names the action and keeps that name through the whole flow.
- Errors say what to do next and never apologise.
- An empty screen is an invitation to act.
