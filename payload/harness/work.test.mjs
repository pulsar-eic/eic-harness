import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { findingsOn, recordFound } from './errors.mjs';
import { check } from './intent.mjs';
import { models } from './models.mjs';
import { command, isPaused, readWork, userEvents, workGate, workHint } from './work.mjs';

const SESSION = 'sessione-1';
const later = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const prompt = (text, seconds = 5) => ({
  type: 'user',
  origin: { kind: 'human' },
  timestamp: later(seconds),
  message: { content: text },
});
const esc = (seconds = 6) => ({
  type: 'user',
  timestamp: later(seconds),
  message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] },
});

function repo(t, tickets = '## T1 — Uno\nBloccato da: nessuno\n\n## T2 — Due\nBloccato da: T1\n\n## T3 — Tre\nBloccato da: nessuno\n') {
  const root = mkdtempSync(path.join(tmpdir(), 'work-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const slice = path.join(root, 'docs/slices/prova');
  mkdirSync(slice, { recursive: true });
  writeFileSync(path.join(root, 'docs/slices/INDEX.md'), '| N | Slug | Titolo | Stato |\n|---|---|---|---|\n| 1 | prova | Prova | pronta |\n');
  writeFileSync(path.join(slice, 'TICKETS.md'), tickets);
  writeFileSync(path.join(slice, 'MAP.md'), 'Stato: pronta\n');
  git('add', '-A');
  git('commit', '-qm', 'docs: piano');
  const dir = path.join(root, '.git');
  const work = (...argv) => command(argv, { cwd: root, session: SESSION });
  const gate = (main = [], input = {}) => workGate({ session_id: SESSION, ...input }, { dir, main });
  const commit = (id) => {
    git('commit', '-q', '--allow-empty', '-m', `feat: x (prova ${id})`);
    return git('rev-parse', 'HEAD');
  };
  const verdict = (id, value) =>
    appendFileSync(path.join(dir, 'harness-verifier.log'), `${JSON.stringify({ head: git('rev-parse', 'HEAD'), key: `prova ${id}`, verdict: value })}\n`);
  const review = (sha, exit = 0) =>
    appendFileSync(path.join(dir, 'codex-review-recovered.log'), `${later(1)} ${git('rev-parse', `${sha}^`)}..${sha} exit ${exit}\n`);
  const finish = (id) => {
    const sha = commit(id);
    verdict(id, 'PASS');
    review(sha);
  };
  return { root, dir, git, work, gate, commit, verdict, review, finish };
}

test('no open work: the turn ends', (t) => {
  assert.deepEqual(repo(t).gate(), { block: false });
});

test('a ticket is over only when committed, verified and reviewed, then the next one is due', (t) => {
  const r = repo(t);
  r.work('start', '1');
  assert.match(r.gate().reason, /Ora: T1 — Uno, da fare/);
  const sha = r.commit('T1');
  assert.match(r.gate().reason, /T1 \(PASS del verifier mancante\)/);
  r.verdict('T1', 'PASS');
  assert.match(r.gate().reason, /T1 \(review Codex mancante\)/);
  r.review(sha);
  assert.match(r.gate().reason, /Ora: T2 — Due, da fare/);
  r.finish('T2');
  r.finish('T3');
  assert.deepEqual(r.gate(), { block: false, notice: 'Lavoro finito.' });
  assert.equal(readWork(r.dir, SESSION), null);
});

test('a commit after the PASS reopens the ticket', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  r.finish('T1');
  r.commit('T1');
  assert.match(r.gate().reason, /T1 \(PASS del verifier mancante\)/);
});

test('a review that could not run does not hold the session', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  const sha = r.commit('T1');
  r.verdict('T1', 'PASS');
  r.review(sha, 1);
  const { block, notice } = r.gate();
  assert.equal(block, false);
  assert.match(notice, /Lavoro finito\..*Review Codex ASSENTE per T1: harness\/run review --commit [0-9a-f]{9}/);
});

