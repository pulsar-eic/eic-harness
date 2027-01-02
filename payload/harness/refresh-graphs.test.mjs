import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptSource = path.join(here, 'refresh-graphs.sh');

// A throwaway repository with stub graph binaries: the script under test derives its root
// from its own location, so a copy under a temp root refreshes that root only.
function withRepo(run) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'refresh-graphs-'));
  try {
    const calls = path.join(root, 'calls.log');
    const bin = path.join(root, 'stub-bin');
    mkdirSync(bin);
    writeStub(
      path.join(bin, 'graphify'),
      'echo "graphify $*" >> "$CALLS"\nmkdir -p graphify-out\nprintf \'{"nodes":[],"built_at_commit":"%s"}\\n\' "$(git rev-parse HEAD)" > graphify-out/graph.json\n',
    );
    writeStub(path.join(bin, 'code-review-graph'), 'echo "crg $*" >> "$CALLS"\n');
    const env = {
      ...process.env,
      // The copy under the temp root has no .tools: older macOS finds timeout only through the installer's link.
      PATH: `${path.join(here, '.tools/bin')}${path.delimiter}${process.env.PATH}`,
      CALLS: calls,
      HARNESS_GRAPHIFY_BIN: path.join(bin, 'graphify'),
      HARNESS_CRG_BIN: path.join(bin, 'code-review-graph'),
      HARNESS_GRAPH_REFRESH_FOREGROUND: '1',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    delete env.CLAUDECODE;
    delete env.HARNESS_GRAPH_REFRESH;
    const git = (args, extraEnv = {}) =>
      spawnSync(
        'git',
        ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args],
        {
          cwd: root,
          encoding: 'utf8',
          env: { ...env, ...extraEnv },
        },
      );
    git(['init', '-q']);
    git(['config', 'core.hooksPath', path.join(root, '.git', 'hooks')]);
    mkdirSync(path.join(root, 'harness'));
    const script = path.join(root, 'harness', 'refresh-graphs.sh');
    copyFileSync(scriptSource, script);
    for (const name of ['graph-state.mjs', 'source-files.mjs']) copyFileSync(path.join(here, name), path.join(root, 'harness', name));
    chmodSync(script, 0o755);
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
    git(['add', 'a.ts', 'harness']);
    git(['commit', '-qm', 'one']);
    const refresh = (args = [], options = {}) =>
      spawnSync(script, args, {
        cwd: root,
        encoding: 'utf8',
        env: { ...env, ...options.env },
        input: options.input,
      });
    const readCalls = () =>
      existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
    run({
      root,
      env,
      git,
      refresh,
      readCalls,
      head: () => git(['rev-parse', 'HEAD']).stdout.trim(),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeStub(file, body) {
  writeFileSync(file, `#!/bin/sh\n${body}`);
  chmodSync(file, 0o755);
}

test('refreshes both graphs at HEAD and records the code-review-graph commit', () => {
  withRepo(({ root, refresh, readCalls, head }) => {
    const result = refresh();

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readCalls(), ['graphify extract . --code-only', 'crg build']);
    const stamp = readFileSync(path.join(root, '.code-review-graph/harness-built-commit'), 'utf8');
    assert.equal(stamp.trim(), head());
  });
});

test('updates code-review-graph incrementally from the last built commit', () => {
  withRepo(({ root, git, refresh, readCalls, head }) => {
    refresh();
    const first = head();
    writeFileSync(path.join(root, 'b.ts'), 'export const b = 2;\n');
    git(['add', 'b.ts']);
    git(['commit', '-qm', 'two']);

    refresh();

    assert.deepEqual(readCalls().slice(2), [
      'graphify extract . --code-only',
      `crg update --base ${first} --skip-flows`,
    ]);
  });
});

test('does nothing when both graphs are already at HEAD', () => {
  withRepo(({ refresh, readCalls }) => {
    refresh();
    refresh();

    assert.equal(readCalls().length, 2);
  });
});

test('an installed git hook refreshes after a commit made outside Claude Code', () => {
  withRepo(({ root, git, refresh, readCalls }) => {
    assert.equal(refresh(['--install-hooks']).status, 0);
    writeFileSync(path.join(root, 'c.ts'), 'export const c = 3;\n');
    git(['add', 'c.ts']);
    git(['commit', '-qm', 'three']);

    assert.deepEqual(readCalls(), ['graphify extract . --code-only', 'crg build']);
  });
});

test('the git hook leaves commits made by Claude Code to the Claude hook', () => {
  withRepo(({ root, git, refresh, readCalls }) => {
    refresh(['--install-hooks']);
    writeFileSync(path.join(root, 'c.ts'), 'export const c = 3;\n');
    git(['add', 'c.ts']);
    git(['commit', '-qm', 'three'], { CLAUDECODE: '1' });

    assert.deepEqual(readCalls(), []);
  });
});

test('the Claude hook refreshes when the code changed, whatever the command', () => {
  withRepo(({ refresh, readCalls }) => {
    const hook = (command) =>
      refresh(['--claude-hook'], { input: JSON.stringify({ tool_input: { command } }) });

    hook("git add a.ts && git commit -q -m 'x'");
    assert.deepEqual(readCalls(), ['graphify extract . --code-only', 'crg build']);

    hook('git log --oneline -3 && git status --short');
    assert.equal(readCalls().length, 2);
  });
});

// `claude -w`: the hook runs from the main checkout (CLAUDE_PROJECT_DIR) but the commit happened
// in the worktree named by the hook's cwd, whose own graph must move, not the main one.
test('the Claude hook refreshes the graph of the worktree the command ran in', () => {
  withRepo(({ root, git, refresh, readCalls }) => {
    const worktree = path.join(root, '.claude/worktrees/feat');
    git(['worktree', 'add', '-q', worktree]);
    mkdirSync(path.join(worktree, 'graphify-out'));
    const input = JSON.stringify({ cwd: worktree, tool_input: { command: 'git commit -m x' } });

    const result = refresh(['--claude-hook'], { input });

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readCalls(), ['graphify extract . --code-only']);
    assert.ok(existsSync(path.join(worktree, 'graphify-out/graph.json')));
    assert.equal(existsSync(path.join(root, 'graphify-out/graph.json')), false);
  });
});

test('the commit gate is installed, and a pre-commit of the project stays', () => {
  withRepo(({ root, refresh }) => {
    const file = path.join(root, '.git/hooks/pre-commit');
    assert.equal(refresh(['--install-hooks']).status, 0);
    assert.match(readFileSync(file, 'utf8'), /exec node "\$root\/harness\/commit-gate\.mjs"/);
    writeFileSync(file, '#!/bin/sh\necho mine\n');
    const result = refresh(['--install-hooks']);
    assert.equal(result.status, 0);
    assert.match(result.stderr, /harness\/run commit-gate/);
    assert.equal(readFileSync(file, 'utf8'), '#!/bin/sh\necho mine\n');
  });
});

test('hooks of the project stay, the others are installed, and the line to add is printed', () => {
  withRepo(({ root, refresh }) => {
    const hook = (name) => path.join(root, '.git/hooks', name);
    writeFileSync(hook('post-commit'), '#!/bin/sh\necho mine\n');

    const result = refresh(['--install-hooks']);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /post-commit is yours.*harness\/refresh-graphs\.sh --git-hook/);
    assert.equal(readFileSync(hook('post-commit'), 'utf8'), '#!/bin/sh\necho mine\n');
    assert.match(readFileSync(hook('post-merge'), 'utf8'), /--git-hook/);

    // One of ours the user added a line to is theirs too; an untouched one is not mentioned.
    const own = `${readFileSync(hook('pre-commit'), 'utf8')}npm run lint\n`;
    writeFileSync(hook('pre-commit'), own);
    assert.doesNotMatch(refresh(['--install-hooks']).stderr, /pre-commit|post-merge/);
    assert.equal(readFileSync(hook('pre-commit'), 'utf8'), own);
  });
});

