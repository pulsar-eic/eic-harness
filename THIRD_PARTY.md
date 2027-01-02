# Componenti di terzi

Salvo dove è detto, il pacchetto non contiene questi componenti: l'installatore li scarica dagli autori alla versione indicata
in `lock.json`. Ognuno resta sotto la propria licenza. In `patches/` ci sono solo le nostre correzioni.
`payload/*/skills/interfaccia` è scritta da noi e riprende regole e metodi, riassunti e adattati, da:
emilkowalski/skills (MIT: movimento, materiali e molle, gusto che si impara), jakubkrehel/skills (MIT: gravità e correzione più corta; i due lati di ogni cambio di forma, rotto o
sgraziato, dati e stati difficili), ibelick/skills (MIT: le tre prove di un difetto, poche e dimostrate), LeoStehlik/no-slop-ui
(MIT: confronto a parità di condizioni, schermate di lavoro), Dammyjay93/interface-design (MIT: una cosa sola in evidenza),
Nutlope/hallmark (MIT: revisore che vede solo le foto), Owl-Listener (MIT: criteri fissati prima),
ConardLi (MIT: tre direzioni di scuole diverse), Wondel.ai (MIT: gravità delle euristiche, stati di un comando, le due
domande su ogni passo, prova a freddo, soglia fissata prima, confronto alla cieca, regole per iPhone),
dickwu/apple-design-skill (MIT: i due piani, dove va il vetro, valori di partenza), Leonxlnx/taste-skill (MIT: immagini vere, un effetto che regge la pagina),
pbakaus/impeccable (Apache-2.0, © 2025 Paul Bakaus: effetti che servono al lavoro, prova di toglierli, tipi di pagina, intervista a giri brevi, due
giudizi separati, da dove viene uno scarto) e
heydamir/unslop (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/: ordine delle correzioni e segni di una pagina
in serie, riscritti). Nessun autore ha approvato questa versione.
`payload/.claude/ux` **contiene** il testo delle dieci guide di design di Wondel.ai (MIT, © 2025 Wondel.ai sp. z o.o., commit b42b7c3),
senza intestazioni, link a pagamento e note sugli autori; la licenza è accanto ai testi.
`payload/*/skills/to-tickets` è adattata da mattpocock/skills (MIT, © Matt Pocock). Il controllo del lavoro
aperto (`work.mjs`) riprende da leonxlnx/unlazy (MIT) l'idea di bloccare la chiusura del turno; nessun codice è copiato.

L'automiglioramento (`propose.mjs`, `correction-hook.mjs`) riprende idee di NousResearch/hermes-agent (MIT,
© 2025 Nous Research): proposte in attesa, registro con ritorno indietro, limite alle istruzioni sempre in
contesto, skill inutilizzate segnalate. Nessun codice o testo è copiato.

## Programmi

| Programma | Fonte | Versione |
|---|---|---|
| uv | astral-sh/uv | 0.13.9 |
| Engram | Gentleman-Programming/engram | 3.8.0 |
| Gentle-AI | Gentleman-Programming/gentle-ai | 5.3.1 |
| Graphify | PyPI `graphifyy` | 0.9.131 |
| code-review-graph | PyPI `code-review-graph` | 2.4.0.1 |
| Context7 MCP | npm `@upstash/context7-mcp` | 4.9.15 |
| playwright-core | npm `playwright-core` (Apache-2.0) | 1.66.1 |
| axe-core | npm `axe-core` (MPL-2.0) | 4.14.1 |
| modern-web-guidance | npm `modern-web-guidance` di Google Chrome (Apache-2.0) | 1.0.5 |
| Plugin Codex | openai/codex-plugin-cc | 1.0.6 |
| Plugin Caveman | JuliusBrussee/caveman | 5.1.0 |

## Skill

La licenza e' letta dal file LICENSE del repository al commit indicato. Dove non e' dichiarata, chiedi
all'autore prima di ridistribuire la skill con il tuo progetto.

| Skill | Repository | Commit | Licenza |
|---|---|---|---|
| caveman | JuliusBrussee/caveman | c5fea1e0b4f1 | Apache-2.0 |
| domain-modeling | mattpocock/skills | 349eb107553f | MIT |
| grilling | mattpocock/skills | 349eb107553f | MIT |
| karpathy-guidelines | szkocot/andrej-karpathy-skills | 64723a49ea61 | non dichiarata nel repository |
| playwright | Gentleman-Programming/gentleman-skills | c8036a378936 | MIT |
| prototype | mattpocock/skills | 349eb107553f | MIT |
| pytest | Gentleman-Programming/gentleman-skills | c8036a378936 | MIT |
| research | mattpocock/skills | 349eb107553f | MIT |
| security-and-hardening | addyosmani/agent-skills | 57d90c8b288b | MIT |
| test-driven-development | addyosmani/agent-skills | 57d90c8b288b | MIT |
| wayfinder | mattpocock/skills | 349eb107553f | MIT |

## Inclusi nel pacchetto

- `payload/harness/guard-hook.mjs` e le regole sugli errori in `payload/docs/harness/CONTINUITA.md`: adattati da affaan-m/ECC (MIT), avviso in `payload/.claude/agents/THIRD_PARTY_NOTICES.md`.
- `payload/*/skills/ponytail`: con il suo file LICENSE.

## Avvisi MIT

Valgono per le parti adattate (`interfaccia`, `to-tickets`).

```text
MIT License

Copyright (c) 2026 Emil Kowalski (emilkowalski/skills)
Copyright (c) 2026 Peilin Wu (dickwu/apple-design-skill)
Copyright (c) 2026 Leonxlnx (taste-skill)
Copyright (c) 2026 Matt Pocock (mattpocock/skills)
Copyright (c) 2026 Jakub Krehel
Copyright (c) 2026 Julien Thibeaut
Copyright (c) 2026 Leo Stehlik
Copyright (c) 2026 Damola Akinleye
Copyright (c) 2026 Hallmark contributors
Copyright (c) 2026 MC Dean
Copyright (c) 2026 ConardLi
Copyright (c) 2025 Wondel.ai sp. z o.o.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
