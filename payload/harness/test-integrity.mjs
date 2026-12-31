// Test integrity. Judged only on ADDED lines of test files and gate
// configuration: a file that already holds a skipped test is not a violation.
// `test.skip(condition, 'reason')` is Playwright's runtime gating and stays allowed; a skip with a
// title (or none) disables a named test and does not.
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

export function testIntegrityProblem(relativePath, added) {
  // Rust keeps unit tests in the source file.
  const isTest = TEST_PATH.test(relativePath) || relativePath.endsWith('.rs');
  const own = SKIP_BY_LANGUAGE.find(([file]) => file.test(relativePath))?.[1];
  if (!isTest && !GATE_PATH.test(relativePath)) return null;
  const lines = added.split('\n');
  for (const [index, line] of lines.entries()) {
    if ((lines[index - 1] ?? '').includes(OVERRIDE)) continue;
    if (isTest && (SKIP_MARK.test(line) || SKIP_TITLE.test(line) || own?.test(line))) {
      return `test disattivato o isolato in ${relativePath}: ${line.trim().slice(0, 120)}`;
    }
    if (PASS_WITH_NO_TESTS.test(line)) return `--passWithNoTests in ${relativePath}`;
    if (SWALLOW.test(line) && GATE_WORD.test(line)) {
      return `exit code di un test/gate inghiottito in ${relativePath}: ${line.trim().slice(0, 120)}`;
    }
  }
  return null;
}