test('no hook is written in a core.hooksPath outside the project, one inside is used', () => {
  withRepo(({ root, git, refresh }) => {
    const outside = mkdtempSync(path.join(os.tmpdir(), 'global-hooks-'));
    try {
      git(['config', 'core.hooksPath', outside]);
      const result = refresh(['--install-hooks']);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stderr, /outside this project/);
      assert.deepEqual(readdirSync(outside), []);
      git(['config', 'core.hooksPath', '.githooks']);
      assert.equal(refresh(['--install-hooks']).status, 0);
      assert.equal(readdirSync(path.join(root, '.githooks')).length, 4);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test('a risk graph that cannot be updated, as after moving the folder, is built again', () => {
  withRepo(({ root, env, git, refresh, readCalls, head }) => {
    refresh();
    writeStub(env.HARNESS_CRG_BIN, 'echo "crg $1" >> "$CALLS"\n[ "$1" = build ]\n');
    writeFileSync(path.join(root, 'b.ts'), 'export const b = 2;\n');
    git(['add', 'b.ts']);
    git(['commit', '-qm', 'two']);
    refresh();
    assert.deepEqual(readCalls().filter((call) => call.startsWith('crg')), ['crg build', 'crg update', 'crg build']);
    assert.equal(readFileSync(path.join(root, '.code-review-graph/harness-built-commit'), 'utf8').trim(), head());
    assert.equal(existsSync(path.join(root, '.git/graph-refresh.failed.code-review-graph')), false);
  });
});

// A linked worktree refreshes only graphs of its own; a symlink to the main graph is never
// written through, and code-review-graph runs there only once diff-risk.sh created its
// directory (it stores absolute paths, so the main checkout's graph cannot be reused).
for (const [title, ownGraph, ownCrg, expected] of [
  ['a linked worktree with the main graph symlinked is skipped', false, false, []],
  [
    'a linked worktree with its own graph refreshes graphify only',
    true,
    false,
    ['graphify extract . --code-only'],
  ],
  [
    'a linked worktree with its own code-review-graph builds it, never through the main graphify',
    false,
    true,
    ['crg build'],
  ],
]) {
  test(title, () => {
    withRepo(({ root, env, git, readCalls }) => {
      const worktree = path.join(root, 'wt');
      git(['worktree', 'add', '-q', worktree]);
      mkdirSync(path.join(root, 'graphify-out'), { recursive: true });
      if (ownGraph) mkdirSync(path.join(worktree, 'graphify-out'));
      else symlinkSync(path.join(root, 'graphify-out'), path.join(worktree, 'graphify-out'));
      if (ownCrg) mkdirSync(path.join(worktree, '.code-review-graph'));

      const result = spawnSync(path.join(worktree, 'harness/refresh-graphs.sh'), [], {
        cwd: worktree,
        encoding: 'utf8',
        env,
      });

      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(readCalls(), expected);
      assert.equal(existsSync(path.join(root, 'graphify-out/graph.json')), false);
    });
  });
}

test('a refresh that finds the lock taken leaves a pending mark instead of running twice', () => {
  withRepo(({ root, env, refresh, readCalls }) => {
    const lock = path.join(root, '.git/graph-refresh.lock');
    const script = path.join(root, 'harness/refresh-graphs.sh');
    const holder = spawnSync('flock', [lock, script], { cwd: root, encoding: 'utf8', env });
    assert.equal(holder.status, 0, holder.stderr);

    // With the lock held by `flock`, the nested run must not refresh.
    assert.deepEqual(readCalls(), []);
    assert.ok(existsSync(path.join(root, '.git/graph-refresh.pending')));

    refresh();
    assert.deepEqual(readCalls(), ['graphify extract . --code-only', 'crg build']);
  });
});

test('background hook refreshes both graphs without the setsid utility', () => {
  withRepo(({ root, env, refresh, head }) => {
    writeStub(path.join(root, 'stub-bin', 'setsid'), 'exit 127\n');
    const result = refresh(['--git-hook'], {
      env: {
        PATH: path.join(root, 'stub-bin') + path.delimiter + env.PATH,
        HARNESS_GRAPH_REFRESH_FOREGROUND: '0',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const stamp = path.join(root, '.code-review-graph/harness-built-commit');
    // Long only when it fails: on a busy computer the refresh takes its time.
    const deadline = Date.now() + 60_000;
    const pause = new Int32Array(new SharedArrayBuffer(4));
    while (!existsSync(stamp) && Date.now() < deadline) Atomics.wait(pause, 0, 0, 50);
    assert.ok(existsSync(stamp), 'background refresh did not write the risk graph stamp');
    assert.equal(readFileSync(stamp, 'utf8').trim(), head());
    assert.equal(JSON.parse(readFileSync(path.join(root, 'graphify-out/graph.json'))).built_at_commit, head());
  });
});

// graphify refuses to write when dedup leaves fewer nodes than the saved graph. The refusal is
// permanent (the saved graph never changes), so every later commit paid for a full extract in vain.
// `published` is what the accepted retry really writes: the checkout may have changed in between.
const refusingGraphify = (from, to, published = to) =>
  'echo "graphify $*" >> "$CALLS"\n' +
  'case "$*" in *--allow-dedup-shrink*) ;; *)\n' +
  `  echo "[graphify extract] error: dedup merged 9 node(s); writing would shrink the graph from ${from} nodes to ${to} nodes. Refusing to overwrite x." >&2\n` +
  '  exit 1 ;;\nesac\n' +
  'mkdir -p graphify-out\necho new > graphify-out/manifest.json\n' +
  `printf '{"nodes":[${Array(published).fill(0)}],"built_at_commit":"%s"}\\n' "$(git rev-parse HEAD)" > graphify-out/graph.json\n`;

test('a small dedup shrink is accepted once and the graph reaches HEAD', () => {
  withRepo(({ root, refresh, readCalls, head }) => {
    mkdirSync(path.join(root, 'graphify-out'));
    writeFileSync(path.join(root, 'graphify-out/graph.json'), 'saved\n');
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 950));

    refresh();

    assert.deepEqual(readCalls().slice(0, 2), [
      'graphify extract . --code-only',
      'graphify extract . --code-only --allow-dedup-shrink',
    ]);
    assert.equal(JSON.parse(readFileSync(path.join(root, 'graphify-out/graph.json'))).built_at_commit, head());
    assert.equal(existsSync(path.join(root, '.git/graph-refresh.failed.graphify')), false);
  });
});

test('a large dedup shrink is refused and leaves a failure mark that the next success clears', () => {
  withRepo(({ root, refresh, readCalls }) => {
    const mark = path.join(root, '.git/graph-refresh.failed.graphify');
    mkdirSync(path.join(root, 'graphify-out'));
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 949));

    refresh();

    assert.equal(readCalls().filter((call) => call.startsWith('graphify')).length, 1);
    assert.equal(existsSync(path.join(root, 'graphify-out/graph.json')), false);
    assert.match(readFileSync(mark, 'utf8'), /would shrink the graph from 1000 nodes to 949/);

    writeFileSync(path.join(root, 'graphify-out/graph.json'), 'saved\n');
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 990));
    refresh();
    assert.equal(existsSync(mark), false);
  });
});

test('a retry that publishes fewer nodes than the limit is rolled back with its manifest', () => {
  withRepo(({ root, refresh, readCalls }) => {
    const out = path.join(root, 'graphify-out');
    const saved = '{"nodes":[],"built_at_commit":"0000000"}\n';
    mkdirSync(out);
    writeFileSync(path.join(out, 'graph.json'), saved);
    writeFileSync(path.join(out, 'manifest.json'), 'old\n');
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 990, 949));

    refresh();

    assert.equal(readCalls().filter((call) => call.startsWith('graphify')).length, 2);
    assert.equal(readFileSync(path.join(out, 'graph.json'), 'utf8'), saved);
    assert.equal(readFileSync(path.join(out, 'manifest.json'), 'utf8'), 'old\n');
    assert.match(readFileSync(path.join(root, '.git/graph-refresh.failed.graphify'), 'utf8'), /949/);
    assert.equal(existsSync(path.join(root, '.git/graph-refresh.backup')), false);
  });
});