test('an open finding of the review holds its ticket until it is corrected or dismissed with a reason', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  const sha = r.commit('T1');
  r.verdict('T1', 'PASS');
  r.review(sha);
  const found = (text, head = sha) => recordFound(r.root, [{ source: 'codex', head, text }])[0];
  const errors = (...args) => spawnSync(process.execPath, [path.join(import.meta.dirname, 'errors.mjs'), ...args], { cwd: r.root, encoding: 'utf8' });
  const [first, second] = [found('- [P1] any tenant can cancel — src/a.ts:3'), found('- [P2] refund twice — src/a.ts:9')];
  found('- [P3] a name — src/a.ts:1');
  found('- [P1] of something else — src/b.ts:1', r.git('rev-parse', 'HEAD^'));
  assert.match(r.gate().reason, new RegExp(`T1 \\(rilievi Codex aperti: ${first}, ${second}\\)`));
  const fix = r.commit('T1');
  r.verdict('T1', 'PASS');
  assert.equal(errors('fix', first, fix).status, 0);
  assert.match(r.gate().reason, new RegExp(`rilievi Codex aperti: ${second}\\)`));
  assert.equal(errors('dismiss', second, 'no').status, 1, 'a reason is needed');
  assert.equal(errors('dismiss', second, 'la banca rifiuta già il secondo rimborso, provato da refund.test.ts').status, 0);
  assert.match(errors().stdout, /scartato: la banca rifiuta/);
  assert.equal(errors('dismiss', first, 'un motivo scritto per esteso').status, 1, 'already corrected');
  const { block, notice } = r.gate();
  assert.equal(block, false);
  assert.match(notice, new RegExp(`Rilievi scartati: ${second} \\(la banca rifiuta`));
});

test('what the plan left without a proof is said at the end', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  const sha = r.commit('T1');
  appendFileSync(path.join(r.dir, 'harness-verifier.log'), `${JSON.stringify({ head: sha, key: 'prova T1', verdict: 'PASS', evidence: { level: 'ordinary', checks: [{ agent: 'verifier', verdict: 'PASS', proof: 'a'.repeat(64), model: `claude-${models.verifier}-x` }], gaps: [{ id: 'T1.2', reason: 'serve la banca vera' }] } })}\n`);
  r.review(sha);
  assert.match(r.gate().notice, /Senza prova, come dice il piano: T1\.2 \(serve la banca vera\)/);
});

test('tickets finished before the work started need no new review', (t) => {
  const r = repo(t);
  r.git('commit', '-q', '--allow-empty', '--date=2020-01-01T00:00:00Z', '-m', 'feat: x (prova T1)');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--amend', '--allow-empty', '--no-edit'], {
    cwd: r.root,
    env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' },
  });
  r.verdict('T1', 'PASS');
  assert.match(r.work('start', 'prova', 'T1'), /Niente di aperto/);
});

test('only the named tickets, only this session', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T3');
  assert.doesNotMatch(r.gate().reason, /T1/);
  assert.deepEqual(r.gate([], { session_id: 'altra' }), { block: false });
});

test('a question parks its ticket and what depends on it; the rest goes on', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  r.work('ask', 'Rosso o blu?', 'T1');
  assert.match(r.gate().reason, /Ora: T3/);
  r.finish('T3');
  const end = r.gate();
  assert.equal(end.block, false);
  assert.match(end.notice, /Serve una tua risposta: Rosso o blu\?/);
  assert.match(r.gate([prompt('blu')]).reason, /Ora: T1/);
});

test('Esc or «fermati» pauses, «continua» resumes', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  assert.match(r.gate([esc()]).notice, /in pausa/);
  assert.equal(r.gate([esc(6), prompt('perché quel file?', 7)]).block, false);
  assert.equal(r.gate([esc(6), prompt('ok, continua', 7)]).block, true);
  assert.equal(r.gate([esc(6), prompt('procediamo con la prima', 7)]).block, true);
  assert.equal(r.gate([prompt('fermati')]).block, false);
  assert.equal(r.gate([prompt('a che punto sei?')]).block, true);
});

