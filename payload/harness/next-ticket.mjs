#!/usr/bin/env node
// harness/run next <n|slug>: which effort "wayfinder N" is, whether its map is ready, and the
// next ticket to implement. A ticket is done when a commit subject ends with "(<slug> T-n)";
// nothing else holds state (docs/agents/issue-tracker.md).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { errorsHint, filesIn } from './errors.mjs';
import { intentState } from './intent.mjs';
import { ticketOf } from './metrics.mjs';
import { TYPES } from './skill-route.mjs';
import { deniedCommands } from './test-evidence.mjs';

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
  return [...section[1].matchAll(/^###\s+(D\d+)\b/gm)].map((m) => m[1]);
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

// "## T3 — titolo" or "## T3 - titolo", with optional "Tipo: web" and "Bloccato da: T1, T2" lines.
export function parseTickets(ticketsContent) {
  const tickets = [];
  for (const block of ticketsContent.split(/^(?=## T\d+[a-z]?\b)/m)) {
    const head = /^## (T\d+[a-z]?)\b\s*[—-]?\s*(.*)$/m.exec(block);
    if (!head || !block.startsWith('## T')) continue;
    const blockers = /^Bloccato da:\s*(.*)$/m.exec(block)?.[1] ?? '';
    tickets.push({
      id: head[1],
      title: head[2].trim(),
      type: /^Tipo:\s*([\w-]+)/m.exec(block)?.[1]?.toLowerCase() ?? null,
      blockedBy: [...blockers.matchAll(/\bT\d+[a-z]?\b/g)].map((m) => m[0]),
    });
  }
  return tickets;
}

/** Who works on a ticket, with which skills, and what proves it (ticket-types.json). */
export function typeLine(type) {
  if (!type) return `Tipo assente: scegline uno fra ${Object.keys(TYPES).join(', ')}.`;
  const kind = Object.hasOwn(TYPES, type) ? TYPES[type] : null;
  return kind
    ? `Tipo: ${type} · agente ${kind.agent} · skill ${kind.skills.join(', ')} · prova: ${kind.proof}`
    : `Tipo sconosciuto «${type}»: usa ${Object.keys(TYPES).join(', ')}.`;
}

export function nextTicket(tickets, done) {
  return (
    tickets.find((t) => !done.has(t.id) && t.blockedBy.every((b) => done.has(b))) ?? null
  );
}

export function doneTickets(subjects, slug) {
  const done = new Set();
  for (const subject of subjects) {
    const ticket = ticketOf(subject);
    if (ticket?.slug === slug) done.add(ticket.key.slice(slug.length + 1));
  }
  return done;
}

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
  const subjects = spawnSync('git', ['log', '--format=%s'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  }).stdout.split('\n');
  const tickets = parseTickets(read(path.join(dir, 'TICKETS.md')));
  const done = doneTickets(subjects, effort.slug);
  console.log(`Ticket: ${tickets.map((t) => `${t.id}${done.has(t.id) ? ' fatto' : ''}`).join(', ')}`);
  const next = nextTicket(tickets, done);
  if (next) {
    console.log(`Prossimo: ${next.id} — ${next.title}`);
    console.log(typeLine(next.type));
    const warning = exitWarning(read(path.join(dir, 'EXIT.md')));
    if (warning) console.log(warning);
    const seen = errorsHint(root, filesIn(read(path.join(dir, 'FILES.md'))));
    if (seen) console.log(seen);
    return 0;
  }
  const pending = tickets.filter((t) => !done.has(t.id));
  console.log(
    pending.length
      ? `Nessun ticket libero: ${pending.map((t) => `${t.id} bloccato da ${t.blockedBy.join(', ')}`).join('; ')}`
      : 'Tutti i ticket fatti: aggiorna lo stato in INDEX.md e MAP.md.',
  );
  return 0;
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
