#!/usr/bin/env node
// Gives an agent the jobs of cases/ in a project where the harness is installed, and judges them with
// the hidden tests. Every run spends the user's subscription: see README.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { copyProject, runInCopy, targetFiles } from '../../payload/harness/trial.mjs';
import { loadCases, testCommand } from './cases.mjs';

const TIMEOUT_MS = 20 * 60 * 1000;
const MAX_TURNS = 80;
// The permissions of a project count only in a folder the user trusted, and a copy is not one. Without
// `verify` and `review`: they start other agents, and the job ends at the commit.
const HARNESS = ['next', 'status', 'resume', 'work', 'risk', 'checkpoint', 'validate', 'errors', 'skills', 'stack', 'instructions'];
const TOOLS = ['Read', 'Grep', 'Glob', 'Skill', ...['node --test', 'git add', 'git commit', 'git status', 'git diff', 'git log', 'git show', 'git switch', 'graphify', ...HARNESS.map((name) => `harness/run ${name}`)].map((command) => `Bash(${command}:*)`)].join(',');

/** One run, in a copy of its own: the branches an agent leaves would show its answer to the next one. */
export function attempt(testCase, { project, claude = 'claude' }) {
  const copy = copyProject(project, testCase.project);
  try {
    copy.reset();
    const git = (...args) => spawnSync('git', args, { cwd: copy.dir, encoding: 'utf8', maxBuffer: 16 << 20 }).stdout;
    const base = git('rev-parse', 'HEAD').trim();
    // The hooks send the agent to the graph: an empty one would not be the harness people use.
    const graph = path.join(copy.dir, 'harness/refresh-graphs.sh');
    if (existsSync(graph)) {
      const built = spawnSync(graph, ['--wait'], { cwd: copy.dir, encoding: 'utf8', timeout: 5 * 60 * 1000 });
      if (built.status !== 0) return { ok: false, broken: true, failures: [`grafo non costruito: ${(built.stderr || built.error?.message || '').trim().slice(-200)}`] };
    }
    const { prompt, hidden } = testCase;
    const outcome = runInCopy({ prompt, maxTurns: MAX_TURNS, allowedTools: TOOLS, check: { files: hidden, run: [process.execPath, ...testCommand(hidden)] } }, copy, { claude, timeoutMs: TIMEOUT_MS });
    git('add', '-A');
    // Where it looked, without what it wrote: a run that opened the cases would be worth nothing.
    const looked = (outcome.calls ?? []).filter((call) => /^(?:Read|Grep|Glob|Bash):/.test(call)).map((call) => call.replaceAll(`${copy.dir}/`, ''));
    return { ...outcome, looked, diff: git('diff', '--cached', base, '--', '.', ':(exclude)hidden') };
  } finally {
    try {
      copy.drop();
    } catch (error) {
      // Something the agent started still writes there: the answer is worth more than the folder.
      console.error(`Copia non rimossa: ${copy.dir} (${error.code})`);
    }
  }
}

/** Which harness a project has: the version, and what is committed with it, which may change under the same one. */
export function harnessId(project) {
  const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
  // An instruction file that Git ignores goes into every copy as well.
  const tracked = new Set(git('ls-files', '-z').split('\0'));
  if (git('status', '--porcelain') || targetFiles(project).some((file) => !tracked.has(file))) throw new Error(`${project} ha modifiche non committate: i risultati non direbbero di quale harness sono`);
  return `${JSON.parse(readFileSync(path.join(project, 'harness/installed.json'), 'utf8')).version} ${git('rev-parse', '--short=12', 'HEAD^{tree}')}`;
}

const digest = ({ prompt, project, hidden }) => createHash('sha256').update(JSON.stringify([prompt, project, hidden])).digest('hex').slice(0, 12);

