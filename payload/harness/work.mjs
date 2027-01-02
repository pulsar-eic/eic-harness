#!/usr/bin/env node
// harness/run work: the work this session must finish before it may end its turn. Tickets are read
// from TICKETS.md, commits, verifier receipts and the review log, so nothing is declared twice; work
// outside a slice is a short list of steps. stop-gates.mjs calls workGate at Stop.
//
// The user is always in charge: Esc or «fermati» pauses the gate until «continua», a question parks
// what depends on it, and after three blocks with no progress the turn ends and says why.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { findingsOn, readErrors } from './errors.mjs';
import { INTENT_LOG, intentState, lastReceipt } from './intent.mjs';
import { history, mapNotReady, parseTickets, resolveEffort, ticketCommits } from './next-ticket.mjs';
import { RECOVERED_LOG, reviewedCommits } from './review.mjs';
import { TICKET_PATTERN, VERIFIER_LOG, passedTickets } from './verified.mjs';

const COMMAND = 'harness/run work';
const COMPARE = 'harness/run intent';
export const MAX_IDLE_BLOCKS = 3;
const YES = String.raw`^\W*(?:(?:ok|okay|s[iì]|no|va bene|perfetto|per favore|per piacere|ti prego|dai|ehi)\W+)*`;
const PAUSE = new RegExp(
  `${YES}(?:(?:fermati|fermiamoci)(?!\\s+(?:solo|se|quando|dopo|appena))\\b|(?:fermo|stop|pausa|aspetta)\\s*[,.;!](?!.*\\b(?:continua|procedi|prosegui|riprendi|finisci|vai avanti)\\b)|(?:fermo|stop|pausa|sospendi|basta|aspetta)(?:\\W+(?:qui|qua|ora|adesso|per ora|per oggi|per adesso|per il momento|cos[iì]|tutto|subito|il lavoro|un (?:attimo|momento|secondo)|grazie|per favore))*\\W*$)`,
  'i',
);
const RESUME = new RegExp(`${YES}(?:continua|continuiamo|procedi|procediamo|prosegui|proseguiamo|riprendi|riprendiamo|riparti|vai|andiamo|avanti)(?![\\p{L}])`, 'iu');
// A server left running never finishes: it is not something the session is waiting for.
const SERVER_WORD = /(?:^|[\s:])(?:dev|serve|preview|start|watch|storybook|runserver)(?=\s|$)/i;
// What may stand before a program: assignments, wrappers, package runners, a folder.
const BEFORE = String.raw`^(?:\w+=\S*\s+|(?:sudo|time|nohup|exec|env)\s+)*(?:(?:npx|bunx)\s+(?:-\S+\s+)*|(?:npm|pnpm|yarn|bun)\s+(?:(?:exec|dlx|run|x)\s+)?(?:--\s+)?|(?:uv|poetry|pipenv)\s+run\s+)?(?:python[\d.]*\s+-m\s+)?(?:\S*/)?`;
const SERVER_PROGRAM = new RegExp(
  `${BEFORE}(?:${[
    String.raw`tail\s+-f\b`,
    String.raw`vite(?!\S)(?!\s+(?:build|optimize)\b)`,
    String.raw`http\.server\b`,
    // Detached, it returns at once.
    String.raw`docker[ -]compose\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*up(?=\s|$)(?!.*\s(?:-d|--detach|--wait)(?=\s|$))`,
    String.raw`(?:uvicorn|hypercorn|gunicorn)\s.*\w:\w`,
    String.raw`nodemon\s`,
  ].join('|')})`,
  'i',
);
/** What a command line ends up waiting for: its last part, an `echo` after it left out. */
function isServer(command = '') {
  const parts = command.split(/&&|\|\||;|\n|(?<![>&])&(?![>&])/).map((part) => part.replace(/^[\s({]+|[\s)}]+$/g, ''));
  const last = parts.filter((part) => part && !/^(?:echo|true|exit)\b/.test(part)).at(-1) ?? '';
  return !/\bharness\/run\s/.test(last) && (SERVER_WORD.test(last) || SERVER_PROGRAM.test(last));
}

