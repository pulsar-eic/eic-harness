#!/usr/bin/env node
// PreToolUse guard: blocks the three shortcuts that make a gate pass by weakening it.
//
// Adapted from affaan-m/ecc (MIT) `scripts/hooks/config-protection.js` and
// `block-no-verify.js`. Diff-scoped: only ADDED text is judged,
// so ordinary config and migration work passes.
//   1. git --no-verify (also `commit -n`), core.hooksPath moved, HUSKY=0 (skips repository hooks)
//   2. an eslint rule switched to off/warn, or a TypeScript strictness flag set to false
//   3. an edit to an already-committed SQL migration (write a new forward one instead)
//   4. a new table in a migration without data isolation, only when harness.config.json sets
//      tenantColumn (rls-scan.mjs)
//   5. a test disabled/focused or a test/gate exit code swallowed (test-integrity.mjs)
// A Bash command that writes a file (sed -i, heredoc, tee, cp, mv, rm) is judged like an
// Edit/Write of that file (bash-effects.mjs).
// Not a deny but an "ask": git push, deploys, publications, commands that lose work (danger.mjs) and
// changes to the guards themselves wait for the user's yes, in bypassPermissions mode too.
// commit-gate.mjs applies the same rules to the staged diff, whoever wrote it.
// Every deny or ask is appended to .git/harness-blocks.log: the only way to know later which guard
// earns its keep.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { preflight } from './verify-preflight.mjs';
import { bashEffects } from './bash-effects.mjs';
import { danger, gitLoss, onDisk, realPath } from './danger.mjs';
import { coveredBy, ticketOf } from './metrics.mjs';
import { RECOVERED_LOG, parseRecovered } from './review.mjs';
import { projectConfig } from './project.mjs';
import { rlsFindings, tablesIn } from './rls-scan.mjs';
import { newItems, testIntegrityProblem } from './test-integrity.mjs';
import { VERIFIER_LOG, passedTickets } from './verified.mjs';

