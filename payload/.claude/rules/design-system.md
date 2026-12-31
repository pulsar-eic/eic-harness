---
paths: ["**/*.tsx", "**/*.jsx", "**/*.vue", "**/*.svelte", "**/*.html", "**/*.css", "**/*.scss"]
description: User interface follows the design system of this project
---

You are touching a user interface. The design system is the one named in `harness.config.json`
(`designSystem`): load the `project-design-system` skill before writing. With `undecided`, ask the user first
through `avvia-progetto`; never choose a style silently.

Before the commit closes, run the `ui-audit` skill on the surface you changed. Skip it only when the
change cannot alter what renders, and say so.
