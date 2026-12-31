#!/usr/bin/env node
// harness/run locate "<words>": where to start for a request that names no file and no function.
// The graph answers about a name; this finds the name. It ranks the source files by path, symbols of
// the Graphify graph, content and subjects of past commits, and prints who uses each one.
//
// There is no index to keep: files and git log are read at every call, so uncommitted work counts.
// Without a graph, or in a repository without commits, the other sources still answer.
import { execFile, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { SOURCE } from './source-files.mjs';

const run = promisify(execFile);
const CODE = new RegExp(`\\.${SOURCE}$`, 'i');
const TEST = /(?:^|\/)(?:tests?|__tests__|e2e|specs?)\/|[._-](?:test|spec|e2e-spec)\.\w+$|(?:^|\/)test_[^/]+$|_test\.\w+$/i;
const NOT_PRODUCT = /^(?:harness|evals|\.[^/]+|graphify-out)\/|^scripts\/graphify$|(?:^|\/)(?:node_modules|vendor|dist|build|generated|__generated__)\/|\.d\.ts$|\.min\.|\.(?:gen|generated)\./;
// A migration is never edited once applied (guard-hook.mjs): it is no place to start from.
const MIGRATION = /(?:^|\/)migrations\/.*\.sql$/;
const COMMITS = 3000;
// Larger than this is data or generated code.
const MAX_BYTES = 1 << 20;
// A commit that touches everything says nothing about where a word lives.
const MAX_FILES_PER_COMMIT = 40;
const WEIGHTS = { path: 2, symbols: 1, content: 1, history: 1 };
const LENGTH = { path: 0.3, symbols: 0.5, content: 0.75, history: 0.5 };
const STOP = new Set(
  ('a an the and or for to of in on with by from as is are be when that this it its into via not no should can if at how where what i we you my ' +
    'add adds added allow allows support make change update fix improve new use using want need more feature ' +
    'il lo la i gli le un uno una e o di del dello della dei degli delle a al allo alla ai agli alle da dal dallo dalla in nel nello nella nei con su sul sulla per tra fra che chi cui non si se come dove quando ' +
    'mi ti ci vi mio mia questo questa questi queste quello quella è sono deve devono puo vorrei voglio aggiungi aggiungere aggiunge modifica modificare cambia cambiare crea creare fai fare metti mettere migliora sistema nuovo nuova nuovi nuove anche solo piu ogni').split(' '),
);

const tokens = (text) =>
  text.replace(/([a-z\d])([A-Z])/g, '$1 $2').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z\d]+/).filter((word) => word.length > 1);

/** The part of a word its forms share, in English and Italian: folders/folder, fatture/fattura. */
export function root(word) {
  const bare = word.length > 5 ? word.replace(/(?:ing|ed|es|s)$/, '') : word.replace(/(?<=\w{3})s$/, '');
  return bare.length > 4 ? bare.replace(/[aeiouy]$/, '') : bare;
}

export const terms = (request) => [...new Set(tokens(request).filter((word) => !STOP.has(word)).map(root))].slice(0, 16);

// A short root must be the whole word, in any of its forms: «tag» is in «tags», «ore» is not in «store».
const matches = (token, term) => (term.length < 4 ? token === term || root(token) === term : token.startsWith(term));
function pattern(term) {
  const capital = term[0].toUpperCase() + term.slice(1);
  const end = term.length < 4 ? '(?:s|es|ed|ing)?(?![a-z])' : '';
  return `(?<![A-Za-z])${term}${end}|${capital}${end}|(?<![A-Za-z])${term.toUpperCase()}`;
}

// A linked worktree without a graph of its own reads the main checkout's, as scripts/graphify does.
function graph(top, main) {
  for (const dir of new Set([top, main])) {
    try {
      return JSON.parse(readFileSync(path.join(dir, 'graphify-out/graph.json'), 'utf8'));
    } catch {
      // Not built here.
    }
  }
  return null;
}