const OVERRIDE = 'harness-allow-config-weaken';
const CONFIG_READS = /^(?:--get|--get-all|--get-regexp|-l|--list|get|list)$/;
const CONFIG_UNSETS = /^(?:--unset|--unset-all|unset)$/;
const GIT_CONFIG_FILE = /(^|\/)\.git\/(?:worktrees\/[^/]+\/)?config(?:\.worktree)?$/;
const ESLINT_FILE = /(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.[a-z]+)?)$/;
const TSCONFIG_FILE = /(^|\/)tsconfig[^/]*\.json$/;
// From the start of the name, or a long line costs its square.
const ESLINT_WEAKEN = /(?<![@\w/-])["']?[@\w/-]+["']?\s*:\s*(\[\s*)?(["'](off|warn)["']|[01]\b)/;
const TS_WEAKEN =
  /"(strict|noImplicitAny|strictNullChecks|noUncheckedIndexedAccess|exactOptionalPropertyTypes|noImplicitReturns|noFallthroughCasesInSwitch)"\s*:\s*false/;
const MIGRATION_FILE = /(^|\/)migrations\/(?:[^/]+\/)*[^/]+\.sql$/;

// `git commit -n` is --no-verify. In a short-option cluster a value-taking flag ends the
// cluster: `-mn` is the message "n", `-nm` is -n.
function commitShortNoVerify(args) {
  for (let k = 0; k < args.length; k += 1) {
    const arg = args[k];
    if (arg === '--') return false;
    if (!/^-[^-]/.test(arg)) continue;
    for (let c = 1; c < arg.length; c += 1) {
      if (arg[c] === 'n') return true;
      if ('mFcCtuS'.includes(arg[c])) {
        if (c === arg.length - 1 && 'mFcCt'.includes(arg[c])) k += 1;
        break;
      }
    }
  }
  return false;
}

// Setting or unsetting core.hooksPath both move the hooks; reading it does not.
function movesHooksPath(args) {
  const key = args.findIndex((arg) => /^core\.hookspath$/i.test(arg));
  if (key < 0) return false;
  if (args.some((arg) => CONFIG_UNSETS.test(arg))) return true;
  if (args.some((arg) => CONFIG_READS.test(arg))) return false;
  return args.slice(key + 1).some((arg) => !arg.startsWith('-'));
}

const MAX_ALIAS_DEPTH = 3;

// The value given to alias.<name> by `git config alias.<name> <value>`, or null.
function definedAlias(args) {
  const key = args.findIndex((arg) => /^alias\./i.test(arg));
  if (key < 0 || args.some((arg) => CONFIG_READS.test(arg) || CONFIG_UNSETS.test(arg))) return null;
  return args.slice(key + 1).find((arg) => !arg.startsWith('-')) ?? null;
}

function inlineAlias(config, sub) {
  const prefix = `alias.${sub.toLowerCase()}=`;
  const pair = config.find((entry) => entry.toLowerCase().startsWith(prefix));
  return pair ? pair.slice(prefix.length) : null;
}

// The shell command a "!…" alias runs: git appends the caller's arguments to it, so
// alias.x = "!git" makes `git x commit -n` a `git commit -n`.
const quote = (arg) => `'${String(arg).replaceAll("'", "'\\''")}'`;
const shellOf = (expansion, args) => [expansion.slice(1), ...args.map(quote)].join(' ');

// An alias runs its expansion with the caller's arguments appended: alias.ci = "commit" makes
// `git ci -n` a `git commit -n`; a "!…" alias is a shell command.
function aliasBypass(expansion, args, resolveAlias, depth) {
  if (depth >= MAX_ALIAS_DEPTH) return null;
  if (expansion.startsWith('!')) {
    return hookBypass(bashEffects(shellOf(expansion, args)), resolveAlias, depth + 1);
  }
  const effects = bashEffects(`git ${expansion}`);
  if (effects.git[0]) effects.git[0].args.push(...args);
  return hookBypass(effects, resolveAlias, depth + 1);
}

export function hookBypass({ env, git }, resolveAlias = () => null, depth = 0) {
  for (const assignment of env) {
    if (/^HUSKY=0$/.test(assignment) || /^HUSKY_SKIP_HOOKS=/.test(assignment)) {
      return `${assignment.split('=')[0]} spegne gli hook git del repo`;
    }
    if (/^GIT_CONFIG_(?:PARAMETERS|KEY_\d+)=.*core\.hookspath/i.test(assignment)) {
      return 'GIT_CONFIG_* con core.hooksPath salta gli hook del repo';
    }
  }
  for (const { config, sub, args } of git) {
    if (config.some((pair) => /^core\.hookspath=/i.test(pair))) {
      return 'git -c core.hooksPath= salta gli hook del repo';
    }
    // `git grep -e --no-verify` looks for the text.
    if (!['grep', 'log', 'show', 'diff'].includes(sub) && args.some((arg) => /^--no-veri(?:fy?)?$/.test(arg))) {
      return 'git --no-verify salta gli hook del repo';
    }
    if (sub === 'commit' && commitShortNoVerify(args)) {
      return 'git commit -n (= --no-verify) salta gli hook del repo';
    }
    if (sub === 'config' && movesHooksPath(args)) {
      return 'git config core.hooksPath sposta gli hook del repo';
    }
    const defined = sub === 'config' ? definedAlias(args) : null;
    if (defined && aliasBypass(defined, [], resolveAlias, depth)) {
      return `alias git che salta gli hook del repo (${defined})`;
    }
    const expansion = sub && (inlineAlias(config, sub) ?? resolveAlias(sub));
    const nested = expansion ? aliasBypass(expansion, args, resolveAlias, depth) : null;
    if (nested) return `alias git ${sub} = ${expansion}: ${nested}`;
  }
  return null;
}

export function checkGitConfigEdit(relativePath, added) {
  if (!GIT_CONFIG_FILE.test(relativePath)) return null;
  if (/hookspath/i.test(added)) {
    return `core.hooksPath scritto in ${relativePath} sposta gli hook del repo.`;
  }
  for (const [, value] of added.matchAll(/^\s*[\w.-]+\s*=\s*(.+)$/gm)) {
    if (aliasBypass(value.trim(), [], () => null, 0)) {
      return `alias in ${relativePath} che salta gli hook del repo: ${value.trim()}`;
    }
  }
  return null;
}

// Added text of an Edit/Write/MultiEdit call, one hunk per edit so an override
// comment in one edit never covers a line added by another.
export function addedHunks(toolName, toolInput) {
  if (toolName === 'Write') return [String(toolInput.content ?? '')];
  if (toolName === 'MultiEdit')
    return (toolInput.edits ?? []).map((e) => String(e.new_string ?? ''));
  return [String(toolInput.new_string ?? '')];
}

export const isConfigFile = (file) => ESLINT_FILE.test(file) || TSCONFIG_FILE.test(file);

// `before`: the file as it was (both sides of a merge), when `added` is the whole new text.
export function checkConfigEdit(relativePath, added, before = '') {
  const pattern = ESLINT_FILE.test(relativePath)
    ? ESLINT_WEAKEN
    : TSCONFIG_FILE.test(relativePath)
      ? TS_WEAKEN
      : null;
  if (!pattern) return null;
  // The option, not its line: another layout or a comma more weakens nothing.
  const weak = (text) => {
    const lines = text.split('\n');
    return lines.flatMap((line, index) =>
      (lines[index - 1] ?? '').includes(OVERRIDE)
        ? []
        : [...line.matchAll(new RegExp(pattern, 'g'))].map(([option]) => ({ option: option.replace(/\s+/g, ''), line })),
    );
  };
  const hits = newItems(weak(added), [before].flat().map(weak), ({ option }) => option);
  if (!hits.length) return null;
  return (
    `la modifica indebolisce lint/type-check in ${relativePath}: ${hits[0].line.trim().slice(0, 160)}. ` +
    `Correggi il codice invece della regola; se giustificato (JS/TS) metti \`// ${OVERRIDE}\` ` +
    'sulla riga precedente, tsconfig richiede una modifica umana.'
  );
}

export function checkMigrationEdit(relativePath, isTracked) {
  if (!MIGRATION_FILE.test(relativePath) || !isTracked(relativePath)) return null;
  return (
    `${relativePath} e' una migration gia' committata: non si modifica. ` +
    'Crea una nuova migration in avanti.'
  );
}

// Renaming or deleting is judged on `main`, the released line: renumbering a migration that is
// only committed on a feature branch is the merge routine.
// `releasedMigration` returns a released migration at or under the path, so a directory counts.
export function checkMigrationRename(relativePath, releasedMigration) {
  const migration = releasedMigration(relativePath);
  if (!migration) return null;
  return (
    `${migration} e' gia' in main: non si rinomina ne' si cancella (${relativePath}). ` +
    'Crea una nuova migration in avanti.'
  );
}

const lf = (text) => String(text ?? '').replaceAll('\r\n', '\n');

// The text after this call: Write replaces it, Edit/MultiEdit patch the current file. The edit tools
// see a CRLF file with plain line ends.
export function newText(toolName, toolInput, current) {
  if (toolName === 'Write') return String(toolInput.content ?? '');
  const edits = toolName === 'MultiEdit' ? (toolInput.edits ?? []) : [toolInput];
  return edits.reduce(
    (text, edit) => text[edit.replace_all && edit.old_string ? 'replaceAll' : 'replace'](lf(edit.old_string), () => lf(edit.new_string)),
    lf(current),
  );
}

/** `before`: the migration as it was, when `text` is all of it after the change. */
export function checkRls(relativePath, hunks, text, tenantColumn, tenantPolicy, before = '') {
  // Only null turns the rule off: any other wrong value is told.
  if ((tenantColumn ?? null) === null || !MIGRATION_FILE.test(relativePath)) return null;
  const found = rlsFindings(text, tenantColumn, tenantPolicy);
  const wrong = found.find(({ tables }) => tables === null);
  if (wrong) return wrong.message;
  // A table answers when the change creates it, says something of its protection or takes some away.
  const touched = found.length ? tablesIn(hunks.join('\n')) : null;
  const old = found.length && before ? rlsFindings(before, tenantColumn, tenantPolicy) : [];
  const answers = ({ tables, own, missing }) => {
    const held = old.filter((item) => item.own.some((table) => own.includes(table))).flatMap((item) => item.missing);
    const worse = missing.some((item) => !held.includes(item));
    // Half the work done is not stopped: the commit looks at the whole.
    return before ? worse || (missing.length >= held.length && tables.some((table) => touched.has(table))) : tables.some((table) => touched.has(table));
  };
  const problems = found.filter(answers).map(({ message }) => message);
  if (!problems.length) return null;
  return (
    `tabella nuova senza isolamento tra clienti in ${relativePath}: ${problems.join('; ')}. ` +
    'Regola accesa da tenantColumn in harness.config.json; tabella comune a tutti => `-- harness-allow-no-rls: <motivo>` ' +
    'sulla riga sopra il CREATE TABLE.'
  );
}

// One file change, from Edit/Write/MultiEdit or from a Bash write. `hunks` is empty when the
// written text is not in the command (cp, mv, rm): only the migration rule can judge it then.
// Credentials never enter the diff (AI-native SDLC playbook, build-time hooks). Key files and
// local env files are where secrets belong; `.env.example` is committed, so it is checked.
const SECRET_HOME = /(?:\.pem|\.key|(?:^|\/)\.env(?:\.(?!example$)[\w.-]+)?)$/;
const SECRETS = [
  ['chiave privata PEM', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40}/],
  ['chiave AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['token Anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['token OpenAI', /\bsk-(?:(?:proj|svcacct|admin)-[\w-]{32,}|[A-Za-z0-9]{32,})/],
  ['chiave Stripe', /\b(?:[sr]k_(?:live|test)_|whsec_)[A-Za-z0-9]{20,}/],
  ['chiave Google', /\bAIza[\w-]{35}|\bGOCSPX-[\w-]{20,}/],
  ['token GitLab', /\bglpat-[\w-]{20,}/],
  ['token npm', /\bnpm_[A-Za-z0-9]{36}/],
  ['chiave SendGrid', /\bSG\.[\w-]{20,}\.[\w-]{30,}/],
  ['chiave Supabase', /\bsb(?:p_[a-f0-9]{40}|_secret_[\w-]{20,})/],
  ['token JWT', /\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{20,}/],
  ['token GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['token Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
];

const URL_PASSWORD = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@/'"`]{0,200}:([^\s@'"`]{1,2000})@([^\s:/?'"`]+)/g;
// An example, a variable or a database on this machine is not a credential.
const NOT_A_PASSWORD = /[$<>{}%*]|^(?:pass(?:word)?|pwd|postgres|root|user|secret|example|changeme|test|x+|\.+)$/i;
const NOT_A_HOST = /^(?:127\.|0\.0\.0\.0|localhost$|host$|[^.]+$)|(?:\.(?:example|test|invalid|local|internal|localhost)|(?:^|\.)example\.(?:com|org|net))$/i;
const ALLOW_SECRET = 'harness-allow-secret';

/** The name of a credential in this text, or null. `harness-allow-secret` on the line, or on the one above, lets a public key pass. */
export function secretIn(added) {
  const lines = String(added).split('\n');
  const text = lines.filter((line, i) => !line.includes(ALLOW_SECRET) && !(lines[i - 1] ?? '').includes(ALLOW_SECRET)).join('\n');
  const found = SECRETS.find(([, pattern]) => pattern.test(text));
  if (found) return found[0];
  return [...text.matchAll(URL_PASSWORD)].some(([, password, host]) => !NOT_A_PASSWORD.test(password) && !NOT_A_HOST.test(host)) ? 'password in un URL di database' : null;
}

export const isSecretHome = (relativePath) => SECRET_HOME.test(relativePath);

export function secretProblem(relativePath, added) {
  const found = isSecretHome(relativePath) ? null : secretIn(added);
  return found
    ? `${relativePath}: ${found} nel diff. Leggila da env o da un file ignorato, mai nel codice; ` +
        `se è pubblica per natura (chiave web Firebase, chiave anon) metti \`${ALLOW_SECRET}: <motivo>\` sulla riga sopra`
    : null;
}

// What checks the agent is not the agent's to change: a guard it can rewrite is no guard. The user
// may want the change, so it is an ask.
const GUARDS = /^harness(?:\/|$)|^\.codex(?:\/|$)|^\.claude(?:$|\/agents(?:$|\/(?:verifier|security-reviewer|security-verifier)\.md$))|(?:^|\/)\.claude\/settings(?:\.local)?\.json$|(?:^|\/)\.git(?:$|\/(?:worktrees\/[^/]+\/)?hooks(?:\/|$))/;

export function guardChange(target, { root, worktrees = [] }) {
  // Both names: a write goes through a link, a removal takes the link itself.
  for (const absolute of new Set([onDisk(target), realPath(target)])) {
    const own = toRelative(realPath(root), absolute);
    const home = own.startsWith('../') ? worktreeOf(absolute, worktrees) : null;
    const file = home ? toRelative(home.path, absolute) : own;
    if (GUARDS.test(file)) return `${file} fa parte dei controlli dell'harness: serve il si' esplicito dell'utente`;
  }
  return null;
}

// `before`: the text of the file now, when `text` is all of it after the change.
function checkChange(relativePath, hunks, { isTracked, text, before, tenantColumn, tenantPolicy }) {
  const migration = checkMigrationEdit(relativePath, isTracked);
  if (migration) return migration;
  for (const hunk of hunks) {
    const problem = secretProblem(relativePath, hunk) ?? checkGitConfigEdit(relativePath, hunk);
    if (problem) return problem;
  }
  if (hunks.length) {
    // The whole file shows what was there already; without it only the new pieces can be judged.
    const whole = before ? lf(text()) : '';
    const known = whole && hunks.every((hunk) => whole.includes(lf(hunk)));
    const old = known ? lf(before()) : '';
    for (const piece of known ? [whole] : hunks) {
      const problem = checkConfigEdit(relativePath, piece, old) ?? testIntegrityProblem(relativePath, piece, old);
      if (problem) return problem;
    }
  }
  if (MIGRATION_FILE.test(relativePath) && hunks.length) {
    return checkRls(relativePath, hunks, text(), tenantColumn, tenantPolicy, before ? lf(before()) : '');
  }
  return null;
}

// Files a Bash write touches; `cp x.sql dir/` lands on dir/x.sql.
function writtenFiles(write, cwd, isDirectory) {
  const target = path.resolve(cwd, ...write.cwd, write.file);
  if (!write.sources || !(write.file.endsWith('/') || isDirectory(target))) return [target];
  return write.sources.map((source) => path.join(target, source));
}

const toRelative = (root, absolute) => path.relative(root, absolute).split(path.sep).join('/');

// Worktree scope. The Bash tool returns to the session's own directory after every command, so a
// session started in the main checkout that edits ../<project>-<name> commits, merges, pushes and
// deploys on the main checkout's branch unless it targets the worktree explicitly (`git -C`).
// Writes and git in another worktree are allowed by default; HARNESS_SINGLE_WORKTREE=1 at launch
// restores "one session, one worktree". The main checkout may change branch: a slice is a branch,
// not a worktree, and checking the branch before a deploy is the user's job.
const GIT_WRITES = new Set(
  'add am apply checkout cherry-pick clean commit merge mv pull push read-tree rebase reset restore revert rm stash switch tag update-index'.split(
    ' ',
  ),
);

// The worktree holding `absolute`: the longest path wins, so a worktree nested in another counts.
function worktreeOf(absolute, worktrees) {
  return (
    worktrees
      .filter((w) => absolute === w.path || absolute.startsWith(`${w.path}${path.sep}`))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null
  );
}

function otherWorktree(absolute, worktrees, self, what) {
  const target = worktreeOf(absolute, worktrees);
  if (!target || target.path === self.path) return null;
  return (
    `${what} nel worktree ${target.path} (ramo ${target.branch}), ma questa sessione e' partita ` +
    `da ${self.path} (ramo ${self.branch}): i suoi git commit, merge, push e deploy finiscono su ` +
    `${self.branch}. Apri una sessione dentro quel worktree: \`cd ${target.path} && claude\` ` +
    `(se manca qualcosa: harness/worktree.sh setup ${target.path}).`
  );
}

// The worktree a --git-dir belongs to: `<wt>/.git` (a file in a linked worktree) or
// `.git/worktrees/<name>`, whose `gitdir` file points back at `<wt>/.git`.
function gitDirWorktree(gitDir) {
  if (path.basename(gitDir) === '.git') return path.dirname(gitDir);
  const back = path.join(gitDir, 'gitdir');
  return existsSync(back) ? path.dirname(readFileSync(back, 'utf8').trim()) : gitDir;
}

// Where a git invocation acts: -C chain, --work-tree/GIT_WORK_TREE, --git-dir/GIT_DIR.
function gitTargets(git, base, env) {
  const fromEnv = (name) =>
    env.filter((a) => a.startsWith(`${name}=`)).map((a) => a.slice(name.length + 1));
  const here = path.resolve(base, ...git.cwd, ...git.dirs);
  return [
    here,
    ...[...git.workTrees, ...fromEnv('GIT_WORK_TREE')].map((dir) => path.resolve(here, dir)),
    ...[...git.gitDirs, ...fromEnv('GIT_DIR')].map((dir) =>
      gitDirWorktree(path.resolve(here, dir)),
    ),
  ];
}

// The command an alias stands for, with the caller's arguments appended: alias.a = "add" makes
// `git a -A` an add. A "!…" alias is a shell command: it may do
// anything, so it counts as state-changing.
function resolvedGit(git, resolveAlias, depth = 0) {
  if (GIT_WRITES.has(git.sub) || depth >= MAX_ALIAS_DEPTH) return git;
  const expansion = inlineAlias(git.config, git.sub) ?? (git.sub ? resolveAlias(git.sub) : null);
  if (!expansion) return git;
  if (expansion.startsWith('!')) {
    return { ...git, sub: '!', args: [], shell: shellOf(expansion, git.args) };
  }
  const inner = bashEffects(`git ${expansion}`).git[0];
  if (!inner) return git;
  return resolvedGit(
    { ...git, sub: inner.sub, args: [...inner.args, ...git.args] },
    resolveAlias,
    depth + 1,
  );
}

// A "!…" alias runs a shell command from the directory git runs in: its writes and git calls
// join the command's own, so every rule (migrations, config, worktrees) judges them.
function withAliasShells(effects, resolveAlias, base, depth = 0) {
  if (depth >= MAX_ALIAS_DEPTH) return effects;
  const all = {
    env: [...effects.env],
    git: [...effects.git],
    writes: [...effects.writes],
    runs: [...(effects.runs ?? [])],
    finds: [...(effects.finds ?? [])],
    sql: [...(effects.sql ?? [])],
  };
  for (const invocation of effects.git) {
    const git = resolvedGit(invocation, resolveAlias);
    if (git.shell === undefined) continue;
    const dir = path.resolve(base, ...git.cwd, ...git.dirs);
    const nested = withAliasShells(bashEffects(git.shell), resolveAlias, dir, depth + 1);
    all.env.push(...nested.env);
    all.git.push(...nested.git.map((g) => ({ ...g, cwd: [dir, ...g.cwd] })));
    all.writes.push(...nested.writes.map((w) => ({ ...w, cwd: [dir, ...w.cwd] })));
    all.runs.push(...nested.runs);
    all.finds.push(...nested.finds.map((f) => ({ ...f, cwd: [dir, ...f.cwd] })));
    all.sql.push(...nested.sql);
  }
  return all;
}

export function checkSessionWorktree(
  effects,
  { cwd, worktrees, isDirectory, resolveAlias = () => null, crossWorktree = false },
) {
  // The session is the worktree it works in: with `claude -w` CLAUDE_PROJECT_DIR stays on the
  // main checkout while cwd is the worktree; a session started in the main checkout that cd's
  // to ../<project>-<name> is put back there by the Bash tool after every command.
  const self = worktreeOf(cwd.tool, worktrees);
  if (!self) return null;
  for (const write of crossWorktree ? [] : effects.writes) {
    for (const file of writtenFiles(write, cwd.tool, isDirectory)) {
      const problem = otherWorktree(file, worktrees, self, `${file} e' scritto`);
      if (problem) return problem;
    }
  }
  for (const invocation of effects.git) {
    const git = resolvedGit(invocation, resolveAlias);
    if (!GIT_WRITES.has(git.sub) && git.sub !== '!') continue;
    const targets = gitTargets(git, cwd.tool, effects.env ?? []);
    for (const dir of crossWorktree ? [] : targets) {
      const problem = otherWorktree(dir, worktrees, self, `git ${git.sub} gira`);
      if (problem) return problem;
    }
  }
  return null;
}

// Actions that leave the machine or touch production: allowed, but only after the user says yes
// (permissionDecision "ask").
// prod-health.sh only reads.
const PRODUCTION_SCRIPT = /^(?:prod-(?!health\.sh$)[\w.-]+\.sh|deploy-[\w.-]+\.(?:sh|[cm]?[jt]s|py|rb)|(?:deploy|publish|release)(?:\.(?:sh|[cm]?[jt]s|py|rb))?)$/;
const SCRIPT_RUNNERS = new Set(['bash', 'sh', 'zsh', 'dash', 'source', '.', 'node', 'tsx', 'ts-node', 'bun', 'python', 'python3', 'ruby']);
// rollback.sh recreates production unless its environment is `staging`.
const DEPLOY_SCRIPTS = {
  'rollback.sh': (args) => args.find((arg) => !arg.startsWith('-')) !== 'staging',
};

// First operand of a shell runner that is the script: `bash -euo pipefail x.sh` takes `pipefail`
// as the operand of `-o`, so a flag cluster ending in o/O (and a bare `-c`) consumes the next word. `--` ends the options.
function scriptIndex(argv) {
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') return i + 1 < argv.length ? i + 1 : -1;
    if (!/^[-+]/.test(arg)) return i;
    if (/^[-+][A-Za-z]*[oO]$/.test(arg) || arg === '-c') i += 1;
  }
  return -1;
}

