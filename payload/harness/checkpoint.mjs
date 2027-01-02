// Local, per-worktree advisory state. No transcript or prompt is read.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, renameSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { findingsOn } from './errors.mjs';
import { history, ticketCommits } from './next-ticket.mjs';
import { RECOVERED_LOG, reviewedCommits } from './review.mjs';
import { TICKET_PATTERN } from './verified.mjs';

const phases = [
  'PLANNING',
  'READY',
  'IMPLEMENTING',
  'TESTING',
  'VERIFYING',
  'REVIEWING',
  'COMPLETED',
];
// A verified ticket still owes its review: these phases outlive a later commit, such as RESUME.md.
const REVIEW_DUE = new Set(['VERIFYING', 'REVIEWING']);

/** False once a review of the ticket is recorded, or the work went on to a later ticket already reviewed. */
function reviewDue(git, { phase, ticket, head, declared = head }, branch) {
  if (!REVIEW_DUE.has(phase) || !ticket || git('merge-base', declared, 'HEAD') !== declared) return false;
  const log = path.join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), RECOVERED_LOG);
  if (!existsSync(log)) return true;
  const later = new Set(git('rev-list', `${declared}..HEAD`).split('\n'));
  const own = [...ticketCommits(history(git), branch.slice('wt/'.length))].flatMap(([id, commits]) =>
    commits.filter(({ sha }) => id === ticket || later.has(sha)),
  );
  // Older reviews cannot be about these commits: each one read costs a git call.
  const reviewed = reviewedCommits(git, readFileSync(log, 'utf8'), own.reduce((first, { at }) => Math.min(first, at), Infinity));
  return !own.some(({ sha }) => reviewed.has(sha));
}

function state(cwd) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 64 << 20,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const branch = git('branch', '--show-current');
  if (!/^wt\/[a-z0-9][a-z0-9-]*$/.test(branch)) return null;
  const file = path.join(git('rev-parse', '--absolute-git-dir'), 'harness-checkpoint.json');
  const head = git('rev-parse', 'HEAD');
  let previous;
  let due = false;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (
      data.branch === branch &&
      phases.includes(data.phase) &&
      (data.ticket === null || TICKET_PATTERN.test(data.ticket))
    ) {
      due = reviewDue(git, data, branch);
      if ((data.declared ?? data.head) === head || due) previous = data;
    }
  } catch {
    /* Absent or partial checkpoint, use Git. */
  }
  return { file, head, branch, previous, due };
}
export function currentCheckpoint(cwd) {
  const info = state(cwd);
  return info?.previous && { ...info.previous, due: info.due };
}
export function readCheckpoint(cwd) {
  const item = currentCheckpoint(cwd);
  return item
    ? 'Ultima fase indicata ' +
        item.phase +
        ' ' +
        (item.ticket ?? '') +
        '. Verifica diff, prove e review prima di continuare.'
    : '';
}
export function checkpoint(cwd, phase, ticket) {
  const info = state(cwd);
  if (!info) return '';
  if ((phase && !phases.includes(phase)) || (ticket != null && !TICKET_PATTERN.test(ticket)))
    throw new Error('Fase o ticket non valido');
  const { file, head, branch, previous } = info;
  if (phase === 'COMPLETED' && ticket) {
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
    const open = findingsOn(cwd, (ticketCommits(history(git), branch.slice('wt/'.length)).get(ticket) ?? []).map(({ sha }) => sha));
    if (open.length) throw new Error(`${ticket} non è concluso, rilievi Codex aperti: ${open.map(({ id }) => id).join(', ')}. Correggili (harness/run errors fix <id> <sha>) o scartali con il fatto che li smentisce (harness/run errors dismiss <id> '<motivo>').`);
  }
  const data = {
    head,
    // Where the phase was declared: the hook moves `head`, not this.
    declared: phase ? head : (previous?.declared ?? previous?.head ?? head),
    branch,
    phase: phase ?? previous?.phase ?? null,
    ticket: phase ? (ticket ?? null) : (previous?.ticket ?? null),
    at: new Date().toISOString(),
  };
  const temp = file + '.' + process.pid;
  writeFileSync(temp, JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
  return [branch, head.slice(0, 10), data.phase, data.ticket].filter(Boolean).join(' ');
}
if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [phase, ticket] = process.argv.slice(2);
  if (phase === '--hook') {
    const data = JSON.parse(readFileSync(0, 'utf8'));
    if (!data.agent_id && !process.env.HARNESS_VERIFY_CHILD) {
      const result = checkpoint(data.cwd || process.cwd());
      if (data.hook_event_name === 'PreCompact')
        console.log(
          'Conserva obiettivo, decisioni, fase, ticket, diff pertinente, ultima prova, verifier, review e prossimo passo. Riconcilia con Git. ' +
            result,
        );
    }
  } else {
    const result = checkpoint(process.cwd(), phase, ticket);
    if (!result) process.exitCode = 2;
    console.log(result || 'Nessuna slice univoca su questo ramo.');
  }
}
