// Test integrity. Judged only on ADDED lines of test files and gate
// configuration: a file that already holds a skipped test is not a violation.
// `test.skip(condition, 'reason')` is Playwright's runtime gating and stays allowed, like
// `condition ? describe : describe.skip`, pytest's `skipif(condition)` and Go's `if testing.Short() {
// t.Skip() }`; a skip with a title (or none), or behind a condition that is always the same, disables a
// named test and does not.
export const TEST_PATH =
  /(^|\/)(tests?|__tests__|e2e|specs?)\/|\.(spec|test)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.(?:py|rb)$|_(?:test|spec)\.(?:py|go|rb|exs|dart|cc|cpp|c)$|(?:Tests?|Spec|IT)\.(?:java|kt|scala|groovy|cs|fs|vb|php|swift)$|(^|\/)conftest\.py$/;
const GATE_PATH =
  /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)(jest|vitest|playwright)\.config\.[\w.]+$|(^|\/)package\.json$|(^|\/)turbo\.json$|(^|\/)(?:Makefile|justfile|tox\.ini|noxfile\.py|pyproject\.toml|pom\.xml|build\.gradle(?:\.kts)?|Rakefile|composer\.json|mix\.exs|\.gitlab-ci\.yml)$/i;
// Rust keeps unit tests in the source file.
const isTestFile = (file) => TEST_PATH.test(file) || file.endsWith('.rs');
export const isGateFile = (file) => isTestFile(file) || GATE_PATH.test(file);
// A document that names `it.only` switches nothing off.
const DOCUMENT = /\.(?:mdx?|txt|rst|adoc)$/i;
// Files that hold no JavaScript test; any other extension without rules of its own may.
const NO_SCRIPT = /\.(?:json\w*|ya?ml|toml|xml|csv|snap|svg|css|sql|log|sh|bash)$|(?:^|\/)[^./]+$/i;

