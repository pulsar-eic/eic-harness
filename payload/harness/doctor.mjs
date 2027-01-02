#!/usr/bin/env node
// harness/run doctor: is the harness healthy, in one screen. Runs only local, deterministic
// checks (no network, no model): the contract validator, the harness test suite, the Codex
// stop-gate breaker, stale evals, unreviewed commits, the draft-intent inbox and the review graph.
// Exit 1 when a check is red. A red caused by the Claude Code sandbox (a /dev/null mounted on
// .claude/settings.local.json, a read-only npm cache) is reported as ENV, not as a fault.
// `harness/run mcp:check` (starts MCP servers) and `harness/run evals` (runs models) stay apart.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { outdated } from './instructions.mjs';
import { projectConfig } from './project.mjs';
import { list as proposals } from './propose.mjs';
import { latestPluginRoot } from './codex-stop-gate.mjs';
import { CONFIG_PATHS, EVALS_STAMP, configDigest, currentEvals, loadCases } from './evals.mjs';
import { absentReviews, coveredBy } from './metrics.mjs';
import { RECOVERED_LOG, parseRecovered } from './review.mjs';
import { guides, guidesCheck } from './web.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAY_MS = 24 * 60 * 60 * 1000;
const SANDBOX_MARKS = [/settings\.local\.json/, /EROFS/, /Read-only file system/];

