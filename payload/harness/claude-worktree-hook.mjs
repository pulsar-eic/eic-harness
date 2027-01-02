#!/usr/bin/env node
// Claude Code WorktreeCreate / WorktreeRemove hook. `claude -w <name>` (and EnterWorktree)
// create the worktree here instead of with a bare `git worktree add`, so a new session starts in
// a ready worktree: branch from `main` (or the default branch),
// then harness/worktree.sh setup (node_modules, pinned tools, a graph of its own).
//
//   create: stdin {cwd, name}; stdout the worktree path, nothing else
//   remove: stdin {cwd, worktree_path | name}; the branch is kept, like `worktree.sh rm`
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// `main`, or the default branch of the remote, or what the main checkout is on.
export function baseOf(cwd) {
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : '';
  };
  const branch = (name) => git('rev-parse', '--verify', '--quiet', `refs/heads/${name}`) && name;
  const remote = git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD');
  return branch('main') || (remote && (branch(remote.replace(/^origin\//, '')) || remote)) || git('branch', '--show-current') || 'HEAD';
}

// Where the worktree goes: Claude's own default, <repo>/.claude/worktrees/<name>.
export function targetOf(input, mainCheckout) {
  if (input.worktree_path) return input.worktree_path;
  const name = String(input.name ?? '').replace(/[^\w.-]/g, '-');
  return name ? path.join(mainCheckout, '.claude/worktrees', name) : null;
}

// `git worktree add` arguments: the branch Claude chose (`-b <branch>` in its own args) or
// worktree-<dir>, Claude's default name; an existing branch is resumed rather than recreated.
export function addArgs(target, { git_worktree_args: args = [] }, branchExists, base = 'main') {
  const flag = args.findIndex((arg) => arg === '-b' || arg === '-B');
  const branch = flag >= 0 ? args[flag + 1] : `worktree-${path.basename(target)}`;
  return branchExists(branch)
    ? ['worktree', 'add', target, branch]
    : ['worktree', 'add', '-b', branch, target, base];
}

function run(command, args, cwd) {
  // Progress goes to stderr: stdout is reserved for the worktree path.
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  process.stderr.write(`${result.stdout ?? ''}${result.stderr ?? ''}`);
  if (result.status !== 0) {
    process.stderr.write(
      `claude-worktree-hook: ${command} ${args.join(' ')} -> ${result.status}\n`,
    );
    process.exit(1);
  }
}

function main() {
  const mode = process.argv[2];
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const cwd = input.cwd || process.cwd();
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
  }).stdout.trim();
  const mainCheckout = path.dirname(common);
  // The docs and the measured input disagree: keep what Claude Code really sends.
  appendFileSync(
    path.join(common, 'claude-worktree-hook.log'),
    `${new Date().toISOString()} ${mode} ${JSON.stringify({ ...input, transcript_path: undefined })}\n`,
  );
  const target = targetOf(input, mainCheckout);
  if (!target) {
    process.stderr.write(
      `claude-worktree-hook: neither worktree_path nor name in ${JSON.stringify(input).slice(0, 400)}\n`,
    );
    process.exit(1);
  }
  if (mode === 'create') {
    const branchExists = (branch) =>
      spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
        cwd: mainCheckout,
      }).status === 0;
    // `claude -w <name>` again on a kept worktree resumes it.
    if (!existsSync(path.join(target, '.git'))) {
      const args = addArgs(target, input, branchExists, baseOf(mainCheckout));
      const from = args.at(-1);
      // Installed but not committed, or an older branch: the session would open without hooks.
      if (spawnSync('git', ['cat-file', '-e', `${from}:harness/project.mjs`], { cwd: mainCheckout }).status !== 0) {
        process.stderr.write(`claude-worktree-hook: ${from} non contiene l'harness, nessun worktree creato. Committa i suoi file su quel ramo (git add harness .claude .agents, poi git commit) e rilancia.\n`);
        process.exit(1);
      }
      run('git', args, mainCheckout);
    }
    run(path.join(mainCheckout, 'harness/worktree.sh'), ['setup', target], mainCheckout);
    process.stdout.write(`${target}\n`);
  } else if (mode === 'remove') {
    // Git deletes the ignored files too, and an .env is nowhere else.
    const secrets = spawnSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--', ':(glob)**/.env*', ':(exclude,glob)**/node_modules/**', ...['example', 'sample', 'template', 'dist'].map((end) => `:(exclude,glob)**/.env*.${end}`)], { cwd: target, encoding: 'utf8' }).stdout?.trim();
    if (secrets) {
      process.stderr.write(`claude-worktree-hook: ${target} resta: ha file ignorati da salvare (${secrets.split('\n').slice(0, 3).join(', ')})\n`);
      process.exit(1);
    }
    run('git', ['worktree', 'remove', target], mainCheckout);
  } else {
    process.stderr.write('Uso: claude-worktree-hook.mjs create|remove\n');
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
