# La staffetta: chi entra, quando, e come si passa il lavoro

Gli specialisti non passano tutti su ogni pagina: entra il padrone del difetto trovato. Un mestiere, un padrone. Chi corregge non controlla la propria correzione. La squadra intera serve a trovare il livello; poi il livello è scritto, ed entrano in pochi.

## Chi entra

Guarda se c'è `docs/ux/campione.md` con «Stato: approvata». Poi:

| Situazione | Entrano |
|---|---|
| nessuna campione, pagina nuova o da rifare | **squadra intera**: `squadra.md`. Nasce la campione |
| c'è la campione, altra pagina | **squadra corta**: `ux-analyst` → `ux-designer`, una bozza → `frontend-engineer` → `interface-reviewer`, che confronta con la campione. Le domande solo se l'analista ne trova |
| c'è la campione, ma la pagina è di un'altra forma o l'utente vuole un altro stile | squadra corta con tre progettisti e `art-director`; se cambia lo stile si rifà la campione |
| difetti di una pagina | `ui-auditor`, poi i soli padroni dei difetti, poi un controllore |
| un ritocco preciso | il padrone e un controllore |
| un comando che cambia soldi, consegne, dati di altri, o che non si annulla | in più `interaction-designer`, prima del codice: doppio tocco, risposta persa, due persone insieme |

Dalla campione si ripete l'aspetto, non l'importanza: ciò che lì è un particolare quieto, se qui è il lavoro principale diventa un comando che si vede.

Di' all'utente in una riga chi entra e perché. Se la squadra corta si ferma due volte sullo stesso difetto, entra il mestiere che manca, non tutta la squadra.

## Di chi è

| Padrone | Cose |
|---|---|
| `ux-designer` | struttura: che cosa viene prima, che cosa sta con che cosa, che cosa si vede a ogni larghezza |
| `visual-designer` | spazi, caratteri, colori, superfici, icone; token e `DESIGN.md` |
| `ux-writer` | titoli, pulsanti, etichette, errori, vuoti, formati di date e numeri |
| `interaction-designer` | reazione ai comandi, attese, conferme, tastiera, movimento |
| `frontend-engineer` | dati, comportamento, componenti, velocità |
| `art-director` | l'idea e il livello: giudica, non tocca |

## Il passaggio

- **Scrive uno solo alla volta.** Il successivo parte quando il precedente ha finito e le sue foto ci sono.
- Chi riceve **guarda prima il lavoro ricevuto**. Un errore fuori dal suo campo lo rimanda al padrone con la foto, non lo corregge. Un errore nel suo campo lo corregge.
- Chi lascia aggiunge una riga a `docs/ux/studio/<nome>/staffetta.md`:
  `<mestiere> · che cosa è cambiato · perché · che cosa non va toccato · che cosa rimando a chi`.
- **Nessun rimando resta aperto** quando si passa al codice o si chiude: ognuno ha una risposta, anche «no, perché».
- Chi non trova niente da migliorare scrive «niente da cambiare» e passa. È un buon risultato: nessuno tocca per far vedere che c'era.
- L'idea e le scelte dell'utente non si cambiano nella staffetta. Chi le vuole cambiare lo scrive, e decide l'utente.
- Dopo ogni passaggio foto con lo stesso nome più il numero. Se il passaggio ha peggiorato la pagina si torna a prima.

## Correggere

1. **Trova** un controllore: difetto, foto, regola.
2. **Smista** tu, con la tabella sopra. Un difetto con due padroni ne ha uno solo: quello della causa.
3. **Corregge** il padrone, solo quello, con il metodo di `ui-correggi.md`. Difetti di padroni diversi si fanno in fila, in quest'ordine: struttura → aspetto → parole → interazione → codice.
4. **Controlla un altro**: un agente nuovo in sola lettura, con le stesse foto prima e dopo e la regola. Non gli dici che cosa è stato fatto. Risponde: risolto, non risolto, peggio, e dove.
5. «Non risolto» torna al padrone con la prova. La seconda volta va a un agente nuovo dello stesso mestiere, a cui dici che cosa è già fallito.
6. Tre giri in tutto, poi la versione migliore resta e l'utente sa che cosa manca.

## Migliorare a ogni lavoro

Alla fine, sempre, due minuti. Una lezione nasce solo da un fatto: l'utente ha corretto, un controllore ha rimandato indietro, una misura è fallita, una bozza ha perso, `look` dice che un difetto corretto è tornato. Va in `docs/ux/lezioni.md`, sotto il suo padrone:

```markdown
## visual-designer
- Gli importi stanno a destra con cifre uguali. — rimandato due volte, 14/01/2027
```

- Una frase che dice che cosa fare la prossima volta, non il racconto. Se contraddice una vecchia la sostituisce; se è già in `DESIGN.md` non si ripete.
- Al massimo dieci per mestiere: l'undicesima ne fa unire o togliere una.
- Se si può misurare diventa un controllo in `regole.json` ed esce dalla lista (`impara.md`).
- **Ogni agente legge la sua sezione prima di cominciare.** Il controllore legge tutto, e dice se una lezione è stata dimenticata.
- Il gusto si scrive da solo soltanto quando l'ha detto l'utente. Ciò che deduci tu è una domanda.
- Se un mestiere riceve sempre le stesse correzioni in progetti diversi, il difetto è nell'harness: `self-improve` ne fa una proposta, e decide l'utente.
