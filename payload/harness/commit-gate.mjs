#!/usr/bin/env node
// Git pre-commit hook: the rules of guard-hook.mjs on the staged diff. The guard reads the text of a
// command, so a file written by `python -c` or by an editor passes it; nothing enters a commit without
// passing here. `refresh-graphs.sh --install-hooks` installs it; a project with its own pre-commit
// adds `harness/run commit-gate` to it.
//
// A failure of the gate itself lets the commit go and says so, as every gate of the harness does.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { checkConfigEdit, checkRls, isConfigFile, isSecretHome, logBlock, secretIn, secretProblem } from './guard-hook.mjs';
import { projectConfig } from './project.mjs';
import { TEST_PATH, isGateFile, testIntegrityProblem } from './test-integrity.mjs';

const MIGRATION = /(^|\/)migrations\/(?:[^/]+\/)*[^/]+\.sql$/;
const OVERRIDE = /harness-allow-/;

// Files whose rules look at the whole text: tests, gates and the lint configuration.
const judgesWhole = (file) => isGateFile(file) || isConfigFile(file);

/** The other sides of a merge that waits for its commit. */
function mergeHeads(root, git) {
  const file = path.resolve(root, git('rev-parse', '--git-path', 'MERGE_HEAD').trim());
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
}

/** Path -> added hunks, from `git diff -U1`. An override on the line above a hunk stays with it. */
export function stagedHunks(diff) {
  const files = new Map();
  let hunks = null;
  let left = { old: 0, new: 0 };
  let before = '';
  let open = false;
  for (const line of diff.split('\n')) {
    if (left.old > 0 || left.new > 0) {
      const sign = line[0];
      if (sign === '\\') continue;
      if (sign !== '+') left.old -= 1;
      if (sign !== '-') left.new -= 1;
      const text = line.slice(1);
      if (sign === '+') {
        if (open) hunks[hunks.length - 1] += `\n${text}`;
        else hunks.push(OVERRIDE.test(before) ? `${before}\n${text}` : text);
        open = true;
      } else if (sign !== '-') open = false;
      if (sign !== '-') before = text;
      continue;
    }
    const range = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (range) {
      left = { old: Number(range[1] ?? 1), new: Number(range[2] ?? 1) };
      before = '';
      open = false;
    } else if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/\t$/, '');
      hunks = [];
      if (name !== '/dev/null') files.set(name.startsWith('"') ? JSON.parse(name) : name, hunks);
    }
  }
  return files;
}

/** What the staged changes break, one line each. A merge answers only for what neither side had. */
export function stagedProblems(root) {
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20 });
    if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr.trim().split('\n').at(-1));
    return result.stdout;
  };
  const ok = (...args) => spawnSync('git', args, { cwd: root }).status === 0;
  const show = (spec) => {
    const result = spawnSync('git', ['show', spec], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
    return result.status === 0 ? result.stdout : '';
  };
  const sides = ok('rev-parse', '-q', '--verify', 'HEAD') ? ['HEAD', ...mergeHeads(root, git)] : [];
  const hunksFrom = (side) => stagedHunks(git('diff', '--cached', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '-U1', '--src-prefix=', '--dst-prefix=', ...side));
  const [staged, ...fromOthers] = sides.length ? sides.map((side) => hunksFrom([side])) : [hunksFrom([])];
  // A moved file is compared with itself under its old name.
  const moved = sides.map((side) => {
    const names = git('diff', '--cached', '-M', '--diff-filter=R', '--name-status', '-z', side).split('\0');
    return new Map(names.flatMap((_, i) => (i % 3 === 0 && names[i + 2] ? [[names[i + 2], names[i + 1]]] : [])));
  });
  const names = git('diff', '--cached', '--no-renames', '--name-status', '-z').split('\0');
  const { tenantColumn, tenantPolicy } = projectConfig(root);
  const released = ok('rev-parse', '-q', '--verify', 'refs/heads/main') ? 'main' : 'HEAD';
  let installed = {};
  try {
    installed = JSON.parse(readFileSync(path.join(root, 'harness/installed.json'), 'utf8')).owned ?? {};
  } catch {
    // Installed before 4.2: every file is judged.
  }
  // The files of the package hold fake keys and disabled tests on purpose, in its own tests.
  const pristine = (file) => installed[file] && createHash('sha256').update(spawnSync('git', ['show', `:${file}`], { cwd: root, maxBuffer: 64 << 20 }).stdout).digest('hex') === installed[file];

  const found = [];
  for (let i = 0; i + 1 < names.length; i += 2) {
    const [status, file] = [names[i], names[i + 1]];
    if (status !== 'A' && MIGRATION.test(file) && ok('cat-file', '-e', `${released}:${file}`)) {
      found.push({ file, reason: `${file} e' una migration gia' in ${released}: non si modifica ne' si cancella. Crea una nuova migration in avanti.` });
    }
  }
  const secret = (file, hunks = []) => {
    for (const hunk of hunks) {
      const key = isSecretHome(file) && !TEST_PATH.test(file) ? secretIn(hunk) : null;
      const reason = key ? `${file}: ${key} in un file che non va committato. Toglilo con git rm --cached e aggiungilo a .gitignore.` : secretProblem(file, hunk);
      if (reason) return reason;
    }
    return null;
  };
  for (const [file, hunks] of staged) {
    if (!hunks.length || fromOthers.some((other) => !other.get(file)?.length)) continue;
    let reason = fromOthers.every((other) => secret(file, other.get(file))) ? secret(file, hunks) : null;
    if (!reason && judgesWhole(file)) {
      const now = show(`:${file}`);
      // The old text is read only when the new one has something to answer for.
      const problem = (before) => checkConfigEdit(file, now, before) ?? testIntegrityProblem(file, now, before);
      if (problem('')) reason = problem(sides.map((side, i) => show(`${side}:${moved[i].get(file) ?? file}`)));
    }
    if (!reason && tenantColumn && MIGRATION.test(file)) reason = checkRls(file, hunks, git('show', `:${file}`), tenantColumn, tenantPolicy);
    if (reason && !pristine(file)) found.push({ file, reason });
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const root = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout.trim();
    const found = stagedProblems(root);
    for (const { file, reason } of found) logBlock(root, { tool_name: 'commit', tool_input: { file_path: file } }, reason, 'deny');
    if (found.length) {
      console.error(`Commit fermato (harness/commit-gate.mjs):\n${found.map(({ reason }) => `- ${reason}`).join('\n')}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`commit-gate non eseguito, il commit prosegue: ${error.message}`);
  }
}
