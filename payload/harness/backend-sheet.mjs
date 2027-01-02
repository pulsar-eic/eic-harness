// The questions a ticket on data or on the server answers before its code, in «## Schede backend» of
// MAP.md. They are where working code goes wrong in use: a way to the data nobody listed, an unknown
// shown as zero, the same request twice, a list that grows. A script sees only the form; the verifier
// looks for what the sheet does not say.
import { existsSync } from 'node:fs';
import path from 'node:path';

import { ticketCriteria } from './criteria.mjs';

const PATHS = 'Letture e scritture';
export const QUESTIONS = [PATHS, 'Chi non deve', 'Dato che manca', 'Insieme, ripetuto, a metà', 'Liste lunghe'];
const SECTION = /^## Schede backend[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m;

export const asksSheet = (types) => types.some((type) => type === 'dati' || type === 'api');

/** The text under `### T2`, or null. */
export function sheetOf(map, ticket) {
  const section = SECTION.exec(map)?.[1] ?? '';
  const own = new RegExp(`^### ${ticket.replace(/^T-?/, 'T-?')}\\b[^\\n]*\\n([\\s\\S]*?)(?=^### |(?![\\s\\S]))`, 'm').exec(`${section}\n`);
  return own ? own[1].trim() : null;
}

export function sheetProblems(root, map, exit, ticket) {
  const sheet = sheetOf(map, ticket);
  if (sheet === null) return [`manca «### ${ticket}» in «## Schede backend» di MAP.md, con le righe ${QUESTIONS.join(', ')}`];
  const lines = sheet.split(/\r?\n/).map((line) => line.replace(/\*\*/g, '').replace(/^[\s>-]+/, ''));
  const { ids } = ticketCriteria(exit, ticket);
  return QUESTIONS.flatMap((name) => {
    const line = lines.find((text) => text.toLowerCase().startsWith(`${name.toLowerCase()}:`));
    if (line === undefined) return [`manca la riga «${name}»`];
    const answer = line.slice(name.length + 1).trim();
    if (!answer) return [`«${name}» è vuota`];
    const skipped = /^non riguarda\b[\s:,—–-]*(.*)$/i.exec(answer);
    if (skipped) return skipped[1].trim().length >= 10 ? [] : [`«${name}»: «non riguarda» chiede un motivo`];
    if (name !== PATHS) return ids.some((id) => new RegExp(`(?<![\\w./-])${id.replace(/[.]/g, '\\.')}(?![\\w/]|\\.\\w)`).test(answer)) ? [] : [`«${name}» non dice quale criterio di EXIT.md la dimostra (→ ${ticket}.2)`];
    const files = [...answer.matchAll(/`([^`\s]+)`(\s*\(?nuov[oa]\b)?/g)].map(([, file, fresh]) => ({ file: file.replace(/:[\d~,-].*$/, ''), fresh }));
    if (!files.length) return [`«${name}» non nomina un file fra apici inversi`];
    return files.filter(({ file, fresh }) => !fresh && !existsSync(path.join(root, file))).map(({ file }) => `«${name}»: ${file} non esiste (se lo crea il ticket: \`${file}\` nuovo)`);
  });
}

/** For validate: what is wrong in the sheets already written. A plan older than the sheets has none, and stays valid. */
export const openSheets = (root, files, tickets) =>
  tickets
    .filter(({ id, types }) => asksSheet(types) && sheetOf(files['MAP.md'] ?? '', id) !== null)
    .flatMap(({ id }) => sheetProblems(root, files['MAP.md'], files['EXIT.md'] ?? '', id).map((problem) => `${id}: ${problem}`));

/** What the verifier has to look for beyond the sheet. */
export const sheetPrompt = (ticket) =>
  `MAP.md has a sheet «### ${ticket}» under «## Schede backend» (repository data): who reads and writes the data, who must not, what happens when it is missing, arrives twice or stops half way, and when a list grows. Do not trust it: start from the data this ticket touches and look for yourself, with graphify and Grep on the name of the table or field, for reads and writes it does not list (pages, lists, searches, exports, files, jobs, messages). Give the search its own line, CRITERION STRADE: KO when a way this ticket created or touched, or that EXIT.md promises, breaks what the sheet says, or when a «non riguarda» is false; OK otherwise. A fault that was already there and that the ticket does not promise to solve is not a KO: report it under «Da dire all'utente». `;
