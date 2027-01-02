#!/usr/bin/env node
// Loop step 5a: the committed diff stays inside the plan. Every file changed since <base>
// (default HEAD^) must be listed in a modifiable section of docs/slices/<slug>/FILES.md, where
// <slug> comes from the "(slug T-n)" tag of the HEAD subject. When the implementation leaves
// the plan, FILES.md changes too (AI-native SDLC playbook, plan mode play).
// Exit 1 with the list of files outside the plan; a commit without a slice tag only warns.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { asksCause, CAUSES, causeOf, ticketOf, typesIn } from './metrics.mjs';
import { isTest as routedTest } from './skill-route.mjs';
import { DOCUMENT, TEST_PATH } from './test-integrity.mjs';

// What the results are is held by a test that runs, not by a page that tells them.
const isTest = (file) => !DOCUMENT.test(file) && (routedTest(file) || TEST_PATH.test(file));

// "Da leggere, non modificare", "Fuori scope": listed to be read, not changed.
const READ_ONLY_SECTION = /leggere|non modificare|fuori/i;

// Files of the root that have no extension; any other word in backticks is a name of the code.
const PLAIN_FILE = /^(?:[A-Z]\w*file|justfile|gradlew|mvnw|LICENSE|NOTICE|CODEOWNERS|README|VERSION)$/;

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
      if (candidate.includes('/') || /\.\w+$/.test(candidate) || PLAIN_FILE.test(candidate)) planned.push(candidate);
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

// A regression ticket starts with a red `test(...)` commit; the `fix(...)` of the same ticket may
// not rewrite that test, or the proof the bug is gone is gone too (playbook, feedback loop). A `riordino`
// starts with tests that hold the results of today: rewritten, they would hold the new ones.
export function redTestsTouched(changed, redCommitFiles) {
  const red = new Set(redCommitFiles.filter((file) => isTest(file)));
  return changed.filter((file) => red.has(file));
}

