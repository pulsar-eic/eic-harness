// harness/run propose try: does a change of the instructions really change the work? The same case
// runs with and without it, several times, in throwaway copies of the project. Editing instructions
// without running them made agents worse in the Harness² paper (arXiv 2610.14224, figure 7).
//
// A case is a prompt with checks on the answer (`expect`) or a small real job: `files` the agent
// finds, and `check`, a command with files of its own that the agent never sees.
import { spawnSync } from 'node:child_process';
import { constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

import { CONFIG_PATHS, runCase } from './evals.mjs';
import { superviseSync, WORK_FILE } from './supervise.mjs';
import { unsafe } from './unsafe-text.mjs';

export const MIN_RUNS = 3;
export const MAX_RUNS = 10;
const CHECK_TIMEOUT_MS = 2 * 60 * 1000;
// A large project takes its time to be cloned.
const STOP_MS = 30_000;
// In every copy: without it a folder is of somebody else, whatever its name.
const SIGN = '.harness-trial';

/** The smallest difference that chance alone gives at most 11 times in 100, at its luckiest (one in two). */
export function margin(runs) {
  // Two arms of n fair coins: P(difference >= d) is the tail of Binomial(2n, 1/2) from n + d.
  const total = 2 * runs;
  let tail = 0;
  let ways = 1;
  for (let k = total; k > runs; k -= 1) {
    tail += ways / 2 ** total;
    if (tail > 0.11) return k - runs + 1;
    ways = (ways * k) / (total - k + 1);
  }
  return 1;
}

export function judgeTrial(before, after, runs) {
  const needed = margin(runs);
  if (after - before >= needed) return 'migliora';
  if (before - after >= needed) return 'peggiora';
  return before === runs ? 'non serve' : 'non dimostrata';
}

// What an improvement may touch, and how long that file may become: text that is always in context
// has a price in every session, so a full file asks for a merge instead of growing.
export const TARGETS = [
  { match: /^(?:CLAUDE|AGENTS)\.md$/, limit: 14000 },
  { match: /^\.claude\/rules\/[a-z0-9-]+\.md$/, limit: 3000 },
  { match: /^\.(?:claude|agents)\/skills\/[a-z0-9-]+\/(?:SKILL|references\/[a-z0-9-]+)\.md$/, limit: 24000 },
  { match: /^docs\/(?:project|harness)\/[A-Za-z0-9-]+\.md$/, limit: 24000 },
];
const COPIED = [...CONFIG_PATHS, 'docs/project/', 'docs/harness/'];
// Dependencies are not instructions, and a secret has no business where an agent works.
const LEFT_OUT = /^(?:\.git|node_modules|\.?venv|__pycache__|\.env(?:\.(?!example$).+)?|id_(?:rsa|dsa|ecdsa|ed25519)|.+\.(?:pem|key|p12|pfx|jks|keystore))$/;
// The cases carry the checks that the agent must not see.
const CASES = 'evals/harness/';

const own = (value) => value && typeof value === 'object' && !Array.isArray(value);
const inside = (name) => /^[\w@()[\]-][\w@()[\].-]*(?:\/[\w@()[\]-][\w@()[\].-]*)*$/.test(name) && !CONFIG_PATHS.some((item) => name === item || name.startsWith(item.endsWith('/') ? item : `${item}/`));
const filesOf = (value) => own(value) && Object.keys(value).length > 0 && Object.values(value).every((text) => typeof text === 'string');

/** Why a case cannot be used, in words its author can act on. `rule`: the text under trial. */
export function caseProblems(value, rule = '') {
  if (!own(value)) return ['«case» deve essere un oggetto'];
  const found = [];
  const { prompt, expect, files, check, allowedTools, maxTurns } = value;
  const extra = Object.keys(value).filter((key) => !['prompt', 'expect', 'files', 'check', 'allowedTools', 'maxTurns', 'source'].includes(key));
  if (extra.length) found.push(`case: campi non ammessi (${extra.join(', ')})`);
  if (typeof prompt !== 'string' || prompt.trim().length < 20) found.push('case.prompt: il compito, come lo chiederebbe l’utente');
  else if (rule.split('\n').some((line) => line.trim().length >= 20 && prompt.includes(line.trim()))) found.push('case.prompt suggerisce la risposta: contiene il testo della modifica');
  const patterns = own(expect) ? ['match', 'reject', 'tools'].flatMap((key) => expect[key] ?? []) : [];
  for (const pattern of patterns) {
    try {
      new RegExp(pattern);
    } catch {
      found.push(`case.expect: espressione non valida ${pattern}`);
    }
  }
  if (!check && !expect?.match?.length && !expect?.tools?.length) found.push('case non misura nulla: serve check, expect.match o expect.tools');
  if (files !== undefined && !filesOf(files)) found.push('case.files: nome e testo di ogni file');
  if (check !== undefined && (!filesOf(check?.files) || !Array.isArray(check.run) || !check.run.length || !check.run.every((word) => typeof word === 'string' && word))) found.push('case.check: files (il test che l’agente non vede) e run (comando e argomenti in una lista)');
  for (const name of [...Object.keys(files ?? {}), ...Object.keys(check?.files ?? {})]) if (!inside(name)) found.push(`case: percorso non ammesso ${name}`);
  if (allowedTools !== undefined && !/^(?:Read|Grep|Glob|Skill)(?:,(?:Read|Grep|Glob|Skill))*$/.test(allowedTools)) found.push('case.allowedTools: solo Read, Grep, Glob e Skill; con check l’agente può già scrivere nella copia');
  if (maxTurns !== undefined && !(Number.isInteger(maxTurns) && maxTurns > 0 && maxTurns <= 40)) found.push('case.maxTurns: da 1 a 40');
  found.push(...unsafe(JSON.stringify(value)).map((name) => `case: testo rifiutato, ${name}`));
  return found;
}

const must = (cwd, ...args) => feed(cwd, undefined, ...args);
function feed(cwd, input, ...args) {
  const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', ...args], { cwd, input, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.error?.message ?? result.stderr.trim().split('\n').at(-1)}`);
  return result.stdout.trim();
}

/** Does `name` stay in `dir`, also through the links that are there now? An agent may have left some. */
function staysIn(dir, name) {
  const file = path.resolve(dir, name);
  const below = (from, to) => to.startsWith(from + path.sep);
  // Many disks write .GIT where .git is.
  const inGit = (from, to) => path.relative(from, to).split(path.sep).some((part) => part.toLowerCase() === '.git');
  if (path.isAbsolute(name) || !below(path.resolve(dir), file) || inGit(path.resolve(dir), file)) return false;
  let there = file;
  while (!lstatSync(there, { throwIfNoEntry: false })) there = path.dirname(there);
  try {
    const [home, real] = [realpathSync(dir), realpathSync(there)];
    return (real === home || below(home, real)) && !inGit(home, real);
  } catch {
    // A link to nothing: writing would create what it points to.
    return false;
  }
}

function put(dir, files = {}) {
  for (const [name, text] of Object.entries(files)) {
    if (!staysIn(dir, name)) throw new Error(`percorso fuori dalla copia: ${name}`);
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

/** The name of a copy says which process made it: what a killed one left behind can go. */
function removeDead() {
  for (const name of readdirSync(os.tmpdir())) {
    const pid = Number(/^harness-trial-(\d+)-/.exec(name)?.[1]);
    if (!pid || alive(pid) || !existsSync(path.join(os.tmpdir(), name, SIGN))) continue;
    try {
      rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Of another user, or still being written: the next trial tries again.
    }
  }
}

/**
 * The files a proposal may change that exist now. Git may ignore them, and agents read them anyway; what
 * else it ignores there (programs, data) stays out. Folders are read one by one, never through a link.
 */
export function targetFiles(root) {
  const entries = (dir) => {
    for (let at = dir; at !== '.'; at = path.posix.dirname(at)) if (!lstatSync(path.join(root, at), { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(path.join(root, dir), { withFileTypes: true }).map((item) => ({ name: path.posix.join(dir, item.name), item }));
  };
  const skills = ['.claude/skills', '.agents/skills'].flatMap(entries).flatMap(({ name }) => [name, `${name}/references`]);
  return ['.', '.claude/rules', 'docs/project', 'docs/harness', ...skills]
    .flatMap(entries)
    .filter(({ name, item }) => item.isFile() && TARGETS.some(({ match }) => match.test(name)))
    .map(({ name }) => name);
}

/** The committed project with the instructions of the working tree, in its own repository. */
export function copyProject(root, files = {}, within = null) {
  if (!within) removeDead();
  const home = within ? mkdtempSync(path.join(within, 'copia-')) : signedFolder();
  const dir = path.join(home, 'progetto');
  const drop = () => rmSync(home, { recursive: true, force: true });
  try {
    must(root, 'clone', '-q', '--shared', '-o', 'origin', root, dir);
    must(dir, 'remote', 'remove', 'origin');
    const names = (at, ...args) => must(at, 'ls-files', '-z', ...args).split('\0').filter(Boolean);
    for (const name of names(dir, '--', ...COPIED)) rmSync(path.join(dir, name), { force: true });
    const targets = targetFiles(root);
    for (const name of new Set([...names(root, '-co', '--exclude-standard', '--', ...COPIED), ...targets])) {
      if (name.startsWith(CASES) || name.split('/').some((part) => LEFT_OUT.test(part))) continue;
      const from = path.join(root, name);
      if (lstatSync(from, { throwIfNoEntry: false })) cpSync(from, path.join(dir, name), { recursive: true, verbatimSymlinks: true, filter: (item) => !LEFT_OUT.test(path.basename(item)) });
    }
    put(dir, files);
    must(dir, 'add', '-A');
    // In the commit, or the cleaning between two runs would take the ignored ones away.
    const forced = [...targets, ...Object.keys(files)];
    if (forced.length) feed(dir, forced.join('\0'), '--literal-pathspecs', 'add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul');
    must(dir, 'commit', '-q', '--allow-empty', '-m', 'copia di prova');
    const base = must(dir, 'rev-parse', 'HEAD');
    // Without programs and graph the hooks would treat the copy as a broken installation, and the
    // agent would talk about that instead of doing the job. The folder of links to the programs is a
    // copy: what a run adds there stays there.
    const [tools, graph] = ['harness/.tools', 'graphify-out'];
    if (existsSync(path.join(root, graph))) cpSync(realpathSync(path.join(root, graph)), path.join(dir, graph), { recursive: true, mode: constants.COPYFILE_FICLONE });
    const reset = () => {
      must(dir, 'checkout', '-qf', '--detach', base);
      must(dir, 'clean', '-qffdx', '-e', graph);
      if (existsSync(path.join(root, tools))) cpSync(realpathSync(path.join(root, tools)), path.join(dir, tools), { recursive: true });
      // What the hooks noted in one run must not reach the next.
      for (const name of readdirSync(path.join(dir, '.git'))) if (/^(?:harness|codex)-/.test(name)) rmSync(path.join(dir, '.git', name), { recursive: true, force: true });
    };
    // What is kept is not cleared by a later trial: without the sign it is a folder like any other.
    const keep = () => rmSync(path.join(home, SIGN), { force: true });
    return { dir, reset, drop, keep };
  } catch (error) {
    drop();
    throw error;
  }
}

// NODE_TEST_CONTEXT makes a `node --test` inside another one skip its files and say that all is well.
function quietEnv() {
  const env = { ...process.env, HARNESS_CODEX_STOP_GATE: '0', HARNESS_WORK_GATE: '0', HARNESS_GRAPH_REFRESH: '0' };
  for (const name of ['CLAUDE_PROJECT_DIR', 'HARNESS_RUN_TICKET', 'HARNESS_RUN_SLUG', 'HARNESS_VERIFY_CHILD', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'NODE_TEST_CONTEXT']) delete env[name];
  return env;
}

/** One run of a case in a clean copy; the hidden check arrives when the agent has finished. */
export function runInCopy(evalCase, copy, options) {
  copy.reset();
  const refused = (files) => {
    try {
      put(copy.dir, files);
      return null;
    } catch (error) {
      return { ok: false, broken: true, failures: [error.message] };
    }
  };
  const early = refused(evalCase.files);
  if (early) return early;
  const env = quietEnv();
  const outcome = runCase(evalCase, { ...options, cwd: copy.dir, env, args: ['--strict-mcp-config', '--no-session-persistence', ...(evalCase.check ? ['--permission-mode', 'acceptEdits'] : [])] });
  if (outcome.broken || !evalCase.check) return outcome;
  const late = refused(evalCase.check.files);
  if (late) return { ...outcome, ...late };
  const [command, ...args] = evalCase.check.run;
  const result = superviseSync(command, args, { cwd: copy.dir, env, timeout: CHECK_TIMEOUT_MS, maxBuffer: 16 << 20 });
  // A check that cannot start says nothing about the instructions; one that never ends does.
  if (result.error && result.error.code !== 'ETIMEDOUT') return { ...outcome, ok: false, broken: true, failures: [`controllo non avviato: ${result.error.message}`] };
  const lines = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim().split('\n');
  const reason = (lines.find((line) => /error/i.test(line)) ?? lines.slice(0, 2).join(' ')).trim().slice(0, 200) || 'nessun messaggio';
  // What the agent said last: a question or a denied permission is not a wrong solution.
  const failures = [...outcome.failures, ...(result.status === 0 ? [] : [`controllo fallito: ${reason}. L’agente ha detto: ${outcome.answer.replace(/\s+/g, ' ').slice(0, 200)}`])];
  return { ...outcome, ok: failures.length === 0, failures };
}

function arm({ root, files, evalCase, runs, claude }, home) {
  const copy = copyProject(root, files, home);
  try {
    const result = { passed: 0, failures: [] };
    for (let i = 0; i < runs; i += 1) {
      const outcome = runInCopy(evalCase, copy, { claude });
      if (outcome.broken) return { broken: outcome.failures.join('; ') };
      if (outcome.ok) result.passed += 1;
      else result.failures.push(outcome.failures.join('; '));
    }
    return result;
  } finally {
    copy.drop();
  }
}

/**
 * Do the changes approved before still work with this one? Each of their cases runs once; a miss may be
 * chance, so only then it runs again and is compared with the text of today.
 */
function guardCases({ root, target, before, after, cases, claude }, home) {
  const result = { lost: [], weak: [] };
  const score = (copy, evalCase, runs) => {
    let passed = 0;
    for (let i = 0; i < runs; i += 1) {
      const outcome = runInCopy(evalCase, copy, { claude });
      if (outcome.broken) throw new Error(outcome.failures.join('; '));
      passed += outcome.ok ? 1 : 0;
    }
    return passed;
  };
  const files = (text) => (text === null ? {} : { [target]: text });
  const changed = copyProject(root, files(after), home);
  let today;
  try {
    for (const { id, evalCase } of cases) {
      if (score(changed, evalCase, 1)) continue;
      const now = score(changed, evalCase, MIN_RUNS - 1);
      today ??= copyProject(root, files(before), home);
      const old = score(today, evalCase, MIN_RUNS);
      if (judgeTrial(old, now, MIN_RUNS) === 'peggiora') result.lost.push(id);
      // It fails without this change too: worth knowing, but not the fault of this proposal.
      else if (old < MIN_RUNS - 1) result.weak.push(id);
    }
    return result;
  } catch (error) {
    return { broken: error.message };
  } finally {
    changed.drop();
    today?.drop();
  }
}

// The trials of this process that are at work, each with its workers and its own folder.
const running = new Set();
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/** A folder in the temporary one that says whose it is: what a killed process left can go. */
function signedFolder() {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), `harness-trial-${process.pid}-`)));
  writeFileSync(path.join(home, SIGN), '');
  return home;
}

const inWorker = (run, data) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { ...data, home: run.home }, env: { ...process.env, [WORK_FILE]: run.goes } });
    run.workers.add(worker);
    worker.once('message', (result) => (result.broken ? reject(unmeasured(result.broken)) : resolve(result)));
    worker.once('error', reject);
    worker.once('exit', () => {
      run.workers.delete(worker);
      // Nothing when it has already answered.
      reject(unmeasured('un braccio della prova è finito senza risposta'));
    });
  });