const gitIn = (cwd) => (...args) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 64 << 20,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trimEnd();
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const commonDir = (git, cwd) => path.resolve(cwd, git('rev-parse', '--path-format=absolute', '--git-common-dir'));

// One file per session in the common git directory: another session, or another worktree, is never held.
function stateFile(dir, session) {
  if (!/^[\w-]{1,100}$/.test(session ?? '')) throw new Error('Sessione Claude non riconosciuta');
  return path.join(dir, 'harness-work', `${session}.json`);
}

export function readWork(dir, session) {
  const text = read(stateFile(dir, session));
  return text ? JSON.parse(text) : null;
}

export function writeWork(dir, session, state) {
  const file = stateFile(dir, session);
  if (!state) return rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  // Exclusive and unpredictable: a link left in its place is never followed.
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600, flag: 'wx' });
  renameSync(temporary, file);
}

const planOf = (root, slug, name) => read(path.join(root, 'docs/slices', slug, name));

/** What is still open: `{ id, title, why, ready }`. `ready` is false while a blocker is not committed. */
export function openItems(state) {
  if (!state.slug)
    return state.steps
      .map((step, i) => ({ id: String(i + 1), title: step.text, why: 'da fare', ready: true, proof: step.proof }))
      .filter((step) => !step.proof);
  if (!existsSync(state.root)) throw new Error(`il worktree ${state.root} non esiste più: chiudi il lavoro con ${COMMAND} stop, o riaprilo da un altro checkout con start`);
  const git = gitIn(state.root);
  const dir = commonDir(git, state.root);
  const tickets = parseTickets(planOf(state.root, state.slug, 'TICKETS.md'));
  const commits = ticketCommits(history(git), state.slug, tickets);
  const passes = passedTickets(read(path.join(dir, VERIFIER_LOG)));
  const verified = (id) => {
    const pass = passes.get(`${state.slug} ${id}`);
    if (!pass) return false;
    try {
      git('merge-base', '--is-ancestor', pass, 'HEAD');
      const later = new Set(git('rev-list', `${pass}..HEAD`).split('\n'));
      return commits.get(id).every(({ sha }) => !later.has(sha));
    } catch {
      return false;
    }
  };
  const since = Math.floor(Date.parse(state.since) / 1000) * 1000;
  const reviewed = reviewedCommits(git, read(path.join(dir, RECOVERED_LOG)), since);
  const items = [];
  for (const { id, title, blockedBy, waits } of tickets) {
    if (state.tickets && !state.tickets.includes(id)) continue;
    const own = commits.get(id);
    const fresh = own?.filter(({ at }) => at >= since) ?? [];
    const held = findingsOn(state.root, (own ?? []).map(({ sha }) => sha)).map((item) => item.id);
    let why = null;
    if (!own) why = 'da fare';
    else if (!state.accepted?.[id] && !verified(id)) why = 'PASS del verifier mancante';
    else if (fresh.length && !fresh.some(({ sha }) => reviewed.has(sha))) why = 'review Codex mancante';
    else if (held.length) why = `rilievi Codex aperti: ${held.join(', ')}`;
    if (why) items.push({ id, title, why, ...(waits && { waits }), ready: !waits && (Boolean(own) || blockedBy.every((b) => commits.has(b))) });
  }
  // The last step of a whole effort: its result against the user's words, not against the plan.
  const intent = planOf(state.root, state.slug, 'intent.md');
  if (!items.length && intentState(intent) && !state.accepted?.intent && tickets.every(({ id }) => commits.has(id))) {
    const receipt = lastReceipt(read(path.join(dir, INTENT_LOG)), state.slug, intent);
    let later = true;
    try {
      const after = new Set(git('rev-list', `${receipt?.head}..HEAD`).split('\n'));
      later = [...commits.values()].flat().some(({ sha }) => after.has(sha));
    } catch {
      // No receipt, or its commit is gone.
    }
    const current = receipt && !later && receipt.verdict !== 'INCOMPLETO' ? receipt : null;
    if (current?.verdict !== 'RISOLTO')
      items.push({
        id: 'intent',
        title: 'confronto finale con intent.md',
        why: current ? `aperti i punti ${current.open.map(({ point }) => point).join(', ')}` : `da fare con ${COMPARE} ${state.slug}`,
        ready: true,
      });
  }
  return items;
}

