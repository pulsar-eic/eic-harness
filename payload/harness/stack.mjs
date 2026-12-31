// harness/run stack [--json]: which languages and build systems this repository uses and the
// commands that test and check them. Read from the files only: nothing is executed. The answers are
// proposals for harness.config.json, and the verifier's defaults until that file names its own.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_DEPTH = 3;
const MAX_UNITS = 12;
// Files of the harness, copies of other people's code and samples do not describe the project.
const SKIP = /(?:^|\/)(?:harness|evals|\.[^/]+|node_modules|vendor|third_party|dist|build|target|fixtures?|testdata|examples?|graphify-out)\//;
const LANGUAGES = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', scala: 'Scala', cs: 'C#', fs: 'F#', rb: 'Ruby', php: 'PHP',
  ex: 'Elixir', exs: 'Elixir', dart: 'Dart', swift: 'Swift', c: 'C', h: 'C/C++', cc: 'C++', cpp: 'C++', hpp: 'C++', m: 'Objective-C', lua: 'Lua', r: 'R',
  jl: 'Julia', hs: 'Haskell', clj: 'Clojure', sh: 'Shell', sql: 'SQL', vue: 'Vue', svelte: 'Svelte', tf: 'Terraform', zig: 'Zig',
};

const inDir = (dir, flag) => (dir === '.' ? '' : ` ${flag} ${dir}`);

function node({ dir, text, has }) {
  let scripts = {};
  try {
    scripts = JSON.parse(text('package.json')).scripts ?? {};
  } catch {
    // A broken manifest proposes nothing.
  }
  const found = (lock) => has(lock) || has(lock, '.');
  const [tool, flag] = found('pnpm-lock.yaml') || found('pnpm-workspace.yaml') ? ['pnpm', '--dir']
    : found('yarn.lock') ? ['yarn', '--cwd'] : found('bun.lock') || found('bun.lockb') ? ['bun', '--cwd'] : ['npm', '--prefix'];
  const script = (names) => {
    const name = names.find((key) => scripts[key] && !/no test specified/.test(scripts[key]));
    if (!name) return null;
    return `${tool}${inDir(dir, flag)} ${name === 'test' && tool !== 'bun' ? '' : 'run '}${name}`;
  };
  return { test: script(['test', 'test:unit']), check: script(['typecheck', 'type-check', 'check', 'lint']) };
}

function python({ dir, text, has, files }) {
  const manifests = ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'setup.cfg', 'Pipfile', 'tox.ini'].map(text).join('\n');
  const uv = has('uv.lock') ? 'uv run ' : has('poetry.lock') ? 'poetry run ' : '';
  const where = dir === '.' ? '' : ` ${dir}`;
  const pytest = /pytest/.test(manifests) || files.some((file) => /(?:^|\/)conftest\.py$/.test(file));
  const type = /\bmypy\b/.test(manifests) ? `${uv}mypy ${dir}` : /\bpyright\b/.test(manifests) ? `${uv}pyright${where}` : /\bruff\b/.test(manifests) ? `${uv}ruff check ${dir}` : null;
  return { test: pytest ? `${uv}pytest${where}` : `${uv}python3 -m unittest discover${dir === '.' ? '' : ` -s ${dir}`}`, check: type };
}

