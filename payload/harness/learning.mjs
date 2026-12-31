// Read-only projection of common Git receipts. Never render payload text.
import { readFileSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { passedTickets, VERIFIER_LOG, requiredChecks } from './verified.mjs';

const catalog = {
  missing: [
    'test assente',
    'Controlla con Glob il percorso del test, inclusa la cartella __tests__, e il comando in EXIT.md.',
  ],
  summary: [
    'riepilogo test incompleto',
    'Controlla che il comando autorizzato mostri il riepilogo completo. Se manca, la prova resta incompleta.',
  ],
  test: [
    'test fallito',
    'Confronta il test fallito con EXIT.md e riproduci il caso su dati sintetici.',
  ],
  fail: ['verifica negativa', null],
};
function signal(row) {
  if (row.verdict === 'FAIL') return 'fail';
  if (row.verdict !== 'NOT CHECKED') return;
  const reason = row.evidence.checks.at(-1)?.reason;
  if (typeof reason !== 'string') return;
  if (reason.startsWith('Test senza riepilogo positivo completo')) return 'summary';
  if (/^Test fallito(?: |$)/.test(reason)) return 'test';
  if (/^Nessun test trovato(?: |$)/.test(reason)) return 'missing';
}

export function analyze(text) {
  const tickets = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (
      typeof row?.key !== 'string' ||
      !/^[a-z0-9-]+ T\d+[a-z]?$/.test(row.key) ||
      typeof row.head !== 'string' ||
      !/^[0-9a-f]{40,64}$/.test(row.head) ||
      !['PASS', 'FAIL', 'NOT CHECKED'].includes(row.verdict)
    )
      continue;
    const { key, head, evidence } = row;
    const item = tickets.get(key) ?? { key, attempts: 0, signals: new Map() };
    tickets.set(key, item);
    item.pass = false;
    if (!Array.isArray(evidence?.checks) || !requiredChecks(evidence.level).length) continue;
    item.attempts++;
    item.level = evidence.level;
    item.head = head;
    item.pass = row.verdict === 'PASS' && passedTickets(line).get(key) === head;
    if (item.attempts === 1) item.first = item.pass;
    const kind = signal(row);
    if (kind) item.signals.set(kind, head);
  }
  return [...tickets.values()].filter((t) => t.attempts);
}

export function shared(root) {
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    const log = path.resolve(root, common, VERIFIER_LOG);
    if (lstatSync(log).isFile()) return analyze(readFileSync(log, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Napkin condiviso non disponibile.');
  }
  return [];
}

export function hints(items, ticket) {
  if (!/^T\d+[a-z]?$/.test(ticket)) return '';
  const notes = [];
  for (const [kind, [, tip]] of Object.entries(catalog)) {
    if (!tip) continue;
    const recovered = items.filter((t) => t.pass && t.signals.get(kind) === t.head);
    if (recovered.length >= 2) notes.push(tip);
  }
  return notes.length
    ? 'Napkin · ' + ticket + ' · suggerimenti da verificare\n- ' + notes.join('\n- ')
    : '';
}

export function retrospective(items, slug, ticket) {
  const local = items.filter((t) => t.key.startsWith(slug + ' '));
  const result = [];
  if (!ticket && local.length)
    result.push(
      'Self-Improve · ' +
        local.length +
        ' ticket osservati, ' +
        local.filter((t) => t.first).length +
        ' PASS iniziali, ' +
        local.reduce((n, t) => n + t.attempts, 0) +
        ' verifiche, ' +
        local.reduce((n, t) => n + t.attempts - 1, 0) +
        ' tentativi aggiuntivi.',
    );
  for (const [kind, [label]] of Object.entries(catalog)) {
    const affected = items.filter((t) => t.signals.has(kind));
    if (
      affected.length < 2 ||
      !local.some((t) => (!ticket || t.key === slug + ' ' + ticket) && t.signals.has(kind))
    )
      continue;
    const slice = local.filter((t) => t.signals.has(kind));
    const recovered = slice.filter((t) => t.pass && t.signals.get(kind) === t.head).length;
    const action =
      affected.length >= 3 && kind !== 'fail'
        ? 'Proposta da approvare: verificare la causa comune e preparare un test sintetico per ' +
          (kind === 'test' ? 'la skill di dominio' : 'la guida di verifica in CONTINUITA.md') +
          '.'
        : 'Analizzare le cause prima di cambiare regole.';
    result.push(
      'Self-Improve · ' +
        label +
        ' · ' +
        slice.length +
        ' ticket nella slice, recuperi sullo stesso HEAD ' +
        recovered +
        ', ' +
        affected.length +
        ' nel progetto. ' +
        action,
    );
  }
  return result.join('\n');
}

export function compare(items) {
  const lines = [];
  for (const level of ['ordinary', 'sensitive', 'deep']) {
    const group = items.filter((t) => t.level === level);
    const show = (rows) =>
      rows.filter((t) => t.first).length +
      '/30 PASS iniziali, ' +
      rows.reduce((n, t) => n + t.attempts, 0) +
      ' tentativi';
    lines.push(
      level +
        ' · ' +
        (group.length < 60
          ? group.length + '/60 ticket osservati'
          : show(group.slice(-60, -30)) + ' → ' + show(group.slice(-30))),
    );
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const items = shared(process.cwd());
  const slug = process.argv[2];
  const ticket = process.argv[3];
  console.log('Ricevute dettagliate di tutti i worktree · storico completo');
  if (ticket && /^[a-z0-9-]+$/.test(slug) && /^T\d+[a-z]?$/.test(ticket)) {
    const file = path.resolve('docs/slices', slug, 'FILES.md');
    let files = '';
    try {
      if (lstatSync(file).isFile()) files = readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    console.log(hints(items, files, ticket) || 'Nessun suggerimento per il ticket.');
  } else if (slug && /^[a-z0-9-]+$/.test(slug))
    console.log(retrospective(items, slug) || 'Nessuna ricevuta per questa slice.');
  console.log(compare(items));
}
