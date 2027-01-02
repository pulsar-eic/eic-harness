import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { asksSheet, openSheets, sheetProblems } from './backend-sheet.mjs';

const EXIT = '- T2.1: somma\n- T2.2: chi non può\n- T2.3: manca\n- T2.4: due insieme\n- T1.1: altro';
const LINES = {
  'Letture e scritture': '`src/a.ts:40`, `src/nuova.ts` (nuovo)',
  'Chi non deve': 'un altro cliente → T2.2',
  'Dato che manca': '«non noto», mai 0 → T2.3',
  'Insieme, ripetuto, a metà': 'vincolo unico nel database → T2.4',
  'Liste lunghe': 'non riguarda: il ticket legge una sola riga',
};
const map = (lines = LINES, head = '### T2') => `# MAP\n\n## Schede backend\n${head}\n${Object.entries(lines).map(([name, text]) => `${name}: ${text}`).join('\n')}\n\n## Rischi\n`;
const project = (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'scheda-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src/a.ts'), '1');
  return root;
};

test('only the tickets on data or on the server have a sheet', () => {
  assert.deepEqual([['dati'], ['web', 'api'], ['web'], ['difetto'], []].map(asksSheet), [true, true, false, false, false]);
});

test('a whole sheet has nothing to say, also with bullets, bold and T-2', (t) => {
  const root = project(t);
  assert.deepEqual(sheetProblems(root, map(), EXIT, 'T2'), []);
  assert.deepEqual(sheetProblems(root, map(LINES, '### T-2 — ordini').replace(/^(\S[^:\n]*):/gm, '- **$1:**'), EXIT, 'T2'), []);
});

test('each answer carries a criterion of its own ticket, or the reason it does not apply', (t) => {
  const root = project(t);
  const with_ = (name, text) => sheetProblems(root, map({ ...LINES, [name]: text }), EXIT, 'T2').join('; ');
  assert.match(with_('Chi non deve', ''), /«Chi non deve» è vuota/);
  assert.match(with_('Chi non deve', 'un altro cliente'), /«Chi non deve» non dice quale criterio di EXIT\.md la dimostra/);
  assert.match(with_('Chi non deve', 'un altro cliente → T1.1'), /non dice quale criterio/, 'of another ticket');
  assert.match(with_('Chi non deve', 'un altro cliente → T2.9'), /non dice quale criterio/, 'not in EXIT.md');
  assert.match(with_('Liste lunghe', 'non riguarda: no'), /«Liste lunghe»: «non riguarda» chiede un motivo/);
  assert.match(with_('Letture e scritture', 'la pagina degli ordini'), /«Letture e scritture» non nomina un file/);
  assert.match(with_('Letture e scritture', '`src/a.ts:40`, `src/inventato.ts:3`'), /src\/inventato\.ts non esiste/);
  const { 'Liste lunghe': _, ...four } = LINES;
  assert.match(sheetProblems(root, map(four), EXIT, 'T2').join(), /manca la riga «Liste lunghe»/);
});

test('a missing sheet says what to write; validate looks only at the sheets that are there', (t) => {
  const root = project(t);
  const tickets = [{ id: 'T1', types: ['dati'] }, { id: 'T2', types: ['api'] }, { id: 'T3', types: ['web'] }];
  assert.match(sheetProblems(root, '# MAP', EXIT, 'T2')[0], /manca «### T2» in «## Schede backend» di MAP\.md, con le righe Letture e scritture, Chi non deve, Dato che manca, Insieme, ripetuto, a metà, Liste lunghe/);
  assert.deepEqual(openSheets(root, { 'MAP.md': '# MAP', 'EXIT.md': EXIT }, tickets), []);
  assert.deepEqual(openSheets(root, { 'MAP.md': map(), 'EXIT.md': EXIT }, tickets), []);
  assert.match(openSheets(root, { 'MAP.md': map({ ...LINES, 'Chi non deve': '' }), 'EXIT.md': EXIT }, tickets).join(), /^T2: /);
});
