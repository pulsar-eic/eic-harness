# Lavori di prova sul backend

Otto piccoli progetti finti. L'agente riceve un ticket già approvato, lavora in una copia e viene giudicato
da test che non vede. Servono a dire se una modifica all'harness migliora davvero il codice del backend.

`npm test` prova i casi senza modello: la soluzione giusta passa, quella ovvia no.

**Con un modello ogni prova consuma l'abbonamento.** Prima un caso solo, poi si guarda quanto è costato.

1. Un progetto vuoto con l'harness installato:

   ```bash
   mkdir prova && cd prova && git init -b main && git commit --allow-empty -m inizio
   /percorso/eic-harness/install.sh .
   ```

2. In `harness.config.json`: `"configured": true`, una `description`, `designSystem.status` a `"none"`.
   Poi `harness/run instructions`; `harness/run validate` deve passare. Poi `git add -A && git commit -m harness`.
3. Dal repository di eic-harness:

   ```bash
   node test/backend/run.mjs --project /percorso/prova --out costo.json --only accessi-letture --runs 1
   node test/backend/run.mjs --project /percorso/prova --out oggi.json
   ```

Se il giro si ferma, per esempio per il limite d'uso, lo stesso comando riprende da dove era arrivato e rifà
solo i casi cambiati nel frattempo; le risposte di prima restano nel file, fuori dal conto. Una risposta
pagata che non si è potuta giudicare resta in `unjudged`. Un file di risultati vale per un solo harness: versione e file committati.
`withoutCost` conta le prove di cui non si sa il costo, per esempio quelle scadute; `models` dice quali
modelli hanno risposto: due giri si confrontano solo se sono gli stessi.

Prima di contare un fallimento si legge `answer`: un agente che ha fatto una domanda, o a cui è mancato un
permesso, non ha sbagliato il backend. `diff` è il codice che ha scritto: dice quale strada ha dimenticato.
`looked` è dove ha guardato: una prova che ha aperto questa cartella non vale.