test('an incomplete backup stops the retry before it can touch the saved graph', { skip: process.getuid() === 0 }, () => {
  withRepo(({ root, refresh, readCalls }) => {
    const out = path.join(root, 'graphify-out');
    mkdirSync(out);
    writeFileSync(path.join(out, 'graph.json'), 'saved\n');
    writeFileSync(path.join(out, 'manifest.json'), 'old\n');
    chmodSync(path.join(out, 'manifest.json'), 0o000);
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 990));

    refresh();

    assert.equal(readCalls().filter((call) => call.startsWith('graphify')).length, 1);
    assert.equal(readFileSync(path.join(out, 'graph.json'), 'utf8'), 'saved\n');
    assert.match(readFileSync(path.join(root, '.git/graph-refresh.failed.graphify'), 'utf8'), /backup/);
  });
});

test('without a saved graph there is nothing to restore, so the retry does not run', () => {
  withRepo(({ root, refresh, readCalls }) => {
    const out = path.join(root, 'graphify-out');
    mkdirSync(out);
    writeFileSync(path.join(out, 'manifest.json'), 'old\n');
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 990, 949));

    refresh();

    assert.equal(readCalls().filter((call) => call.startsWith('graphify')).length, 1);
    assert.equal(existsSync(path.join(out, 'graph.json')), false);
    assert.match(readFileSync(path.join(root, '.git/graph-refresh.failed.graphify'), 'utf8'), /backup/);
  });
});