/** Ends one trial. Its programs are stopped by who watches them, git ends by itself: a worker ends after them. */
async function halt(run) {
  try {
    rmSync(run.goes, { force: true });
  } catch (error) {
    console.error(`Prova non fermata subito: ${run.goes} (${error.code})`);
  }
  const ended = Promise.all([...run.workers].map((worker) => worker.terminate()));
  let timer;
  await Promise.race([ended, new Promise((resolve) => (timer = setTimeout(resolve, STOP_MS)))]);
  clearTimeout(timer);
  try {
    rmSync(run.home, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    // The next trial clears it; what this one has measured is worth more.
    console.error(`Copia non rimossa: ${run.home} (${error.code})`);
  }
}

/** The workers wait for the agent and cannot clean up when someone stops the trial: this thread can. */
let stopping = false;
async function stopAll(signal) {
  // Asked twice: at once.
  if (!stopping) {
    stopping = true;
    await Promise.allSettled([...running].map(halt));
  }
  SIGNALS.forEach((name) => process.off(name, stopAll));
  process.kill(process.pid, signal);
}

async function stoppable(work) {
  removeDead();
  const home = signedFolder();
  const run = { home, goes: path.join(home, 'lavora'), workers: new Set() };
  writeFileSync(run.goes, '');
  if (!running.size) SIGNALS.forEach((name) => process.on(name, stopAll));
  running.add(run);
  try {
    return await work(run);
  } finally {
    // After a signal the cleaning is under way, and this process ends with it: whoever waits gets no answer.
    if (stopping) await new Promise(() => {});
    // When one arm has failed the other would go on for nobody.
    try {
      await halt(run);
    } finally {
      running.delete(run);
      if (!running.size) SIGNALS.forEach((name) => process.off(name, stopAll));
    }
  }
}
const unmeasured = (why) => new Error(`Prova non misurata: ${why}. Non dice nulla sulla modifica, ripetila.`);

/** `cases`: [{ id, evalCase }]. Two copies at a time, like the trial itself. */
export async function protect(root, cases, target, before, after) {
  const claude = process.env.HARNESS_CLAUDE_BIN || 'claude';
  const halves = [cases.filter((_, i) => i % 2 === 0), cases.filter((_, i) => i % 2 === 1)].filter((half) => half.length);
  const results = await stoppable((run) => Promise.all(halves.map((half) => inWorker(run, { guard: { root, target, before, after, cases: half, claude } }))));
  return { lost: results.flatMap((item) => item.lost), weak: results.flatMap((item) => item.weak) };
}

/** Both arms at the same time: the service is equally fast, or equally slow, for the two. */
export async function trial(root, evalCase, target, before, after, runs) {
  const claude = process.env.HARNESS_CLAUDE_BIN || 'claude';
  const work = (run, text) => inWorker(run, { trial: { root, evalCase, runs, claude, files: text === null ? {} : { [target]: text } } });
  const [old, changed] = await stoppable((run) => Promise.all([work(run, before), work(run, after)]));
  return { ts: new Date().toISOString(), runs, before: old.passed, after: changed.passed, verdict: judgeTrial(old.passed, changed.passed, runs), failures: changed.failures.slice(0, 3) };
}

if (!isMainThread && workerData?.trial) parentPort.postMessage(arm(workerData.trial, workerData.home));
if (!isMainThread && workerData?.guard) parentPort.postMessage(guardCases(workerData.guard, workerData.home));
