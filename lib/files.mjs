// What goes into the project: whole files, merged files and seeds. Nothing is written before
// every conflict is known.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT, Stop, must, sha256 } from './util.mjs';

const SOURCE_SLUG = '__PROJECT_SLUG__';
const SOURCE_NAME = '__PROJECT_NAME__';
const TEMPLATES = path.join(PACKAGE_ROOT, 'templates');
const template = (name) => readFileSync(path.join(TEMPLATES, name), 'utf8');

const IGNORES = {
  // napkin.md: dropped in 4.5, but a project may still have its private notes there.
  '.gitignore': ['/harness/.tools', '/graphify-out', '/.code-review-graph/', '/.atl/', '/.claude/napkin.md', '/.claude/settings.local.json', '/.claude/worktrees/'],
  // Graphs describe the project, not thousands of files shipped by skills.
  '.graphifyignore': ['.agents/', '.claude/', 'graphify-out/', '.code-review-graph/'],
  '.code-review-graphignore': ['.agents/**', '.claude/**', 'graphify-out/**'],
};

export function walk(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(file, base);
    if (!entry.isFile()) throw new Stop(`file speciale non installabile: ${path.relative(base, file)}`);
    return [path.relative(base, file).split(path.sep).join('/')];
  });
}

export const slugOf = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'progetto';

/** Whole files owned by the harness: Map of relative path to { data, mode }. */
export function ownedFiles(skillsDir, project) {
  const files = new Map();
  const payload = path.join(PACKAGE_ROOT, 'payload');
  const add = (root, prefix, rename) => {
    for (const rel of walk(root)) {
      const file = path.join(root, rel);
      let data = readFileSync(file);
      if (rename && /\.(md|json|toml|mjs)$/.test(rel) && !/NOTICE/.test(rel) && !/\.test\.mjs$/.test(rel)) {
        data = Buffer.from(data.toString('utf8').replaceAll(SOURCE_SLUG, project.slug).replaceAll(SOURCE_NAME, project.name));
      }
      files.set(prefix + rel, { data, mode: lstatSync(file).mode & 0o111 ? 0o755 : 0o644 });
    }
  };
  add(payload, '', true);
  add(path.join(skillsDir, 'codex'), '.agents/skills/', false);
  add(path.join(skillsDir, 'claude'), '.claude/skills/', false);
  return files;
}

// The project's own value wins; lists are joined; objects are merged.
export function mergeJson(mine, ours) {
  if (Array.isArray(mine) && Array.isArray(ours)) {
    const seen = new Set(mine.map((item) => JSON.stringify(item)));
    return [...mine, ...ours.filter((item) => !seen.has(JSON.stringify(item)))];
  }
  const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
  if (object(mine) && object(ours)) {
    const merged = { ...mine };
    for (const [key, value] of Object.entries(ours)) merged[key] = key in mine ? mergeJson(mine[key], value) : value;
    return merged;
  }
  return mine;
}

export function putBlock(text, body, [open, close]) {
  const block = `${open}\n${body.trim()}\n${close}`;
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start >= 0 && end > start) return text.slice(0, start) + block + text.slice(end + close.length);
  return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
}

export function dropBlock(text, [open, close]) {
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start < 0 || end < start) return text;
  return `${text.slice(0, start).trimEnd()}\n${text.slice(end + close.length).trimStart()}`.trimStart();
}

const HTML = ['<!-- HARNESS:START -->', '<!-- HARNESS:END -->'];
// Written later by harness/run instructions, taken out with the rest.
export const PROJECT_BLOCK = ['<!-- HARNESS:PROJECT:START -->', '<!-- HARNESS:PROJECT:END -->'];
const HASH = ['# HARNESS:START', '# HARNESS:END'];
export const BLOCKS = { 'CLAUDE.md': HTML, 'AGENTS.md': HTML, ...Object.fromEntries(Object.keys(IGNORES).map((name) => [name, HASH])) };

/** Merged files: Map of relative path to the new text. */
export function mergedFiles(target, project) {
  const files = new Map();
  const read = (rel) => (existsSync(path.join(target, rel)) ? readFileSync(path.join(target, rel), 'utf8') : null);
  const own = (text) => text.replaceAll(SOURCE_SLUG, project.slug).replaceAll(SOURCE_NAME, project.name);
  for (const [rel, name] of [['.claude/settings.json', 'settings.json'], ['.mcp.json', 'mcp.json']]) {
    const before = read(rel);
    let mine;
    try {
      mine = before === null ? {} : JSON.parse(before);
    } catch (error) {
      throw new Stop(`${rel} del progetto non e' JSON valido: ${error.message}. Correggilo e rilancia.`);
    }
    const merged = mergeJson(mine, JSON.parse(own(template(name))));
    const indent = /^([ \t]+)"/m.exec(before ?? '')?.[1] ?? '  ';
    if (before === null || JSON.stringify(merged) !== JSON.stringify(mine)) files.set(rel, `${JSON.stringify(merged, null, indent)}\n`);
  }
  const toml = read('.codex/config.toml');
  const servers = own(template('codex.toml'));
  if (toml === null) files.set('.codex/config.toml', servers);
  else {
    // An existing Codex profile stays as it is: only the two servers are appended when missing.
    const missing = ['engram', 'context7'].filter((name) => !toml.includes(`[mcp_servers.${name}]`));
    const sections = missing.map((name) => new RegExp(`\\[mcp_servers\\.${name}\\][\\s\\S]*?(?=\\n\\[|$)`).exec(servers)[0].trim());
    if (sections.length) files.set('.codex/config.toml', `${toml.trimEnd()}\n\n${sections.join('\n\n')}\n`);
  }
  for (const [rel, markers] of Object.entries(BLOCKS)) {
    const before = read(rel) ?? '';
    const after = putBlock(before, IGNORES[rel]?.join('\n') ?? own(template(rel)), markers);
    if (after !== before) files.set(rel, after);
  }
  return files;
}

