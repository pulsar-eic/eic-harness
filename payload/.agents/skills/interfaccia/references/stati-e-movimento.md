# Stati e movimento

## Ogni comando

Scrivi la tabella prima del codice; poi provala con `harness/run look --journey`.

| Stato | Che cosa si vede |
|---|---|
| riposo, tastiera, premuto, disattivato | quattro aspetti distinti; disattivato dice perché |
| in attesa | reazione entro 400 ms, stesso ingombro, seconda pressione ignorata |
| lento | dopo circa 2 secondi che cosa sta succedendo; dopo 10 come uscirne |
| riuscito | solo dopo la conferma, con il passo successivo |
| rifiutato | che cosa non va, accanto al campo, e come correggere; i dati scritti restano |
| nessuna risposta | «non so se è arrivato» è diverso da «rifiutato»: controlla prima di riprovare |
| senza rete | che cosa è solo su questo dispositivo; mai «inviato» |

Annulla per ciò che si può disfare davvero, conferma con le conseguenze per ciò che non si può o su cui altri si sono già basati.
Se «Annulla» compare dove c'era il comando, un secondo tocco lento lo disfa: resta visibile ma fermo 1,5 secondi. Si prova premendo due volte nello stesso punto a 150, 800 e 1300 ms (`{"again":["text=Salva",800]}` in un percorso) e rileggendo il dato dal server.
Riprovare usa lo stesso identificativo: due pressioni, un solo invio. Dopo il primo tocco, sotto il dito non compare un'azione pericolosa.
Se la persona cambia idea a metà (acceso e subito spento) vince l'ultima scelta. Un errore si mostra uscendo dal campo, non mentre si scrive.

## Ogni zona con dati

Arrivo: la forma di ciò che sta arrivando, senza salti. Vuoto: che cosa ci sarebbe qui e l'azione per crearlo. Nessun risultato: quale
filtro togliere. Errore: causa e rimedio, il resto della pagina vivo. `data ?? []` trasforma un errore in un elenco vuoto: è un difetto.

## Movimento

Quanto, lo dice il livello scelto in `materia.md`. Dove: un cambio di posto o di stato si fa vedere, così si capisce che cosa è successo.
Fermi i numeri e i testi che si stanno leggendo; ciò che si usa cento volte al giorno risponde in 100–150 ms, e se qualcosa cambia di posto lo mostra senza farsi aspettare.

| Uso | Durata |
|---|---|
| pressione, passaggio del mouse | 100–150 ms |
| menu, suggerimento | 150–200 ms |
| finestra, pannello | 250–300 ms |

- Durate e curve dai token. Curva che rallenta alla fine; uscita più breve dell'entrata.
- Solo `transform` e `opacity`; altezza soltanto per ciò che si apre sul posto. Mai `transition: all`.
- Entra da `scale(0.95–0.97)` e trasparente, mai da zero; un menu cresce dal suo pulsante.
- Ciò che si ripete si può interrompere: `transition`, non `@keyframes`.
- Con «riduci movimento» gli spostamenti spariscono, la dissolvenza può restare.
- Si guarda con `harness/run look <pagina> --motion`: le altre foto sono ferme.
- All'apertura di una pagina di lavoro al massimo una entrata breve (`materia.md`), mai un'attesa.
