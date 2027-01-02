# Prova a freddo

Chi conosce la pagina non si accorge di dove gli altri si perdono. La fa un agente nuovo, che non ha visto codice, richiesta né tue opinioni.
Dagli solo questo:

```text
Sei <chi>, su <telefono | computer>. Devi: <lavoro, con parole che NON compaiono nella pagina>.
Parti da <indirizzo>. Accesso: <file dei passi>. Dati di prova.
Usa solo `harness/run look <indirizzo> --name freddo-<n> --widths <360 | 1440> --login <file> --journey <file>` e apri le foto con Read. Un passo alla volta:
guarda la foto, decidi, aggiungi il passo al file, rifotografa. Non aprire codice, documenti né altre foto.
Indica i comandi con il nome che si vede: {"click":"text=Salva"}, {"fill":["role=textbox[name=\"Ore\"]","8"]},
{"select":["role=combobox[name=\"Stato\"]","In ritardo"]}, {"press":"Enter"}, {"go":"back"}, {"photo":"passo-1"}. Se un passo non riesce per colpa
dello strumento e non della pagina, scrivilo a parte. Se il lavoro non è salvare qualcosa aggiungi sempre `--read-only`: una pressione che scriverebbe viene fermata.
Per ogni passo scrivi: che cosa credevo · che cosa ho premuto · che cosa è successo · come so che ha funzionato.
Fermati quando pensi di aver finito o dopo tre tentativi senza progresso.
Alla fine: la risposta o il risultato ottenuto; quanto ne sei sicuro; il punto peggiore; una cosa che hai capito male, se c'è.
```

- Il risultato giusto lo scrivi **prima** della prova e non glielo dici. «Ho finito» con un risultato sbagliato è il caso peggiore: gravità 4.
- Un passo fallito per colpa dello strumento non dice nulla della pagina: rifai la prova.
- Un lavoro per agente, un agente nuovo per ogni prova: chi ha già visto la pagina non è più a freddo.
- Un agente legge tutto e non ha fretta: se si perde lui, si perde anche una persona. Se riesce, **non** dimostra che una persona riesca.

## Con persone vere

Per un lavoro importante prepara anche questo, per l'utente: tre–cinque persone che fanno davvero quel lavoro, una alla volta, dieci minuti;
il lavoro detto senza le parole della pagina; chi osserva tace; si segna finito da solo, finito con un risultato sbagliato, non finito.
La soglia si decide prima («quattro su cinque, nessuno con un risultato sbagliato»). Non inventarne mai l'esito.
