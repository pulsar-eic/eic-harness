#!/usr/bin/env node
// Stop-time Codex review with a circuit breaker.
//
// Replaces the plugin's own gate (disabled with `codex-companion setup --disable-review-gate`)
// and reuses its prompt and task runner. A real `BLOCK:` answer still blocks the turn.
// An infrastructure failure (quota, auth, timeout, empty output) does not: it opens the
// breaker until Codex's own "try again at" time, or for an exponential backoff, and records
// the review as ABSENT so nobody later mistakes it for a review that ran.
//
// The local gates of stop-gates.mjs run first, whatever HARNESS_CODEX_STOP_GATE says: when one blocks,
// Codex does not start (no review spent on code that does not typecheck).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { recordAllow, recordBlock, reviewScope } from './review-findings.mjs';
import { appendLog, defaultRepoRoot, readTurn, runLocalGates as defaultRunLocalGates } from './stop-gates.mjs';

// The Stop hook is registered with `timeout: 900` (.claude/settings.json): the Codex task gets what
// the local gates left of it, minus a margin to record the review as ABSENT before the hook dies.
const HOOK_TIMEOUT_MS = 900 * 1000;
const HOOK_MARGIN_MS = 60 * 1000;
const TASK_TIMEOUT_MIN_MS = 60 * 1000;
const PROBE_TIMEOUT_MS = 60 * 1000;
const BACKOFF_MIN_MS = 15 * 60 * 1000;
const BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// "try again at Sep 27th, 2026 6:16 PM." -> local Date, or null.
export function parseRetryAt(text) {
  const match =
    /try again at (\w{3})\w*\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP]M)/i.exec(
      String(text ?? ''),
    );
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].toLowerCase());
  if (month < 0) return null;
  let hour = Number(match[4]) % 12;
  if (match[6].toUpperCase() === 'PM') hour += 12;
  return new Date(Number(match[3]), month, Number(match[2]), hour, Number(match[5]));
}

export function parseReviewOutput(rawOutput) {
  const report = String(rawOutput ?? '').trim();
  const firstLine = report.split(/\r?\n/, 1)[0].trim();
  if (firstLine.startsWith('ALLOW:')) return { verdict: 'allow' };
  if (firstLine.startsWith('BLOCK:')) {
    return { verdict: 'block', reason: report.slice('BLOCK:'.length).trim() || firstLine };
  }
  return { verdict: 'failed', reason: firstLine ? `unexpected answer: ${firstLine}` : 'no output' };
}

// The last non-empty line of a failed task: "task exit 1" alone left an outage
// without a cause anyone could check afterwards. A line with no letter or digit says nothing, so it is skipped.
export function decisiveLine(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /[A-Za-z0-9]/.test(line));
  return (lines.at(-1) ?? 'no output').slice(0, 160);
}

// A failed companion task still prints its result as JSON on stdout:
// the message is in `error` or `rawOutput`, not in the last line.
export function failureText(task) {
  const stderr = String(task.stderr ?? '').trim();
  if (stderr) return decisiveLine(stderr);
  try {
    const parsed = JSON.parse(task.stdout);
    const message = parsed?.error?.message ?? parsed?.error ?? parsed?.rawOutput;
    if (message) return decisiveLine(typeof message === 'string' ? message : JSON.stringify(message));
  } catch {
    // Not JSON: fall through to the last line.
  }
  return decisiveLine(task.stdout);
}

export function taskTimeoutMs(elapsedMs) {
  return Math.max(TASK_TIMEOUT_MIN_MS, HOOK_TIMEOUT_MS - elapsedMs - HOOK_MARGIN_MS);
}

export function nextBackoffMs(previousMs) {
  if (!previousMs) return BACKOFF_MIN_MS;
  return Math.min(previousMs * 2, BACKOFF_MAX_MS);
}

