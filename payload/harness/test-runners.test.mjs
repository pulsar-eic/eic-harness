import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { isTestCommand, summaries } from './test-evidence.mjs';
import { runnerOf } from './test-runners.mjs';

// Real output of every runner, recorded on 28/12/2026 in the official container images.
const real = JSON.parse(readFileSync(new URL('./fixtures/test-runners.json', import.meta.url), 'utf8'));
// What must not count as proof, and what must.
const EVIDENCE = { pass: true, v: true, minitest: true, skip: false, 'skip-v': false, ignored: false, none: false, fail: false, uptodate: false, 'ignored-failures': false, 'uptodate-after-failures': false };

for (const [name, { command, ...outputs }] of Object.entries(real)) {
  test(`${name}: real output of ${command}`, () => {
    assert.equal(isTestCommand(command), true);
    for (const [kind, output] of Object.entries(outputs)) {
      // Go without -v: the command itself is refused, see below.
      if (name === 'go' && ['pass', 'skip'].includes(kind)) continue;
      const found = summaries(output, command);
      assert.equal(found.length > 0, EVIDENCE[kind], `${kind}: ${found.join(' / ')}\n${output}`);
    }
  });
}

test('a form that hides skipped tests or runs nothing is not a test command', () => {
  for (const command of [
    'go test ./...', 'go test -v -c ./...', 'go test -v -list . ./...', 'cargo test --no-run', 'mvn test -DskipTests', 'mvn -B compile', 'gradle test', 'gradle test --console=plain --dry-run',
    'gradle build -x test --console=plain', 'dotnet test --list-tests', 'dotnet build', 'swift test list', 'ctest -N', 'bun test --watch', 'deno test --no-run',
    'cargo test && true', 'go test -v ./... | tail', 'vendor/bin/phpunit --list-tests', 'make test',
  ]) assert.equal(isTestCommand(command), false, command);
  for (const command of ['go -C services/api test -v ./orders', 'cargo test --manifest-path core/Cargo.toml total', './mvnw -B -f api test', './gradlew -p android testDebugUnitTest --console=plain', 'uv run pytest tests/test_a.py', 'dotnet test src/Orders', 'bin/rails test', 'npm --prefix web test'])
    assert.equal(isTestCommand(command), true, command);
});

test('a project can name its own runner; zero tests or another line is no proof', () => {
  const own = [{ command: 'make test', success: 'All (\\d+) checks passed' }];
  assert.equal(runnerOf('make tests', own), null);
  const { read } = runnerOf('make test UNIT=1', own);
  assert.deepEqual(read(['building', 'All 12 checks passed']), ['All 12 checks passed']);
  assert.deepEqual(read(['All 0 checks passed']), []);
  assert.deepEqual(read(['All 12 checks passed, 1 failed']), []);
});

test('gradle: a green build does not hide failed or skipped tests in its own count', () => {
  const read = (line) => summaries(`> Task :test\n${line}\nBUILD SUCCESSFUL in 2s`, 'gradle test --console=plain').length;
  assert.equal(read('2 tests completed, 1 failed'), 0);
  assert.equal(read('2 tests completed, 1 skipped'), 0);
  assert.equal(read('There were failing tests. See the report at: x'), 0);
  assert.equal(read(''), 1);
});

test('nextest: its zero counts do not void a green run', () => {
  const read = (end) => summaries(`     Summary [   0.012s] 3 tests run: 3 passed${end}`, 'cargo nextest run').length;
  for (const end of ['', ', 0 skipped', ' (1 slow), 0 skipped']) assert.equal(read(end), 1, end);
  for (const end of [', 1 skipped', ', 10 skipped', ', 1 failed, 0 skipped', ', 1 timed out, 0 skipped']) assert.equal(read(end), 0, end);
});