function productionScript(argv) {
  let index = 0;
  if (SCRIPT_RUNNERS.has(path.basename(argv[0]))) {
    index = scriptIndex(argv);
    if (index < 0) return null;
    // `bash -n deploy.sh` reads the script without running it.
    if (/^(?:ba|z|da)?sh$/.test(path.basename(argv[0])) && argv.slice(1, index).some((arg) => /^-[a-zA-Z]*n/.test(arg))) return null;
  }
  const name = path.basename(argv[index]);
  if (PRODUCTION_SCRIPT.test(name)) return name;
  const deploy = Object.hasOwn(DEPLOY_SCRIPTS, name) ? DEPLOY_SCRIPTS[name] : null;
  return deploy && deploy(argv.slice(index + 1)) ? name : null;
}

const ABSENT_LOG = 'codex-review-absent.log';

/**
 * Commits of a range whose Codex review is ABSENT and was not recovered later (D8). The absent
 * log keeps SHORT shas (the HEAD at Stop), so they match a range commit by prefix; a recovered
 * range base..head covers its commits as in `harness:metrics`. Missing logs mean nothing to list.
 */
export function unreviewedCommits(commits, absentText, recoveredText, isAncestor) {
  const absent = new Set();
  for (const line of String(absentText ?? '').split('\n')) {
    const sha = line.split(' ')[1];
    if (sha && /^[0-9a-f]{4,40}$/.test(sha)) absent.add(sha);
  }
  if (!absent.size) return [];
  const covered = coveredBy(parseRecovered(String(recoveredText ?? '')), isAncestor);
  return commits.filter((sha) => [...absent].some((short) => sha.startsWith(short)) && !covered(sha));
}

