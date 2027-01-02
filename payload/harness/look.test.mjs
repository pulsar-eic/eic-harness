import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { LOOK_LOG, lookEvidence, noPhotos, showsScreen } from './look-evidence.mjs';
import { address, blind, coherence, comeback, compare, engine, labelOf, look, oneName, onlyHere, parseArgs, readRules, readSteps, summary, unblind } from './look.mjs';
import { gather, lostControls, stateFindings, widthsFor } from './look-stress.mjs';
import { route } from './skill-route.mjs';
import { LAWS, lawEvidence } from './ux-laws.mjs';
import { pathCriteria, pathProblems } from './ux-path.mjs';
import { evaluateRun, verify } from './verify.mjs';

function repo(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'look-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const write = (name, text) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  };
  const commit = (subject) => (git('add', '-A'), git('commit', '-qm', subject), git('rev-parse', 'HEAD'));
  git('init', '-qb', 'wt/demo');
  write('.gitignore', '/.harness-look/\n');
  write('src/page.tsx', 'export const a = 1;');
  return { dir, git, write, commit, first: commit('feat: base') };
}
const shot = (page, width, more = {}) => ({ page, width, parts: [], found: [], ...more });
// Stands for the browser: writes the photos and returns what was measured.
const camera = (...pages) => async (root, options, dir) => pages.map((page, i) => {
  writeFileSync(path.join(dir, `${i}.png`), `foto ${i} ${page.page} ${page.width}`);
  return { photo: `${i}.png`, sha256: createHash('sha256').update(readFileSync(path.join(dir, `${i}.png`))).digest('hex'), ...page };
});
const both = (more) => [shot('/x', 360, more), shot('/x', 1440, more)];
const lawTable = (sha, change = {}) => `# Leggi\nCommit: ${sha}\n| # | Esito | Prova |\n|---|---|---|\n${Array.from({ length: LAWS }, (_, i) => change[i + 1] ?? `| ${i + 1} | rispettata | visto: 0.png, in alto |`).join('\n')}\n`;
const fault = { level: 'errore', rule: 'scorre-di-lato', law: 1, text: 'scorre di 12px', on: 'pagina' };

