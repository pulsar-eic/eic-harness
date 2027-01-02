# UX: realizzare un percorso nuovo

Prima del codice e prima dell'aspetto. Serve quando nasce una schermata o un flusso, o quando cambia il modo di fare un lavoro.
Un campo in più, un testo, un pulsante spostato: non serve, si fa e si guarda.

## Procedura

1. **La situazione**, in quattro righe: chi; dove e con che cosa (telefono in piedi, computer in ufficio); quale lavoro deve finire,
   senza nominare il prodotto; che cosa usa oggi al suo posto (carta, messaggi, un foglio di calcolo) e che cosa quello fa meglio.
   Ciò che non sai è una domanda con la tua risposta consigliata, non un fatto.
2. **La promessa**, una frase con le parole di chi la usa: «Apro e vedo chi non ha segnato le ore». Ogni parte della pagina la serve o
   è di troppo. Se ne servono due, di solito sono due pagine.
3. **Il percorso**, dalla prima entrata alla fine. Per ogni passo: che cosa vede, che cosa crede, che cosa può fare, che cosa succede dopo.
   - **Entrate**: menu, collegamento in un messaggio, notifica, indietro, pagina ricaricata, accesso scaduto. Ogni regola vale da tutte.
   - **Condizioni**: primo uso, niente dati, tanti dati, rifiutato, senza permesso, senza rete, già fatto da un altro, ripreso domani.
   - **Errori**: prima rendili impossibili (scelta invece di testo libero, valore già proposto), poi rimediabili (annulla), poi spiegati.
     Un blocco non deve fermare un dato giusto. «Annulla» solo se nessun altro si è già basato su quel risultato.
   - **Parole esatte** di titoli, pulsanti ed errori. Una cosa ha un nome solo in tutto il prodotto. Scritte le frasi, togline metà:
     benvenuti e istruzioni non li legge nessuno.
4. **Due percorsi diversi**: per che cosa viene prima e per chi fa la fatica, la persona o il programma. Conta passi, scelte e cose da
   ricordare fino al risultato. Tieni il più corto che non nasconde costi, errori o conseguenze.
5. **Bozza navigabile** del percorso scelto, in `.harness-look/bozze/<nome>/`: pagine statiche in grigio (prova il percorso, non l'aspetto: quello viene dopo e non resta grigio), parole vere, dati di prova scomodi, e almeno un errore e un vuoto.
   Niente colori né rifiniture: qui si prova il percorso.
6. **Prova a freddo** (`prova-a-freddo.md`) sulla bozza. Dove si ferma o sbaglia, cambia il percorso, non aggiungere una spiegazione. Due giri al massimo.
7. **Scrivi** `docs/ux/<nome>.md` e mostralo con la bozza; le foto approvate vanno in `docs/ux/foto/`. È la fermata di questo percorso:
   al sì scrivi «Stato: approvato il …». Con «fai tu» lo scrivi subito e prosegui; con la squadra vale `squadra.md`, passo 4: se l'utente è presente, sceglie.

## Che cosa resta scritto

```markdown
# Percorso: <nome>
Stato: bozza | approvato il <gg/mm/aaaa>
Per chi e quando: … · Promessa: «…» · Oggi usa: …
## Passi            numero, che cosa vede, che cosa fa, che cosa succede
## Condizioni       condizione → che cosa si vede, con le parole esatte
## Criteri
- P1: da <entrata>, <persona> riesce a <risultato> senza <fatica o errore>
- P2: …
## Scartato         l'altro percorso e perché
## Da provare con persone vere
```

## Dal percorso al PASS

I criteri, al massimo sette, compresi almeno un errore e un vuoto, passano in «Esito voluto» di `intent.md` con parole semplici e in `EXIT.md` così:

- `<nome>/P1 (T2): …` sotto il ticket che lo realizza; `<nome>/P3 (fuori): <motivo>` se l'utente ci ha rinunciato. `harness/run validate` ferma
  il piano se un criterio manca o il percorso non è approvato.
- Il ticket lo prova con un passo `{"photo":"<nome>-p1"}` alla fine del suo tratto di `--journey`: senza quella foto `verify` non parte.
  Ciò che non si può fotografare: `Senza foto <nome>/P1: <motivo>`, e lo prova un test.

Poi l'aspetto: `ui.md`.
