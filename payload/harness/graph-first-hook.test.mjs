import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SOURCE } from './source-files.mjs';

const hookPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'graph-first-hook.mjs');

function withStateDir(run) {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'graph-first-hook-'));
  try {
    run((input) => {
      const result = spawnSync(process.execPath, [hookPath], {
        input: JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', ...input }),
        encoding: 'utf8',
        env: { ...process.env, HARNESS_GRAPH_FIRST_STATE_DIR: stateDir },
      });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim() === '' ? null : JSON.parse(result.stdout);
    });
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
}

const decision = (output) => output?.hookSpecificOutput?.permissionDecision ?? 'allow';
const subagent = { agent_id: 'a1', agent_type: 'Explore' };

test('gates the main session too, under its own key', () => {
  withStateDir((hook) => {
    const grep = { tool_name: 'Grep', tool_input: { pattern: 'Briefing' } };
    assert.equal(decision(hook(grep)), 'deny');
    hook({ tool_name: 'Bash', tool_input: { command: 'graphify explain "BriefingService"' } });
    assert.equal(decision(hook(grep)), 'allow');
    assert.equal(
      decision(hook({ ...subagent, tool_name: 'Grep', tool_input: { pattern: 'x' } })),
      'deny',
    );
  });
});

test('keeps denying code search until the subagent consults a graph', () => {
  withStateDir((hook) => {
    const grep = { ...subagent, tool_name: 'Grep', tool_input: { pattern: 'BriefingService' } };
    const first = hook(grep);
    assert.equal(decision(first), 'deny');
    assert.match(first.hookSpecificOutput.permissionDecisionReason, /graphify explain/);
    assert.equal(decision(hook(grep)), 'deny');
    hook({ ...subagent, tool_name: 'Bash', tool_input: { command: 'graphify explain X' } });
    assert.equal(decision(hook(grep)), 'allow');
  });
});

test('opens the gate after three denials for a subagent without graph tools', () => {
  withStateDir((hook) => {
    const grep = { ...subagent, tool_name: 'Grep', tool_input: { pattern: 'x' } };
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      assert.equal(decision(hook(grep)), 'deny', `attempt ${attempt}`);
    }
    assert.equal(decision(hook(grep)), 'allow');
  });
});

test('allows code search after the subagent consulted a graph', () => {
  withStateDir((hook) => {
    const graph = {
      ...subagent,
      tool_name: 'Bash',
      tool_input: { command: 'graphify explain "BriefingService"' },
    };
    assert.equal(decision(hook(graph)), 'allow');
    const read = {
      ...subagent,
      tool_name: 'Read',
      tool_input: {
        file_path: '/repo/apps/api/src/modules/dashboard/briefing.service.ts',
      },
    };
    assert.equal(decision(hook(read)), 'allow');
  });
});

test('does not count another code graph as consulting Graphify', () => {
  withStateDir((hook) => {
    hook({ ...subagent, tool_name: 'Bash', tool_input: { command: 'code-review-graph status' } });
    assert.equal(
      decision(hook({ ...subagent, tool_name: 'Glob', tool_input: { pattern: '**/*.tsx' } })),
      'deny',
    );
  });
});

test('does not gate reading tickets, docs or config', () => {
  withStateDir((hook) => {
    for (const filePath of ['/repo/docs/slices/x/TICKETS.md', '/repo/package.json']) {
      const read = { ...subagent, tool_name: 'Read', tool_input: { file_path: filePath } };
      assert.equal(decision(hook(read)), 'allow', filePath);
    }
    const status = {
      ...subagent,
      tool_name: 'Bash',
      tool_input: { command: 'git status --short' },
    };
    assert.equal(decision(hook(status)), 'allow');
  });
});

test('gates shell search and shell reads of source files', () => {
  for (const command of [
    'rg -n "ScopedAccessGuard" apps/api/src',
    'cd apps/web && grep -rn useWorkZones src',
    "sed -n '1,80p' apps/web/src/features/site-planning/hooks/useWorkZones.ts",
  ]) {
    withStateDir((hook) => {
      const bash = { ...subagent, tool_name: 'Bash', tool_input: { command } };
      assert.equal(decision(hook(bash)), 'deny', command);
    });
  }
});

