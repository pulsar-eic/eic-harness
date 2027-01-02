import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

// Work done, not time passed: a busy computer must not make an installation look broken.
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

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

test('RLS: what is only in a comment protects nothing; a quote or a path with dashes is not a comment', () => {
  const without = TENANT_TABLE.replace(/ALTER TABLE widgets FORCE[^;]*;/, '');
  for (const comment of ['-- ALTER TABLE widgets FORCE ROW LEVEL SECURITY;', '/* ALTER TABLE widgets FORCE ROW LEVEL SECURITY; */', '/* a /* b */ ALTER TABLE widgets FORCE ROW LEVEL SECURITY; */'])
    assert.match(write(NEW_MIGRATION, `${without}\n${comment}`) ?? '', /widgets: manca FORCE ROW LEVEL SECURITY/, comment);
  assert.match(write(NEW_MIGRATION, without.replace('ENABLE ROW LEVEL SECURITY;', 'ENABLE ROW LEVEL SECURITY -- poi FORCE ROW LEVEL SECURITY\n;')) ?? '', /manca FORCE/);
  assert.match(write(NEW_MIGRATION, TENANT_TABLE.replace('tenant_id uuid NOT NULL,', 'tenant_id uuid, -- NOT NULL')) ?? '', /manca tenant_id NOT NULL/);
  for (const text of ["'a -- b'", "'it''s /* x'", "E'it\\'s -- x'", '"a--b"']) assert.equal(write(NEW_MIGRATION, `SELECT ${text}; ${TENANT_TABLE}`), null, text);
  // Between dollars a comment opens and ends there, and an apostrophe is only a letter.
  for (const text of ['$$paths like uploads/*$$', "$nota$l'ordine$nota$"]) {
    assert.match(write(NEW_MIGRATION, `COMMENT ON TABLE files IS ${text};\nCREATE TABLE loose (id uuid PRIMARY KEY);`) ?? '', /loose: manca/, text);
    assert.equal(write(NEW_MIGRATION, `COMMENT ON TABLE files IS ${text};\n${TENANT_TABLE}`), null, text);
  }
  assert.match(write(NEW_MIGRATION, `${without}\nDO $$ BEGIN\n-- ALTER TABLE widgets FORCE ROW LEVEL SECURITY;\nEND $$;`) ?? '', /manca FORCE/);
  assert.equal(write(NEW_MIGRATION, '-- harness-allow-no-rls: elenco uguale per tutti\nCREATE TABLE loose (id uuid PRIMARY KEY);'), null);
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

const policy = (condition) => TENANT_TABLE.replace("tenant_id = current_setting('app.current_tenant')::uuid", () => condition);

test('RLS: a policy that names the column without comparing it isolates nothing', () => {
  for (const condition of ['tenant_id IS NOT NULL', 'tenant_id = tenant_id', 'tenant_id = widgets.tenant_id', '(tenant_id) = (tenant_id)', 'tenant_id <> app.tenant()', "tenant_id = '0'", 'tenant_id IN (tenant_id)', 'true', "note = 'tenant_id = app.tenant()'", 'other_tenant_id = app.tenant()'])
    assert.match(write(NEW_MIGRATION, policy(condition)) ?? '', /widgets: manca policy che confronta tenant_id/, condition);
  assert.match(write(NEW_MIGRATION, policy('true').replace('POLICY tenant_isolation', 'POLICY tenant_id')) ?? '', /manca policy/);
  for (const condition of ['tenant_id = app.tenant()', 'app.tenant() = tenant_id', 'widgets.tenant_id = app.tenant()', '"tenant_id" = app.tenant()', "(tenant_id)::text = current_setting('app.tenant', true)", "current_setting('app.tenant')::uuid = tenant_id", 'tenant_id = (SELECT app.tenant())', 'tenant_id IN (SELECT m.tenant_id FROM members m WHERE m.user_id = auth.uid())', 'tenant_id = ANY (app.tenants())', 'tenant_id IS NOT DISTINCT FROM app.tenant()', 'deleted_at IS NULL AND tenant_id\n = app.tenant()', "tenant_id = (auth.jwt() ->> 'tenant')::uuid",
    // By membership, by database role, and as other tools print them.
    'EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = widgets.tenant_id AND m.user_id = auth.uid())', 'EXISTS (SELECT 1 FROM members m WHERE m.user_id = auth.uid() AND widgets.tenant_id = m.tenant_id)',
    'app.is_member(tenant_id)', 'private.has_role((SELECT auth.uid()), tenant_id)', '(SELECT app.is_member(tenant_id))', 'deleted_at IS NULL AND app.is_member(tenant_id)', 'tenant_id = current_user', 'session_user = tenant_id',
    "CAST(tenant_id AS text) = current_setting('app.tenant')", "(tenant_id)::character varying = current_setting('app.tenant')", "tenant_id::varchar(36) = current_setting('app.tenant')", '(tenant_id, id) IN (SELECT m.tenant_id, m.id FROM m WHERE m.user_id = auth.uid())',
    'tenant_id = app.tenant_id()', 'is_public = true OR tenant_id = app.tenant()', "((tenant_id)::text = (current_setting('app.tenant'::text))::text)"])
    assert.equal(write(NEW_MIGRATION, policy(condition)), null, condition);
});

test('RLS: what a policy lets read is judged, not what it lets write', () => {
  const clauses = (text) => write(NEW_MIGRATION, TENANT_TABLE.replace(/USING \([\s\S]*\);$/, () => `${text};`));
  assert.match(clauses('USING (true) WITH CHECK (tenant_id = app.tenant())') ?? '', /manca policy/);
  assert.equal(clauses('USING (tenant_id = app.tenant()) WITH CHECK (true)'), null);
  assert.equal(clauses('FOR INSERT WITH CHECK (tenant_id = app.tenant())'), null);
  for (const condition of ['tenant_id = app.tenant() OR true', 'true OR tenant_id = app.tenant()', 'NOT (tenant_id = app.tenant())', 'NOT app.is_member(tenant_id)', 'tenant_id = coalesce(app.tenant(), tenant_id)', 'lower(tenant_id) = tenant_id', '((tenant_id)::text) = tenant_id'])
    assert.match(write(NEW_MIGRATION, policy(condition)) ?? '', /manca policy/, condition);
});

test('RLS: a long migration is judged in no time', () => {
  const began = cpu();
  write(NEW_MIGRATION, `${TENANT_TABLE}\n${'CREATE POLICY x '.repeat(5000)}`);
  write(NEW_MIGRATION, policy(`${'('.repeat(20_000)}tenant_id${')'.repeat(20_000)}`));
  assert.ok(cpu() - began < 5000, `${cpu() - began} ms`);
});

test('RLS: with tenantPolicy only that expression isolates', () => {
  const at = (condition, tenantPolicy = 'app.current_tenant_id()') =>
    evaluate({ tool_name: 'Write', tool_input: { file_path: NEW_MIGRATION, content: policy(condition) } }, { root, isTracked: () => false, tenantColumn: 'tenant_id', tenantPolicy });
  for (const condition of ['tenant_id = app.current_tenant_id()', 'app.current_tenant_id() = tenant_id', 'tenant_id = (SELECT app.current_tenant_id())', 'tenant_id=APP.current_tenant_id( )', '(tenant_id)::uuid = app.current_tenant_id()']) assert.equal(at(condition), null, condition);
  for (const condition of ['tenant_id = app.other()', "tenant_id = current_setting('x')::uuid", 'tenant_id IS NOT NULL', 'app.current_tenant_id() IS NOT NULL', 'other_tenant_id = app.current_tenant_id()', 'tenant_id = my_app.current_tenant_id()'])
    assert.match(at(condition) ?? '', /manca policy con tenant_id = app\.current_tenant_id\(\)/, condition);
  assert.equal(at("tenant_id = current_setting('app.tenant')::uuid", "current_setting('app.tenant')::uuid"), null);
  assert.equal(at("(tenant_id = (current_setting('app.tenant'::text))::uuid)", "current_setting('app.tenant')::uuid"), null);
  assert.match(at("tenant_id = current_setting('app.altro')::uuid", "current_setting('app.tenant')::uuid") ?? '', /manca policy/);
  for (const condition of ['tenant_id = ( SELECT app.t() AS t)', 'tenant_id = app.t()']) assert.equal(at(condition, '(select app.t())'), null, condition);
});

test('RLS: the exemption of the first harnesses is still honoured', () => {
  assert.equal(write(NEW_MIGRATION, '-- eic-allow-no-rls: elenco uguale per tutti\nCREATE TABLE boot (id int PRIMARY KEY);'), null);
  assert.match(write(NEW_MIGRATION, '-- allow-no-rls\nCREATE TABLE boot (id int PRIMARY KEY);'), /boot: manca/);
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

test('RLS: a wrong choice of the project stops the migration instead of turning the check off', () => {
  const at = (tenantColumn, tenantPolicy) => evaluate({ tool_name: 'Write', tool_input: { file_path: NEW_MIGRATION, content: TENANT_TABLE } }, { root, isTracked: () => false, tenantColumn, tenantPolicy });
  assert.match(at('tenant_id', 'tenant_id = app.t()') ?? '', /tenantPolicy in harness\.config\.json non è valida/);
  for (const column of ['', false, 'tenant_id)']) assert.match(at(column) ?? '', /tenantColumn in harness/, String(column));
  assert.match(at(['tenant_id']) ?? '', /tenantColumn in harness\.config\.json non è valida/);
});

test('RLS: an Edit of the policy alone answers for its table, whatever the name', () => {
  for (const name of ['widgets', '"my-widgets"', 'attività']) {
    const good = policy('tenant_id = app.tenant()').replaceAll('widgets', name);
    const edit = (old_string, new_string) => evaluate({ tool_name: 'Edit', tool_input: { file_path: NEW_MIGRATION, old_string, new_string } }, { root, isTracked: () => false, readCurrent: () => good, tenantColumn: 'tenant_id' });
    const line = /CREATE POLICY[^;]*;/.exec(good)[0];
    assert.match(edit(line, line.replace(/USING \(.*\)/s, 'USING (true)')) ?? '', /manca policy/, name);
    assert.match(edit(line, `${line}\nALTER TABLE ${name} DISABLE ROW LEVEL SECURITY;`) ?? '', /manca ENABLE/, name);
    for (const [from, to, what] of [['tenant_id = app.tenant()', 'true', /manca policy/], [line, '', /manca policy/], ['ENABLE', 'DISABLE', /manca ENABLE/]]) assert.match(edit(from, to) ?? '', what, `${name} ${from}`);
    assert.equal(edit(line, `${line}\n-- detto`), null, name);
    assert.match(write(NEW_MIGRATION, `CREATE TABLE ${name} (id uuid);`) ?? '', /manca tenant_id NOT NULL/, name);
  }
});

test('RLS: an Edit that leaves less to do passes, one that leaves more does not', () => {
  const half = 'CREATE TABLE loose (id uuid, tenant_id uuid);\nALTER TABLE loose ENABLE ROW LEVEL SECURITY;\n';
  const edit = (old_string, new_string) => evaluate({ tool_name: 'Edit', tool_input: { file_path: NEW_MIGRATION, old_string, new_string } }, { root, isTracked: () => false, readCurrent: () => half, tenantColumn: 'tenant_id' });
  assert.equal(edit('tenant_id uuid', 'tenant_id uuid NOT NULL'), null);
  assert.match(edit('ENABLE', 'DISABLE') ?? '', /manca/);
});

test('RLS: an Edit is judged where it happens: every place of replace_all, the schema of the table', () => {
  const edit = (current, tool_input) => evaluate({ tool_name: 'Edit', tool_input: { file_path: NEW_MIGRATION, ...tool_input } }, { root, isTracked: () => false, readCurrent: () => current, tenantColumn: 'tenant_id' });
  const noted = `-- tenant_id = app.tenant()\n${policy('tenant_id = app.tenant()')}`;
  assert.match(edit(noted, { old_string: 'tenant_id = app.tenant()', new_string: 'true', replace_all: true }) ?? '', /manca policy/);
  const two = `${policy('tenant_id = app.other()').replaceAll('widgets', 'audit.widgets').replace('tenant_id = app.other()', 'true')}\n${policy('tenant_id = app.tenant()')}`;
  assert.match(edit(two, { old_string: 'tenant_id = app.tenant()', new_string: 'true' }) ?? '', /manca policy/);
});

test('RLS: an Edit does not answer for a table of another schema, nor for what it makes better', () => {
  const edit = (current, old_string, new_string) => evaluate({ tool_name: 'Edit', tool_input: { file_path: NEW_MIGRATION, old_string, new_string } }, { root, isTracked: () => false, readCurrent: () => current, tenantColumn: 'tenant_id' });
  const good = policy('tenant_id = app.tenant()');
  const line = /CREATE POLICY[^;]*;/.exec(good)[0];
  assert.equal(edit(`CREATE TABLE audit.widgets (id uuid);\n${good}`, line, line.replace('USING', '\n  USING')), null);
  const half = 'CREATE TABLE loose (id uuid, tenant_id uuid NOT NULL);\nALTER TABLE loose ENABLE ROW LEVEL SECURITY;\n';
  assert.equal(edit(half, 'ALTER TABLE loose ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE loose ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;'), null);
  assert.match(edit(half, 'ALTER TABLE loose ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE loose ENABLE ROW LEVEL SECURITY; -- poi') ?? '', /manca FORCE/);
});

test('test integrity: a long line with many modifiers is read in time', () => {
  const from = cpu();
  evaluate({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'test/long.test.js'), content: `const t = [${`"it.only('x')",`.repeat(40_000)}];` } }, { root, isTracked: () => false });
  assert.ok(cpu() - from < 1500, `${cpu() - from} ms`);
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

// The project on disk is `files`: what a change is compared with.
const onFiles = (files, options = {}) => (tool_name, tool_input) =>
  evaluate({ tool_name, tool_input }, { root, isTracked: () => false, releasedMigration: () => null, readCurrent: (file) => files[file] ?? '', ...options });
const editOf = (file_path, old_string, new_string) => ['Edit', { file_path, old_string, new_string }];

test('config: a rule already off does not stop another change; switching one more off does', () => {
  const eslint = "export default [{ rules: {\n  'no-console': 'off',\n  'eqeqeq': 'error'\n} }];\n";
  const judge = onFiles({ 'eslint.config.js': eslint, 'tsconfig.json': '{ "compilerOptions": { "strict": false } }\n' });
  assert.equal(judge('Write', { file_path: 'eslint.config.js', content: eslint.replace("'error'", "'error',\n  'curly': 'error'") }), null);
  assert.equal(judge(...editOf('eslint.config.js', "  'no-console': 'off',\n", "  'no-console': 'off',\n  'curly': 'error',\n")), null);
  assert.equal(judge('Write', { file_path: 'tsconfig.json', content: '{\n  "compilerOptions": {\n    "strict": false,\n    "target": "es2023"\n  }\n}\n' }), null, 'only the layout and another option changed');
  assert.match(judge(...editOf('eslint.config.js', "'eqeqeq': 'error'", "'eqeqeq': 'off'")), /indebolisce/);
  assert.match(judge(...editOf('eslint.config.js', '} }];', "} }, { rules: { 'no-console': 'off' } }];")), /indebolisce/, 'the same rule off once more');
  assert.match(judge('Write', { file_path: 'tsconfig.json', content: '{ "compilerOptions": { "strict": false, "noImplicitAny": false } }' }), /noImplicitAny|indebolisce/);
});

test('an Edit of a CRLF file, or with a dollar in the new text, is compared with the whole file', () => {
  const old = "describe.skip('old', () => {\n  a();\n});\nconst z = 1;\n";
  const judge = onFiles({ 'test/crlf.test.ts': old.replaceAll('\n', '\r\n'), 'test/lf.test.ts': old });
  for (const file of ['test/crlf.test.ts', 'test/lf.test.ts']) {
    assert.equal(judge(...editOf(file, "describe.skip('old', () => {\n  a();", "describe.skip('old', () => {\n  b();")), null, file);
    assert.equal(judge(...editOf(file, "describe.skip('old', () => {\r\n  a();", "describe.skip('old', () => {\r\n  b();")), null, file);
    assert.equal(judge(...editOf(file, "describe.skip('old', () => {\n  a();", "describe.skip('old', () => {\n  expect(p()).toBe('US$');")), null, file);
    assert.ok(judge(...editOf(file, 'const z = 1;', "it.only('z', f);")), file);
  }
});

test('git mv into a folder of released migrations moves the file, not the folder', () => {
  const released = (file) => (file === 'src' || file.startsWith('src/db') || file === OLD ? 'src/db/migrations/0001_a.sql' : null);
  const isDirectory = (absolute) => ['/repo/src', '/repo/src/db/migrations', '/repo/drafts'].includes(absolute);
  const judge = onFiles({}, { isDirectory, releasedMigration: (file) => (file.endsWith('0002_b.sql') ? null : released(file)) });
  for (const command of ['git mv b.ts src/', 'git mv b.ts src', 'git mv -f drafts/0002_b.sql src/db/migrations/']) assert.equal(judge('Bash', { command }), null, command);
  for (const command of ['git mv src/db/migrations/0001_a.sql drafts/', 'git mv src lib', 'git rm -r src']) assert.match(judge('Bash', { command }) ?? '', /gia' in main/, command);
});

test('a swallowed exit code is a violation only when a check runs there', () => {
  const pass = [
    ['Makefile', 'clean:\n\trm -rf coverage || true\n'], ['.github/workflows/ci.yml', '      - run: docker rm -f test-db || true\n'], ['.github/workflows/ci.yml', '      - run: docker compose -f docker-compose.test.yml down || true\n'],
    ['tests/cleanup.sh', 'rm -f test.db || true\n'], ['package.json', '    "pretest": "rm -rf coverage || true",\n'], ['package.json', '{"scripts":{"clean":"rm -rf coverage || true","test":"vitest run"}}\n'], ['tests/up.sh', 'mkdir -p test/tmp || true; npm test\n'],
  ];
  const deny = [
    ['Makefile', 'check:\n\tpytest || true\n'], ['.github/workflows/ci.yml', '      - run: npm run test:unit || true\n'], ['package.json', '{"scripts":{"clean":"rm -rf x","test":"vitest run || true"}}\n'], ['package.json', '    "test": "rm -rf coverage && vitest run || true",\n'],
    ['.github/workflows/ci.yml', '      - run: docker compose run --rm app npm test || true\n'], ['.github/workflows/ci.yml', '      - run: ./scripts/test.sh || true\n'], ['tests/run.sh', 'jest -t "a b" || true\n'], ['tests/run.sh', 'npm test; true\n'], ['Makefile', '\trm -rf coverage; go test ./... || exit 0\n'], ['tests/run.sh', 'rm -rf x || true; npm test || true\n'],
  ];
  for (const [file, text] of pass) assert.equal(write(file, text), null, text);
  for (const [file, text] of deny) assert.match(write(file, text) ?? '', /inghiottito/, text);
});

test('ordinary code that says skip, pending or todo is not a disabled test', () => {
  for (const [file, text] of [
    ['spec/order_spec.rb', '    expect(order.status).to eq :pending'], ['spec/order_spec.rb', 'expect(Order.order(:id).skip(5)).to be_empty'], ['tests/UserTest.php', '$u = User::query()->skip(10)->take(5)->get();'], ['tests/UserTest.php', '$u = User::query()\n    ->skip($offset)\n    ->get();'],
    ['test/todo.test.ts', 'expect(context.todo.title).toBe("x");'], ['test/todo.test.ts', 'expect(context.todo).toBe("x");'], ['tests/README.md', 'Never commit `it.only` or `describe.skip`.'], ['specs/guida.mdx', 'describe.only(…) isola una suite'], ['tests/test_a.py', 'model.fit("x")'], ['test/m.test.ts', "model.fit('x'); chart.fit('y');"],
    ['test/p.test.ts', "test('x', () => { foo({ skip: true }); });"], ['test/p.test.ts', "test('x', { skip: !process.env.DB }, () => {});"],
  ]) assert.equal(write(file, text), null, text);
  for (const [file, text] of [
    ['spec/a_spec.rb', '  skip'], ['spec/a_spec.rb', '  pending "later"'], ['spec/a_spec.rb', "  it('x') { skip 'later' }"], ['spec/a_spec.rb', '  skip("later")'], ['tests/ATest.php', "it('x', function () {})->skip();"], ['tests/ATest.php', "})->skip('later');"], ['tests/ATest.php', '})->todo();'], ['test/a.test.ts', "describe.only.each([1])('x', f);"], ['test/a.test.ts', "test.describe.serial.only('x', f);"],
  ]) assert.match(write(file, text) ?? '', /disattivato/, text);
});

test('every way to switch a test off is seen', () => {
  for (const [file, text] of [
    ['test/a.test.ts', "it.skip.each([1])('x %i', () => {});"], ['test/a.test.ts', "it.concurrent.skip('x', () => {});"], ['test/a.test.ts', "it.skip(\n  'x', () => {});"], ['test/a.test.ts', "fit('x', () => {});"], ['test/a.test.ts', "fdescribe('x', () => {});"], ['test/a.test.ts', "xit.each([1])('x', () => {});"],
    ['test/a.test.ts', "test.skip(true, 'x');"], ['test/a.test.ts', "test.skip(1 === 1, 'x');"], ['test/a.test.ts', "test.skip(() => true, 'x');"], ['test/a.test.ts', "describe.skipIf(true)('x', f);"], ['test/a.test.ts', "it.runIf(false)('x', f);"],
    ['test/a.test.mjs', "test('x', { skip: true }, () => {});"], ['test/a.test.mjs', "test('x', {\n  skip: 'later',\n}, () => {});"], ['test/a.test.mjs', "test('x', { only: true }, () => {});"],
    ['tests/test_a.py', 'pytestmark = pytest.mark.skip(reason="x")'], ['tests/test_a.py', 'p = pytest.param(1, marks=pytest.mark.skip)'], ['tests/test_a.py', '        self.skipTest("x")'], ['tests/test_a.py', '@unittest.skipIf(True, "x")'], ['tests/test_a.py', '@unittest.skipUnless(False, "x")'], ['tests/test_a.py', 'pytestmark = pytest.mark.skipif(True, reason="x")'], ['tests/test_a.py', '@pytest.mark.skipif("1 == 1", reason="x")'],
  ]) assert.match(write(file, text) ?? '', /disattivato/, text);
  for (const [file, text] of [
    ['test/a.test.ts', "test.skip(({ browserName }) => browserName !== 'chromium', 'x');"], ['test/a.test.ts', "test.skip(\n  !process.env.DB,\n  'x',\n);"], ['test/a.test.ts', "describe.skipIf(!process.env.DB)('x', f);"], ['test/a.test.ts', "it.runIf(process.env.DB)('x', f);"], ['test/a.test.ts', "describe.skipIf(false)('x', f);"],
    ['tests/test_a.py', '@unittest.skipIf(sys.platform == "win32", "x")'], ['tests/test_a.py', '@pytest.mark.skipif("sys.platform == \'win32\'", reason="x")'], ['tests/test_a.py', 'needs_db = pytest.mark.skipif(not DB, reason="x")'],
  ]) assert.equal(write(file, text), null, text);
});

test('a skip at run time passes behind a real condition, not behind a constant one or none', () => {
  const python = (head) => `def test_x():\n    ${head}\n        pytest.skip("x")\n`;
  const go = (head) => `func TestX(t *testing.T) {\n\t${head}\n\t\tt.Skip("x")\n\t}\n}\n`;
  for (const [file, text] of [
    ['store/a_test.go', 'func TestX(t *testing.T) {\n\t// t.Skip("x")\n\tif testing.Short() { t.Log("http://a"); t.Skip("x") }\n}\n'], ['a/test_a.py', 'def test_x():\n    if OS in {1, 2}: pytest.skip("x")\n    # pytest.skip("y")\n'],
    ['src/price_test.cpp', 'TEST(A, B) {\n  if (HasGpu()) { RunGpuTest(); } else GTEST_SKIP();\n}\n'], ['src/price_test.cpp', 'TEST(A, B) {\n  if (!HasGpu()) GTEST_SKIP() << "x";\n}\n'], ['src/price_test.cpp', 'TEST(A, B) {\n  if (HasGpu()) RunGpuTest(); else GTEST_SKIP();\n}\n'], ['src/price_test.cpp', 'TEST(A, B) {\n  if (HasGpu()) RunGpuTest();\n  else GTEST_SKIP();\n}\n'], ['src/price_test.cpp', 'TEST(A, B) {\n  if (HasGpu()) {\n    RunGpuTest();\n  } else GTEST_SKIP();\n}\n'],
    ['src/price_test.cpp', 'TEST(A, B) {\n  if (HasGpu()) {\n    RunGpuTest();\n  } else { GTEST_SKIP(); }\n}\n'], ['src/price_test.cpp', 'TEST(A, B) {\n  if (\n      HasGpu()\n  ) {\n    Run();\n  } else GTEST_SKIP();\n}\n'], ['test/a.test.js', "const help = \"Don't use it.only in CI\";\nrun(); // it.only('x', fn)\n/* it.skip('x', fn) */\n"], ['tests/test_d.py', 'def test_d():\n    \"\"\"Use @pytest.mark.skipif(True, reason=\'x\') to skip.\"\"\"\n    pass\n'], ['tests/test_d.py', 'def test_d():\n    \"\"\"Use @pytest.mark.skip when offline.\"\"\"\n    pass\n'], ['test/a.test.js', "test('x', () => {\n  // test.skip()\n  run(); // test.skip()\n});"], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif p == (T{1}) { t.Skip("x") }\n}\n'],
    ['test/a.test.js', '  // it.skip("disabled", fn)\n'], ['tests/test_c.py', '# @pytest.mark.skip(reason="x")\ndef test_c(): pass\n'], ['tests/test_c.py', 'def test_c():\n    if slow():  # true\n        pytest.skip("x")\n'],
    ['store/a_test.go', 'func TestX(t *testing.T) {\n\t/* t.Skip("x") */\n\t/*\n\tt.Skip("y")\n\t*/\n\tlog("t.Skip(")\n}\n'], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif err := ping(); err != nil { t.Skip("x") }\n\tif on() { log() } else { t.Skip("x") }\n}\n'],
    ['store/a_test.go', go('if testing.Short() {')], ['store/a_test.go', go('if err := ping(); err != nil {')], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tswitch runtime.GOOS {\n\tcase "windows":\n\t\tt.Skip("x")\n\t}\n}\n'],
    ['tests/test_a.py', python('if not shutil.which("docker"):')], ['tests/test_a.py', python('if (\n        not DB\n        or OFF\n    ):')], ['tests/test_a.py', 'try:\n    import numpy\nexcept ImportError:\n    pytest.skip("x", allow_module_level=True)\n'], ['tests/test_a.py', '    if not DB: pytest.skip("x")'], ['tests/test_a.py', 'def test_x(self):\n    if not DB:\n        self.skipTest("x")\n'],
    ['tests/ATest.php', "        if (! extension_loaded('redis')) {\n            $this->markTestSkipped('x');\n        }"], ['spec/a_spec.rb', '  skip "x" unless ENV["DB"]'], ['spec/a_spec.rb', '  if ENV["CI"]\n    skip "x"\n  end'], ['Tests/ATests.swift', '    guard hasNet else {\n        throw XCTSkip("x")\n    }'], ['test/a_test.cpp', '  if (!HasGpu()) {\n    GTEST_SKIP() << "x";\n  }'],
    ['test/a.test.ts', "test('x', () => {\n  if (!process.env.DB) {\n    test.skip();\n  }\n});"],
  ]) assert.equal(write(file, text), null, text);
  for (const [file, text] of [
    ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif testing.Short() { t.Log(1) }; t.Skip("x")\n}\n'],
    ['store/a_test.go', 'func TestX(t *testing.T) {\n\t/* see https://example.org/issue */ t.Skip("x")\n}\n'], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif testing.Short() { t.Skip("short") }; t.Skip("always")\n}\n'],
    ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif true { log() } else { t.Skip("x") }\n}\n'], ['src/a_test.cpp', "TEST(A, B) {\n  int n = 1'000; GTEST_SKIP();\n}\n"], ['src/a_test.cpp', "TEST(A, B) {\n  int a = 1'000; GTEST_SKIP(); int b = 2'000;\n}\n"],
    ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif true /* debug */ { t.Skip("always") }\n}\n'], ['tests/test_a.py', 'def test_a():\n    if True:  # temporary\n        pytest.skip("always")\n'], ['src/a_test.cpp', 'TEST(A, B) {\n  if (true) Run(); else GTEST_SKIP();\n}\n'],
    ['test/a.test.js', "const u = 'http://x'; it.only('x', () => {});"], ['test/a.test.js', "test('x', () => {\n  test.skip(true /* flaky, for now */, 'temporary');\n});"], ['test/a.test.js', "test('x', () => {\n  if (true /* temporary */) test.skip();\n});"],
    ['test/a.test.js', "test('x', () => {\n  const route = /api\\//; test.skip();\n});"], ['test/a.test.js', "test('x', () => {\n  test.skip(\n  );\n});"], ['test/a.test.js', "test('x', () => {\n  if (true /* temporarily\n    disabled */) {\n    test.skip();\n  }\n});"], ['test/a.test.js', "const r = /['\"]/; it.only('x', () => {});"],
    // What looks like a comment inside a text of several lines hides nothing.
    ['test/a.test.js', "const robots = `\nDisallow: /*\n`;\nit.only('x', () => {});\n/** doc */\n"], ['test/a.test.js', "const robots = `\nDisallow: /*\n`;\ntest('x', () => {\n  test.skip();\n});\n/** doc */\n"],
    ['tests/PriceTest.php', "<?php\n# vedi src/*\nfunction testA() {\n  $this->markTestSkipped('x');\n}\n/** doc */\n"], ['tests/test_e.py', "@pytest.mark.skipif(True, reason='x')\ndef test_e(): pass\n"], ['src/a_test.cpp', 'TEST(A, B) {\n  if (true) Run();\n  else GTEST_SKIP();\n}\n'], ['tests/test_b.py', '@pytest.mark.skip(reason="# x")\ndef test_b(): pass\n'], ['src/a_test.cpp', 'TEST(A, B) {\n  if (HasGpu()) Run(); GTEST_SKIP();\n}\n'],
    ['store/a_test.go', go('if true {')], ['store/a_test.go', go('if 1 == 1 {')], ['store/a_test.go', go('for _, c := range cases {')], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tt.Skip("x")\n\tif testing.Short() {\n\t}\n}\n'], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tswitch {\n\tcase true:\n\t\tt.Skip("x")\n\t}\n}\n'], ['store/a_test.go', 'func TestX(t *testing.T) {\n\tif false {\n\t} else {\n\t\tt.Skip("x")\n\t}\n}\n'],
    ['tests/test_a.py', python('if True:')], ['tests/test_a.py', python('if DB or True:')], ['tests/test_a.py', python('with ctx():')], ['tests/test_a.py', 'if DB:\n    x = 1\ndef test_x():\n    pytest.skip("x")\n'],
    ['spec/a_spec.rb', '  skip "x" if true'], ['spec/a_spec.rb', '  skip "broken if slow"'], ['tests/ATest.php', '        if (true) {\n            $this->markTestSkipped();\n        }'], ['test/a.test.ts', "test('x', () => {\n  test.skip();\n});"],
    ['test/a.test.ts', "if (process.env.DB) {\n  it.only('x', f);\n}"],
  ]) assert.match(write(file, text) ?? '', /disattivato/, text);
});

