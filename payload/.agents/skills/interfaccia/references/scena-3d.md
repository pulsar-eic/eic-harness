# Scena 3D: oggetti che sembrano veri, fatti qui

Solo al livello «scena» di `materia.md`, e solo se il prodotto parla di cose che si vedono: mobili, macchine, pacchi, stanze, attrezzi. Se ci sono le foto vere dell'utente, vincono loro.
Un gestionale di tabelle ha lo stesso diritto a un momento: un grafico, una linea del tempo, o un oggetto del mestiere disegnato in SVG **dai dati** (un contenitore con tanti posti quanti pezzi servono). Cambia a ogni riga, quindi non è un'immagine ferma e questo comando non serve.

`harness/run scene mobili.json --out src/img` crea un `.webp` trasparente per ogni oggetto, con la sua ombra, e `stanza.webp` per il fondo. Nessuna libreria nel prodotto: sono immagini ferme.
Prima `--quality draft`, guarda, correggi; alla fine senza.

```json
{
  "turn": -24,
  "materials": {
    "noce":   { "kind": "wood",  "color": "#66462f", "color2": "#9d7a59" },
    "rovere": { "kind": "wood",  "color": "#ae8f68", "color2": "#d3b590" },
    "ottone": { "kind": "metal", "color": "#e8c489" },
    "lino":   { "kind": "cloth", "color": "#e4e0d8" },
    "muro":   { "color": "#4b6a5c" }
  },
  "room": { "wall": "#476359", "floor": "noce" },
  "objects": {
    "tavolo": [
      [0, 0.72, 0, 2.1, 0.045, 0.95, "noce"],
      [-0.95, 0, -0.38, 0.075, 0.72, 0.075, "noce"], [0.95, 0, -0.38, 0.075, 0.72, 0.075, "noce"],
      [-0.95, 0, 0.38, 0.075, 0.72, 0.075, "noce"], [0.95, 0, 0.38, 0.075, 0.72, 0.075, "noce"]
    ]
  }
}
```

Ogni blocco: `[centro x, base y, centro z, larghezza, altezza, profondità, materiale]`, in metri; z positivo viene verso chi guarda. `kind`: `plain`, `wood` (due colori), `metal`, `cloth`. Al massimo 90 blocchi per oggetto e 16 materiali.

**Perché sembri vero**: misure vere; spessori sottili (un ripiano 3 cm, non 10); dettagli piccoli nel materiale più chiaro (maniglie, piedini, fughe fra le ante); due o tre segni di vita (libri, una coperta). Dieci–quaranta blocchi bastano.

**Nella pagina**
- Tutti gli oggetti escono nella stessa scala e con i piedi alla stessa altezza: si mettono in fila sul pavimento della stanza, che comincia poco sopra la metà dell'immagine.
- L'ombra va da sinistra a destra e la finestra illumina la metà destra: i titoli stanno a sinistra, sul buio.
- L'oggetto è del dato: cambia o esce quando il dato cambia. Con troppi elementi diventa miniatura in un elenco; senza disegno suo ne ha uno generico.
- `alt=""` se accanto c'è già il nome. `width` e `height` scritti. Tutte insieme sotto 800 KB.
- Un pavimento chiaro in ombra prende il colore della parete: scegli un legno più rosso di quanto sembri giusto.
- In miniatura gli oggetti piccoli si ingrandiscono ritagliando l'immagine, non cambiando le misure.
- È un disegno: dillo all'utente, e proponi le sue foto.
