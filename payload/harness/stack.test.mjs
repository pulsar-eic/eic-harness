import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { FILES, MARKS, outdated, placed, render } from './instructions.mjs';
import { DEFAULTS, configProblems } from './project.mjs';
import { detectStacks, languages, proposedChecks, proposedCommands, verifyCommands } from './stack.mjs';
import { projectGate } from './stop-gates.mjs';
import { permissionsFor } from './test-evidence.mjs';
import { testIntegrityProblem } from './test-integrity.mjs';

function repo(t, files) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'harness-stack-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const CASES = [
  ['Go', { 'go.mod': 'module x', 'main.go': '' }, ['go test -v ./...', 'go vet ./...']],
  ['Rust workspace', { 'Cargo.toml': '', 'crates/a/Cargo.toml': '', 'crates/a/src/lib.rs': '' }, ['cargo test', 'cargo check']],
  ['Python with pytest and mypy', { 'pyproject.toml': '[tool.mypy]\n[tool.pytest.ini_options]', 'uv.lock': '' }, ['uv run pytest', 'uv run mypy .']],
  ['Python alone', { 'requirements.txt': 'flask', 'a.py': '' }, ['python3 -m unittest discover']],
  ['Maven with wrapper', { 'pom.xml': '', mvnw: '' }, ['./mvnw -B test', './mvnw -B compile']],
  ['Android', { 'settings.gradle.kts': '', 'app/build.gradle.kts': '', gradlew: '' }, ['./gradlew test --console=plain']],
  ['.NET', { 'Shop.sln': '', 'src/Shop.csproj': '' }, ['dotnet test', 'dotnet build']],
  ['Rails', { Gemfile: '', 'spec/a_spec.rb': '' }, ['bundle exec rspec']],
  ['PHP', { 'composer.json': '{"require-dev":{"phpstan/phpstan":"*"}}' }, ['vendor/bin/phpunit', 'vendor/bin/phpstan analyse']],
  ['Elixir', { 'mix.exs': '' }, ['mix test', 'mix compile']],
  ['Flutter', { 'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter' }, ['flutter test', 'flutter analyze']],
  ['Swift', { 'Package.swift': '' }, ['swift test', 'swift build']],
  ['C++', { 'CMakeLists.txt': '' }, ['ctest --test-dir build', 'cmake --build build']],
  ['npm', { 'package.json': '{"scripts":{"test":"vitest run","lint":"eslint ."}}' }, ['npm test', 'npm run lint']],
  ['nothing yet', { 'README.md': '' }, []],
];
for (const [name, files, commands] of CASES) test(`commands proposed for ${name}`, (t) => assert.deepEqual(proposedCommands(detectStacks(repo(t, files))), commands));

test('a mixed repository keeps one entry per part; samples and the harness are not the project', (t) => {
  const dir = repo(t, {
    'web/package.json': '{"scripts":{"test":"vitest run"}}', 'pnpm-workspace.yaml': '', 'services/api/go.mod': '', 'services/api/main.go': '', 'ml/pyproject.toml': 'pytest',
    'examples/demo/Cargo.toml': '', 'harness/x.mjs': '', 'has space/go.mod': '',
  });
  const units = detectStacks(dir);
  assert.deepEqual(units.map((unit) => [unit.dir, unit.id, unit.test]), [
    ['has space', 'go', null], ['ml', 'python', 'pytest ml'], ['web', 'node', 'pnpm --dir web test'], ['services/api', 'go', 'go -C services/api test -v ./...'],
  ]);
  assert.deepEqual(proposedChecks(units), [{ files: ['.go'], run: 'go -C services/api vet ./...' }]);
  assert.deepEqual(languages(['a.go', 'b.go', 'c.py', 'd.md']), ['Go', 'Python']);
  assert.deepEqual(verifyCommands(dir, { ...DEFAULTS, verifyCommands: ['make test'] }), ['make test']);
  assert.ok(permissionsFor(['go test -v ./...']).includes('Bash(go test -v:*)'));
});

