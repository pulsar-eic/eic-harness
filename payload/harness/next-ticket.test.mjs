import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
import { history, ticketCommits, ticketTypes } from './next-ticket.mjs';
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
  assert.deepEqual(openDecisions(map.replace('### D2', '### D-2')), ['D2']);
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
  assert.match(typeLine(web.type), /agente frontend-engineer · skill interfaccia · guide browser \(docs\/harness\/CONTINUITA\.md\) · prova: .*360 e 1440/);
  assert.equal(none.type, null);
  assert.match(typeLine(none.type), /Tipo assente/);
  assert.match(typeLine('constructor'), /Tipo sconosciuto/);
});

test('T-1 is T1 in headings, blockers and commits; a squash merge keeps the ticket', () => {
  const tickets = parseTickets('## T-1 — Uno\n## T2 — Due\nBloccato da: T-1\n## T-10b — Tre\nBloccato da: T-1, T2\n');
  assert.deepEqual(tickets.map((t) => [t.id, t.title, t.blockedBy]), [['T1', 'Uno', []], ['T2', 'Due', ['T1']], ['T10b', 'Tre', ['T1', 'T2']]]);
  assert.deepEqual([...doneTickets(['feat: x (demo T-1)', 'feat: y (demo T2) (#12)', 'feat: z (altra T3) (#13)'], 'demo')], ['T1', 'T2']);
});

test('every type of a ticket is kept, so a second one can raise the level of control', () => {
  const [both, note, one, none] = parseTickets('## T1 — A\nTipo: Web, dati\n## T2 — B\nTipo: dati (permessi, ruoli)\n## T3 — C\nTipo: web e api\n## T4 — D\n');
  assert.deepEqual([both.type, both.types], ['web', ['web', 'dati']]);
  assert.deepEqual(note.types, ['dati']);
  assert.deepEqual(one.types, ['web', 'api']);
  assert.deepEqual(ticketTypes('Web + dati/api | app. e documenti (solo schema)'), ['web', 'dati', 'api', 'app', 'documenti']);
  assert.deepEqual([none.type, none.types], [null, []]);
  assert.match(typeLine(both.types), /Tipo: web .*\nTipo: dati /);
  assert.match(typeLine(none.types), /Tipo assente/);
  assert.match(typeLine(['web', 'datti']), /Tipo sconosciuto «datti»/);
});

test('a regression or a tidying with only its tests is not done; other types are', () => {
  const tickets = parseTickets('## T1 — A\nTipo: difetto\n## T2 — B\nTipo: api\n## T3 — C\nTipo: riordino\n');
  const red = ['test(x): riproduce (demo T1)', 'test: copre (demo T2)', 'test: fissa (demo T3)'];
  assert.deepEqual([...doneTickets(red, 'demo', tickets)], ['T2']);
  assert.deepEqual([...doneTickets(['fix(x): corretto (demo T1)', ...red], 'demo', tickets)].sort(), ['T1', 'T2']);
});

function repo(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'next-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'inizio');
  const commit = (id, file = id) => {
    appendFileSync(path.join(cwd, file), 'x\n');
    git('add', '-A');
    git('commit', '-qm', `feat: x (demo ${id})`);
    return git('rev-parse', 'HEAD');
  };
  return { git, commit, done: () => [...ticketCommits(history(git), 'demo').keys()].sort() };
}

test('a reverted ticket is open again; a revert of the revert closes it', (t) => {
  const r = repo(t);
  const first = r.commit('T1');
  r.commit('T2');
  r.git('revert', '--no-edit', first);
  assert.deepEqual(r.done(), ['T2']);
  r.git('revert', '--no-edit', 'HEAD');
  assert.deepEqual(r.done(), ['T1', 'T2']);
  r.git('revert', '--no-edit', 'HEAD');
  assert.deepEqual(r.done(), ['T2']);
  r.commit('T1', 'altro');
  assert.deepEqual(r.done(), ['T1', 'T2']);
});

test('one reverted commit of two leaves the ticket done; a reverted merge reopens what it brought', (t) => {
  const r = repo(t);
  r.commit('T1');
  r.git('revert', '--no-edit', r.commit('T1', 'secondo'));
  assert.deepEqual(r.done(), ['T1']);
  r.git('switch', '-qc', 'lato');
  r.commit('T2');
  r.commit('T3');
  r.git('switch', '-q', 'main');
  r.git('merge', '-q', '--no-ff', '--no-edit', 'lato');
  assert.deepEqual(r.done(), ['T1', 'T2', 'T3']);
  r.git('revert', '--no-edit', '-m', '1', 'HEAD');
  assert.deepEqual(r.done(), ['T1']);
});

test('a ticket that waits for an answer stops alone, with the ones that need it', () => {
  const tickets = parseTickets('## T1 — uno\nIn attesa: D3, che cosa succede al vecchio importo?\n\n## T2 — due\nBloccato da: T1\n\n## T3 — tre\nBloccato da: nessuno\n');
  assert.equal(tickets[0].waits, 'D3, che cosa succede al vecchio importo?');
  assert.equal(tickets[1].waits, tickets[0].waits, 'T2 needs T1');
  assert.equal(tickets[2].waits, null);
  assert.equal(nextTicket(tickets, new Set()).id, 'T3');
  assert.equal(nextTicket(tickets, new Set(['T3'])), null);
});

test('«In attesa» is read in a list and in bold, and «nessuna» is not a question', () => {
  const waits = (line) => parseTickets(`## T1 — uno\n${line}\n`)[0].waits;
  for (const line of ['- In attesa: quale importo?', '**In attesa:** quale importo?', '- **In attesa**: quale importo?']) assert.equal(waits(line), 'quale importo?', line);
  for (const line of ['In attesa: nessuna', 'In attesa: nessuno.', 'In attesa: no', 'In attesa: -', 'In attesa:']) assert.equal(waits(line), null, line);
});