test('a rollback removes the files the rejected attempt created', () => {
  withRepo(({ root, refresh }) => {
    const out = path.join(root, 'graphify-out');
    mkdirSync(path.join(out, 'cache'), { recursive: true });
    writeFileSync(path.join(out, 'graph.json'), 'saved\n');
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 990, 949));

    refresh();

    assert.equal(readFileSync(path.join(out, 'graph.json'), 'utf8'), 'saved\n');
    assert.equal(existsSync(path.join(out, 'manifest.json')), false);
    assert.ok(existsSync(path.join(out, 'cache')), 'directories are not part of the backup');
  });
});

test('a failed restore keeps the backup and the next refresh puts it back', { skip: process.getuid() === 0 }, () => {
  withRepo(({ root, refresh }) => {
    const graph = path.join(root, 'graphify-out/graph.json');
    const backup = path.join(root, '.git/graph-refresh.backup');
    mkdirSync(path.dirname(graph));
    writeFileSync(graph, 'saved\n');
    writeFileSync(path.join(root, 'graphify-out/.graphify_labels.json'), 'older\n');
    writeStub(
      path.join(root, 'stub-bin/graphify'),
      `${refusingGraphify(1000, 990, 949)}chmod 444 graphify-out/graph.json\n`,
    );

    refresh();
    assert.equal(readFileSync(path.join(backup, 'graph.json'), 'utf8'), 'saved\n');

    // Written by other tools between the failed restore and the next refresh: not ours to touch.
    const notes = path.join(root, 'graphify-out/notes.txt');
    const labels = path.join(root, 'graphify-out/.graphify_labels.json');
    writeFileSync(notes, 'mine\n');
    writeFileSync(labels, 'newer\n');

    // The unvalidated graph is stamped at HEAD: without the restore this refresh would skip it.
    chmodSync(graph, 0o644);
    writeStub(path.join(root, 'stub-bin/graphify'), 'exit 3\n');
    refresh();
    assert.equal(readFileSync(graph, 'utf8'), 'saved\n');
    assert.equal(existsSync(backup), false);
    assert.equal(existsSync(path.join(root, 'graphify-out/manifest.json')), false);
    assert.equal(readFileSync(notes, 'utf8'), 'mine\n');
    assert.equal(readFileSync(labels, 'utf8'), 'newer\n');
  });
});

