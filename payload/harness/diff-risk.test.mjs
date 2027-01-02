import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'diff-risk.sh');

// A throwaway repository with stub refresh and graph binaries: the script derives its root
// from its own location, so a copy under a temp root only ever touches that root.
function withRepo(run) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'diff-risk-')));
  try {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    mkdirSync(path.join(root, 'harness/.tools/bin'), { recursive: true });
    for (const file of ['diff-risk.sh', 'plan-drift.mjs', 'metrics.mjs', 'models.mjs', 'review.mjs', 'verified.mjs', 'errors.mjs', 'source-files.mjs', 'unsafe-text.mjs', 'skill-route.mjs', 'project.mjs', 'rls-condition.mjs', 'test-integrity.mjs', 'profiles.json', 'skills.claude.json', 'ticket-types.json']) {
      copyFileSync(path.join(path.dirname(script), file), path.join(root, 'harness', file));
    }
    const stub = (file, body) => {
      writeFileSync(path.join(root, file), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(root, file), 0o755);
    };
    stub(
      'harness/refresh-graphs.sh',
      '[ -n "$SKIP_STAMP" ] || { mkdir -p .code-review-graph; git rev-parse HEAD > .code-review-graph/harness-built-commit; }',
    );
    stub('harness/.tools/bin/code-review-graph', 'echo "crg $*"');
    writeFileSync(path.join(root, 'a.txt'), 'one\n');
    writeFileSync(path.join(root, '.gitignore'), '.code-review-graph/\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    run(root, (env = {}) =>
      spawnSync('bash', [path.join(root, 'harness/diff-risk.sh')], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      }),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('clean tree: runs detect-changes against HEAD^ of this repository', () => {
  withRepo((root, run) => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), `crg detect-changes --repo ${root} --base HEAD^ --brief`);
  });
});

test('a tagged commit outside FILES.md prints the risk map, then fails with the list', () => {
  withRepo((root, run) => {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    mkdirSync(path.join(root, 'docs/slices/demo'), { recursive: true });
    writeFileSync(path.join(root, 'docs/slices/demo/FILES.md'), '## Da modificare\n\n- `a.txt`\n');
    git('add', '.');
    git('commit', '-qm', 'docs(slices): demo');
    writeFileSync(path.join(root, 'a.txt'), 'two\n');
    writeFileSync(path.join(root, 'b.txt'), 'extra\n');
    git('add', '.');
    git('commit', '-qm', 'feat(demo): change (demo T1)', '-m', 'Rischio: nessuno');
    const outside = run();
    assert.equal(outside.status, 1, outside.stderr);
    assert.match(outside.stdout, /plan-drift: 1 file outside docs\/slices\/demo\/FILES\.md:\n {2}b\.txt/);
    assert.match(outside.stdout, /crg detect-changes/);

    git('rm', '-q', 'b.txt');
    git('commit', '-qm', 'fix(demo): back inside (demo T1)');
    writeFileSync(path.join(root, 'a.txt'), 'three\n');
    git('commit', '-qam', 'fix(demo): inside (demo T1)', '-m', 'Rischio: nessuno');
    const inside = run();
    assert.equal(inside.status, 0, inside.stdout + inside.stderr);

    writeFileSync(path.join(root, 'a.txt'), 'four\n');
    git('commit', '-qam', 'fix(demo): senza rischio (demo T1)');
    const noRisk = run();
    assert.equal(noRisk.status, 1);
    assert.match(noRisk.stdout, /demo T1 has no "Rischio:" line/);
  });
});

