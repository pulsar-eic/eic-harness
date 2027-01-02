// Local gates run at Stop, before the Codex review (codex-stop-gate.mjs calls runLocalGates first).
//
// A gate either passes silently or blocks with the evidence the agent needs ("success silent,
// failure verbose"). Its own failure never traps the session: an unreadable transcript, a missing
// node_modules, a timeout or a crash is logged and the Stop goes through. Each gate blocks at most
// three times in a row in one session; the fourth time it lets the Stop go and logs `released`.
//
// Switches: HARNESS_TYPECHECK_GATE=0 skips the typecheck gate, HARNESS_CHECKS_GATE=0 the project's checks, HARNESS_EVIDENCE_GATE=0 the decisive-line
// gate, HARNESS_WORK_GATE=0 the open-work gate (work.mjs). HARNESS_CODEX_STOP_GATE=0 turns off only the Codex review, never these gates.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { bashEffects } from './bash-effects.mjs';
import { workGate } from './work.mjs';
import { plainCommand, projectConfig, typescriptDirs } from './project.mjs';

export const MAX_CONSECUTIVE_BLOCKS = 3;
const TSC_TIMEOUT_MS = 120 * 1000;
const BUILD_TIMEOUT_MS = 120 * 1000;
const CHECK_TIMEOUT_MS = 180 * 1000;
const REASON_LINES = 30;

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const TS_FILE = /\.(ts|tsx|mts|cts)$/;

// The healthy-output lines of the usual runners and of the harness. A line
// of the final message that starts with one of them (or sits in a ``` block) is a claim that a
// command printed it, and that output must exist in the session.
export const DECISIVE_PATTERNS = [
  /Tests:\s+\d+ passed/, // npx jest
  /Test Files\s+\d+ passed/, // npx vitest run
  /# fail \d+/, // node --test
  /test result: \w+\. \d+ passed/, // cargo test
  /ok\s+[\w.-]+(?:\/\S+)?\s+(?:[\d.]+s|\(cached\))/, // go test
  /\[INFO\] Tests run: \d+/, // mvn test
  /BUILD SUCCESSFUL in \d/, // gradle
  /Passed!\s+- Failed:/, // dotnet test
  /=+ \d+ passed.* in [\d.]+s/, // pytest
  /\d+ examples?, \d+ failures?/, // rspec
  /OK \(\d+ tests?, \d+ assertions?\)/, // phpunit
  /Harness validation passed/, // harness/run validate
  /harness:evals \d+\/\d+/, // harness/run evals
  /harness:doctor: sano/, // harness/run doctor
];
const SEARCH_TOOLS = new Set(['Read', 'Grep', 'Glob']);
const MAX_PERSISTED_BYTES = 5 * 1024 * 1024;

function parseJsonl(text) {
  const entries = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // A torn last line (the transcript is still being written) is not a reason to fail.
    }
  }
  return entries;
}

/** A prompt typed by the user, as opposed to a tool result, a reminder or a task notification. */
export function isHumanPrompt(entry) {
  if (entry?.type !== 'user') return false;
  if (entry.origin) return entry.origin.kind === 'human';
  const content = entry.message?.content;
  return !entry.isMeta && !entry.toolUseResult && typeof content === 'string' && !content.startsWith('<');
}

/**
 * Entries of the main transcript since the last human prompt, plus the entries of this session's
 * subagent transcripts written since then. `whole` is the whole session: the main transcript and
 * every subagent transcript, from their start.
 */
export function readTurn(transcriptPath, fs = { readFileSync, readdirSync, existsSync }) {
  const main = parseJsonl(fs.readFileSync(transcriptPath, 'utf8'));
  let start = 0;
  for (let i = main.length - 1; i >= 0; i -= 1) {
    if (isHumanPrompt(main[i])) {
      start = i;
      break;
    }
  }
  const since = main[start]?.timestamp ? Date.parse(main[start].timestamp) : null;
  const sessionId = path.basename(transcriptPath, '.jsonl');
  const subDir = path.join(path.dirname(transcriptPath), sessionId, 'subagents');
  const sub = [];
  const allSub = [];
  if (fs.existsSync(subDir)) {
    for (const name of fs.readdirSync(subDir).filter((n) => n.endsWith('.jsonl')).sort()) {
      for (const entry of parseJsonl(fs.readFileSync(path.join(subDir, name), 'utf8'))) {
        allSub.push(entry);
        const ts = entry.timestamp ? Date.parse(entry.timestamp) : null;
        if (since === null || ts === null || ts >= since) sub.push(entry);
      }
    }
  }
  return { main, turn: [...main.slice(start), ...sub], whole: [...main, ...allSub], subagents: sub };
}