test('pause words', () => {
  const paused = (text) => isPaused([{ at: 1, text }]);
  for (const text of ['Fermati', 'ok fermati qui', 'stop', 'basta così', 'pausa.', 'fermati, devo uscire', 'per favore fermati', 'aspetta', 'aspetta un attimo', 'Aspetta, ho sbagliato file', 'stop, prima spiegami', 'fermiamoci qui', 'basta così per oggi', 'basta per oggi, grazie', 'fermati, non continuare']) assert.equal(paused(text), true, text);
  for (const text of ['non fermarti', 'basta aggiungere un campo', 'fermati solo se manca un permesso', 'stop al doppio invio del modulo', 'aspetta che finisca il test e poi vai', 'fermiamoci solo se è rosso', 'aspettavo il totale', 'la pagina si ferma', 'aspetta, continua pure', 'Fermo, non toccare il database, continua con il resto', 'Aspetta: prima finisci T2, poi fai T3', 'pausa: il pulsante della musica non va'])
    assert.equal(paused(text), false, text);
});

test('prompts queued mid-turn count, notifications and tool results do not', () => {
  const queued = (origin, text) => ({ type: 'attachment', timestamp: later(1), attachment: { type: 'queued_command', origin, prompt: text } });
  const events = userEvents([
    queued({ kind: 'human' }, 'fermati'),
    queued({ kind: 'task-notification' }, 'fermati'),
    { type: 'user', timestamp: later(1), toolUseResult: {}, message: { content: 'fermati' } },
    { type: 'user', timestamp: later(1), isCompactSummary: true, message: { content: 'fermati' } },
    { type: 'user', timestamp: later(1), isMeta: true, message: { content: 'fermati' } },
  ]);
  assert.equal(events.length, 1);
});

test('background work ends the turn, a server or a recurring schedule does not', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  const shell = (cmd) => ({ background_tasks: [{ type: 'shell', status: 'running', command: cmd }] });
  assert.deepEqual(r.gate([], shell('npx vitest run > /dev/null')), { block: false, waiting: true });
  assert.deepEqual(r.gate([], shell('harness/run start 44')), { block: false, waiting: true });
  assert.deepEqual(r.gate([], { background_tasks: [{ type: 'subagent', status: 'running' }] }), { block: false, waiting: true });
  assert.deepEqual(r.gate([], { session_crons: [{ recurring: false }] }), { block: false, waiting: true });
  assert.equal(r.gate([], shell('pnpm dev')).block, true);
  assert.equal(r.gate([], { session_crons: [{ recurring: true }] }).block, true);
});

test('three blocks with no progress release the turn; progress or a new prompt rearms it', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  for (let i = 0; i < 3; i += 1) assert.equal(r.gate().block, true);
  assert.match(r.gate().notice, /senza progressi/);
  writeFileSync(path.join(r.root, 'nuovo.txt'), 'x');
  assert.equal(r.gate().block, true);
  for (let i = 0; i < 3; i += 1) r.gate();
  assert.equal(r.gate().block, false);
  assert.equal(r.gate([prompt('e adesso?')]).block, true);
});

test('a dependency left out of the work ends the turn and says so', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T2');
  assert.match(r.gate().notice, /Nessun ticket può partire: T2/);
});

test('steps outside a slice need a proof each', (t) => {
  const r = repo(t);
  r.work('steps', 'togli il file', 'lancia i test');
  assert.match(r.gate().reason, /Ora: 1 — togli il file/);
  assert.throws(() => r.work('done', '1'), /Uso/);
  r.work('done', '1', 'git rm');
  r.work('done', '2', '12 passed');
  assert.deepEqual(r.gate(), { block: false, notice: 'Lavoro finito.' });
});

test('a ticket is accepted without a second verdict only after a FAIL', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  const sha = r.commit('T1');
  r.review(sha);
  assert.throws(() => r.work('done', 'T1', 'testo corretto'), /serve prima harness\/run verify/);
  r.verdict('T1', 'FAIL');
  r.work('done', 'T1', 'testo corretto');
  assert.equal(r.gate().notice, 'Lavoro finito. Non riverificati: T1: testo corretto.');
});

test('a map that is not ready, an unknown ticket or a missing session cannot start', (t) => {
  const r = repo(t);
  assert.throws(() => r.work('start', 'prova', 'T9'), /sconosciuti: T9/);
  assert.throws(() => command(['start', 'prova'], { cwd: r.root, session: undefined }), /Sessione/);
  writeFileSync(path.join(r.root, 'docs/slices/prova/MAP.md'), 'Stato: mappa\n');
  assert.throws(() => r.work('start', 'prova'), /Mappa non pronta/);
});