/** `{ files: [{ file, symbols, usedBy, tests }], missing, hasGraph }`, best first. */
export async function locate(top, request, { limit = 10 } = {}) {
  const wanted = terms(request);
  const git = async (...args) => {
    try {
      return (await run('git', ['-c', 'core.quotePath=false', ...args], { cwd: top, encoding: 'utf8', maxBuffer: 512 << 20 })).stdout;
    } catch (error) {
      // `git log` before the first commit.
      if (error.code === 128) return '';
      throw error;
    }
  };
  if (!wanted.length) return { files: [], missing: [], hasGraph: false };
  const [listed, log] = await Promise.all([
    git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate'),
    git('log', '-z', '--no-merges', '-n', String(COMMITS), '--name-only', '--format=%x01%s'),
  ]);
  const docs = new Map();
  for (const file of listed.split('\0')) {
    if (!CODE.test(file) || TEST.test(file) || NOT_PRODUCT.test(file) || MIGRATION.test(file)) continue;
    const size = statSync(path.join(top, file), { throwIfNoEntry: false })?.size;
    if (size === undefined) continue;
    docs.set(file, { length: { path: 0, symbols: 0, content: size, history: 0 }, count: { path: [], symbols: [], content: [], history: [] }, names: [] });
  }
  const note = (doc, field, words, unit = 1) => {
    doc.length[field] += words.length;
    wanted.forEach((term, i) => {
      if (words.some((word) => matches(word, term))) doc.count[field][i] = (doc.count[field][i] ?? 0) + unit;
    });
  };
  const inText = wanted.map((term) => new RegExp(pattern(term), 'g'));
  for (const [file, doc] of docs) {
    note(doc, 'path', tokens(file));
    if (doc.length.content > MAX_BYTES) continue;
    let text = '';
    try {
      text = readFileSync(path.join(top, file), 'utf8');
    } catch {
      // Removed meanwhile, or a link to a directory.
    }
    inText.forEach((expression, i) => {
      const hits = text.match(expression)?.length;
      if (hits) doc.count.content[i] = hits;
    });
  }
  for (const commit of log.split('\x01').slice(1)) {
    const [subject, ...files] = commit.split(/[\0\n]+/).filter(Boolean);
    if (!subject || files.length > MAX_FILES_PER_COMMIT) continue;
    const words = tokens(subject);
    for (const file of files) if (docs.has(file)) note(docs.get(file), 'history', words);
  }
  const map = graph(top, path.dirname((await git('rev-parse', '--path-format=absolute', '--git-common-dir')).trim()));
  const home = new Map();
  for (const node of map?.nodes ?? []) {
    home.set(node.id, node.source_file);
    const doc = docs.get(node.source_file);
    if (!doc || !node.label || node.source_file.endsWith(node.label)) continue;
    const words = tokens(node.label);
    note(doc, 'symbols', words);
    const hits = wanted.filter((term) => words.some((word) => matches(word, term))).length;
    if (hits) doc.names.push({ name: node.label, line: Number(/^L(\d+)/.exec(node.source_location ?? '')?.[1] ?? 0), hits });
  }

  const score = new Map();
  for (const field of Object.keys(WEIGHTS)) {
    const average = [...docs.values()].reduce((sum, doc) => sum + doc.length[field], 0) / docs.size || 1;
    wanted.forEach((_, i) => {
      const having = [...docs].filter(([, doc]) => doc.count[field][i]);
      const rarity = Math.log(1 + (docs.size - having.length + 0.5) / (having.length + 0.5));
      for (const [file, doc] of having) {
        const count = doc.count[field][i];
        const gain = (count * 2.2) / (count + 1.2 * (1 - LENGTH[field] + (LENGTH[field] * doc.length[field]) / average));
        score.set(file, (score.get(file) ?? 0) + WEIGHTS[field] * rarity * gain);
      }
    });
  }
  const best = [...score].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([file]) => file);
  const users = new Map(best.map((file) => [file, new Set()]));
  for (const link of map?.links ?? map?.edges ?? []) {
    const from = home.get(link.source) ?? link.source_file;
    const to = home.get(link.target);
    if (from && from !== to) users.get(to)?.add(from);
  }
  return {
    files: best.map((file) => {
      const all = [...users.get(file)];
      return {
        file,
        symbols: docs.get(file).names.sort((a, b) => b.hits - a.hits || a.line - b.line).slice(0, 3).map(({ name, line }) => ({ name, line })),
        usedBy: all.filter((user) => !TEST.test(user)),
        tests: all.filter((user) => TEST.test(user)),
      };
    }),
    missing: wanted.filter((_, i) => ![...docs.values()].some((doc) => Object.values(doc.count).some((counts) => counts[i]))),
    hasGraph: Boolean(map),
  };
}

export function report({ files, missing, hasGraph }, request) {
  if (!files.length) return `Nessun file per «${request}». Riprova con i termini usati nel codice (di solito inglesi), poi grep.`;
  const lines = files.map(({ file, symbols, usedBy, tests }) => {
    const parts = [symbols.map(({ name, line }) => `${name}${line ? `:${line}` : ''}`).join(', ')];
    if (usedBy.length) parts.push(`usato da ${usedBy.length} file${usedBy.length <= 2 ? ` (${usedBy.join(', ')})` : ''}`);
    if (tests.length) parts.push(`test ${tests[0]}${tests.length > 1 ? ` +${tests.length - 1}` : ''}`);
    return `${file}${parts.filter(Boolean).length ? `\n   ${parts.filter(Boolean).join(' · ')}` : ''}`;
  });
  if (missing.length) lines.push(`Senza riscontro nel codice: ${missing.join(', ')}. Prova un sinonimo o il termine inglese.`);
  if (!hasGraph) lines.push('Grafo assente: niente simboli e niente «usato da».');
  lines.push('Punti di partenza probabili, non l’elenco dei file da cambiare: conferma con graphify explain "<file>::<Simbolo>" e leggi solo quelle righe.');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const at = args.indexOf('--limit');
  const limit = at < 0 ? 10 : Number(args[at + 1]);
  const request = args.filter((arg, i) => arg !== '--json' && (at < 0 || (i !== at && i !== at + 1))).join(' ').trim();
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout?.trim();
  if (!request || !top || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    console.error(top ? 'Uso: harness/run locate "<parole del codice>" [--limit 1-50] [--json]' : 'locate: serve un repository Git');
    process.exitCode = 2;
  } else {
    const result = await locate(top, request, { limit });
    console.log(json ? JSON.stringify(result) : report(result, request));
    process.exitCode = result.files.length ? 0 : 1;
  }
}