test('the condition of a chosen suite is read whole, comparisons with constants included', () => {
  for (const text of [
    'const d = Number(process.env.N) > 0 && x ? describe : describe.skip;', 'const d = n === 0 || ready ? describe : describe.skip;', 'const d = has(0) && ready ? describe : describe.skip;', 'const d = isReady(\n  a,\n)\n  ? describe\n  : describe.skip;',
    'const d = process.env.DB ? test.describe : test.describe.skip;', 'const d = process.env.DB ? describe.concurrent : describe.skip;', 'const d =\n  process.env.DB &&\n  process.env.X !== "1"\n    ? describe\n    : describe.skip;',
  ]) assert.equal(write('test/a.test.ts', text), null, text);
  for (const text of [
    'const d = 1 === 1 && DB ? describe.skip : describe;', 'const d = 1 < 2 || x ? describe.skip : describe;', 'const d = "a" === "a" || DB ? describe.skip : describe;', 'const d =\n  false &&\n  process.env.DB\n    ? describe\n    : describe.skip;', 'const d = false\n  // needs the database\n  ? describe\n  : describe.skip;',
    'const d = process.env.DB ? test.describe : describe.only;', 'const d = process.env.DB ? describe.concurrent.only : describe.skip;',
  ]) assert.match(write('test/a.test.ts', text) ?? '', /disattivato/, text);
});

