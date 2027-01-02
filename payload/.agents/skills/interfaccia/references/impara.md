# Imparare dal progetto

L'utente non deve dire due volte la stessa cosa. Ciò che si impara resta in **questo** progetto: `DESIGN.md` e
`docs/ux/regole.json`. Le istruzioni dell'harness non si toccano: per quelle c'è `self-improve`.

## Che cosa si scrive

| È successo | Che cosa fare |
|---|---|
| l'utente corregge: «no, meno bordi» | correggi, poi scrivi la regola **subito**: l'ha detta lui |
| approva una schermata | una riga in «Gusto»: quale, commit, che cosa la rende giusta |
| scarta una proposta | una riga con il motivo **che ha dato**. Se non l'ha dato scrivi «motivo non detto» |
| tu noti uno schema («sceglie sempre la più fitta») | è una deduzione: chiedi, e scrivi solo dopo il sì |
| lo stesso difetto torna una seconda volta (`look` lo dice da solo: «già corretto una volta, è tornato») | diventa un controllo in `regole.json`, se si può misurare; altrimenti una riga in `lezioni.md` |

Le lezioni di lavoro di ogni mestiere stanno in `docs/ux/lezioni.md` (`staffetta.md`); qui il gusto dell'utente e i controlli.

Una regola parla di una classe di cose («le tabelle non hanno bordi verticali»), non di un punto («togli il bordo a questa»).
Se la correzione può valere solo lì, chiedi: «vale ovunque o solo qui?». Una nuova che contraddice una vecchia la sostituisce: dillo.

## «Gusto» in `DESIGN.md`

```markdown
## Gusto
- Pochi bordi: i gruppi si separano con lo spazio. — «no, meno bordi», 14/01/2027
- Approvata: elenco ordini (a1b2c3d), per la densità. — «così va bene», 15/01/2027
- Scartata: direzione editoriale. Motivo non detto. 15/01/2027
```

Se `DESIGN.md` non c'è (design system `existing` altrove), la sezione sta in `docs/ux/gusto.md`, e chi giudica o disegna legge quella. Massimo trenta righe: oltre, unisci.

## Controlli automatici

`docs/ux/regole.json`: `harness/run look` li applica a ogni foto, e una violazione conta come errore.

```json
[
  { "id": "pochi-bordi", "says": "no, meno bordi", "date": "2027-01-14", "on": "main table td", "css": "border-left-width", "max": 0 },
  { "id": "una-azione", "says": "un solo pulsante blu per pagina", "date": "2027-01-15", "on": "main .btn-primary", "allow": 1 }
]
```

`on` è un selettore. Con `css` si controlla la proprietà come la calcola il browser: `is` valori ammessi, `not` vietati, `min` e `max` in numero.
Senza `css` si contano gli elementi. `allow` è quante eccezioni si accettano.
Prova la regola nuova due volte: deve fallire sulla foto che l'utente ha corretto e passare su quella nuova. Se non si può misurare resta
una frase in «Gusto»: un controllo finto è peggio di nessuno.
