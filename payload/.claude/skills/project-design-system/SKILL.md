---
name: project-design-system
description: Use, create or change the design system of this project. Use before writing or changing any user interface, when the user has no design system and wants one, and when the user asks to change colours, fonts, spacing, radius, density, motion or a shared component ("cambia il colore principale", "voglio uno stile diverso").
---

# Design system

La fonte è in `harness.config.json`, campo `designSystem`. L'harness non ne impone uno suo.

| `status` | Che cosa fare |
|---|---|
| `undecided` | carica prima `avvia-progetto`: la scelta è dell'utente |
| `existing` | leggi `source` e segui quello; non modificarlo senza richiesta |
| `created` | leggi `source` (di norma `DESIGN.md`) e usa i token di `tokens` |
| `none` | il progetto non ha interfaccia; se ora ne serve una, chiedi come in `avvia-progetto` |

## Usare

- Prima cerca un componente esistente, poi un token esistente. Niente colori, misure, durate o curve
  scritte a mano dove c'è un token.
- Una sola copia di ogni componente condiviso. Se manca una capacità segnala componente, schermata e
  proposta: non crearne una versione locale.
- Ogni componente interattivo ha tastiera, focus visibile, nome accessibile e stati: caricamento, vuoto,
  errore, disabilitato.
- Testi nella lingua di `userLanguage`.

## Creare

Solo quando l'utente ha scelto «crealo tu».

1. **Chiedi il minimo**, in un solo giro: tre aggettivi per il carattere del prodotto, un colore o un
   marchio già esistente, un prodotto che gli piace o che non gli piace, dove si usa (telefono, ufficio,
   all'aperto). «Decidi tu» è una risposta valida.
2. **Proponi una direzione** in poche righe, legata a ciò che il prodotto fa e a chi lo usa: palette,
   carattere, densità, forma. Evita lo stile generico: gradiente viola, tutto in card, tutto arrotondato.
   Aspetta il sì.
3. **Scrivi i token** in un file CSS, dove lo stack li può importare (`design/tokens.css` se il progetto è
   vuoto). Nomi obbligatori, valori colore in esadecimale a sei cifre:

   `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`,
   `--color-primary`, `--color-on-primary`, `--color-danger`, `--color-on-danger`, `--color-success`,
   `--color-on-success`, `--color-focus`, `--font-body`, `--space-1` … `--space-6`, `--radius-control`,
   `--duration-fast`, `--duration-base`, `--ease-standard`

   Il tema chiaro sta in `:root`. Se serve quello scuro ridichiara tutti i colori in `[data-theme="dark"]`.
   `prefers-reduced-motion` porta le durate a `0.01ms`.
4. **Scrivi `DESIGN.md`**: principi (tre al massimo), token con il loro uso, tipografia, spazi, componenti
   di base con stati, accessibilità, cosa non fare, `## Modifiche`. Niente componenti che non esistono.
5. **Prova**: `node harness/design-check.mjs` controlla che i token ci siano e misura i contrasti WCAG.
   Correggi i valori finché passa, senza cambiare le soglie.
6. **Mostra**: una pagina HTML statica con colori, testi, pulsanti e campi, aperta nel browser a 390 e
   1440 px. È una prova da guardare, non una rotta del prodotto.
7. Aggiorna `harness.config.json`: `status: "created"`, `source`, `tokens`.

I componenti nascono con la prima schermata che li usa, non prima.

## Cambiare

Soltanto quando l'utente lo chiede.

1. Ripeti con parole tue che cosa cambia e che cosa resta. Con una richiesta vaga («più moderno») proponi
   due varianti concrete.
2. Cerca chi usa i token o il componente ed elenca le schermate toccate.
3. Cambia il valore nella fonte, non nelle schermate. Rinominare o togliere un token richiede di aggiornare
   tutti gli usi nello stesso lavoro.
4. `node harness/design-check.mjs`, poi guarda almeno due schermate prima e dopo.
5. Aggiungi una riga in `## Modifiche` di `DESIGN.md`: data, cosa, perché.

Con `status: "existing"` la fonte è dell'utente: mostragli la modifica e aspetta il sì prima di scriverla.