/** `runs` rounds over the cases. What is already in `out` is kept and not done again, unless the case has changed since. */
export async function runAll(given) {
  const options = { ...given, out: existsSync(given.out) ? realpathSync(given.out) : given.out };
  const lock = `${options.out}.lock`;
  // Two rounds on one file would each write over what the other has paid for.
  const busy = () => new Error(`${options.out} è in uso da un altro giro. Se non è vero, guarda ${lock} e ${lock}.sblocco: se contengono solo un numero, cancellali`);
  const take = (file) => {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  };
  if (!take(lock)) {
    // Left by a round that was killed? One process at a time looks again and clears it: a lock just
    // taken by another one is never removed.
    const clearing = `${lock}.sblocco`;
    if (!take(clearing)) throw busy();
    try {
      if (existsSync(lock)) {
        // Only what a round has written is cleared: another file may have that name.
        const owner = readFileSync(lock, 'utf8');
        if (!/^[1-9]\d*$/.test(owner) || alive(Number(owner))) throw busy();
        rmSync(lock);
      }
      if (!take(lock)) throw busy();
    } finally {
      rmSync(clearing, { force: true });
    }
  }
  try {
    return await rounds(options);
  } finally {
    rmSync(lock, { force: true });
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function rounds({ harness, cases, runs, out, run }) {
  const state = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { harness, runs: [] };
  if (state.harness !== harness) throw new Error(`${out} è della versione ${state.harness}, il progetto ha la ${harness}: usa un altro file`);
  const now = new Map(cases.map((testCase) => [testCase.name, digest(testCase)]));
  // Whole or not at all: a file cut short would lose the runs already paid.
  const save = () => {
    const whole = `${out}.${randomUUID()}.tmp`;
    writeFileSync(whole, `${JSON.stringify(state, null, 1)}\n`, { flag: 'wx' });
    renameSync(whole, out);
  };
  const current = (item) => item.digest === now.get(item.case);
  for (let n = 1; n <= runs; n += 1) {
    for (const testCase of cases) {
      if (state.runs.some((item) => current(item) && item.case === testCase.name && item.n === n)) continue;
      const began = Date.now();
      const outcome = await run(testCase);
      // Nothing was measured: a usage limit is not a wrong answer.
      if (outcome.broken && !outcome.timedOut) {
        if (outcome.cost || outcome.answer || outcome.diff || outcome.calls?.length || outcome.looked?.length) {
          (state.unjudged ??= []).push({ case: testCase.name, digest: now.get(testCase.name), n, failures: outcome.failures, cost: outcome.cost ?? null, answer: outcome.answer ?? '', diff: outcome.diff ?? '', looked: outcome.looked ?? [], calls: outcome.calls?.length ?? 0, models: outcome.models ?? [], durationMs: outcome.durationMs ?? null });
          save();
        }
        throw new Error(`${testCase.name}: ${outcome.failures.join('; ')}`);
      }
      const failures = outcome.timedOut ? ['tempo scaduto'] : [...(outcome.outOfTurns && !outcome.ok ? ['limite di passi raggiunto'] : []), ...(outcome.failures ?? [])];
      state.runs.push({ case: testCase.name, digest: now.get(testCase.name), n, ok: outcome.ok, failures, cost: outcome.cost ?? null, durationMs: outcome.durationMs ?? Date.now() - began, answer: outcome.answer ?? '', diff: outcome.diff ?? '', looked: outcome.looked ?? [], models: outcome.models ?? [] });
      save();
    }
  }
  return state.runs.filter((item) => now.has(item.case) && current(item) && item.n <= runs);
}

export function summary(results) {
  const sum = (key) => results.reduce((total, item) => total + (item[key] ?? 0), 0);
  const byCase = {};
  for (const name of new Set(results.map((item) => item.case))) {
    const own = results.filter((item) => item.case === name);
    byCase[name] = `${own.filter(({ ok }) => ok).length}/${own.length}`;
  }
  return { passed: results.filter(({ ok }) => ok).length, total: results.length, cost: Math.round(sum('cost') * 100) / 100, withoutCost: results.filter(({ cost }) => cost === null).length, minutes: Math.round(sum('durationMs') / 6000) / 10, models: [...new Set(results.flatMap(({ models }) => models ?? []))], byCase };
}

async function main() {
  const { values } = parseArgs({ options: { project: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, runs: { type: 'string', default: '3' } } });
  const runs = Number(values.runs);
  if (!values.project || !values.out || !Number.isInteger(runs) || runs < 1) throw new Error('Uso: node test/backend/run.mjs --project <cartella> --out <file> [--only <caso>] [--runs 3]');
  const project = realpathSync(values.project);
  const all = loadCases(fileURLToPath(new URL('./cases', import.meta.url)));
  const cases = all.filter(({ name }) => !values.only || name === values.only);
  if (!cases.length) throw new Error(`Caso sconosciuto: ${values.only}. Ci sono: ${all.map(({ name }) => name).join(', ')}`);
  const harness = harnessId(project);
  const results = await runAll({
    harness, cases, runs, out: path.resolve(values.out),
    run: (testCase) => {
      if (harnessId(project) !== harness) throw new Error('Il progetto è cambiato durante il giro: le prove fatte restano, le altre vanno in un altro file');
      const outcome = attempt(testCase, { project });
      console.log(`${outcome.ok ? 'PASS' : 'FAIL'} ${testCase.name}${outcome.ok ? '' : `: ${outcome.failures.join('; ')}`}`);
      return outcome;
    },
  });
  console.log(JSON.stringify(summary(results), null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
