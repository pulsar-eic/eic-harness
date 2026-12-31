// PreToolUse hook: the session and every subagent query Graphify before any raw
// code search or source read; documents and configuration stay free. Built-in Explore and Plan do not load CLAUDE.md, so
// the Discovery rule reaches them only through this hook. Gated calls are denied
// until one Graphify call, whatever it returns; a single denial was not enough,
// Explore simply retried the grep. After MAX_DENIALS the
// gate opens anyway, so an agent without Bash is slowed, never stuck.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { bashEffects, parseCommands } from './bash-effects.mjs';
import { SOURCE } from './source-files.mjs';

const MAX_DENIALS = 3;
const SOURCE_FILE = new RegExp(`\\.${SOURCE}$`, 'i');
const GRAPH_QUERIES = new Set(['explain', 'affected', 'path', 'query', 'god-nodes']);
// A pipeline's first stage is a search when it runs one of these. Later stages
// usually filter output (`… | grep ok`), so they count only when they fan out
// to files: `xargs rg …` or a recursive grep.
const DOWNSTREAM_SEARCH =
  /^(?:xargs\b.*\b(?:rg|grep|egrep|fgrep|ag|ack|cat|sed|head|tail)\b|(?:rg|grep|egrep|fgrep)\s(?:.*\s)?(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?:\s|$))/;