/** Written only when absent, and from then on they belong to the project. */
export function seedFiles(target, now = new Date()) {
  const due = new Date(now.getTime() + 90 * 86400000);
  const date = [due.getDate(), due.getMonth() + 1].map((n) => String(n).padStart(2, '0')).concat(due.getFullYear()).join('/');
  let inside = false;
  const rules = template('CLAUDE.md').split('\n').filter((line) => {
    if (line.startsWith('## ')) inside = /^## (Regole operative condivise|Invarianti)/.test(line);
    return inside && line.startsWith('- ');
  });
  const rows = rules.map((line, i) => `| R${i + 1} | ${line.slice(2).replaceAll('|', '/').slice(0, 110)} | CLAUDE.md | installazione | da indicare | ${date} |`);
  const seeds = {
    'docs/slices/INDEX.md': '# Indice degli effort\n\nUna riga per effort, numeri mai riusati. «Wayfinder N» = riga N. Regole: `docs/agents/issue-tracker.md`.\n\n| N | Slug | Titolo | Stato | Planner | Creata |\n|---|------|--------|-------|---------|--------|\n',
    'docs/harness/RULES.md': `# Registro delle regole\n\nAlla scadenza ogni regola si conferma con una data nuova o si propone all'utente per la rimozione.\n\n| id | regola | file | origine | imposta da | rivedere entro |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`,
    'docs/harness/inbox/README.md': '# Inbox degli intent automatici\n\n`harness/run watch` scrive qui una bozza per ogni metrica fuori banda. La smista l\'utente: correggere, pianificare o scartare.\n',
    'harness.config.json': template('harness.config.json'),
  };
  return new Map(Object.entries(seeds).filter(([rel]) => !existsSync(path.join(target, rel))));
}

const stateFile = (target) => path.join(must('git', ['-C', target, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim(), 'harness-install', 'state.json');

export function readState(target) {
  const file = stateFile(target);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { owned: {}, merged: {}, seeds: [] };
}

// Tracked with the project: a colleague's clone has no .git/harness-install, and without the hashes
// every file of the previous version would look changed by hand. The name is kept too, because the
// folder of a clone may have another one. No date: installing twice must change nothing.
export const INSTALLED = 'harness/installed.json';

function readTracked(target) {
  try {
    return JSON.parse(readFileSync(path.join(target, INSTALLED), 'utf8'));
  } catch {
    return {};
  }
}

export const trackedText = (version, project, owned) => `${JSON.stringify({ version, project, owned }, null, 1)}\n`;

/** The state an installation starts from: of this clone, or of who installed the harness first. */
export function installState(target) {
  const state = readState(target);
  const { version, owned } = readTracked(target);
  return state.version || !version || !owned ? state : { ...state, owned };
}

/** Name and slug given at the first installation; the folder decides only then. */
export function projectOf(target) {
  const { project } = readTracked(target);
  if (typeof project?.name === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(project.slug ?? '')) return { name: project.name, slug: project.slug };
  const name = path.basename(target);
  try {
    // Installed before 4.2.
    const { project: slug } = JSON.parse(readFileSync(path.join(target, 'harness/manifest.json'), 'utf8'));
    if (/^[a-z0-9][a-z0-9-]*$/.test(slug ?? '')) return { name: slug === slugOf(name) ? name : slug, slug };
  } catch {
    // Never installed here.
  }
  return { name, slug: slugOf(name) };
}

export function writeState(target, state) {
  const file = stateFile(target);
  mkdirSync(path.dirname(file), { recursive: true });
  // It keeps the previous text of merged files, which may hold private settings.
  writeFileSync(file, `${JSON.stringify(state, null, 1)}\n`, { mode: 0o600 });
}

export const backupDir = (target, stamp) => path.join(path.dirname(stateFile(target)), 'backup', stamp);

export function dropState(target) {
  rmSync(stateFile(target), { force: true });
}

/** Files in the project that differ both from the new content and from what we last installed. */
export function conflicts(target, owned, state) {
  const found = [];
  for (const [rel, { data }] of owned) {
    const file = path.join(target, rel);
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    if (!lstatSync(file).isFile()) found.push(rel);
    else {
      const hash = sha256(readFileSync(file));
      if (hash !== sha256(data) && hash !== state.owned[rel]) found.push(rel);
    }
  }
  return found;
}

export function write(target, rel, data, mode = 0o644) {
  const file = path.join(target, rel);
  // A linked directory would send the files outside the project.
  for (let dir = path.dirname(rel); dir !== '.'; dir = path.dirname(dir)) {
    if (lstatSync(path.join(target, dir), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Stop(`${dir} e' un collegamento: non scrivo attraverso un link`);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  chmodSync(file, mode);
}