test('arguments, addresses, steps and rules refuse what could do harm or check nothing', (t) => {
  assert.deepEqual(parseArgs(['http://localhost:3000/', '--against', 'prima']).name, 'dopo');
  for (const bad of [[], ['x', '--boh'], ['x', '--name'], ['x', '--name', '../fuori'], ['x', '--name', 'a', '--against', 'a'], ['x', '--widths', '0'], ['x', '--ticket', 'T1'], ['x', '--stress', '--ticket', 'demo T1'], ['x', '--stress', '--journey', 'p.json']]) assert.throws(() => parseArgs(bad), undefined, bad.join(' '));
  assert.equal(address('http://localhost:3000/a').pathname, '/a');
  assert.throws(() => address('https://example.com/'), /--remote/);
  assert.throws(() => address('https://example.com/', { remote: true, acts: true }), /solo su un'applicazione di questo computer/);
  assert.throws(() => address('http://localhost.example.com/'), /--remote/);
  assert.throws(() => address('javascript://x', { remote: true }), /non ammesso/);
  const { dir, write } = repo(t);
  const steps = (value) => (write('p.json', JSON.stringify(value)), readSteps(path.join(dir, 'p.json')));
  assert.equal(steps([{ goto: '/x' }, { fill: ['#a', 'env:B'] }, { photo: 'fine' }]).length, 3);
  assert.equal(steps([{ select: ['#stato', 'In ritardo'] }, { go: 'back' }, { go: 'offline' }]).length, 3);
  for (const bad of [[], {}, [{ eval: 'x' }], [{ click: 'a', press: 'b' }], [{ fill: '#a' }], [{ photo: '../x' }], [{ select: '#a' }], [{ go: 'avanti' }], [{ go: 'constructor' }], [null]]) assert.throws(() => steps(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(readRules(dir), []);
  const rule = { id: 'bordi', says: 'meno bordi', date: '2027-01-01', on: 'td' };
  const rules = (value) => (write('docs/ux/regole.json', JSON.stringify(value)), readRules(dir));
  assert.equal(rules([{ ...rule, css: 'border-left-width', max: 0 }, { ...rule, allow: 2 }]).length, 2);
  for (const bad of [{ ...rule, css: 'color' }, { ...rule, max: 1 }, { ...rule, says: '' }, { ...rule, colore: 'x' }, { id: 'x' }]) assert.throws(() => rules([bad]), /regola 1 non valida/, JSON.stringify(bad));
});

test('the steps of a journey stay on this machine, and two pages never share a photo', () => {
  const base = new URL('http://localhost:3000/a');
  assert.doesNotThrow(() => onlyHere([{ goto: '/b' }, { goto: 'http://127.0.0.1:4000/c' }, { click: 'x' }], base));
  for (const goto of ['https://example.com/login', '//example.com/login', 'http://localhost.example.com/', 'data:text/html,x', 'javascript:alert(1)']) assert.throws(() => onlyHere([{ goto }], base), /passo 1/, goto);
  const labels = ['/o', '/o?token=abc123&email=mario@example.com', '/o?token=altro', '/o#abc123'].map((text) => labelOf(new URL(text, base)));
  assert.equal(labels[0], '/o');
  assert.equal(new Set(labels).size, 4);
  // The label stays in the log of the repository: what follows the path may be a secret.
  assert.ok(labels.slice(1).every((label) => /^\/o~[0-9a-f]{8}$/.test(label)), labels.join());
  const used = new Set();
  assert.deepEqual(['a-b', 'a-b', 'a-b-2', 'a-b'].map((name) => oneName(used, name)), ['a-b', 'a-b-2', 'a-b-2-2', 'a-b-3']);
});

test('a comparison counts new errors, solved ones and the parts that disappeared', () => {
  const small = (n) => ({ level: 'errore', rule: 'bersaglio-piccolo', law: 3, text: 'x', on: `button «Riga ${n}»` });
  const before = [shot('/x', 360, { found: [fault, small(1)], parts: ['comando: Salva', 'colonna: Costo'] })];
  const after = [shot('/x', 360, { found: [small(7), small(8)], parts: ['comando: Salva'] })];
  const { introduced, solved, lost, missing } = compare(before, after);
  assert.deepEqual([introduced.length, solved.map(({ rule }) => rule), lost.map(({ part }) => part), missing], [1, ['scorre-di-lato'], ['colonna: Costo'], []]);
  assert.deepEqual(compare(before, after, ['colonna: Costo']).lost, []);
  assert.deepEqual(compare(before, []).missing, ['/x a 360px']);
  const timed = (ms) => [shot('/x', 360, { opening: ms })];
  assert.deepEqual(compare(timed(7000), timed(300)).opening, [{ page: '/x', width: 360, was: 7000, ms: 300 }]);
  assert.deepEqual(compare(timed(null), timed(300)).opening, [], 'photos taken before this measure existed');
  const dated = (...parts) => [shot('/x', 360, { parts })];
  assert.deepEqual(compare(dated('titolo: Oggi, 31/12/2026'), dated('titolo: Oggi, 01/01/2027')).lost, []);
  assert.deepEqual(compare(dated('comando: Piano 1', 'comando: Piano 2'), dated('comando: Piano 1')).lost.map(({ part }) => part), ['comando: Piano 2']);
});

test('a screen needs photos of its committed code, on both widths, without new errors', async (t) => {
  const { dir, git, write, commit, first } = repo(t);
  const args = (...more) => ['http://localhost/x', '--ticket', 'demo T1', ...more];
  const ask = (types = ['web']) => lookEvidence(dir, { key: 'demo T1', head: git('rev-parse', 'HEAD'), types, commits: [ticket] });
  await look(dir, ['http://localhost/x', '--name', 'prima'], camera(...both({ found: [fault] })));
  write('src/page.tsx', 'export const a = 2;');
  let ticket = first;
  await look(dir, args(), camera(...both()));
  assert.match(ask().problem, /non committato/);
  ticket = commit('feat: pagina (demo T1)');
  assert.match(lookEvidence(dir, { key: 'demo T2', head: ticket, types: ['web'], commits: [ticket] }).problem, /mancano le foto/);
  await look(dir, args(), camera(shot('/x', 360)));
  assert.match(ask().problem, /da computer/);
  assert.equal(ask(['app']).problem, undefined);
  await look(dir, args(), camera(...both({ found: [fault] })));
  assert.match(ask().problem, /2 errori misurati/);
  await look(dir, args('--against', 'prima'), camera(...both({ found: [fault] })));
  assert.deepEqual([ask().problem, ask().old, ask().photos.length], [undefined, 2, 2]);
  // Its own fault, photographed as if it had always been there.
  await look(dir, ['http://localhost/x', '--name', 'furba'], camera(...both({ found: [fault] })));
  await look(dir, args('--against', 'furba'), camera(...both({ found: [fault] })));
  assert.match(ask().problem, /già il lavoro di questo ticket/);
  await look(dir, args(), camera(...both()));
  write('docs/note.md', 'x');
  commit('docs: nota');
  assert.equal(ask().problem, undefined, 'a document does not age the photos');
  write('src/page.tsx', 'export const a = 3;');
  commit('fix: pagina (demo T1)');
  assert.match(ask().problem, /cambiato dopo le foto \(src\/page\.tsx\)/);
  await look(dir, args(), camera(...both()));
  writeFileSync(path.join(dir, '.harness-look/ultimo/0.png'), 'ritoccata');
  assert.match(ask().problem, /diversa da quella scattata/);
});

test('photos of a simulator are enough for an app and not for a web page; code that moves stops the run', async (t) => {
  const { dir, write } = repo(t);
  write('s.png', 'immagine');
  await look(dir, ['--photos', path.join(dir, 's.png'), '--ticket', 'demo T1']);
  const ask = (types) => lookEvidence(dir, { key: 'demo T1', head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(), types, commits: [] }).problem;
  assert.equal(ask(['app']), undefined);
  assert.match(ask(['web']), /anche misurata/);
  const moving = async (...rest) => (write('src/page.tsx', 'altro'), camera(...both())(...rest));
  await assert.rejects(look(dir, ['http://localhost/x', '--name', 'mossa'], moving), /cambiato durante le foto/);
  assert.equal(existsSync(path.join(dir, '.harness-look/mossa')), false);
});

test('a criterion of an approved path reaches a ticket, its photo and the verifier', async (t) => {
  const { dir, git, write, commit } = repo(t);
  const exit = '- ordini/P1 (T1): da un collegamento vede gli ordini in ritardo\n- **ordini/P2** (T1, T2): senza ordini capisce che cosa fare\n- ordini/P3 (fuori): arriva con la stampa\n- T1.1 altro';
  assert.deepEqual([pathCriteria(exit, 'T1'), pathCriteria(exit, 'T2'), pathCriteria(exit, 'T3')], [['ordini/P1', 'ordini/P2'], ['ordini/P2'], []]);
  const plan = (text, tickets = ['T1', 'T2']) => pathProblems(dir, { 'MAP.md': 'Percorso: `docs/ux/ordini.md`', 'EXIT.md': text }, tickets);
  assert.match(plan(exit).join(), /manca docs\/ux\/ordini\.md/);
  const route = (state, last = '- P3: c') => write('docs/ux/ordini.md', `# Percorso: ordini\nStato: ${state}\n## Criteri\n- P1: a\n- **P2**: b\n${last}\n## Scartato\n- P9 non è un criterio\n`);
  route('bozza');
  assert.deepEqual(plan(exit), ['docs/ux/ordini.md non è approvato: serve «Stato: approvato il <gg/mm/aaaa>»']);
  route('approvato il 01/01/2027');
  assert.deepEqual(plan(exit), []);
  assert.match(plan(exit.replace('ordini/P2', 'altro')).join(), /non porta ordini\/P2/);
  assert.match(plan(exit, ['T1']).join(), /ordini\/P2 non ha un ticket/);
  route('approvato il 01/01/2027', '');
  assert.match(plan(exit).join(), /ordini\/P3 non è fra i criteri/);
  route('approvato il 01/01/2027');
  write('docs/ux/studio/ordini/1-visita.md', 'visita');
  assert.match(plan(exit).join(), /non ha 3-risposte\.md/);
  write('docs/ux/studio/ordini/3-risposte.md', 'Guarda prima i ritardi.');
  assert.deepEqual(plan(exit), []);
  write('docs/ux/revisione-ux.md', '# Revisione\n');
  assert.deepEqual(pathProblems(dir, { 'MAP.md': 'docs/ux/revisione-ux.md' }, ['T1']), []);

  write('src/page.tsx', 'export const a = 2;');
  const ticket = commit('feat: pagina (demo T1)');
  const ask = (criteria) => lookEvidence(dir, { key: 'demo T1', head: git('rev-parse', 'HEAD'), types: ['web'], commits: [ticket], criteria });
  const walked = (...names) => look(dir, ['http://localhost/x', '--ticket', 'demo T1'], camera(...[360, 1440].flatMap((width) => ['/a', '/b', '/c', '/d', ...names].map((name) => shot(name, width)))));
  await walked('ordini-p10', 'ordini-p1-vuoto');
  assert.match(ask(['ordini/P1', 'ordini/P2']).problem, /nessuna foto per ordini\/P2:.*"ordini-p2"/);
  const seen = ask(['ordini/P1']);
  assert.deepEqual([seen.photos.length, seen.criteria['ordini/P1'].length, seen.photos.slice(0, 2).map(({ file }) => file)], [8, 2, seen.criteria['ordini/P1']], 'the photos of a criterion are never the ones left out');
  assert.equal(ask([]).criteria, undefined);
});

test('every UX law has one outcome with its proof on this code, and harm stops the ticket', (t) => {
  const { dir, git, write, commit, first } = repo(t);
  const ask = () => lawEvidence(dir, { slug: 'demo', ticket: 'T1', head: git('rev-parse', 'HEAD') });
  const table = (...rest) => write('docs/ux/leggi/demo-T1.md', lawTable(...rest));
  assert.match(ask().problem, /manca l'esito/);
  table(first, { 2: '| 2 | **rispettata** | misurato: un pulsante principale |', 15: '| 15 | non applicabile | nessun lavoro a passi qui |' });
  assert.deepEqual([ask().problem, ask().minor], [undefined, []]);
  table(first, { 3: '| 3 | violata, danno | misurato: «Chiudi» è 18 px a 360 |' });
  assert.match(ask().problem, /violate con danno: 3 \(misurato/);
  for (const bad of ['| 7 | rispettata | sì |', '| 7 | quasi | visto: 0.png, in alto |', '', '| 7 | rispettata | visto: 0.png, in alto |\n| 7 | violata, danno | visto: 0.png, in alto |']) {
    table(first, { 7: bad });
    assert.match(ask().problem, /le leggi 7 non hanno/, bad);
  }
  table(first, { 1: '| 1. Bellezza | rispettata | visto: 0.png, in alto |', 16: '| 16 | violata senza danno | visto: 0.png, in alto |' });
  write('docs/ux/leggi/demo-T1.md', `${readFileSync(path.join(dir, 'docs/ux/leggi/demo-T1.md'), 'utf8')}\n\n| 1 | ALTA | un rilievo in una seconda tabella |\n`);
  assert.deepEqual([ask().problem, ask().minor], [undefined, [16]]);
  table('boh');
  assert.match(ask().problem, /non dice su quale commit/);
  table(first);
  commit('docs: leggi');
  assert.equal(ask().problem, undefined, 'the table itself does not age it');
  write('src/locales/it.json', '{"salva":"Salva"}');
  commit('fix: parole (demo T1)');
  assert.match(ask().problem, /cambiato dopo il controllo/);
  git('checkout', '-qb', 'altro', first);
  write('src/b.ts', 'x');
  const aside = commit('feat: altrove');
  git('checkout', '-q', 'wt/demo');
  table(aside);
  assert.match(ask().problem, /non è in questo ramo/);
});

test('two versions reach the judge in an order that only the log knows', async (t) => {
  const { dir, write } = repo(t);
  write('.harness-look/bozza/index.html', 'la mia bozza');
  await assert.rejects(look(dir, ['http://localhost/x', '--name', 'bozza'], camera(shot('/x', 360))), /andrebbero persi/);
  assert.equal(readFileSync(path.join(dir, '.harness-look/bozza/index.html'), 'utf8'), 'la mia bozza');
  for (const name of ['prima', 'dopo']) await look(dir, ['http://localhost/x', '--name', name], camera(...both({ parts: [name] })));
  await look(dir, ['http://localhost/x', '--name', 'altra'], camera(shot('/y', 360)));
  const folder = blind(dir, ['prima', 'dopo'], () => 1);
  assert.deepEqual(unblind(dir, folder), ['dopo', 'prima']);
  assert.deepEqual(unblind(dir, blind(dir, ['prima', 'dopo'], () => 0)), ['prima', 'dopo']);
  assert.ok(existsSync(path.join(folder, '1/0.png')) && existsSync(path.join(folder, '2/1.png')) && !existsSync(path.join(folder, '1/report.json')));
  assert.throws(() => blind(dir, ['prima', 'altra']), /non mostrano le stesse pagine/);
  assert.throws(() => unblind(dir, 'cieca-boh'), /nessun confronto/);
});

test('a fault that comes back after its correction asks for a lesson, a new one and a lasting one do not', () => {
  const entry = (...faults) => ({ faults, photos: [{ page: '/x', width: 360 }] });
  const now = [shot('/x', 360, { found: [{ level: 'errore', rule: 'scorre-di-lato', law: 1, text: 'scorre', on: 'main' }] })];
  const fault = '/x|360|scorre-di-lato';
  const other = { faults: [], photos: [{ page: '/y', width: 360 }] };
  assert.deepEqual(comeback([entry(fault), entry()], now).map(({ page, rule }) => [page, rule]), [['/x', 'scorre-di-lato']]);
  for (const history of [[], [entry()], [entry(fault)], [entry(), entry(fault)], [entry(fault), other], [entry(fault), { photos: [{ page: '/x', width: 360 }] }]]) assert.deepEqual(comeback(history, now), [], JSON.stringify(history));
});

test('a screen is known by its type or its files, and an excuse needs a reason', () => {
  assert.ok(showsScreen(['web'], []) && showsScreen([], ['src/a.vue']) && showsScreen([], ['a.css']) && showsScreen(['dati'], ['views/a.blade.php']));
  assert.ok(!showsScreen(['api'], ['src/a.ts', 'src/a.test.tsx', 'docs/x.html', 'harness/y.css']));
  assert.equal(noPhotos('- Senza foto T1: cambia solo il nome di una funzione', 'T1'), 'cambia solo il nome di una funzione');
  assert.equal(noPhotos('Senza foto T1: no', 'T1'), null);
  assert.equal(noPhotos('Senza foto T10: cambia solo un nome interno', 'T1'), null);
});

test('no model runs without photos, and a PASS that did not open them does not count', async (t) => {
  const { dir, write, commit } = repo(t);
  for (const [name, text] of Object.entries({ TICKETS: '## T1 — Pagina\nTipo: web', FILES: 'src/page.tsx', EXIT: 'La pagina mostra le ore' })) write(`docs/slices/demo/${name}.md`, text);
  commit('docs: piano');
  write('src/page.tsx', 'export const a = 2;');
  const head = commit('feat: pagina (demo T1)');
  let asked = 0;
  const agent = (opens) => (name, prompt) => {
    asked += 1;
    const photos = opens(JSON.parse(/each one is required: (\[.*?\])\./.exec(prompt)?.[1] ?? '[]'));
    return [
      { type: 'assistant', message: { model: 'claude-sonnet-x', content: [{ type: 'tool_use', name: 'Bash', id: 'c', input: { command: 'node --test harness/a.test.mjs' } }, ...photos.map((file_path, i) => ({ type: 'tool_use', name: 'Read', id: `r${i}`, input: { file_path } }))] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c', content: '3 passed' }, ...photos.map((_, i) => ({ type: 'tool_result', tool_use_id: `r${i}`, content: [{ type: 'image' }] }))] } },
      { type: 'result', subtype: 'success', is_error: false, result: `CRITERION C1 OK | le ore\nCRITERION ordini/P1 OK | arriva\nPASS T1 ${head} | 3 passed` },
    ];
  };
  assert.throws(() => verify(dir, ['demo', 'T1'], agent((all) => all)), /Schermata senza prova: mancano le foto/);
  assert.equal(asked, 0);
  await look(dir, ['http://localhost/x', '--ticket', 'demo T1'], camera(...both()));
  assert.throws(() => verify(dir, ['demo', 'T1'], agent((all) => all)), /Schermata senza controllo UX: manca l'esito delle leggi/);
  assert.equal(asked, 0);
  write('docs/ux/leggi/demo-T1.md', lawTable(head, { 16: '| 16 | violata, senza danno | visto: 0.png, la voce più usata è quinta |' }));
  const blind = verify(dir, ['demo', 'T1'], agent(() => []));
  assert.equal(blind.verdict, 'NOT CHECKED');
  assert.match(blind.evidence.checks[0].reason, /non guardate: 0\.png, 1\.png/);
  assert.equal(verify(dir, ['demo', 'T1'], agent((all) => all.slice(0, 1))).verdict, 'NOT CHECKED');
  const seen = verify(dir, ['demo', 'T1'], agent((all) => all));
  assert.deepEqual([seen.verdict, seen.evidence.look.photos.length, seen.evidence.look.laws.minor], ['PASS', 2, [16]]);
  const file = path.join(dir, '.harness-look/ultimo/0.png');
  const original = readFileSync(file);
  const receipts = () => readFileSync(path.join(dir, '.git/harness-verifier.log'), 'utf8');
  const before = receipts();
  assert.throws(() => verify(dir, ['demo', 'T1'], (...args) => (writeFileSync(file, 'un’altra foto'), agent((all) => all)(...args))), /foto .*cambiat/i);
  assert.equal(receipts(), before, 'no verdict on photos that are not the ones of the proof');
  writeFileSync(file, original);
  const exit = (text) => (write('docs/slices/demo/EXIT.md', text), commit('docs: criteri'));
  exit('ordini/P1 (T1): vede gli ordini');
  assert.throws(() => verify(dir, ['demo', 'T1'], agent((all) => all)), /nessuna foto per ordini\/P1/);
  exit('ordini/P1 (T1): arriva la notifica\nSenza foto ordini/P1: la notifica compare fuori dalla pagina');
  assert.doesNotThrow(() => verify(dir, ['demo', 'T1'], agent((all) => all)));
  const refused = evaluateRun([{ type: 'assistant', message: { model: 'claude-sonnet-x', content: [{ type: 'tool_use', name: 'Read', id: 'r', input: { file_path: '/f.png' } }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r', is_error: true, content: 'manca' }] } }, { type: 'result', subtype: 'success', is_error: false, result: 'PASS T1 abc | 3 passed' }], 'sonnet', 'T1', 'abc', new Map(), ['/f.png']);
  assert.match(refused.reason, /non guardate: f\.png/);
});

test('the same thing with two looks is told once, with its pages', () => {
  const at = (page, width, size) => shot(page, width, { looks: { campo: { altezza: size, angoli: '6px' } } });
  assert.deepEqual(coherence([at('/a', 360, '44px'), at('/b', 360, '44px'), at('/c', 360, '32px'), at('/a', 1440, '44px'), at('/b', 1440, '44px'), at('/c', 1440, '32px')]),
    [{ role: 'campo', trait: 'altezza', widths: [360, 1440], values: [{ value: '44px', pages: ['/a', '/b'] }, { value: '32px', pages: ['/c'] }] }]);
  // Phone and desktop may differ: that is a choice.
  assert.deepEqual(coherence([at('/a', 360, '44px'), at('/a', 1440, '36px'), shot('/b', 360)]), []);
});

test('the limits of a page: widths to try, one line for each cause, controls lost half way, silent states', () => {
  assert.deepEqual(widthsFor([640, 1024, 3000]).shown, [320, 639, 640, 1023, 1024, 1920]);
  const item = { level: 'errore', rule: 'fuori-dal-riquadro', law: 1, text: 'esce', on: 'td «x»' };
  const found = gather(new Map([[320, [item]], [360, [item]], [400, []], [440, [item]], [480, [fault]]]));
  assert.deepEqual(found.map(({ width, text }) => [width, text]), [[320, 'esce, da 320 a 360px e a 440px'], [480, 'scorre di 12px, a 480px']]);
  assert.deepEqual(lostControls(new Map([[320, ['Menu', 'Cerca']], [700, ['Cerca']], [1000, ['Cerca', 'Ordini']]])), [{ width: 700, parts: ['Menu', 'Ordini'] }]);
  assert.deepEqual(lostControls(new Map([[320, ['Menu', 'Cerca']], [1000, ['Cerca', 'Ordini']]])), []);
  const rules = (states) => stateFindings({ full: 'Ordini\nRossi 12', waiting: 'Ordini\nCarico', empty: 'Ordini\nNessun ordine: creane uno', failed: 'Ordini\nNon riesco a leggerli. Riprova', ...states }).map(({ rule }) => rule);
  assert.deepEqual(rules({}), []);
  assert.deepEqual(rules({ failed: 'Ordini\nNessun ordine: creane uno' }), ['errore-come-vuoto']);
  assert.deepEqual(rules({ failed: 'Ordini\nCarico' }), ['attesa-senza-fine']);
  assert.deepEqual(rules({ failed: 'Ordini', empty: 'Ordini' }), ['errore-come-vuoto', 'vuoto-muto']);
  assert.deepEqual(rules({ waiting: 'Ordini\nNessun ordine: creane uno' }), ['attesa-come-vuoto']);
  assert.deepEqual(rules({ empty: 'Ordini\nRossi 7', failed: 'Ordini\nRossi 9', waiting: 'Ordini\nRossi 1' }), [], 'these requests do not feed the page');
  // A correction that moves a fault to another width did not bring a new one.
  const swept = (width, list) => shot('/x', width, { sweep: true, found: list });
  const moved = compare([swept(320, [fault]), swept(700, [])], [swept(360, [fault])]);
  assert.deepEqual([moved.introduced, moved.solved, moved.missing], [[], [], []]);
});

const root = fileURLToPath(new URL('..', import.meta.url));
const ready = (() => {
  try {
    return Boolean(engine(root));
  } catch {
    return false;
  }
})();

test('the same files are a screen for the photos, for the skills and for the rule of the design system', () => {
  const rule = readFileSync(new URL('../.claude/rules/design-system.md', import.meta.url), 'utf8');
  for (const end of ['tsx', 'jsx', 'vue', 'svelte', 'astro', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'blade.php', 'twig', 'erb', 'hbs', 'ejs', 'heex', 'cshtml', 'razor']) {
    assert.equal(showsScreen([], [`src/a.${end}`]), true, end);
    assert.ok(route([`src/a.${end}`]).skills.includes('interfaccia'), end);
    assert.ok(rule.includes(`"**/*.${end}"`), end);
  }
});

// Three browsers at a time: each test waits more than it works.
describe('in a browser', { concurrency: 3, skip: !ready && 'motore delle foto non installato' }, () => {
  process.env.HARNESS_LOOK_PAUSE = '300';
  test('in a real browser the faults put on purpose are found and a sound page is left alone', async (t) => {
    const { dir, write, commit } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    const page = (style, body) => `<!doctype html><html lang="it"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ore</title><style>body{font:16px sans-serif;margin:16px;color:#111;background:#fff}button,input{font:inherit;min-height:44px;padding:10px 16px;border:1px solid #333;background:#fff;color:#111}:focus-visible{outline:3px solid #04a}${style}</style><main><h1>Ore</h1>${body}</main></html>`;
    write('buona.html', page('.p{background:#04a;color:#fff}', '<label for="o">Ore</label> <input id="o"> <button class="p" onclick="this.textContent=\'Salvato\'">Salva</button> <button>Annulla</button><section style="display:contents;background:#eee"><p>Riga senza riquadro suo</p></section>'));
    write('rotta.html', page('.w{width:900px}.i{color:oklch(1 0 0)}.m{min-height:0;height:18px;width:18px;padding:0}.f:focus-visible{outline:none}.g{animation:g 1s infinite;width:20px}@keyframes g{to{opacity:.5}}', '<div class="w">larga</div><button class="i">Conferma</button><button class="m" aria-label="Chiudi"></button><button class="f">Senza focus</button><div class="g">o</div>'));
    write('docs/ux/regole.json', JSON.stringify([{ id: 'un-pulsante', says: 'un pulsante solo', date: '2027-01-01', on: 'main button', allow: 2 }]));
    commit('feat: pagine');
    write('viaggio.json', JSON.stringify([{ fill: ['#o', '8'] }, { click: 'text=Salva' }, { wait: 'text=Salvato' }, { photo: 'salvato' }]));
    let result;
    try {
      result = await look(dir, [path.join(dir, 'buona.html'), path.join(dir, 'rotta.html'), '--name', 'prima']);
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
    const rules = (name, width) => new Set(result.report.pages.find((item) => item.page === name && item.width === width).found.filter(({ level }) => level === 'errore').map(({ rule }) => rule));
    for (const width of [360, 1440]) {
      assert.deepEqual([...rules('buona.html', width)], [], String(width));
      for (const rule of ['testo-invisibile', 'bersaglio-piccolo', 'focus-invisibile', 'movimento-ridotto', 'regola-un-pulsante']) assert.ok(rules('rotta.html', width).has(rule), `${rule} ${width}`);
    }
    assert.ok(rules('rotta.html', 360).has('scorre-di-lato') && !rules('rotta.html', 1440).has('scorre-di-lato'));
    assert.equal(summary(result).code, 1);
    write('buona.html', readFileSync(path.join(dir, 'buona.html'), 'utf8').replace('<button>Annulla</button>', ''));
    const next = await look(dir, [path.join(dir, 'buona.html'), '--against', 'prima', '--journey', path.join(dir, 'viaggio.json')]);
    assert.deepEqual(new Set(next.change.lost.map(({ part }) => part)), new Set(['comando: Annulla']));
    assert.deepEqual(next.report.pages.filter(({ page: name }) => name === 'salvato').map(({ found }) => found.filter(({ law }) => law === 6)), [[], []]);
    assert.match(readFileSync(path.join(dir, '.git', LOOK_LOG), 'utf8'), /"lost":\["comando: Annulla"/);
    write('alta.html', page('.a{height:3000px}', '<div class="a">alta</div>'));
    const tall = await look(dir, [path.join(dir, 'alta.html'), path.join(dir, 'buona.html'), '--name', 'alta']);
    const pieces = (name) => tall.report.pages.filter((item) => item.page === name).map((item) => item.pieces);
    assert.deepEqual([pieces('buona.html').flat(), pieces('alta.html').map(({ length }) => length)], [[], [3, 3]]);
    assert.ok(pieces('alta.html').flat().every((file) => existsSync(path.join(dir, '.harness-look/alta', file))) && /da leggere a pezzi/.test(summary(tall).text));
  });

  test('a journey chooses from a menu, goes back and loses the connection', async (t) => {
    const { dir, write } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    const server = createServer((request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="it"><title>x</title><main><h1>${request.url}</h1><label>Stato <select onchange="document.querySelector('h1').textContent=this.value"><option>Tutti</option><option value="tardi">In ritardo</option></select></label><button onclick="fetch('/dati').catch(()=>{document.querySelector('h1').textContent='Senza rete'})">Carica</button></main></html>`));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    write('p.json', JSON.stringify([{ select: ['role=combobox[name="Stato"]', 'In ritardo'] }, { photo: 'scelta' }, { goto: '/due' }, { go: 'back' }, { photo: 'indietro' }, { go: 'offline' }, { click: 'text=Carica' }, { wait: 'text=Senza rete' }, { photo: 'senza-rete' }, { go: 'online' }, { go: 'reload' }, { photo: 'ricaricata' }]));
    let pages;
    try {
      pages = (await look(dir, [`http://127.0.0.1:${server.address().port}/uno`, '--widths', '360', '--journey', path.join(dir, 'p.json')])).report.pages;
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
    assert.deepEqual(pages.slice(1).map(({ page, parts }) => `${page} ${parts[0]}`), ['scelta titolo: tardi', 'indietro titolo: /uno', 'senza-rete titolo: Senza rete', 'ricaricata titolo: /uno']);
  });

  test('a journey never types on a page of another machine, and two addresses of a page are two photos', async (t) => {
    const { dir, write } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    // The address of this machine on the network stands for somebody else's.
    const outside = Object.values(networkInterfaces()).flat().find(({ family, internal }) => family === 'IPv4' && !internal)?.address;
    if (!outside) return t.skip('nessuna rete');
    const asked = [];
    const server = createServer((request, response) => {
      const { port } = server.address();
      asked.push(`${request.headers.host === `${outside}:${port}` ? 'fuori' : 'qui'} ${request.method} ${request.url}`);
      if (request.url === '/lento') return setTimeout(() => response.writeHead(302, { location: `http://${outside}:${port}/preso` }).end(), 2500);
      if (request.url === '/via') return response.writeHead(302, { location: `http://${outside}:${port}/preso` }).end();
      response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="it"><title>x</title><main><h1>${request.url}</h1><a href="http://${outside}:${port}/link">Esci</a> <a href="/lento">Accedi</a> <a href="/scheda" target="_blank">Scheda</a>${request.url === '/vuota' ? '' : `<input id="p" oninput="fetch('/digitato')">`}</main></html>`);
    });
    await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
    t.after(() => server.close());
    const at = `http://127.0.0.1:${server.address().port}`;
    const type = { fill: ['#p', 'finta'] };
    const walk = (option, steps) => (write('p.json', JSON.stringify(steps)), look(dir, [`${at}/`, '--widths', '360', option, path.join(dir, 'p.json')]));
    try {
      await walk('--journey', [type]);
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
    assert.ok(asked.includes('qui GET /digitato'), 'on this machine it types');
    await walk('--journey', [{ click: 'text=Scheda' }, { photo: 'scheda' }]);
    assert.ok(asked.includes('qui GET /scheda'), 'a new tab of this machine opens');
    asked.length = 0;
    for (const option of ['--login', '--journey']) {
      await assert.rejects(walk(option, [{ click: 'text=Esci' }, type]), /fuori da questo computer/);
      await assert.rejects(walk(option, [{ goto: '/via' }, type]), /fuori da questo computer/);
      // The page of others arrives while the step is waiting for its field.
      await assert.rejects(walk(option, [{ goto: '/vuota' }, { click: 'text=Accedi' }, type]), /fuori da questo computer/);
      await assert.rejects(walk(option, [{ goto: '/via' }]), /fuori da questo computer/);
    }
    assert.ok(!asked.some((line) => /digitato|link/.test(line)), asked.join());
    const { report } = await look(dir, [`${at}/o?stato=aperti`, `${at}/o?stato=chiusi`, '--widths', '360', '--name', 'due']);
    assert.equal(new Set(report.pages.map(({ photo }) => photo)).size, 2);
    for (const { photo, sha256 } of report.pages) assert.equal(createHash('sha256').update(readFileSync(path.join(dir, '.harness-look/due', photo))).digest('hex'), sha256);
  });

  test('the time a page takes to open is measured, said and compared', async (t) => {
    const { dir } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    let wait = 2700;
    const server = createServer((request, response) => setTimeout(() => response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html lang="it"><title>x</title><main><h1>Iscrizioni</h1></main></html>'), wait));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const at = [`http://127.0.0.1:${server.address().port}/`, '--widths', '360'];
    try {
      const slow = await look(dir, [...at, '--name', 'prima']);
      assert.ok(slow.report.pages[0].opening >= 2700, String(slow.report.pages[0].opening));
      assert.ok(slow.report.pages[0].found.some(({ rule, level }) => rule === 'apertura-lenta' && level === 'attenzione'));
      wait = 0;
      const fast = await look(dir, [...at, '--against', 'prima']);
      assert.ok(!fast.report.pages[0].found.some(({ rule }) => rule === 'apertura-lenta'));
      assert.match(summary(fast).text, /apertura di \/ a 360px: prima \d{4} ms, ora \d+ ms/);
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
  });

  test('who explores with --read-only cannot write, and the page keeps its own session', async (t) => {
    const { dir, write } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    const written = [];
    const server = createServer((request, response) => {
      if (request.method !== 'GET') {
        let body = '';
        request.on('data', (part) => { body += part; }).on('end', () => (written.push(`${request.url} ${body}`), response.end('ok')));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' }).end("<!doctype html><html lang=it><title>x</title><main><h1>Ore</h1><button onclick=\"fetch('/ore',{method:'POST',body:'8'}).then(()=>{this.textContent='Scritto'},()=>{this.textContent='Fermato'})\">Registra</button><button onclick=\"fetch('/dati',{method:'POST',body:JSON.stringify({query:'mutation x'})}).catch(()=>{this.textContent='Fermata'})\">Cambia</button><button onclick=\"fetch('/dati',{method:'POST',body:JSON.stringify({query:'query y'})}).then(()=>{this.textContent='Letto'})\">Leggi</button><button onclick=\"fetch('/azione',{method:'POST',body:'rinnova'}).then(()=>fetch('/azione',{method:'POST',body:'elimina 7'})).catch(()=>{this.textContent='Salvo'})\">Elimina</button></main><script>fetch('/dati',{method:'POST',body:JSON.stringify({query:'query'})});fetch('/azione',{method:'POST',body:'rinnova'})</script></html>");
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    write('p.json', JSON.stringify([{ click: 'text=Leggi' }, { wait: 'text=Letto' }, { click: 'text=Registra' }, { wait: 'text=Fermato' }, { click: 'text=Cambia' }, { wait: 'text=Fermata' }, { click: 'text=Elimina' }, { wait: 'text=Salvo' }]));
    const at = `http://127.0.0.1:${server.address().port}/`;
    let report;
    try {
      ({ report } = await look(dir, [at, '--widths', '360', '--read-only', '--journey', path.join(dir, 'p.json')]));
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
    assert.ok(written.includes('/dati {"query":"query y"}') && written.filter((line) => line === '/azione rinnova').length === 3 && !written.some((line) => /\/ore|mutation|elimina/.test(line)), written.join());
    assert.deepEqual(report.pages.at(-1).found.filter(({ rule }) => rule === 'scrittura-fermata').map(({ on }) => on), ['POST /ore', 'POST /dati', 'POST /azione']);
    write('p.json', JSON.stringify([{ click: 'text=Registra' }, { wait: 'text=Scritto' }]));
    await look(dir, [at, '--widths', '360', '--journey', path.join(dir, 'p.json')]);
    assert.ok(written.includes('/ore 8'), 'without the option the journey writes, as before');
    written.length = 0;
    write('p.json', JSON.stringify([{ click: 'text=Registra' }, { wait: 'text=Scritto' }, { click: 'text=Leggi' }, { wait: 'text=Letto' }]));
    await look(dir, [at, '--widths', '360,1440', '--journey', path.join(dir, 'p.json')]);
    assert.deepEqual(written.filter((line) => /ore|query y/.test(line)).map((line) => line.slice(0, 5)), ['/ore ', '/dati', '/ore ', '/dati'], 'one width at a time');
  });

  test('a page that looks sound at two widths shows its limits with --stress', async (t) => {
    const { dir } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGNkYPj/n4GBgYGJAQoAHgQCAW7bBPQAAAAASUVORK5CYII=';
    const people = ['Rossi', 'Bianchi', 'Verdi', 'Neri'].map((name, i) => ({ name, amount: `${i + 3}0,00 €` }));
    const page = (good) => `<!doctype html><html lang="it"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ore</title><style>
  :root{--a:#111111;--b:#ffffff;--c:#0044aa;--d:#dddddd;--e:#f4f4f4}body{font:16px/1.4 sans-serif;margin:16px;color:#111;background:#fff}
  nav a,nav button{display:inline-block;padding:12px;color:#04a}.menu{display:none}
  @media(max-width:600px){.menu{display:inline-block}nav a{display:none}}
  ${good ? '' : '@media(min-width:601px) and (max-width:899px){nav a{display:none}}@media(min-width:900px){.z{color:#111}}'}
  @media(min-width:5000px){.mai-usata{color:red}}
  li{border:1px solid #ddd;padding:8px;${good ? 'overflow-wrap:anywhere' : 'width:220px;box-sizing:border-box;white-space:nowrap'}}ul{padding:0;list-style:none}
  img{width:${good ? '48px' : '96px'};height:48px}</style>
<nav><button class="menu">Menu</button><a href="/x">Ordini</a></nav><main class="z"><h1>Ore</h1><img alt="Logo" src="${PIXEL}">${good ? '' : '<p style="color:#123456">Nota</p>'}${[1, 2, 3].map((n) => `<article style="border:1px solid #ddd;width:200px;${good ? 'overflow-wrap:anywhere' : 'white-space:nowrap'}"><h2>Cliente ${'abc'[n - 1]}</h2><p>Como ${'abc'[n - 1]}</p></article>`).join('')}<div id="d">Carico i dati</div></main>
<script>fetch('/dati').then(r=>{if(!r.ok)throw 0;return r.json()}).then(l=>{d.innerHTML=l.length?'<ul>'+l.map(p=>'<li><span>'+p.name+'</span> <b>'+p.amount+'</b></li>').join('')+'</ul>':'Nessun dato. Aggiungi la prima persona.'}).catch(()=>{d.textContent=${good ? "'Dati non arrivati. Riprova.'" : "'Nessun dato. Aggiungi la prima persona.'"}})</script></html>`;
    const server = createServer((request, response) => (request.url === '/dati'
      ? response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(people))
      : response.writeHead(200, { 'content-type': 'text/html' }).end(page(request.url === '/buona'))));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const at = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    let bad;
    try {
      bad = await look(dir, [at('rotta'), '--stress']);
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
    const rules = (result, part = '') => new Set(result.report.pages.filter(({ page: name }) => name.includes(part)).flatMap(({ found }) => found.filter(({ level }) => level === 'errore').map(({ rule }) => rule)));
    const out = bad.report.pages.filter(({ page: name }) => name.includes('dati difficili')).flatMap(({ found }) => found.filter(({ rule }) => rule === 'fuori-dal-riquadro').map(({ on }) => on));
  assert.ok(out.some((on) => /^h2 «/.test(on)) && out.some((on) => /^(?:li|span|b) «/.test(on)), out.join());
    assert.ok(rules(bad, 'errore').has('errore-come-vuoto'));
  assert.deepEqual(bad.report.pages.filter(({ page: name }) => name.includes('dati difficili')).map(({ width }) => width), [360, 601, 900, 1440]);
    const lost = bad.report.pages.flatMap(({ found }) => found).find(({ rule }) => rule === 'comandi-spariti');
    assert.match(lost?.text ?? '', /da 601 a 899px/);
    assert.ok(rules(bad).has('immagine-deformata'));
    assert.deepEqual(bad.report.pages.filter(({ sweep }) => sweep).map(({ width }) => width), [320, 600, 601, 899, 900, 1920]);
    const sound = await look(dir, [at('buona'), '--stress', '--name', 'buona']);
    assert.deepEqual([...rules(sound)], []);
    assert.equal(summary(sound).code, 0);
    const plain = await look(dir, [at('rotta'), at('buona'), '--widths', '1440', '--name', 'due']);
    assert.match(plain.report.pages[0].found.find(({ rule }) => rule === 'fuori-dal-sistema')?.text ?? '', /#123456/);
    assert.ok(!plain.report.pages[1].found.some(({ rule }) => rule === 'fuori-dal-sistema'));
  });

  test('one login serves every width, and a stop leaves a photo', async (t) => {
    const { dir, write } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    let logins = 0;
    let limited = 0;
    const server = createServer((request, response) => {
      if (request.url === '/entra') {
        logins += 1;
        return response.writeHead(302, { 'set-cookie': 'chi=io; Path=/', location: '/dentro' }).end();
      }
      const known = /chi=io/.test(request.headers.cookie ?? '');
      if (request.url === '/dentro' && known && limited > 0) {
        limited -= 1;
        return response.writeHead(302, { location: '/troppi' }).end();
      }
      if (request.url === '/limita') limited = 1;
      if (request.url === '/troppi') return response.writeHead(429, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title><h1>Troppe richieste</h1>');
      if (request.url === '/dentro' && !known) return response.writeHead(302, { location: '/accesso' }).end();
      response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="it"><title>x</title><main><h1>${known ? 'Dentro' : 'Accesso'}</h1><form action="/entra" method="post"><button style="min-height:44px">Entra</button></form></main></html>`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const at = `http://127.0.0.1:${server.address().port}/dentro`;
    write('accesso.json', JSON.stringify([{ click: 'text=Entra' }, { wait: 'text=Dentro' }]));
    try {
      const { report } = await look(dir, [at, '--login', path.join(dir, 'accesso.json')]);
      assert.deepEqual([logins, report.pages.map(({ parts }) => parts[0])], [1, ['titolo: Dentro', 'titolo: Dentro']]);
      limited = -1;
      write('accesso.json', JSON.stringify([{ click: 'text=Entra' }, { wait: 'text=Dentro' }, { goto: '/limita' }]));
      const waited = await look(dir, [at, '--login', path.join(dir, 'accesso.json')]);
      assert.ok(!waited.errors.some(({ rule }) => rule === 'altra-pagina'), 'after a 429 the page is asked again');
    } catch (error) {
      if (/nessun browser/.test(error.message)) return t.skip(error.message);
      throw error;
    }
    const out = await look(dir, [at]);
    assert.ok(out.errors.some(({ rule }) => rule === 'altra-pagina'));
    write('accesso.json', JSON.stringify([{ click: 'text=Manca' }]));
    await assert.rejects(look(dir, [at, '--login', path.join(dir, 'accesso.json')]), (error) => existsSync(/fermato: (.+)$/.exec(error.message)[1]));
  });

  // One server and one way to skip for the tests below.
  const site = async (t, pages) => {
    const { dir, write } = repo(t);
    process.env.HARNESS_LOOK_ENGINE ??= engine(root);
    const server = createServer(async (request, response) => {
      const answer = pages[new URL(request.url, 'http://x').pathname];
      if (typeof answer === 'function') return answer(request, response);
      response.writeHead(answer ? 200 : 404, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>x</title><style>body{font:16px/1.5 sans-serif;margin:16px;color:#111;background:#fff}button{font:inherit;min-height:44px;padding:0 16px}</style><main>${answer ?? ''}</main></html>`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => (server.closeAllConnections(), server.close()));
    const run = async (name, ...args) => {
      try {
        return await look(dir, [`http://127.0.0.1:${server.address().port}${name}`, ...args]);
      } catch (error) {
        if (/nessun browser/.test(error.message)) return t.skip(error.message);
        throw error;
      }
    };
    const on = (result, rule, page) => result.report.pages.filter((item) => !page || item.page === page).flatMap(({ found }) => found).filter((item) => item.rule === rule).map((item) => item.on);
    return { dir, write, run, on, steps: (list) => (write('p.json', JSON.stringify(list)), path.join(dir, 'p.json')) };
  };

  test('text and commands cut in any direction are seen, what is hidden on purpose is not', async (t) => {
    const s = await site(t, {
      '/': `<style>.b{width:200px;overflow:hidden}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.sr:focus{width:auto;height:auto;clip:auto}</style>
        <a class="sr" href="#x">Vai al contenuto</a><p class="sr">Solo per chi ascolta</p>
        <div class="b" style="height:30px"><p style="margin:0">Alto: una nota che va a capo più volte e di cui si legge solo la prima riga</p></div>
        <div class="b" style="white-space:nowrap"><span>Largo: un nome molto lungo dentro un elemento figlio</span></div>
        <div class="b" style="height:20px"><button>Conferma</button></div>
        <div class="b" style="height:30px;overflow:auto"><p tabindex="0" style="margin:0">Scorre: una nota che va a capo più volte ma si può scorrere fino in fondo</p></div>
        <div class="b" style="height:0"><p>Chiuso: il contenuto di una riga ripiegata</p></div>
        <div class="b"><h2 style="line-height:1;margin:0">Giusto</h2></div>`,
    });
    const result = await s.run('/', '--widths', '360');
    if (!result) return;
    assert.deepEqual(s.on(result, 'testo-tagliato').map((text) => /«(\w+)/.exec(text)[1]), ['Alto', 'Largo']);
    assert.deepEqual(s.on(result, 'comando-tagliato'), ['button «Conferma»']);
    assert.deepEqual(s.on(result, 'bersaglio-piccolo'), []);
  });

  test('the ring of a control drawn by hand is looked for where a person sees it', async (t) => {
    const s = await site(t, {
      '/': `<style>input{position:absolute;opacity:0;width:44px;height:44px;margin:0}.t{display:block;width:44px;height:44px;background:#04a}.ok:focus-visible+.t{outline:3px solid #c00}.in:focus-visible+.t::after{content:"";display:block;height:44px;box-shadow:0 0 0 3px #c00}
        .lento{outline:none;transition:box-shadow .3s}.lento:focus-visible{box-shadow:0 0 0 3px #c00}</style>
        <label><input class="ok" type="checkbox" aria-label="Buono"><span class="t"></span></label><label><input class="in" type="checkbox" aria-label="Dentro"><span class="t"></span></label>
        <label><input type="checkbox" aria-label="Muto"><span class="t"></span></label><button class="lento">Lento</button><style>.figlio{outline:none}.figlio:focus-visible span{box-shadow:0 0 0 2px #c00}</style><button class="figlio"><b><span>Figlio</span></b></button><iframe title="Altro" srcdoc="<button>Dentro</button>"></iframe><div id="o"></div><span tabindex="0" aria-hidden="true">.</span>
        <script>o.attachShadow({mode:'open'}).innerHTML='<button>Ombra</button>'</script>`,
    });
    const result = await s.run('/', '--widths', '1440');
    if (result) assert.deepEqual(s.on(result, 'focus-invisibile'), ['input «Muto»']);
  });

  test('--dark turns on the theme of the project, and says when there is none', async (t) => {
    const s = await site(t, { '/si': '<style>[data-theme="dark"] body{background:#111;color:#eee}</style><p>Testo</p>', '/no': '<p>Testo</p>' });
    const dark = await s.run('/si', '--dark', '--widths', '360');
    if (!dark) return;
    assert.deepEqual(s.on(dark, 'tema-scuro-assente'), []);
    assert.deepEqual(dark.report.pages[0].style.coloriTesto, ['rgb(238, 238, 238)']);
    assert.equal(s.on(await s.run('/no', '--dark', '--widths', '360'), 'tema-scuro-assente').length, 1);
  });

  test('a rule that finds nothing and a depth that went away are said', async (t) => {
    let style = 'box-shadow:0 2px 8px #0003;backdrop-filter:blur(8px);border-radius:12px;background:#fffc';
    const s = await site(t, { '/': (request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="it"><title>x</title><main><div style="width:200px;height:90px;${style}">Nota</div></main></html>`) });
    s.write('docs/ux/regole.json', JSON.stringify([{ id: 'tabelle', says: 'no, meno bordi', date: '2027-01-01', on: '.tabella-di-prima td', css: 'border-left-width', max: 0 }]));
    const before = await s.run('/', '--widths', '360', '--name', 'prima');
    if (!before) return;
    assert.match(summary(before).text, /non hanno trovato nulla[^\n]*tabelle/);
    style = '';
    const after = await s.run('/', '--widths', '360', '--against', 'prima');
    assert.match(summary(after).text, /Profondità persa[\s\S]*ombre 1 → 0[\s\S]*sfocature 1 → 0/);
  });

  test('a page photographed while an answer is still missing says so; the limits wait for it', async (t) => {
    const s = await site(t, {
      '/': '<h1>Ordini</h1><p id="p">Carico</p><script>fetch("/dati").then((r)=>{if(!r.ok)throw 0;return r.json()}).then((l)=>{p.textContent=l.length?l.join(" "):"Nessun ordine: creane uno"}).catch(()=>{p.textContent="Ordini non caricati: riprova"})</script>',
      '/muta': '<h1>Ordini</h1><p>Carico</p><script>fetch("/mai")</script>',
      '/mai': () => {},
      '/dati': (request, response) => setTimeout(() => response.writeHead(200, { 'content-type': 'application/json' }).end('["Rossi","Verdi"]'), 5500),
    });
    const [plain, stress] = await Promise.all([s.run('/muta', '--widths', '360', '--name', 'foto'), s.run('/', '--stress')]);
    if (!plain) return;
    assert.equal(s.on(plain, 'dati-in-arrivo').length, 1);
    assert.deepEqual([s.on(stress, 'stati-a-mano'), stress.errors.map(({ rule }) => rule)], [[], []]);
    assert.deepEqual(stress.report.pages.map(({ page }) => page).filter((page) => /attesa|vuoto|errore/.test(page)), ['/ · attesa', '/ · vuoto', '/ · errore']);
  });

  test('a journey presses twice at a given time, stops half way down and looks at the keyboard in a window', async (t) => {
    const sent = [];
    const s = await site(t, {
      '/': `<button id="a" onclick="fetch('/salva',{method:'POST'});this.textContent='Invio'">Salva</button><button id="b" onclick="this.disabled=true;fetch('/una',{method:'POST'})">Una</button>
        <button id="m" onclick="male.style.display='block'">Male</button><button id="n" onclick="bene.showModal()">Bene</button>
        <div id="male" role="dialog" aria-modal="true" aria-label="Male" style="display:none;position:fixed;inset:80px 20px auto;background:#fff;border:1px solid"><button>Chiudi</button></div><dialog id="bene" aria-label="Bene"><button>Chiudi</button></dialog><div style="height:3000px">Alta</div>`,
      '/salva': (request, response) => (sent.push('salva'), response.writeHead(204).end()),
      '/una': (request, response) => (sent.push('una'), response.writeHead(204).end()),
    });
    assert.throws(() => readSteps(s.steps([{ again: ['#a'] }])), /non valido/);
    assert.throws(() => readSteps(s.steps([{ scroll: 2 }])), /non valido/);
    const result = await s.run('/', '--widths', '360', '--journey', s.steps([{ again: ['#a', 150] }, { photo: 'due' }, { again: ['#b', 150] }, { photo: 'una' }, { scroll: 0.5 }, { photo: 'mezzo' }, { scroll: 0 }, { click: '#m' }, { photo: 'male' }, { goto: '/' }, { click: '#n' }, { photo: 'bene' }]));
    if (!result) return;
    assert.deepEqual(sent, ['salva', 'salva', 'una']);
    assert.equal(s.on(result, 'doppio-invio', 'due').length, 1);
    assert.equal(s.on(result, 'doppio-invio', 'una').length, 0);
    const size = (name) => readFileSync(path.join(result.dir, result.report.pages.find(({ page }) => page === name).photo)).readUInt32BE(20);
    assert.ok(size('due') > 3000 && size('mezzo') === 800, 'half way down the photo is the screen, not the whole page');
    assert.equal(s.on(result, 'finestra-senza-tastiera', 'male').length, 1);
    assert.equal(s.on(result, 'finestra-senza-tastiera', 'bene').length, 0);
  });

  test('--motion shows the entrance of a page in frames, and says when nothing moves', async (t) => {
    const s = await site(t, { '/si': '<style>@keyframes e{from{transform:translateX(200px)}}h1{animation:e 600ms}</style><h1>Entra</h1>', '/no': '<h1>Ferma</h1>' });
    const moving = await s.run('/si', '--motion', '--widths', '360');
    if (!moving) return;
    const { frames } = moving.report.pages[0];
    assert.equal(frames.length, 4);
    assert.ok(frames.every((file) => existsSync(path.join(moving.dir, file))) && summary(moving).text.includes(frames[0]));
    assert.deepEqual([s.on(moving, 'movimento-ridotto'), s.on(moving, 'nessun-movimento')], [[], []]);
    assert.equal(s.on(await s.run('/no', '--motion', '--widths', '360'), 'nessun-movimento').length, 1);
  });

  test('a photo in the middle of a journey does not move the keyboard, and sound windows are left alone', async (t) => {
    const trap = (id) => `addEventListener('keydown',(e)=>{if(e.key!=='Tab'||${id}.hidden)return;const l=[...${id}.querySelectorAll('input,button')],i=l.indexOf(document.activeElement);e.preventDefault();l[(i+(e.shiftKey?-1:1)+l.length)%l.length].focus()})`;
    const box = 'style="position:fixed;inset:60px 20px auto;background:#fff;border:1px solid;padding:16px"';
    const s = await site(t, {
      '/': `<h1 id="h">Clienti</h1><button id="apri" onclick="w.hidden=false;nome.focus()">Apri</button>
        <div id="w" role="dialog" aria-modal="true" aria-label="Cliente" hidden ${box}><form onsubmit="event.preventDefault();h.textContent='Salvato '+nome.value;w.hidden=true"><input id="nome" aria-label="Nome"><button>Salva</button><button type="button" onclick="h.textContent='Eliminato'">Elimina</button><button type="button">Copia</button><button type="button">Chiudi</button></form></div><script>${trap('w')}</script>`,
      '/contenitore': `<button id="apri" onclick="c.hidden=false;c.focus()">Apri</button><div id="c" tabindex="-1" hidden ${box}><div role="dialog" aria-modal="true" aria-label="Dentro"><button>Chiudi</button></div></div><script>${trap('c')}</script>`,
      '/due': '<dialog id="conferma" aria-label="Conferma"><button>Sì</button></dialog><button id="apri" onclick="sotto.showModal();conferma.showModal()">Apri</button><dialog id="sotto" aria-label="Sotto"><button>Chiudi</button></dialog>',
      '/elenco': `<button id="apri" onclick="w.hidden=false;l.hidden=false;o.focus()">Apri</button><div id="w" role="dialog" aria-modal="true" aria-label="Filtro" hidden ${box}><button aria-controls="l">Stato</button></div><ul id="l" role="listbox" hidden><li id="o" role="option" tabindex="0">Aperto</li></ul><script>addEventListener('keydown',(e)=>{if(e.key==='Tab')e.preventDefault()})</script>`,
      '/passi': '<button id="apri" onclick="p.showModal()">Apri</button><dialog id="p" aria-label="Passi"><button id="avanti" onclick="this.remove()">Avanti</button><button>Fine</button></dialog>',
      '/vuota': '<button id="apri" onclick="w.hidden=false">Apri</button><div id="w" role="dialog" aria-modal="true" aria-label="Involucro" hidden style="position:relative"><div style="position:fixed;inset:60px 20px auto;background:#fff"><button>Chiudi</button></div></div><div role="dialog" aria-label="Avviso" style="position:fixed;bottom:0">Solo un avviso</div>',
    });
    const walk = (name, steps) => s.run(name, '--widths', '360', '--name', name.slice(1) || 'salva', '--journey', s.steps(steps));
    const saved = await walk('/', [{ click: '#apri' }, { fill: ['#nome', 'Rossi'] }, { photo: 'compilato' }, { press: 'Enter' }, { photo: 'dopo' }]);
    if (!saved) return;
    assert.ok(saved.report.pages.find(({ page }) => page === 'dopo').parts.includes('titolo: Salvato Rossi'));
    for (const name of ['/', '/contenitore', '/due', '/elenco']) assert.deepEqual(s.on(name === '/' ? saved : await walk(name, [{ click: '#apri' }, { photo: 'aperta' }]), 'finestra-senza-tastiera'), [], name);
    assert.deepEqual(s.on(await walk('/passi', [{ click: '#apri' }, { click: '#avanti' }, { photo: 'aperta' }]), 'finestra-senza-tastiera'), []);
    assert.deepEqual(s.on(await walk('/vuota', [{ click: '#apri' }, { photo: 'aperta' }]), 'finestra-senza-tastiera'), ['finestra «Involucro»']);
  });

  test('only a command that a person cannot use is cut', async (t) => {
    const card = (name) => `<div class="c" style="flex:0 0 150px;height:100px;border:1px solid"><p style="margin:0">${name}</p><button>Apri ${name}</button></div>`;
    const s = await site(t, {
      '/sana': `<div style="overflow:hidden;height:50px;width:200px"><button>Menu</button><div style="position:absolute;background:#fff"><button>Modifica</button><br><button>Copia</button></div></div>
        <div style="overflow:hidden;width:250px;margin-top:120px"><div style="display:flex;gap:8px">${['Uno', 'Due', 'Tre'].map(card).join('')}</div></div>
        <div style="overflow:hidden;width:250px"><div><ul style="display:flex;gap:8px;margin:0;padding:0;list-style:none;transform:translateX(-60px)">${['Quattro', 'Cinque'].map((name, i) => `<li class="s${i}" style="flex:0 0 220px"><a href="#" style="display:block;padding:10px">Guarda ${name}</a></li>`).join('')}</ul></div></div>
        <div style="overflow:hidden;width:250px"><div style="display:flex;gap:8px">${['attiva', 'altra'].map((name) => `<div class="${name}" style="flex:0 0 150px;height:90px"><button>Apri ${name}</button></div>`).join('')}</div></div>`,
      '/testo': '<div style="overflow:hidden;height:60px;width:220px"><p style="margin:0;height:20px;overflow:hidden">Una nota che va a capo più volte e di cui si legge solo la prima riga</p><button style="margin-top:10px">Conferma</button></div>',
      '/insieme': '<div style="overflow:hidden;height:36px;width:200px"><span>Nota</span><p style="margin:0">Testo su una riga e poi ancora molte altre parole che vanno a capo</p></div><div style="overflow:hidden;height:30px;width:150px"><h2 style="margin:0;line-height:60px">Titolo</h2></div><div style="overflow:hidden;height:30px;width:150px;display:flex"><p style="margin:0">Un titolo che va a capo su più righe</p><button>Conferma</button></div>',
      '/sotto': '<div style="overflow:hidden;height:60px;width:220px"><p style="margin:0;height:70px">Riepilogo</p><button>Conferma</button></div>',
      '/bloccata': '<style>html,body{height:100%;margin:0;overflow:hidden}</style><div style="height:780px">Carrello</div><button>Paga ora</button>',
      '/ferma': '<style>body{overflow:hidden}</style><div style="height:780px">Pagina sotto una finestra</div><button>Paga ora</button>',
    });
    const cut = async (name) => {
      const result = await s.run(name, '--widths', '360', '--name', name.slice(1));
      return result && result.report.pages[0].found.filter(({ rule }) => /^comando-/.test(rule)).map(({ level, on }) => `${level} ${on}`);
    };
    const sound = await cut('/sana');
    if (!sound) return;
    assert.ok(sound.every((line) => line.startsWith('attenzione') && !/Modifica|Copia/.test(line)), sound.join());
    assert.deepEqual(await cut('/testo'), ['errore button «Conferma»']);
    assert.deepEqual(await cut('/insieme'), ['errore button «Conferma»']);
    assert.deepEqual(await cut('/sotto'), ['attenzione button «Conferma»']);
    assert.deepEqual(await cut('/bloccata'), ['errore button «Paga ora»']);
    assert.deepEqual(await cut('/ferma'), []);
  });

  test('the dark theme reaches every photo, and the painted page decides whether it is dark', async (t) => {
    const dark = '<style>.dark body{background:#111;color:#eee}</style>';
    const s = await site(t, {
      '/si': `${dark}<h1>Ordini</h1>`,
      '/involucro': '<style>body{margin:0}.dark .w{background:#111;color:#eee}.w{min-height:100vh}</style><div class="w">Testo</div>',
      '/pannello': `${dark}<div style="background:#fff;color:#111;height:95vh">Testo</div>`,
    });
    const first = await s.run('/si', '--dark', '--motion', '--widths', '360', '--name', 'moto');
    if (!first) return;
    const limits = await s.run('/si', '--dark', '--stress', '--name', 'limiti');
    for (const page of limits.report.pages) if (page.style) assert.deepEqual(page.style.coloriTesto, ['rgb(238, 238, 238)']);
    assert.deepEqual([s.on(first, 'tema-scuro-assente'), s.on(limits, 'tema-scuro-assente')], [[], []]);
    // A dark frame and the dark photo weigh far less apart than a white one: the pixels are asked to the page.
    assert.deepEqual(s.on(await s.run('/involucro', '--dark', '--widths', '360', '--name', 'inv'), 'tema-scuro-assente'), []);
    assert.equal(s.on(await s.run('/pannello', '--dark', '--widths', '360', '--name', 'pan'), 'tema-scuro-assente').length, 1);
    assert.equal(s.on(await s.run('/pannello', '--dark', '--stress', '--name', 'pan2'), 'tema-scuro-assente').length, 1);
  });

  test('a slow start is waited for, an endless answer only once, and a stopped write is not sent twice', async (t) => {
    const s = await site(t, {
      '/lenta': '<style>@keyframes e{from{transform:translateX(200px)}}h1{animation:e 600ms}</style><div id="r"></div><script>setTimeout(()=>{r.innerHTML="<h1>Entra</h1>"},1200)</script>',
      '/eventi': '<h1>Ordini</h1><script>fetch("/mai")</script>',
      '/mai': () => {},
      '/gql': (request, response) => response.writeHead(200, { 'content-type': 'application/json' }).end('{}'),
      '/ore': (request, response) => response.writeHead(204).end(),
      '/invii': `<button id="a" onclick="this.disabled=true;fetch('/ore',{method:'POST'}).catch(()=>{this.disabled=false})">Salva</button><button id="g" onclick="fetch('/gql',{method:'POST',body:JSON.stringify({query:'query x'})});this.textContent='Cerco'">Cerca</button>`,
    });
    const slow = await s.run('/lenta', '--motion', '--widths', '360', '--name', 'lenta');
    if (!slow) return;
    assert.deepEqual([s.on(slow, 'nessun-movimento'), s.on(slow, 'pagina-vuota')], [[], []]);
    const held = await s.run('/invii', '--widths', '360', '--name', 'ferma', '--read-only', '--journey', s.steps([{ again: ['#a', 800] }, { photo: 'ferma' }]));
    assert.deepEqual([s.on(held, 'doppio-invio').length, s.on(held, 'doppio-invio-non-provato').length], [0, 1]);
    const read = await s.run('/invii', '--widths', '360', '--name', 'legge', '--journey', s.steps([{ again: ['#g', 150] }, { photo: 'legge' }]));
    assert.deepEqual(s.on(read, 'doppio-invio'), []);
    const from = Date.now();
    await s.run('/eventi', '--stress', '--name', 'eventi');
    assert.ok(Date.now() - from < 75_000, `${Date.now() - from} ms`);
  });

  test('a respected rule is not idle, and a wait after a scroll keeps the screen', async (t) => {
    const s = await site(t, { '/': '<h1>Ordini</h1><div style="height:3000px">Alta</div>' });
    s.write('docs/ux/regole.json', JSON.stringify([{ id: 'niente-tabelle', says: 'mai tabelle', date: '2027-01-01', on: 'table', allow: 0 }]));
    const result = await s.run('/', '--widths', '360', '--journey', s.steps([{ scroll: 0.5 }, { wait: 'h1' }, { photo: 'mezzo' }]));
    if (!result) return;
    assert.doesNotMatch(summary(result).text, /non hanno trovato nulla/);
    assert.equal(readFileSync(path.join(result.dir, result.report.pages.find(({ page }) => page === 'mezzo').photo)).readUInt32BE(20), 800);
  });
});