// Pure decision: everything with side effects is injected.
export function decide({ now, breaker, runTask, probe }) {
  if (breaker?.retryAt && now < Date.parse(breaker.retryAt)) {
    return { block: false, absent: true, reason: `breaker open until ${breaker.retryAt}`, breaker };
  }
  const task = runTask();
  if (task.verdict === 'allow') return { block: false, absent: false, breaker: null };
  if (task.verdict === 'block') return { block: true, reason: task.reason, breaker: null };
  // Not a fault of Codex: the breaker stays as it is.
  if (task.verdict === 'skipped') return { block: false, absent: true, reason: task.reason, breaker };

  const probeText = probe();
  const retryAt = parseRetryAt(probeText);
  const backoffMs = retryAt ? null : nextBackoffMs(breaker?.backoffMs);
  const until = retryAt ?? new Date(now + backoffMs);
  const cause = retryAt ? 'usage limit' : task.reason;
  return {
    block: false,
    absent: true,
    reason: `${cause}; breaker open until ${until.toISOString()}`,
    breaker: { retryAt: until.toISOString(), backoffMs, cause },
  };
}

export function latestPluginRoot() {
  const base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins/cache/openai-codex/codex');
  if (!existsSync(base)) return null;
  const versions = readdirSync(base)
    .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return versions.length ? path.join(base, versions.at(-1)) : null;
}

function gitDir(cwd) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' });
  return result.status === 0 ? path.resolve(cwd, result.stdout.trim()) : null;
}

// What a review would look at: HEAD, the uncommitted diff and the untracked files. null: cannot tell.
export function treeState(cwd) {
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 256 << 20 });
    if (result.status !== 0) throw new Error('git');
    return result.stdout;
  };
  try {
    const top = git('rev-parse', '--show-toplevel').trim();
    const diff = git('diff', 'HEAD', '--binary', '--no-ext-diff');
    const hash = createHash('sha256').update(git('rev-parse', 'HEAD')).update(diff);
    const untracked = git('ls-files', '--others', '--exclude-standard', '-z', '--full-name', top).split('\0').filter(Boolean);
    for (const name of untracked) {
      const stat = lstatSync(path.join(top, name), { throwIfNoEntry: false });
      hash.update(`${name}\0${stat?.size}\0${stat?.mtimeMs}\0`);
    }
    return {
      state: hash.digest('hex'),
      file: path.join(git('rev-parse', '--absolute-git-dir').trim(), 'harness-reviewed.json'),
      clean: !diff && !untracked.length,
      headAt: Number(git('log', '-1', '--format=%ct')) * 1000,
    };
  } catch {
    return null;
  }
}

const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'Skill', 'WebSearch', 'WebFetch', 'AskUserQuestion', 'ToolSearch', 'TodoWrite']);

/**
 * What this checkout knows of its trees: `state` had an ALLOW, `absent` was already reported as not
 * reviewed, `seen` was there at `seenAt` before any work, and was not reviewed either.
 */
function readTree(tree) {
  try {
    return JSON.parse(readFileSync(tree.file, 'utf8')) ?? {};
  } catch {
    return null;
  }
}

function writeTree(tree, known) {
  try {
    if (tree) writeFileSync(tree.file, `${JSON.stringify(known)}\n`);
  } catch {
    // A read-only .git costs one more review, never a turn.
  }
}

const markReviewed = (tree) => writeTree(tree, { state: tree?.state });

// A turn that changed nothing has nothing to review. The first time in a checkout there is no state to
// compare with: what counts is whether this session, not only this turn (Esc runs no Stop), could have
// written. A tree is recorded as reviewed without a review only when it holds no work: clean, with a
// HEAD older than the session. Other code that was already there is only marked as seen: it is due
// when the tree changes, or to a session that was writing before then.
function nothingToReview(tree, transcript) {
  if (!tree) return false;
  const known = readTree(tree);
  if (known?.state === tree.state) return true;
  if (known && known.seen !== tree.state) return false;
  try {
    const { whole } = readTurn(transcript);
    const writes = whole.filter((entry) => entry?.type === 'assistant' && Array.isArray(entry.message?.content) &&
      entry.message.content.some((block) => block?.type === 'tool_use' && !READ_ONLY.has(block.name)));
    if (known) return writes.every((entry) => Date.parse(entry.timestamp) >= known.seenAt);
    // Git keeps whole seconds.
    const began = Math.floor(Date.parse(whole.find((entry) => entry?.timestamp)?.timestamp) / 1000) * 1000;
    if (tree.clean && (!writes.length || tree.headAt < began)) markReviewed(tree);
    else if (writes.length) return false;
    else writeTree(tree, { state: null, seen: tree.state, seenAt: Date.now() });
    return true;
  } catch {
    return false;
  }
}