// The commit a push sends to main: `HEAD:main`, `+HEAD:main`, `HEAD:refs/heads/main`, or `main`.
function pushedToMain(args) {
  const refspecs = args.filter((arg) => !arg.startsWith('-')).slice(1);
  return refspecs
    .map((spec) => spec.replace(/^\+/, ''))
    .map((spec) => (spec.includes(':') ? spec.split(':') : [spec, spec]))
    .filter(([, dst]) => dst === 'main' || dst === 'refs/heads/main')
    .map(([src]) => src || 'HEAD');
}

const unreviewedNote = (shas) =>
  shas.length
    ? `; commit senza review Codex in arrivo su main: ${shas.map((sha) => sha.slice(0, 9)).join(', ')} ` +
      '(recupero: `harness/run review --commit <sha>`)'
    : '';

export function approvalReason(
  payload,
  { root, resolveAlias = () => null, mergeGap = () => [], unreviewed = () => [], worktrees = () => [], isDirectory = () => false },
) {
  const base = payload.cwd || root;
  if (['Edit', 'Write', 'MultiEdit'].includes(payload.tool_name) && payload.tool_input?.file_path) {
    return guardChange(path.resolve(base, payload.tool_input.file_path), { root, worktrees: worktrees() });
  }
  if (payload.tool_name !== 'Bash') return null;
  const effects = withAliasShells(bashEffects(payload.tool_input?.command), resolveAlias, base);
  for (const invocation of effects.git) {
    const git = resolvedGit(invocation, resolveAlias);
    const dir = path.resolve(base, ...git.cwd, ...git.dirs);
    const loss = gitLoss(git);
    if (loss) return `${loss}: serve il si' esplicito dell'utente`;
    if (git.sub === 'push') {
      const shas = [...new Set(pushedToMain(git.args).flatMap((src) => unreviewed(`origin/main..${src}`, dir, false)))];
      return `git push pubblica sul remote: serve il si\' esplicito dell\'utente${unreviewedNote(shas)}`;
    }
    // A merge into main is where finished tickets become everyone's: each must carry a PASS from
    // the verifier (harness/run verify), or the user says yes knowingly.
    // Every merged head counts: `git merge a b` brings both. A
    // non-ref argument (the text of -m) makes git log fail, which mergeGap reads as "nothing".
    const heads = git.sub === 'merge' ? git.args.filter((arg) => !arg.startsWith('-')) : [];
    const gap = [...new Set(heads.flatMap((head) => mergeGap(head, dir)))];
    const shas = [...new Set(heads.flatMap((head) => unreviewed(`main..${head}`, dir, true)))];
    if (gap.length) {
      return `il merge porta in main ticket senza verifier PASS (${gap.join(', ')}): lancia \`harness/run verify <slug> <Tn>\` o conferma${unreviewedNote(shas)}`;
    }
    if (shas.length) return `il merge porta in main${unreviewedNote(shas).replace(/^; /, ' ')}: conferma`;
  }
  for (const argv of effects.runs) {
    // An improvement of the instructions is written by an agent and decided by a person.
    const at = argv.findIndex((word) => /(?:^|\/)propose(?:\.mjs)?$/.test(word));
    if (at >= 0 && (/harness\/run$/.test(argv[at - 1] ?? '') || argv[at].endsWith('.mjs')) && ['try', 'approve', 'rollback'].includes(argv[at + 1])) {
      if (argv[at + 1] === 'try') return `propose try ${argv[at + 2] ?? ''} lancia almeno sei sessioni di Claude, consuma quota ed esegue il controllo della proposta in una copia: serve il si' dell'utente`;
      if (argv.includes('--untested')) return `propose approve ${argv[at + 2] ?? ''} --untested applica una modifica non dimostrata: serve il si' dell'utente`;
      return `propose ${argv[at + 1]} ${argv[at + 2] ?? ''} cambia le istruzioni degli agenti: serve il si\' dell'utente dopo aver visto la proposta`;
    }
    const script = productionScript(argv);
    if (script) return `${script} agisce sulla produzione: serve il si\' esplicito dell'utente`;
  }
  const risk = danger(effects, { root, cwd: base });
  if (risk) return `${risk.reason}: serve il si' esplicito dell'utente`;
  const trees = effects.writes.length ? worktrees() : [];
  for (const write of effects.writes) {
    for (const file of writtenFiles(write, base, isDirectory)) {
      const guard = guardChange(file, { root, worktrees: trees });
      if (guard) return guard;
    }
  }
  return null;
}