// One line per check; OK and WARN never fail the run, ENV is named but not counted.
export function suiteCounts(output) {
  const last = [...output.matchAll(/^# pass (\d+)\r?\n# fail (\d+)\r?$/gm)].at(-1);
  return last ? last.slice(1) : null;
}

export function summarize(results) {
  const lines = results.map((r) => `${r.status.padEnd(5)} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  const red = results.filter((r) => r.status === 'ROSSO');
  const env = results.filter((r) => r.status === 'ENV');
  lines.push(
    red.length
      ? `harness:doctor: ${red.length} controlli rossi (${red.map((r) => r.name).join(', ')})`
      : `harness:doctor: sano${env.length ? `, ${env.length} limiti della sandbox: rilancia fuori sandbox` : ''}`,
  );
  return { text: lines.join('\n'), exitCode: red.length ? 1 : 0 };
}

// A failure whose output carries a sandbox mark, run where the sandbox mounted its placeholder.
export function classify(name, { ok, output, sandboxed }) {
  if (ok) return { name, status: 'OK', detail: '' };
  // A test run names its first failing test, the inner one of a group, with its error; anything else ends with its error.
  const [, test, why] = /^ *(not ok .*)$(?:(?!^ *(?:not )?ok )[^])*?^ *error: *(?:[|>]-?\n *)?(.*)$/m.exec(output) ?? [];
  const decisive =
    (test && `${test}: ${why}`) ?? /^ *(not ok .*)$/m.exec(output)?.[1] ?? output.trim().split('\n').filter(Boolean).at(-1) ?? 'nessun output';
  // A read-only file system proves the sandbox by itself. The
  // settings.local.json message is a sandbox mark only where the placeholder is mounted.
  const readOnly = /EROFS|Read-only file system/.test(output);
  const env = readOnly || (sandboxed && SANDBOX_MARKS.some((mark) => mark.test(output)));
  return { name, status: env ? 'ENV' : 'ROSSO', detail: decisive.slice(0, 300) };
}

export function breakerCheck(breaker, now) {
  if (!breaker?.retryAt || Date.parse(breaker.retryAt) <= now) {
    return { name: 'review Codex a fine turno', status: 'OK', detail: '' };
  }
  return {
    name: 'review Codex a fine turno',
    status: 'ROSSO',
    detail: `sospesa fino a ${breaker.retryAt}: i commit di adesso vanno recuperati con harness/run review`,
  };
}

// Graphify is the discovery graph every session and subagent must query first: a missing or
// stale graph is what doctor has to surface. Refreshes run on their
// own after a commit, so behind is a warning; missing is red.
// The breaker says nothing about the binary: once codex was uninstalled and this
// check still read OK, while every stop-time review would have been absent.
export function codexBinaryCheck(probe, bin) {
  const name = 'programma codex per la review';
  if (probe.status === 0) {
    return { name, status: 'OK', detail: String(probe.stdout ?? '').trim().split('\n')[0] };
  }
  return {
    name,
    status: 'ROSSO',
    detail: `${bin} non trovato o non parte: installalo (npm install -g @openai/codex) o imposta HARNESS_CODEX_BIN`,
  };
}

// The stop gate returns without a word when the plugin is not on disk: once its cache
// was gone, no review ran for days and every other check here still read OK.
export function codexPluginCheck(pluginRoot) {
  const name = 'plugin codex per la review';
  if (pluginRoot) return { name, status: 'OK', detail: path.basename(pluginRoot) };
  return {
    name,
    status: 'ROSSO',
    detail: 'assente: claude plugin marketplace add openai/codex-plugin-cc; claude plugin install codex@openai-codex --scope project',
  };
}

// What the guard cannot read in a command is stopped by the pre-commit hook, when there is one.
// `where`: the folder to edit when it is not simply the one of this repository. A hook outside the
// project serves other repositories too, where the harness is not there.
const hookLine = (script, call, outside) => `\`${outside ? `[ ! -x ${script} ] || ` : ''}${script} ${call}\``;

export function commitGateCheck(hook, { outside = false, where = '' } = {}) {
  const name = 'controllo al commit';
  if (hook?.includes('commit-gate')) return { name, status: 'OK', detail: '' };
  return hook || outside
    ? { name, status: 'WARN', detail: `il tuo pre-commit non lo chiama: aggiungi ${hookLine('harness/run', 'commit-gate || exit 1', outside)}${where && ` in ${where}`}` }
    : { name, status: 'ROSSO', detail: 'assente: harness/refresh-graphs.sh --install-hooks' };
}

// The graphs also follow the edits made in Claude Code: a hook of the project in the way costs only delay.
export function graphHooksCheck(hooks, { outside = false, where = '' } = {}) {
  const name = 'aggiornamento dei grafi dagli hook Git';
  const silent = Object.keys(hooks).filter((hook) => !/refresh-graphs\.sh"? --git-hook/.test(hooks[hook]));
  const missing = outside ? [] : silent.filter((hook) => !hooks[hook]);
  if (missing.length) return { name, status: 'ROSSO', detail: `${missing.join(', ')} assenti: harness/refresh-graphs.sh --install-hooks` };
  return silent.length
    ? { name, status: 'WARN', detail: `i tuoi ${silent.join(', ')} non lo chiamano: aggiungi ${hookLine('harness/refresh-graphs.sh', '--git-hook', outside)}${where && ` in ${where}`}` }
    : { name, status: 'OK', detail: '' };
}

/** The Git hooks in force here, with the files the user edits when a tool stands in between. */
export function readHooks(root, dir, gitDir) {
  const real = (file) => (existsSync(file) ? realpathSync(file) : path.resolve(file));
  const outside = [root, gitDir].every((base) => path.relative(real(base), real(dir)).startsWith('..'));
  // Husky runs its own file, which calls the one of the user in the folder above.
  const husky = path.basename(dir) === '_';
  const text = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const hooks = Object.fromEntries(['pre-commit', 'post-commit', 'post-merge', 'post-checkout'].map((name) => [name, text(path.join(dir, name)) + (husky ? text(path.join(dir, '..', name)) : '')]));
  return { hooks, outside, where: husky ? path.dirname(dir) : outside ? dir : '' };
}

// A fresh clone has the files of the harness and none of its programs, graphs and git hooks.
export function toolsCheck(present) {
  const name = "programmi dell'harness";
  return present
    ? { name, status: 'OK', detail: '' }
    : { name, status: 'ROSSO', detail: 'assenti in questo clone: esegui su questa cartella l’installatore dell’harness (install.sh)' };
}

// Waiting for the user's choices is a state, not a fault.
export function setupCheck({ configured, designSystem }) {
  const name = 'scelte del progetto';
  return configured
    ? { name, status: 'OK', detail: `design system: ${designSystem.status}` }
    : { name, status: 'WARN', detail: 'da fare: apri claude e scrivi «avvia progetto»' };
}

// Claude Code prefers a personal skill to a project one with the same name, and says nothing: once
// every frontend agent loaded a skill about slides in place of the design system of the project.
export function shadowedSkillsCheck(project, personal) {
  const name = 'skill del progetto non coperte da quelle personali';
  const same = project.filter((skill) => personal.includes(skill));
  return same.length
    ? { name, status: 'ROSSO', detail: `${same.join(', ')}: rinomina o togli la copia in ~/.claude/skills` }
    : { name, status: 'OK', detail: '' };
}

export function graphCheck(name, builtAt, head, failure = '') {
  if (!builtAt) {
    return { name, status: 'ROSSO', detail: 'grafo assente: harness/refresh-graphs.sh' };
  }
  if (builtAt !== head && failure) {
    return {
      name,
      status: 'ROSSO',
      detail: `a ${builtAt.slice(0, 8)}, HEAD ${head.slice(0, 8)}, ultimo refresh fallito: ${failure.trim().slice(0, 200)}`,
    };
  }
  return builtAt === head
    ? { name, status: 'OK', detail: '' }
    : { name, status: 'WARN', detail: `a ${builtAt.slice(0, 8)}, HEAD ${head.slice(0, 8)}: si aggiorna da solo (.git/graph-refresh.log)` };
}

// "built_at_commit" sits at the end of graphify-out/graph.json; reading the tail avoids parsing
// a file of tens of megabytes.
function graphifyCommit(root) {
  const file = path.join(root, 'graphify-out/graph.json');
  if (!existsSync(file)) return null;
  const size = statSync(file).size;
  const fd = openSync(file, 'r');
  try {
    const length = Math.min(size, 4096);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return /"built_at_commit":\s*"([0-9a-f]+)"/.exec(buffer.toString('utf8'))?.[1] ?? null;
  } finally {
    closeSync(fd);
  }
}

function main() {
  const git = (args) => spawnSync('git', args, { encoding: 'utf8' });
  const top = git(['rev-parse', '--show-toplevel']);
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  // Without a working git every later check would be a misleading red.
  if (top.status !== 0 || common.status !== 0) {
    const why = `${top.stderr || common.stderr}`.trim().split('\n').at(-1) || 'git rev-parse fallito';
    console.log(summarize([{ name: 'repository git', status: 'ENV', detail: why.slice(0, 140) }]).text);
    return 0;
  }
  const root = top.stdout.trim();
  const gitDir = path.resolve(root, common.stdout.trim());
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const placeholder = path.join(root, '.claude/settings.local.json');
  const sandboxed = existsSync(placeholder) && statSync(placeholder).isCharacterDevice();
  const run = (args) => {
    const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
    return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  const results = [];

  results.push(classify('contratto (harness:validate)', { ...run([path.join(HERE, 'validate.mjs')]), sandboxed }));

  const tests = readdirSync(HERE)
    .filter((f) => f.endsWith('.test.mjs') && f !== 'runtime.test.mjs')
    .map((f) => path.join(HERE, f));
  const suite = run(['--test', '--test-reporter=tap', ...tests]);
  const counts = suiteCounts(suite.output);
  const suiteResult = classify("test dell'harness", { ...suite, sandboxed });
  if (counts) suiteResult.detail = `${counts[0]} verdi, ${counts[1]} rossi${suiteResult.detail ? ' — ' + suiteResult.detail : ''}`;
  if (suite.ok && (!counts || !Number(counts[0]) || Number(counts[1]))) {
    suiteResult.status = 'ROSSO';
    suiteResult.detail ||= 'riepilogo TAP mancante';
  }
  results.push(suiteResult);

  let breaker = null;
  try {
    breaker = JSON.parse(read(path.join(gitDir, 'codex-gate-breaker.json')) || 'null');
  } catch {
    breaker = null;
  }
  results.push(toolsCheck(existsSync(path.join(root, 'harness/.tools/bin/engram'))), guidesCheck(guides(root)));
  const { hooks: { 'pre-commit': preCommit, ...graphHooks }, ...place } = readHooks(root, path.resolve(git(['rev-parse', '--git-path', 'hooks']).stdout.trim()), gitDir);
  results.push(commitGateCheck(preCommit, place), graphHooksCheck(graphHooks, place));
  results.push(setupCheck(projectConfig(root)));
  const drift = outdated(root);
  results.push({ name: 'istruzioni del progetto', status: drift.length ? 'WARN' : 'OK', detail: drift.length ? `${drift.join(', ')}: esegui harness/run instructions` : '' });
  const waiting = proposals(root);
  results.push({ name: 'miglioramenti da decidere', status: waiting.length ? 'WARN' : 'OK', detail: waiting.map((item) => `${item.id} ${item.target}`).join(', ') });
  results.push(breakerCheck(breaker, Date.now()));
  const codexBin = process.env.HARNESS_CODEX_BIN || 'codex';
  results.push(codexBinaryCheck(spawnSync(codexBin, ['--version'], { encoding: 'utf8', timeout: 20_000 }), codexBin));
  results.push(codexPluginCheck(latestPluginRoot()));
  const skillsIn = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  results.push(shadowedSkillsCheck(skillsIn(path.join(root, '.claude/skills')), skillsIn(path.join(home, 'skills'))));

  let stamp = null;
  try {
    stamp = JSON.parse(read(path.join(gitDir, EVALS_STAMP)) || 'null');
  } catch {
    stamp = null;
  }
  const diff = stamp ? git(['diff', '--name-only', stamp.commit, 'HEAD', '--', ...CONFIG_PATHS]) : null;
  const changed = diff?.status === 0 ? diff.stdout.split('\n').filter(Boolean) : [];
  const count = loadCases(path.join(root, 'evals/harness')).length;
  const stale = currentEvals(stamp, configDigest(root), count) ? 0 : 1;
  if (stale && !changed.length) changed.push(`configurazione locale da verificare (${count} casi)`);
  results.push({
    name: 'eval della configurazione',
    // Never run is not a regression: a fresh installation has no stamp yet.
    status: stale ? (stamp ? 'ROSSO' : 'WARN') : 'OK',
    detail: stale
      ? stamp
        ? `ultimo giro ${stamp.passed}/${stamp.total} a ${String(stamp.commit).slice(0, 8)}, cambiati dopo: ${changed.slice(0, 3).join(', ') || '-'}; lancia harness/run evals fuori sandbox`
        : 'nessun giro completo; lancia harness/run evals fuori sandbox'
      : `${stamp.passed}/${stamp.total} a ${String(stamp.commit).slice(0, 8)}`,
  });

  const covered = coveredBy(parseRecovered(read(path.join(gitDir, RECOVERED_LOG))), (sha, of) =>
    git(['merge-base', '--is-ancestor', sha, of]).status === 0,
  );
  const absent = absentReviews(read(path.join(gitDir, 'codex-review-absent.log')), Date.now() - 14 * DAY_MS, covered);
  results.push({
    name: 'review assenti (14 giorni)',
    status: absent ? 'ROSSO' : 'OK',
    detail: absent ? `${absent} commit senza review: harness/run review --commit <sha> o un umano` : '',
  });

  const inbox = path.join(root, 'docs/harness/inbox');
  const drafts = existsSync(inbox) ? readdirSync(inbox).filter((f) => f.endsWith('.md') && f !== 'README.md') : [];
  results.push({
    name: 'bozze di intent da smistare',
    status: drafts.length ? 'WARN' : 'OK',
    detail: drafts.join(', '),
  });

  const head = git(['rev-parse', 'HEAD']).stdout.trim();
  // The marks belong to the worktree, like the refresh lock.
  const ownGitDir = path.resolve(root, git(['rev-parse', '--git-dir']).stdout.trim());
  const failure = (graph) => read(path.join(ownGitDir, `graph-refresh.failed.${graph}`));
  results.push(graphCheck('grafo di discovery (graphify) a HEAD', graphifyCommit(root), head, failure('graphify')));
  // code-review-graph lives only in the main checkout (refresh-graphs.sh); there a missing stamp
  // is red like a missing graphify graph. Linked worktrees skip it.
  const linked = ownGitDir !== gitDir;
  if (!linked) {
    const crgStamp = path.join(root, '.code-review-graph/harness-built-commit');
    const builtAt = existsSync(crgStamp) ? read(crgStamp).trim() : null;
    results.push(graphCheck('grafo di rischio (code-review-graph) a HEAD', builtAt, head, failure('code-review-graph')));
  }

  const { text, exitCode } = summarize(results);
  console.log(text);
  return exitCode;
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main();
}
