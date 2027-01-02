import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { guides } from './web.mjs';

const harnessDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(harnessDir, '..');
const mcpConfig = JSON.parse(readFileSync(path.join(repoRoot, '.mcp.json'), 'utf8'));
const memoryTools = [
  'mem_current_project',
  'mem_context',
  'mem_search',
  'mem_save',
  'mem_session_summary',
];
const gentleCommand = path.join(repoRoot, 'harness/.tools/bin/gentle-ai');

// Since v2.2 Gentle-AI turns receipt-driven review on by default: a second judge. The off
// switch is clone-local state, so every machine must prove it (review mode disable --scope clone).
test('Gentle-AI receipt-driven review is off for this clone', () => {
  const status = spawnSync(gentleCommand, ['review', 'mode', 'status', '--cwd', repoRoot], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, /^receipt-driven development: off\b/m);
});

test('Gentle custom resolves only the requested project components', () => {
  const version = spawnSync(gentleCommand, ['version'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout, 'gentle-ai 5.3.1\n');

  const dryRun = spawnSync(
    gentleCommand,
    [
      'install',
      '--scope',
      'workspace',
      '--agents',
      'claude-code,codex',
      '--components',
      'engram,context7,permissions',
      '--preset',
      'custom',
      '--dry-run',
    ],
    { cwd: repoRoot, encoding: 'utf8' },
  );

  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /^Preset: custom$/m);
  assert.match(dryRun.stdout, /^Components order: context7,engram,permissions$/m);
  assert.doesNotMatch(dryRun.stdout, /^Components order: .*\b(?:persona|sdd|rdd|gga)\b/m);
});

// A server the project already had under the same name is its own: these probes are about ours.
const theirs = (name, mark) => !JSON.stringify(mcpConfig.mcpServers?.[name] ?? mark).includes(mark) && `${name} e' del progetto`;

test(
  'Engram direct MCP exposes and executes the local five-tool profile',
  { timeout: 30_000, skip: theirs('engram', 'harness/.tools/bin/engram') },
  async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'harness-engram-'));
    try {
      await withMcpServer(
        getServerConfig('engram'),
        { ENGRAM_CLOUD_AUTOSYNC: '0', ENGRAM_DATA_DIR: dataDir },
        async (client) => {
          const listed = await client.request('tools/list', {});
          assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [...memoryTools].sort());

          // Engram 3 answers reads on a project absent from the store with `unknown_project`,
          // so the empty smoke store gets its first observation before the reads.
          const calls = [
            ['mem_current_project', {}],
            [
              'mem_save',
              {
                title: 'T2 runtime smoke',
                type: 'config',
                capture_prompt: false,
                content: '**What**: Verified the isolated Engram MCP runtime.',
              },
            ],
            ['mem_context', {}],
            ['mem_search', { query: 'harness T2 runtime smoke' }],
            [
              'mem_session_summary',
              {
                content:
                  '## Goal\nVerify isolated Engram MCP.\n\n## Completed\nAll five tools responded.',
              },
            ],
          ];

          for (const [name, args] of calls) {
            const result = await client.request('tools/call', { name, arguments: args });
            assert.notEqual(result.isError, true, `${name} returned an MCP error`);
          }
        },
      );
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  },
);

test('Context7 direct MCP starts from the pinned package', { timeout: 120_000, skip: theirs('context7', '--package=@upstash/context7-mcp@') }, async () => {
  await withMcpServer(getServerConfig('context7'), {}, async (client) => {
    const listed = await client.request('tools/list', {});
    assert.deepEqual(
      listed.tools.map((tool) => tool.name),
      ['resolve-library-id', 'query-docs'],
    );
  });
});