import { choices } from './models.mjs';

export function subagentModelProblem(input) {
  const type = input?.subagent_type ?? 'general-purpose';
  const allowed = choices(type);
  if (!allowed.length || allowed.includes(input?.model)) return null;
  const got = input?.model ? `model "${input.model}"` : 'nessun model';
  return `subagent ${type} con ${got}: passa model: "${allowed.join('" oppure "')}" nella chiamata Agent`;
}

export function evaluate(
  payload,
  {
    root,
    isTracked,
    releasedMigration = (file) => (MIGRATION_FILE.test(file) && isTracked(file) ? file : null),
    readCurrent = () => '',
    isDirectory = () => false,
    resolveAlias = () => null,
    worktrees = () => [],
    crossWorktree = false,
    tenantColumn = null,
    tenantPolicy = null,
  },
) {
  const toolName = payload.tool_name;
  const toolInput = payload.tool_input ?? {};
  const cwd = { root, tool: payload.cwd || root };
  if (toolName === 'Bash') {
    const effects = withAliasShells(bashEffects(toolInput.command), resolveAlias, cwd.tool);
    const bypass = hookBypass(effects, resolveAlias);
    if (bypass) return `${bypass}. Correggi la causa del fallimento dell'hook.`;
    const risk = danger(effects, { root, cwd: cwd.tool });
    if (risk?.decision === 'deny') return `${risk.reason}. Non si fa da qui: se serve davvero lo esegue l'utente.`;
    const scope = checkSessionWorktree(effects, {
      resolveAlias,
      cwd,
      worktrees: worktrees(),
      isDirectory,
      crossWorktree,
    });
    if (scope) return scope;
    for (const write of effects.writes) {
      for (const file of writtenFiles(write, payload.cwd || root, isDirectory)) {
        const relativePath = toRelative(root, file);
        const hunks = write.added === null ? [] : [write.added];
        const text = () => (write.append ? `${readCurrent(relativePath)}\n` : '') + write.added;
        const problem = write.rename
          ? checkMigrationRename(relativePath, releasedMigration)
          : checkChange(relativePath, hunks, { isTracked, text, before: write.partial ? null : () => readCurrent(relativePath), tenantColumn, tenantPolicy });
        if (problem) return `${problem} (scrittura via Bash)`;
      }
    }
    return null;
  }
  if (toolName === 'Agent') return subagentModelProblem(toolInput);
  if (!['Edit', 'Write', 'MultiEdit'].includes(toolName) || !toolInput.file_path) return null;
  const scope = checkSessionWorktree(
    { writes: [{ file: toolInput.file_path, cwd: [] }], git: [] },
    { cwd, worktrees: worktrees(), isDirectory, crossWorktree },
  );
  if (scope) return scope;
  const relativePath = toRelative(root, path.resolve(root, toolInput.file_path));
  return checkChange(relativePath, addedHunks(toolName, toolInput), {
    isTracked,
    text: () => newText(toolName, toolInput, readCurrent(relativePath)),
    before: () => readCurrent(relativePath),
    tenantColumn,
    tenantPolicy,
  });
}

