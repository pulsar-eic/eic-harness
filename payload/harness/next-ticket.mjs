#!/usr/bin/env node
// harness/run next <n|slug>: which effort "wayfinder N" is, whether its map is ready, and the
// next ticket to implement. A ticket is done when a standing commit subject ends with "(<slug> T-n)";
// nothing else holds state (docs/agents/issue-tracker.md).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { asksSheet, sheetProblems } from './backend-sheet.mjs';
import { errorsHint, filesIn } from './errors.mjs';
import { intentState } from './intent.mjs';
import { ticketOf } from './metrics.mjs';
import { TYPES } from './skill-route.mjs';
import { deniedCommands } from './test-evidence.mjs';

// One line per commit; the body is read only where it names a revert, so a long history stays cheap.
const LOG = ['log', '--topo-order', '--format=%H%x1f%P%x1f%ct%x1f%s'];
const REVERTS = ['log', '--fixed-strings', '--grep=This reverts commit', '--format=%H%x1f%b%x1e'];

/** Every commit reachable from HEAD, children first: `{ sha, parents, at, subject, body }`. */
export function history(git) {
  const bodies = new Map(git(...REVERTS).split('\x1e').map((row) => row.trim().split('\x1f')));
  return git(...LOG)
    .split('\n')
    .filter(Boolean)
    .map((row) => {
      const [sha, parents, seconds, subject = ''] = row.split('\x1f');
      return { sha, parents: parents ? parents.split(' ') : [], at: Number(seconds) * 1000, subject, body: bodies.get(sha) ?? '' };
    });
}

const ancestors = (commits, from) => {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const sha = stack.pop();
    if (seen.has(sha) || !commits.has(sha)) continue;
    seen.add(sha);
    stack.push(...commits.get(sha).parents);
  }
  return seen;
};

/** Commits undone by a `git revert` that still stands. Children come first, so a reverted revert undoes nothing. */
function revertedCommits(rows) {
  const undone = new Set();
  const commits = new Map(rows.map((row) => [row.sha, row]));
  const find = (prefix) => rows.find(({ sha }) => sha.startsWith(prefix))?.sha;
  for (const { sha, body } of rows) {
    if (!body || undone.has(sha)) continue;
    for (const [, target, kept] of body.matchAll(/This reverts commit ([0-9a-f]{7,40})(?:, reversing\s+changes made to ([0-9a-f]{7,40}))?/g)) {
      const reverted = find(target);
      if (!reverted) continue;
      undone.add(reverted);
      const base = kept && find(kept);
      if (!base) continue;
      const before = ancestors(commits, base);
      for (const brought of ancestors(commits, reverted)) if (!before.has(brought)) undone.add(brought);
    }
  }
  return undone;
}

/**
 * The commits that deliver each ticket of `slug`, newest first: `Map(id -> commits)`. `T-1` is T1 and
 * the `(#12)` of a squash merge is not part of the tag. A reverted commit delivers nothing, nor does
 * the tests alone of a regression or of a tidying.
 */
