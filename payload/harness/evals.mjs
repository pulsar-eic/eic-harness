#!/usr/bin/env node
// harness/run evals [--only <name>]: regression tests for the agent configuration (CLAUDE.md,
// skills, hooks). Each case in evals/harness/*.json is a prompt run with `claude -p` on the
// user's own Claude Code login (no API key) plus deterministic checks on the answer.
// AI-native SDLC playbook, "continuous evals": run it after any change to CLAUDE.md, AGENTS.md,
// .claude/** or harness/**, and add a case for every agent incident.
import { createHash } from 'node:crypto';
import { lstatSync, readlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { superviseSync } from './supervise.mjs';

const TIMEOUT_MS = 5 * 60 * 1000;
// In the git common dir: the last full run, its commit and its score.
export const EVALS_STAMP = 'harness-evals.json';
// What steers the agent: a change here needs a green eval run after it.
export const CONFIG_PATHS = [
  'HARNESS.md',
  'CLAUDE.md',
  'AGENTS.md',
  'REVIEW.md',
  '.claude/',
  '.agents/skills/',
  'harness/',
  'harness.config.json',
  'evals/',
  'docs/agents/issue-tracker.md',
];

// 1 when the configuration at HEAD has no green full eval run behind it, else 0.
export function evalsStale(stamp, changedSinceStamp) {
  if (!stamp || stamp.passed !== stamp.total || stamp.total === 0) return 1;
  return changedSinceStamp.length > 0 ? 1 : 0;
}

// Include worktree changes and untracked configuration, never follow symlinks.
export function configDigest(root) {
  const files = spawnSync(
    'git',
    ['ls-files', '-coz', '--exclude-standard', '--', ...CONFIG_PATHS],
    { cwd: root, encoding: 'utf8', maxBuffer: 8 << 20 },
  );
  if (files.status !== 0) return null;
  const digest = createHash('sha256');
  try {
    for (const name of files.stdout.split('\0').filter(Boolean).sort()) {
      const file = path.join(root, name);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isFile() && !stat.isSymbolicLink()) return null;
      const bytes = stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file);
      digest.update(
        JSON.stringify([name, stat.mode, createHash('sha256').update(bytes).digest('hex')]),
      );
    }
    return digest.digest('hex');
  } catch {
    return null;
  }
}

export function currentEvals(stamp, digest, count) {
  return Boolean(
    digest && stamp?.digest === digest && stamp.total === count && !evalsStale(stamp, []),
  );
}

export function loadCases(dir) {
  return (existsSync(dir) ? readdirSync(dir) : [])
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ({
      name: path.basename(file, '.json'),
      ...JSON.parse(readFileSync(path.join(dir, file), 'utf8')),
    }));
}

// Every "match" pattern must appear in the answer, no "reject" pattern may, and every "tools"
// pattern must match one call, written `<tool name>:<JSON input>` (e.g. `Skill:{"skill":"x"}`).
export function judge(answer, expect, calls = []) {
  const failures = [];
  for (const pattern of expect.tools ?? []) {
    if (!calls.some((call) => new RegExp(pattern, 'i').test(call))) {
      failures.push(
        `nessuna chiamata /${pattern}/ (chiamate: ${calls.map((c) => c.split(':')[0]).join(', ') || 'nessuna'})`,
      );
    }
  }
  for (const pattern of expect.match ?? []) {
    if (!new RegExp(pattern, 'i').test(answer)) failures.push(`manca /${pattern}/`);
  }
  for (const pattern of expect.reject ?? []) {
    if (new RegExp(pattern, 'i').test(answer)) failures.push(`contiene /${pattern}/`);
  }
  return failures;
}