/** What the user has to know of a slice that ends: what nobody reviewed, nobody proved, or somebody set aside. */
export function endNotes(state) {
  if (!state.slug) return [];
  const git = gitIn(state.root);
  const dir = commonDir(git, state.root);
  const tickets = parseTickets(planOf(state.root, state.slug, 'TICKETS.md')).filter(({ id }) => !state.tickets || state.tickets.includes(id));
  const commits = ticketCommits(history(git), state.slug, tickets);
  const since = Math.floor(Date.parse(state.since) / 1000) * 1000;
  const reviewed = reviewedCommits(git, read(path.join(dir, RECOVERED_LOG)), since, /^0$/);
  const fresh = tickets.map(({ id }) => ({ id, shas: (commits.get(id) ?? []).filter(({ at }) => at >= since).map(({ sha }) => sha) }));
  const absent = fresh.filter(({ shas }) => shas.length && !shas.some((sha) => reviewed.has(sha)));
  const mine = new Set([...commits.values()].flat().map(({ sha }) => sha));
  const dismissed = readErrors(state.root).filter((item) => item.dismissed && !item.fix && mine.has(item.head));
  const last = new Map();
  for (const line of read(path.join(dir, VERIFIER_LOG)).split('\n')) {
    try {
      const entry = JSON.parse(line);
      if (entry?.verdict === 'PASS') last.set(entry.key, entry.evidence?.gaps ?? []);
    } catch {
      // A torn line.
    }
  }
  const gaps = tickets.flatMap(({ id }) => last.get(`${state.slug} ${id}`) ?? []);
  return [
    ...absent.map(({ id, shas }) => `Review Codex ASSENTE per ${id}: harness/run review --commit ${shas[0].slice(0, 9)}.`),
    ...(dismissed.length ? [`Rilievi scartati: ${dismissed.map((item) => `${item.id} (${item.dismissed})`).join('; ')}.`] : []),
    ...(gaps.length ? [`Senza prova, come dice il piano: ${gaps.map(({ id, reason }) => `${id} (${reason})`).join('; ')}.`] : []),
  ];
}

/** User prompts and interruptions of the main transcript, in order. Prompts queued mid-turn included. */
export function userEvents(entries) {
  const events = [];
  for (const entry of entries) {
    const queued = entry?.type === 'attachment' && entry.attachment?.type === 'queued_command' ? entry.attachment : null;
    if (!queued && (entry?.type !== 'user' || entry.isMeta || entry.isCompactSummary || entry.toolUseResult)) continue;
    const content = queued ? queued.prompt : entry.message?.content;
    const text = (typeof content === 'string' ? content : (content ?? []).map((part) => part?.text ?? '').join('\n')).trim();
    const at = Date.parse(entry.timestamp);
    const origin = (queued ?? entry).origin;
    if (text.startsWith('[Request interrupted by user')) events.push({ at, interrupt: true });
    else if (origin ? origin.kind === 'human' : !queued && text && !text.startsWith('<')) events.push({ at, text });
  }
  return events;
}

export function isPaused(events) {
  let paused = false;
  for (const { interrupt, text } of events) {
    if (interrupt || PAUSE.test(text)) paused = true;
    else if (RESUME.test(text)) paused = false;
  }
  return paused;
}

function waiting(input) {
  const running = (input.background_tasks ?? []).filter(
    (task) => !/^(?:completed|failed|killed|stopped)$/.test(task.status ?? '') && !isServer(task.command),
  );
  return running.length > 0 || (input.session_crons ?? []).some((cron) => cron.recurring === false);
}

const list = (items) => items.map((item) => `${item.id} (${item.why})`).join(', ');

