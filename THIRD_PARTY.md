# Componenti di terzi

Il pacchetto non contiene questi componenti: l'installatore li scarica dagli autori alla versione indicata
in `lock.json`. Ognuno resta sotto la propria licenza. In `patches/` ci sono solo le nostre correzioni.
`payload/*/skills/motion-craft` è un riassunto adattato da emilkowalski/skills (MIT, © 2026 Emil Kowalski).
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
| Plugin Codex | openai/codex-plugin-cc | 1.0.6 |
| Plugin Caveman | JuliusBrussee/caveman | 5.1.0 |

## Skill

La licenza e' letta dal file LICENSE del repository al commit indicato. Dove non e' dichiarata, chiedi
all'autore prima di ridistribuire la skill con il tuo progetto.

| Skill | Repository | Commit | Licenza |
|---|---|---|---|
| a11y-debugging | ChromeDevTools/chrome-devtools-mcp | a14ac44b81cb | Apache-2.0 |
| caliper | oyerindedaniel/caliper | c01d080057be | MIT |
| caveman | JuliusBrussee/caveman | c5fea1e0b4f1 | Apache-2.0 |
| chrome-devtools | ChromeDevTools/chrome-devtools-mcp | a14ac44b81cb | Apache-2.0 |
| domain-modeling | mattpocock/skills | 349eb107553f | MIT |
| frontend-ui-engineering | addyosmani/agent-skills | 57d90c8b288b | MIT |
| grilling | mattpocock/skills | 349eb107553f | MIT |
| karpathy-guidelines | szkocot/andrej-karpathy-skills | 64723a49ea61 | non dichiarata nel repository |
| playwright | Gentleman-Programming/gentleman-skills | c8036a378936 | MIT |
| prototype | mattpocock/skills | 349eb107553f | MIT |
| pytest | Gentleman-Programming/gentleman-skills | c8036a378936 | MIT |
| research | mattpocock/skills | 349eb107553f | MIT |
| security-and-hardening | addyosmani/agent-skills | 57d90c8b288b | MIT |
| test-driven-development | addyosmani/agent-skills | 57d90c8b288b | MIT |
| ui-states | prabinpebam/design-library | 418be47b04ae | MIT |
| wayfinder | mattpocock/skills | 349eb107553f | MIT |

## Inclusi nel pacchetto

- `payload/.claude/agents/`: due agenti adattati da affaan-m/ECC (MIT), avvisi in `THIRD_PARTY_NOTICES.md`.
- `payload/*/skills/ponytail`, `napkin` e `payload/harness/vendor/self-improve`: con il loro file LICENSE.

## Avvisi MIT

Valgono per le parti adattate (`motion-craft`, `to-tickets`) e per il testo originale citato in `patches/`.

```text
MIT License

Copyright (c) 2026 Emil Kowalski (emilkowalski/skills)
Copyright (c) 2026 Matt Pocock (mattpocock/skills)
Copyright (c) 2026 Daniel Oyerinde (oyerindedaniel/caliper)
Copyright (c) 2026 Prabin Pebam (prabinpebam/design-library)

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