// The review model is the project's `review_model` in .codex/config.toml, the same one
// `codex review` (harness:review) reads; the companion task needs it passed explicitly.
export function reviewModel(cwd) {
  try {
    const text = readFileSync(path.join(cwd, '.codex/config.toml'), 'utf8');
    return /^review_model\s*=\s*"([^"]+)"/m.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}

// The plugin's app-server broker outlives the review, with every MCP server it started: seven of
// them held 4.7 GB for up to four days. The plugin stops a broker only at SessionEnd and looks for
// it under CLAUDE_PLUGIN_DATA, which a project hook does not have, so it never finds the ones this
// gate starts. The conversation stays in ~/.codex/sessions: only the memory is given back.
// The full plugin path: another program may have a script with the same name.
const BROKER_LINE =
  /^\s*(\d+)\s+\S*node\s+\S*\/plugins\/cache\/openai-codex\/codex\/[^/\s]+\/scripts\/app-server-broker\.mjs serve --endpoint unix:(\S+)/;

export function brokerProcesses(psOutput) {
  return psOutput
    .split('\n')
    .map((line) => BROKER_LINE.exec(line))
    .filter(Boolean)
    .map(([, pid, socket]) => ({ pid: Number(pid), socket }));
}

function listBrokers() {
  const ps = spawnSync('ps', ['-ww', '-eo', 'pid=,args='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return ps.status === 0 ? brokerProcesses(ps.stdout) : [];
}

// A running review keeps a connection open for its whole life. The listening socket and every
// accepted one carry the socket path. null: cannot tell, so the caller must keep the broker.
export function brokerClients({ pid, socket }, { platform = process.platform, spawn = spawnSync } = {}) {
  let names;
  if (platform === 'linux') {
    try {
      names = readFileSync('/proc/net/unix', 'utf8').split('\n').map((line) => line.split(/\s+/).at(-1));
    } catch {
      return null;
    }
  } else {
    const lsof = spawn('lsof', ['-a', '-U', '-p', String(pid), '-Fn'], { encoding: 'utf8', timeout: 5000 });
    // A partial list could show the listening socket alone and pass a busy broker for idle.
    if (lsof.error || lsof.status !== 0 || String(lsof.stderr ?? '').trim()) return null;
    names = String(lsof.stdout ?? '').split('\n').map((line) => line.slice(1));
  }
  const open = names.filter((name) => name === socket).length;
  return open ? open - 1 : null;
}

// Two looks one second apart: a review that has just started its broker connects in between.
export async function closeIdleBrokers({
  list = listBrokers,
  clients = brokerClients,
  wait = () => new Promise((resolve) => setTimeout(resolve, 1000)),
  kill = (pid) => process.kill(pid, 'SIGTERM'),
} = {}) {
  const idle = list().filter((broker) => clients(broker) === 0);
  if (!idle.length) return [];
  await wait();
  const closed = [];
  for (const broker of idle) {
    if (clients(broker) !== 0) continue;
    try {
      // The broker shuts its Codex app-server down on SIGTERM.
      kill(broker.pid);
      closed.push(broker.pid);
    } catch {
      // Already gone.
    }
  }
  return closed;
}

function otherReviewRunning() {
  const found = spawnSync('pgrep', ['-f', 'codex-companion.mjs task'], { encoding: 'utf8' });
  return found.status === 0 && String(found.stdout).trim() !== '';
}

// Each review thread also opens an Engram session whose only prompt is the review task; killing
// the mcp leaves it active, and 111 of them made Engram refuse writes. Closing is keyed on that prompt, so a working session is never touched.
export const GATE_PROMPT_LIKE = '%Run a stop-gate review of the previous Claude turn%';

export function closeGateSessions(dbPath = path.join(os.homedir(), '.engram', 'engram.db')) {
  if (!existsSync(dbPath)) return 0;
  let db;
  try {
    // Loaded here, not at import: Node without node:sqlite must not disable the whole gate.
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    db = new DatabaseSync(dbPath);
    db.exec('PRAGMA busy_timeout = 5000');
    const result = db
      .prepare(
        `UPDATE sessions SET ended_at = datetime('now')
         WHERE ended_at IS NULL
           AND EXISTS (SELECT 1 FROM user_prompts p WHERE p.session_id = sessions.id AND p.content LIKE ?)
           AND NOT EXISTS (SELECT 1 FROM user_prompts p WHERE p.session_id = sessions.id AND p.content NOT LIKE ?)`,
      )
      .run(GATE_PROMPT_LIKE, GATE_PROMPT_LIKE);
    return Number(result.changes);
  } catch {
    // Engram absent, locked or on another schema: the review result stands.
    return 0;
  } finally {
    db?.close();
  }
}

async function closeFinishedReviews() {
  // While another review runs, its Engram session is live: end none.
  if (!otherReviewRunning()) closeGateSessions();
  await closeIdleBrokers();
}

const blockLine = (reason) => `${JSON.stringify({ decision: 'block', reason })}\n`;

/** The whole Stop hook on a parsed input. Every side effect is injectable for tests. */
export async function run(input, deps = {}) {
  const { stdout = (text) => process.stdout.write(text) } = deps;
  const said = [];
  let notice;
  try {
    notice = await review(input, { ...deps, stdout: (text) => said.push(text) });
  } finally {
    // One JSON answer per hook: a block already explains itself.
    if (said.length) said.forEach((text) => stdout(text));
    else if (notice) stdout(`${JSON.stringify({ systemMessage: notice })}\n`);
  }
}

// Returns the message for the user, if any.
async function review(input, deps) {
  const {
    env = process.env,
    now = Date.now,
    spawn = spawnSync,
    closeReviews = closeFinishedReviews,
    runLocalGates = defaultRunLocalGates,
    pluginRoot: resolvePluginRoot = latestPluginRoot,
    gitDir: resolveGitDir = gitDir,
    stdout,
    stderr = (text) => process.stderr.write(text),
  } = deps;
  const started = now();
  const cwd = input.cwd || env.CLAUDE_PROJECT_DIR || process.cwd();

  const local = runLocalGates(input, { env, now });
  if (local?.block) {
    stdout(blockLine(local.reason));
    return;
  }
  const notice = local?.notice;
  // Background work will wake the session: the turn is not over, so there is nothing to review yet.
  if (local?.waiting || env.HARNESS_CODEX_STOP_GATE === '0') return notice;
  // Read before the review: what changes while it runs is still to be reviewed.
  const tree = treeState(cwd);
  if (nothingToReview(tree, input.transcript_path)) return notice;

  const pluginRoot = resolvePluginRoot();
  const dir = resolveGitDir(cwd);
  if (!dir) return notice;
  const breakerFile = path.join(dir, 'codex-gate-breaker.json');
  // Once per tree: a question asked while Codex is away adds nothing. False when it was already said.
  const recordAbsent = (reason) => {
    const known = tree && readTree(tree);
    if (tree && known?.absent === tree.state) return false;
    const head = spawn('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8' });
    appendFileSync(
      path.join(dir, 'codex-review-absent.log'),
      `${new Date(now()).toISOString()} ${String(head.stdout ?? '').trim()} review Codex ASSENTE: ${reason}\n`,
    );
    stderr(`review Codex ASSENTE: ${reason}\n`);
    // Without a state the next question would take this tree for one that needs no review.
    if (tree) writeTree(tree, { state: null, ...known, absent: tree.state });
    return true;
  };
  // A plugin that is not on disk is an absent review, not a silent pass: once its cache
  // had been gone for days and harness:metrics still counted zero absences.
  if (!pluginRoot) {
    recordAbsent('plugin codex@openai-codex not installed');
    return notice;
  }
  let breaker = null;
  try {
    breaker = JSON.parse(readFileSync(breakerFile, 'utf8'));
  } catch {
    // Absent, or torn by a hook killed while writing: a review more, never one less.
  }

  const last = String(input.last_assistant_message ?? '').trim();
  const model = reviewModel(defaultRepoRoot(cwd));
  let prompt;
  try {
    const { loadPromptTemplate, interpolateTemplate } = await import(
      pathToFileURL(path.join(pluginRoot, 'scripts/lib/prompts.mjs')).href
    );
    prompt = interpolateTemplate(loadPromptTemplate(pluginRoot, 'stop-review-gate'), {
      CLAUDE_RESPONSE_BLOCK: last ? `Previous Claude response:\n${last}` : '',
    });
  } catch (error) {
    // A plugin half removed or changed.
    const reason = `plugin non leggibile: ${String(error?.message ?? error).split('\n')[0]}`;
    if (recordAbsent(reason)) appendLog(dir, 'codex-stop-gate', 'error', reason, now);
    return notice;
  }
  prompt += '\nFor BLOCK, list each finding as a separate "- " bullet after the summary. Include file, lines and regression. Omit secrets and personal data.';

  const left = () => HOOK_TIMEOUT_MS - (now() - started);
  let scope;
  let report = '';
  let thread;
  const result = decide({
    now: now(),
    breaker,
    runTask: () => {
      if (left() < TASK_TIMEOUT_MIN_MS + HOOK_MARGIN_MS) return { verdict: 'skipped', reason: 'i controlli locali non hanno lasciato tempo alla review' };
      // Capture the reviewed revision before other sessions can advance HEAD.
      try {
        scope = reviewScope(cwd);
      } catch {
        scope = null;
      }
      const task = spawn(
        process.execPath,
        [path.join(pluginRoot, 'scripts/codex-companion.mjs'), 'task', '--json', ...(model ? ['--model', model] : []), prompt],
        { cwd, encoding: 'utf8', timeout: taskTimeoutMs(now() - started) },
      );
      if (task.status !== 0) {
        return { verdict: 'failed', reason: `task exit ${task.status}: ${failureText(task)}` };
      }
      try {
        const answer = JSON.parse(task.stdout);
        report = String(answer?.rawOutput ?? '').trim();
        thread = answer?.threadId;
        return parseReviewOutput(report);
      } catch {
        return { verdict: 'failed', reason: 'invalid JSON' };
      }
    },
    probe: () => {
      const probe = spawn('codex', ['exec', '--skip-git-repo-check', 'reply: ok'], {
        cwd,
        encoding: 'utf8',
        input: '',
        // After a task that timed out only the margin is left, and the outcome is still to be written.
        timeout: Math.min(PROBE_TIMEOUT_MS, Math.max(1000, left() - HOOK_MARGIN_MS / 2)),
      });
      return `${probe.stdout ?? ''}\n${probe.stderr ?? ''}`;
    },
  });

  if (result.breaker !== breaker) {
    writeFileSync(breakerFile, result.breaker ? `${JSON.stringify(result.breaker)}\n` : 'null\n');
  }
  if (result.absent) {
    recordAbsent(result.reason);
  } else if (result.block) {
    let tracking;
    try {
      if (!scope) throw new Error('Git unavailable');
      const ids = recordBlock(scope, result.reason, thread);
      tracking = 'Rilievi in ordine: ' + ids.join(', ') +
        '. Dopo correzione e PASS usa node harness/review-findings.mjs resolve <id> <sha-fix>.';
    } catch {
      tracking = 'Registro Codex non disponibile. Conserva i rilievi in RESUME.md prima della pausa.';
      stderr(tracking + '\n');
    }
    stdout(blockLine(`Codex stop-time review: ${result.reason}\n\n${tracking}`));
  } else {
    // Only an ALLOW: a BLOCK left as it is comes back at the next Stop.
    markReviewed(tree);
    try {
      if (!scope) throw new Error('Git unavailable');
      recordAllow(scope, report.slice('ALLOW:'.length).trim(), thread);
    } catch {
      stderr('Registro Codex non disponibile: ALLOW non salvato.\n');
    }
  }
  // Last: the outcome is on disk before the review gives its memory back.
  await closeReviews();
  return notice;
}

async function main() {
  const raw = readFileSync(0, 'utf8').trim();
  await run(raw ? JSON.parse(raw) : {});
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    // Never trap the session on the gate's own failure.
    process.stderr.write(`codex-stop-gate: ${error instanceof Error ? error.message : error}\n`);
  });
}