test('does not gate grep used as a filter on command output', () => {
  withStateDir((hook) => {
    for (const command of [
      'node --test harness/validate.test.mjs 2>&1 | grep -E "^not ok|^# (pass|fail)"',
      'git log --oneline | head -5',
      'harness/run mcp:check | tail -3',
    ]) {
      const bash = { ...subagent, tool_name: 'Bash', tool_input: { command } };
      assert.equal(decision(hook(bash)), 'allow', command);
    }
  });
});

test('documents and configuration are free, code in the same command is not', () => {
  const free = [
    "cd /home/u/x; ls; cat package.json | head -70; docker ps --format '{{.Names}}|{{.Status}}'; ss -ltn | head -20",
    'grep -n "\\"test\\"\\|lint" package.json',
    'grep -rn --include="*.md" deploy .',
    'rg -n -g "*.yml" port .',
    'grep -A 3 -e DATABASE .env.example docker-compose.yml',
    'find docs -type f',
    "find . -maxdepth 2 -name '*.json' -o -name '*.md'",
    "find docs -name '*.md' | xargs grep -n find",
    "cat > note.md <<'X'\nfind the owner\ngrep -rn foo src\nX",
  ];
  const gated = [
    'grep -n x package.json src/a.ts',
    'grep -n package.json src',
    'grep -rn "a|b" src',
    'grep -rn foo .',
    "find . -name '*.md' -o -name '*.ts'",
    "find . ! -name '*.md'",
    "find . -name '*.md' -exec cat src/a.ts ;",
    "rg -g '!*.md' foo",
    'cat package.json; cat src/a.ts',
    'cat < src/a.ts',
    'grep x docs/a.md; grep -rn foo src',
    "bash <<'X'\ngrep -rn foo src\nX",
    'git grep foo',
  ];
  for (const [commands, expected] of [[free, 'allow'], [gated, 'deny']])
    for (const command of commands) withStateDir((hook) => assert.equal(decision(hook({ tool_name: 'Bash', tool_input: { command } })), expected, command));
  const tools = [
    ['Grep', { pattern: 'x', path: '/repo/docs/harness' }, 'allow'],
    ['Grep', { pattern: 'x', glob: '*.md' }, 'allow'],
    ['Glob', { pattern: 'docs/**/*.md' }, 'allow'],
    ['Grep', { pattern: 'package.json' }, 'deny'],
    ['Grep', { pattern: 'x', path: '/repo/apps/web/src/docs' }, 'deny'],
    ['Glob', { pattern: 'docs/**/*.ts' }, 'deny'],
  ];
  for (const [tool_name, tool_input, expected] of tools) withStateDir((hook) => assert.equal(decision(hook({ cwd: '/repo', tool_name, tool_input })), expected, JSON.stringify(tool_input)));
});

test('gates a search launched later in a pipeline', () => {
  for (const command of [
    "git ls-files '*.ts' | xargs rg tenant_id",
    'ls apps | grep -rn tenant_id apps/api/src',
  ]) {
    withStateDir((hook) => {
      const bash = { ...subagent, tool_name: 'Bash', tool_input: { command } };
      assert.equal(decision(hook(bash)), 'deny', command);
    });
  }
});

test('gates every language Graphify reads, and only a real query opens the gate', () => {
  for (const file of ['a.go', 'a.rs', 'a.java', 'a.kt', 'a.vue', 'a.dart', 'a.cs', 'a.php', 'a.swift', 'a.ex', 'a.cpp']) {
    withStateDir((hook) => {
      assert.equal(decision(hook({ tool_name: 'Read', tool_input: { file_path: `/repo/${file}` } })), 'deny', file);
      assert.equal(decision(hook({ tool_name: 'Bash', tool_input: { command: `cat src/${file}` } })), 'deny', file);
    });
  }
  const grep = { tool_name: 'Grep', tool_input: { pattern: 'x' } };
  for (const [command, expected] of [['echo graphify', 'deny'], ['echo graphify explain X', 'deny'], ['graphify --help', 'deny'], ['graphify explain X', 'allow'], ['cd api && scripts/graphify affected X --depth 1 | head', 'allow'], ['bash scripts/graphify query X', 'allow'], ['harness/run locate "sort folder"', 'allow'], ['node harness/locate.mjs sort', 'allow'], ['harness/run locate', 'deny'], ['echo harness/run locate x', 'deny'], ['harness/run doctor', 'deny']]) {
    withStateDir((hook) => {
      hook({ tool_name: 'Bash', tool_input: { command } });
      assert.equal(decision(hook(grep)), expected, command);
    });
  }
  withStateDir((hook) => {
    for (const command of ['cat package.json', 'cat a.css', 'head -3 notes.md', 'cat config.yaml']) assert.equal(decision(hook({ tool_name: 'Bash', tool_input: { command } })), 'allow', command);
  });
});