// `null` where the program cannot be pointed at another directory without a `cd`.
const only = (dir, value) => (dir === '.' ? value : null);
const STACKS = [
  { id: 'node', label: 'Node.js', manifest: /^package\.json$/, extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.svelte'], commands: node },
  { id: 'deno', label: 'Deno', manifest: /^deno\.jsonc?$/, extensions: ['.ts', '.tsx', '.js'], commands: ({ dir }) => ({ test: only(dir, 'deno test'), check: only(dir, 'deno check .') }) },
  { id: 'python', label: 'Python', manifest: /^(?:pyproject\.toml|requirements\.txt|setup\.py|setup\.cfg|Pipfile)$/, extensions: ['.py'], commands: python },
  { id: 'go', label: 'Go', manifest: /^go\.mod$/, extensions: ['.go'], commands: ({ dir }) => ({ test: `go${inDir(dir, '-C')} test -v ./...`, check: `go${inDir(dir, '-C')} vet ./...` }) },
  {
    id: 'rust', label: 'Rust', manifest: /^Cargo\.toml$/, extensions: ['.rs'],
    commands: ({ dir }) => ({ test: `cargo test${dir === '.' ? '' : ` --manifest-path ${dir}/Cargo.toml`}`, check: `cargo check${dir === '.' ? '' : ` --manifest-path ${dir}/Cargo.toml`}` }),
  },
  {
    id: 'maven', label: 'Maven (JVM)', manifest: /^pom\.xml$/, extensions: ['.java', '.kt', '.scala'],
    commands: ({ dir, has }) => { const mvn = has('mvnw', '.') ? './mvnw' : 'mvn'; return { test: `${mvn} -B${inDir(dir, '-f')} test`, check: `${mvn} -B${inDir(dir, '-f')} compile` }; },
  },
  {
    id: 'gradle', label: 'Gradle (JVM/Android)', manifest: /^(?:build|settings)\.gradle(?:\.kts)?$/, extensions: ['.java', '.kt', '.scala'],
    commands: ({ dir, has }) => ({ test: `${has('gradlew', '.') ? './gradlew' : 'gradle'}${inDir(dir, '-p')} test --console=plain`, check: null }),
  },
  { id: 'dotnet', label: '.NET', manifest: /\.(?:slnx?|csproj|fsproj|vbproj)$/, extensions: ['.cs', '.fs', '.vb'], commands: ({ dir }) => ({ test: `dotnet test${dir === '.' ? '' : ` ${dir}`}`, check: `dotnet build${dir === '.' ? '' : ` ${dir}`}` }) },
  { id: 'ruby', label: 'Ruby', manifest: /^Gemfile$/, extensions: ['.rb'], commands: ({ dir, files }) => ({ test: only(dir, files.some((file) => /_spec\.rb$/.test(file)) ? 'bundle exec rspec' : 'bundle exec rake test'), check: null }) },
  { id: 'php', label: 'PHP', manifest: /^composer\.json$/, extensions: ['.php'], commands: ({ dir, text }) => ({ test: only(dir, /pestphp\/pest"/.test(text('composer.json')) ? 'vendor/bin/pest' : 'vendor/bin/phpunit'), check: only(dir, /phpstan/.test(text('composer.json')) ? 'vendor/bin/phpstan analyse' : null) }) },
  { id: 'elixir', label: 'Elixir', manifest: /^mix\.exs$/, extensions: ['.ex', '.exs'], commands: ({ dir }) => ({ test: only(dir, 'mix test'), check: only(dir, 'mix compile') }) },
  { id: 'dart', label: 'Dart/Flutter', manifest: /^pubspec\.yaml$/, extensions: ['.dart'], commands: ({ dir, text }) => { const tool = /sdk:\s*flutter/.test(text('pubspec.yaml')) ? 'flutter' : 'dart'; return { test: only(dir, `${tool} test`), check: only(dir, `${tool} analyze`) }; } },
  { id: 'swift', label: 'Swift', manifest: /^Package\.swift$/, extensions: ['.swift'], commands: ({ dir }) => ({ test: `swift test${inDir(dir, '--package-path')}`, check: `swift build${inDir(dir, '--package-path')}` }) },
  { id: 'cmake', label: 'CMake (C/C++)', manifest: /^CMakeLists\.txt$/, extensions: ['.c', '.h', '.cc', '.cpp', '.hpp'], commands: ({ dir }) => ({ test: only(dir, 'ctest --test-dir build'), check: only(dir, 'cmake --build build') }) },
];

export function projectFiles(root) {
  const result = spawnSync('git', ['ls-files', '-coz', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  return result.status === 0 ? result.stdout.split('\0').filter((file) => file && !SKIP.test(file)) : [];
}

/** [{ id, label, dir, extensions, test, check }], the root first. `test` and `check` may be null. */
export function detectStacks(root, files = projectFiles(root)) {
  const units = [];
  const seen = new Set();
  for (const file of files) {
    const dir = path.posix.dirname(file);
    if (dir !== '.' && dir.split('/').length > MAX_DEPTH) continue;
    const stack = STACKS.find((item) => item.manifest.test(path.posix.basename(file)));
    if (!stack || seen.has(`${stack.id} ${dir}`)) continue;
    seen.add(`${stack.id} ${dir}`);
    units.push({ stack, dir });
  }
  // A module inside a build of the same kind is covered by the command of its parent.
  const covers = ['go', 'rust', 'maven', 'gradle', 'dotnet', 'cmake', 'python'];
  const kept = units.filter(({ stack, dir }) => !(covers.includes(stack.id) && stack.id !== 'go' && units.some((other) => other.stack === stack && other.dir !== dir && (other.dir === '.' || dir.startsWith(`${other.dir}/`)))));
  kept.sort((a, b) => a.dir.split('/').length - b.dir.split('/').length || (a.dir === '.' ? -1 : b.dir === '.' ? 1 : a.dir.localeCompare(b.dir)));
  return kept.slice(0, MAX_UNITS).map(({ stack, dir }) => {
    const has = (name, at = dir) => existsSync(path.join(root, at, name));
    const text = (name) => (has(name) ? readFileSync(path.join(root, dir, name), 'utf8') : '');
    const own = files.filter((file) => dir === '.' || file.startsWith(`${dir}/`));
    // A directory name with a space or a shell sign cannot be part of an allowed command.
    const commands = /^[\w./-]+$/.test(dir) ? stack.commands({ dir, has, text, files: own }) : { test: null, check: null };
    return { id: stack.id, label: stack.label, dir, extensions: stack.extensions, ...commands };
  });
}

/** Languages by number of files, the most used first. */
export function languages(files) {
  const count = new Map();
  for (const file of files) {
    const name = LANGUAGES[path.posix.extname(file).slice(1).toLowerCase()];
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([name]) => name);
}

export const proposedCommands = (units) => [...new Set(units.flatMap(({ test, check }) => [test, check]).filter(Boolean))];

/** The commands the verifier may run: those the project chose, else those its files point to. */
export function verifyCommands(root, config) {
  return config.verifyCommands.length ? config.verifyCommands : proposedCommands(detectStacks(root));
}

/** `checks` for harness.config.json: what to run at the end of a turn that touched those files. */
export const proposedChecks = (units) => units.filter((unit) => unit.check && unit.id !== 'node').map((unit) => ({ files: unit.extensions, run: unit.check }));

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
  const files = projectFiles(root);
  const units = detectStacks(root, files);
  const found = { languages: languages(files), units, verifyCommands: proposedCommands(units), checks: proposedChecks(units) };
  if (process.argv.includes('--json')) console.log(JSON.stringify(found, null, 2));
  else {
    console.log(`Linguaggi: ${found.languages.join(', ') || 'nessun file di codice'}`);
    for (const unit of units) console.log(`${unit.dir} · ${unit.label} · test: ${unit.test ?? 'da indicare'} · controllo: ${unit.check ?? 'nessuno'}`);
    if (!units.length) console.log('Nessun sistema di build riconosciuto: indica i comandi in harness.config.json.');
  }
}