export function ticketCommits(rows, slug, tickets = []) {
  const undone = revertedCommits(rows);
  const found = new Map();
  for (const row of rows) {
    if (undone.has(row.sha) || (row.body && /^revert\b/i.test(row.subject))) continue;
    const tag = ticketOf(row.subject);
    const id = tag?.slug === slug && /^T(\d+[a-z]?)$/.exec(tag.key.slice(slug.length + 1))?.[1];
    if (id) found.set(`T${id}`, [...(found.get(`T${id}`) ?? []), row]);
  }
  for (const { id, types } of tickets)
    if (types.some((type) => type === 'difetto' || type === 'riordino') && found.get(id)?.every(({ subject }) => /^test[(!:]/.test(subject))) found.delete(id);
  return found;
}

// `| 2 | ordini-ricorrenti | Titolo | pronta | Claude | 04/10/2026 |` -> { n: 2, slug, status }.
export function indexRows(content) {
  return content
    .split('\n')
    .map((line) => /^\|\s*(\d+)\s*\|\s*([a-z0-9-]+)\s*\|[^|]*\|\s*([^|]*?)\s*\|(?:[^|]*\|\s*(\d{2}\/\d{2}\/\d{4}))?/.exec(line))
    .filter(Boolean)
    .map(([, n, slug, status, created]) => ({ n: Number(n), slug, status, ...(created ? { created } : {}) }));
}

export function resolveEffort(arg, indexContent) {
  const rows = indexRows(indexContent);
  const row = /^\d+$/.test(arg)
    ? rows.find((r) => r.n === Number(arg))
    : rows.find((r) => r.slug === arg);
  if (row) return row;
  return /^\d+$/.test(arg) ? null : { n: null, slug: arg, status: null };
}

// Open decisions are the "### D-n" entries under "## Decisioni aperte".
export function openDecisions(mapContent) {
  const section = /^## Decisioni aperte\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(mapContent);
  if (!section) return [];
  return [...section[1].matchAll(/^###\s+D-?(\d+)\b/gm)].map((m) => `D${m[1]}`);
}

// The readiness contract of docs/agents/issue-tracker.md §4: no open decision, no fog left in
// "Non ancora specificato", and a map not still in "Stato: mappa". Maps written before the
// contract have no Stato line and stay implementable.
export function mapNotReady(mapContent) {
  const reasons = [];
  const open = openDecisions(mapContent);
  if (open.length) reasons.push(`decisioni aperte ${open.join(', ')}`);
  const fog = /^## Non ancora specificato\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(mapContent);
  const fogText = fog?.[1].replace(/<!--[\s\S]*?-->/g, '').trim();
  if (fogText) reasons.push(`"Non ancora specificato" non vuoto`);
  if (/Stato:\s*mappa\b/i.test(mapContent)) reasons.push('Stato: mappa');
  return reasons;
}

/** The types of `web, dati (solo schema)`: one or more, notes in brackets left out. */
export const ticketTypes = (line) =>
  line
    .replace(/\([^)]*\)/g, '')
    .split(/[,+/|]|\s+e\s+/)
    .map((item) => item.trim().split(/\s+/)[0].replace(/[.;:]$/, '').toLowerCase())
    .filter(Boolean);

/** `In attesa: <question>`, also in a list or in bold. `In attesa: nessuna` asks nothing, like `Bloccato da: nessuno`. */
function questionIn(block) {
  const text = /^[-*\s]*In attesa\**:\**[ \t]*(\S.*)$/m.exec(block)?.[1].trim() ?? '';
  return /^(?:nessun[oa]?|niente|no|nulla|[-–—])?\.?$/i.test(text) ? null : text;
}

// "## T3 — titolo", "## T3 - titolo" or "## T-3 — titolo", with optional "Tipo: web, dati" and
// "Bloccato da: T1, T2" lines. `type` is the first of `types`.
export function parseTickets(ticketsContent) {
  const tickets = [];
  for (const block of ticketsContent.split(/^(?=## T-?\d+[a-z]?\b)/m)) {
    const head = /^## T-?(\d+[a-z]?)\b\s*[—-]?\s*(.*)$/m.exec(block);
    if (!head || !block.startsWith('## T')) continue;
    const blockers = /^Bloccato da:\s*(.*)$/m.exec(block)?.[1] ?? '';
    const types = ticketTypes(/^Tipo:[ \t]*(\S.*)$/m.exec(block)?.[1] ?? '');
    tickets.push({
      id: `T${head[1]}`,
      title: head[2].trim(),
      type: types[0] ?? null,
      types,
      // A question to the user that came up during the work: it stops this ticket, not the slice.
      waits: questionIn(block),
      blockedBy: [...blockers.matchAll(/\bT-?(\d+[a-z]?)\b/g)].map((m) => `T${m[1]}`),
    });
  }
  // Whoever depends on it waits for the same answer, also when that ticket was already delivered.
  for (let again = true; again; ) {
    again = false;
    for (const ticket of tickets) {
      const first = ticket.waits ? null : tickets.find(({ id, waits }) => waits && ticket.blockedBy.includes(id));
      if (first) [ticket.waits, again] = [first.waits, true];
    }
  }
  return tickets;
}

/** Who works on a ticket, with which skills, and what proves it (ticket-types.json). */
export function typeLine(types) {
  const all = [types ?? []].flat();
  if (all.length > 1) return all.map((type) => typeLine(type)).join('\n');
  const [type] = all;
  if (!type) return `Tipo assente: scegline uno fra ${Object.keys(TYPES).join(', ')}.`;
  const kind = Object.hasOwn(TYPES, type) ? TYPES[type] : null;
  return kind
    ? `Tipo: ${type} · agente ${kind.agent} · skill ${kind.skills.join(', ')}${kind.guides.length ? ` · guide ${kind.guides.join(', ')} (docs/harness/CONTINUITA.md)` : ''} · prova: ${kind.proof}`
    : `Tipo sconosciuto «${type}»: usa ${Object.keys(TYPES).join(', ')}.`;
}

export function nextTicket(tickets, done) {
  return (
    tickets.find((t) => !done.has(t.id) && !t.waits && t.blockedBy.every((b) => done.has(b))) ?? null
  );
}

/** `rows` from history(), or bare subjects. */
export const doneTickets = (rows, slug, tickets) =>
  new Set(ticketCommits(rows.map((row) => (typeof row === 'string' ? { subject: row } : row)), slug, tickets).keys());

// Read before the ticket starts: the author can still name a proof the verifier is able to repeat.
export function exitWarning(exit) {
  const denied = deniedCommands(exit);
  if (!denied.length) return '';
  const shown = denied.slice(0, 5).join('; ');
  const more = denied.length > 5 ? `; altri ${denied.length - 5}` : '';
  return `EXIT.md nomina comandi che il verifier non può eseguire: ${shown}${more}. Per le prove del ticket usa un comando di verifyCommands; se manca, aggiungilo in harness.config.json.`;
}

function main(argv) {
  const arg = argv[0];
  if (!arg) {
    console.error('uso: harness/run next <numero di docs/slices/INDEX.md | slug>');
    return 2;
  }
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const root = top.stdout.trim();
  const slices = path.join(root, 'docs/slices');
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const effort = resolveEffort(arg, read(path.join(slices, 'INDEX.md')));
  if (!effort || !existsSync(path.join(slices, effort.slug, 'TICKETS.md'))) {
    console.error(`harness:next: "${arg}" non e' in docs/slices/INDEX.md ne' una cartella con TICKETS.md`);
    return 2;
  }
  const dir = path.join(slices, effort.slug);
  const label = effort.n ? `wayfinder ${effort.n} · ${effort.slug}` : effort.slug;
  console.log(`${label}${effort.status ? ` · ${effort.status}` : ''}`);
  console.log(
    `File: ${['intent.md', 'MAP.md', 'TICKETS.md', 'FILES.md', 'EXIT.md']
      .filter((f) => existsSync(path.join(dir, f)))
      .map((f) => `docs/slices/${effort.slug}/${f}`)
      .join(' ')}`,
  );
  const notReady = mapNotReady(read(path.join(dir, 'MAP.md')));
  if (intentState(read(path.join(dir, 'intent.md'))) === 'bozza') notReady.push('intent.md non approvato dall’utente');
  if (notReady.length) {
    console.log(`Mappa non pronta: ${notReady.join('; ')}. Torna al planner.`);
    return 3;
  }
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).stdout;
  const tickets = parseTickets(read(path.join(dir, 'TICKETS.md')));
  const done = doneTickets(history(git), effort.slug, tickets);
  console.log(`Ticket: ${tickets.map((t) => `${t.id}${done.has(t.id) ? ' fatto' : ''}`).join(', ')}`);
  const next = nextTicket(tickets, done);
  if (next) {
    console.log(`Prossimo: ${next.id} — ${next.title}`);
    console.log(typeLine(next.types));
    const sheet = asksSheet(next.types) ? sheetProblems(root, read(path.join(dir, 'MAP.md')), read(path.join(dir, 'EXIT.md')), next.id) : [];
    if (sheet.length) console.log(`Prima del codice, la scheda backend (skill to-tickets, punto 4): ${sheet.join('; ')}.`);
    const warning = exitWarning(read(path.join(dir, 'EXIT.md')));
    if (warning) console.log(warning);
    const seen = errorsHint(root, filesIn(read(path.join(dir, 'FILES.md'))));
    if (seen) console.log(seen);
    return 0;
  }
  const pending = tickets.filter((t) => !done.has(t.id));
  console.log(
    pending.length
      ? `Nessun ticket libero: ${pending.map((t) => (t.waits ? `${t.id} aspetta una risposta: ${t.waits}` : `${t.id} bloccato da ${t.blockedBy.join(', ')}`)).join('; ')}`
      : 'Tutti i ticket fatti: aggiorna lo stato in INDEX.md e MAP.md.',
  );
  return 0;
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
