import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  INSTALLED, MERGED, backupDir, conflicts, downgrade, dropState, ignoredFiles, installState, installedProject, keepOriginals, knownFiles, knownHashes, linkedDir, mergeContext, mergedFiles, obstacles, ownedFiles, projectOf, readText, seedFiles, trackedText, untouched,
  userTexts, write, writeState,
} from './files.mjs';
import { beforeText, sameText } from './merge.mjs';
import { fetchSkills } from './skills.mjs';
import { fetchTools, graphifyCommand, installPlugins, linkTools, platform, prerequisites } from './tools.mjs';
import { PACKAGE_ROOT, STORE, Stop, must, run, runAsync, sha256, step } from './util.mjs';

const loadLock = () => JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'lock.json'), 'utf8'));
const { version: VERSION } = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));

export function resolveTarget(dir) {
  const top = run('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
  if (!top.ok) throw new Stop(`${path.resolve(dir)} non e' un repository Git. Crealo con: git init`);
  const target = realpathSync(top.out.trim());
  if (target === realpathSync(PACKAGE_ROOT)) throw new Stop('questo e\' il repository di eic-harness: indica la cartella del tuo progetto');
  if (!run('git', ['-C', target, 'rev-parse', '--verify', 'HEAD']).ok) throw new Stop('il repository non ha commit: i grafi partono da un commit. Fai il primo commit e rilancia.');
  return target;
}

/** Hooks and records are shared by all the worktrees of a clone: only the main one changes them. */
function mainCheckout(target, action) {
  const [own, common] = [['--absolute-git-dir'], ['--path-format=absolute', '--git-common-dir']].map((args) => path.resolve(must('git', ['-C', target, 'rev-parse', ...args]).trim()));
  if (own !== common) throw new Stop(`questo e' un worktree collegato: ${action} dal checkout principale`);
}

// Written by the programs of the harness, ignored by Git while it is installed.
const GENERATED = ['graphify-out', '.code-review-graph', '.atl', '.harness-look'];
const OURS = [
  /^graphify-out\/(graph\.json|manifest\.json|\.graphify_[a-z_]+(\.json)?|cache\/(last_query_stamp|stat-index\.json|ast\/([\w.-]+\/)*[0-9a-f]+\.json))$/,
  /^\.code-review-graph\/(\.gitignore|graph\.db(-(wal|shm|journal))?|harness-built-commit|write\.lock)$/,
  /^\.atl\/(skill-registry\.md|\.skill-registry\.cache\.json)$/,
];
/** A file in a generated folder that our programs did not write, or the folder itself when it is a link. */
function foreign(target, name) {
  if (lstatSync(path.join(target, name)).isSymbolicLink()) return name;
  return readdirSync(path.join(target, name), { withFileTypes: true, recursive: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(target, path.join(entry.parentPath ?? entry.path, entry.name)))
    .find((rel) => !OURS.some((known) => known.test(rel)));
}
const exists = (file) => Boolean(lstatSync(file, { throwIfNoEntry: false }));

async function stagedSkills(lock) {
  const patches = path.join(PACKAGE_ROOT, 'patches');
  const key = sha256(JSON.stringify(lock.skills) + VERSION).slice(0, 16);
  const ready = path.join(STORE, `skills-${key}`);
  if (!existsSync(ready)) {
    mkdirSync(STORE, { recursive: true });
    const tmp = path.join(STORE, `.skills-${process.pid}`);
    try {
      await fetchSkills(lock.skills, tmp, { patches });
      renameSync(tmp, ready);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  step('skill di terzi', `${lock.skills.length} al commit fissato, dai repository degli autori`);
  return ready;
}

/** Links are apart: their content may be the right one, but written through they would change another file. */
export function clashText(clash, links) {
  const list = (items) => `${items.slice(0, 20).map((rel) => `- ${rel}`).join('\n')}${items.length > 20 ? '\n- ...' : ''}`;
  const files = clash.filter((rel) => !links.includes(rel));
  return [
    files.length && `${files.length} file del progetto sono diversi da quelli del pacchetto. Nessun file scritto.\n${list(files)}\nCon --force li sostituisco e ne tengo una copia in .git/harness-install/backup/.`,
    links.length && `${links.length} file del progetto ${links.length === 1 ? "e' un collegamento" : 'sono collegamenti'} a un altro file, ma qui serve un testo proprio. Nessun file scritto.\n${list(links)}\nCon --force diventa un file con lo stesso testo piu' la parte dell'harness; il file a cui punta conserva il suo. La disinstallazione rimette il collegamento.`,
  ].filter(Boolean).join('\n');
}

export async function install(dir, { force = false, dryRun = false } = {}) {
  platform();
  const lock = loadLock();
  const target = resolveTarget(dir);
  mainCheckout(target, 'installa');
  const project = projectOf(target);
  console.log(`eic-harness ${VERSION} in ${target}`);

  const newer = downgrade(target, VERSION);
  if (newer && !force) throw new Stop(`il progetto ha eic-harness ${newer}, questo pacchetto e' ${VERSION}: lo riporterebbe indietro. Nessun file scritto.\nAggiorna il pacchetto, oppure usa --force se vuoi davvero tornare alla versione vecchia.`);

  const plan = prerequisites(lock);
  if (dryRun) for (const [command, args] of plan) console.log(`  installerei: ${command} ${args.join(' ')}`);
  else {
    for (const [command, args] of plan) {
      console.log(`  ${command} ${args.join(' ')}`);
      must(command, args);
    }
    step('prerequisiti');
  }

  // Everything is downloaded and every conflict known before the first write in the project.
  const skillsDir = await stagedSkills(lock);
  const owned = ownedFiles(skillsDir, project);
  const state = installState(target);
  const blocked = obstacles(target, [...owned.keys(), ...MERGED, INSTALLED]);
  if (blocked.length) throw new Stop(`il progetto va sistemato prima di installare. Nessun file scritto.\n${blocked.map((line) => `- ${line}`).join('\n')}`);
  const merged = mergedFiles(target, project, state);
  const seeds = seedFiles(target);
  // Written through a link, a merged file would change another one, perhaps outside the project.
  const links = [...merged.keys(), ...seeds.keys()].filter((rel) => lstatSync(path.join(target, rel), { throwIfNoEntry: false })?.isSymbolicLink());
  const clash = [...conflicts(target, owned, state), ...links];
  if (dryRun) {
    console.log(`  scriverei ${owned.size} file, unirei ${[...merged.keys()].join(', ') || 'nessuno'}, creerei ${[...seeds.keys()].join(', ') || 'nessuno'}`);
    console.log(clash.length ? `  conflitti:\n${clash.map((rel) => `  - ${rel}${links.includes(rel) ? ' (collegamento)' : ''}`).join('\n')}` : '  nessun conflitto');
    return clash.length ? 1 : 0;
  }
  if (clash.length && !force) {
    throw new Stop(clashText(clash, links));
  }
  const bins = await fetchTools(lock);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const next = {
    version: VERSION,
    owned: Object.fromEntries([...owned].map(([rel, { data }]) => [rel, sha256(data)])),
    merged: userTexts(target, project, state, [...knownFiles(state), ...owned.keys()]),
    seeds: [...new Set([...state.seeds, ...seeds.keys()])],
    // Files of the user, not older ones of ours: uninstalling puts them back.
    replaced: { ...state.replaced, ...keepOriginals(target, owned, state, stamp), ...Object.fromEntries(clash.filter((rel) => !knownHashes(state, rel).length || (state.replaced?.[rel] && !exists(path.join(backupDir(target), state.replaced[rel])))).map((rel) => [rel, `${stamp}/${rel}`])) },
    made: state.version ? state.made : GENERATED.filter((dir) => !exists(path.join(target, dir))),
  };
  // Recorded before writing: an interrupted run stays removable and can be repeated.
  writeState(target, { ...next, previous: Object.fromEntries(knownFiles(state).map((rel) => [rel, knownHashes(state, rel)])) });
  if (clash.length) {
    const backup = backupDir(target, stamp);
    for (const rel of clash) {
      mkdirSync(path.dirname(path.join(backup, rel)), { recursive: true });
      renameSync(path.join(target, rel), path.join(backup, rel));
    }
    step('copia dei file sostituiti', backup);
  }
  for (const [rel, { data, mode }] of owned) write(target, rel, data, mode);
  for (const [rel, text] of [...merged, ...seeds]) write(target, rel, text);
  const dropped = [];
  for (const rel of knownFiles(state)) {
    const file = path.join(target, rel);
    if (owned.has(rel) || !existsSync(file)) continue;
    if (linkedDir(target, rel) || !untouched(file, knownHashes(state, rel))) {
      dropped.push(rel);
      continue;
    }
    rmSync(file);
    // An empty folder of a dropped skill would look like a broken skill.
    for (let d = path.dirname(rel); d !== '.' && !readdirSync(path.join(target, d)).length; d = path.dirname(d)) rmdirSync(path.join(target, d));
  }
  if (dropped.length) console.log(`! non fanno piu' parte dell'harness, ma li hai modificati: restano\n${dropped.map((rel) => `- ${rel}`).join('\n')}`);
  // Last: until here the project still says which files of the previous version it may hold.
  write(target, INSTALLED, trackedText(VERSION, project, next.owned));
  writeState(target, next);
  dropNotebook(target);
  const ignored = ignoredFiles(target, [...owned.keys()]);
  if (ignored.length) console.log(`! Git ignora ${ignored.length} file dell'harness (${ignored.slice(0, 3).join(', ')}): non entrano nei commit, e chi clona il progetto o apre un worktree non li ha. Togli la riga che li copre da .gitignore.`);
  step('file del progetto', `${owned.size} dell'harness, ${merged.size} uniti ai tuoi, ${seeds.size} iniziali`);

  linkTools(target, bins);
  step('comando graphify', graphifyCommand(target));
  installPlugins(target, lock.plugins);
  // The first npx run downloads the package: done here, or the first session would time out on it.
  const context7 = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'templates/mcp.json'), 'utf8')).mcpServers.context7.args;
  must('npx', [...context7.slice(0, context7.indexOf('--')), '--', 'node', '--version'], { cwd: target });
  step('Context7', context7.find((arg) => arg.startsWith('--package=')).slice(10));

  must(bins['gentle-ai'], ['review', 'mode', 'disable', '--scope', 'clone', '--cwd', target], { cwd: target });
  must(bins['gentle-ai'], ['skill-registry', 'refresh', '--force'], { cwd: target });
  step('Gentle-AI', 'registro delle skill aggiornato, secondo giudice spento');

  const refresh = path.join(target, 'harness/refresh-graphs.sh');
  must(refresh, ['--install-hooks'], { cwd: target });
  must(refresh, [], { cwd: target });
  step('grafi del codice e hook Git');

  const missing = lock.unavailable.map((item) => item.name);
  if (missing.length) console.log(`! non installate, il repository dell'autore non e' piu' pubblico: ${missing.join(', ')}`);
  return doctor(target);
}

/** Runs the installed harness for real. 0 ready, 1 broken, 2 only a login is missing. */
export async function doctor(dir) {
  const target = resolveTarget(dir);
  if (!existsSync(path.join(target, 'harness/doctor.mjs'))) throw new Stop('harness non installato in questo progetto');
  console.log('Verifica (avvia davvero MCP, grafi e test)...');
  let broken = false;
  const check = async (label, args) => {
    const result = await runAsync(process.execPath, args, { cwd: target, env: { ...process.env, HARNESS_VERIFY_CHILD: '' } });
    if (result.ok) step(label);
    else {
      broken = true;
      const lines = result.out.trim().split('\n').filter((line) => /^not ok|ROSSO|^- |rror|expected|actual/.test(line));
      console.log(`✗ ${label}\n${(lines.length ? lines : [result.out.slice(-600)]).slice(0, 25).join('\n')}`);
    }
    return result;
  };
  const [health] = await Promise.all([
    check("salute dell'harness", ['harness/doctor.mjs']),
    check('Engram, Context7, Graphify, code-review-graph, Gentle-AI', ['--test', '--test-reporter=tap', 'harness/runtime.test.mjs']),
  ]);
  for (const line of health.out.split('\n').filter((l) => /^(WARN|ENV)/.test(l))) console.log(`  ${line}`);

  const logins = [];
  // Bounded: a program that does not answer is reported as a missing login, never waited for.
  const limit = { cwd: target, timeout: 60_000, killSignal: 'SIGKILL' };
  if (!/"loggedIn":\s*true/.test(run('claude', ['auth', 'status'], limit).out)) logins.push('claude auth login');
  if (!run('codex', ['login', 'status'], limit).ok) logins.push('codex login');
  if (broken) {
    console.log('\nNON PRONTO: correggi le voci ✗ e rilancia eic-harness doctor.');
    return 1;
  }
  if (logins.length) {
    console.log(`\nINSTALLATO, ma non ancora pronto: manca l'accesso. Esegui:\n${logins.map((line) => `  ${line}`).join('\n')}`);
    return 2;
  }
  console.log('\nPRONTO. Committa i file nuovi, poi apri claude nella cartella del progetto e accetta la richiesta di fiducia: senza, i permessi del progetto restano ignorati.');
  if (!JSON.parse(readFileSync(path.join(target, 'harness.config.json'), 'utf8')).configured) console.log('Alla prima richiesta ti chiedera\' che cosa costruisci e se hai un design system: se non lo hai lo crea lui.');
  return 0;
}

/** The notebook of versions before 4.5: ours if nobody wrote in it, otherwise it stays and we say so. */
export function dropNotebook(target) {
  const file = path.join(target, '.claude/napkin.md');
  if (!existsSync(file)) return;
  if (readFileSync(file, 'utf8') === '# Napkin Runbook\n') rmSync(file);
  else step('vecchio taccuino', "resta in .claude/napkin.md, ma l'harness non lo legge più: sposta le note utili nelle regole del progetto");
}

const HOOK_MARK = '# installed by harness/refresh-graphs.sh';
const HOOKS = ['post-commit', 'post-merge', 'post-checkout', 'pre-commit'];
// The lines refresh-graphs.sh writes: what is left in the hook was added by the user.
const HOOK_LINE = /^# installed by harness\/|^# post-checkout: only branch|^\[ "\$\{0##\*\/\}" = post-checkout \]|^\[ -[fx] "\$root\/harness\/|"commit-gate: node not found|^exec node "\$root\/harness\/commit-gate|^"\$root\/harness\/refresh-graphs\.sh"/;

function removeHooks(target) {
  const git = (...args) => must('git', ['-C', target, 'rev-parse', '--path-format=absolute', ...args]).trim();
  const hooks = git('--git-path', 'hooks');
  const notes = [];
  if (!existsSync(hooks)) return notes;
  const within = [target, git('--git-common-dir')].some((dir) => !path.relative(realpathSync(dir), realpathSync(hooks)).startsWith('..'));
  // Husky keeps the hooks of the user one folder above its own.
  const files = HOOKS.flatMap((name) => [path.join(hooks, name), ...(path.basename(hooks) === '_' ? [path.join(hooks, '..', name)] : [])]).filter((file) => existsSync(file));
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes(HOOK_MARK)) {
      if (/harness\/(run commit-gate|refresh-graphs\.sh)/.test(text)) notes.push(`${file}: togli la riga che chiama l'harness, o il comando Git fallisce`);
    } else if (!within) notes.push(`${file}: e' fuori dal progetto, non lo tocco. Senza l'harness non fa nulla`);
    else {
      const left = text.split('\n').filter((line) => !HOOK_LINE.test(line));
      if (left.every((line) => !line.trim() || /^(#!.*|root="\$\(git rev-parse.*|exit 0)$/.test(line))) rmSync(file);
      else {
        writeFileSync(file, left.join('\n'));
        notes.push(`${file}: restano le tue righe`);
      }
    }
  }
  return notes;
}

/** The skills harness/profiles.mjs switched off in the settings of this clone. */
function restoreSkills(target) {
  const record = path.join(must('git', ['-C', target, 'rev-parse', '--absolute-git-dir']).trim(), 'harness-profile-skills.json');
  const rel = '.claude/settings.local.json';
  const file = path.join(target, rel);
  if (!existsSync(record)) return;
  try {
    const names = JSON.parse(readFileSync(record, 'utf8'));
    if (!linkedDir(target, rel) && lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      const { skillOverrides = {}, ...settings } = JSON.parse(readFileSync(file, 'utf8'));
      const left = Object.fromEntries(Object.entries(skillOverrides).filter(([name, value]) => !(names.includes(name) && value === 'off')));
      const next = { ...settings, ...(Object.keys(left).length && { skillOverrides: left }) };
      if (Object.keys(next).length) write(target, rel, `${JSON.stringify(next, null, 2)}\n`);
      else rmSync(file);
    }
    rmSync(record);
  } catch {
    console.log(`! ${rel} non si legge: se vuoi riaccendere le skill, togli tu le voci «off» di skillOverrides`);
  }
}

export function uninstall(dir) {
  const target = resolveTarget(dir);
  mainCheckout(target, 'disinstalla');
  const state = installState(target);
  if (!state.version) throw new Stop('nessuna installazione registrata in questo clone');
  const kept = [];
  const cleaned = [];
  const dirs = new Set(['harness']);
  const remove = (rel) => {
    rmSync(path.join(target, rel));
    for (let d = path.dirname(rel); d !== '.'; d = path.dirname(d)) dirs.add(d);
  };
  const files = knownFiles(state);
  // Before the files of the harness go: the name of the project is in one of them.
  const context = mergeContext(target, installedProject(target), files);
  for (const rel of files) {
    const file = path.join(target, rel);
    if (!existsSync(file)) continue;
    if (!linkedDir(target, rel) && untouched(file, knownHashes(state, rel))) remove(rel);
    else kept.push(rel);
  }
  for (const rel of MERGED) {
    if (!existsSync(path.join(target, rel))) continue;
    try {
      const now = readText(target, rel);
      const recorded = state.merged[rel]?.before;
      const before = beforeText(rel, now, recorded, context);
      const asBefore = recorded !== undefined && sameText(rel, before, recorded);
      if (asBefore && state.replaced?.[rel]) remove(rel);
      else if (before === null || (!before && !asBefore)) remove(rel);
      else if (before !== now) {
        write(target, rel, before);
      }
      // Named even when nothing had to come out: what stays may still count on the harness.
      if (before && (!asBefore || state.merged[rel]?.edited)) cleaned.push(before.includes('harness/.tools/bin/engram') ? `${rel} (il server engram che hai modificato resta, ma senza l'harness non parte)` : rel);
    } catch {
      // Not readable any more as what it was: nothing in it is touched.
      kept.push(rel);
    }
  }
  const hookNotes = removeHooks(target);
  restoreSkills(target);
  rmSync(path.join(target, INSTALLED), { force: true });
  if (!linkedDir(target, 'harness/.tools/bin')) rmSync(path.join(target, 'harness/.tools'), { recursive: true, force: true });
  for (const name of state.made ?? []) if (GENERATED.includes(name) && exists(path.join(target, name)) && !foreign(target, name)) rmSync(path.join(target, name), { recursive: true });
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(path.join(target, d));
    } catch {
      // Not empty: something in it belongs to the project.
    }
  }
  const restored = [];
  for (const [rel, copy] of Object.entries(state.replaced ?? {})) {
    const from = path.join(backupDir(target), copy);
    if (!exists(from) || exists(path.join(target, rel)) || obstacles(target, [rel]).length) continue;
    mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
    renameSync(from, path.join(target, rel));
    restored.push(rel);
  }
  dropState(target);
  step('harness rimosso');
  const list = (title, items) => items.length && console.log(`${title}\n${items.map((item) => `- ${item}`).join('\n')}`);
  list("Tenuti perche' modificati dopo l'installazione:", kept);
  list("Modificati dopo l'installazione: ho tolto solo le voci dell'harness, controllali:", cleaned);
  list("Rimessi al loro posto i tuoi file che c'erano prima dell'harness:", restored);
  list('Hook Git da guardare:', hookNotes);
  list("Generati dai programmi dell'harness, o gia' tuoi: se non ti servono cancellali:", GENERATED.filter((name) => exists(path.join(target, name))).map((name) => {
    const file = foreign(target, name);
    return file && file !== name ? `${name} (contiene ${file})` : name;
  }));
  if (existsSync(backupDir(target)) && readdirSync(backupDir(target), { withFileTypes: true, recursive: true }).some((entry) => !entry.isDirectory())) console.log(`Altre copie dei file sostituiti: ${backupDir(target)}`);
  console.log(`Restano: il tuo lavoro in docs/slices, le tue scelte in harness.config.json, i plugin e i programmi condivisi in ${STORE}.`);
  return 0;
}
