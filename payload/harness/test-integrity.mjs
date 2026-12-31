// Test integrity. Judged only on ADDED lines of test files and gate
// configuration: a file that already holds a skipped test is not a violation.
// `test.skip(condition, 'reason')` is Playwright's runtime gating and stays allowed, like
// `condition ? describe : describe.skip` and pytest's `skipif(condition)`; a skip with a title (or
// none), or behind a condition that is always the same, disables a named test and does not.
export const TEST_PATH =
  /(^|\/)(tests?|__tests__|e2e|specs?)\/|\.(spec|test)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.(?:py|rb)$|_(?:test|spec)\.(?:py|go|rb|exs|dart|cc|cpp|c)$|(?:Tests?|Spec|IT)\.(?:java|kt|scala|groovy|cs|fs|vb|php|swift)$|(^|\/)conftest\.py$/;
const GATE_PATH =
  /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)(jest|vitest|playwright)\.config\.[\w.]+$|(^|\/)package\.json$|(^|\/)turbo\.json$|(^|\/)(?:Makefile|justfile|tox\.ini|noxfile\.py|pyproject\.toml|pom\.xml|build\.gradle(?:\.kts)?|Rakefile|composer\.json|mix\.exs|\.gitlab-ci\.yml)$/i;
const SKIP_MARK =
  /\b(?:it|test|describe|context|suite|bench)\s*(?:\.\s*\w+\s*)*\.\s*(?:only|todo|fixme|failing)\b|\b(?:describe|context|suite)\s*(?:\.\s*\w+\s*)*\.\s*skip\b|\btest\s*\.\s*describe\s*\.\s*skip\b|\bx(?:it|test|describe|context)\s*\(|@\s*pytest\.mark\.(?:skip|skipif|xfail)\b|\b(?:pytest|unittest)\.skip\b|@\s*unittest\.skip\b/;
// The same act in the other languages, each only in its own files: `skip(` is a word elsewhere.
const SKIP_BY_LANGUAGE = [
  [/\.go$/, /\b[tbf]\.(?:Skip|Skipf|SkipNow)\(/],
  [/\.rs$/, /#\[ignore\b/],
  [/\.(?:java|kt|scala|groovy)$/, /@(?:Disabled|Ignore)\b/],
  [/\.(?:cs|fs|vb)$/, /\bSkip\s*=\s*"|\[\s*Ignore\b|\bAssert\.(?:Ignore|Inconclusive)\(/],
  [/\.rb$/, /\bx(?:it|describe|context|specify)\b|\b(?:skip|pending)(?:\s+['"]|\s*$|\()/],
  [/\.php$/, /\bmarkTest(?:Skipped|Incomplete)\(|->(?:skip|todo)\(/],
  [/\.exs?$/, /@(?:tag|moduletag|describetag)\s+(?::skip\b|skip:)/],
  [/\.dart$/, /\bskip:\s*(?:true|['"])|@Skip\(/],
  [/\.swift$/, /\bXCTSkip\b|\.disabled\(/],
  [/\.(?:cc|cpp|c)$/, /\bGTEST_SKIP\(|\bTEST(?:_F|_P)?\([^)]*\bDISABLED_/],
];
const SKIP_TITLE = /\b(?:it|test)\s*\.\s*skip\s*\(\s*(?:['"`]|\))/;
const PASS_WITH_NO_TESTS = /--pass-?with-?no-?tests\b/i;
const SWALLOW = /\|\|\s*true\b|;\s*true\b|\|\|\s*exit\s+0\b|\|\|\s*:\s*['"]?\s*$/;
const GATE_WORD =
  /\b(go test|go vet|cargo|gradlew?|mvnw?|dotnet|rspec|phpunit|mix|clippy|mypy|ruff|ctest|test|tests|jest|vitest|playwright|pytest|lint|typecheck|tsc|eslint|coverage|validate|audit)\b/i;
const OVERRIDE = 'harness-allow-test-integrity';

// The part of a test that a condition decides: `DB ? describe : describe.skip`, either way round.
const CHOICE = /\?\s*(?:(describe|context|suite|it|test)\s*:\s*\1\s*\.\s*skip\b(?!\s*\()|(describe|context|suite|it|test)\s*\.\s*skip\s*:\s*\2\b(?!\s*\.))/g;
const SKIPIF = /@\s*pytest\.mark\.skipif\s*\(\s*([^,\n]+)/g;

/** `false`, `1 === 2`, `!true` or `false && DB` decide nothing. */
function decides(condition) {
  const bare = condition.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, ' ');
  if (/\b(?:true|false|0|1)\b\s*\)*\s*(?:&&|\|\||and\b|or\b)|(?:&&|\|\||\band|\bor)\s*[(!\s]*(?:true|false|0|1)\b(?!\s*[=!<>])/i.test(bare)) return false;
  return /[A-Za-z_$]/.test(bare.replace(/\b(?:const|let|var|export|default|true|false|null|undefined|void|None|not|and|or|is|in|NaN)\b/gi, ' '));
}

/** The text with the conditional skips blanked, line by line as before. */
function withoutConditional(text) {
  const blank = (found) => found.replace(/[^\n]/g, ' ');
  return text
    .replace(CHOICE, (found, _a, _b, at) => {
      // The condition: this line up to `?`, or the one above when the formatter broke it there.
      const line = text.slice(0, at).trimEnd().split('\n').at(-1);
      return decides(line.split(/(?<![=!<>])=(?![=>])|=>|;|\breturn\b/).at(-1)) ? blank(found) : found;
    })
    .replace(SKIPIF, (found, condition) => (decides(condition) ? blank(found) : found));
}

/** `before`: the file as it was, when `added` is the whole new text. What it already held is not judged. */
export function testIntegrityProblem(relativePath, added, before = '') {
  const known = problems(relativePath, before).map(({ line }) => line);
  for (const { line, reason } of problems(relativePath, added)) {
    const at = known.indexOf(line);
    if (at < 0) return reason;
    known.splice(at, 1);
  }
  return null;
}

function problems(relativePath, text) {
  // Rust keeps unit tests in the source file.
  const isTest = TEST_PATH.test(relativePath) || relativePath.endsWith('.rs');
  const own = SKIP_BY_LANGUAGE.find(([file]) => file.test(relativePath))?.[1];
  if (!text || (!isTest && !GATE_PATH.test(relativePath))) return [];
  const found = [];
  const lines = text.split('\n');
  const judged = isTest ? withoutConditional(text).split('\n') : lines;
  for (const [index, line] of lines.entries()) {
    const add = (reason) => found.push({ line: line.trim(), reason });
    const active = judged[index];
    if ((lines[index - 1] ?? '').includes(OVERRIDE)) continue;
    if (isTest && (SKIP_MARK.test(active) || SKIP_TITLE.test(active) || own?.test(active)))
      add(`test disattivato o isolato in ${relativePath}: ${line.trim().slice(0, 120)}`);
    else if (PASS_WITH_NO_TESTS.test(line)) add(`--passWithNoTests in ${relativePath}`);
    else if (SWALLOW.test(line) && GATE_WORD.test(line))
      add(`exit code di un test/gate inghiottito in ${relativePath}: ${line.trim().slice(0, 120)}`);
  }
  return found;
}