test('sed on macOS and a shell that reads its commands from standard input are read too', () => {
  for (const command of [
    "sed -i '' 's/\"strict\": true/\"strict\": false/' tsconfig.json", "sed -i .bak 's/\"strict\": true/\"strict\": false/' tsconfig.json", "sed -i '' \"s/a();/it.only('x', f);/\" test/a.test.ts", "sed -i '' -e \"s/a();/it.only('x', f);/\" test/a.test.ts",
    "bash <<'E'\ngit commit --no-verify -m x\nE", 'echo "git push --no-verify" | sh', "bash -s x <<'E'\ngit commit -n -m x\nE", "bash -euo pipefail <<'E'\nrm -rf ~\nE", "cat <<'E' | bash\ngit commit --no-verify\nE",
  ]) assert.ok(bash(command), command);
  assert.match(asks("bash <<'E'\ngit push\nE") ?? '', /git push/);
  assert.match(asks('timeout -k 5 60 git push') ?? '', /git push/);
  for (const command of ["sed -i '' '/describe.skip/d' test/a.test.ts", "sed -i '/describe.skip/d' test/a.test.ts", "sed -i '/describe.only/s/.only//' test/a.test.ts", "sed -i '' '5,10d' test/a.test.ts", "bash run.sh <<'E'\ngit commit --no-verify\nE", "cat > a.md <<'E'\ngit push --no-verify\nE"]) assert.equal(bash(command), null, command);
  assert.ok(bash("sed -i '/x/a\\\nit.only(\"x\", f)' test/a.test.ts"), 'text added after an address is judged');
});

