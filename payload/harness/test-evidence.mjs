import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { projectConfig } from './project.mjs';
import { verifyCommands } from './stack.mjs';
import { TEST_PATH } from './test-integrity.mjs';
import { refused, runnerOf } from './test-runners.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * What the verifier process may run, and nothing else: reading, history and the commands of the
 * project (harness.config.json, or those its build files point to).
 */
export function permissionsFor(commands) {
  return [
    'Read', 'Grep', 'Glob',
    'Bash(node --test harness/*.test.mjs)',
    'Bash(graphify explain:*)', 'Bash(graphify affected:*)',
    'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git diff:*)',
    // `go test -v ./...` also allows one package: the whole suite is not the only useful proof.
    ...commands.map((command) => `Bash(${command.trim().replace(/ \.\/\.\.\.$/, '')}:*)`),
  ];
}
const config = projectConfig(ROOT);
export const projectCommands = verifyCommands(ROOT, config);
export const verifierPermissions = permissionsFor(projectCommands);

const bashGrants = (permissions) =>
  permissions
    .map((grant) => /^Bash\((.+)\)$/.exec(grant)?.[1])
    .filter(Boolean)
    .map((grant) => {
      const prefix = grant.endsWith(':*');
      const body = (prefix ? grant.slice(0, -2) : grant)
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*');
      return new RegExp('^' + body + (prefix ? '(?:\\s|$)' : '$'));
    });

const PROGRAM =
  /^(?:(?:pnpm|npx|npm|yarn|bun|deno|node|bash|sh|docker|curl|cd|pytest|python3?|uv|poetry|tox|go|cargo|mvn|gradle|dotnet|bundle|rspec|rake|ruby|php|composer|mix|dart|flutter|swift|xcodebuild|cmake|ctest|make|just|bazel|sbt|terraform)|(?:\.\/|vendor\/bin\/|bin\/)[\w./-]+|harness\/run) \S/;

