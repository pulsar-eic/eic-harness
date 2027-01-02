---
paths: ["**/*.tsx", "**/*.jsx", "**/*.vue", "**/*.svelte", "**/*.astro", "**/*.html", "**/*.htm", "**/*.css", "**/*.scss", "**/*.sass", "**/*.less", "**/*.blade.php", "**/*.twig", "**/*.erb", "**/*.hbs", "**/*.ejs", "**/*.heex", "**/*.cshtml", "**/*.razor"]
description: User interface follows the design system of this project
---

You are touching a user interface. The design system is the one named in `harness.config.json`
(`designSystem`): load the `interfaccia` skill before writing. With `undecided`, ask the user first
through `avvia-progetto`; never choose a style silently.

Photograph the page before and after with `harness/run look` and open the photos: `harness/run verify`
refuses a screen without them, and without an outcome for each of the twenty UX laws in `docs/ux/leggi/` (`interfaccia`, guide `squadra.md`). Skip it only when the change cannot alter what renders, and say so in EXIT.md.