test('a cd in a subshell ends with it, and cd - goes back', () => {
  const at = 'src/db/migrations/0001_a.sql';
  const opts = { isTracked: (file) => file === at, releasedMigration: (file) => (at.startsWith(file) ? at : null) };
  const judge = (command) => onFiles({}, opts)('Bash', { command });
  for (const command of [`(cd web && ls); sed -i s/a/b/ ${at}`, '(cd /tmp && ls) && rm -rf src/db/migrations', 'cd web && npm run build && cd - && rm -rf src/db/migrations', `(cd web; (cd x; ls); cd ..; sed -i s/a/b/ ${at})`, `(cd src && sed -i s/a/b/ db/migrations/0001_a.sql)`, 'cd web && (cd .. && rm -rf src/db/migrations)']) assert.ok(judge(command), command);
  for (const command of ['(cd ~ && ls) && rm -rf node_modules', 'cd ~ && ls && cd - && rm -rf dist', 'pushd ~ && ls && popd && rm -rf dist', 'pushd dist && find . -type f -delete']) assert.equal(asks(command), null, command);
  assert.ok(asks('cd ~ && (ls) && rm -rf dist'), 'outside the parentheses the folder stays');
});

test('RLS: any schema is judged, and every way to write the contract is accepted', () => {
  assert.match(write(NEW_MIGRATION, 'CREATE TABLE app.orders (id uuid);'), /orders: manca/);
  assert.match(write(NEW_MIGRATION, 'CREATE TABLE "app"."orders" (id uuid);'), /orders: manca/);
  assert.match(write(NEW_MIGRATION, 'CREATE UNLOGGED TABLE orders (id uuid);'), /orders: manca/);
  const inApp = TENANT_TABLE.replace('CREATE TABLE widgets', 'CREATE TABLE app.widgets').replaceAll('ALTER TABLE widgets', 'ALTER TABLE app.widgets').replace('ON widgets', 'ON app.widgets');
  assert.equal(write(NEW_MIGRATION, inApp), null);
  assert.match(write(NEW_MIGRATION, inApp.replaceAll('ALTER TABLE app.', 'ALTER TABLE other.')), /ENABLE ROW LEVEL SECURITY/);
  const alters = (text) => TENANT_TABLE.replace(/ALTER TABLE widgets ENABLE[^;]*;\nALTER TABLE widgets FORCE[^;]*;/, text);
  assert.equal(write(NEW_MIGRATION, alters('ALTER TABLE widgets ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;')), null);
  assert.equal(write(NEW_MIGRATION, alters('ALTER TABLE ONLY widgets ENABLE ROW LEVEL SECURITY;\nALTER TABLE IF EXISTS ONLY widgets FORCE ROW LEVEL SECURITY;')), null);
  assert.match(write(NEW_MIGRATION, alters('ALTER TABLE widgets ENABLE ROW LEVEL SECURITY, NO FORCE ROW LEVEL SECURITY;')), /manca FORCE/);
});

