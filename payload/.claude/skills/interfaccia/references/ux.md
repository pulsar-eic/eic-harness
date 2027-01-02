# UX: funziona per chi la usa?

La revisione. Sola lettura: finisce con un verdetto e un rapporto, non con del codice. Per correggere: `ux-migliora.md`.

## Procedura

1. **Chi e perché.** Da `docs/project/PROGETTO.md` e dalle rotte: chi usa il prodotto, dove (telefono, ufficio,
   all'aperto), i tre–sette lavori per cui lo apre. Se non si capisce fai una sola domanda.
2. **Elenco delle pagine** dal router, raggruppate per lavoro. Per un progetto intero mostra l'elenco e parti da
   quelle dei lavori principali; scrivi quali non hai guardato.
3. **Foto e misure** di ogni pagina scelta con `harness/run look`, telefono e computer.
4. **Prova a freddo** (`prova-a-freddo.md`) di uno o due lavori, quelli in cui un errore costa di più: scrivi il risultato giusto e lancia un agente nuovo per ciascuno.
   Serve a vedere se si capisce; i difetti nascosti li trovi tu al punto 5.
5. **Fai i lavori davvero**, con `--journey`, dall'inizio alla fine. A ogni passo due domande: *come si fa?* (si vede che cosa premere, e che
   cosa farà) e *ha funzionato?* (si vede che cosa è cambiato). Conta i passi e ciò che va ricordato.
   Prova anche la strada sbagliata: campo vuoto, dato errato, doppia pressione, nessun dato, molti dati, senza permesso; `{"go":"back"}`, `reload`, `offline`.
   **Dopo ogni salvataggio riapri e confronta** ciò che hai scritto con ciò che è rimasto, campo per campo: «riuscito» non vuol dire «giusto». Ogni campo con un valore
   normale, uno molto grande, zero, decimali e migliaia; ogni casella da sola e insieme al campo che la accompagna.
6. **Arriva da fuori**: aperta da un collegamento, la pagina dice dove sei, che cosa puoi fare e come torni? Il titolo è quello promesso da chi ti ci ha mandato?
   Ripeti da ogni entrata vera: menu, messaggio, notifica, accesso scaduto. Guarda anche ciò che sta attorno: email, documenti prodotti, primo accesso.
7. **I conti**: ogni numero in evidenza si ritrova nel suo dettaglio, e lo stesso nome vuol dire la stessa cosa in tutte le pagine.
8. **Dai un esito a tutte e venti le leggi** qui sotto, con la prova: `rispettata`, `non applicabile`, `violata, senza danno`, `violata, danno` (`squadra.md`, passo 6).
9. **Prova a smentirti**: riapri foto e codice e difendi la pagina. Ciò che non regge si toglie.
10. **Rapporto** in `docs/ux/revisione-ux.md`, poi fermati e chiedi da quale problema partire.

## Le venti leggi

Come si decide: **M** misurata da `look` · **F** guardata nella foto · **P** provata usando la pagina.

| # | Legge | | Controllo | Attenzione |
|---|---|---|---|---|
| 1 | Bellezza e usabilità | F | ordinata, allineata, nulla di rotto o fuori margine | il bello nasconde i difetti: prova comunque |
| 2 | Hick, scelte | M | una sola azione principale per vista; opzioni rare in secondo piano | non togliere scelte a chi lavora tutto il giorno |
| 3 | Fitts, bersagli | M | con il dito 44 px, con il mouse almeno 24; azione frequente vicina, pericolosa lontana | il collegamento dentro una frase è escluso |
| 4 | Jakob, abitudini | P | menu, ricerca, salvataggio e indietro dove li mettono i programmi che già usano | |
| 5 | Miller, memoria | P | nulla da ricordare fra un passo e l'altro; dati a gruppi | «sette» non è un limite per menu e tabelle |
| 6 | Doherty, attesa | M | una reazione visibile entro 400 ms | è il tempo per reagire, non per finire: il lavoro lungo mostra l'avanzamento |
| 7 | Vicinanza | F | spazio fra gruppi almeno doppio di quello dentro il gruppo; etichetta attaccata al suo campo | |
| 8 | Somiglianza | M | stessa funzione, stesso aspetto; ciò che si preme non somiglia a ciò che si legge | |
| 9 | Area comune | F | bordo o sfondo solo dove unisce cose che vanno insieme | tutto in riquadri = nessun gruppo |
| 10 | Gerarchia | F | a occhi socchiusi si vede prima ciò che conta di più | se tutto è forte, niente lo è |
| 11 | Un po' alla volta | P | prima l'essenziale, il resto a richiesta e con un nome chiaro | mai nascondere errori, costi o conseguenze |
| 12 | Riconoscere | P | scelte, formati ed esempi visibili invece che da ricordare | un'icona sola va capita da chi non la conosce |
| 13 | Isolamento | F | una cosa sola spicca, ed è quella giusta | mai solo con il colore |
| 14 | Picco e fine | P | il momento difficile è aiutato, la fine dice che cosa è successo e che cosa fare ora | |
| 15 | Traguardo | P | nei lavori a passi si vede quanto manca; ciò che è fatto resta fatto | mai un avanzamento finto |
| 16 | Primo e ultimo | F | le voci importanti agli estremi di menu ed elenchi | |
| 17 | Tesler, complessità | P | il programma calcola, compila, propone; la persona decide | |
| 18 | Postel, tolleranza | P | accetta spazi, virgola o punto, date in più modi; l'errore dice come correggere, accanto al campo | tollerante nel formato, mai sui permessi o sui soldi |
| 19 | Occam | F | ogni elemento tolto con la mente: se non manca, è di troppo. Anche le parole: di solito ne basta metà | non togliere funzioni usate |
| 20 | Riscontro | P | ogni azione dice: ricevuta, in corso, riuscita, rifiutata, nessuna risposta | «salvato» solo dopo la conferma del server |

Misura anche ciò che la tabella non dice: tastiera, contrasto, focus, scorrimento laterale, zoom al 200%.

## Gravità

- **4** blocca un lavoro principale, perde o falsa dati. Anche un errore che la persona non nota.
- **3** la rallenta ogni volta o la fa sbagliare. **2** infastidisce, c'è una strada. **1** rifinitura.

Un errore che la persona vede lo segnala; uno che non vede lo porta avanti convinta: a parità viene prima. Un segnale falso si toglie prima di aggiungerne uno giusto.
Stessa gravità: prima ciò che capita a più persone e più spesso. Un problema ripetuto su dieci pagine è uno solo; due cause diverse sono due problemi.
Un'azione che non si disfa e parte senza chiedere sta fra i primi.

## Rapporto

```markdown
# Revisione UX — <data>, commit <sha>
Pagine guardate: … · Non guardate: … · Lavori provati: …
## Verdetto           pronta | non pronta: non lo è con un problema di gravità 4, o con un lavoro principale non finito a freddo
## In breve            tre righe, comprese le cose che funzionano, solo se le hai provate
## Non provato         che cosa, e perché
## Problemi
### 1. <che cosa succede alla persona> — gravità 3
Dove: <pagina, larghezza> · Foto: <file> · Leggi: 10, 13
Prova: misurato | visto | provato: <numero, punto della foto o passi per rifarlo>
Conseguenza: … · Correzione più piccola: … · Tocca: <file:riga>
## Da togliere?        proposte: che cosa, chi ci perde, dove lo ritrova. Decide l'utente
## Da confermare       ciò che è dedotto e chi può dirlo
```

Le foto da conservare si copiano in `docs/ux/foto/`, solo se i dati sono di prova.
