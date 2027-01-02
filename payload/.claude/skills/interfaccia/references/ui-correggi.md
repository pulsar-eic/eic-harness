# UI: correggere un difetto visto

Una causa alla volta, senza cambiare l'idea della pagina. Ogni difetto va al suo padrone e lo controlla un altro: `staffetta.md`, «Correggere». Parte da una riga di `docs/ux/revisione-ui.md` o dalle parole dell'utente; se non si sa qual è il difetto, prima
`ui-controlla.md`. Se il difetto è la struttura («c'è tutto ma non si trova niente»), non è una correzione: `squadra.md`.

## Procedura

1. **Da dove viene.** Segui il difetto fino alla riga che lo causa e scegli il posto più alto che lo corregge una volta sola:

   | Causa | Si corregge |
   |---|---|
   | manca un valore comune | un token nuovo, con il sì dell'utente (`design-system.md`) |
   | una pagina si è fatta la sua copia | si usa il componente condiviso |
   | il componente condiviso è sbagliato | il componente; prima l'elenco delle pagine che lo usano, tutte fotografate |
   | un errore di quel punto | quel punto |

2. **Foto «prima»** a codice committato, con le stesse pagine, dati, filtri, ordine e larghezze che userai dopo. Un difetto a una larghezza di mezzo, con dati difficili o in uno stato:
   `harness/run look <pagina> --stress --name prima`. Scrivi il numero che deve cambiare.
3. **La correzione più corta**: togliere · usare ciò che il browser fa già (`piattaforma.md`) · riusare · correggere un valore · aggiungere.
   Queste nascondono il difetto e non valgono: `overflow-x: hidden` sulla pagina, `display: none` su ciò che non ci sta, testo più piccolo, `zoom` o `scale()`, un cambio di forma
   messo sulla misura di un telefono, un valore scritto a mano dove c'è un token.
   Una tabella che diventa schede, un menu nuovo, un riquadro che sparisce non sono correzioni: è una scelta da mostrare.
4. **Rifai la stessa foto** con `--against prima`. Il difetto non c'è più, nessun errore nuovo, e ogni altra pagina che usa quel pezzo è rimasta com'era.
5. **Se si giudica a occhio** (gerarchia, spazio, colore) decide un giudice che non sa quale è la nuova: `ux-migliora.md`, punto 6. A parità torna quella di prima.
6. **Il difetto successivo.** Un commit per causa. In ordine: ciò che non si legge o non si raggiunge → ciò che vale su più pagine → gerarchia → rifinitura.

Due tentativi sulla stessa causa senza guadagno: la causa è un'altra. Fermati e dillo.

## Alla fine

Aggiorna la riga in `revisione-ui.md`: corretta, con il commit, o annullata, con il motivo. Un difetto che si può misurare e che potrebbe tornare diventa un controllo (`impara.md`).
