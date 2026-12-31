// Read-only hints. Git is the work ledger, never the compacted conversation.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseRecovered, RECOVERED_LOG } from './review.mjs';
import { findingHint } from './review-findings.mjs';
import { currentCheckpoint, readCheckpoint } from './checkpoint.mjs';
import { coveredBy, ticketOf } from './metrics.mjs';
import { indexRows, mapNotReady, nextTicket, parseTickets, resolveEffort } from './next-ticket.mjs';
import { VERIFIER_LOG, passedTickets } from './verified.mjs';
import { analyze, hints, retrospective } from './learning.mjs';

export function continuity(cwd, arg) {
  const state = snapshot(cwd, arg);
  if (!state.ready || process.env.HARNESS_VERIFY_CHILD) return state.text;
  const last = currentCheckpoint(cwd);
  const ticket =
    (process.env.HARNESS_RUN_SLUG === state.slug && process.env.HARNESS_RUN_TICKET) ||
    (last?.phase !== 'COMPLETED' && last?.ticket) ||
    state.pending[0] ||
    nextTicket(state.tickets, new Set(state.passed))?.id;
  return [state.text, advice(state, ticket)].filter(Boolean).join('\n');
}

export function advice(state, ticket) {
  if (!state.learning) return '';
  if (!ticket)
    return state.passed.length === state.tickets.length
      ? retrospective(state.learning, state.slug)
      : '';
  if (!state.tickets.some((t) => t.id === ticket)) return '';
  return hints(state.learning, ticket);
}