/** Stop gate. `block` keeps the turn going, `waiting` ends it until background work reports, `notice` is for the user. */
export function workGate(input, { dir, main }) {
  if (!input.session_id) return { block: false };
  const state = readWork(dir, input.session_id);
  if (!state) return { block: false };
  const items = openItems(state);
  if (!items.length) {
    const notes = endNotes(state);
    writeWork(dir, input.session_id, null);
    const accepted = Object.entries(state.accepted ?? {}).map(([id, reason]) => `${id}: ${reason}`);
    return {
      block: false,
      notice: `Lavoro finito.${accepted.length ? ` Non riverificati: ${accepted.join('; ')}.` : ''}${notes.map((note) => ` ${note}`).join('')}`,
    };
  }
  const events = userEvents(main).filter(({ at }) => at >= Date.parse(state.armedAt));
  if (isPaused(events)) return { block: false, notice: `Lavoro in pausa. Restano ${list(items)}. Scrivi «continua» per riprendere.` };
  if (waiting(input)) return { block: false, waiting: true };

  // A prompt written after the question is its answer.
  const last = events.filter((event) => event.text).at(-1)?.at ?? 0;
  const questions = state.questions.filter(({ at }) => Date.parse(at) > last);
  const parked = (id) => questions.some((question) => !question.item || question.item === id);
  const next = items.find((item) => item.ready && !parked(item.id));
  if (!next) {
    // The ones of this session and the ones written in the plan, each once.
    const asked = [...new Set([...questions.map((question) => question.text), ...items.flatMap((item) => item.waits ?? [])])];
    return {
      block: false,
      notice: asked.length
        ? `Serve una tua risposta: ${asked.join(' · ')}`
        : `Nessun ticket può partire: ${list(items)}. Mancano i ticket da cui dipendono.`,
    };
  }

  const git = gitIn(state.root);
  const hash = createHash('sha256')
    .update(JSON.stringify([last, items, questions, git('rev-parse', 'HEAD'), git('status', '--porcelain'), git('diff', 'HEAD', '--shortstat')]))
    .digest('hex');
  const count = state.idle?.hash === hash ? state.idle.count + 1 : 1;
  writeWork(dir, input.session_id, { ...state, idle: { hash, count } });
  if (count > MAX_IDLE_BLOCKS)
    return { block: false, notice: `Fermo dopo ${MAX_IDLE_BLOCKS} richiami senza progressi. Restano ${list(items)}.` };
  return {
    block: true,
    reason:
      `Lavoro aperto, non chiudere il turno. Restano ${list(items)}. Ora: ${next.id} — ${next.title}, ${next.why}. ` +
      `Prosegui senza chiedere conferma. Se una scelta spetta all'utente: ${COMMAND} ask "<domanda>" [${next.id}], poi passa a ciò che non ne dipende. ` +
      `Se l'utente ha chiesto di fermarsi: ${COMMAND} stop.`,
  };
}

/** Line for SessionStart, so a compaction does not lose the open work. */
export function workHint(cwd, session) {
  if (!session) return '';
  const state = readWork(commonDir(gitIn(cwd), cwd), session);
  const items = state ? openItems(state) : [];
  return items.length ? `Lavoro aperto in ${state.root}: restano ${list(items)}. Riprendi da ${items[0].id} senza chiedere conferma.` : '';
}

const USAGE = `Uso: ${COMMAND} [start <N|slug> [Tn…] | steps "<passo>"… | done <n> "<prova>" | done <Tn|intent> "<motivo>" | ask "<domanda>" [n|Tn|intent] | stop]`;

