#!/usr/bin/env node
// Gives an agent the jobs of cases/ in a project where the harness is installed, and judges them with
// the hidden tests. Every run spends the user's subscription: see README.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { superviseSync } from '../../payload/harness/supervise.mjs';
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
  let kept = null;
  try {
    copy.reset();
    // An index of its own: the one of the copy may be locked by a commit cut halfway.
    const env = { ...process.env, GIT_INDEX_FILE: path.join(path.dirname(copy.dir), 'indice') };
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: copy.dir, env, encoding: 'utf8', maxBuffer: 256 << 20 });
      if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.error?.message ?? result.stderr.trim().split('\n').at(-1)}`);
      return result.stdout;
    };
    const base = git('rev-parse', 'HEAD').trim();
    // The hooks send the agent to the graph: an empty one would not be the harness people use.
    const graph = path.join(copy.dir, 'harness/refresh-graphs.sh');
    if (existsSync(graph)) {
      const built = superviseSync(graph, ['--wait'], { cwd: copy.dir, timeout: 5 * 60 * 1000 });
      if (built.status !== 0) return { ok: false, broken: true, failures: [`grafo non costruito: ${(built.stderr || built.error?.message || '').trim().slice(-200)}`] };
    }
    const { prompt, hidden } = testCase;
    const outcome = runInCopy({ prompt, maxTurns: MAX_TURNS, allowedTools: TOOLS, check: { files: hidden, run: [process.execPath, ...testCommand(hidden)] } }, copy, { claude, timeoutMs: TIMEOUT_MS });
    // Where it looked, without what it wrote: a run that opened the cases would be worth nothing.
    const looked = (outcome.calls ?? []).filter((call) => /^(?:Read|Grep|Glob|Bash):/.test(call)).map((call) => call.replaceAll(`${copy.dir}/`, ''));
    try {
      git('read-tree', base);
      git('add', '-A');
      return { ...outcome, looked, diff: git('diff', '--cached', base, '--', '.', ':(exclude)hidden') };
    } catch (error) {
      // It was paid for: the folder stays, whatever happens next.
      kept = copy.dir;
      console.error(`Modifiche dell'agente non lette (${error.message}): sono in ${kept}`);
      try {
        copy.keep();
      } catch (reason) {
        console.error(`Spostala prima di un altro giro, che la cancellerebbe (${reason.message})`);
      }
      return { ...outcome, looked, diff: '', kept };
    }
  } finally {
    try {
      if (!kept) copy.drop();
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

// The names of this program, in the folder of the results: short, and refused as the name of a result.
const OWN = '.giro-';

/** What says that the process `pid` works on a file of results, in a file of its own. Some disks write R.json where r.json is: there the two share the name. */
const claims = (out) => `${OWN}${createHash('sha256').update(path.basename(out).normalize('NFC').toLowerCase()).digest('hex').slice(0, 16)}.`;
export const lockOf = (out, pid) => path.join(path.dirname(out), `${claims(out)}${pid}.${randomUUID()}.lock`);

/**
 * Each round writes its own claim and then looks for the others: of two that start together at least one
 * sees the other, and gives way. A claim of a dead process is taken away: no other will ever have its name.
 */
async function claim(out) {
  const mine = lockOf(out, process.pid);
  for (let tries = 0; ; tries += 1) {
    writeFileSync(mine, '', { flag: 'wx' });
    const others = readdirSync(path.dirname(out)).filter((name) => name.startsWith(claims(out)) && name.endsWith('.lock') && name !== path.basename(mine)).map((name) => path.join(path.dirname(out), name));
    const held = others.filter((file) => alive(Number(path.basename(file).split('.').at(-3))));
    for (const file of others) if (!held.includes(file)) rmSync(file, { force: true });
    if (!held.length) return mine;
    rmSync(mine, { force: true });
    if (tries === 20) throw new Error(`${out} è in uso da un altro giro. Se non è vero, cancella ${held.join(', ')}`);
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 60));
  }
}