test('stop closes the work; the session start names what is open', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  assert.match(workHint(r.root, SESSION), /Riprendi da T1/);
  assert.equal(workHint(r.root, 'altra'), '');
  assert.match(r.work('stop'), /Lavoro chiuso/);
  assert.deepEqual(r.gate(), { block: false });
});

const INTENT = "# Intent\n\nStato: approvato il 31/12/2026.\n\n## Esito voluto\n- il capo vede le ore\n- il capo corregge le ore\n";
const RISOLTI = '1. RISOLTO | a\n2. RISOLTO | b';

function withIntent(t, text = INTENT) {
  const r = repo(t, '## T1 — Uno\nBloccato da: nessuno\n');
  writeFileSync(path.join(r.root, 'docs/slices/prova/intent.md'), text);
  const compare = (result) =>
    check(r.root, 'prova', () => [
      { type: 'assistant', message: { model: `claude-${models.verifier}-5` } },
      { type: 'result', subtype: 'success', is_error: false, result },
    ]);
  return { ...r, compare };
}

test('the effort ends only after its result was compared with the user\'s words', (t) => {
  const r = withIntent(t);
  r.work('start', 'prova');
  assert.doesNotMatch(r.gate().reason, /intent/);
  r.finish('T1');
  assert.match(r.gate().reason, /da fare con harness\/run intent prova/);
  assert.throws(() => r.work('done', 'intent', 'va bene così'), /serve prima/);
  r.compare('1. RISOLTO | a');
  assert.match(r.gate().reason, /da fare con harness\/run intent prova/);
  r.compare('1. RISOLTO | a\n2. NON RISOLTO | manca il pulsante');
  assert.match(r.gate().reason, /aperti i punti 2/);
  r.compare(RISOLTI);
  assert.deepEqual(r.gate(), { block: false, notice: 'Lavoro finito.' });
});

test('a later commit of the effort or a changed intent asks for a new comparison', (t) => {
  const r = withIntent(t);
  r.work('start', 'prova');
  r.finish('T1');
  r.compare(RISOLTI);
  r.finish('T1');
  assert.match(r.gate().reason, /da fare con harness\/run intent/);
  r.compare(RISOLTI);
  writeFileSync(path.join(r.root, 'docs/slices/prova/intent.md'), `${INTENT}- il capo stampa le ore\n`);
  assert.match(r.gate().reason, /da fare con harness\/run intent/);
});

test('the user may accept an open point, or be asked about it', (t) => {
  const r = withIntent(t);
  r.work('start', 'prova');
  r.finish('T1');
  r.compare('1. RISOLTO | a\n2. NON PROVATO | b');
  r.work('ask', 'Il punto 2 resta fuori?', 'intent');
  assert.equal(r.gate().block, false);
  r.work('done', 'intent', 'sì, resta fuori');
  assert.equal(r.gate().block, false);
  assert.equal(readWork(r.dir, SESSION), null);
});

test('a draft does not start; an intent older than the format asks nothing', (t) => {
  const draft = withIntent(t, INTENT.replace('approvato il 31/12/2026', 'bozza'));
  assert.throws(() => draft.work('start', 'prova'), /non approvato/);
  const old = withIntent(t, '# Intent\n\n## Esito voluto\n- x\n');
  old.work('start', 'prova');
  old.finish('T1');
  assert.deepEqual(old.gate(), { block: false, notice: 'Lavoro finito.' });
});

test('a reverted ticket is open again', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  r.finish('T1');
  assert.match(r.work(), /Niente di aperto/);
  r.git('commit', '-q', '--allow-empty', '-m', 'Revert "feat: x (prova T1)"', '-m', `This reverts commit ${r.git('rev-parse', 'HEAD')}.`);
  assert.match(r.work(), /T1 \(da fare\)/);
});

test('a server started with another tool does not end the turn; a job in a folder named harness still does', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  const gate = (command) => r.gate([prompt(command)], { background_tasks: [{ type: 'shell', status: 'running', command }] });
  for (const command of ['npx vite', 'vite --host', 'python3 -m http.server 8000', 'docker compose up', 'docker compose -f a.yml up', 'uvicorn app:app --reload', 'gunicorn -w 4 app:app', 'npx nodemon app.js', 'python manage.py runserver', 'cd /p/eic-harness && npm run dev'])
    assert.equal(gate(command).block, true, command);
  for (const command of ['npx vitest run', 'npx vite build', 'pip install uvicorn', 'docker compose build', 'harness/run start 44', '/p/harness/run watch', 'npm test'])
    assert.deepEqual(gate(command), { block: false, waiting: true }, command);
});

