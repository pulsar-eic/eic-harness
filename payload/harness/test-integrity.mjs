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
export const DOCUMENT = /\.(?:mdx?|txt|rst|adoc)$/i;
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

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;

/** `false`, `1 === 2`, `!true` or `false && DB` decide nothing. */
function decides(condition) {
  let bare = condition
    .replace(BLOCK_COMMENT, ' ')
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

/**
 * The same text twice, as long: `spoken` without comments, `code` also without what is between quotes: what
 * is left is run. A quote that does not close on its line is not one (a regular expression), nor is the one
 * inside a number (1'000). In a script a regular expression may hold what looks like a comment (/api\//):
 * one starts only after a space or a sign that ends something.
 */
function readCode(text, { hash, php, raw, triple, script }) {
  const spoken = Array.from({ length: text.length }, (_, i) => text[i]);
  const code = spoken.slice();
  const blank = (from, to, ...targets) => {
    for (const out of targets) for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' ';
  };
  let open = new Set();
  let blocks = !hash;
  const comments = (i) => !script || i === 0 || /[\s;,(){}]/.test(text[i - 1]);
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\n') open = new Set();
    else if ((hash && c === '#') || (php && c === '#' && text[i + 1] !== '[') || (!hash && c === '/' && text[i + 1] === '/' && comments(i))) {
      const end = text.indexOf('\n', i);
      blank(i, end < 0 ? text.length : end, spoken, code);
      i = (end < 0 ? text.length : end) - 1;
    } else if (blocks && c === '/' && text[i + 1] === '*' && comments(i)) {
      const end = text.indexOf('*/', i + 2);
      // Never closed: it is no comment, `a/*.ts` in a list for example. None of the next ones closes either.
      if (end < 0) {
        blocks = false;
        continue;
      }
      // Inside a text of several lines it is no comment: the backtick that closes the text is in between.
      if (script && text.slice(i, end).split('`').length % 2 === 0) {
        i += 1;
        continue;
      }
      blank(i, end + 2, spoken, code);
      i = end + 1;
    } else if ('\'"`'.includes(c) && !open.has(c)) {
      if (c === "'" && /(?:^|[^\w'])\d[\w']*$/.test(text.slice(Math.max(0, i - 40), i)) && /\w/.test(text[i + 1] ?? '')) continue;
      const closed = triple && c !== '`' && text.startsWith(c.repeat(3), i) ? text.indexOf(c.repeat(3), i + 3) : -1;
      if (closed >= 0) {
        blank(i + 3, closed, code);
        i = closed + 2;
        continue;
      }
      let end = i + 1;
      const long = raw && c === '`';
      while (end < text.length && text[end] !== c && (long || text[end] !== '\n')) end += text[end] === '\\' && !long ? 2 : 1;
      if (text[end] === c) {
        blank(i + 1, end, code);
        i = end;
      } else open.add(c);
    }
  }
  return { spoken: spoken.join(''), code: code.join('') };
}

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

/** `if (a) Run()`: where the condition ends, when it has a parenthesis. */
function conditionEnd(code, from, end) {
  let inside = 0;
  for (let k = code.indexOf('(', from); k >= 0 && k < end; k += 1) {
    if (code[k] === '(') inside += 1;
    else if (code[k] === ')' && --inside === 0) return k + 1;
  }
  return end;
}

/**
 * On its own line, is a place in a block or a statement that a condition decides? `line` has no comments,
 * `code` no texts either; `above`: does a condition decide the `else` that the line starts with? The places are asked from left to right: the line is read once.
 */
function decider(line, code, above) {
  const HEAD = /^\s*(?:else\s+)?(?:if|guard|unless)\b/;
  const open = [];
  // The last condition whose block or statement has ended: an `else` belongs to it.
  let closed = { above };
  let start = 0;
  let depth = 0;
  // The braces of a value, which open no block.
  let values = 0;
  let i = 0;
  const isHead = (from, end) => HEAD.test(code.slice(from, end));
  const decided = (item, end) => {
    const text = code.slice(item.start, end);
    if (/^\s*else\b(?!\s+if\b)/.test(text)) return item.before !== null && (item.before.above ?? decides(line.slice(item.before.start, item.before.end)));
    return HEAD.test(text) && decides(line.slice(item.start, end));
  };
  return (at) => {
    for (; i < at; i += 1) {
      const c = code[i];
      if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      // A value written in a condition, `p == (T{1})`, is no block.
      else if (c === '{' && (values || (depth > 0 && isHead(start, i)))) values += 1;
      else if (c === '}' && values) values -= 1;
      else if (c === '{') {
        const block = { start, end: i, before: closed, depth };
        // Inside a block that a condition decides everything is.
        block.decided = Boolean(open.at(-1)?.decided) || decided(block, i);
        open.push(block);
        [start, closed, depth] = [i + 1, null, 0];
      } else if (c === '}' && open.length) {
        const block = open.pop();
        closed = isHead(block.start, block.end) ? block : null;
        [start, depth] = [i + 1, block.depth];
      } else if (c === '}') start = i + 1;
      // `if err := ping(); err != nil {` goes on after its semicolon.
      else if (c === ';' && depth <= 0 && !/^\s*(?:else\s+)?if\s+[^(\s]/.test(code.slice(start, i))) {
        closed = isHead(start, i) ? { start, end: conditionEnd(code, start, i) } : null;
        start = i + 1;
      }
    }
    return Boolean(open.at(-1)?.decided) || decided({ start, before: closed }, at);
  };
}

/** The `if` of the `else` that starts a line, looked for above with the same indentation: does it decide? */
function elseDecided(lines, index) {
  const indent = lines[index].search(/\S/);
  for (let k = index - 1; k >= Math.max(0, index - 200); k -= 1) {
    const own = lines[k].search(/\S/);
    if (own >= 0 && own < indent) return false;
    const head = own === indent ? /^\s*\}?\s*(?:else\s+)?if\b/.exec(lines[k]) : null;
    if (!head) continue;
    // `if (` may go on for some lines; without the parenthesis the condition ends with its line.
    const text = lines.slice(k, index).join('\n');
    return decides(/^\s*\(/.test(text.slice(head[0].length)) ? text.slice(0, conditionEnd(text, head[0].length, text.length)) : lines[k]);
  }
  return false;
}

/** Does a real condition decide whether this line runs? Blocks are read from the indentation. */
function underCondition(lines, blocks, index, at, { ruby, hash, here }) {
  const line = lines[index];
  if (hash ? /^\s*(?:el)?if\b/.test(line.slice(0, at)) && decides(line.slice(0, at)) : here(at)) return true;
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
  const [ruby, python] = [/\.rb$/.test(relativePath), /\.py$/.test(relativePath)];
  const hash = ruby || python || /\.exs?$/.test(relativePath);
  const whole = script ? withoutConditional(text) : text;
  let read = null;
  const parsed = () => (read ??= readCode(whole, { hash, php: /\.php$/.test(relativePath), raw: /\.go$/.test(relativePath), script, triple: Boolean(language) && !/\.(?:go|rb|php|cc|cpp|c|rs)$/.test(relativePath) }));
  // A script is read only when something in it asks for it: it may be long.
  const judged = script ? whole : parsed().spoken;
  /** What a comment or a text says of a modifier is not one. After a slash, in a script, the quotes may be of a regular expression. */
  let slashes = null;
  /** Is there a slash before this place, in its line? */
  const afterSlash = (at) => {
    if (!slashes) {
      slashes = new Uint8Array(whole.length);
      for (let k = 1; k < whole.length; k += 1) slashes[k] = whole[k - 1] === '/' || (whole[k - 1] !== '\n' && slashes[k - 1]) ? 1 : 0;
    }
    return slashes[at] === 1;
  };
  const isRun = (at) => {
    const { spoken, code } = parsed();
    if (code[at] === whole[at]) return true;
    return script && spoken[at] === whole[at] && afterSlash(at);
  };
  const lines = judged.split('\n');
  const found = new Set();
  let line = 0;
  let next = lines[0].length + 1;
  const mark = (at) => {
    if (at < next - lines[line].length - 1) [line, next] = [0, lines[0].length + 1];
    while (at >= next) next += lines[(line += 1)].length + 1;
    found.add(line);
  };
  if (script) for (const pattern of JS_OFF) for (const { index } of judged.matchAll(pattern)) if (isRun(index)) mark(index);
  // The same condition is often repeated: it is read once, or a long line of them takes seconds.
  const known = new Map();
  const off = (name, from) => {
    const rest = judged.slice(from, from + 500);
    const key = `${name} ${rest}`;
    if (!known.has(key)) known.set(key, alwaysOff(name, firstArgument(rest.replace(BLOCK_COMMENT, ' '))));
    return known.get(key);
  };
  for (const match of script ? judged.matchAll(JS_CONDITION) : python ? judged.matchAll(PY_CONDITION) : [])
    if (off(match[1] ?? match[2], match.index + match[0].length) && isRun(match.index)) mark(match.index);
  const { atRun } = own;
  let blocks = null;
  const runs = script ? JS_RUNTIME.test(whole) : Boolean(atRun || own.off);
  const run = runs ? parsed().code : '';
  const code = run.split('\n');
  const spokenLines = script && runs ? parsed().spoken.split('\n') : lines;
  // By line, where a skip at run time starts. The call of a script may go on in the next line.
  const places = new Map();
  if (script) {
    let [row, start] = [0, 0];
    for (const { index } of run.matchAll(js(JS_RUNTIME.source))) {
      while (start + code[row].length < index) start += code[row++].length + 1;
      places.set(row, [...(places.get(row) ?? []), index - start]);
    }
  } else if (atRun) for (const [row, own] of code.entries()) if (atRun.test(own)) places.set(row, Array.from(own.matchAll(new RegExp(atRun.source, `${atRun.flags}g`)), ({ index }) => index));
  if (own.off) {
    const off = new RegExp(own.off.source, `${own.off.flags}g`);
    // What a text says of a decorator is not one: it has to start in the code.
    for (const [row, content] of lines.entries()) for (const { index } of own.off.test(content) ? content.matchAll(off) : []) if (code[row][index] === content[index]) found.add(row);
  }
  for (const [row, starts] of places) {
    const above = !hash && /^\s*\}?\s*else\b(?!\s+if\b)/.test(code[row]) && elseDecided(spokenLines, row);
    const here = decider(spokenLines[row], code[row], above);
    // Each one answers for itself: the first may have a condition and the second none.
    if (starts.some((at) => !underCondition(spokenLines, (blocks ??= parents(spokenLines)), row, at, { ruby, hash, here }))) found.add(row);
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