/** `runs` rounds over the cases. What is already in `out` is kept and not done again, unless the case has changed since. */
export async function runAll(given) {
  const options = { ...given, out: existsSync(given.out) ? realpathSync(given.out) : path.join(realpathSync(path.dirname(given.out)), path.basename(given.out)) };
  if (path.basename(options.out).startsWith(OWN)) throw new Error(`${options.out}: scegli un altro nome, questo è riservato ai blocchi`);
  // Two rounds on one file would each write over what the other has paid for.
  const mine = await claim(options.out);
  // Ctrl-C reaches the agent by itself. Here it is only noted: what was paid is written down first.
  let asked = null;
  const note = (signal) => (asked = signal);
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of SIGNALS) process.on(signal, note);
  const goOn = async () => {
    // A signal that came during the work is delivered only when this thread is free.
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (asked) throw new Error(`Giro fermato (${asked}): le prove fatte sono in ${options.out}`);
  };
  try {
    return await rounds({ ...options, goOn });
  } finally {
    for (const signal of SIGNALS) process.off(signal, note);
    try {
      rmSync(mine, { force: true });
    } catch {
      // It goes with the next round, when this process has ended.
    }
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

/** What a file of results holds; any other file is of somebody, and is not written over. */
function resultsIn(file) {
  let found = null;
  const text = readFileSync(file, 'utf8');
  try {
    found = JSON.parse(text);
  } catch {
    // Not even JSON.
  }
  const list = (items) => Array.isArray(items) && items.every((item) => item && typeof item === 'object' && typeof item.case === 'string');
  if (typeof found?.harness !== 'string' || !list(found.runs) || !list(found.unjudged ?? []) || Object.keys(found).some((key) => !['harness', 'runs', 'unjudged'].includes(key))) throw new Error(`${file} non è un file di risultati: scegli un altro nome`);
  return { found, text };
}

async function rounds({ harness, cases, runs, out, run, goOn }) {
  const { found: before, text } = existsSync(out) ? resultsIn(out) : { found: null, text: null };
  // A round that measured nothing ties its file to no version.
  const state = before && (before.runs.length || before.unjudged?.length) ? before : { harness, runs: [] };
  if (state.harness !== harness) throw new Error(`${out} è della versione ${state.harness}, il progetto ha la ${harness}: usa un altro file`);
  const now = new Map(cases.map((testCase) => [testCase.name, digest(testCase)]));
  // What the file held when this round last wrote it, or found it.
  let last = text;
  const inFile = () => {
    try {
      return readFileSync(out, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  // Whole or not at all: a file cut short would lose the runs already paid.
  const save = () => {
    const whole = `${JSON.stringify(state, null, 1)}\n`;
    const paid = state.runs.length || state.unjudged?.length;
    const kept = (folder) => {
      const file = path.join(folder, `${OWN}${randomUUID()}.json`);
      try {
        writeFileSync(file, whole, { flag: 'wx' });
        return file;
      } catch (error) {
        rmSync(file, { force: true });
        throw error;
      }
    };
    let place = null;
    try {
      place = kept(path.dirname(out));
      const held = inFile();
      if (held !== null && held !== last) throw new Error(`${out} è stato cambiato da un altro programma`);
      renameSync(place, out);
      last = whole;
    } catch (error) {
      if (!paid) {
        if (place) rmSync(place, { force: true });
        throw error;
      }
      // Paid for: in another folder, or at least on the screen.
      try {
        place ??= kept(tmpdir());
        error.message += `. I risultati sono in ${place}`;
      } catch {
        console.error(whole);
        error.message += '. I risultati sono scritti qui sopra: copiali in un file';
      }
      throw error;
    }
  };
  // A file that cannot be written is found out now, not after the first run has been paid.
  save();
  const current = (item) => item.digest === now.get(item.case);
  for (let n = 1; n <= runs; n += 1) {
    for (const testCase of cases) {
      if (state.runs.some((item) => current(item) && item.case === testCase.name && item.n === n)) continue;
      await goOn();
      const began = Date.now();
      const outcome = await run(testCase);
      // Nothing was measured: a usage limit is not a wrong answer.
      if (outcome.broken && !outcome.timedOut) {
        if (outcome.cost || outcome.answer || outcome.diff || outcome.calls?.length || outcome.looked?.length || outcome.kept) {
          (state.unjudged ??= []).push({ case: testCase.name, digest: now.get(testCase.name), n, failures: outcome.failures, cost: outcome.cost ?? null, answer: outcome.answer ?? '', diff: outcome.diff ?? '', looked: outcome.looked ?? [], calls: outcome.calls?.length ?? 0, models: outcome.models ?? [], durationMs: outcome.durationMs ?? null, ...(outcome.kept && { kept: outcome.kept }) });
          save();
        }
        throw new Error(`${testCase.name}: ${outcome.failures.join('; ')}`);
      }
      const failures = outcome.timedOut ? ['tempo scaduto'] : [...(outcome.outOfTurns && !outcome.ok ? ['limite di passi raggiunto'] : []), ...(outcome.failures ?? [])];
      state.runs.push({ case: testCase.name, digest: now.get(testCase.name), n, ok: outcome.ok, failures, cost: outcome.cost ?? null, durationMs: outcome.durationMs ?? Date.now() - began, answer: outcome.answer ?? '', diff: outcome.diff ?? '', looked: outcome.looked ?? [], models: outcome.models ?? [], ...(outcome.kept && { kept: outcome.kept }) });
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
