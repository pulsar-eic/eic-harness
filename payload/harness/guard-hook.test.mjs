import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  approvalReason,
  evaluate,
  listWorktrees,
  releasedIn,
  ticketsWithoutPass,
  trackedIn,
  unreviewedCommits,
} from './guard-hook.mjs';

const root = '/repo';
const tracked = new Set(['apps/api/src/database/migrations/0300_old.sql']);
const run = (payload) => evaluate(payload, { root, isTracked: (file) => tracked.has(file), tenantColumn: 'tenant_id' });
const bash = (command) => run({ tool_name: 'Bash', tool_input: { command } });
const edit = (file_path, new_string) =>
  run({ tool_name: 'Edit', tool_input: { file_path, old_string: 'x', new_string } });

// Golden cases.
test('git hook bypass is blocked only where git starts the command', () => {
  assert.ok(bash('git commit --no-verify -m "x"'));
  assert.ok(bash('pnpm lint && git push --no-verify'));
  assert.ok(bash('GIT_EDITOR=true git -c core.hooksPath=/dev/null commit'));
  assert.equal(bash('git commit -m "never use --no-verify"'), null);
  assert.equal(bash("echo 'git commit --no-verify'"), null);
  assert.equal(bash('git commit -m "fix: x"'), null);
  // Quoted executable text and quoted git config are not data.
  assert.ok(bash('bash -lc "git commit --no-verify"'));
  assert.ok(bash("sh -c 'cd x && git push --no-verify'"));
  assert.ok(bash('git -c "core.hooksPath=/dev/null" commit'));
  assert.equal(bash('bash -lc "git commit -m ok"'), null);
});

// Each of these passed the guard.
test('hook bypass: commit -n, core.hooksPath via config or env, HUSKY=0', () => {
  assert.match(bash('git commit -n -m "x"'), /commit -n/);
  assert.ok(bash('git commit -anm "x"'));
  assert.ok(bash('git commit --amend --no-edit -n'));
  assert.ok(bash('git commit --no-veri -m x'));
  assert.ok(bash('git config core.hooksPath /dev/null'));
  assert.ok(bash('git config --local core.hookspath ""'));
  assert.ok(bash('git config set core.hooksPath x'));
  assert.ok(bash('git config --unset core.hooksPath'));
  assert.ok(bash('git config unset core.hooksPath'));
  assert.ok(
    bash('GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/x git commit'),
  );
  assert.ok(bash('git --config-env=core.hooksPath=X commit'));
  assert.ok(bash('HUSKY=0 git commit -m x'));
  assert.ok(bash('export HUSKY=0; git commit -m x'));
  assert.ok(bash('timeout 60 git commit -n'));
  assert.ok(bash('git config core.hooksPath x || true'));
  assert.ok(edit('.git/config', '[core]\n\thooksPath = /dev/null'));
});

// An alias runs its expansion.
test('hook bypass: git aliases, inline, defined in the command or already in config', () => {
  assert.ok(bash('git -c alias.ci="commit -n" ci -m x'));
  assert.ok(bash("git -c alias.ci='!git commit --no-verify' ci"));
  assert.ok(bash("git -c alias.ci='!git commit' ci -n -m x"));
  assert.ok(bash("git -c alias.g='!git' g commit --no-verify"));
  assert.ok(bash('git config alias.ci "commit -n"'));
  assert.ok(bash("git config --global alias.p '!git push --no-verify'"));
  assert.ok(edit('.git/config', '[alias]\n\tci = commit --no-verify'));
  const aliases = { ci: 'commit', cn: 'commit -n', sh: '!git -c core.hooksPath=/x commit' };
  const withAliases = (command) =>
    evaluate(
      { tool_name: 'Bash', tool_input: { command } },
      { root, isTracked: () => false, resolveAlias: (name) => aliases[name] ?? null },
    );
  assert.ok(withAliases('git cn -m x'));
  assert.ok(withAliases('git ci -n -m x'));
  assert.ok(withAliases('git sh'));
  assert.equal(withAliases('git ci -m x'), null);
  assert.equal(bash('git config alias.st status'), null);
  assert.equal(bash('git config --get alias.ci'), null);
  assert.equal(edit('.git/config', '[alias]\n\tst = status -sb'), null);
});

test('hook bypass: reads and look-alikes pass', () => {
  assert.equal(bash('git config --get core.hooksPath'), null);
  assert.equal(bash('git config core.hooksPath'), null);
  assert.equal(bash('git log -n 5'), null);
  assert.equal(bash('git commit -m "-n"'), null);
  assert.equal(bash('git commit -mn'), null);
  assert.equal(bash('git commit -C HEAD'), null);
  assert.equal(bash('echo "git commit -n"'), null);
  assert.equal(bash('HUSKY=1 git commit -m x'), null);
  // The repository's commit messages: a heredoc with quotes, parentheses and flags in the text.
  const message = [
    "git commit -m \"$(cat <<'EOF'",
    'fix(harness): la guardia vede `git commit -n` e "--no-verify" (P1); l\'audit',
    '',
    'Co-Authored-By: x',
    'EOF',
    ')"',
  ].join('\n');
  assert.equal(bash(message), null);
});

