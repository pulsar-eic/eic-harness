#!/usr/bin/env node
// harness/run review --commit <sha>: the one Codex review of a ticket, run before the next ticket
// starts (work.mjs asks for it). `harness:review [base]` reviews a range, by hand, when the stop-time
// review was ABSENT (quota, auth, outage). `codex review --base <base>` reads AGENTS.md, which
// points at REVIEW.md; codex-cli 0.155 refuses a prompt together with --base. The covered range
// goes to .git/codex-review-recovered.log, so harness:metrics stops counting those commits as
// unreviewed. One run per range: a second opinion on the same commits is the user's.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { appendRecord, recordFound, reviewItems } from './errors.mjs';

export const RECOVERED_LOG = 'codex-review-recovered.log';

export const reviewArgs = (base) => ['review', '--base', base];

// `harness:review [base]` reviews base..HEAD; `harness:review --commit <sha>` reviews one commit
// already in main, recorded
// as <sha>^..<sha> so the coverage rule stays the same. `resolve` is git rev-parse.
export function reviewPlan(argv, resolve) {
  if (argv[0] === '--commit') {
    const head = resolve(argv[1] ?? '');
    const base = head && resolve(`${head}^`);
    return { args: ['review', '--commit', head], base, head };
  }
  const head = resolve('HEAD');
  const base = resolve(argv[0] ?? 'main');
  return { args: reviewArgs(base), base, head };
}

// "<iso> <base>..<head> exit <n>"
export const recoveredEntry = ({ ts, base, head, exit }) => `${ts} ${base}..${head} exit ${exit}\n`;

export function parseRecovered(text) {
  return text
    .split('\n')
    .map((line) => /^\S+ ([0-9a-f]+)\.\.([0-9a-f]+) exit 0$/.exec(line.trim()))
    .filter(Boolean)
    .map(([, base, head]) => ({ base, head }));
}

/** Commits a review ran on since `since`. One that failed counts too: an outage must not hold the work. */
export function reviewedCommits(git, text, since = 0, done = /\d+/) {
  const reviewed = new Set();
  for (const line of text.split('\n')) {
    const [, ts, range, exit] = /^(\S+) ([0-9a-f]+\.\.[0-9a-f]+) exit (\d+)$/.exec(line) ?? [];
    if (!range || !done.test(exit) || Date.parse(ts) < since) continue;
    try {
      for (const sha of git('rev-list', range).split('\n')) reviewed.add(sha);
    } catch {
      // A range of a branch that is gone.
    }
  }
  return reviewed;
}

function main(argv) {
  const git = (args) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim();
  const root = git(['rev-parse', '--show-toplevel']);
  const { args, base, head } = reviewPlan(argv, (ref) =>
    spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' }).stdout.trim(),
  );
  if (!base || !head || base === head) {
    console.error(`harness:review: niente da rivedere (${argv.join(' ') || 'main..HEAD'})`);
    return 2;
  }
  // Codex reads the files of the directory it runs in, so every review runs in a local clone
  // checked out at `head`: uncommitted and untracked files of the checkout never reach it. A linked worktree is not enough: its
  // .git points into .git/worktrees, which Codex's sandbox cannot read.
  const codex = process.env.HARNESS_CODEX_BIN || 'codex';
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'harness-review-'));
  let exit;
  try {
    const clone = spawnSync('git', ['clone', '--quiet', '--local', '--no-checkout', root, cwd], { encoding: 'utf8' });
    const checkout = clone.status === 0
      ? spawnSync('git', ['checkout', '--quiet', '--detach', head], { cwd, encoding: 'utf8' })
      : clone;
    if (checkout.status !== 0) {
      console.error(`harness:review: copia del commit fallita: ${`${checkout.stderr}`.trim().split('\n').at(-1)}`);
      return 2;
    }
    const run = spawnSync(codex, args, { cwd, encoding: 'utf8', maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'inherit'] });
    process.stdout.write(run.stdout ?? '');
    // Killed by a signal: no status, and no review either.
    exit = run.error ? 127 : (run.status ?? 128);
    if (exit === 0) {
      // Paths of the temporary copy say nothing once it is gone.
      const text = [realpathSync(cwd), cwd].reduce((all, dir) => all.replaceAll(`${dir}/`, ''), run.stdout);
      const ids = recordFound(root, reviewItems(text).map((item) => ({ source: 'codex', base, head, text: item })));
      if (ids.length) console.log(`Rilievi salvati: ${ids.join(', ')}. Dopo la correzione: harness/run errors fix <id> <sha>. Se il codice lo smentisce: harness/run errors dismiss <id> '<motivo>'`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  appendRecord(
    path.join(path.resolve(root, git(['rev-parse', '--path-format=absolute', '--git-common-dir'])), RECOVERED_LOG),
    recoveredEntry({ ts: new Date().toISOString(), base, head, exit }),
  );
  if (exit !== 0) console.error(`harness:review: ${codex} exit ${exit}: review ancora ASSENTE`);
  return exit;
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