function toolUses(entries) {
  const uses = [];
  for (const entry of entries) {
    if (entry?.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue;
    for (const block of entry.message.content) {
      if (block?.type === 'tool_use') uses.push({ ...block, cwd: entry.cwd });
    }
  }
  return uses;
}

/** Absolute paths written in these entries: edit tools, and the writes Bash commands make. */
export function touchedFiles(entries, fallbackCwd) {
  const files = new Set();
  for (const use of toolUses(entries)) {
    const cwd = use.cwd || fallbackCwd;
    if (EDIT_TOOLS.has(use.name)) {
      const file = use.input?.file_path ?? use.input?.notebook_path;
      if (file) files.add(path.resolve(cwd, file));
    } else if (use.name === 'Bash' && use.input?.command) {
      for (const write of bashEffects(use.input.command).writes) {
        if (write.rename && !write.sources) continue;
        // `$TMPDIR/x`, `$f`: an unexpanded variable names no file this gate can check.
        if ([write.file, ...write.cwd].some((part) => /[$`]/.test(part))) continue;
        files.add(path.resolve(cwd, ...write.cwd, write.file));
      }
    }
  }
  return [...files];
}

/**
 * What to build and typecheck for repository-relative touched paths. The nearest directory with a
 * tsconfig.json owns a file; a touched package with a build script is built first when another
 * directory is checked too, because the others may consume its output.
 */
export function typecheckPlan(relPaths, dirs, hasBuild = () => false) {
  const targets = new Set();
  const uncovered = [];
  const byDepth = [...dirs].sort((a, b) => b.length - a.length);
  for (const rel of relPaths.filter((p) => TS_FILE.test(p))) {
    const target = byDepth.find((dir) => dir === '.' || rel.startsWith(`${dir}/`));
    if (target) targets.add(target);
    else uncovered.push(rel);
  }
  const sorted = [...targets].sort();
  return { targets: sorted, builds: sorted.length > 1 ? sorted.filter((dir) => dir.startsWith('packages/') && hasBuild(dir)) : [], uncovered };
}

function hasBuildScript(root) {
  return (dir) => {
    try {
      return Boolean(JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8')).scripts?.build);
    } catch {
      return false;
    }
  };
}

/**
 * The projects that hold the files of a tsconfig: itself, or the ones it points to when it has no file
 * of its own, as the templates of Vite do. There `tsc -p tsconfig.json` is green whatever the code says.
 */
function projectsOf(dir) {
  const file = path.join(dir, 'tsconfig.json');
  const text = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '') : '';
  const references = /"references"\s*:\s*\[([\s\S]*?)\]/.exec(text)?.[1] ?? '';
  const paths = Array.from(references.matchAll(/"path"\s*:\s*"([^"]+)"/g), ([, name]) => name);
  return paths.length && /"files"\s*:\s*\[\s*\]/.test(text) ? paths : ['tsconfig.json'];
}

const TSC_ERROR = /^(.+?)\(\d+,\d+\): error TS\d+/;

/** The tsc error lines (with their indented continuations) that point at one of `touched`. */
export function errorsOnTouched(output, target, touched) {
  const kept = [];
  let keeping = false;
  for (const line of String(output).split(/\r?\n/)) {
    const match = TSC_ERROR.exec(line);
    if (match) {
      // A referenced project nobody built, or a component that plain tsc cannot read: not errors of this file.
      keeping = !/error TS6305:|error TS2307: .*\.(?:vue|svelte|astro)'/.test(line) && touched.has(path.posix.join(target, match[1].split(path.sep).join('/')));
      if (keeping) kept.push(line);
    } else if (keeping && /^\s/.test(line)) {
      kept.push(line);
    } else {
      keeping = false;
    }
  }
  return kept;
}

function defaultRun(command, args, options) {
  return spawnSync(command, args, { encoding: 'utf8', ...options });
}

const failedToRun = (result) =>
  result.error ? result.error.code || result.error.message : result.signal ? `signal ${result.signal}` : null;

/** Typecheck gate (D2). Returns `{ block, reason }`, `{ log }` for a logged pass, or null. */
export function typecheckGate({ touched, root, run = defaultRun, exists = existsSync, dirs = typescriptDirs(root), hasBuild = hasBuildScript(root) }) {
  const rel = touched
    .map((file) => path.relative(root, file).split(path.sep).join('/'))
    .filter((p) => p && !p.startsWith('..'));
  const plan = typecheckPlan(rel, dirs, hasBuild);
  const logs = [];
  if (plan.uncovered.length) logs.push({ decision: 'uncovered', reason: `nessun tsconfig.json per: ${plan.uncovered.join(', ')}` });
  if (!plan.targets.length) return { logs };

  for (const target of plan.targets) {
    if (!exists(path.join(root, target, 'node_modules')) && !exists(path.join(root, 'node_modules'))) {
      return { logs: [...logs, { decision: 'error', reason: `${target}/node_modules mancante` }] };
    }
  }
  for (const pkg of plan.builds) {
    const build = exists(path.join(root, 'pnpm-lock.yaml'))
      ? run('pnpm', ['--filter', `./${pkg}`, 'build'], { cwd: root, timeout: BUILD_TIMEOUT_MS })
      : run('npm', ['run', 'build'], { cwd: path.join(root, pkg), timeout: BUILD_TIMEOUT_MS });
    const failure = failedToRun(build) ?? (build.status !== 0 ? `exit ${build.status}` : null);
    if (failure) return { logs: [...logs, { decision: 'error', reason: `build ${pkg}: ${failure}` }] };
  }
  const touchedSet = new Set(rel);
  for (const [target, project] of plan.targets.flatMap((dir) => projectsOf(path.join(root, dir)).map((name) => [dir, name]))) {
    const tsc = run('npx', ['--no-install', 'tsc', '--noEmit', '-p', project], {
      cwd: path.join(root, target),
      timeout: TSC_TIMEOUT_MS,
    });
    const failure = failedToRun(tsc);
    if (failure) return { logs: [...logs, { decision: 'error', reason: `tsc ${target}: ${failure}` }] };
    if (tsc.status === 0) continue;
    const errors = errorsOnTouched(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`, target, touchedSet);
    if (!errors.length) {
      logs.push({ decision: 'uncovered', reason: `tsc ${target} rosso solo su file non toccati` });
      continue;
    }
    return {
      logs,
      block: true,
      reason:
        `Typecheck rosso in ${target} su file toccati in questo turno:\n` +
        `${errors.slice(0, REASON_LINES).join('\n')}\n` +
        'Correggi gli errori prima di chiudere il turno (interruttore: HARNESS_TYPECHECK_GATE=0).',
    };
  }
  return { logs };
}

/**
 * The project's own checks (`checks` in harness.config.json): any compiler, type checker or linter.
 * It blocks only when the output names a file touched in this turn: an error that was already there
 * is logged, not charged to this turn.
 */
export function projectGate({ touched, root, checks = projectConfig(root).checks, run = defaultRun }) {
  const rel = touched.map((file) => path.relative(root, file).split(path.sep).join('/')).filter((p) => p && !p.startsWith('..'));
  const logs = [];
  for (const { files, run: command } of checks) {
    const mine = rel.filter((file) => files.some((ext) => file.endsWith(ext)));
    if (!mine.length || !plainCommand(command)) continue;
    const [program, ...args] = command.trim().split(/\s+/);
    const result = run(program, args, { cwd: root, timeout: CHECK_TIMEOUT_MS });
    const failure = failedToRun(result);
    if (failure) {
      logs.push({ decision: 'error', reason: `${command}: ${failure}` });
      continue;
    }
    if (result.status === 0) continue;
    const lines = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/);
    // Tools print paths from their own directory: `orders/total.go:4` for services/api/orders/total.go.
    const names = (line, file) => (line.match(/[\w@+./\\-]+\.\w+/g) ?? []).map((word) => word.replaceAll('\\', '/').replace(/^\.\//, '')).some((word) => word === file || file.endsWith(`/${word}`) || word.endsWith(`/${file}`));
    const at = lines.findIndex((line) => mine.some((file) => names(line, file)));
    if (at < 0) {
      logs.push({ decision: 'uncovered', reason: `${command} rosso solo su file non toccati` });
      continue;
    }
    return {
      logs,
      block: true,
      reason:
        `Controllo rosso su file toccati in questo turno: ${command}\n${lines.slice(Math.max(0, at - 2), at + REASON_LINES).join('\n').trim()}\n` +
        'Correggi gli errori prima di chiudere il turno (interruttore: HARNESS_CHECKS_GATE=0).',
    };
  }
  return { logs };
}

const normalize = (text) =>
  String(text)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Decisive lines claimed by a message (D3): a line that starts with a pattern, or a line inside a
 * ``` block that contains one. Table rows and inline backticks in prose are quotes, not claims.
 */
export function claimedLines(message) {
  const claims = [];
  let fenced = false;
  for (const raw of String(message ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (!line || /^\|/.test(line)) continue;
    const claimed = fenced
      ? DECISIVE_PATTERNS.some((p) => p.test(line))
      : DECISIVE_PATTERNS.some((p) => p.exec(line)?.index === 0);
    if (claimed) claims.push(normalize(line));
  }
  return [...new Set(claims)];
}

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('\n')
      : '';

/** Whether a Read/Grep/Glob result is tool output saved aside rather than a repository file. */
function isSavedOutput(file, transcriptPath) {
  if (!file) return false;
  const resolved = path.resolve(file);
  const sessionDir = path.join(path.dirname(transcriptPath), path.basename(transcriptPath, '.jsonl'));
  return (
    resolved.startsWith(path.join(sessionDir, 'tool-results') + path.sep) ||
    // macOS writes the same folder as /private/tmp.
    /^(?:\/private)?\/tmp\/claude-[^/]+\/.*\/tasks\//.test(resolved)
  );
}

/**
 * Every text a tool really printed in these entries: tool results (not Read/Grep/Glob of repository
 * files, which would let CLAUDE.md's own table vouch for a claim), Bash stdout, output persisted to
 * a file because it was long, and the <result> of background task notifications.
 */
export function evidenceTexts(entries, transcriptPath, readFile = (f) => readFileSync(f, 'utf8')) {
  const uses = new Map(toolUses(entries).map((use) => [use.id, use]));
  const texts = [];
  for (const entry of entries) {
    const notification = [entry?.attachment?.prompt, typeof entry?.message?.content === 'string' ? entry.message.content : '']
      .filter((t) => typeof t === 'string' && t.includes('<task-notification>'));
    for (const text of notification) {
      for (const match of text.matchAll(/<result>([\s\S]*?)<\/result>/g)) texts.push(match[1]);
    }
    if (entry?.type !== 'user' || !Array.isArray(entry.message?.content)) continue;
    for (const block of entry.message.content) {
      if (block?.type !== 'tool_result') continue;
      const use = uses.get(block.tool_use_id);
      if (use && SEARCH_TOOLS.has(use.name)) {
        const target = use.input?.file_path ?? use.input?.path;
        if (!isSavedOutput(target, transcriptPath)) continue;
      }
      texts.push(textOf(block.content));
    }
    const result = entry.toolUseResult;
    if (result && typeof result === 'object') {
      if (typeof result.stdout === 'string') texts.push(result.stdout);
      if (typeof result.persistedOutputPath === 'string') {
        try {
          texts.push(readFile(result.persistedOutputPath).slice(0, MAX_PERSISTED_BYTES));
        } catch {
          // A persisted output that is gone proves nothing; the other sources still count.
        }
      }
    }
  }
  return texts.map(normalize);
}

/** Evidence gate (D3): every decisive line of the final message exists in some tool output. */
export function evidenceGate({ message, turn, whole, transcriptPath, readFile }) {
  const claims = claimedLines(message);
  if (!claims.length) return null;
  const inTurn = evidenceTexts(turn, transcriptPath, readFile);
  let inSession = null;
  const missing = claims.filter((claim) => {
    if (inTurn.some((text) => text.includes(claim))) return false;
    inSession ??= evidenceTexts(whole, transcriptPath, readFile);
    return !inSession.some((text) => text.includes(claim));
  });
  if (!missing.length) return null;
  return {
    block: true,
    reason:
      `Riga decisiva senza prova: ${missing.map((line) => `«${line}»`).join(', ')} non compare ` +
      "nell'output di nessun comando di questa sessione. Rilancia il comando e incolla la riga vera; " +
      'se è un esempio, citalo con backtick inline (interruttore: HARNESS_EVIDENCE_GATE=0).',
  };
}

// One file per session: two sessions that block in turn must not reset each other's count.
function counterFile(gitDir, gate, sessionId) {
  const session = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 16);
  return path.join(gitDir, 'harness-stop-gates', `${gate}.${session}.json`);
}

/** Consecutive-block counter (D4): the fourth block in a row of one session is released. */
export function countBlock(gitDir, gate, sessionId) {
  const file = counterFile(gitDir, gate, sessionId);
  let state = null;
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    state = null;
  }
  const consecutive = (state?.consecutive ?? 0) + 1;
  const released = consecutive > MAX_CONSECUTIVE_BLOCKS;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ consecutive: released ? 0 : consecutive })}\n`);
  return { released, consecutive };
}

export function resetCounter(gitDir, gate, sessionId) {
  rmSync(counterFile(gitDir, gate, sessionId), { force: true });
}

export function appendLog(gitDir, gate, decision, reason, now) {
  const entry = { ts: new Date(now()).toISOString(), hook: gate, decision, reason: String(reason).slice(0, 200) };
  try {
    appendFileSync(path.join(gitDir, 'harness-blocks.log'), `${JSON.stringify(entry)}\n`);
  } catch {
    // A read-only .git must never turn a gate into a crash.
  }
}

function defaultGitDir(cwd) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' });
  return result.status === 0 ? path.resolve(cwd, result.stdout.trim()) : null;
}

export function defaultRepoRoot(cwd) {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : cwd;
}

/**
 * Runs every local gate on the Stop hook input. Returns `{ block: true, reason }` for the first gate
 * that blocks, otherwise `{ block: false }`, with `waiting` or `notice` from the open-work gate. All side effects are injectable for tests.
 */
export function runLocalGates(input, deps = {}) {
  const {
    env = process.env,
    now = Date.now,
    run = defaultRun,
    exists = existsSync,
    gitDir: resolveGitDir = defaultGitDir,
    repoRoot: resolveRepoRoot = defaultRepoRoot,
  } = deps;
  const cwd = input?.cwd || env.CLAUDE_PROJECT_DIR || process.cwd();
  const gitDir = resolveGitDir(cwd);
  if (!gitDir) {
    process.stderr.write('stop-gates: git-common-dir non trovato, gate locali saltati\n');
    return { block: false };
  }
  const log = (gate, decision, reason) => appendLog(gitDir, gate, decision, reason, now);

  let turn;
  try {
    turn = readTurn(input.transcript_path);
  } catch (error) {
    // harness:verify starts its children with --no-session-persistence: no transcript, no fault.
    if (env.HARNESS_VERIFY_CHILD && error?.code === 'ENOENT') return { block: false };
    log('stop-gates', 'error', `transcript illeggibile: ${error instanceof Error ? error.message : error}`);
    return { block: false };
  }

  const gates = [
    {
      name: 'typecheck-gate',
      enabled: env.HARNESS_TYPECHECK_GATE !== '0',
      check: () =>
        typecheckGate({ touched: touchedFiles(turn.turn, cwd), root: resolveRepoRoot(cwd), run, exists }),
    },
    {
      name: 'checks-gate',
      enabled: env.HARNESS_CHECKS_GATE !== '0',
      check: () => projectGate({ touched: touchedFiles(turn.turn, cwd), root: resolveRepoRoot(cwd), run }),
    },
    {
      name: 'evidence-gate',
      enabled: env.HARNESS_EVIDENCE_GATE !== '0',
      check: () =>
        evidenceGate({
          message: input.last_assistant_message,
          turn: turn.turn,
          whole: turn.whole,
          transcriptPath: input.transcript_path,
        }),
    },
  ];

  for (const gate of gates) {
    if (!gate.enabled) continue;
    let result;
    try {
      result = gate.check();
    } catch (error) {
      log(gate.name, 'error', error instanceof Error ? error.message : String(error));
      continue;
    }
    for (const entry of result?.logs ?? []) log(gate.name, entry.decision, entry.reason);
    let released;
    try {
      if (!result?.block) {
        resetCounter(gitDir, gate.name, input.session_id ?? null);
        continue;
      }
      ({ released } = countBlock(gitDir, gate.name, input.session_id ?? null));
    } catch (error) {
      // Without a counter a block could repeat forever: let the Stop go, as for any gate failure.
      log(gate.name, 'error', `contatore: ${error instanceof Error ? error.message : error}`);
      continue;
    }
    if (released) {
      log(gate.name, 'released', `rilasciato dopo ${MAX_CONSECUTIVE_BLOCKS} blocchi: ${result.reason}`);
      continue;
    }
    log(gate.name, 'block', result.reason);
    return { block: true, reason: result.reason };
  }

  // Last: there is no point in moving on while the code of this turn is red. A ticket worker of
  // harness/run start is held by its coordinator, a verifier child by nobody.
  if (env.HARNESS_WORK_GATE === '0' || env.HARNESS_RUN_TICKET || env.HARNESS_VERIFY_CHILD) return { block: false };
  try {
    const work = workGate(input, { dir: gitDir, main: turn.main });
    if (work.block) log('work-gate', 'block', work.reason);
    return work;
  } catch (error) {
    log('work-gate', 'error', error instanceof Error ? error.message : String(error));
    return { block: false };
  }
}