const OLD = 'apps/api/src/database/migrations/0300_old.sql';
test('Bash writes to a committed migration are blocked like an Edit', () => {
  assert.match(bash(`sed -i 's/a/b/' ${OLD}`), /gia' committata.*via Bash/);
  assert.ok(bash(`sed -i.bak -e 's/a/b/' "${OLD}"`));
  assert.ok(bash(`perl -pi -e 's/a/b/' ${OLD}`));
  assert.ok(bash(`echo "ALTER TABLE x;" >> ${OLD}`));
  assert.ok(bash(`cat > ${OLD} <<'EOF'\nSELECT 1;\nEOF`));
  assert.ok(bash(`printf 'x' | tee ${OLD}`));
  assert.ok(bash(`cp /tmp/x.sql ${OLD}`));
  assert.ok(bash(`mv ${OLD} /tmp/`));
  assert.ok(bash(`rm -f ${OLD}`));
  assert.ok(bash(`git rm ${OLD}`));
  assert.ok(bash('cd apps/api && sed -i s/a/b/ src/database/migrations/0300_old.sql'));
  assert.ok(bash(`bash -lc "sed -i s/a/b/ ${OLD}"`));
  assert.ok(bash(`echo "$(sed -i s/a/b/ ${OLD})"`));
  assert.ok(bash(`git -c alias.x='!sed -i s/a/b/ ${OLD}' x`));
  const intoDir = evaluate(
    {
      tool_name: 'Bash',
      tool_input: { command: 'cp /tmp/0300_old.sql apps/api/src/database/migrations' },
    },
    { root, isTracked: (file) => tracked.has(file), isDirectory: () => true },
  );
  assert.ok(intoDir);
});

test('Bash writes are judged on the text they add: config and tests', () => {
  assert.ok(bash('cat > tsconfig.json <<EOF\n{"strict": false}\nEOF'));
  assert.ok(bash(`sed -i 's/"strict": true/"strict": false/' apps/api/tsconfig.json`));
  assert.equal(bash(`sed -i 's/"strict": false/"strict": true/' apps/api/tsconfig.json`), null);
  assert.ok(bash(`echo "  'no-console': 'off'," >> eslint.config.mjs`));
  // harness-allow-test-integrity
  assert.ok(bash(`sed -i "s/it(/it.only(/" apps/web/src/x.test.ts`));
  // harness-allow-test-integrity
  assert.equal(bash(`sed -i "s/it.only(/it(/" apps/web/src/x.test.ts`), null);
});

test('P2: a migration tracked in another worktree is seen from the main checkout', () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'guard-p2-'));
  const main = path.join(base, 'main');
  const git = (...args) => spawnSync('git', args, { cwd: main, encoding: 'utf8' });
  mkdirSync(path.join(main, 'apps/api/src/database/migrations'), { recursive: true });
  writeFileSync(path.join(main, OLD), 'SELECT 1;\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  git('worktree', 'add', '-q', path.join(base, 'peer'));
  const payload = {
    tool_name: 'Edit',
    tool_input: { file_path: path.join(base, 'peer', OLD), old_string: 'S', new_string: 'X' },
  };
  try {
    assert.match(evaluate(payload, { root: main, isTracked: trackedIn(main) }), /gia' committata/);
    assert.equal(releasedIn(main)(path.join(base, 'peer', OLD)), OLD);
    assert.equal(releasedIn(main)(path.join(base, 'peer', 'apps')), OLD);
    assert.equal(releasedIn(main)('apps/api/src/database/migrations/0301_branch.sql'), null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('eslint rules switched off or to warn are blocked, new rules pass', () => {
  assert.ok(edit('eslint.config.mjs', "  'no-console': 'off',"));
  assert.ok(edit('apps/web/eslint.config.js', "'@typescript-eslint/no-explicit-any': ['warn'],"));
  assert.equal(edit('eslint.config.mjs', "  'no-console': 'error',"), null);
  assert.equal(
    edit('eslint.config.mjs', "  // harness-allow-config-weaken\n  'no-console': 'off',"),
    null,
  );
});

test('MultiEdit: an override in one edit does not cover another edit', () => {
  const multi = (edits) =>
    run({ tool_name: 'MultiEdit', tool_input: { file_path: 'eslint.config.mjs', edits } });
  assert.ok(
    multi([
      { old_string: 'a', new_string: '  // harness-allow-config-weaken' },
      { old_string: 'b', new_string: "  'no-console': 'off'," },
    ]),
  );
  assert.equal(
    multi([
      { old_string: 'a', new_string: "  // harness-allow-config-weaken\n  'no-console': 'off'," },
    ]),
    null,
  );
});

test('TypeScript strictness set to false is blocked', () => {
  assert.ok(edit('apps/api/tsconfig.json', '    "strict": false,'));
  assert.ok(
    run({
      tool_name: 'Write',
      tool_input: { file_path: 'tsconfig.base.json', content: '{"noImplicitAny": false}' },
    }),
  );
  assert.equal(edit('apps/api/tsconfig.json', '    "strict": true,'), null);
});

test('a committed migration cannot be edited; a new one can', () => {
  assert.ok(edit('apps/api/src/database/migrations/0300_old.sql', 'ALTER TABLE x;'));
  assert.ok(edit('/repo/apps/api/src/database/migrations/0300_old.sql', 'ALTER TABLE x;'));
  assert.equal(edit('apps/api/src/database/migrations/0308_new.sql', 'ALTER TABLE x;'), null);
  assert.equal(edit('apps/api/src/app.module.ts', "'no-console': 'off'"), null);
});

test('a credential cannot enter the diff, by Edit or by Bash', () => {
  // Built at runtime so this file never holds a credential-shaped literal itself.
  const aws = `AKIA${'Q'.repeat(16)}`;
  const anthropic = `sk-ant-${'a1'.repeat(15)}`;
  const github = `ghp_${'b2'.repeat(20)}`;
  const pem = `-----BEGIN RSA PRIVATE KEY-----\n${'M'.repeat(64)}`;
  assert.match(edit('apps/api/src/s3.ts', `const key = '${aws}';`), /chiave AWS/);
  assert.match(edit('scripts/x.mjs', `token: "${anthropic}"`), /token Anthropic/);
  assert.match(edit('.env.example', `GITHUB_TOKEN=${github}`), /token GitHub/);
  assert.match(edit('docs/x.md', pem), /chiave privata PEM/);
  assert.match(bash(`cat > apps/api/k.ts <<'E'\nexport const k = '${aws}';\nE`), /chiave AWS/);
  assert.equal(edit('apps/api/keys/private.pem', pem), null);
  assert.equal(edit('.env.local', `ANTHROPIC_API_KEY=${anthropic}`), null);
  assert.equal(edit('docs/x.md', 'Never commit a PRIVATE KEY or an AKIA id.'), null);
});

test('push and production scripts ask for approval; reads and local git do not', () => {
  const aliases = { p: 'push', sh: '!git push origin' };
  const ask = (command) =>
    approvalReason(
      { tool_name: 'Bash', tool_input: { command } },
      { root, resolveAlias: (name) => aliases[name] ?? null },
    );
  assert.match(ask('git push origin main'), /git push/);
  assert.match(ask('git -C ../app-x push'), /git push/);
  assert.match(ask('git p'), /git push/);
  assert.match(ask('git sh'), /git push/);
  assert.match(ask('.scratch/prod-rebuild-api.sh'), /prod-rebuild-api\.sh/);
  assert.match(ask('bash .scratch/deploy-web-2a7791ab.sh'), /deploy-web/);
  assert.match(ask('pnpm test && sh -c "git push"'), /git push/);
  assert.equal(ask('.scratch/prod-health.sh'), null);
  assert.equal(ask('cat .scratch/prod-rebuild-api.sh'), null);
  assert.match(ask('scripts/deploy/rollback.sh produzione abc1234'), /rollback\.sh agisce sulla produzione/);
  assert.match(ask('DRY_RUN=1 bash scripts/deploy/rollback.sh produzione abc1234 --from def5678'), /rollback\.sh/);
  assert.match(ask('cd scripts/deploy && ./rollback.sh produzione abc1234'), /rollback\.sh/);
  assert.match(ask('scripts/deploy/rollback.sh'), /rollback\.sh/);
  assert.match(ask('bash -euo pipefail scripts/deploy/rollback.sh produzione abc1234'), /rollback\.sh/);
  assert.match(ask('bash -e -o pipefail scripts/deploy/deploy-web.sh'), /deploy-web\.sh/);
  assert.match(ask('bash -- scripts/deploy/rollback.sh produzione abc1234'), /rollback\.sh/);
  assert.equal(ask('bash -euo pipefail scripts/deploy/rollback.sh staging abc1234'), null);
  assert.equal(ask('scripts/deploy/rollback.sh staging abc1234'), null);
  assert.equal(ask('bash scripts/deploy/rollback.sh staging abc1234 --from def5678'), null);
  assert.equal(ask('scripts/deploy/staging.sh up abc1234'), null);
  assert.equal(ask('scripts/deploy/staging-proof.sh abc1234'), null);
  assert.equal(ask('scripts/deploy/require-proof.sh abc1234'), null);
  assert.equal(ask('cat scripts/deploy/rollback.sh'), null);
  assert.equal(ask('git status && git commit -m "push"'), null);
  assert.equal(ask('echo git push'), null);
  assert.equal(
    approvalReason({ tool_name: 'Edit', tool_input: { file_path: 'x' } }, { root }),
    null,
  );
});

test('a merge into main with tickets lacking a verifier PASS asks; otherwise nothing', () => {
  const ask = (command, gap) =>
    approvalReason({ tool_name: 'Bash', tool_input: { command } }, { root, mergeGap: () => gap });
  assert.match(ask('git merge --ff-only worktree-x', ['s T2']), /senza verifier PASS \(s T2\)/);
  assert.equal(ask('git merge --ff-only worktree-x', []), null);
  assert.equal(ask('git status', ['s T2']), null);
  const seen = [];
  approvalReason(
    { tool_name: 'Bash', tool_input: { command: 'git -C ../main merge --no-edit feature' } },
    { root, mergeGap: (branch, dir) => (seen.push([branch, dir]), []) },
  );
  assert.deepEqual(seen, [['feature', path.resolve(root, '../main')]]);
  // An octopus merge checks every head and lists each gap once.
  const gaps = { a: ['s T1'], b: ['s T1', 's T2'] };
  assert.match(
    approvalReason(
      { tool_name: 'Bash', tool_input: { command: 'git merge a b' } },
      { root, mergeGap: (branch) => gaps[branch] ?? [] },
    ),
    /senza verifier PASS \(s T1, s T2\)/,
  );
});

test('only tagged code commits without a covering PASS are listed, once, oldest first', () => {
  const commits = [
    { hash: 'h4', subject: 'fix(api): bis (s T2)' },
    { hash: 'h3', subject: 'docs(slices): note (s T3)' },
    { hash: 'h2', subject: 'feat(api): due (s T2)' },
    { hash: 'h1', subject: 'feat(api): uno (s T1)' },
    { hash: 'h0', subject: 'chore: x' },
  ];
  assert.deepEqual(ticketsWithoutPass(commits, new Map()), ['s T1', 's T2']);
  assert.deepEqual(ticketsWithoutPass(commits, new Map([['s T1', 'h1']])), ['s T2']);
  // A PASS given at h2 does not cover T2's newer fix h4: verified before the ticket changed.
  const history = { h2: ['h1', 'h2'], h4: ['h1', 'h2', 'h3', 'h4'] };
  const contains = (head, hash) => history[head]?.includes(hash) ?? false;
  const passed = new Map([['s T1', 'h4'], ['s T2', 'h2']]);
  assert.deepEqual(ticketsWithoutPass(commits, passed, contains), ['s T2']);
  assert.deepEqual(ticketsWithoutPass(commits, new Map([['s T1', 'h4'], ['s T2', 'h4']]), contains), []);
});

test('the hook speaks the PreToolUse deny contract end to end', () => {
  const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), 'guard-hook.mjs');
  // Outside any repository: run inside this one, every suite run appended a fake
  // "--no-verify" block to the real .git/harness-blocks.log.
  const outside = mkdtempSync(path.join(os.tmpdir(), 'guard-e2e-'));
  const { CLAUDE_PROJECT_DIR: _ignored, ...env } = process.env;
  const spawnHook = (command) =>
    spawnSync('node', [hook], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
      encoding: 'utf8',
      cwd: outside,
      env,
    });
  try {
    const deny = spawnHook('git commit --no-verify');
    assert.equal(deny.status, 0);
    assert.equal(JSON.parse(deny.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const ask = spawnHook('git push');
    assert.equal(JSON.parse(ask.stdout).hookSpecificOutput.permissionDecision, 'ask');
    const pass = spawnHook('git status');
    assert.equal(pass.status, 0);
    assert.equal(pass.stdout, '');
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

const TENANT_TABLE = `CREATE TABLE widgets (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  CONSTRAINT uq_widgets_tenant_id UNIQUE (tenant_id, id)
);
ALTER TABLE widgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE widgets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON widgets
  USING (tenant_id = current_setting('app.current_tenant')::uuid);`;
const write = (file_path, content) =>
  run({ tool_name: 'Write', tool_input: { file_path, content } });
const NEW_MIGRATION = 'apps/api/src/database/migrations/0308_new.sql';

test('RLS: a new tenant table with the full contract passes', () => {
  assert.equal(write(NEW_MIGRATION, TENANT_TABLE), null);
});

test('RLS: a new table without FORCE or policy is blocked, with what is missing', () => {
  const reason = write(NEW_MIGRATION, TENANT_TABLE.replace(/ALTER TABLE widgets FORCE[^;]*;/, ''));
  assert.match(reason, /widgets: manca FORCE ROW LEVEL SECURITY/);
  assert.match(
    write(NEW_MIGRATION, 'CREATE TABLE loose (id uuid PRIMARY KEY);'),
    /loose: manca tenant_id NOT NULL/,
  );
});

test('RLS: without tenantColumn the project has no isolation contract; another column is honoured', () => {
  const at = (tenantColumn, content) =>
    evaluate({ tool_name: 'Write', tool_input: { file_path: 'prisma/migrations/1_x/migration.sql', content } }, { root, isTracked: () => false, tenantColumn });
  const loose = 'CREATE TABLE loose (id uuid PRIMARY KEY);';
  assert.equal(at(null, loose), null);
  assert.match(at('org_id', loose), /loose: manca org_id NOT NULL/);
  assert.equal(at('org_id', TENANT_TABLE.replaceAll('tenant_id', 'org_id')), null);
  assert.match(at('org_id', TENANT_TABLE), /widgets: manca org_id NOT NULL/);
});

test('RLS: a platform table passes only with the explicit override', () => {
  assert.equal(
    write(
      NEW_MIGRATION,
      '-- harness-allow-no-rls: singleton bootstrap row\nCREATE TABLE boot (id int PRIMARY KEY);',
    ),
    null,
  );
});

test('RLS: an override further down never covers a table on the first line', () => {
  const reason = write(
    NEW_MIGRATION,
    'CREATE TABLE first (id uuid PRIMARY KEY);\n-- harness-allow-no-rls: only for boot\nCREATE TABLE boot (id int PRIMARY KEY);',
  );
  assert.match(reason, /first: manca tenant_id NOT NULL/);
  assert.doesNotMatch(reason, /boot:/);
});

test('RLS: an Edit judges the whole new file but only tables it introduces', () => {
  const current = TENANT_TABLE;
  const readCurrent = () => current;
  const edit = (new_string) =>
    evaluate(
      {
        tool_name: 'Edit',
        tool_input: { file_path: NEW_MIGRATION, old_string: 'id uuid PRIMARY KEY,', new_string },
      },
      { root, isTracked: () => false, readCurrent, tenantColumn: 'tenant_id' },
    );
  assert.equal(edit('id uuid PRIMARY KEY,\n  note text,'), null);
});

test('test integrity: focused or titled skips and swallowed gates are blocked', () => {
  assert.ok(edit('apps/web/src/x.test.ts', "it.only('works', () => {});"));
  assert.ok(edit('apps/api/test/a.spec.ts', "test.skip('broken for now', async () => {});"));
  assert.ok(edit('apps/web/e2e/b.spec.ts', "describe.skip('suite', () => {});"));
  assert.ok(edit('package.json', '"test": "vitest run || true",'));
  assert.ok(edit('apps/web/package.json', '"test": "jest --passWithNoTests",'));
});

test('test integrity: runtime gating and overrides pass', () => {
  assert.equal(
    edit('apps/web/e2e/c.spec.ts', "test.skip(!hasE2ECredentials(), 'credenziali assenti');"),
    null,
  );
  assert.equal(
    edit('apps/web/src/x.test.ts', "// harness-allow-test-integrity\nit.only('debug', () => {});"),
    null,
  );
  assert.equal(edit('apps/web/src/x.ts', "it.only('not a test file', () => {});"), null);
});

test('test integrity: a real condition may skip, a constant one may not', () => {
  const file = 'apps/api/src/mfa/a.integration.test.ts';
  const pass = [
    'const d = process.env.RUN_DB_TESTS === "true" ? describe : describe.skip;',
    'const d = process.env.CI\n  ? describe\n  : describe.skip;',
    'const d = !hasDb() ? describe.skip : describe;',
    "(process.env.DB ? describe : describe.skip)('mfa', () => {});",
    'const pick = (on: boolean) => (on ? describe : describe.skip);',
  ];
  const deny = [
    'const d = false ? describe : describe.skip;',
    'const d = "x" === "true" ? describe : describe.skip;',
    'const d = !true ? describe : describe.skip;',
    'const d = false && process.env.DB ? describe : describe.skip;',
    'const d = process.env.DB && false ? describe : describe.skip;',
    'const d = true\n  ? describe.skip\n  : describe;',
    'const d = process.env.DB ? describe.skip : describe.skip;',
    "const d = process.env.DB ? describe : describe.only;",
    "const d = process.env.DB ? describe : describe.skip; describe.skip('x', f);",
    'const d = describe.skip;',
  ];
  for (const line of pass) assert.equal(edit(file, line), null, line);
  for (const line of deny) assert.ok(edit(file, line), line);
  assert.equal(edit('tests/test_a.py', "@pytest.mark.skipif(not DB, reason='no db')"), null);
  assert.equal(edit('tests/test_a.py', "@pytest.mark.skipif(\n    sys.platform == 'win32', reason='x')"), null);
  for (const line of ['@pytest.mark.skipif(True, reason="x")', '@pytest.mark.skipif(1 == 1, reason="x")', '@pytest.mark.skip(reason="x")']) assert.ok(edit('tests/test_a.py', line), line);
});

test('test integrity: only what the change adds is judged', () => {
  const file = 'apps/api/test/a.spec.ts';
  const old = "describe.skip('old', () => {});\nconst d = process.env.DB\n  ? describe\n  : describe.skip;\nconst a = 1;\n";
  const judge = (tool_name, tool_input) => evaluate({ tool_name, tool_input }, { root, isTracked: () => true, releasedMigration: () => null, readCurrent: () => old });
  const at = { file_path: `${root}/${file}` };
  const write = (content) => judge('Write', { ...at, content });
  assert.equal(write(`${old}// more\n`), null);
  assert.equal(judge('Bash', { command: `cat > ${file} <<'X'\n${old}X` }), null);
  assert.equal(judge('Bash', { command: `cat >> ${file} <<'X'\nconst b = 2;\nX` }), null);
  assert.equal(judge('Edit', { ...at, old_string: "describe.skip('old', () => {});\n", new_string: "describe.skip('old', () => {});\nconst c = 3;\n" }), null);
  assert.ok(write(`${old}describe.skip('old', () => {});\n`), 'the same line once more is a new skip');
  assert.ok(write(old.replace('process.env.DB', 'false')), 'the condition was taken away');
  assert.ok(judge('Edit', { ...at, old_string: 'process.env.DB', new_string: 'false' }));
  assert.ok(judge('Edit', { ...at, old_string: 'const a = 1;', new_string: "it.only('a', f);" }));
  assert.ok(judge('Edit', { ...at, old_string: 'not there', new_string: "it.only('a', f);" }));
  assert.ok(judge('Bash', { command: `cat >> ${file} <<'X'\nit.only('a', f);\nX` }));
  assert.ok(judge('Bash', { command: `sed -i "s/const a = 1;/describe.skip('old', () => {});/" ${file}` }));
});

test('Bash: reads of a committed migration and writes to a new one pass, RLS still judged', () => {
  assert.equal(bash(`cat ${OLD}`), null);
  assert.equal(bash(`sed -n '1,5p' ${OLD}`), null);
  assert.equal(bash(`cp ${OLD} /tmp/copy.sql`), null);
  assert.equal(bash(`git diff -- ${OLD} > /tmp/x.diff`), null);
  assert.equal(bash(`sed -i 's/a/b/' ${NEW_MIGRATION}`), null);
  assert.equal(bash('pnpm test 2>&1 | tail -5'), null);
  assert.equal(bash(`cat > ${NEW_MIGRATION} <<'SQL'\n${TENANT_TABLE}\nSQL`), null);
  assert.match(
    bash(`cat > ${NEW_MIGRATION} <<'SQL'\nCREATE TABLE loose (id uuid PRIMARY KEY);\nSQL`),
    /loose: manca tenant_id NOT NULL/,
  );
});

test('Bash: renumbering a migration committed only on a branch passes; one in main does not', () => {
  const opts = { root, isTracked: (file) => tracked.has(file), releasedMigration: () => null };
  const run = (command) => evaluate({ tool_name: 'Bash', tool_input: { command } }, opts);
  assert.equal(run(`git mv ${OLD} apps/api/src/database/migrations/0301_old.sql`), null);
  assert.equal(run(`mv ${OLD} /tmp/hold.sql`), null);
  assert.ok(run(`sed -i s/a/b/ ${OLD}`));
  assert.match(bash(`git mv ${OLD} apps/api/src/database/migrations/0301_old.sql`), /gia' in main/);
  const inMain = (dir) => (dir.startsWith('apps') ? OLD : null);
  const remove = (command) =>
    evaluate(
      { tool_name: 'Bash', tool_input: { command } },
      { ...opts, releasedMigration: inMain },
    );
  assert.match(remove('rm -rf apps/api/src/database/migrations'), /0300_old\.sql e' gia' in main/);
  assert.ok(remove('mv apps/api/src/database/migrations /tmp/m'));
  assert.equal(remove('rm -rf /tmp/scratch'), null);
});

// One session, one worktree: a session started in the main checkout that writes
// into ../app-other commits and deploys on trunk-a.
const WORKTREES = [
  { path: '/repo', branch: 'trunk-a' },
  { path: '/wt/other', branch: 'feature-b' },
];
const from = (sessionRoot) => (payload) =>
  evaluate(payload, {
    root: sessionRoot,
    isTracked: () => false,
    worktrees: () => WORKTREES,
  });

test('session worktree: writes and git changes in another worktree are denied', () => {
  const main = from('/repo');
  const sh = (command) => main({ tool_name: 'Bash', tool_input: { command } });
  assert.match(
    main({
      tool_name: 'Edit',
      tool_input: { file_path: '/wt/other/a.ts', old_string: 'a', new_string: 'b' },
    }),
    /worktree \/wt\/other \(ramo feature-b\).*partita da \/repo \(ramo trunk-a\).*cd \/wt\/other && claude/,
  );
  assert.ok(sh('sed -i s/a/b/ /wt/other/a.ts'));
  assert.ok(sh('cd /wt/other && git commit -m x'));
  assert.ok(sh('git -C /wt/other push origin feature-b'));
  assert.ok(sh('git -C ../wt/other merge main'));
  // The index of another worktree is state too.
  assert.ok(sh('git -C /wt/other add -A'));
  assert.ok(sh('cd /wt/other && git add a.ts'));
  assert.ok(sh('git -C /wt/other update-index --assume-unchanged a.ts'));
  assert.ok(sh('git -C /wt/other read-tree HEAD'));
  // An alias of a state-changing command is that command.
  assert.ok(sh('git -C /wt/other -c alias.a=add a -A'));
  assert.ok(sh("git -C /wt/other -c alias.x='!git add -A' x"));
  const aliased = (command) =>
    evaluate(
      { tool_name: 'Bash', tool_input: { command } },
      {
        root: '/repo',
        isTracked: () => false,
        worktrees: () => WORKTREES,
        resolveAlias: (name) => ({ a: 'add', ci: 'commit', lg: 'log --oneline' })[name] ?? null,
      },
    );
  assert.ok(aliased('git -C /wt/other a -A'));
  assert.ok(aliased('git -C /wt/other ci -m x'));
  assert.equal(aliased('git -C /wt/other lg -3'), null);
  // A "!…" alias run from the session's own worktree whose shell goes elsewhere.
  assert.ok(sh("git -c alias.x='!cd /wt/other && git add -A' x"));
  assert.ok(sh("git -c alias.x='!git -C /wt/other commit -m y' x"));
  assert.ok(sh("git -c alias.x='!sed -i s/a/b/ /wt/other/a.ts' x"));
  assert.equal(sh("git -c alias.x='!git status' x"), null);
  // Git appends the caller's arguments to a "!…" alias.
  assert.ok(sh("git -c alias.x='!git' x -C /wt/other add -A"));
  assert.equal(sh("git -c alias.x='!git' x status"), null);
  assert.ok(sh('git --work-tree=/wt/other --git-dir=/repo/.git commit -m x'));
  assert.ok(sh('git --work-tree /wt/other add -A && git --work-tree /wt/other commit -m x'));
  assert.ok(sh('git --git-dir=/wt/other/.git commit -m x'));
  assert.ok(sh('GIT_WORK_TREE=/wt/other git commit -m x'));
  assert.equal(sh('git --git-dir=/repo/.git commit -m x'), null);
  assert.equal(sh('git -C /wt/other status'), null);
  assert.equal(sh('git -C /wt/other log --oneline -3'), null);
  assert.equal(sh('cat /wt/other/a.ts'), null);
  assert.equal(sh('git commit -m x'), null);
  assert.equal(
    main({
      tool_name: 'Edit',
      tool_input: { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' },
    }),
    null,
  );
});

// By default a session may write and run git in another worktree.
// The main checkout may change branch too (a slice is a branch).
test('session worktree: cross-worktree work and main checkout branch changes are allowed', () => {
  const sh = (command, sessionRoot = '/repo') =>
    evaluate(
      { tool_name: 'Bash', tool_input: { command } },
      {
        root: sessionRoot,
        isTracked: () => false,
        worktrees: () => WORKTREES,
        crossWorktree: true,
      },
    );
  assert.equal(sh('git -C /wt/other merge --ff-only main'), null);
  assert.equal(sh('cd /wt/other && git commit -m x'), null);
  assert.equal(sh('git -C /wt/other push origin feature-b'), null);
  assert.equal(sh('sed -i s/a/b/ /wt/other/a.ts'), null);
  assert.equal(sh('git -C /wt/other switch main'), null);
  assert.equal(
    evaluate(
      { tool_name: 'Edit', tool_input: { file_path: '/wt/other/a.ts', old_string: 'a', new_string: 'b' } },
      { root: '/repo', isTracked: () => false, worktrees: () => WORKTREES, crossWorktree: true },
    ),
    null,
  );
  assert.equal(sh('git switch feature-b'), null);
  assert.equal(sh('git -C /repo switch feature-b', '/wt/other'), null);
  assert.equal(sh('git switch main', '/wt/other'), null);
});

test('session worktree: main checkout and worktree sessions may both change branch', () => {
  const sh = (command, sessionRoot = '/repo') =>
    from(sessionRoot)({ tool_name: 'Bash', tool_input: { command } });
  assert.equal(sh('git switch feature-b'), null);
  assert.equal(sh('git checkout -b feature/x'), null);
  assert.equal(sh('git checkout feature-b'), null);
  assert.equal(sh('git checkout -'), null);
  assert.equal(sh('git checkout HEAD~1'), null);
  assert.equal(sh('git checkout -- a.ts'), null);
  assert.equal(sh('git checkout a.ts'), null);
  assert.equal(sh('git switch -c try', '/wt/other'), null);
  assert.ok(
    from('/wt/other')({
      tool_name: 'Write',
      tool_input: { file_path: '/repo/a.ts', content: 'x' },
    }),
  );
});

// `claude -w`: CLAUDE_PROJECT_DIR stays on the main checkout while the session works in
// .claude/worktrees/<name> (docs, worktrees). The session is where its cwd is.
test('session worktree: a native claude -w session is the worktree of its cwd', () => {
  const native = [...WORKTREES, { path: '/repo/.claude/worktrees/feat', branch: 'worktree-feat' }];
  const run = (payload) =>
    evaluate(
      { cwd: '/repo/.claude/worktrees/feat', ...payload },
      { root: '/repo', isTracked: () => false, worktrees: () => native },
    );
  const editAt = (file_path) =>
    run({ tool_name: 'Edit', tool_input: { file_path, old_string: 'a', new_string: 'b' } });
  assert.equal(editAt('/repo/.claude/worktrees/feat/apps/a.ts'), null);
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }), null);
  assert.match(
    editAt('/repo/apps/a.ts'),
    /ramo trunk-a.*partita da \/repo\/\.claude\/worktrees\/feat/,
  );
  assert.ok(run({ tool_name: 'Bash', tool_input: { command: 'git -C /repo commit -m x' } }));
});

test('session worktree: listWorktrees reads git, main checkout first, with branches', () => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'guard-wt-')));
  const main = path.join(base, 'main');
  mkdirSync(main);
  const git = (...args) => spawnSync('git', args, { cwd: main, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'trunk-a');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'i');
    git('worktree', 'add', '-q', '-b', 'feature-b', path.join(base, 'other'));
    assert.deepEqual(listWorktrees(main), [
      { path: main, branch: 'trunk-a' },
      { path: path.join(base, 'other'), branch: 'feature-b' },
    ]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// ── Commits without a Codex review on their way to main ────────────

const FULL = 'abc1234def5678abc1234def5678abc1234def56';
const OTHER = 'fed9876cba5432fed9876cba5432fed9876cba54';
const ABSENT = `2026-10-01T10:00:00.000Z abc1234de review Codex ASSENTE: usage limit\n`;

test('unreviewedCommits matches the short sha of the absent log by prefix', () => {
  const never = () => false;
  assert.deepEqual(unreviewedCommits([FULL, OTHER], ABSENT, '', never), [FULL]);
  // A recovered range that contains the commit covers it.
  const recovered = `2026-10-02T10:00:00Z ${OTHER}..${FULL} exit 0\n`;
  const isAncestor = (sha, of) => sha === of;
  assert.deepEqual(unreviewedCommits([FULL], ABSENT, recovered, isAncestor), []);
  // Missing logs: nothing to list.
  assert.deepEqual(unreviewedCommits([FULL], '', '', never), []);
  assert.deepEqual(unreviewedCommits([FULL], undefined, undefined, never), []);
});

test('a push to main asks with the unreviewed sha and the recovery command', () => {
  const calls = [];
  const ask = (command) =>
    approvalReason(
      { tool_name: 'Bash', tool_input: { command } },
      { root, unreviewed: (range, dir, onMain) => (calls.push([range, onMain]), range.endsWith('feature') ? [] : [FULL]) },
    );
  const reason = ask('git push origin HEAD:main');
  assert.match(reason, /abc1234de/);
  assert.match(reason, /harness\/run review --commit/);
  assert.deepEqual(calls.at(-1), ['origin/main..HEAD', false]);
  assert.match(ask('git push origin +HEAD:refs/heads/main'), /abc1234de/);
  assert.deepEqual(calls.at(-1), ['origin/main..HEAD', false]);
  assert.match(ask('git push origin main'), /abc1234de/);
  assert.deepEqual(calls.at(-1), ['origin/main..main', false]);
  // A push to another branch keeps the plain ask, without the review list.
  const before = calls.length;
  const other = ask('git push origin HEAD:feature');
  assert.match(other, /git push pubblica/);
  assert.doesNotMatch(other, /senza review/);
  assert.equal(calls.length, before);
});

test('a merge into main asks with the unreviewed sha, even when every ticket has a PASS', () => {
  const seen = [];
  const reason = approvalReason(
    { tool_name: 'Bash', tool_input: { command: 'git merge --ff-only wt/x' } },
    { root, mergeGap: () => [], unreviewed: (range, dir, onMain) => (seen.push([range, onMain]), [FULL]) },
  );
  assert.match(reason, /abc1234de/);
  assert.match(reason, /harness\/run review --commit/);
  assert.deepEqual(seen, [['main..wt/x', true]]);
});

// ── Subagent models imposed at the call ─────────────────────────────

test('an Agent call must carry the model of its type: sonnet to explore and verify, opus or fable to build', () => {
  const agent = (tool_input) => run({ tool_name: 'Agent', tool_input: { prompt: 'x', ...tool_input } });
  assert.match(agent({ subagent_type: 'explorer' }), /passa model: "sonnet"/);
  assert.equal(agent({ subagent_type: 'explorer', model: 'sonnet' }), null);
  assert.match(agent({ subagent_type: 'Explore', model: 'opus' }), /model "opus".*passa model: "sonnet"/);
  assert.match(agent({ subagent_type: 'verifier' }), /passa model: "sonnet"/);
  assert.match(agent({ subagent_type: 'verifier', model: 'opus' }), /sonnet/);
  assert.equal(agent({ subagent_type: 'verifier', model: 'sonnet' }), null);
  assert.equal(agent({ subagent_type: 'security-verifier', model: 'sonnet' }), null);
  assert.match(agent({ subagent_type: 'security-reviewer', model: 'fable' }), /opus/);
  assert.equal(agent({ subagent_type: 'frontend-engineer', model: 'fable' }), null);
  assert.match(agent({ subagent_type: 'backend-engineer', model: 'sonnet' }), /opus/);
  assert.match(agent({}), /subagent general-purpose.*passa model: "opus"/);
  assert.equal(agent({ subagent_type: 'fork' }), null);
});

test('an improvement of the instructions is approved by the user, not by the agent', () => {
  const asks = (command) => approvalReason({ tool_name: 'Bash', tool_input: { command }, cwd: '/r' }, { root: '/r', resolveAlias: () => null, mergeGap: () => [], unreviewed: () => [] });
  for (const command of ['harness/run propose try 0a1b2c3d', "harness/run propose approve 0a1b2c3d --untested 'lo voglio'", 'harness/run propose approve 0a1b2c3d', './harness/run propose rollback 0a1b2c3d', 'node harness/propose.mjs approve 0a1b2c3d', 'cd x && harness/run propose approve 0a1b2c3d']) assert.match(asks(command) ?? '', /si' dell'utente/, command);
  for (const command of ['harness/run propose list', 'harness/run propose show 0a1b2c3d', 'grep propose approve x']) assert.equal(asks(command), null, command);
});

const asks = (command, tool = 'Bash') =>
  approvalReason(tool === 'Bash' ? { tool_name: 'Bash', tool_input: { command } } : { tool_name: tool, tool_input: { file_path: command } }, { root });

test('a removal of the home, the project or its history is denied; outside the project it asks', () => {
  for (const command of ['rm -rf ~', 'rm -rf ~/', 'rm -rf "$HOME"', 'rm -rf ${HOME}/*', 'rm -rf /', 'rm -rf /*', 'rm -fr .', 'rm -r ./*', 'rm -rf ..', 'cd src && rm -rf ..', 'rm -rf .git', 'sudo rm -rf /', 'bash -c "rm -rf ~"', 'echo x | xargs -n 1 rm -rf ~', 'rm --recursive --force /repo', 'cd / && rm -rf *', 'mkfs.ext4 /dev/sda1', `rm -rf ~${path.basename(os.homedir())}`, 'dd if=/dev/zero of=/dev/disk2'])
    assert.ok(bash(command), command);
  for (const command of ['rm -rf ~/Documents', 'rm -rf ../altro', 'rm -rf "$DIR"/*', 'find ~ -name x -delete']) {
    assert.equal(bash(command), null, command);
    assert.ok(asks(command), command);
  }
  for (const command of ['rm -rf node_modules dist', 'rm -rf ./src/old', 'cd src && rm -rf old/*', 'rm -rf /tmp/prova', 'rm file.txt', 'find . -name "*.pyc" -delete', 'rm -rf "$DIR"', 'echo "rm -rf ~"', 'git commit -m "rm -rf ~"']) {
    assert.equal(bash(command), null, command);
    assert.equal(asks(command), null, command);
  }
});

test('git commands that lose uncommitted work ask; their safe forms pass', () => {
  for (const command of ['git reset --hard', 'git reset --har', 'git reset --hard HEAD~3', 'git clean -fdx', 'git checkout .', 'git checkout -- .', 'git checkout -f main', 'git restore .', 'git restore --staged --worktree .', 'git switch --discard-changes main', 'git branch -D x', 'git branch -d -f x', 'git stash clear', 'git stash drop', 'git worktree remove --force ../x', 'git reflog expire --all', "git -c alias.x='reset --hard' x"])
    assert.match(asks(command) ?? '', /esplicito dell'utente/, command);
  for (const command of ['git reset --soft HEAD^', 'git reset src/a.ts', 'git clean -nfd', 'git checkout main', 'git checkout -b x', 'git checkout -- src/a.ts', 'git restore --staged .', 'git restore src/a.ts', 'git branch -d x', 'git stash list', 'git switch main', 'git worktree remove ../x'])
    assert.equal(asks(command), null, command);
});

test('deploys, publications and data loss ask, whatever launches them', () => {
  for (const command of [
    'vercel', 'vercel --prod', 'npx vercel deploy --prod', 'npx -y vercel@latest --prod', 'pnpm dlx vercel', 'netlify deploy --prod', 'flyctl deploy', 'wrangler deploy', 'npx wrangler d1 execute db --remote', 'firebase deploy', 'railway up',
    'terraform destroy', 'tofu apply -auto-approve', 'kubectl -n prod apply -f x', 'helm upgrade a b', 'pulumi up', 'aws s3 rm s3://b --recursive', 'aws s3 sync dist s3://b', 'aws ec2 terminate-instances --instance-ids i', 'gcloud run deploy x', 'docker push x', 'docker compose down -v',
    'npm publish', 'pnpm publish --access public', 'yarn npm publish', 'cargo publish', 'python3 -m twine upload dist/*', './gradlew publishToMavenCentral', 'gem push x.gem',
    'gh pr merge 1', 'gh pr create -f', 'gh release create v1', 'gh repo delete x --yes', 'gh -R o/r pr merge 2', 'gh workflow run ci', 'gh api -X DELETE repos/o/r', 'gh api repos/o/r/issues -f title=x',
    'npx prisma migrate reset --force', 'pnpm prisma migrate deploy', 'supabase db push', 'supabase db reset --linked', 'bin/rails db:drop', 'python manage.py flush', 'php artisan migrate:fresh', 'dropdb app', 'redis-cli FLUSHALL',
    'psql "$DATABASE_URL" -c "drop table users"', "psql <<'E'\nTRUNCATE users;\nE", 'echo "delete from users;" | psql',
    'npm run deploy', 'pnpm deploy:prod', 'yarn release', 'make deploy', 'just ship', './deploy.sh', 'node scripts/deploy.mjs', 'rsync -a dist/ user@server:/var/www', 'dotenv -- vercel --prod',
    'npm --prefix web run deploy', 'pnpm --filter web deploy', 'pnpm -F web exec vercel --prod', 'yarn workspace web deploy', 'npm -w web publish',
  ]) assert.match(asks(command) ?? '', /esplicito dell'utente/, command);
});

test('everyday commands never ask', () => {
  for (const command of [
    'vercel ls', 'vercel env pull', 'vercel dev', 'gh pr view 1', 'gh pr list', 'gh pr checks', 'gh -R o/r pr view 2', 'gh run watch 1', 'gh api repos/o/r', 'gh auth status', 'gh api -X GET search/issues -f q=x',
    'npm run build', 'npm test', 'npm install', 'npm ci', 'npm publish --dry-run', 'pnpm add release-it', 'npm view publish', 'npm run build:release', 'pnpm test', 'yarn dev', 'make', 'make test', 'cargo build --release', 'dotnet publish',
    'terraform plan', 'kubectl get pods', 'kubectl logs x', 'helm list', 'docker build -t x .', 'docker compose up -d', 'docker compose down', 'aws s3 ls', 'aws s3 cp s3://b/x .', 'aws sts get-caller-identity',
    'npx prisma generate', 'npx prisma migrate dev', 'supabase db reset', 'supabase start', 'psql -c "select 1"', 'sqlite3 a.db "delete from t where id=1"', 'rsync -a a/ b/',
    'node harness/run.mjs', 'python3 -m pytest', 'npx vitest run', 'uv run pytest', 'grep -rn deploy src', 'pnpm --filter web test', 'npm --prefix web run build', 'npm run release-notes', 'make release-notes', 'cat scripts/deploy.sh', 'ls | xargs grep x',
  ]) {
    assert.equal(asks(command), null, command);
    assert.equal(bash(command), null, command);
  }
});

test('the guards are changed only with a yes, by Edit or by Bash', () => {
  for (const file of ['harness/guard-hook.mjs', '/repo/harness/verify.mjs', '.claude/settings.json', '.claude/settings.local.json', '.claude/agents/verifier.md', '.codex/config.toml', '.git/hooks/pre-commit', `${os.homedir()}/.claude/settings.json`]) assert.match(asks(file, 'Write') ?? '', /controlli dell'harness/, file);
  for (const command of ['echo x > harness/guard-hook.mjs', "sed -i '' s/a/b/ .claude/settings.json", 'rm harness/verify.mjs', 'rm -rf harness', 'mv harness altro', 'cp x harness/run', 'rm .git/hooks/pre-commit', 'cd harness && rm verify.mjs']) assert.match(asks(command) ?? '', /controlli dell'harness/, command);
  for (const file of ['harness.config.json', 'src/harness/a.ts', '.claude/skills/x/SKILL.md', '.claude/agents/mio.md', 'CLAUDE.md', 'docs/harness/RULES.md']) assert.equal(asks(file, 'Edit'), null, file);
  const trees = { root, worktrees: () => [{ path: '/repo', branch: 'main' }, { path: '/repo-x', branch: 'wt/x' }] };
  assert.ok(approvalReason({ tool_name: 'Edit', tool_input: { file_path: '/repo-x/harness/verify.mjs' } }, trees));
  assert.equal(approvalReason({ tool_name: 'Edit', tool_input: { file_path: '/repo-x/src/a.ts' } }, trees), null);
  for (const command of ['harness/run instructions', 'harness/run verify x T1', 'cat harness/verify.mjs']) assert.equal(asks(command), null, command);
});

test('more credentials are recognised; examples, local databases and declared public keys pass', () => {
  const jwt = `eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(30)}.${'c'.repeat(43)}`;
  const url = (password, host) => `const u = 'postgres://app:${password}@${host}/x';`;
  for (const [text, name] of [
    [`sk_${'live'}_${'a1'.repeat(12)}`, /Stripe/], [`AIza${'b'.repeat(35)}`, /Google/], [`glpat-${'c'.repeat(20)}`, /GitLab/], [`npm_${'d'.repeat(36)}`, /npm/], [`sk-proj-${'e_f-'.repeat(10)}`, /OpenAI/], [jwt, /JWT/], [url('hunter2', 'db.acme.io'), /URL di database/],
  ]) assert.match(edit('src/a.ts', text) ?? '', name);
  for (const text of [url('postgres', 'db.acme.io'), url('hunter2', 'localhost:5432'), url('hunter2', 'db:5432'), url('${PASS}', 'db.acme.io'), url('hunter2', 'db.example.com'), `// harness-allow-secret: chiave anon\nconst k = '${jwt}'`, `const k = '${jwt}' // harness-allow-secret: chiave anon`]) assert.equal(edit('src/a.ts', text), null, text);
  assert.ok(edit('src/a.ts', `// harness-allow-secret: anon\nconst a = '${jwt}'\n\nconst b = '${jwt}'`));
});

test('another spelling of the same folder, or a link to it, does not get around the guards', (t) => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'guard-path-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = path.join(base, 'Progetto');
  mkdirSync(path.join(project, 'harness'), { recursive: true });
  writeFileSync(path.join(project, 'harness/verify.mjs'), '');
  symlinkSync(project, path.join(base, 'link'));
  symlinkSync(project, path.join(project, 'dentro'));
  const names = ['link', ...(existsSync(path.join(base, 'progetto')) ? ['progetto'] : [])];
  const payload = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: project });
  for (const name of names) {
    assert.ok(approvalReason({ tool_name: 'Edit', tool_input: { file_path: path.join(base, name, 'harness/verify.mjs') } }, { root: project }), name);
    assert.ok(evaluate(payload(`rm -rf ${path.join(base, name)}/.`), { root: project, isTracked: () => false }), name);
    assert.ok(approvalReason({ tool_name: 'Edit', tool_input: { file_path: path.join(project, 'harness/verify.mjs') } }, { root: path.join(base, name) }), name);
  }
  symlinkSync(path.join(project, 'harness'), path.join(project, 'altro'));
  symlinkSync(path.join(project, 'harness/verify.mjs'), path.join(project, 'file.mjs'));
  for (const file of ['altro/nuovo.mjs', 'file.mjs']) assert.ok(approvalReason({ tool_name: 'Write', tool_input: { file_path: path.join(project, file) } }, { root: project }), file);
  assert.equal(evaluate(payload('rm -rf dentro'), { root: project, isTracked: () => false }), null, 'only the link goes');
});