test('the log keeps outcomes, not extraction progress', () => {
  withRepo(({ root, refresh }) => {
    writeStub(path.join(root, 'stub-bin/graphify'), 'echo "  AST extraction: 1/2 uncached files"\necho "boom"\nexit 3\n');

    refresh();

    const log = readFileSync(path.join(root, '.git/graph-refresh.log'), 'utf8');
    assert.match(log, /boom/);
    assert.doesNotMatch(log, /AST extraction/);
  });
});

const graphifyCalls = (readCalls) => readCalls().filter((call) => call.startsWith('graphify')).length;

test('every change of a code file refreshes graphify alone, once; other files do not', () => {
  withRepo(({ root, git, refresh, readCalls }) => {
    const edit = (name, text) => {
      writeFileSync(path.join(root, name), text);
      return refresh(['--claude-hook'], { input: JSON.stringify({ tool_name: 'Edit', cwd: root, tool_input: { file_path: path.join(root, name) } }) });
    };
    refresh();
    assert.equal(readCalls().length, 2);

    edit('a.ts', 'export const a = 22;\n');
    assert.deepEqual(readCalls().slice(2), ['graphify extract . --code-only']);
    edit('new.py', 'x = 1\n');
    assert.equal(readCalls().length, 4, 'a file Git does not track yet');
    edit('notes.md', '# notes\n');
    assert.equal(readCalls().length, 4, 'a document is not code');
    rmSync(path.join(root, 'new.py'));
    refresh(['--claude-hook'], { input: JSON.stringify({ tool_name: 'Bash', cwd: root, tool_input: { command: 'rm new.py' } }) });
    assert.equal(readCalls().length, 5, 'a deleted file');
    git(['checkout', '-q', '--', 'a.ts']);
    refresh(['--auto']);
    assert.equal(readCalls().length, 6, 'a change taken back');
  });
});

