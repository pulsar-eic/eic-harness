# Design system

## Creare

Solo quando l'utente ha scelto «crealo tu», dopo `direzione.md`.

1. **Token** in un file CSS che lo stack può importare (`design/tokens.css` se il progetto è vuoto). Nomi obbligatori, colori in
   esadecimale a sei cifre:

   `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-primary`,
   `--color-on-primary`, `--color-danger`, `--color-on-danger`, `--color-success`, `--color-on-success`, `--color-focus`,
   `--font-body`, `--space-1` … `--space-6`, `--radius-control`, `--duration-fast`, `--duration-base`, `--ease-standard`

   Tema chiaro in `:root`; quello scuro, se serve, ridichiara tutti i colori in `[data-theme="dark"]`. Dentro
   `@media (prefers-reduced-motion: reduce)` le durate valgono `0.01ms`.
2. **`DESIGN.md`**: direzione in cinque righe, tre principi al massimo, token e a che cosa servono, caratteri, spazi, componenti
   con i loro stati, che cosa non fare, `## Gusto`, `## Modifiche`. Solo componenti che esistono: nascono con la prima
   schermata che li usa.
3. **Prova**: `node harness/design-check.mjs`. Si correggono i valori, mai le soglie.
4. **Pagina campione** statica con colori, testi, pulsanti, campi, una tabella e i quattro stati: `harness/run look`, poi apri le foto. Con un tema scuro anche `harness/run look --dark --name scuro`.
   È una prova, non una rotta del prodotto.
5. `harness.config.json`: `status: "created"`, `source`, `tokens`. Poi `harness/run instructions`.

## Ricavare

Il programma c'è già, le regole non sono scritte: «metti ordine», «sembrano programmi diversi», o una revisione che non trova una fonte.

1. `harness/run look <una pagina per forma> --name sistema`: in fondo c'è dove la stessa cosa ha un aspetto diverso. Nel codice cerca token, tema e componenti condivisi, e chi li usa davvero.
2. Per ogni ruolo (titolo, testo, pulsante principale, campo, riquadro, stato, tabella) una riga: valore · dove è scritto · quante pagine lo usano · quali se ne staccano.
3. Diventa regola ciò che è dichiarato, o che quasi tutte le pagine fanno uguale. Un valore ripetuto per caso non è una scelta: va fra le domande.
4. Mostra all'utente l'elenco con le domande («due altezze dei campi: 44 in quattro pagine, 36 in una. Tengo 44?»). Dopo il sì scrivi `DESIGN.md` come sopra, con i nomi che il codice usa già.
   In `harness.config.json`: `status: "existing"`, `source: "DESIGN.md"`, senza `tokens`: i nomi obbligatori e `design-check` valgono solo per un sistema creato qui sopra.
5. Il codice non cambia qui. Ciò che si stacca diventa un elenco per `ui-correggi.md`.

## Cambiare

Solo quando l'utente lo chiede.

1. Ripeti che cosa cambia e che cosa resta. Con «più moderno» mostra due immagini.
2. Cerca chi usa il token o il componente ed elenca le schermate toccate. Fotografale prima.
3. Cambia la fonte, non le schermate. Un token rinominato o tolto si aggiorna ovunque nello stesso lavoro.
4. `node harness/design-check.mjs`, poi `harness/run look --against` su almeno due schermate.
5. Una riga in `## Modifiche`: data, che cosa, perché.

Con `status: "existing"` la fonte è dell'utente: mostra la modifica e aspetta il sì prima di scriverla.
