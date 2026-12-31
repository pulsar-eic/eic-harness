// harness/run propose try: does a change of the instructions really change the work? The same case
// runs with and without it, several times, in throwaway copies of the project. Editing instructions
// without running them made agents worse in the Harness² paper (arXiv 2610.14224, figure 7).
//
// A case is a prompt with checks on the answer (`expect`) or a small real job: `files` the agent
// finds, and `check`, a command with files of its own that the agent never sees.
import { spawnSync } from 'node:child_process';
import { constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

import { CONFIG_PATHS, runCase } from './evals.mjs';
import { unsafe } from './unsafe-text.mjs';

export const MIN_RUNS = 3;
export const MAX_RUNS = 10;
const CHECK_TIMEOUT_MS = 2 * 60 * 1000;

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

const must = (cwd, ...args) => {
  const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', ...args], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr.trim().split('\n').at(-1)}`);
  return result.stdout.trim();
};

function put(dir, files = {}) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
}

/** The committed project with the instructions of the working tree, in its own repository. */
export function copyProject(root, files = {}) {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'harness-trial-')));
  const dir = path.join(home, 'progetto');
  const drop = () => rmSync(home, { recursive: true, force: true });
  try {
    must(root, 'clone', '-q', '--shared', root, dir);
    must(dir, 'remote', 'remove', 'origin');
    for (const name of must(dir, 'ls-files', '-z', '--', ...CONFIG_PATHS).split('\0').filter(Boolean)) rmSync(path.join(dir, name), { force: true });
    for (const name of must(root, 'ls-files', '-coz', '--exclude-standard', '--', ...CONFIG_PATHS).split('\0').filter(Boolean)) {
      const from = path.join(root, name);
      if (lstatSync(from, { throwIfNoEntry: false })) cpSync(from, path.join(dir, name), { recursive: true, verbatimSymlinks: true });
    }
    put(dir, files);
    must(dir, 'add', '-A');
    must(dir, 'commit', '-q', '--allow-empty', '-m', 'copia di prova');
    const base = must(dir, 'rev-parse', 'HEAD');
    // Without programs and graph the hooks would treat the copy as a broken installation, and the
    // agent would talk about that instead of doing the job. The programs are shared, the graph is not.
    const [tools, graph] = ['harness/.tools', 'graphify-out'];
    if (existsSync(path.join(root, tools))) symlinkSync(realpathSync(path.join(root, tools)), path.join(dir, tools));
    if (existsSync(path.join(root, graph))) cpSync(path.join(root, graph), path.join(dir, graph), { recursive: true, mode: constants.COPYFILE_FICLONE });
    const reset = () => {
      must(dir, 'checkout', '-qf', '--detach', base);
      must(dir, 'clean', '-qffdx', '-e', tools, '-e', graph);
      // What the hooks noted in one run must not reach the next.
      for (const name of readdirSync(path.join(dir, '.git'))) if (/^(?:harness|codex)-/.test(name)) rmSync(path.join(dir, '.git', name), { recursive: true, force: true });
    };
    return { dir, reset, drop };
  } catch (error) {
    drop();
    throw error;
  }
}

function quietEnv() {
  const env = { ...process.env, HARNESS_CODEX_STOP_GATE: '0', HARNESS_WORK_GATE: '0', HARNESS_GRAPH_REFRESH: '0' };
  for (const name of ['CLAUDE_PROJECT_DIR', 'HARNESS_RUN_TICKET', 'HARNESS_RUN_SLUG', 'HARNESS_VERIFY_CHILD', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
  return env;
}

/** One run of a case in a clean copy; the hidden check arrives when the agent has finished. */
export function runInCopy(evalCase, copy, options) {
  copy.reset();
  put(copy.dir, evalCase.files);
  const env = quietEnv();
  const outcome = runCase(evalCase, { ...options, cwd: copy.dir, env, args: ['--strict-mcp-config', '--no-session-persistence', ...(evalCase.check ? ['--permission-mode', 'acceptEdits'] : [])] });
  if (outcome.broken || !evalCase.check) return outcome;
  put(copy.dir, evalCase.check.files);
  const [command, ...args] = evalCase.check.run;
  const result = spawnSync(command, args, { cwd: copy.dir, env, encoding: 'utf8', timeout: CHECK_TIMEOUT_MS, maxBuffer: 16 << 20 });
  // A check that cannot start says nothing about the instructions; one that never ends does.
  if (result.error && result.error.code !== 'ETIMEDOUT') return { ...outcome, ok: false, broken: true, failures: [`controllo non avviato: ${result.error.message}`] };
  const lines = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim().split('\n');
  const reason = (lines.find((line) => /error/i.test(line)) ?? lines.slice(0, 2).join(' ')).trim().slice(0, 200) || 'nessun messaggio';
  // What the agent said last: a question or a denied permission is not a wrong solution.
  const failures = [...outcome.failures, ...(result.status === 0 ? [] : [`controllo fallito: ${reason}. L’agente ha detto: ${outcome.answer.replace(/\s+/g, ' ').slice(0, 200)}`])];
  return { ...outcome, ok: failures.length === 0, failures };
}

function arm({ root, files, evalCase, runs, claude }) {
  const copy = copyProject(root, files);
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
function guardCases({ root, target, before, after, cases, claude }) {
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
  const changed = copyProject(root, files(after));
  let today;
  try {
    for (const { id, evalCase } of cases) {
      if (score(changed, evalCase, 1)) continue;
      const now = score(changed, evalCase, MIN_RUNS - 1);
      today ??= copyProject(root, files(before));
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

const inWorker = (data) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: data });
    worker.once('message', resolve);
    worker.once('error', reject);
  });
const unmeasured = (why) => new Error(`Prova non misurata: ${why}. Non dice nulla sulla modifica, ripetila.`);

/** `cases`: [{ id, evalCase }]. Two copies at a time, like the trial itself. */
export async function protect(root, cases, target, before, after) {
  const claude = process.env.HARNESS_CLAUDE_BIN || 'claude';
  const halves = [cases.filter((_, i) => i % 2 === 0), cases.filter((_, i) => i % 2 === 1)].filter((half) => half.length);
  const results = await Promise.all(halves.map((half) => inWorker({ guard: { root, target, before, after, cases: half, claude } })));
  const broken = results.find((item) => item.broken);
  if (broken) throw unmeasured(broken.broken);
  return { lost: results.flatMap((item) => item.lost), weak: results.flatMap((item) => item.weak) };
}

/** Both arms at the same time: the service is equally fast, or equally slow, for the two. */
export async function trial(root, evalCase, target, before, after, runs) {
  const claude = process.env.HARNESS_CLAUDE_BIN || 'claude';
  const work = (text) => inWorker({ trial: { root, evalCase, runs, claude, files: text === null ? {} : { [target]: text } } });
  const [old, changed] = await Promise.all([work(before), work(after)]);
  const broken = old.broken ?? changed.broken;
  if (broken) throw unmeasured(broken);
  return { ts: new Date().toISOString(), runs, before: old.passed, after: changed.passed, verdict: judgeTrial(old.passed, changed.passed, runs), failures: changed.failures.slice(0, 3) };
}

if (!isMainThread && workerData?.trial) parentPort.postMessage(arm(workerData.trial));
if (!isMainThread && workerData?.guard) parentPort.postMessage(guardCases(workerData.guard));
