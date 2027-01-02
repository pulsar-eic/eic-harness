# Materia: profondità, vetro, luce, movimento

Una pagina può essere giusta e piatta. Questa guida serve a darle corpo senza perdere chiarezza. La leggono `art-director`, `ux-designer`, `visual-designer`, `interaction-designer` e chi costruisce.

## Il livello lo sceglie l'utente

Non si deduce dal tipo di programma e non si decide per lui. Si chiede insieme agli esempi, **con immagini della stessa pagina**, non a parole:

| Livello | Che cosa si vede |
|---|---|
| quieto | superfici piene, righe sottili, movimento solo come risposta |
| vivo | uno sfondo con luce, barre di vetro, pannelli su più piani, passaggi fra uno stato e l'altro |
| scena | come vivo, più un momento d'autore: un oggetto, un grafico o un passaggio costruito per questo prodotto |

Se non risponde si parte da **vivo** e lo si dice. «Moderno», «Apple», «con effetti», «è piatto» vogliono dire almeno vivo. La scelta va in «Gusto». Un programma usato tutto il giorno può essere vivo: cambia dove stanno gli effetti, non se ci sono.

## Due piani

1. **Contenuto**: testi, tabelle, numeri. Superfici piene o quasi, mai trasparenti sotto una tabella o un testo lungo.
2. **Comandi**: barra in alto, barra laterale, barra in basso sul telefono, fogli, menu, avvisi, un foglio breve accanto al contenuto. Stanno sopra il contenuto: **qui va il vetro**, e il contenuto ci scorre sotto.

Un vetro ha bisogno di qualcosa da sfocare: su un fondo grigio uniforme non si vede, ed è solo un grigio più sporco. Quindi prima la luce del fondo, poi il vetro. Mai vetro sopra vetro.

## La ricetta

Valori di partenza, non legge. Diventano token (`--glass-bg`, `--glass-edge`, `--shadow-1…3`, `--light-a`, `--light-b`).

- **Fondo**: due o tre luci larghe e sfumate, in tinte vicine prese dal mondo del prodotto, ferme. Non viola-blu per abitudine.
- **Vetro**: colore della superficie al 60–80% (se sotto passano fogli chiari e il testo è bianco serve l'80%; lo stesso per un testo colorato, che cede prima del nero: misurato), `backdrop-filter: blur(20–40px) saturate(1.4–1.8)`, bordo chiaro interno di 1px in alto, ombra larga sotto. Testo pieno, mai grigio chiaro.
- **Vetro che racconta**: se ciò che sta dietro deve restare riconoscibile (la settimana dopo, ciò che è sospeso) la sfocatura scende a 6–10px. Uno solo per pagina.
- **Bordo che si scioglie**: dove il contenuto entra sotto la barra, una sfumatura invece di una riga.
- **Ombre a strati**: una stretta e una larga, con una tinta del fondo, dalla stessa luce. Tre altezze: appoggiato, sollevato, sospeso.
- **Superfici con corpo**: un riflesso in alto, un tono più scuro in basso, angoli concentrici. Il comando principale si sente premibile.
- **Un momento** (sempre in «scena»; in «vivo» basta un numero o un grafico curato): l'oggetto, il numero o il grafico per cui si apre la pagina. Qui il colore è pieno. Nasce dal dato vero o dal mestiere, non è un decoro accanto e cambia quando cambia il dato. Il meglio è quando **porta lui un'informazione** che prima era solo una parola. Scrivi subito che cosa diventa con zero elementi, con quindici e sul telefono.
- **Misura del momento**: in una pagina di lavoro gli oggetti stanno entro circa un quarto dell'altezza della prima schermata, e la prima riga utile comincia entro la metà. Molto più piccoli perdono forza; sul telefono una miniatura accanto al testo. La misura finale la dice l'utente guardando.
- **Immagini**: se il prodotto parla di cose che si vedono, si fanno vedere: foto dell'utente, o disegni fatti qui (CSS, SVG, 3D reso una volta con `harness/run scene`, `scena-3d.md`: con luce, ombra e materiale veri l'oggetto sembra vero, con il solo tratto resta un'icona). Mai immagini altrui. Un disegno al posto di una foto si dichiara.
- **Numeri e titoli**: un salto di misura netto (almeno 2,5 volte il testo) per la cosa che conta, più stretto fra le lettere quando è grande.

## Movimento

- Si preme e reagisce subito: `scale(.97)` in 100 ms.
- Ciò che cambia stato **si trasforma**, non scompare e riappare: la riga consegnata scivola al suo posto, il numero cambia, il foglio nasce dal pulsante che l'ha aperto (View Transitions, `@starting-style`, Web Animations).
- Molla senza rimbalzo, 300–400 ms; rimbalzo solo dopo un trascinamento. Si può sempre interrompere, e non blocca il comando successivo; fermo resta solo il secondo tocco nello stesso punto (`stati-e-movimento.md`).
- Un vetro con `view-transition-name` può lampeggiare vuoto: per i vetri usa `@starting-style` o Web Animations.
- Un vetro che arriva cambia insieme sfocatura, misura e trasparenza.
- All'apertura una sola entrata breve, sotto i 500 ms in tutto, e mai per ciò che si riapre venti volte al giorno. Nessun movimento continuo.

## Limiti che si misurano

- Testo sul vetro: 4,5:1 nel **punto peggiore** dello sfondo che ci passa sotto. Si fotografa a metà scorrimento, non solo in cima (`{"scroll":0.5}` e `{"photo":"mezzo"}` in un percorso): `look` non lo misura sul vetro.
- Con `prefers-reduced-transparency` e `prefers-contrast: more`, e dove `backdrop-filter` manca, superficie piena. Con `prefers-reduced-motion` solo dissolvenze.
- Al massimo tre vetri grandi nella stessa schermata; niente sfocatura su righe ripetute o su cose che si muovono di continuo. Si animano `transform` e `opacity`; la sfocatura solo su una cosa piccola e per poco.
- La prima schermata **risponde** almeno a quanto rispondeva prima. Può mostrare meno righe di una tabella se il momento dice già quali contano; la tabella comincia comunque lì.

## Prove

1. **È piatto?** Foto in grigio a un quarto della misura: si vedono almeno tre piani? Se no, è ancora piatto.
2. **Si sente la mancanza?** Togli gli effetti: la pagina perde qualcosa, o nessuno se ne accorge? Se nessuno, non erano al posto giusto.
3. **Potrebbe essere di chiunque?** Vetro e luci uguali a ogni altra pagina sono una moda. La tinta, la luce e il momento vengono da questo prodotto.

Restano segni di pagina in serie: viola-blu senza motivo, testo sfumato, aloni colorati attorno a ogni pulsante, vetro su ogni riquadro.