test('find -delete without a filter counts as rm -rf of its folder', () => {
  for (const command of ['find . -delete', 'find -delete', 'find . -type f -delete', 'find . -mindepth 1 -delete', 'find -L ~ -delete', 'find . -exec rm -rf {} +', 'cd src && find .. -delete']) assert.ok(bash(command), command);
  for (const command of ['find ../altro -delete', 'find -L ~/Documents -name x -delete', 'cd .. && find . -name x -delete']) {
    assert.equal(bash(command), null, command);
    assert.ok(asks(command), command);
  }
  for (const command of ['find . -name "*.pyc" -delete', 'find . -type d -empty -delete', 'find dist -delete', 'cd dist && find . -delete', 'find . -name node_modules -type d -prune -exec rm -rf {} +', 'find . -type f']) {
    assert.equal(bash(command), null, command);
    assert.equal(asks(command), null, command);
  }
});

test('a test about publishing is not a publication, and an upload with its flags first is one', () => {
  for (const command of [
    'npm test publish', 'pnpm test deprecate', 'yarn jest publish', 'pnpm vitest publish', 'cargo test publish', 'cargo run -- publish', 'nx test deploy', 'npx nx test deploy', 'deno test src/deploy/', './gradlew publishToMavenLocal', 'rsync -avn dist/ host:/x', 'bash -n scripts/deploy.sh', 'gh variable get X', "gh api graphql -f query='query { viewer { login } }'",
    'aws s3 cp --recursive s3://b/x .', 'aws s3 sync s3://b . --delete', "aws s3 cp --exclude '*' --include x s3://b/x .", 'docker run --name markdown -v /a:/b x', 'git grep -n -e --no-verify', 'git log -S --no-verify',
  ]) {
    assert.equal(asks(command), null, command);
    assert.equal(bash(command), null, command);
  }
  for (const command of [
    'aws s3 sync --delete dist s3://b', 'aws s3 cp --recursive dist s3://b', "aws s3 sync --exclude '*.map' dist s3://b", 'aws --profile p s3 cp a s3://b/a', 'aws s3 cp s3://a/x s3://b/x', 'cargo +nightly publish', 'cargo workspaces publish', 'pnpm changeset publish', 'nx run web:deploy', 'nx deploy web', 'make test deploy', './gradlew publishToMavenLocal publish',
    'rsync -av dist/ host:/x', 'bash -x scripts/deploy.sh', "gh api graphql -f query='mutation { x }'", 'docker compose -f a.yml down --volumes', 'docker system prune -a --volumes',
  ]) assert.match(asks(command) ?? '', /esplicito dell'utente/, command);
  assert.ok(bash('git push --no-verify'));
});

test('the merge question names the command that gives the PASS', () => {
  const reason = approvalReason({ tool_name: 'Bash', tool_input: { command: 'git merge x' } }, { root, mergeGap: () => ['s T2'] });
  assert.match(reason, /harness\/run verify <slug> <Tn>/);
  assert.doesNotMatch(reason, /subagent/);
});

test('the hook answers whatever arrives: null, a folder as target, a very long line', () => {
  const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), 'guard-hook.mjs');
  const project = mkdtempSync(path.join(os.tmpdir(), 'guard-odd-'));
  mkdirSync(path.join(project, 'src'));
  // From a file: with 300 KB in a pipe, macOS now and then does not tell spawnSync that it may write the
  // rest, and the two processes wait for each other.
  const answer = (input) => {
    const file = path.join(project, 'input.json');
    writeFileSync(file, typeof input === 'string' ? input : JSON.stringify(input));
    const stdin = openSync(file);
    try {
      return spawnSync('node', [hook], { stdio: [stdin, 'pipe', 'pipe'], encoding: 'utf8', cwd: project, timeout: 60_000, env: { ...process.env, CLAUDE_PROJECT_DIR: project } });
    } finally {
      closeSync(stdin);
    }
  };
  try {
    for (const input of ['null', '1', '[]', '{}', '']) {
      const { status, stdout } = answer(input);
      assert.deepEqual([status, stdout], [0, ''], input);
    }
    const ask = answer({ tool_name: 'Bash', tool_input: { command: 'echo hi > src; git push' } });
    assert.match(ask.stdout, /"ask"/, ask.stderr);
    for (const [file, content] of [
      ['eslint.config.js', 'a'.repeat(300_000)], ['eslint.config.js', 'a/'.repeat(150_000)], ['src/a.ts', 'postgres://a:'.repeat(50_000)], ['test/a.test.ts', 'x ? describe : describe.skip;'.repeat(20_000)], ['test/a.test.ts', 'x ? describe : describe.skip;\n'.repeat(20_000)],
      ['test/a.test.ts', 'it.skip('.repeat(50_000)], ['test/a.test.ts', "it('a', {".repeat(50_000)], ['test/a_test.go', '\tt.Skip("x")\n'.repeat(20_000)], ['tests/test_a.py', 'pytest.mark.skipif('.repeat(30_000)], ['package.json', 'npm test || true '.repeat(20_000)], ['test/a_test.go', '// ' + '\\"'.repeat(100_000) + ' t.Skip("x")'], ['test/a_test.go', 'x ' + '\\" '.repeat(80_000) + 't.Skip("x")'], ['a_test.cpp', 'if (ok) { GTEST_SKIP(); } '.repeat(12_000)], ['a_test.go', `${'/* '.repeat(100_000)}t.Skip("x")`],
    ]) {
      const from = Date.now();
      const { status, signal, error, stderr } = answer({ tool_name: 'Write', tool_input: { file_path: path.join(project, file), content } });
      // On one line, the cause first: doctor shows only the start.
      assert.equal(status, 0, `status=${status} signal=${signal} error=${error?.code} ms=${Date.now() - from} ${file} ${JSON.stringify(content.slice(0, 20))} ${JSON.stringify((stderr ?? '').slice(-300))}`);
      assert.ok(Date.now() - from < 10_000, `${Date.now() - from} ms ${file} ${JSON.stringify(content.slice(0, 20))}`);
    }
    for (const command of ['docker run ' + 'down '.repeat(20_000), 'aws s3 ' + 'cp '.repeat(50_000), "sed -i '" + 's/a'.repeat(50_000) + "' f"]) assert.equal(answer({ tool_name: 'Bash', tool_input: { command } }).status, 0, command.slice(0, 20));
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test('an option between the words of a command does not hide a publication', () => {
  for (const command of [
    'aws s3 --profile prod sync dist s3://b --delete', 'aws s3 --region us-east-1 cp a s3://b', 'aws s3 mv --validate-same-s3-paths s3://a/x s3://b/x', 'aws s3 cp --opzione-nuova a s3://b', 'aws s3 --profile prod rm s3://b/x',
    'docker --context build compose down -v', 'cargo --config test publish', 'npm --tag test publish', 'nx --configuration test deploy web', 'rsync -avz -f -node dist/ host:/x', 'rsync -aen dist/ host:/x',
  ]) assert.match(asks(command) ?? '', /esplicito dell'utente/, command);
  for (const command of ['aws s3 --profile prod sync s3://b dist', 'aws s3 --region us-east-1 cp s3://b/a .', 'aws s3 cp s3://b/x . --storage-class STANDARD', 'aws s3 --profile prod ls s3://b', 'npm --tag next test publish', 'cargo +nightly test publish']) assert.equal(asks(command), null, command);
});

test('a check in any part of the swallowed list, group or loop counts', () => {
  const script = (command) => write('package.json', `{"scripts":{"x":${JSON.stringify(command)}}}`);
  for (const command of [
    'jest --coverage; rm -rf coverage; true', 'jest; rm -rf coverage || true', 'sh -c "jest; echo x" || true', 'echo $(jest) || true', 'jest -- "a;b" || true', 'npm run test:e2e; docker compose down; true', '{ jest; } || true', '(jest; echo x) || true', 'for d in a b; do jest $d; done || true', 'while read f; do jest $f; done < list || true', 'if jest; then echo ok; fi || true', 'if jest; then echo ok; fi 2>/dev/null || true',
  ]) for (const [file, text] of [['Makefile', `x:\n\t${command}\n`], ['.github/workflows/ci.yml', `      - run: ${command}\n`]]) {
    assert.match(script(command) ?? '', /inghiottito/, command);
    assert.match(write(file, text) ?? '', /inghiottito/, command);
  }
  for (const command of ['rm -rf coverage; rm -f test.db; true', 'for f in test/*.tmp; do rm $f; done || true', 'if [ -d test/tmp ]; then rm -rf test/tmp; fi || true', '(rm -rf coverage; mkdir -p coverage) || true', 'kill $(cat test.pid) || true', 'rm -rf coverage || true; jest']) assert.equal(script(command), null, command);
  assert.equal(write('package.json', '{"scripts":{"test":"vitest run","clean":"rm -rf coverage; true"}}'), null, 'another script of the same line');
});

test('a runner is recognised in every script language and behind an object, not in data', () => {
  for (const [file, text] of [['tests/a.html', "it.only('a')"], ['tests/a.civet', "it.only('a')"], ['tests/a.ls', "it.only 'a'"], ['test/a.test.ts', "lab.suite.only('a')"], ['test/a.test.ts', 'suite.todo(name)']]) assert.match(write(file, text) ?? '', /disattivato/, text);
  for (const [file, text] of [['tests/fixtures/a.json', '{"a":"it.only(x)"}'], ['tests/lint.sh', "grep -rn 'it.only(' src"], ['test/a.test.ts', 'expect(req.context.skip).toBe(1)']]) assert.equal(write(file, text), null, text);
});

test('Pest chains and the other places where RSpec skips are seen', () => {
  for (const line of ["})->with('emails')->skip('flaky');", "})->group('x')->todo();", '})->throws(X::class)->skip();', "])->skip();", "})->with(range(1, count($x)))->skip();", "    ->group('x')->skip();", "it('a')->expect(1)->toBe(1)->skip();", '})->skip(fn () => true);']) assert.match(write('tests/ATest.php', `it('a', function () {\n${line}\n`) ?? '', /disattivato/, line);
  for (const line of ['$q->skip(10);', "$q->where('x', 1)->skip(10)->get();", "})->skip(fn () => PHP_OS === 'x');", '])->skip(10)->get();', '})->values()->skip($offset);']) assert.equal(write('tests/ATest.php', line), null, line);
  for (const line of ["it 'a' do |x| skip 'y' end", "RSpec.skip('x')", "RSpec.pending 'x' do", "  return skip 'x'", "it('a') { |x| skip 'y' }", '  self.skip("x")', '  skip REASON', '  skip %q(x)', "def test_a = skip('x')"]) assert.match(write('spec/a_spec.rb', line) ?? '', /disattivato/, line);
  for (const line of ["ENV['DB'] || skip('x')", 'orders.map { |o| o.skip(5) }', 'x = page.skip(3)', "return pending_orders"]) assert.equal(write('spec/a_spec.rb', line), null, line);
});

test('every find test that chooses files makes it a cleaning', () => {
  for (const command of ['find . -xtype l -delete', 'find . -type f -executable -delete', 'find . -type f ! -readable -delete', 'find . -cnewer x -delete', 'find . -Bmin +5 -delete', 'find . -type f -exec grep -q TODO {} \\; -delete', 'find . ! -type f -delete']) {
    assert.equal(bash(command), null, command);
    assert.equal(asks(command), null, command);
  }
  for (const command of ['find . -type f -delete', 'find . -maxdepth 3 -type f -exec rm {} +', 'find . -print -delete', 'find . -not -type d -delete']) assert.ok(bash(command), command);
});