// Commands an EXIT.md names that the verifier may not run: one denied call voids the whole run.
// Templates such as `<spec>` are instructions, not commands.
export function deniedCommands(exit, permissions = verifierPermissions) {
  const grants = bashGrants(permissions);
  const spans = [...exit.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].flatMap((m) => m[1].split('\n'));
  const inline = exit.replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');
  spans.push(...[...inline.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]));
  const commands = spans
    .map((span) => span.trim())
    .filter((span) => PROGRAM.test(span))
    .filter((span) => !/<[^>]+>/.test(span));
  return [...new Set(commands)].filter(
    (command) => /[;&|><`$]|\s--watch\b(?!=false)/.test(command) || !grants.some((grant) => grant.test(command)),
  );
}

const runner =
  /^(?:node --test|pnpm (?:--(?:dir|filter) [\w@./-]+ )?(?:exec |run )?(?:test(?::[\w-]+)*|vitest run|jest|playwright test)|npx (?:jest|vitest run|playwright test)|(?:npm(?: --prefix [\w./-]+)?|yarn(?: --cwd [\w./-]+)?|bun) (?:run )?test(?::[\w-]+)*|(?:(?:uv|poetry) run )?(?:pytest|python3? -m pytest))(?=\s|$)/;
// For pytest -v is «verbose»; for the other runners it is the version.
const PYTEST = /^(?:(?:uv|poetry) run )?(?:python3? -m )?pytest(?=\s|$)/;
export function isTestCommand(command) {
  if (/[;&|><`$\r\n]/.test(command)) return false;
  if (runnerOf(command, config.testRunners)) return true;
  return (
    runner.test(command) &&
    !refused(command) &&
    !/(?:^|\s)(?:-[hVv]|--(?:help|version|list\S*|dry-run|collect-only|passWithNoTests|watch(?!\S*=false(?:\s|$))\S*|ui|debug|update-snapshots|updateSnapshot))(?:=|\s|$)|test:watch\b/i.test(
      PYTEST.test(command) ? command.replace(/ -v(?= |$)/g, '') : command,
    )
  );
}
// Only the lines a runner writes about its own result can turn a run down. A message the code under
// test prints («Error: …») or a test called «shows 3 errors» once voided runs that were green.
const COUNT = String.raw`\d+\s+(?:passed|failed|failures?|errors?|skipped|todo|cancelled|flaky|did not run|pending|xfailed|xpassed|interrupted|warnings?|deselected|obsolete|total|tests?|suites?)`;
const summaryLine = new RegExp(
  String.raw`^=*\s*(?:(?:Tests?|Test Files|Test Suites|Suites|Snapshots|Errors|Type Errors|Summary|Result):?\s+)?${COUNT}(?:\s*[,|;]\s*${COUNT})*(?:\s*\([^()]*\))?(?:\s+in [\d.]+\s?m?s(?:\s*\([^()]*\))?)?\s*=*$`,
  'i',
);
const badCount = /\b[1-9]\d*\s+(?:failed|failures?|errors?|skipped|todo|cancelled|flaky|did not run|pending|xfailed|interrupted)\b/i;
const negative =
  /^(?:(?:Error: )?No (?:test files|tests) (?:were |are )?(?:found|collected)|ran 0 tests?(?=\.?$| (?:in|across) \d)|(?:#|ℹ)\s+(?:fail|cancelled|skipped|todo)\s+[1-9]\d*|(?:#|ℹ)\s+pass\s+0\b)/i;
// Written by the runners in this case only: «fail: retry policy» is a message of the code under test.
const redLine = /^(?:FAIL|not ok)\b/;
const nothingRan = /\b0 (?:passed|tests?\b)/i;
const refuses = (line, index, lines) =>
  negative.test(line) ||
  redLine.test(line) ||
  (summaryLine.test(line) && (badCount.test(line) || nothingRan.test(line))) ||
  // After its last count the runner speaks, not the code under test.
  (/^Error:/i.test(line) && !lines.slice(index + 1).some((later) => summaryLine.test(later) || /^(?:#|ℹ) pass/.test(later)));
const clean = (output) => stripVTControlCharacters(output).split(/\r?\n/).map((line) => line.trim());

/**
 * The words of the runner in the line that decided, and the test file it names. The rest was written by the
 * code under test, or is the title of a test: it may hold names and passwords, and the receipt stays on disk.
 */
function runnerWords(line) {
  const known = negative.exec(line)?.[0];
  if (known) return known;
  if (summaryLine.test(line)) return line.replace(/\s*\((?![\d.:]+\s?m?s?\))[^()]*\)/g, '');
  const point = /^not ok(?: \d+)?/.exec(line)?.[0];
  if (point) return point;
  const file = line.split(/\s+/).find((word) => /^[\w@./-]+$/.test(word) && TEST_PATH.test(word));
  const head = [/^(?:FAIL|Error:)/i.exec(line)?.[0], file].filter(Boolean).join(' ');
  return line === head ? head : `${head} [testo omesso]`;
}

/** Why a run was turned down: the line that decided, without what could be somebody's data. */
export function rejectedLine(output, command = '') {
  const line = runnerOf(command, config.testRunners) ? null : clean(output).find(refuses);
  return line
    ? runnerWords(line).slice(0, 160)
    : 'riepilogo assente, tagliato o incompleto';
}
const positive =
  /^(?:(?:#|ℹ)\s+pass\s+[1-9]\d*|(?:Tests:?\s+|=+\s*)?[1-9]\d* passed(?:, [1-9]\d* total|\s+\([^)]+\)|(?:, \d+ (?:warnings?|deselected))* in [\d.]+s(?: \(\d+:\d\d:\d\d\))?(?: =+)?)?)$/i;
export function summaries(output, command = '') {
  const lines = clean(output);
  const own = runnerOf(command, config.testRunners);
  if (own) return own.read(lines);
  if (lines.some(refuses)) return [];
  return lines.filter((line) => {
    if (!positive.test(line)) return false;
    const counts = line.match(/^(?:Tests:?\s+)?(\d+) passed(?:, (\d+) total|\s+\((\d+)\))$/i);
    if (counts && counts[1] !== (counts[2] ?? counts[3])) return false;
    if (/^(?:#|ℹ)/.test(line))
      return lines.includes(line[0] + ' fail 0') && lines.includes(line.replace('pass', 'tests'));
    return true;
  });
}
