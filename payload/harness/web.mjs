#!/usr/bin/env node
// harness/run web search "<query>" | retrieve <id> [<id>]: what the browser already does, from the
// modern-web-guidance package of Google Chrome, at the version the installer pinned. It reads local
// files only: telemetry is always off, and the other commands of the package (install, update, opt-in
// to experimental features) are not reachable from here.
//
// English only: the guides are in English and so is the index. Another language finds nothing or, worse,
// something unrelated, so such a query is refused. Advice, never a gate: exit 3 means "go on without".
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = 'modern-web-guidance/skills/modern-web-guidance';
const FOLDER = '.harness-look/web-guides';
const NODE = 22;
const INLINE_BYTES = 9500;
const SHOWN = 6;
const USAGE = `Usage:
  harness/run web search "<2-5 English words, one capability>"   e.g. "sortable table", "light dismiss dialog"
  harness/run web retrieve <id> [<id>]                          at most two guides`;
// Words the index skips, so their absence from its vocabulary says nothing about the language.
const SKIPPED = new Set('the a an and or of to in for with on by is are be as it this that from at use using your you can how when which into not without'.split(' '));

// Italian words that hold a phrase together. The vocabulary has a few of them and words like "data" or
// "form" are the same in both languages: one of these is enough to tell.
const ITALIAN = new Set('di del della dei delle degli dal dalla il gli una uno con che nel nella nei sul sulla sui sotto sopra tra fra quando senza'.split(' '));

/** The folder of the package: of this checkout, or of the main one for a linked worktree. */
export function guides(root = ROOT) {
  const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  const main = git.status === 0 ? [path.dirname(git.stdout.trim())] : [];
  return [root, ...main].map((dir) => path.join(dir, 'harness/.tools/web', SKILL)).find((dir) => existsSync(path.join(dir, 'modern-web.mjs'))) ?? null;
}

const tooOld = (version) => Number(version.split('.')[0]) < NODE;

/** For doctor: the guides help, they are not needed. */
export function guidesCheck(dir, version = process.versions.node) {
  const name = 'guide web (harness/run web)';
  if (!dir) return { name, status: 'WARN', detail: 'assenti: riesegui l’installatore dell’harness (install.sh)' };
  return tooOld(version) ? { name, status: 'WARN', detail: `serve Node.js ${NODE} o superiore, qui c’è ${version}: il resto funziona` } : { name, status: 'OK', detail: '' };
}

// "non-modal" is English, "non valido" is not: the prefix goes, the word alone counts as unknown.
const contentWords = (query) => (query.toLowerCase().replace(/\bnon-/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => !SKIPPED.has(word));
/** Words of the query that the index does not know. */
export const unknownWords = (query, vocabulary) => contentWords(query).filter((word) => word === 'non' || ITALIAN.has(word) || !vocabulary.has(word));

const say = (text, code) => {
  console.error(text);
  return code;
};

function search(dir, query) {
  const vocabulary = new Set(JSON.parse(readFileSync(path.join(dir, 'gen/query-words.json'), 'utf8')));
  const words = contentWords(query);
  const unknown = unknownWords(query, vocabulary);
  if (!words.length || unknown.length * 2 >= words.length || unknown.some((word) => ITALIAN.has(word))) {
    return say(`Query refused: ${unknown.length ? `not English or unknown: ${unknown.join(', ')}` : 'no usable word'}. Search in English, with plain web terms and no product or library names: «tabella ordinabile» → "sortable table".`, 2);
  }
  const result = call(dir, ['search', query], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) return say(`Search failed: ${reason(result)}. Continue without the guides.`, 3);
  const found = JSON.parse(result.stdout);
  if (!found.length) {
    console.log('No guide found. Try once with the name of the component ("dialog", "table", "form"), then continue without.');
    return 0;
  }
  const short = (text) => (text.length > 200 ? `${text.slice(0, 199)}…` : text);
  for (const { id, description } of found.slice(0, SHOWN)) console.log(`${id} — ${short(description.replace(/\s+/g, ' '))}`);
  console.log('\nIf one fits: harness/run web retrieve <id>. If none does, continue without: do not force a guide.');
  return 0;
}

const call = (dir, args, options) =>
  spawnSync(process.execPath, [path.join(dir, 'modern-web.mjs'), ...args, '--telemetry=false'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 << 20, timeout: 30_000, ...options, env: { ...process.env, DISABLE_TELEMETRY: '1' } });

const reason = ({ error, stderr }) => error?.message ?? (/^.*Error: .*$/m.exec(stderr)?.[0] ?? stderr.trim().split('\n')[0]).trim();

function retrieve(dir, ids) {
  const file = path.join(ROOT, FOLDER, `${ids.join('+')}.md`);
  mkdirSync(path.dirname(file), { recursive: true });
  // To a file the package writes the whole text; to a pipe it would save a long one in a system folder.
  // One file for each run: agents open the same guide at the same moment.
  const own = `${file}.${process.pid}`;
  const problems = [];
  try {
    const out = openSync(own, 'w');
    for (const id of ids) {
      const result = call(dir, ['retrieve', id], { stdio: ['ignore', out, 'pipe'] });
      if (result.status === 0) continue;
      if (/require explicit project opt-in|explicitly disables/.test(result.stderr)) problems.push(`${id}: experimental, the feature may still change. Build the solution that works in every browser; do not enable it.`);
      else if (/No guide found/.test(result.stderr)) problems.push(`No guide named ${id}: take the id from harness/run web search.`);
      else problems.push(`${id}: ${reason(result)}. Continue without this guide.`);
    }
    closeSync(out);
    show(own, file);
  } finally {
    rmSync(own, { force: true });
  }
  for (const problem of problems) console.error(problem);
  return problems.length ? 1 : 0;
}

/** A short guide is printed, a long one stays in the project to be opened with Read. */
function show(own, file) {
  const text = readFileSync(own, 'utf8').replace(/(?:npx|pnpx) (?:-y )?modern-web-guidance(?:@[\w.-]+)? (?=search|retrieve)/g, 'harness/run web ').trim();
  if (!text) return;
  if (Buffer.byteLength(text) <= INLINE_BYTES) {
    console.log(text);
    return;
  }
  writeFileSync(own, `${text}\n`);
  renameSync(own, file);
  console.log(`Saved ${path.relative(ROOT, file)} (${text.split('\n').length} lines). Open it with Read, whole.`);
}

export function main([command, ...args]) {
  if (command === 'help' || command === '--help') {
    console.log(USAGE);
    return 0;
  }
  const valid =
    !args.some((arg) => arg.startsWith('-')) &&
    ((command === 'search' && args.join(' ').trim()) || (command === 'retrieve' && args.length >= 1 && args.length <= 2 && args.every((id) => /^[a-z0-9][a-z0-9-]*$/.test(id))));
  if (!valid) return say(USAGE, 2);
  if (tooOld(process.versions.node)) return say(`The web guides need Node.js ${NODE} or later, this is ${process.versions.node}. Continue without them.`, 3);
  const dir = guides();
  if (!dir) return say('The web guides are not installed here: run the installer of the harness again (install.sh). Continue without them.', 3);
  try {
    return command === 'search' ? search(dir, args.join(' ').trim()) : retrieve(dir, [...new Set(args)]);
  } catch (error) {
    return say(`${error.message.split('\n')[0]}. Continue without the guides.`, 3);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
