# iPhone e iPad

Per app native (SwiftUI, UIKit). Un sito aperto dal telefono segue `ui.md`. I tre percorsi UX restano gli stessi; qui c'è ciò che cambia.
Prima leggi la versione minima di iOS del progetto: una funzione più nuova vuole un'alternativa. Nel dubbio vale la documentazione di Apple, non la memoria.

## Regole

- **Navigazione**: 2–5 schede in basso, senza «Altro»; ogni scheda ricorda dov'era. Si entra con `NavigationStack`, un compito breve si apre in un foglio.
  Il menu a tre linee non è di casa. Indietro è quello del sistema, e lo scorrimento dal bordo funziona sempre. Su iPad elenco e dettaglio affiancati
  (`NavigationSplitView`), con una scritta quando non è scelto nulla.
- **Entrate**: collegamento, notifica, widget e riapertura portano al punto giusto, con la via per tornare, anche se l'accesso è scaduto o il contenuto non c'è più.
- **Comandi del sistema** prima dei propri: portano con sé accessibilità, gesti e aspetto della versione di iOS. Niente sfondi dietro le barre: le disegna il sistema.
- **Dito**: almeno 44×44 punti; azione principale in basso. Un gesto è una scorciatoia: la stessa azione ha anche un comando visibile.
- **Testo**: stili del sistema (`.body`, `.headline`), mai misure fisse. Alla grandezza massima il testo va a capo e le righe affiancate si impilano, non si tagliano.
- **Colore**: `Color(.label)`, `Color(.systemBackground)` o colori con versione chiara e scura nel catalogo. Mai solo il colore per dire uno stato.
- **Bordi sicuri**: lo sfondo può arrivare al bordo, i comandi no.
- **Tastiera** adatta al dato (`.decimalPad`, `.emailAddress`), riempimento automatico (`.textContentType`), e il campo attivo sempre visibile.
  La tastiera dei numeri non ha Invio: serve un «Fine» sopra.
- **VoiceOver**: ogni comando ha nome, valore e stato; le righe composte si leggono come una cosa sola; le immagini decorative si saltano.
- **Permessi**: si chiedono quando servono, non all'avvio. Se prima c'è una schermata che spiega, ha un solo pulsante «Continua» e non suggerisce la risposta.
  Dopo un no il lavoro ha un'altra strada, e si dice come cambiare idea nelle Impostazioni: cambiarla può riavviare l'app, che deve tornare dov'era.
  Per scegliere una foto o un contatto basta il selettore del sistema, senza permesso. Il testo della richiesta dice a che cosa serve, non «per migliorare l'esperienza».
- **Interruzioni**: telefonata, app chiusa dal sistema, rete che va e viene. Ciò che è scritto si ritrova: se vive solo in `@State` si perde.
- **Ciò che non si disfa**: conferma del sistema, e il pulsante nomina che cosa si cancella o si invia.
- **Widget e attività in tempo reale**: dicono quando il dato è stato aggiornato, e si capiscono anche senza colori.

## Prove

Le misure automatiche di `look` qui non ci sono. Foto dal simulatore, telefono più piccolo e più grande che il progetto sostiene:

```bash
xcrun simctl ui booted appearance dark
xcrun simctl ui booted content_size accessibility-extra-extra-extra-large
xcrun simctl ui booted increase_contrast enabled
xcrun simctl openurl booted "<collegamento>"
xcrun simctl push booted <bundle id> <notifica>.json
xcrun simctl terminate booted <bundle id>
xcrun simctl io booted screenshot <file>.png
harness/run look --photos <file>.png --name <nome>
```

Alla fine rimetti `appearance light`, `content_size large`, `increase_contrast disabled`. Permessi: `xcrun simctl privacy booted reset <servizio> <bundle id>`, poi prova
il sì e il no. `camera` funziona anche se l'aiuto non lo elenca; le notifiche no: si disinstalla e reinstalla l'app. Una foto che prova un criterio si chiama `<nome>-p1.png`.

| Prova | Passa se |
|---|---|
| chiaro, scuro, più contrasto | si legge tutto, nessun colore fisso |
| testo al massimo | niente tagliato, il lavoro si finisce |
| VoiceOver o Accessibility Inspector | il lavoro si finisce senza guardare |
| da un collegamento, da una notifica, dopo la riapertura | stessa regola e stesso punto |
| permesso negato, senza rete | c'è una strada e si capisce |

Di' che cosa hai provato solo sul simulatore: vibrazione, fotocamera, lentezza e sole si vedono solo su un telefono vero.