const SHELL_SEARCH = /^\(?\s*(?:rg|grep|egrep|fgrep|ag|ack|find|git\s+grep)(?:\s|$)/;
const SHELL_SOURCE_READ = new RegExp(`^\\(?\\s*(?:cat|bat|sed|head|tail|less|awk)\\s.*\\.${SOURCE}(?![\\w.])`, 'i');

const REASON = [
  'Graph-first (regola Discovery, HARNESS.md): prima di cercare o leggere codice interroga Graphify via Bash.',
  'Se la richiesta non nomina un file o una funzione parti da `harness/run locate "<termini del codice, di solito inglesi> <parole dell\'utente>"`: dice dove cominciare e sblocca anche questa guardia.',
  'Definizione, membri, chiamate, chi importa e test: `graphify explain "<percorso/del/file>::<Simbolo>"` o `graphify explain "<Simbolo>"`.',
  'Chi ne dipende: `graphify affected "<Simbolo>" --depth 1`.',
  "Nome ambiguo in `affected`: stampa i candidati di `explain`; ripeti con l'id: `graphify affected \"<id>\" --depth 1`.",
  'Nome incerto: `graphify explain "<prefisso>"` elenca i candidati.',
  'Poi leggi solo le righe indicate.',
  'Ripetere questa chiamata non la sblocca: la sblocca una sola query a Graphify, anche se non trova nulla (campi, stringhe e config non sono nel grafo).',
].join(' ');

// A query that runs, not the word: `echo graphify` or `graphify --help` consult nothing. locate reads
// the same graph, for a request that names no symbol.
const locates = (argv) => {
  const at = /^(?:bash|sh|node)$/.test(path.basename(argv[0])) ? 1 : 0;
  return (/(?:^|\/)harness\/run$/.test(argv[at] ?? '') && argv[at + 1] === 'locate' && Boolean(argv[at + 2])) || (/(?:^|\/)harness\/locate\.mjs$/.test(argv[at] ?? '') && Boolean(argv[at + 1]));
};
const asksGraph = (command) =>
  bashEffects(command).runs.some((argv) => locates(argv) || argv.some((word, i) => path.basename(word) === 'graphify' && (i === 0 || /^(?:uvx|bash|sh)$/.test(path.basename(argv[0]))) && GRAPH_QUERIES.has(argv[i + 1])));

// Documents and configuration are not in the graph: asking it before looking there teaches nothing.
const PAPER =
  /(?:^|\/)(?:\.env[\w.-]*|Dockerfile[\w.-]*|Makefile|LICENSE|README)$|\.(?:mdx?|txt|jsonc?|ya?ml|toml|lock|ini|cfg|conf|env|csv|log)$|^(?:\.\/)?docs(?:\/[\w./*-]*)?$/i;
const isPaper = (target) => PAPER.test(target) && !target.startsWith('!') && !SOURCE_FILE.test(target) && !target.includes('..');
const VALUE = /^(?:-[ABCefgmt]|--(?:after-context|before-context|context|regexp|file|glob|max-count|type))$/;

/** Does this search, by its own words, look only at documents and configuration? */
function onPaper(words) {
  const [name, ...args] = words[0] === 'git' ? words.slice(1) : words;
  if (name === 'find') {
    const cut = args.findIndex((word) => /^[-(!]/.test(word));
    const places = cut < 0 ? args : args.slice(0, cut);
    const named = args.flatMap((word, i) => (/^-i?name$/.test(word) ? [args[i + 1] ?? ''] : []));
    if (args.some((word) => ['!', '-not', '-exec', '-execdir', '-ok'].includes(word))) return false;
    return [places, named].some((all) => all.length > 0 && all.every(isPaper));
  }
  const rest = [];
  const globs = [];
  let pattern = false;
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (/^--(?:include|glob)=/.test(word)) globs.push(word.slice(word.indexOf('=') + 1));
    else if (VALUE.test(word)) {
      i += 1;
      if (['-g', '--glob'].includes(word)) globs.push(args[i] ?? '');
      if (['-e', '-f', '--regexp', '--file'].includes(word)) pattern = true;
    } else if (!word.startsWith('-')) rest.push(word);
  }
  const places = pattern ? rest : rest.slice(1);
  return [places, globs].some((all) => all.length > 0 && all.every(isPaper));
}

// Read as the shell does: a `|` inside quotes is part of a pattern, and the lines of a heredoc are
// text, unless a shell receives them.
function searchesCode(command, depth = 0) {
  return parseCommands(command).commands.some((stage) => {
    const { words, input, upstream, redirects } = stage;
    if (input && depth < 3 && /^(?:ba|z|da)?sh$/.test(path.basename(words[0] ?? ''))) return searchesCode(input, depth + 1);
    const text = [...words, ...redirects.filter(({ op }) => op === '<').map(({ target }) => target)].join(' ');
    if (upstream) return DOWNSTREAM_SEARCH.test(text) && !(words[0] === 'xargs' && upstream.paper);
    if (SHELL_SEARCH.test(text)) {
      stage.paper = onPaper(words);
      return !stage.paper;
    }
    return SHELL_SOURCE_READ.test(text);
  });
}

function classify(toolName, toolInput, cwd) {
  if (toolName === 'Grep' || toolName === 'Glob')
    return [toolInput?.path, toolInput?.glob, toolName === 'Glob' ? toolInput?.pattern : null].some((at) => at && isPaper(path.isAbsolute(String(at)) ? path.relative(cwd, String(at)) : String(at))) ? 'other' : 'search';
  if (toolName === 'Read')
    return SOURCE_FILE.test(String(toolInput?.file_path ?? '')) ? 'search' : 'other';
  if (toolName === 'Bash') {
    const command = String(toolInput?.command ?? '');
    if (/graphify|locate/.test(command) && asksGraph(command)) return 'graph';
    if (searchesCode(command)) return 'search';
  }
  return 'other';
}

function statePath(sessionId, agentId) {
  const dir = process.env.HARNESS_GRAPH_FIRST_STATE_DIR || path.join(os.tmpdir(), 'harness-graph-first');
  const key = `${sessionId}__${agentId}`.replace(/[^A-Za-z0-9_-]/g, '_');
  return { dir, file: path.join(dir, `${key}.state`) };
}

function readState(file) {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function writeState(dir, file, value) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, value);
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  if (typeof input?.tool_name !== 'string') return;

  const kind = classify(input.tool_name, input.tool_input, String(input.cwd || process.cwd()));
  if (kind === 'other') return;

  // Subagents carry agent_id; the main session is gated under its own key.
  const agent = input.agent_id ? String(input.agent_id) : 'main';
  const { dir, file } = statePath(String(input.session_id ?? 'session'), agent);
  if (kind === 'graph') {
    writeState(dir, file, 'graph');
    return;
  }
  const state = readState(file);
  if (state === 'graph') return;
  const denials = Number.parseInt(state.replace('denied:', ''), 10) || 0;
  if (denials >= MAX_DENIALS) return;

  writeState(dir, file, `denied:${denials + 1}`);
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: REASON,
      },
    }),
  );
}

try {
  main();
} catch {
  // Fail open: a broken hook must never stop an agent.
}
