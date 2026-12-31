import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import {
  BLOCKS, INSTALLED, PROJECT_BLOCK, backupDir, conflicts, dropBlock, dropState, installState, mergedFiles, ownedFiles, projectOf, readState, seedFiles, trackedText, write, writeState,
} from './files.mjs';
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

export async function install(dir, { force = false, dryRun = false } = {}) {
  platform();
  const lock = loadLock();
  const target = resolveTarget(dir);
  if (path.resolve(must('git', ['-C', target, 'rev-parse', '--absolute-git-dir']).trim()) !== path.resolve(must('git', ['-C', target, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim())) {
    throw new Stop('questo e\' un worktree collegato: installa dal checkout principale');
  }
  const project = projectOf(target);
  console.log(`eic-harness ${VERSION} in ${target}`);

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
  const merged = mergedFiles(target, project);
  const seeds = seedFiles(target);
  const clash = conflicts(target, owned, state);
  if (dryRun) {
    console.log(`  scriverei ${owned.size} file, unirei ${[...merged.keys()].join(', ') || 'nessuno'}, creerei ${[...seeds.keys()].join(', ') || 'nessuno'}`);
    console.log(clash.length ? `  conflitti:\n${clash.map((rel) => `  - ${rel}`).join('\n')}` : '  nessun conflitto');
    return clash.length ? 1 : 0;
  }
  if (clash.length && !force) {
    const shown = clash.slice(0, 20).map((rel) => `- ${rel}`).join('\n');
    throw new Stop(`${clash.length} file del progetto sono diversi da quelli del pacchetto. Nessun file scritto.\n${shown}${clash.length > 20 ? '\n- ...' : ''}\nCon --force li sostituisco e ne tengo una copia in .git/harness-install/backup/.`);
  }
  const bins = await fetchTools(lock);

  if (clash.length) {
    const backup = backupDir(target, new Date().toISOString().replace(/[:.]/g, '-'));
    for (const rel of clash) {
      mkdirSync(path.dirname(path.join(backup, rel)), { recursive: true });
      renameSync(path.join(target, rel), path.join(backup, rel));
    }
    step('copia dei file sostituiti', backup);
  }
  const next = { version: VERSION, owned: {}, merged: { ...state.merged }, seeds: [...new Set([...state.seeds, ...seeds.keys()])] };
  for (const [rel] of merged) {
    if (!(rel in next.merged)) next.merged[rel] = { before: existsSync(path.join(target, rel)) ? readFileSync(path.join(target, rel), 'utf8') : null };
  }
  for (const [rel, { data }] of owned) next.owned[rel] = sha256(data);
  // Recorded before writing: an interrupted run stays removable and can be repeated.
  writeState(target, { ...next, owned: { ...state.owned, ...next.owned } });
  for (const [rel, { data, mode }] of owned) write(target, rel, data, mode);
  for (const [rel, text] of [...merged, ...seeds]) write(target, rel, text);
  write(target, INSTALLED, trackedText(VERSION, project, next.owned));
  for (const rel of Object.keys(state.owned)) {
    const file = path.join(target, rel);
    if (owned.has(rel) || !existsSync(file) || sha256(readFileSync(file)) !== state.owned[rel]) continue;
    rmSync(file);
    // An empty folder of a dropped skill would look like a broken skill.
    for (let d = path.dirname(rel); d !== '.' && !readdirSync(path.join(target, d)).length; d = path.dirname(d)) rmdirSync(path.join(target, d));
  }
  dropNotebook(target);
  step('file del progetto', `${owned.size} dell'harness, ${merged.size} uniti ai tuoi, ${seeds.size} iniziali`);

  linkTools(target, bins);
  step('comando graphify', graphifyCommand(target));
  installPlugins(target, lock.plugins);
  // The first npx run downloads the package: done here, or the first session would time out on it.
  const context7 = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'templates/mcp.json'), 'utf8')).mcpServers.context7.args;
  must('npx', [...context7.slice(0, context7.indexOf('--')), '--', 'node', '--version'], { cwd: target });
  step('Context7', context7.find((arg) => arg.startsWith('--package=')).slice(10));
  // `claude plugin install` rewrites settings.json: record what the project looks like now.
  for (const rel of Object.keys(next.merged)) next.merged[rel].hash = existsSync(path.join(target, rel)) ? sha256(readFileSync(path.join(target, rel))) : null;
  writeState(target, next);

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

export function uninstall(dir) {
  const target = resolveTarget(dir);
  const state = readState(target);
  if (!state.version) throw new Stop('nessuna installazione registrata in questo clone');
  const kept = [];
  const dirs = new Set();
  const remove = (rel) => {
    rmSync(path.join(target, rel));
    for (let d = path.dirname(rel); d !== '.'; d = path.dirname(d)) dirs.add(d);
  };
  for (const [rel, hash] of Object.entries(state.owned)) {
    const file = path.join(target, rel);
    if (!existsSync(file)) continue;
    if (sha256(readFileSync(file)) === hash) remove(rel);
    else kept.push(rel);
  }
  for (const [rel, { before, hash }] of Object.entries(state.merged)) {
    const file = path.join(target, rel);
    if (!existsSync(file)) continue;
    const now = readFileSync(file, 'utf8');
    if (sha256(now) === hash) {
      if (before === null) remove(rel);
      else write(target, rel, before);
    } else if (BLOCKS[rel]) {
      const left = dropBlock(dropBlock(now, BLOCKS[rel]), PROJECT_BLOCK);
      // Nothing of the user in a file that we created: it goes away.
      if (before === null && !left.trim()) remove(rel);
      else write(target, rel, left);
    }
    else kept.push(rel);
  }
  const hooks = must('git', ['-C', target, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks']).trim();
  for (const name of ['post-commit', 'post-merge', 'post-checkout', 'pre-commit']) {
    const file = path.join(hooks, name);
    if (existsSync(file) && readFileSync(file, 'utf8').includes('# installed by harness/refresh-graphs.sh')) rmSync(file);
  }
  rmSync(path.join(target, INSTALLED), { force: true });
  rmSync(path.join(target, 'harness/.tools'), { recursive: true, force: true });
  dirs.add('harness');
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(path.join(target, d));
    } catch {
      // Not empty: something in it belongs to the project.
    }
  }
  dropState(target);
  step('harness rimosso');
  if (kept.length) console.log(`Tenuti perche' modificati dopo l'installazione:\n${kept.map((rel) => `- ${rel}`).join('\n')}`);
  console.log(`Restano: il tuo lavoro in docs/slices, le tue scelte in harness.config.json, i plugin e i programmi condivisi in ${STORE}.`);
  return 0;
}