// Advice, never a gate: where they are missing doctor warns, and only a full installation has to prove them.
const noGuides = (Number(process.versions.node.split('.')[0]) < 22 && 'the web guides need Node.js 22') || (!guides(repoRoot) && 'web guides not installed in this clone');
test('the web guides answer in English from the pinned package', { timeout: 60_000, skip: noGuides }, () => {
  const web = (...args) => spawnSync(path.join(harnessDir, 'run'), ['web', ...args], { cwd: repoRoot, encoding: 'utf8' });
  const found = web('search', 'sortable table');
  assert.equal(found.status, 0, found.stderr);
  assert.match(found.stdout, /^sortable-table — /);
  const guide = web('retrieve', 'sortable-table');
  assert.equal(guide.status, 0, guide.stderr);
  assert.match(guide.stdout, /aria-sort|Saved \.harness-look/);
  assert.equal(web('search', 'tabella ordinabile').status, 2);
});

test('Graphify queries the repository directly', { timeout: 30_000 }, () => {
  const result = spawnSync('graphify', ['explain', 'harness/doctor.mjs'], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 25_000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Source:\s+harness\/doctor\.mjs/);
});

test('Graphify warns when the graph predates the code', { timeout: 30_000 }, () => {
  const graphDir = mkdtempSync(path.join(os.tmpdir(), 'graphify-graph-'));
  try {
    const graph = path.join(graphDir, 'graph.json');
    writeFileSync(graph, '{\n  "nodes": [],\n  "built_at_commit": "deadbeef"\n}\n');
    const result = spawnSync('graphify', ['explain', 'harness/doctor.mjs'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, GRAPHIFY_GRAPH: graph },
      timeout: 25_000,
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /grafo costruito su deadbeef/);
    assert.match(result.stderr, /graphify extract \. --code-only/);
  } finally {
    rmSync(graphDir, { recursive: true, force: true });
  }
});

test('Graphify warns about untracked code newer than the graph', { timeout: 30_000 }, () => {
  // A throwaway repo keeps the real working tree untouched: the wrapper derives
  // its root from its own location, so a copy under a temp root checks that root.
  const root = mkdtempSync(path.join(os.tmpdir(), 'graphify-untracked-'));
  try {
    const git = (...args) =>
      spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: root,
        encoding: 'utf8',
      });
    mkdirSync(path.join(root, 'scripts'));
    copyFileSync(path.join(repoRoot, 'scripts/graphify'), path.join(root, 'scripts/graphify'));
    writeFileSync(path.join(root, 'old.ts'), 'export const oldValue = 1;\n');
    git('init', '-q');
    git('add', 'old.ts');
    git(
      '-c',
      'user.name=probe',
      '-c',
      'user.email=probe@example.invalid',
      'commit',
      '-qm',
      'probe',
    );
    const head = git('rev-parse', 'HEAD').stdout.trim();
    mkdirSync(path.join(root, 'graphify-out'));
    const graph = path.join(root, 'graphify-out/graph.json');
    writeFileSync(graph, `{\n  "nodes": [],\n  "built_at_commit": "${head}"\n}\n`);
    utimesSync(graph, new Date(2000, 0, 1), new Date(2000, 0, 1));
    writeFileSync(path.join(root, 'new-module.ts'), 'export const newValue = 2;\n');

    const result = spawnSync(path.join(root, 'scripts/graphify'), ['explain', 'newValue'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 25_000,
    });

    assert.match(result.stderr, /1 file di codice cambiati/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a graph built after an edit or a deletion is not called stale', { timeout: 30_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'graphify-current-'));
  try {
    const git = (...args) =>
      spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args], { cwd: root, encoding: 'utf8' });
    mkdirSync(path.join(root, 'scripts'));
    copyFileSync(path.join(repoRoot, 'scripts/graphify'), path.join(root, 'scripts/graphify'));
    const files = ['perché "no".ts', 'è via.ts', 'resta.ts'];
    for (const file of files) writeFileSync(path.join(root, file), 'export const a = 1;\n');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'probe');
    writeFileSync(path.join(root, files[0]), 'export const a = 2;\n');
    rmSync(path.join(root, files[1]));
    mkdirSync(path.join(root, 'graphify-out'));
    const graph = path.join(root, 'graphify-out/graph.json');
    const warning = (names, date) => {
      // Graphify may write a name with escapes.
      const nodes = JSON.stringify(names.map((name) => ({ id: name, source_file: name }))).replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
      writeFileSync(graph, `{"nodes":${nodes},"built_at_commit": "${git('rev-parse', 'HEAD').stdout.trim()}"}`);
      utimesSync(graph, date, date);
      return spawnSync(path.join(root, 'scripts/graphify'), ['explain', 'a'], { cwd: root, encoding: 'utf8', timeout: 25_000 }).stderr;
    };
    const later = new Date(Date.now() + 60_000);
    assert.doesNotMatch(warning([files[0], files[2]], later), /cambiati/);
    assert.match(warning(files, later), /1 file di codice cambiati/, 'it still answers with a deleted file');
    assert.match(warning(files, new Date(2000, 0, 1)), /2 file di codice cambiati/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('code-review-graph is pinned for the graph refresh', () => {
  const result = spawnSync(
    path.join(repoRoot, 'harness/.tools/bin/code-review-graph'),
    ['--version'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
    },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'code-review-graph 2.4.0.1');
});

test('git hooks refresh both graphs after commit, merge and branch checkout', () => {
  const hooks = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'hooks'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).stdout.trim();
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repoRoot, encoding: 'utf8' }).stdout.trim();
  // A global core.hooksPath, or a hook the project already had, is the user's: doctor says what to add.
  if ([repoRoot, common].every((dir) => path.relative(realpathSync(dir), existsSync(hooks) ? realpathSync(hooks) : hooks).startsWith('..'))) return;
  for (const name of ['post-commit', 'post-merge', 'post-checkout']) {
    const file = path.join(hooks, name);
    if (existsSync(file) && !readFileSync(file, 'utf8').includes('installed by harness/refresh-graphs.sh')) continue;
    assert.ok(
      existsSync(file),
      `${file} is missing: run harness/refresh-graphs.sh --install-hooks`,
    );
    accessSync(file, constants.X_OK);
    assert.match(readFileSync(file, 'utf8'), /refresh-graphs\.sh"? --git-hook/);
  }
});