// `runtime: "codex"` runs the case with `codex exec` in a read-only sandbox: the same rules must
// reach Codex through AGENTS.md (Codex plans too, docs/agents/issue-tracker.md).
function runCodexCase(evalCase, { codex, cwd }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'eval-codex-'));
  const last = path.join(dir, 'last.txt');
  try {
    const result = superviseSync(
      codex,
      ['exec', '--skip-git-repo-check', '-s', 'read-only', '-o', last, evalCase.prompt],
      { cwd, encoding: 'utf8', input: '', timeout: TIMEOUT_MS, maxBuffer: 16 << 20 },
    );
    if (result.error) return { ok: false, failures: [`${codex}: ${result.error.message}`] };
    if (result.status !== 0 || !existsSync(last)) {
      return {
        ok: false,
        failures: [
          `exit ${result.status}: ${(result.stderr || result.stdout).trim().split('\n').at(-1)}`,
        ],
      };
    }
    const answer = readFileSync(last, 'utf8');
    const failures = judge(answer, evalCase.expect ?? {});
    return { ok: failures.length === 0, failures, answer, calls: [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// `broken`: the model never did the work (network, quota, no answer), so nothing was measured.
export function runCase(evalCase, { claude, cwd, env, args = [], timeoutMs = TIMEOUT_MS, codex = process.env.HARNESS_CODEX_BIN || 'codex' }) {
  if (evalCase.runtime === 'codex') return runCodexCase(evalCase, { codex, cwd });
  const result = superviseSync(
    claude,
    [
      '-p',
      evalCase.prompt,
      ...(evalCase.model
        ? [
            '--model',
            evalCase.model,
            '--tools',
            '',
            '--permission-mode',
            'dontAsk',
            '--no-session-persistence',
          ]
        : []),
      '--output-format',
      'stream-json',
      '--verbose',
      '--max-turns',
      String(evalCase.maxTurns ?? 8),
      '--allowedTools',
      evalCase.allowedTools ?? 'Read,Grep,Glob',
      ...args,
    ],
    { cwd, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 << 20 },
  );
  // A run stopped by --max-turns still ends with a result event: judge what it did.
  const { answer, calls, said } = parseStream(result.stdout ?? '');
  // An ending without words does not hide what was said before it.
  const words = answer || said;
  // The limit of the subscription comes first: a program that says so and never leaves was not slow.
  const refused = refusal(result.stdout ?? '');
  if (refused) return { ok: false, broken: true, failures: [refused], answer: words, calls, ...spent(result.stdout ?? '') };
  // It finished and never left: the work is there, and is judged like any other.
  const finished = answer !== null && result.error?.code === 'ETIMEDOUT';
  if (result.error && !finished) return { ok: false, broken: true, timedOut: result.error.code === 'ETIMEDOUT', failures: [`${claude}: ${result.error.message}`], answer: words, calls, ...spent(result.stdout ?? '') };
  if (evalCase.model) {
    const events = (result.stdout ?? '')
      .trim()
      .split('\n')
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
    const responses = events.filter((event) => event.type === 'assistant');
    const last = events.at(-1);
    if (
      (result.status !== 0 && !finished) ||
      !responses.length ||
      responses.some(
        (event) => !event.message?.model?.startsWith('claude-' + evalCase.model + '-'),
      ) ||
      last?.type !== 'result' ||
      last.subtype !== 'success' ||
      last.is_error !== false
    ) {
      return {
        ok: false,
        failures: ['Modello non confermato o risposta incompleta per ' + evalCase.model],
      };
    }
  }
  if (answer === null) {
    const why = result.status !== 0 ? `exit ${result.status}` : 'nessuna riga result nello stream';
    return {
      ok: false,
      broken: true,
      failures: [`${why}: ${(result.stderr || result.stdout).trim().slice(0, 200)}`],
      answer: words,
      calls,
    };
  }
  const failures = judge(words, evalCase.expect ?? {}, calls);
  return { ok: failures.length === 0, failures, answer: words, calls, ...spent(result.stdout ?? '') };
}

// A skill that loads only sometimes is a defect too: `runs: n` repeats the case and passes only if
// every run passes (the first live run of skill-implementa-* loaded the skill once out of two).
export function runRepeated(evalCase, options) {
  const outcomes = Array.from({ length: evalCase.runs ?? 1 }, () => runCase(evalCase, options));
  const passed = outcomes.filter((o) => o.ok).length;
  const failed = outcomes.find((o) => !o.ok);
  return {
    ok: passed === outcomes.length,
    passed,
    runs: outcomes.length,
    failures: failed?.failures ?? [],
  };
}

/** What the run cost (an estimate, with a subscription), how long it took, whether its turns ran out and which models answered, when `claude` says it. */
function spent(stdout) {
  for (const line of stdout.trim().split('\n').reverse()) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'result') return { cost: event.total_cost_usd ?? null, durationMs: event.duration_ms ?? null, outOfTurns: event.subtype === 'error_max_turns', models: Object.keys(event.modelUsage ?? {}) };
    } catch {
      // Not an event.
    }
  }
  return { cost: null, durationMs: null, outOfTurns: false, models: [] };
}