test('the fix of a regression ticket cannot rewrite its red test', () => {
  withRepo((root, run) => {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    mkdirSync(path.join(root, 'docs/slices/demo'), { recursive: true });
    mkdirSync(path.join(root, 'src'), { recursive: true });
    writeFileSync(
      path.join(root, 'docs/slices/demo/FILES.md'),
      '## Da modificare\n\n- `src/`\n',
    );
    writeFileSync(path.join(root, 'src/x.test.mjs'), 'red\n');
    git('add', '.');
    git('commit', '-qm', 'test(demo): riproduce il difetto (demo T1)');
    writeFileSync(path.join(root, 'src/x.test.mjs'), 'weakened\n');
    writeFileSync(path.join(root, 'src/x.mjs'), 'fixed\n');
    git('add', '.');
    git('commit', '-qm', 'fix(demo): corregge (demo T1)', '-m', 'Rischio: nessuno');
    const rewritten = run();
    assert.equal(rewritten.status, 1, rewritten.stderr);
    assert.match(rewritten.stdout, /rewrites the red test of demo T1:\n {2}src\/x\.test\.mjs/);
  });
});

test('a tidying cannot rewrite the tests that hold the results of today; another type of ticket can', () => {
  for (const [type, status] of [['riordino', 1], ['api', 0]]) {
    withRepo((root, run) => {
      const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
      const write = (name, text) => {
        mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        writeFileSync(path.join(root, name), text);
      };
      const commit = (...lines) => (git('add', '.'), git('commit', '-qm', ...lines));
      write('docs/slices/demo/FILES.md', '## Da modificare\n\n- `src/`\n');
      write('docs/slices/demo/TICKETS.md', `## T1 — prezzo\nTipo: ${type}\n\n## T10 — altro\nTipo: riordino\n`);
      write('src/x.test.mjs', '4701.77\n');
      commit('test(demo): fissa i prezzi di oggi (demo T1)');
      write('src/x.mjs', 'clear\n');
      commit('refactor(demo): in ordine (demo T1)', '-m', 'Rischio: nessuno');
      assert.equal(run().status, 0, 'same tests');
      write('src/x.test.mjs', '4701.78\n');
      commit('refactor(demo): un centesimo (demo T1)', '-m', 'Rischio: nessuno');
      const result = run();
      assert.equal(result.status, status, result.stdout + result.stderr);
      if (status) assert.match(result.stdout, /hold the results of today in demo T1:\n {2}src\/x\.test\.mjs/);
    });
  }
});

test('a tidying needs tests that hold the results: its own, or the ones it names', () => {
  withRepo((root, run) => {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    const write = (name, text) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    };
    const step = (text, ...body) => {
      write('src/price.go', text);
      git('add', '.');
      git('commit', '-qm', 'refactor(demo): in ordine (demo T1)', '-m', ['Rischio: nessuno', ...body].join('\n'));
      return run();
    };
    write('docs/slices/demo/FILES.md', '## Da modificare\n\n- `src/`\n');
    write('docs/slices/demo/TICKETS.md', '## T1 — prezzo\nTipo: riordino\n');
    write('src/price_test.go', 'held\n');
    git('add', '.');
    git('commit', '-qm', 'feat: inizio');
    const none = step('1\n');
    assert.equal(none.status, 1);
    assert.match(none.stdout, /nothing holds the results of today in demo T1/);
    const named = step('2\n', 'Già fissati da: `src/price_test.go`');
    assert.equal(named.status, 0, named.stdout + named.stderr);
    for (const wrong of ['src/', './src', 'tests/']) assert.match(step('2b\n', `Già fissati da: ${wrong}`).stdout, /not a test of this repository/, wrong);
    assert.match(step('3\n', 'Già fissati da: src/manca_test.go').stdout, /not a test of this repository: src\/manca_test\.go/);
    write('src/price_test.go', 'changed\n');
    assert.match(step('4\n', "Gia' fissati da: src/price_test.go").stdout, /rewrites the tests that hold/);
    write('src/price_test.go', 'changed again\n');
    assert.match(step('5\n', 'Già fissati da: ./src/price_test.go').stdout, /rewrites the tests that hold/);
  });
});