test('the instructions describe this project and follow it, without touching the rest', (t) => {
  const dir = repo(t, { 'go.mod': '', 'main.go': '', 'CLAUDE.md': '# Mie regole\n' });
  const save = (config) => writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify(config));
  const config = { configured: true, description: 'Un comando che converte mappe.', userLanguage: 'inglese', designSystem: { status: 'none' }, traits: ['library'], rules: ['Mai scrivere fuori dalla cartella indicata.'] };
  save(config);
  assert.deepEqual(configProblems(dir), []);
  assert.deepEqual(outdated(dir), FILES);
  for (const name of FILES) writeFileSync(path.join(dir, name), placed(name === 'CLAUDE.md' ? '# Mie regole\n' : '', render(dir)));
  assert.deepEqual(outdated(dir), []);
  const text = readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(text, /^# Mie regole\n/);
  assert.match(text, /converte mappe[\s\S]*Linguaggi: Go[\s\S]*go test -v[\s\S]*incompatibile[\s\S]*Mai scrivere fuori/);
  // A command line tool reads nothing about screens, SQL or money.
  assert.doesNotMatch(text, /interfaccia segue|migration|decimali|npm|TypeScript/);
  writeFileSync(path.join(dir, 'pyproject.toml'), 'pytest');
  assert.deepEqual(outdated(dir), FILES);
  const again = placed(text, render(dir));
  assert.equal(again.split(MARKS[0]).length, 2);
  assert.match(again, /pytest/);
  // A block without its end, or two blocks: where does the text of the user begin?
  for (const damaged of [text.replace(MARKS[1], ''), `${text}\n${render(dir)}`, `${MARKS[1]}\nmie note\n${MARKS[0]}`]) assert.throws(() => placed(damaged, render(dir)), /HARNESS:PROJECT/);
  // The block of today is there, twice or with a mark too many: that file is to be put right as well.
  for (const damaged of [`${again}\n${render(dir)}`, `${again}\n${MARKS[0]}`]) {
    for (const name of FILES) writeFileSync(path.join(dir, name), again);
    writeFileSync(path.join(dir, 'CLAUDE.md'), damaged);
    assert.deepEqual(outdated(dir), ['CLAUDE.md']);
  }
  save({ ...config, configured: false });
  assert.deepEqual(outdated(dir), []);
});

test('wrong lists in the choices are named and never break a hook', (t) => {
  const dir = repo(t, { 'harness.config.json': JSON.stringify({ traits: 'database', rules: null, checks: [{ files: ['go'], run: 'go vet; rm x' }], testRunners: [{ command: 'make test', success: 'ok' }], description: 'a\nb' }) });
  const found = configProblems(dir).join('\n');
  for (const name of ['traits deve essere una lista', 'rules deve essere una lista', 'checks:', 'testRunners:', 'description']) assert.match(found, new RegExp(name));
  assert.doesNotThrow(() => render(dir));
});

test('the end-of-turn check blocks on a touched file and only logs an older error', () => {
  const checks = [{ files: ['.go'], run: 'go -C services/api vet ./...' }];
  const calls = [];
  const gate = (touched, output, status = 1) => projectGate({ touched, root: '/r', checks, run: (program, args) => (calls.push([program, ...args]), { status, stdout: '', stderr: output }) });
  const red = gate(['/r/services/api/orders/total.go'], '# ex/orders\nvet: orders/total.go:4:9: undefined: x');
  assert.equal(red.block, true);
  assert.match(red.reason, /orders\/total\.go:4:9/);
  assert.deepEqual(calls[0], ['go', '-C', 'services/api', 'vet', './...']);
  const old = gate(['/r/services/api/orders/total.go'], 'vet: other/subtotal.go:4:9: undefined: x');
  assert.equal(old.block, undefined);
  assert.equal(old.logs[0].decision, 'uncovered');
  assert.deepEqual(gate(['/r/services/api/orders/total.go'], '', 0), { logs: [] });
  assert.deepEqual(gate(['/r/web/a.ts', '/elsewhere/a.go'], 'x'), { logs: [] });
  assert.equal(calls.length, 3);
  const absent = projectGate({ touched: ['/r/a.go'], root: '/r', checks, run: () => ({ error: { code: 'ENOENT' } }) });
  assert.match(absent.logs[0].reason, /ENOENT/);
});

test('a test switched off is refused in every language, and ordinary code is not', () => {
  const off = [
    ['pkg/a_test.go', '\tt.Skip("later")'], ['src/lib.rs', '#[ignore]'], ['src/test/java/ATest.java', '  @Disabled'], ['Shop.Tests/OrderTests.cs', '[Fact(Skip = "later")]'],
    ['spec/a_spec.rb', '  xit "does" do'], ['tests/OrderTest.php', '$this->markTestSkipped();'], ['test/a_test.exs', '  @tag :skip'], ['test/a_test.dart', "test('a', () {}, skip: true);"], ['Tests/ATests.swift', 'throw XCTSkip("x")'],
  ];
  for (const [file, line] of off) assert.match(testIntegrityProblem(file, line) ?? '', /disattivato/, file);
  for (const [file, line] of [['pkg/a.go', 't.Skip("x")'], ['src/lib.rs', 'let skip = ignore(x);'], ['spec/a_spec.rb', 'expect(skip_total).to eq 1'], ['src/Skip.java', '@Ignore'], ['test/a_test.exs', 'skip = 1']]) assert.equal(testIntegrityProblem(file, line), null, file);
});