export function command(argv, { cwd, session, now = () => new Date().toISOString() }) {
  const git = gitIn(cwd);
  const root = git('rev-parse', '--show-toplevel');
  const dir = commonDir(git, cwd);
  const [action, ...args] = argv;
  const save = (state) => writeWork(dir, session, state);
  const state = readWork(dir, session);
  const describe = (current) => {
    const items = openItems(current);
    return items.length ? `Restano ${list(items)}.` : 'Niente di aperto.';
  };
  const open = (fields) => {
    const at = now();
    const next = { root, since: at, armedAt: at, slug: null, steps: [], questions: [], ...fields };
    save(next);
    return describe(next);
  };

  if (!action) return state ? describe(state) : 'Nessun lavoro aperto in questa sessione.';
  if (action === 'start') {
    const slug = resolveEffort(args[0] ?? '', planOf(root, '', 'INDEX.md'))?.slug;
    if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(USAGE);
    const known = parseTickets(planOf(root, slug, 'TICKETS.md')).map((ticket) => ticket.id);
    if (!known.length) throw new Error(`${slug}: TICKETS.md assente o senza ticket`);
    const reasons = mapNotReady(planOf(root, slug, 'MAP.md'));
    if (intentState(planOf(root, slug, 'intent.md')) === 'bozza') reasons.push('intent.md non approvato dall’utente');
    if (reasons.length) throw new Error(`Mappa non pronta: ${reasons.join('; ')}`);
    let left = [];
    try {
      if (state && state.slug !== slug) left = openItems(state);
    } catch {
      // Its worktree is gone: there is nothing to go back to.
    }
    if (left.length) throw new Error(`È aperto altro lavoro${state.slug ? ` (${state.slug})` : ''}: ${list(left)}. Finiscilo o chiudilo prima con ${COMMAND} stop`);
    const tickets = args.slice(1);
    const unknown = tickets.filter((id) => !known.includes(id));
    if (unknown.length) throw new Error(`Ticket sconosciuti: ${unknown.join(', ')}`);
    return open({ slug, tickets: tickets.length ? tickets : null });
  }
  if (action === 'steps') {
    const steps = args.map((text) => text.trim()).filter(Boolean).map((text) => ({ text }));
    if (!steps.length) throw new Error(USAGE);
    if (state?.slug) throw new Error(`È aperta la slice ${state.slug}: chiudila prima con ${COMMAND} stop`);
    return open({ steps: [...(state?.steps ?? []), ...steps], questions: state?.questions ?? [] });
  }
  if (!state) throw new Error('Nessun lavoro aperto in questa sessione.');
  if (action === 'stop') {
    save(null);
    try {
      return `Lavoro chiuso. ${describe(state)}`;
    } catch {
      return 'Lavoro chiuso.';
    }
  }
  const target = (id) => {
    if (!openItems(state).some((item) => item.id === id)) throw new Error(`${id} non è tra ciò che resta aperto`);
    return id;
  };
  if (action === 'done') {
    const [id, reason] = [target(args[0]), args[1]?.trim()];
    if (!reason) throw new Error(USAGE);
    if (id === 'intent') {
      // Only the user may live with an open point, and only after seeing which one.
      const seen = lastReceipt(read(path.join(dir, INTENT_LOG)), state.slug, planOf(state.root, state.slug, 'intent.md'));
      if (seen?.verdict !== 'APERTO') throw new Error(`serve prima ${COMPARE} ${state.slug}`);
      state.accepted = { ...state.accepted, intent: reason };
    } else if (!TICKET_PATTERN.test(id)) state.steps[Number(id) - 1].proof = reason;
    else {
      // Only a defect the verifier already saw may close without a second verdict.
      const last = read(path.join(dir, VERIFIER_LOG))
        .split('\n')
        .filter((line) => line.includes(`"${state.slug} ${id}"`))
        .at(-1);
      if (!last || JSON.parse(last).verdict !== 'FAIL') throw new Error(`${id}: serve prima harness/run verify`);
      state.accepted = { ...state.accepted, [id]: reason };
    }
    save(state);
    return describe(state);
  }
  if (action === 'ask') {
    const text = args[0]?.trim();
    if (!text) throw new Error(USAGE);
    const item = args[1] ? target(args[1]) : null;
    state.questions.push({ text, item, at: now() });
    save(state);
    return `Domanda registrata${item ? ` per ${item}` : ''}. Riportala all'utente a fine turno.`;
  }
  throw new Error(USAGE);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    console.log(command(process.argv.slice(2), { cwd: process.cwd(), session: process.env.CLAUDE_CODE_SESSION_ID }));
  } catch (error) {
    console.error(`harness/run work: ${error.message}`);
    process.exitCode = 2;
  }
}