// Tracked in the repository that holds the file, not in CLAUDE_PROJECT_DIR: a session rooted in
// the main checkout that edits ../<project>-<name>/… asked the wrong repository and saw "untracked".
export function trackedIn(root) {
  return (file) => {
    const absolute = path.resolve(root, file);
    const dir = path.dirname(absolute);
    if (!existsSync(dir)) return false;
    const result = spawnSync(
      'git',
      ['ls-files', '--error-unmatch', '--', path.basename(absolute)],
      {
        cwd: dir,
      },
    );
    return result.status === 0;
  };
}

// The first migration in `main` at or under `file`: `rm -rf …/migrations` removes them all.
export function releasedIn(root) {
  return (file) => {
    const absolute = path.resolve(root, file);
    if (!existsSync(absolute)) return null;
    const directory = statSync(absolute).isDirectory();
    const result = spawnSync(
      'git',
      [
        'ls-tree',
        '-r',
        '--name-only',
        '--full-name',
        'main',
        '--',
        directory ? '.' : path.basename(absolute),
      ],
      { cwd: directory ? absolute : path.dirname(absolute), encoding: 'utf8', maxBuffer: 64 << 20 },
    );
    if (result.status !== 0) return null;
    return result.stdout.split('\n').find((line) => MIGRATION_FILE.test(line)) ?? null;
  };
}