test('the stale-graph warning watches every language this hook gates', () => {
  const wrapper = readFileSync(new URL('../scripts/graphify', import.meta.url), 'utf8');
  const gated = new RegExp(`^${SOURCE}$`);
  const watched = [.../CODE_PATHSPEC=\(([^)]+)\)/.exec(wrapper)[1].matchAll(/\*\.(\w+)/g)].map(([, ext]) => ext);
  assert.deepEqual(watched.filter((ext) => !gated.test(ext)), []);
  for (const ext of ['ts', 'go', 'rs', 'java', 'kt', 'vue', 'dart', 'cs', 'php', 'swift', 'ex', 'cpp', 'rb', 'svelte', 'sql', 'py']) assert.ok(watched.includes(ext), ext);
});

test('keeps state per subagent', () => {
  withStateDir((hook) => {
    hook({ ...subagent, tool_name: 'Bash', tool_input: { command: 'graphify affected X' } });
    const other = {
      agent_id: 'a2',
      agent_type: 'general-purpose',
      tool_name: 'Grep',
      tool_input: {},
    };
    assert.equal(decision(hook(other)), 'deny');
  });
});

test('fails open on unreadable input', () => {
  const result = spawnSync(process.execPath, [hookPath], { input: 'not json', encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

test('documents are free however the search names them', () => {
  const cwd = '/repo';
  const bash = (command) => ['Bash', { command }];
  const free = [
    ['Grep', { pattern: 'x', glob: '*.{json,yaml}' }], ['Grep', { pattern: 'x', glob: '**/*.{md,mdx}' }], ['Grep', { pattern: 'x', type: 'md' }], ['Grep', { pattern: 'x', type: 'json' }], ['Glob', { pattern: 'docs/**/*.{md,txt}' }], ['Glob', { pattern: '.github/**/*' }], ['Grep', { pattern: 'x', path: '/repo/.gitignore' }],
    ...['rg -t md foo', 'rg -tyaml foo', 'rg --type=json foo', 'rg --files docs', 'grep -rn foo /repo/docs', "grep -rn foo --include '*.md' .", "grep -rn foo --include='*.{md,json}' .", 'grep foo .gitignore', 'grep -n module go.mod', 'grep foo ../README.md', 'grep foo styles.css', 'grep -rn foo .github', "grep foo 'docs/note finali'", 'grep -rn foo docs --exclude-dir node_modules',
      "rg foo -g '*.md' -g '!x.md'", "find . -name package.json -not -path '*/node_modules/*'", "find . -name '*.md' ! -path './x/*'", "sed 's/index.js/main.js/' README.md", "sed -i '' 's#src/a.ts#src/b.ts#' README.md", "awk '/a.ts/' note.md"].map(bash),
  ];
  const gated = [
    ['Grep', { pattern: 'x', glob: '*.{ts,md}' }], ['Grep', { pattern: 'x', type: 'ts' }], ['Glob', { pattern: 'docs/*.{ts,md}' }], ['Glob', { pattern: '**/*' }],
    ...['rg -t ts foo', 'rg -t md -t ts foo', 'rg --files', 'rg --files src', 'grep -rn foo /repo/src', 'grep -rn foo docs/../src', "grep -rn foo --include '*.ts' .", "rg -g '!*.md' foo", "find . -not -name '*.md'", "find . -not -path './x/*'", "find src -name '*.ts' -not -path '*.md'", "sed -n '1,20p' src/a.ts", 'sed -n -e 5p src/a.ts', "awk '{print}' src/a.ts", "sed -n '1p' < src/a.ts", 'sed -f x.sed src/a.ts'].map(bash),
  ];
  for (const [calls, expected] of [[free, 'allow'], [gated, 'deny']])
    for (const [tool_name, tool_input] of calls) withStateDir((hook) => assert.equal(decision(hook({ cwd, tool_name, tool_input })), expected, JSON.stringify(tool_input)));
});