// The plan is interrogated before the code (playbook, plan mode play): a code commit of a ticket
// says in its body what it could break, as a "Rischio:" line. Docs, tests and chores do not.
export function missingRisk(subject, body) {
  return /^(?:feat|fix|refactor|perf)[(:!]/.test(subject) && !/^Rischio:[ \t]*\S/m.test(body);
}

/** Whether the section of `ticket` in TICKETS.md has the type `riordino`. */
export const tidies = (ticketsMd, ticket) => /\briordino\b/i.test(typesIn(ticketsMd, ticket));

// Where the corrections come from is counted by harness/run metrics: a notice, never a stop.
export function missingCause(subject, body, types) {
  return /^fix[(:!]/.test(subject) && asksCause(types) && !causeOf(body);
}

/** Where a red test may be: also the languages that keep it in the source file or under names of their own. */
export const holdsRed = (file) => isTest(file) || /\.rs$|\.cy\.[cm]?[jt]sx?$|\.feature$|(?:^|\/)[^/]*\.?Tests?\/.*\.(?:cs|fs|vb)$/.test(file);

/** `Senza rosso T2: <reason>` in EXIT.md: no test can show this defect, and why. */
export const noRed = (exit, ticket) => new RegExp(`^[-*\\s]*Senza rosso ${ticket.replace(/^T-?/, 'T-?')}:[ \\t]*\\S.{9,}$`, 'm').test(exit);

/** `Gia' fissati da: test/prezzo.test.js`: the tests that held the results before this ticket. */
export const heldBy = (body) => [...body.matchAll(/^Gi(?:à|a') fissati da:\s*(.+)$/gm)].flatMap(([, list]) => list.split(/[\s,`]+/)).filter(Boolean).map((file) => path.posix.normalize(file));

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
  const changed = git(root, ['diff', '--name-only', '--no-renames', '-z', `${base}`, 'HEAD']).split('\0').filter(Boolean);
  let status = 0;
  const body = git(root, ['log', '-1', '--format=%b', 'HEAD']);
  if (missingRisk(subject, body)) {
    console.log(`plan-drift: ${ticket.key} has no "Rischio:" line in the commit body.`);
    console.log(`Say what the change could break and the riskiest step in a new commit: git commit --allow-empty -m "${subject.replace(/["`$\\]/g, '')}" -m "Rischio: …", with the other lines the old body had (Causa, Già fissati da). Then harness/run risk ${base === 'HEAD^' ? '<commit before the ticket>' : base}.`);
    status = 1;
  }
  const ticketsMd = path.join(root, 'docs/slices', slug, 'TICKETS.md');
  const [tickets, id] = [existsSync(ticketsMd) ? readFileSync(ticketsMd, 'utf8') : '', ticket.key.slice(slug.length + 1)];
  const tidying = tidies(tickets, id);
  if (missingCause(subject, body, typesIn(tickets, id))) console.error(`plan-drift: nel corpo del fix di ${ticket.key} manca «Causa: ${CAUSES.join(' | ')}»`);
  if (/^fix[(:!]/.test(subject) || (tidying && !/^test[(:!]/.test(subject))) {
    const own = (line) => ticketOf(line.slice(41))?.key === ticket.key;
    const isRed = (line) => /^test[(:!]/.test(line.slice(41));
    // The test as its newest test(...) commit left it.
    const version = new Map();
    const redFiles = git(root, ['log', '--format=%H %s', '--fixed-strings', `--grep=(${slug} `, 'HEAD^'])
      .split('\n')
      // By the tag as it is read everywhere: `(demo T-1)` and `(demo T1) (#12)` are T1 too.
      .filter((line) => isRed(line) && own(line))
      .flatMap((line) =>
        git(root, ['show', '--name-only', '--diff-filter=d', '-z', '--format=', line.slice(0, 40)]).split('\0').filter(Boolean).map((file) => {
          if (!version.has(file)) version.set(file, line.slice(0, 40));
          return file;
        }),
      );
    const held = tidying ? heldBy(body) : [];
    redFiles.push(...held);
    // A file, and one that was there before this commit: a folder or a new test held nothing.
    const isIn = (file) => (commit) => spawnSync('git', ['cat-file', '-t', `${commit}:${file}`], { cwd: root, encoding: 'utf8' }).stdout.trim() === 'blob';
    const lost = held.filter((file) => !isTest(file) || !isIn(file)('HEAD') || ![base, 'HEAD^'].some(isIn(file)));
    if (lost.length || (tidying && !redFiles.some((file) => isTest(file) && isIn(file)('HEAD')))) {
      console.log(lost.length ? `plan-drift: not a test of this repository: ${lost.join(', ')}` : `plan-drift: nothing holds the results of today in ${ticket.key}.`);
      console.log('A tidying starts with a test(...) commit, green on the old code; when the tests are already there, name them in the body: "Già fissati da: <file>".');
      status = 1;
    }
    // Only what the fix commits changed: a wide base also holds the test(...) commit, and its own test
    // file is not a rewrite. A test that is again what it was has been put back, not rewritten.
    const filesOf = (...range) => git(root, ['diff', '--name-only', '--no-renames', '-z', ...range]).split('\0').filter(Boolean);
    const fixes = git(root, ['log', '--no-merges', '--format=%H %s', `${base}..HEAD`]).split('\n').filter((line) => line && own(line) && !isRed(line)).map((line) => line.slice(0, 40));
    const fixFiles = [...new Set([...filesOf('HEAD^', 'HEAD'), ...fixes.flatMap((sha) => filesOf(`${sha}^`, sha))])];
    const touched = redTestsTouched(fixFiles, redFiles).filter((file) => filesOf(version.get(file) ?? base, 'HEAD').includes(file));
    if (touched.length) {
      console.log(tidying ? `plan-drift: the tidying rewrites the tests that hold the results of today in ${ticket.key}:` : `plan-drift: the fix rewrites the red test of ${ticket.key}:`);
      for (const file of touched) console.log(`  ${file}`);
      console.log(tidying ? 'Same results, same tests: a result that has to change is a question to the user and another ticket.' : 'Fix the code, not the test; a wrong test is a new test(...) commit first.');
      status = 1;
    }
  }
  const exitMd = path.join(root, 'docs/slices', slug, 'EXIT.md');
  if (/^(?:feat|fix|refactor|perf)[(:!]/.test(subject) && /\bdifetto\b/i.test(typesIn(tickets, id)) && !noRed(existsSync(exitMd) ? readFileSync(exitMd, 'utf8') : '', id)) {
    const before = git(root, ['log', '--format=%H %s', '--fixed-strings', `--grep=(${slug} `, 'HEAD^']).split('\n').filter((line) => /^test[(:!]/.test(line.slice(41)) && ticketOf(line.slice(41))?.key === ticket.key);
    if (!before.some((line) => git(root, ['show', '--name-only', '--diff-filter=d', '-z', '--format=', line.slice(0, 40)]).split('\0').some((file) => file && holdsRed(file)))) {
      console.log(`plan-drift: ${id} è un difetto e nessun commit test(...) prima della correzione lo riproduce.`);
      console.log(`Togli la correzione (git revert), committa il test e guardalo fallire, poi rimettila in un commit nuovo «fix: … (${slug} ${id})» con la riga «Rischio:» (non un revert del revert: non ha il tag). Se un test non è possibile, in EXIT.md: «Senza rosso ${id}: <motivo>».`);
      status = 1;
    }
  }
  const outside = outsidePlan(changed, plannedPaths(readFileSync(filesMd, 'utf8')), slug);
  if (outside.length === 0) return status;
  console.log(`plan-drift: ${outside.length} file outside docs/slices/${slug}/FILES.md:`);
  for (const file of outside) console.log(`  ${file}`);
  console.log('Add them to FILES.md, or take them out of the diff, in a new commit.');
  return 1;
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