// Worktrees of the repository with their branch, main checkout first (git's own order).
export function listWorktrees(root) {
  const result = spawnSync('git', ['worktree', 'list', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) return [];
  return result.stdout
    .split('\n\n')
    .map((block) => ({
      path: /^worktree (.+)$/m.exec(block)?.[1],
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? 'detached',
    }))
    .filter((worktree) => worktree.path);
}

// Tickets of the merged range (newest first) whose newest code commit is not covered by a
// verifier PASS: no PASS, or a PASS recorded on a HEAD that does not contain that commit.
export function ticketsWithoutPass(commits, passed, contains = () => true) {
  const newest = new Map();
  for (const { hash, subject } of commits) {
    if (!/^(?:feat|fix|refactor|perf)[(:!]/.test(subject)) continue;
    const ticket = ticketOf(subject);
    if (ticket?.slug && !newest.has(ticket.key)) newest.set(ticket.key, hash);
  }
  return [...newest]
    .filter(([key, hash]) => !passed.has(key) || !contains(passed.get(key), hash))
    .map(([key]) => key)
    .reverse();
}

// Only a merge run in a checkout on main counts; any git failure means "nothing to ask".
function mergeGapIn(branch, dir) {
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (git(['branch', '--show-current']).stdout?.trim() !== 'main') return [];
  const log = git(['log', '--format=%H%x1f%s', `main..${branch}`]);
  if (log.status !== 0) return [];
  const gitDir = path.resolve(dir, git(['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim());
  const file = path.join(gitDir, VERIFIER_LOG);
  const passed = passedTickets(existsSync(file) ? readFileSync(file, 'utf8') : '');
  const commits = log.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, subject] = line.split('\x1f');
      return { hash, subject };
    });
  const contains = (head, hash) => git(['merge-base', '--is-ancestor', hash, head]).status === 0;
  return ticketsWithoutPass(commits, passed, contains);
}

// Real dependency of approvalReason: the commits of `range` with an ABSENT, unrecovered review.
// `onMain`: only when the checkout running the command is on main (a merge). Any git failure → [].
function unreviewedIn(range, dir, onMain) {
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (onMain && git(['branch', '--show-current']).stdout?.trim() !== 'main') return [];
  const log = git(['log', '--format=%H', range]);
  if (log.status !== 0) return [];
  const gitDir = path.resolve(dir, git(['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim());
  const read = (name) => {
    const file = path.join(gitDir, name);
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  };
  const isAncestor = (sha, of) => git(['merge-base', '--is-ancestor', sha, of]).status === 0;
  return unreviewedCommits(log.stdout.split('\n').filter(Boolean), read(ABSENT_LOG), read(RECOVERED_LOG), isAncestor);
}

const aliasIn = (cwd) => (name) => {
  const result = spawnSync('git', ['config', '--get', `alias.${name}`], { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() || null : null;
};

function main() {
  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) return;
  const payload = JSON.parse(raw);
  if (!payload || typeof payload !== 'object') return;
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const check = process.env.HARNESS_VERIFY_CHILD === '1' && payload.tool_name === 'Bash'
    ? preflight(payload.tool_input?.command ?? '', payload.cwd || root)
    : {};
  if (check.command) payload.tool_input = { ...payload.tool_input, command: check.command };
  const { tenantColumn, tenantPolicy } = projectConfig(root);
  const reason = check.error ?? evaluate(payload, {
    root,
    tenantColumn,
    tenantPolicy,
    isTracked: trackedIn(root),
    releasedMigration: releasedIn(root),
    // Aliases already in the repository's config: `git ci` where alias.ci = "commit -n".
    worktrees: () => listWorktrees(payload.cwd || root),
    crossWorktree: process.env.HARNESS_SINGLE_WORKTREE !== '1',
    resolveAlias: aliasIn(payload.cwd || root),
    readCurrent: (file) => {
      try {
        return readFileSync(path.join(root, file), 'utf8');
      } catch {
        // Not there, or a folder: the rest of the command is judged all the same.
        return '';
      }
    },
    isDirectory: (absolute) => existsSync(absolute) && statSync(absolute).isDirectory(),
  });
  const decision = reason ? 'deny' : 'ask';
  const why =
    reason ??
    approvalReason(payload, {
      root,
      resolveAlias: aliasIn(payload.cwd || root),
      mergeGap: mergeGapIn,
      unreviewed: unreviewedIn,
      worktrees: () => listWorktrees(payload.cwd || root),
      isDirectory: (absolute) => existsSync(absolute) && statSync(absolute).isDirectory(),
    });
  if (!why && check.command) {
    // No permission decision: the normal permission checks still apply.
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse', updatedInput: payload.tool_input,
      additionalContext: 'Verifier preflight corrected the literal test path or quoted the Playwright title.',
    } }) + '\n');
  }
  if (!why) return;
  logBlock(root, payload, why, decision);
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: decision,
        permissionDecisionReason: `guard-hook: ${why}`,
      },
    })}\n`,
  );
}

export function logBlock(root, payload, reason, decision) {
  const gitDir = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (gitDir.status !== 0) return;
  const entry = {
    ts: new Date().toISOString(),
    hook: 'guard',
    decision,
    tool: payload.tool_name,
    path: payload.tool_input?.file_path ?? null,
    reason: reason.slice(0, 200),
  };
  try {
    appendFileSync(
      path.join(path.resolve(root, gitDir.stdout.trim()), 'harness-blocks.log'),
      `${JSON.stringify(entry)}\n`,
    );
  } catch {
    // A read-only .git (sandbox) must never turn a deny into a crash.
  }
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