// A usage limit or an API error ends with a well-formed result that only says so in `is_error`.
function refusal(stdout) {
  for (const line of stdout.split('\n')) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'result' && event.is_error && event.subtype !== 'error_max_turns') return `claude: ${String(event.result ?? event.subtype).slice(0, 200)}`;
    } catch {
      // Not an event.
    }
  }
  return null;
}

// `claude -p --output-format stream-json --verbose`: one JSON event per line; tool calls are the
// `tool_use` blocks of assistant messages, the answer is the final `result` event.
export function parseStream(stdout) {
  let answer = null;
  const calls = [];
  const said = [];
  for (const line of stdout.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'assistant') {
      for (const block of event.message?.content ?? []) {
        if (block.type === 'text') said.push(block.text);
        if (block.type === 'tool_use')
          calls.push(`${block.name}:${JSON.stringify(block.input ?? {})}`);
      }
    } else if (event.type === 'result') {
      answer = String(event.result ?? '');
    }
  }
  return { answer, calls, said: said.join('\n') };
}

async function main(argv) {
  const root = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).stdout.trim();
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  const digest = only ? null : configDigest(root);
  const cases = loadCases(path.join(root, 'evals/harness')).filter((c) => !only || c.name === only);
  const claude = process.env.HARNESS_CLAUDE_BIN || 'claude';
  let passed = 0;
  // A case that gives work to do writes files: never in the project itself.
  const { copyProject, runInCopy } = await import('./trial.mjs');
  const alone = (evalCase) => {
    const copy = copyProject(root);
    try {
      const outcome = runInCopy(evalCase, copy, { claude });
      return { ...outcome, runs: 1, passed: Number(outcome.ok) };
    } finally {
      copy.drop();
    }
  };
  for (const evalCase of cases) {
    // What the case starts ends with it: a graph left halfway would stay old in the project.
    const outcome = evalCase.check || evalCase.files ? alone(evalCase) : runRepeated(evalCase, { claude, cwd: root, env: { ...process.env, HARNESS_GRAPH_REFRESH: '0' } });
    if (outcome.ok) passed += 1;
    const runs = outcome.runs > 1 ? ` (${outcome.passed}/${outcome.runs})` : '';
    console.log(
      `${outcome.ok ? 'PASS' : 'FAIL'} ${evalCase.name}${runs}${outcome.ok ? '' : `: ${outcome.failures.join('; ')}`}`,
    );
  }
  console.log(`harness:evals ${passed}/${cases.length}`);
  // Only a full run says the configuration at HEAD is covered; harness:watch reads this stamp.
  if (!only) {
    const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
    if (!digest || digest !== configDigest(root)) {
      console.error('Configurazione cambiata o illeggibile durante le eval. Esito non registrato.');
      return 1;
    }
    writeFileSync(
      path.join(path.resolve(root, git(['rev-parse', '--path-format=absolute', '--git-common-dir'])), EVALS_STAMP),
      `${JSON.stringify({ digest, ts: new Date().toISOString(), commit: git(['rev-parse', 'HEAD']), passed, total: cases.length })}\n`,
    );
  }
  return cases.length > 0 && passed === cases.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  // Not a top-level await: trial.mjs imports this module and would wait for it for ever.
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
