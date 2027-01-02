# Platform: what the browser already does

Use it before writing or correcting a component with behaviour of its own: dialog, menu, popover, tooltip, tabs, table, select,
form validation, autofill, drag, carousel, sticky parts, scroll effects, transitions, dark mode, loading speed. Not for
spacing, colour, copy or a component the project already has.

**Everything here is in English**: query, results and guides. Translate the need first, whatever language the user writes in;
then answer the user in their own language.

1. Name the capability in 2-5 plain English words, one at a time, without framework, library or product names:
   «una tabella che si ordina» → `sortable table`; «conferma prima di eliminare» → `confirm dialog`; «il menu esce dallo schermo» → `menu anchor positioning`.

   ```bash
   harness/run web search "confirm dialog"
   harness/run web retrieve dialog
   ```

2. Choose by description. Retrieve one guide, two at most for each component: they are long. One more only when a guide
   sends you to it for a fallback you need. Short guides are printed, longer ones saved in `.harness-look/web-guides/`: open those whole with Read.
   If nothing fits, rephrase once with the name of the component, then go on without. Never force a guide.
3. Apply it inside the project:
   - The approved path, `DESIGN.md` and the shared components win over the guide. Take behaviour, accessibility and support from it, not its look.
   - Keep the fallback the guide asks for, unless the project says which browsers it supports.
   - A polyfill or a library is a new dependency: it needs the user's yes.
   - A component of the project that already works is not rewritten to be more modern.
   - The examples are plain HTML, CSS and JS: write them in the idiom of this project.
4. Cover what the guides leave out: missing values in a sort, a failed save or deletion, and where the keyboard focus goes when the
   control that opened a dialog is gone. Safari does not focus a button pressed with the mouse: focus it before opening a dialog.
5. Prove it as always, with `harness/run look` and by pressing the control. The guide is not a proof.

Exit 1: a guide was not given, the message says why; the other one, if asked together, is there. Exit 2: the query is not in English or the command is wrong, fix it. Exit 3: the guides are not available here, go on without and say so.
An experimental guide is refused unless the project already accepts them in its `.mwgrc`: build what works in every browser, never run the package through `npx` to get around it.
