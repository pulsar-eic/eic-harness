// What goes into the project: whole files, merged files and seeds. Nothing is written before
// every conflict is known.
import { isUtf8 } from 'node:buffer';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeText, mergeServers, mergeSettings, mergeToml, printJson, putBlock, sameText } from './merge.mjs';
import { PACKAGE_ROOT, Stop, must, run, sha256 } from './util.mjs';

export { dropBlock, mergeJson, putBlock } from './merge.mjs';

const SOURCE_SLUG = '__PROJECT_SLUG__';
const SOURCE_NAME = '__PROJECT_NAME__';
const TEMPLATES = path.join(PACKAGE_ROOT, 'templates');
const template = (name) => readFileSync(path.join(TEMPLATES, name), 'utf8');

const IGNORES = {
  // .atl/ without a slash: Gentle-AI looks for this exact line, or adds its own outside our block.
  // napkin.md: dropped in 4.5, but a project may still have its private notes there.
  '.gitignore': ['/harness/.tools', '/.harness-look/', '/graphify-out', '/.code-review-graph/', '.atl/', '/.claude/napkin.md', '/.claude/settings.local.json', '/.claude/worktrees/'],
  // Graphs describe the project, not thousands of files shipped by skills.
  '.graphifyignore': ['.agents/', '.claude/', 'graphify-out/', '.code-review-graph/', '.harness-look/'],
  '.code-review-graphignore': ['.agents/**', '.claude/**', 'graphify-out/**', '.harness-look/**'],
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

/** The name goes in as a function, or `$&` in it would be expanded, and escaped where it sits in quotes. */
function named(rel, text, project) {
  const name = /\.(json|toml)$/.test(rel) ? JSON.stringify(project.name).slice(1, -1) : project.name;
  return text.replaceAll(SOURCE_SLUG, project.slug).replaceAll(SOURCE_NAME, () => name);
}

/** Whole files owned by the harness: Map of relative path to { data, mode }. */
export function ownedFiles(skillsDir, project) {
  const files = new Map();
  const payload = path.join(PACKAGE_ROOT, 'payload');
  const add = (root, prefix, rename) => {
    for (const rel of walk(root)) {
      const file = path.join(root, rel);
      let data = readFileSync(file);
      if (rename && /\.(md|json|toml|mjs)$/.test(rel) && !/NOTICE/.test(rel) && !/\.test\.mjs$/.test(rel)) {
        data = Buffer.from(named(rel, data.toString('utf8'), project));
      }
      files.set(prefix + rel, { data, mode: lstatSync(file).mode & 0o111 ? 0o755 : 0o644 });
    }
  };
  add(payload, '', true);
  add(path.join(skillsDir, 'codex'), '.agents/skills/', false);
  add(path.join(skillsDir, 'claude'), '.claude/skills/', false);
  return files;
}

const HTML = ['<!-- HARNESS:START -->', '<!-- HARNESS:END -->'];
// Written later by harness/run instructions, taken out with the rest.
const PROJECT_BLOCK = ['<!-- HARNESS:PROJECT:START -->', '<!-- HARNESS:PROJECT:END -->'];
const HASH = ['# HARNESS:START', '# HARNESS:END'];
const BLOCKS = { 'CLAUDE.md': HTML, 'AGENTS.md': HTML, ...Object.fromEntries(Object.keys(IGNORES).map((name) => [name, HASH])) };
const TEMPLATE_OF = { '.claude/settings.json': 'settings.json', '.mcp.json': 'mcp.json', '.codex/config.toml': 'codex.toml' };
export const MERGED = [...Object.keys(TEMPLATE_OF), ...Object.keys(BLOCKS)];

const pinOf = (text) => /@upstash\/context7-mcp@([\w.-]+)/.exec(text)[1];
export const CONTEXT7 = pinOf(template('mcp.json'));
// Versions up to 4.6.1 did not record the version they wrote: it was always this one.
const UNRECORDED = '4.9.15';

/** Our part of the merged files, now and as last written here. */
export function mergeContext(target, project, scripts = []) {
  const old = readTracked(target).context7 ?? UNRECORDED;
  const ours = Object.fromEntries(MERGED.map((rel) => [rel, IGNORES[rel]?.join('\n') ?? named(rel, template(TEMPLATE_OF[rel] ?? rel), project)]));
  return {
    ours,
    old: Object.fromEntries(MERGED.map((rel) => [rel, ours[rel].replaceAll(`context7-mcp@${CONTEXT7}`, `context7-mcp@${old}`)])),
    blocks: Object.fromEntries(Object.keys(BLOCKS).map((rel) => [rel, [BLOCKS[rel], PROJECT_BLOCK]])),
    scripts: new Set(scripts),
  };
}

export function readText(target, rel) {
  const file = path.join(target, rel);
  if (!existsSync(file)) return null;
  const data = readFileSync(file);
  // Read as text and written back, its accents would be lost for good.
  if (!isUtf8(data)) throw new Stop(`${rel} non e' in UTF-8: riscriverlo rovinerebbe le lettere accentate. Convertilo in UTF-8 e rilancia.`);
  return data.toString('utf8');
}

/** Merged files: Map of relative path to the new text. */
export function mergedFiles(target, project, state = { merged: {} }) {
  const files = new Map();
  const context = mergeContext(target, project);
  for (const rel of MERGED) {
    const before = readText(target, rel);
    const [ours, old] = [context.ours[rel], context.old[rel]];
    if (rel.endsWith('.json')) {
      const parse = (text) => {
        try {
          return JSON.parse(text);
        } catch (error) {
          throw new Stop(`${rel} del progetto non e' JSON valido: ${error.message}. Correggilo e rilancia.`);
        }
      };
      const mine = before === null ? {} : parse(before);
      const theirs = () => JSON.parse(beforeText(rel, before, state.merged[rel]?.before, context) || '{}');
      const merged = rel === '.mcp.json' ? mergeServers(mine, JSON.parse(ours), JSON.parse(old), theirs()) : mergeSettings(mine, JSON.parse(ours));
      if (before === null || JSON.stringify(merged) !== JSON.stringify(mine)) files.set(rel, printJson(merged, before));
    } else {
      const after = !BLOCKS[rel] ? (before === null ? ours : mergeToml(before, ours, old)) : putBlock(before ?? '', ours, BLOCKS[rel]);
      if (after !== before) files.set(rel, after);
    }
  }
  return files;
}

/** The user's own text of every merged file, recorded at each installation: they write there too, and
 * `edited` remembers it, or after an update uninstall would no longer name the file. */
export function userTexts(target, project, state, scripts) {
  const context = mergeContext(target, project, scripts);
  return Object.fromEntries(MERGED.map((rel) => {
    const recorded = state.merged[rel];
    const before = beforeText(rel, readText(target, rel), recorded?.before, context);
    return [rel, { before, ...((recorded?.edited || (recorded && !sameText(rel, before, recorded.before))) && { edited: true }) }];
  }));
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

export const trackedText = (version, project, owned) => `${JSON.stringify({ version, project, context7: CONTEXT7, owned }, null, 1)}\n`;

/**
 * The state an installation starts from. `tracked` is what the project itself says was installed: newer
 * than this clone's own state after a pull of a colleague's update, and all there is in a fresh clone.
 */
export function installState(target) {
  const { version, owned } = readTracked(target);
  return { ...readState(target), tracked: (version && owned) || {} };
}

/** Every content we may have written at this path. `previous`: until an update ends, both old and new. */
export const knownHashes = (state, rel) => [state.previous?.[rel], state.owned[rel], state.tracked?.[rel]].flat().filter(Boolean);
export const knownFiles = (state) => [...new Set([state.previous, state.owned, state.tracked].flatMap((map) => Object.keys(map ?? {})))];

/** The file is as we wrote it, line endings apart: Git may rewrite those in a clone. */
export function untouched(file, hashes) {
  const data = readFileSync(file);
  return hashes.includes(sha256(data)) || hashes.includes(sha256(Buffer.from(data.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')));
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

/** At uninstall, without the record, the slug is the one we wrote for Engram: the folder may have been renamed. */
export function installedProject(target) {
  const project = projectOf(target);
  if (readTracked(target).project || existsSync(path.join(target, 'harness/manifest.json'))) return project;
  try {
    const { args } = JSON.parse(readFileSync(path.join(target, '.mcp.json'), 'utf8')).mcpServers.engram;
    const slug = args[args.indexOf('--project') + 1];
    return /^[a-z0-9][a-z0-9-]*$/.test(slug) ? { ...project, slug } : project;
  } catch {
    return project;
  }
}

export function writeState(target, state) {
  const file = stateFile(target);
  mkdirSync(path.dirname(file), { recursive: true });
  // It keeps the previous text of merged files, which may hold private settings.
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 1)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

export const backupDir = (target, stamp = '') => path.join(path.dirname(stateFile(target)), 'backup', stamp);

export function dropState(target) {
  rmSync(stateFile(target), { force: true });
}

/** Files in the project that differ both from the new content and from what we last installed. */
export function conflicts(target, owned, state) {
  const found = [];
  for (const [rel, { data }] of owned) {
    const file = path.join(target, rel);
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    if (!lstatSync(file).isFile() || !untouched(file, [sha256(data), ...knownHashes(state, rel)])) found.push(rel);
  }
  return found;
}

/**
 * Files of the user that are already equal to ours: nothing to ask, but they were there first. A copy is
 * kept as for the replaced ones, and the uninstall puts it back.
 */
export function keepOriginals(target, owned, state, stamp) {
  const same = [...owned].filter(([rel, { data }]) => {
    const file = path.join(target, rel);
    return !knownHashes(state, rel).length && lstatSync(file, { throwIfNoEntry: false })?.isFile() && untouched(file, [sha256(data)]);
  });
  return Object.fromEntries(same.map(([rel]) => {
    const copy = path.join(backupDir(target, stamp), rel);
    mkdirSync(path.dirname(copy), { recursive: true });
    copyFileSync(path.join(target, rel), copy);
    return [rel, `${stamp}/${rel}`];
  }));
}

/** The version in the project when it is newer than this package. */
export function downgrade(target, version) {
  const installed = readTracked(target).version ?? readState(target).version;
  const numbers = (text) => String(text).split(/[.-]/, 3).map((part) => Number.parseInt(part, 10) || 0);
  const [now, ours] = [numbers(installed), numbers(version)];
  const at = now.findIndex((part, i) => part !== ours[i]);
  return at >= 0 && now[at] > ours[at] ? installed : undefined;
}

/** The files Git leaves out of every commit: a colleague, a worktree or the CI would not get them. */
export const ignoredFiles = (target, rels) =>
  rels.length ? run('git', ['-C', target, 'check-ignore', '-z', '--stdin'], { input: rels.join('\0') }).out.split('\0').filter((rel) => rels.includes(rel)) : [];

/** The first folder of the path that is a link: beyond it the files are not the project's. */
export function linkedDir(target, rel) {
  const parts = path.dirname(rel).split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/')).find((dir) => dir !== '.' && lstatSync(path.join(target, dir), { throwIfNoEntry: false })?.isSymbolicLink());
}

/** What stops the installation whatever the option, one line each; known before the first write. */
export function obstacles(target, rels) {
  const found = new Set();
  const kind = (rel) => lstatSync(path.join(target, rel), { throwIfNoEntry: false });
  for (const rel of rels) {
    const linked = linkedDir(target, rel);
    if (linked) found.add(`${linked} e' un collegamento: non scrivo attraverso un link`);
    else {
      const parts = rel.split('/');
      const file = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')).find((dir) => kind(dir) && !kind(dir).isDirectory());
      if (file) found.add(`${file} e' un file: qui serve una cartella`);
      else if (MERGED.includes(rel) && kind(rel)?.isDirectory()) found.add(`${rel} e' una cartella: qui serve un file`);
    }
  }
  return [...found];
}

/** Without a mode, an existing file keeps its own: a private one stays private. */
export function write(target, rel, data, mode) {
  const file = path.join(target, rel);
  // A linked directory would send the files outside the project.
  const linked = linkedDir(target, rel);
  if (linked) throw new Stop(`${linked} e' un collegamento: non scrivo attraverso un link`);
  const created = !existsSync(file);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  if (mode || created) chmodSync(file, mode ?? 0o644);
}
