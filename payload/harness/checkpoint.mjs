// Local, per-worktree advisory state. No transcript or prompt is read.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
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
function state(cwd) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const branch = git('branch', '--show-current');
  if (!/^wt\/[a-z0-9][a-z0-9-]*$/.test(branch)) return null;
  const file = path.join(git('rev-parse', '--absolute-git-dir'), 'harness-checkpoint.json');
  const head = git('rev-parse', 'HEAD');
  let previous;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (
      data.branch === branch &&
      data.head === head &&
      phases.includes(data.phase) &&
      (data.ticket === null || TICKET_PATTERN.test(data.ticket))
    )
      previous = data;
  } catch {
    /* Absent or partial checkpoint, use Git. */
  }
  return { file, head, branch, previous };
}
export function currentCheckpoint(cwd) {
  return state(cwd)?.previous;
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
  const data = {
    head,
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
