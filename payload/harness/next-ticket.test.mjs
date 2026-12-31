import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  doneTickets,
  exitWarning,
  indexRows,
  mapNotReady,
  nextTicket,
  openDecisions,
  parseTickets,
  typeLine,
  resolveEffort,
} from './next-ticket.mjs';
import { deniedCommands, permissionsFor } from './test-evidence.mjs';

const INDEX = `| N | Slug | Titolo | Stato | Planner | Creata |
|---|------|--------|-------|---------|--------|
| 1 | harness-sdlc | Harness | chiusa | Claude | 03/10/2026 |
| 2 | ordini-ricorrenti | Ordini | pronta | Codex | 04/10/2026 |
`;

test('a number is a row of INDEX.md, a slug works with or without a row', () => {
  assert.deepEqual(indexRows(INDEX).map((r) => r.n), [1, 2]);
  assert.deepEqual(resolveEffort('2', INDEX), { n: 2, slug: 'ordini-ricorrenti', status: 'pronta', created: '04/10/2026' });
  assert.deepEqual(indexRows('| 3 | corta | Riga senza data | pronta |'), [{ n: 3, slug: 'corta', status: 'pronta' }]);
  assert.equal(resolveEffort('harness-sdlc', INDEX).n, 1);
  assert.deepEqual(resolveEffort('vecchia-slice', INDEX), {
    n: null,
    slug: 'vecchia-slice',
    status: null,
  });
  assert.equal(resolveEffort('9', INDEX), null);
});

test('open decisions block the map; closed ones do not', () => {
  const map = `# MAP
## Decisioni aperte
### D2 — chi approva (grilling; HITL)
Domanda: ...
## Decisioni prese
- **D1 — tipo**: estensione
`;
  assert.deepEqual(openDecisions(map), ['D2']);
  assert.deepEqual(openDecisions(map.replace(/### D2[^\n]*\n/, '')), []);
  assert.deepEqual(openDecisions('# MAP senza sezione'), []);
});

test('fog or a map still being charted blocks implementation, like an open decision', () => {
  const ready = '# MAP\nStato: pronta.\n## Decisioni aperte\n\n## Non ancora specificato\n<!-- vuoto -->\n## Fuori scope\n- x\n';
  assert.deepEqual(mapNotReady(ready), []);
  assert.deepEqual(mapNotReady(ready.replace('<!-- vuoto -->', 'chi approva gli straordinari')), [
    '"Non ancora specificato" non vuoto',
  ]);
  assert.deepEqual(mapNotReady(ready.replace('Stato: pronta', 'Stato: mappa')), ['Stato: mappa']);
  assert.deepEqual(mapNotReady('# MAP vecchia, senza sezioni'), []);
});

test('done tickets come from commit subjects; blockers are respected', () => {
  const tickets = parseTickets(`# TICKETS
## T1 — schema
Bloccato da: nessuno
## T2 - API
Bloccato da: T1
## T3 — UI
Bloccato da: T1, T2
`);
  assert.deepEqual(
    tickets.map((t) => [t.id, t.blockedBy]),
    [
      ['T1', []],
      ['T2', ['T1']],
      ['T3', ['T1', 'T2']],
    ],
  );
  const done = doneTickets(
    ['feat(api): schema (ordini-ricorrenti T1)', 'fix(web): altro (altra-slice T2)', 'chore: x'],
    'ordini-ricorrenti',
  );
  assert.deepEqual([...done], ['T1']);
  assert.equal(nextTicket(tickets, done).id, 'T2');
  assert.equal(nextTicket(tickets, new Set()).id, 'T1');
  assert.equal(nextTicket(tickets, new Set(['T1', 'T2', 'T3'])), null);
});

test('EXIT.md commands the verifier cannot run are named before the ticket starts', () => {
  const exit = [
    'Prove: `npx jest src/a.spec.ts`, `pnpm test src/a.spec.ts --silent`.',
    'Tipi: `pnpm typecheck`, `pnpm typecheck --watch`.',
    'Modello: `pnpm lint <file>`; file `src/a.spec.ts`; `node --test harness/a.test.mjs`.',
    '```bash',
    'cd web && npx vitest run',
    'pnpm --dir web test:unit src/a.test.tsx',
    '# commento',
    '```',
    'Ripetuto: `npx jest src/a.spec.ts`; `pnpm test a | tail -1`.',
  ].join('\n');
  const allowed = permissionsFor(['pnpm --dir web test:unit', 'pnpm test', 'pnpm typecheck']);
  assert.deepEqual(deniedCommands(exit, allowed).sort(), [
    'cd web && npx vitest run',
    'npx jest src/a.spec.ts',
    'pnpm test a | tail -1',
    'pnpm typecheck --watch',
  ]);
  assert.ok(deniedCommands(exit, permissionsFor([])).includes('pnpm --dir web test:unit src/a.test.tsx'));
  assert.match(exitWarning('Prova: `npx jest src/a.spec.ts`'), /npx jest src\/a\.spec\.ts/);
  assert.equal(exitWarning('Esito: `node --test harness/a.test.mjs` verde.'), '');
  assert.equal(exitWarning(''), '');
  assert.match(exitWarning([1, 2, 3, 4, 5, 6, 7].map((n) => `\`npx t${n}\``).join(' ')), /altri 2\./);
});

test('the type of a ticket names agent, skills and proof', () => {
  const [web, none] = parseTickets('## T1 — Pagina\nTipo: Web\nBloccato da: nessuno\n## T2 — Altro\n');
  assert.equal(web.type, 'web');
  assert.match(typeLine(web.type), /agente frontend-engineer · skill project-design-system, frontend-ui-engineering · prova: .*360 e 1440/);
  assert.equal(none.type, null);
  assert.match(typeLine(none.type), /Tipo assente/);
  assert.match(typeLine('constructor'), /Tipo sconosciuto/);
});