test('an edited file refreshes the graph of its own worktree, not the one of the session', () => {
  withRepo(({ root, git, refresh, readCalls }) => {
    const worktree = path.join(root, '.claude/worktrees/feat');
    git(['worktree', 'add', '-q', worktree]);
    mkdirSync(path.join(worktree, 'graphify-out'));
    writeFileSync(path.join(worktree, 'a.ts'), 'export const a = 5;\n');

    refresh(['--claude-hook'], { input: JSON.stringify({ cwd: root, tool_name: 'Edit', tool_input: { file_path: path.join(worktree, 'a.ts') } }) });

    assert.deepEqual(readCalls(), ['graphify extract . --code-only']);
    assert.ok(existsSync(path.join(worktree, 'graphify-out/graph.json')));
  });
});

test('a failure is not repeated on the same code, only by hand or after a change', () => {
  withRepo(({ root, refresh, readCalls }) => {
    writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 500));
    refresh(['--auto']);
    refresh(['--auto']);
    refresh(['--claude-hook'], { input: '{"tool_input":{"command":"ls"}}' });
    const waited = refresh(['--wait']);
    assert.equal(graphifyCalls(readCalls), 1);
    assert.match(waited.stdout, /grafo NON aggiornato .*would shrink the graph from 1000 nodes to 500/);

    refresh();
    assert.equal(graphifyCalls(readCalls), 2);
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 333;\n');
    refresh(['--auto']);
    assert.equal(graphifyCalls(readCalls), 3);
  });
});

test('a risk graph that failed at this HEAD is not rebuilt after every command', () => {
  withRepo(({ root, refresh, readCalls }) => {
    writeStub(path.join(root, 'stub-bin/code-review-graph'), 'echo "crg $*" >> "$CALLS"\nexit 1\n');
    refresh(['--auto']);
    refresh(['--auto']);
    assert.equal(readCalls().filter((call) => call.startsWith('crg')).length, 1);
  });
});