test('a test that was taken away holds nothing', () => {
  withRepo((root, run) => {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    const write = (name, text) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    };
    write('docs/slices/demo/FILES.md', '## Da modificare\n\n- `src/`\n');
    write('docs/slices/demo/TICKETS.md', '## T1 — prezzo\nTipo: riordino\n');
    write('src/price_test.go', 'held\n');
    git('add', '.');
    git('commit', '-qm', 'feat: inizio');
    write('src/new_test.go', 'held\n');
    git('add', '.');
    git('commit', '-qm', 'test(demo): nuovo (demo T1)');
    git('rm', '-q', 'src/price_test.go', 'src/new_test.go');
    git('commit', '-qm', 'test(demo): via (demo T1)');
    // A copy that nobody committed holds nothing either.
    write('src/new_test.go', 'held\n');
    write('src/price.go', '1\n');
    git('add', 'src/price.go');
    git('commit', '-qm', 'refactor(demo): in ordine (demo T1)', '-m', 'Rischio: nessuno');
    assert.match(run().stdout, /nothing holds the results of today/);
  });
});

test('uncommitted tracked change: refuses instead of measuring someone else', () => {
  withRepo((root, run) => {
    writeFileSync(path.join(root, 'a.txt'), 'two\n');
    const result = run();
    assert.equal(result.status, 2);
    assert.match(result.stderr, /tracked changes not committed/);
    assert.equal(result.stdout, '');
  });
});

// Inside the Claude Code sandbox a denied tracked file (`.env.example`) is a bind-mounted
// /dev/null: git reports it modified, the file on disk is untouched.
test('a tracked file masked as a character device is not an uncommitted change', () => {
  withRepo((root, run) => {
    rmSync(path.join(root, 'a.txt'));
    symlinkSync('/dev/null', path.join(root, 'a.txt'));
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), `crg detect-changes --repo ${root} --base HEAD^ --brief`);
  });
});

test('a wide base that includes the red test commit is no alarm when the fix leaves the test alone', () => {
  withRepo((root) => {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    const base = git('rev-parse', 'HEAD').stdout.trim();
    mkdirSync(path.join(root, 'docs/slices/demo'), { recursive: true });
    mkdirSync(path.join(root, 'src'), { recursive: true });
    writeFileSync(path.join(root, 'docs/slices/demo/FILES.md'), '## Da modificare\n\n- `src/`\n');
    writeFileSync(path.join(root, 'src/x.test.mjs'), 'red\n');
    git('add', '.');
    git('commit', '-qm', 'test(demo): riproduce il difetto (demo T1)');
    writeFileSync(path.join(root, 'src/x.mjs'), 'fixed\n');
    git('add', '.');
    git('commit', '-qm', 'fix(demo): corregge (demo T1)', '-m', 'Rischio: nessuno');
    // Base before the test commit: the range holds both commits, the fix only src/x.mjs.
    const wide = spawnSync('node', [path.join(root, 'harness/plan-drift.mjs'), base], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(wide.status, 0, wide.stdout + wide.stderr);
    assert.doesNotMatch(wide.stdout, /rewrites the red test/);
  });
});

test('graph not at HEAD after refresh: refuses instead of reporting a stale map', () => {
  withRepo((root, run) => {
    const result = run({ SKIP_STAMP: '1' });
    assert.equal(result.status, 3);
    assert.match(result.stderr, /not HEAD/);
    assert.equal(result.stdout, '');
  });
});

test('the skill measures the commit of the code, before the one of the UX laws', () => {
  for (const home of ['.claude', '.agents']) {
    const loop = readFileSync(path.join(path.dirname(script), '..', home, 'skills/implementa/SKILL.md'), 'utf8').split('## 5. Loop')[1];
    const at = (text) => {
      assert.ok(loop.includes(text), text);
      return loop.indexOf(text);
    };
    assert.ok(at('commit convenzionale') < at('`harness/run risk`') && at('`harness/run risk`') < at('docs: leggi UX'), home);
    // The last commit alone would hide what the one before it left outside the plan.
    assert.ok(at('`harness/run risk <commit prima del ticket>`') < at('docs: leggi UX'), home);
  }
});