// The modifiers of a runner, bounded: `test.describe.serial.only`.
const CHAIN = String.raw`\s*(?:\.\s*\w+\s*){0,6}\.\s*`;
// `context.todo.title` reads a field, `describe.only.each` is still the runner.
const NOT_A_FIELD = String.raw`\b(?!\s*\.\s*(?!(?:each|for|concurrent|sequential|extend|skip|skipIf|runIf)\b))`;
const QUOTE = '[\'"`]';
const js = (source) => new RegExp(source, 'g');
// Read on the whole text: a formatter may put the title on the next line.
const JS_OFF = [
  js(String.raw`\b(?:it|test|describe|bench)${CHAIN}(?:only|todo|fixme|failing)${NOT_A_FIELD}`),
  js(String.raw`(?<!\.)\b(?:context|suite)${CHAIN}only${NOT_A_FIELD}`),
  js(String.raw`\b(?:suite${CHAIN}(?:only|skip|todo|fixme|failing)\s*\(|context${CHAIN}(?:only|skip|todo|fixme|failing)\s*\(\s*${QUOTE})`),
  js(String.raw`(?:\bdescribe|(?<!\.)\b(?:context|suite))${CHAIN}skip${NOT_A_FIELD}`),
  js(String.raw`\b(?:it|test)${CHAIN}skip\s*(?:\(\s*${QUOTE}|\.\s*(?:each|for|concurrent|only)\b)`),
  js(String.raw`\bx(?:it|test|describe|context)\s*(?:\(|\.\s*each\b)`),
  js(String.raw`(?<![.\w$])f(?:it|describe|context)\s*(?:\(\s*${QUOTE}|\.\s*each\b)`),
  // node:test: test('title', { skip: true }, …)
  js(String.raw`\b(?:it|test|describe|suite)\s*\(\s*(['"\`])(?:\\.|(?!\1)[^\\\n]){0,500}\1\s*,\s*\{[^{}]{0,500}?\b(?:skip|only|todo)\s*:\s*(?:true\b|${QUOTE})`),
];
const JS_RUNTIME = /\b(?:it|test)\s*\.\s*skip\s*\(\s*\)/;
// Calls that carry their condition as first argument.
const JS_CONDITION = js(String.raw`\b(?:it|test|describe|context|suite)${CHAIN}(skip|skipIf|runIf)\s*\((?!\s*(?:${QUOTE}|\)))`);
const PY_CONDITION = /\b(?:pytest\.mark\.(skipif)|unittest\.(skipIf|skipUnless))\s*\(/g;
// The same act in the other languages, each only in its own files: `skip(` is a word elsewhere.
// `off` always disables a test; `atRun` does unless a condition decides (underCondition).
const LANGUAGES = [
  [/\.py$/, { off: /@\s*pytest\.mark\.xfail\b|\bpytest\.mark\.skip\b|\bunittest\.skip\b/, atRun: /\bpytest\.skip\b|\.skipTest\(/ }],
  [/\.go$/, { atRun: /\b[tbf]\.(?:Skip|Skipf|SkipNow)\(/ }],
  [/\.rs$/, { off: /#\[ignore\b/ }],
  [/\.(?:java|kt|scala|groovy)$/, { off: /@(?:Disabled|Ignore)\b/ }],
  [/\.(?:cs|fs|vb)$/, { off: /\bSkip\s*=\s*"|\[\s*Ignore\b/, atRun: /\bAssert\.(?:Ignore|Inconclusive)\(/ }],
  // At the start of a statement: `eq :pending`, `orders.skip(5)` and `DB || skip('x')` are ordinary code.
  [/\.rb$/, {
    off: /\bx(?:it|describe|context|specify)\b|\bRSpec\.(?:skip|pending)\b/,
    atRun: /(?:^|;|(?:\{|\bdo\b)(?:\s*\|[^|]*\|)?|\b(?:then|return)\s|\bdef\s+\w+\s*=)\s*(?:self\.)?(?:skip|pending)\b(?=\s*(?:$|\(|\})|\s+(?:['"%A-Z]|(?:if|unless)\b))/,
  }],
  // Pest, at the end of any chain of calls; the `skip(10)` of a query takes a number.
  [/\.php$/, { off: /(?:^\s*(?:[\]}]\s*,?\s*\)\s*)?|\}\s*,?\s*\)\s*|\b(?:it|test|describe)\(.{0,500}\)\s*)(?:->\w+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*){0,20}->(?:skip\(\s*(?:\)|['"]|(?:fn\s*\(\)\s*=>\s*)?true\b)|todo\(\s*\))/, atRun: /\bmarkTest(?:Skipped|Incomplete)\(/ }],
  [/\.exs?$/, { off: /@(?:tag|moduletag|describetag)\s+(?::skip\b|skip:)/ }],
  [/\.dart$/, { off: /\bskip:\s*(?:true|['"])|@Skip\(/ }],
  [/\.swift$/, { off: /\.disabled\(/, atRun: /\bXCTSkip\b/ }],
  [/\.(?:cc|cpp|c)$/, { off: /\bTEST(?:_F|_P)?\([^)]*\bDISABLED_/, atRun: /\bGTEST_SKIP\(/ }],
];
const PASS_WITH_NO_TESTS = /--pass-?with-?no-?tests\b/i;
const SWALLOW = /\|\|\s*true\b|;\s*true\b|\|\|\s*exit\s+0\b|\|\|\s*:\s*['"]?\s*$/g;
const GATE_WORD =
  /\b(go test|go vet|cargo|gradlew?|mvnw?|dotnet|rspec|phpunit|mix|clippy|mypy|ruff|ctest|test|tests|jest|vitest|playwright|pytest|lint|typecheck|tsc|eslint|coverage|validate|audit)\b/i;
// `rm -rf coverage || true` names a check and runs none. Any other command with a gate word counts.
const NO_CHECK =
  /^[\s@"'(-]*(?:(?:\w+=\S*|sudo|command|npx|if|elif|while|until|!)\s+)*(?:for\s+\w+\s+in\s|\[{1,2}\s|test\s+-|(?:rm|rmdir|mkdir|cp|mv|ln|touch|chmod|chown|cat|echo|printf|ls|kill|pkill|killall|sleep|cd|git|grep|dropdb|createdb)\s|(?:npm|pnpm|yarn|pip3?|brew|apt|apt-get|playwright)\s+(?:i|ci|install|add)\b|kubectl\s+delete\s|(?:docker|podman)(?:-compose)?\s(?!.*\s(?:run|exec|build)\s)(?:.*\s)?(?:rm|stop|kill|down|pull|network|volume|logs|prune)(?:\s|$))/;
const OVERRIDE = 'harness-allow-test-integrity';

/** Does this line run a test or a gate and throw its exit code away? */
function swallowsGate(line) {
  let from = 0;
  for (const { 0: found, index } of line.matchAll(SWALLOW)) {
    const before = line.slice(from, index);
    from = index + found.length;
    // After `;` the code of what ran before is lost as well. The value of a key alone counts: another
    // script of the same line is not covered.
    const commands = before.split(/["']\s*:\s*["']/).at(-1).split(/&&|\|\|?|[;&`]|\$\(|[({]\s|:\s+["']?|[:=]\s*["']|\b(?:do|then|else)\s/);
    if (commands.some((command) => GATE_WORD.test(command) && !NO_CHECK.test(command))) return true;
  }
  return false;
}

// The part of a test that a condition decides: `DB ? describe : describe.skip`, either way round.
const RUNNER = String.raw`((?:test\s*\.\s*)?(?:describe|context|suite|it|test))`;
const MODE = String.raw`(?:\s*\.\s*(?:concurrent|sequential|serial|parallel))?`;
const CHOICE = js(String.raw`\?\s*(?:${RUNNER}${MODE}\s*:\s*\1${MODE}\s*\.\s*skip\b(?!\s*[.(])|${RUNNER}${MODE}\s*\.\s*skip\s*:\s*\2${MODE}\b(?!\s*\.))`);

const CONSTANT = String.raw`(?:true|false|null|undefined|none|nil|-?\d+(?:\.\d+)?)`;
const COMPARES = String.raw`\s*(?:[!=]==?|[<>]=?|\bis(?:\s+not)?\b)\s*`;
const BOTH_CONSTANT = new RegExp(String.raw`(?<![\w$.)\]])${CONSTANT}${COMPARES}${CONSTANT}\b(?!\s*\()`, 'gi');
const WITH_CONSTANT = new RegExp(String.raw`(?<=[\w$)\]])${COMPARES}${CONSTANT}\b`, 'gi');

/** `false`, `1 === 2`, `!true` or `false && DB` decide nothing. */
function decides(condition) {
  let bare = condition
    .replace(/(?:^|\s)\/\/.*$/gm, ' ')
    .replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1\s*[!=]==?\s*(['"`])(?:\\.|(?!\2)[^\\])*\2/g, ' true ')
    .replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, ' ');
  // What a function receives does not matter: `has(0) && ready`.
  for (let depth = 0; depth < 3; depth += 1) bare = bare.replace(/(?<=[\w$])(?<!\b(?:Boolean|Number|bool|int|if|elif|elsif|unless|and|or|not|return))\([^()]*\)/g, '');
  bare = bare.replace(BOTH_CONSTANT, ' true ').replace(WITH_CONSTANT, '');
  if (/\b(?:true|false|0|1)\b\s*\)*\s*(?:&&|\|\||and\b|or\b)|(?:&&|\|\||\band|\bor)\s*[(!\s]*(?:true|false|0|1)\b(?!\s*[=!<>])/i.test(bare)) return false;
  return /[A-Za-z_$]/.test(bare.replace(/\b(?:const|let|var|export|default|true|false|null|undefined|void|none|nil|not|and|or|is|in|NaN|Boolean|Number|bool|if|elif|elsif|else|unless|guard|switch|case|when|end)\b/gi, ' '));
}

/** The condition that ends at `at`: its line, and the lines above that belong to it. A minified line is read near its end. */
function conditionBefore(text, at) {
  const line = text.slice(Math.max(0, at - 1000), at).lastIndexOf('\n');
  if (line < 0 && at > 1000) return text.slice(at - 1000, at).split(/=(?![=>])|=>|;/).at(-1);
  let start = at - Math.min(at, 1000) + line + 1;
  const piece = () => text.slice(start, at).replace(/(?:^|\s)\/\/.*$/gm, '').trim();
  const incomplete = () => {
    const now = piece();
    const above = text.slice(text.lastIndexOf('\n', start - 2) + 1, Math.max(start - 1, 0)).trimEnd();
    return !now || now.split(')').length > now.split('(').length || /^(?:&&|\|\||\?\?)/.test(now) || /(?:&&|\|\||\?\?|[=!]==?|[<>(])$/.test(above);
  };
  for (let lines = 0; lines < 20 && start > 0 && incomplete(); lines += 1) start = text.lastIndexOf('\n', start - 2) + 1;
  return piece().split(/(?<![=!<>])=(?![=>])|=>|;|\breturn\b/).at(-1);
}

/** The text with the conditional skips blanked, line by line as before. */
const withoutConditional = (text) =>
  text.replace(CHOICE, (found, _a, _b, at) => (decides(conditionBefore(text, at)) ? found.replace(/[^\n]/g, ' ') : found));

/** The first argument of the call whose `(` is just before `text`. */
function firstArgument(text) {
  let depth = 0;
  let quote = '';
  let i = 0;
  for (; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if ('\'"`'.includes(c)) quote = c;
    else if ('([{'.includes(c)) depth += 1;
    else if (depth === 0 && ',)'.includes(c)) break;
    else if (')]}'.includes(c)) depth -= 1;
  }
  return text.slice(0, i).trim();
}

/** Is the test off whatever the environment? `skipIf(true)` is, `skipIf(false)` never skips. */
function alwaysOff(name, argument) {
  const value = argument
    .replace(/^\w+\s*=(?!=)\s*/, '')
    // pytest also takes the condition as text.
    .replace(/^(['"])([\s\S]*)\1$/, name === 'skipif' ? '$2' : '$&')
    .replace(/^(?:async\s+)?(?:\w+|\([^)]*\))\s*=>\s*/, '');
  const idle = /^(?:runIf|skipUnless)$/.test(name) ? /^(?:true|1)$/i : /^(?:false|0|null|undefined|none)$/i;
  return !idle.test(value) && !decides(value);
}

const BRANCH = /^\s*\}?\s*(?:else\s+)?(?:if|elif|elsif|unless|guard|switch|case|when|else|default)\b/;
const RESCUE = /^\s*\}?\s*(?:except|catch|rescue)\b/;

/** For each line, the nearest one above with less indentation: the block it is in. */
function parents(lines) {
  const open = [];
  return lines.map((line, index) => {
    const indent = line.search(/\S/);
    if (indent < 0) return -1;
    while (open.length && open.at(-1).indent >= indent) open.pop();
    const parent = open.at(-1)?.index ?? -1;
    open.push({ index, indent });
    return parent;
  });
}

/** Does a real condition decide whether this line runs? Blocks are read from the indentation. */
function underCondition(lines, blocks, index, at, ruby) {
  const line = lines[index];
  if (/^\s*(?:el)?if\b/.test(line.slice(0, at)) && decides(line.slice(0, at))) return true;
  if (ruby) {
    const after = /\s(?:if|unless)\s(.*)$/.exec(line.slice(at).replace(/(['"])(?:\\.|(?!\1)[^\\])*\1/g, (found) => `"${'x'.repeat(found.length - 2)}"`).replace(/#.*/, ''));
    if (after && decides(after[1])) return true;
  }
  for (let i = blocks[index]; i >= 0; i = blocks[i]) {
    const indent = lines[i].search(/\S/);
    // `):` closes a condition written on several lines; `else` and `case` belong to a line above.
    const opener = (test) => {
      for (let k = i - 1; k >= Math.max(0, i - 200); k -= 1) {
        const own = lines[k].search(/\S/);
        if (own >= 0 && own < indent) return -1;
        if (own === indent && test(lines[k])) return k;
      }
      return -1;
    };
    let from = i;
    if (/^\s*\)/.test(lines[i])) from = opener((text) => !/^\s*\)/.test(text));
    else if (/^\s*\}?\s*else\s*[:{]?\s*$/.test(lines[i])) from = opener((text) => /^\s*(?:if|unless)\b/.test(text));
    else if (/^\s*(?:case|default|when)\b/.test(lines[i])) from = opener((text) => /^\s*(?:switch|case\s[^:]*$)/.test(text));
    if (from < 0) from = i;
    if (RESCUE.test(lines[from])) return true;
    const whole = /^\s*\)/.test(lines[i]) ? lines.slice(from, i + 1).join('\n') : from === i ? lines[i] : `${lines[from]}\n${lines[i]}`;
    if (BRANCH.test(lines[from]) && decides(whole)) return true;
  }
  return false;
}

/** The items of `now` that no earlier version held already, as many times. */
export function newItems(now, versions, key) {
  const held = new Map();
  for (const version of versions) {
    const count = new Map();
    for (const item of version) count.set(key(item), (count.get(key(item)) ?? 0) + 1);
    for (const [name, times] of count) held.set(name, Math.max(held.get(name) ?? 0, times));
  }
  return now.filter((item) => {
    const left = held.get(key(item)) ?? 0;
    if (left) held.set(key(item), left - 1);
    return !left;
  });
}

/** `before`: the file as it was (both sides of a merge), when `added` is the whole new text. What it already held is not judged. */
export function testIntegrityProblem(relativePath, added, before = '') {
  const now = problems(relativePath, added);
  if (!now.length) return null;
  const versions = [before].flat().map((text) => problems(relativePath, text));
  return newItems(now, versions, ({ line }) => line)[0]?.reason ?? null;
}

/** The lines of a test file that switch a test off. */
function disabled(relativePath, text) {
  const language = LANGUAGES.find(([file]) => file.test(relativePath))?.[1];
  const own = language ?? {};
  const script = !language && !NO_SCRIPT.test(relativePath);
  const judged = script ? withoutConditional(text) : text;
  const lines = judged.split('\n');
  const found = new Set();
  let line = 0;
  let next = lines[0].length + 1;
  const mark = (at) => {
    if (at < next - lines[line].length - 1) [line, next] = [0, lines[0].length + 1];
    while (at >= next) next += lines[(line += 1)].length + 1;
    found.add(line);
  };
  if (script) for (const pattern of JS_OFF) for (const { index } of judged.matchAll(pattern)) mark(index);
  // The same condition is often repeated: it is read once, or a long line of them takes seconds.
  const known = new Map();
  const off = (name, from) => {
    const rest = judged.slice(from, from + 500);
    const key = `${name} ${rest}`;
    if (!known.has(key)) known.set(key, alwaysOff(name, firstArgument(rest)));
    return known.get(key);
  };
  for (const match of script ? judged.matchAll(JS_CONDITION) : /\.py$/.test(relativePath) ? judged.matchAll(PY_CONDITION) : [])
    if (off(match[1] ?? match[2], match.index + match[0].length)) mark(match.index);
  const atRun = script ? JS_RUNTIME : own.atRun;
  let blocks = null;
  for (const [index, content] of lines.entries()) {
    if (own.off?.test(content)) found.add(index);
    const skip = atRun?.exec(content);
    if (skip && !underCondition(lines, (blocks ??= parents(lines)), index, skip.index, /\.rb$/.test(relativePath))) found.add(index);
  }
  return found;
}

function problems(relativePath, text) {
  if (!text || DOCUMENT.test(relativePath) || !isGateFile(relativePath)) return [];
  const found = [];
  const off = isTestFile(relativePath) ? disabled(relativePath, text) : new Set();
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    // A comma added at the end by the next entry of a JSON file changes nothing.
    const add = (reason) => found.push({ line: line.trim().replace(/,$/, ''), reason });
    if ((lines[index - 1] ?? '').includes(OVERRIDE)) continue;
    if (off.has(index)) add(`test disattivato o isolato in ${relativePath}: ${line.trim().slice(0, 120)}`);
    else if (PASS_WITH_NO_TESTS.test(line)) add(`--passWithNoTests in ${relativePath}`);
    else if (swallowsGate(line))
      add(`exit code di un test/gate inghiottito in ${relativePath}: ${line.trim().slice(0, 120)}`);
  }
  return found;
}
