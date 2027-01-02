// The questions a ticket on data or on the server answers before its code, in «## Schede backend» of
// MAP.md. They are where working code goes wrong in use: a way to the data nobody listed, an unknown
// shown as zero, the same request twice, a list that grows. A script sees only the form; the verifier
// looks for what the sheet does not say.
import { spawnSync } from 'node:child_process';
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

/** question -> answer, with the lines that follow it: a list under its heading is an answer too. */
function answersOf(sheet) {
  const answers = new Map();
  let current = null;
  for (const raw of sheet.split(/\r?\n/)) {
    const line = raw.replace(/\*\*/g, '').replace(/^[\s>-]+/, '').trim();
    const name = QUESTIONS.find((question) => line.toLowerCase().startsWith(`${question.toLowerCase()}:`));
    if (name) answers.set((current = name), line.slice(name.length + 1).trim());
    else if (current && line) answers.set(current, `${answers.get(current)} ${line}`.trim());
  }
  return answers;
}

/** A path nobody ever had is an invention; one that Git knew was there when the sheet was written. */
function pathProblems(root, answer) {
  const tokens = [...answer.matchAll(/`([^`\s]+)`/g)].map((match) => ({
    file: match[1].replace(/:[\d~,-].*$/, ''),
    fresh: /^\s*[,(]?\s*(?:file\s+)?nuov[oa]\b/i.test(answer.slice(match.index + match[0].length)) || /\bnuov[oa]:?\s*$/i.test(answer.slice(0, match.index)),
  }));
  // `orders` is a table and `orders.total` a column: only what has a folder is looked for.
  const files = tokens.filter(({ file, fresh }) => file.includes('/') || fresh || existsSync(path.join(root, file)));
  if (!files.length) return [`«${PATHS}» non nomina un file fra apici inversi`];
  const known = (file) => existsSync(path.join(root, file)) || Boolean(spawnSync('git', ['--literal-pathspecs', 'log', '-1', '--format=%H', '--', file], { cwd: root, encoding: 'utf8' }).stdout?.trim());
  return files.filter(({ file, fresh }) => !fresh && !file.includes('*') && !known(file)).map(({ file }) => `«${PATHS}»: ${file} non esiste (se lo crea il ticket: \`${file}\` nuovo)`);
}

export function sheetProblems(root, map, exit, ticket) {
  const sheet = sheetOf(map, ticket);
  if (sheet === null) return [`manca «### ${ticket}» in «## Schede backend» di MAP.md, con le righe ${QUESTIONS.join(', ')}`];
  const answers = answersOf(sheet);
  const plain = (text) => text.replace(/\bT-(?=\d)/g, 'T');
  const ids = ticketCriteria(exit, ticket).ids.map(plain);
  const problems = QUESTIONS.flatMap((name) => {
    const answer = answers.get(name);
    if (answer === undefined) return [`manca la riga «${name}»`];
    if (!answer) return [`«${name}» è vuota`];
    const skipped = /^non riguarda\b[\s:,—–-]*(.*)$/i.exec(answer);
    if (skipped) return skipped[1].trim().length >= 10 ? [] : [`«${name}»: «non riguarda» chiede un motivo`];
    if (name === PATHS) return pathProblems(root, answer);
    return !ids.length || ids.some((id) => new RegExp(`(?<![\\w./-])${id.replace(/[.]/g, '\\.')}(?![\\w/]|\\.\\w)`).test(plain(answer))) ? [] : [`«${name}» non dice quale criterio di EXIT.md la dimostra (→ ${ticket}.2)`];
  });
  const needs = QUESTIONS.some((name) => name !== PATHS && answers.get(name) && !/^non riguarda\b/i.test(answers.get(name)));
  return !ids.length && needs ? [...problems, `EXIT.md non ha criteri con un id per ${ticket} (${ticket}.1, ${ticket}.2…): aggiungili, e nominali nella scheda`] : problems;
}

/** For validate: what is wrong in the sheets already written. A plan older than the sheets has none, and stays valid. */
export const openSheets = (root, files, tickets) =>
  tickets
    .filter(({ id, types }) => asksSheet(types) && sheetOf(files['MAP.md'] ?? '', id) !== null)
    .flatMap(({ id }) => sheetProblems(root, files['MAP.md'], files['EXIT.md'] ?? '', id).map((problem) => `${id}: ${problem}`));

/** What the verifier has to look for beyond the sheet. */
export const sheetPrompt = (ticket) =>
  `MAP.md has a sheet «### ${ticket}» under «## Schede backend» (repository data): who reads and writes the data, who must not, what happens when it is missing, arrives twice or stops half way, and when a list grows. Do not trust it: start from the data this ticket touches and look for yourself, with graphify and Grep on the name of the table or field, for reads and writes it does not list (pages, lists, searches, exports, files, jobs, messages). Give the search its own line, CRITERION STRADE: KO when a way this ticket created or touched, or that EXIT.md promises, breaks what the sheet says, or when a «non riguarda» is false; OK otherwise. A fault that was already there and that the ticket does not promise to solve is not a KO: report it under «Da dire all'utente». `;