test('open steps or another open slice are not replaced in silence', (t) => {
  const r = repo(t);
  r.work('steps', 'togli il file');
  assert.throws(() => r.work('start', 'prova'), /1 \(da fare\).*work stop/);
  r.work('done', '1', 'git rm');
  r.work('start', 'prova', 'T1');
  cpSync(path.join(r.root, 'docs/slices/prova'), path.join(r.root, 'docs/slices/altra'), { recursive: true });
  assert.throws(() => r.work('start', 'altra'), /prova/);
  assert.match(r.work('start', 'prova'), /T3/, 'the same slice may be opened again on more tickets');
});

test('work of a removed worktree can be read about, closed and replaced', (t) => {
  const r = repo(t);
  const gone = `${r.root}-gone`;
  const lost = () => {
    r.git('worktree', 'add', '-q', '--detach', gone);
    command(['start', 'prova'], { cwd: gone, session: SESSION });
    r.git('worktree', 'remove', '--force', gone);
  };
  lost();
  assert.throws(() => r.work(), /non esiste più/);
  assert.match(r.work('stop'), /Lavoro chiuso/);
  assert.equal(readWork(r.dir, SESSION), null);
  lost();
  assert.match(r.work('start', 'prova', 'T1'), /T1/);
});

test('a compound command is judged by its last part, and a server by its program', (t) => {
  const r = repo(t);
  r.work('start', 'prova');
  const gate = (command) => r.gate([prompt(command)], { background_tasks: [{ type: 'shell', status: 'running', command }] });
  for (const command of ['docker compose up -d db && npm test', 'docker compose up -d --wait && npx playwright test', 'docker compose up --detach', 'cd packages/vite && pnpm test', 'pnpm add -D vite && pnpm test', 'pnpm add -D vite', 'npm run dev & npx playwright test', 'pip install nodemon x'])
    assert.deepEqual(gate(command), { block: false, waiting: true }, command);
  for (const command of ['pnpm build && pnpm vite --host', 'cd web && PORT=1 npx vite > out.log 2>&1', 'npm run dev | tee dev.log', 'npm run dev; echo fine', 'npm run dev &', '(cd web && npm run dev)', 'docker compose up -d db && docker compose up web', 'python -m uvicorn app:app', './node_modules/.bin/vite', 'uv run uvicorn app:app'])
    assert.equal(gate(command).block, true, command);
});

test('a finding of a review over a range holds the tickets in that range', (t) => {
  const r = repo(t);
  r.work('start', 'prova', 'T1');
  const base = r.git('rev-parse', 'HEAD');
  const sha = r.commit('T1');
  r.verdict('T1', 'PASS');
  r.review(sha);
  r.git('commit', '-q', '--allow-empty', '-m', 'docs: nota');
  const head = r.git('rev-parse', 'HEAD');
  const [id] = recordFound(r.root, [{ source: 'codex', base, head, text: '- [P1] any tenant can cancel — src/a.ts:3' }]);
  assert.match(r.gate().reason, new RegExp(`rilievi Codex aperti: ${id}`));
  assert.deepEqual(findingsOn(r.root, [base]), []);
});

test('a ticket waiting for an answer in the plan is not asked for, and its question is repeated', (t) => {
  const r = repo(t, '## T1 — Uno\nIn attesa: quale importo resta?\n\n## T2 — Due\nBloccato da: T1\n\n## T3 — Tre\n');
  r.work('start', 'prova');
  assert.match(r.gate().reason, /Ora: T3/);
  r.finish('T3');
  const end = r.gate();
  assert.equal(end.block, false, end.reason);
  assert.match(end.notice, /Serve una tua risposta: quale importo resta\?/);
  // Delivered before the question: what depends on it waits too.
  r.finish('T1');
  assert.equal(r.gate().block, false, r.gate().reason);
});