test('Graphify explains a file without writing the uv cache', { timeout: 30_000 }, () => {
  // Inside the Claude Code sandbox the uv cache is read-only and uvx exits 2.
  // An unusable cache here proves agents reach the pinned install instead.
  const result = spawnSync('graphify', ['explain', 'harness/doctor.mjs'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, UV_CACHE_DIR: '/proc/harness-no-uv-cache' },
    timeout: 25_000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Source:\s+harness\/doctor\.mjs/);
});

function getServerConfig(name) {
  const server = mcpConfig.mcpServers?.[name];
  assert.ok(server, `.mcp.json does not define ${name}`);
  return server;
}

async function withMcpServer(config, environment, run) {
  const child = spawn(config.command, config.args, {
    cwd: repoRoot,
    env: { ...process.env, ...environment },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let nextId = 1;
  let stdoutBuffer = '';
  let stderr = '';

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk;
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(JSON.stringify(message.error)));
      else request.resolve(message.result);
    }
  });

  const exitError = new Promise((_, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (pending.size === 0) return;
      reject(
        new Error(
          `MCP server exited before replying (code=${code}, signal=${signal}): ${stderr.trim()}`,
        ),
      );
    });
  });

  const client = {
    notify(method, params) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    },
    request(method, params) {
      const id = nextId++;
      const response = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MCP request timed out: ${method}; stderr: ${stderr.trim()}`));
        }, 20_000);
        pending.set(id, { resolve, reject, timer });
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return Promise.race([response, exitError]);
    },
  };

  try {
    await client.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'harness-smoke', version: '1.0.0' },
    });
    client.notify('notifications/initialized', {});
    await run(client);
  } finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    child.kill('SIGTERM');
  }
}
