#!/usr/bin/env node
// Loop step 5a: the committed diff stays inside the plan. Every file changed since <base>
// (default HEAD^) must be listed in a modifiable section of docs/slices/<slug>/FILES.md, where
// <slug> comes from the "(slug T-n)" tag of the HEAD subject. When the implementation leaves
// the plan, FILES.md changes in the same commit (AI-native SDLC playbook, plan mode play).
// Exit 1 with the list of files outside the plan; a commit without a slice tag only warns.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ticketOf } from './metrics.mjs';

// "Da leggere, non modificare", "Fuori scope": listed to be read, not changed.
const READ_ONLY_SECTION = /leggere|non modificare|fuori/i;

const TICKET_TITLE = /^\W*T-?\d+[a-z]?\b/;

// Backticked paths of the sections the ticket may change; `path:12-30` keeps only the path.
export function plannedPaths(filesMd) {
  const planned = [];
  // The level of the read-only heading we are under; its subsections are read-only too.
  let readOnly = 0;
  for (const line of filesMd.split('\n')) {
    const heading = /^(#{2,})\s+(.*)$/.exec(line);
    if (heading) {
      const [, { length: level }, title] = heading;
      if (readOnly && level > readOnly) continue;
      // The title of a ticket says what it does («Leggere le note»), not what may be changed.
      readOnly = !TICKET_TITLE.test(title) && READ_ONLY_SECTION.test(title) ? level : 0;
      continue;
    }
    if (readOnly) continue;
    for (const [, token] of line.matchAll(/`([^`\s]+)`/g)) {
      const candidate = token.replace(/:[\d~,-].*$/, '');
      if (candidate.includes('/') || /\.\w+$/.test(candidate)) planned.push(candidate);
    }
  }
  return planned;
}

const globRegExp = (pattern) =>
  new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '\u0001')
      .replace(/\*\*/g, '\u0000')
      .replace(/\*/g, '[^/]*')
      .replace(/\u0001/g, '(?:.*/)?')
      .replace(/\u0000/g, '.*')}$`,
  );

export function outsidePlan(changed, planned, slug) {
  const own = `docs/slices/${slug}/`;
  const covers = (entry, file) =>
    entry === file ||
    (entry.endsWith('/') && file.startsWith(entry)) ||
    (entry.includes('*') && globRegExp(entry).test(file));
  return changed.filter(
    (file) => !file.startsWith(own) && !planned.some((entry) => covers(entry, file)),
  );
}

const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|tests?|e2e)\/|_test\.py$|(?:^|\/)test_[^/]+\.py$)/;

// A regression ticket starts with a red `test(...)` commit; the `fix(...)` of the same ticket may
// not rewrite that test, or the proof the bug is gone is gone too (playbook, feedback loop).
export function redTestsTouched(changed, redCommitFiles) {
  const red = new Set(redCommitFiles.filter((file) => TEST_FILE.test(file)));
  return changed.filter((file) => red.has(file));
}

// The plan is interrogated before the code (playbook, plan mode play): a code commit of a ticket
// says in its body what it could break, as a "Rischio:" line. Docs, tests and chores do not.
export function missingRisk(subject, body) {
  return /^(?:feat|fix|refactor|perf)[(:!]/.test(subject) && !/^Rischio:\s*\S/m.test(body);
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
  return result.stdout;
}

function main(argv) {
  const base = argv[0] ?? 'HEAD^';
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const subject = git(root, ['log', '-1', '--format=%s', 'HEAD']).trim();
  const ticket = ticketOf(subject);
  const slug = ticket?.slug;
  if (!slug) {
    console.error(`plan-drift: no "(slug T-n)" tag in the HEAD subject; diff not checked`);
    return 0;
  }
  const filesMd = path.join(root, 'docs/slices', slug, 'FILES.md');
  if (!existsSync(filesMd)) {
    console.error(`plan-drift: docs/slices/${slug}/FILES.md not found`);
    return 1;
  }
  const changed = git(root, ['diff', '--name-only', '-z', `${base}`, 'HEAD']).split('\0').filter(Boolean);
  let status = 0;
  if (missingRisk(subject, git(root, ['log', '-1', '--format=%b', 'HEAD']))) {
    console.log(`plan-drift: ${ticket.key} has no "Rischio:" line in the commit body.`);
    console.log('Say what the change could break and the riskiest step, then amend the body.');
    status = 1;
  }
  if (/^fix[(:!]/.test(subject)) {
    const redFiles = git(root, ['log', '--format=%H %s', '--fixed-strings', `--grep=(${ticket.key})`, 'HEAD^'])
      .split('\n')
      .filter((line) => / test[(:!]/.test(` ${line.slice(41)}`))
      .flatMap((line) =>
        git(root, ['show', '--name-only', '-z', '--format=', line.slice(0, 40)]).split('\0'),
      )
      .filter(Boolean);
    // Only what the fix commit itself changed: a wide base also holds the test(...) commit,
    // and its own test file is not a rewrite.
    const fixFiles = git(root, ['diff', '--name-only', '-z', 'HEAD^', 'HEAD']).split('\0').filter(Boolean);
    const touched = redTestsTouched(fixFiles, redFiles);
    if (touched.length) {
      console.log(`plan-drift: the fix rewrites the red test of ${ticket.key}:`);
      for (const file of touched) console.log(`  ${file}`);
      console.log('Fix the code, not the test; a wrong test is a new test(...) commit first.');
      status = 1;
    }
  }
  const outside = outsidePlan(changed, plannedPaths(readFileSync(filesMd, 'utf8')), slug);
  if (outside.length === 0) return status;
  console.log(`plan-drift: ${outside.length} file outside docs/slices/${slug}/FILES.md:`);
  for (const file of outside) console.log(`  ${file}`);
  console.log('Add them to FILES.md in the same commit, or take them out of the diff.');
  return 1;
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