export function snapshot(cwd, arg) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 32 << 20,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trimEnd();
  const root = git('rev-parse', '--show-toplevel');
  const findings = findingHint(root);
  const branch = git('branch', '--show-current');
  const inferred = /^wt\/([a-z0-9][a-z0-9-]*)$/.exec(branch)?.[1];
  const base = path.join(root, 'docs/slices');
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const index = read(path.join(base, 'INDEX.md'));
  const effort = resolveEffort(arg || inferred || '', index);
  const slug = effort?.slug;
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug) || inferred !== slug)
    return {
      text:
        (findings ? findings + '\n' : '') +
        'Ramo non univoco per la slice. Verifica checkout, ramo e slug prima di proseguire.',
    };
  const dir = path.join(base, slug);
  const hint = [findings, readCheckpoint(root)].filter(Boolean).join('\n');
  const map = read(path.join(dir, 'MAP.md'));
  const tickets = parseTickets(read(path.join(dir, 'TICKETS.md')));
  if (!map || !tickets.length)
    return {
      text:
        (hint ? hint + '\n' : '') +
        'Piano incompleto. Riprendi la pianificazione dalla prima decisione mancante.',
    };
  const head = git('rev-parse', 'HEAD');
  const lines = ['Ripresa ' + slug + ' @ ' + git('rev-parse', '--short', head)];
  if (hint) lines.push(hint);
  if (existsSync(path.join(dir, 'RESUME.md')))
    lines.push('Confronta RESUME.md con Git e verifier.');
  if (git('status', '--porcelain', '--untracked-files=normal'))
    lines.push(
      'Modifiche locali. Separa il diff pertinente con FILES.md, preserva il resto. Nessun cambio ramo.',
    );
  const history = git('log', '--topo-order', '--format=%H%x1f%P%x1f%s').split('\n');
  const commits = new Map();
  const parents = new Map();
  const tagged = new Map();
  for (const row of history) {
    const [sha, previous, subject] = row.split('\x1f');
    parents.set(sha, previous ? previous.split(' ') : []);
    const tag = ticketOf(subject ?? '');
    if (tag?.slug !== slug) continue;
    const id = tag.key.split(' ')[1];
    if (!/^T\d+[a-z]?$/.test(id)) continue;
    tagged.set(sha, id);
    if (!commits.has(id)) commits.set(id, sha);
  }
  // Check all revisions including parallel branches. Resolve ancestry in memory,
  // avoiding a subprocess per commit or historical review.
  function ancestor(sha, head) {
    const stack = [head];
    const seen = new Set();
    while (stack.length) {
      const current = stack.pop();
      if (current === sha) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      stack.push(...(parents.get(current) ?? []));
    }
    return false;
  }
  const common = path.resolve(root, git('rev-parse', '--git-common-dir'));
  const receipts = read(path.join(common, VERIFIER_LOG));
  const passes = passedTickets(receipts);
  const pending = [];
  const missing = new Set();
  const absent = new Set(
    read(path.join(common, 'codex-review-absent.log'))
      .split('\n')
      .map((line) => /^\S+ ([0-9a-f]+) review Codex ASSENTE/.exec(line)?.[1])
      .filter(Boolean),
  );
  const recovered = parseRecovered(read(path.join(common, RECOVERED_LOG))).filter(
    ({ base, head }) => parents.has(base) && parents.has(head),
  );
  const covered = coveredBy(recovered, ancestor);
  for (const [sha, id] of tagged) {
    const pass = passes.get(slug + ' ' + id);
    if (!ancestor(sha, pass) && !pending.includes(id)) pending.push(id);
    if ([...absent].some((prefix) => sha.startsWith(prefix)) && !covered(sha)) missing.add(id);
  }
  if (missing.size)
    lines.push(
      'Review segnalata assente, recupero da verificare: ' +
        [...missing].join(', ') +
        '. Controlla REVIEW.md prima di qualsiasi rilancio.',
    );
  if (pending.length)
    lines.push(
      'PASS mancante o superato: ' +
        pending.join(', ') +
        '. Controlla verifier e review esistenti prima di avanzare. Non ripetere commit o review.',
    );
  const reasons = mapNotReady(map);
  const last = currentCheckpoint(root);
  if (reasons.length) lines.push('Mappa non pronta. Riprendi solo le decisioni aperte.');
  else if (/Stato:\s*chiusa\b/i.test(map)) lines.push('Slice chiusa. Nessun riavvio automatico.');
  else if (last?.phase === 'REVIEWING' && last.ticket && !pending.includes(last.ticket))
    lines.push('Controlla la review di ' + last.ticket + ' prima di avanzare.');
  else if (!findings && !pending.length && !missing.size) {
    const next = nextTicket(tickets, commits);
    lines.push(
      next
        ? 'Candidato ' + next.id + '. Prima verifica diff, test e review rimasti aperti.'
        : tickets.every((t) => commits.has(t.id))
          ? 'Verifica review e chiusura.'
          : 'Dipendenze bloccate.',
    );
  }
  const passed = tickets
    .filter((t) => commits.has(t.id) && !pending.includes(t.id))
    .map((t) => t.id);
  const closed = /Stato:\s*chiusa\b/i.test(map) || /^chiusa\b/i.test(effort.status ?? '');
  const ids = new Set(tickets.map((t) => t.id));
  const problems = [];
  if (
    !effort.n ||
    indexRows(index).filter((row) => row.n === effort.n || row.slug === slug).length !== 1
  )
    problems.push('riga non univoca in INDEX.md');
  if (
    !/^pronta\b/i.test(effort.status ?? '') ||
    (/Stato:/i.test(map) && !/Stato:\s*pronta\b/i.test(map))
  )
    problems.push('stato diverso da pronta');
  for (const name of ['intent', 'FILES', 'EXIT'])
    if (!read(path.join(dir, name + '.md')).trim()) problems.push(name + '.md assente o vuoto');
  if (
    ids.size !== tickets.length ||
    pending.some((id) => !ids.has(id)) ||
    tickets.some((t) => t.blockedBy.some((b) => !ids.has(b)))
  )
    problems.push('ticket duplicati o sconosciuti');
  if (problems.length) lines.push('Avvio sospeso per ' + problems.join(', ') + '.');
  const ready =
    !problems.length &&
    !closed &&
    !reasons.length &&
    !findings &&
    !missing.size &&
    git('rev-parse', 'HEAD') === head &&
    git('branch', '--show-current') === branch;
  return {
    text: lines.join('\n'),
    learning: analyze(receipts),
    root,
    slug,
    head,
    ready,
    closed,
    tickets,
    passed,
    pending,
    commits,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(continuity(process.cwd(), process.argv[2]));
}