test('nodes of deleted files do not count as lost, nodes of files still there do', () => {
  for (const [file, accepted] of [['deleted.ts', true], ['a.ts', false]]) {
    withRepo(({ root, refresh }) => {
      const out = path.join(root, 'graphify-out');
      mkdirSync(out);
      const node = (source_file) => ({ source_file });
      const saved = JSON.stringify({ nodes: [...Array(900).fill(node('a.ts')), ...Array(100).fill(node(file))], built_at_commit: '0000000' });
      writeFileSync(path.join(out, 'graph.json'), saved);
      writeStub(path.join(root, 'stub-bin/graphify'), refusingGraphify(1000, 895));

      const { stdout } = refresh(['--wait']);

      assert.match(stdout, accepted ? /^grafo aggiornato a/ : /^grafo NON aggiornato/);
      assert.equal(readFileSync(path.join(out, 'graph.json'), 'utf8') === saved, !accepted);
    });
  }
});

test('--wait waits for a refresh already running instead of leaving a mark', () => {
  withRepo(({ root, env, readCalls }) => {
    const lock = path.join(root, '.git/graph-refresh.lock');
    const script = path.join(root, 'harness/refresh-graphs.sh');
    const run = spawnSync('sh', ['-c', `flock "${lock}" sleep 1 & sleep 0.3; "${script}" --wait; wait`], { cwd: root, encoding: 'utf8', env });
    assert.match(run.stdout, /^grafo aggiornato a/);
    assert.equal(readCalls().length, 2);
  });
});

test('a change made while --wait refreshes is not forgotten', () => {
  withRepo(({ root, refresh, readCalls }) => {
    const stub = path.join(root, 'stub-bin/graphify');
    const plain = readFileSync(stub, 'utf8').replace('#!/bin/sh\n', '');
    writeStub(stub, `${plain}[ -e .git/once ] || { touch .git/once .git/graph-refresh.pending; echo 'export const a = 4444;' > a.ts; }\n`);

    const { stdout } = refresh(['--wait']);

    assert.equal(graphifyCalls(readCalls), 2);
    assert.match(stdout, /^grafo aggiornato a/);
    assert.equal(existsSync(path.join(root, '.git/graph-refresh.pending')), false);
  });
});

test('a burst of edits in the background costs fewer refreshes than edits, and none is lost', () => {
  withRepo(({ root, refresh, readCalls }) => {
    refresh();
    const before = graphifyCalls(readCalls);
    const input = JSON.stringify({ tool_name: 'Edit', cwd: root, tool_input: { file_path: path.join(root, 'a.ts') } });
    for (let i = 0; i < 8; i++) {
      writeFileSync(path.join(root, 'a.ts'), `export const a = ${10 ** i};\n`);
      refresh(['--claude-hook'], { input, env: { HARNESS_GRAPH_REFRESH_FOREGROUND: '0', HARNESS_GRAPH_SETTLE_SECONDS: '2' } });
    }
    // The state on disk is the proof that the last edit was indexed: no fixed pause to guess.
    const now = () => spawnSync(process.execPath, [path.join(here, 'graph-state.mjs'), 'state', root], { encoding: 'utf8' }).stdout;
    const indexed = () => readFileSync(path.join(root, '.git/graph-refresh.state'), 'utf8') === now();
    const idle = () => !existsSync(path.join(root, '.git/graph-refresh.pending')) && spawnSync('flock', ['-n', path.join(root, '.git/graph-refresh.lock'), 'true']).status === 0;
    const deadline = Date.now() + 30000;
    while (!(indexed() && idle()) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    assert.ok(indexed(), 'the last edit is not in the graph');
    const spent = graphifyCalls(readCalls) - before;
    assert.ok(spent >= 1 && spent < 8, `${spent} refreshes for 8 edits`);
  });
});
