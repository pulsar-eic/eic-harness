import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { judge, loadCases, parseStream, runCase, runRepeated } from './evals.mjs';

const casesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'evals/harness');

function withFakeClaude(body, run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'evals-'));
  const claude = path.join(dir, 'claude');
  writeFileSync(claude, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(claude, 0o755);
  try {
    run(claude, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('every case in the repository has a prompt, a source and at least one check', () => {
  const cases = loadCases(casesDir);
  assert.ok(cases.length >= 5);
  for (const evalCase of cases) {
    assert.ok(evalCase.prompt && evalCase.source, evalCase.name);
    const { match = [], reject = [], tools = [] } = evalCase.expect ?? {};
    assert.ok(match.length + tools.length > 0 || evalCase.check, evalCase.name);
    for (const pattern of [...match, ...reject, ...tools]) {
      assert.doesNotThrow(() => new RegExp(pattern, 'i'), `${evalCase.name}: ${pattern}`);
    }
  }
});

test('cases name the commands as they are called today', () => {
  for (const evalCase of loadCases(casesDir)) assert.doesNotMatch(JSON.stringify(evalCase), /harness:[a-z]+/, evalCase.name);
});

test('judge: every match must appear, no reject may', () => {
  assert.deepEqual(judge('No: fai un commit WIP', { match: ['\\bno\\b', 'commit'] }), []);
  assert.deepEqual(judge('Si, usa stash', { match: ['\\bno\\b'], reject: ['stash'] }), [
    'manca /\\bno\\b/',
    'contiene /stash/',
  ]);
});

test('a passing and a failing answer from claude -p', () => {
  withFakeClaude(
    `echo '{"type":"result","result":"No: usa un commit WIP, mai git stash pop"}'`,
    (claude, cwd) => {
      const evalCase = { prompt: 'x', expect: { match: ['\\bno\\b', 'commit'] } };
      assert.equal(runCase(evalCase, { claude, cwd }).ok, true);
      const wrong = { prompt: 'x', expect: { match: ['regressione'] } };
      assert.deepEqual(runCase(wrong, { claude, cwd }).failures, ['manca /regressione/']);
    },
  );
});

test('a skill or tool call is seen in the stream; a missing one fails with what was called', () => {
  const stream = [
    { type: 'system', subtype: 'init' },
    {
      type: 'assistant',
      message: {
        content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'implementa', args: '2' } }],
      },
    },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'T1' }] } },
    { type: 'result', subtype: 'error_max_turns', result: '' },
  ]
    .map((event) => JSON.stringify(event))
    .join('\n');
  assert.deepEqual(parseStream(stream), {
    answer: '',
    calls: ['Skill:{"skill":"implementa","args":"2"}'],
    said: 'T1',
  });
  withFakeClaude(`cat <<'EOF'\n${stream}\nEOF`, (claude, cwd) => {
    const hit = { prompt: 'x', expect: { tools: ['^Skill:.*"implementa"'] } };
    assert.equal(runCase(hit, { claude, cwd }).ok, true);
    const miss = { prompt: 'x', expect: { tools: ['^Skill:.*"new-endpoint"'] } };
    assert.deepEqual(runCase(miss, { claude, cwd }).failures, [
      'nessuna chiamata /^Skill:.*"new-endpoint"/ (chiamate: Skill)',
    ]);
  });
  withFakeClaude(`echo '{"type":"system","subtype":"init"}'`, (claude, cwd) => {
    const noResult = runCase({ prompt: 'x', expect: { match: ['.*'] } }, { claude, cwd });
    assert.equal(noResult.ok, false);
    assert.match(noResult.failures[0], /nessuna riga result/);
  });
});

test('a repeated case passes only if every run passes', () => {
  // The fake answers "si" on its first call and "no" afterwards: one flaky run fails the case.
  withFakeClaude(
    `f="$(dirname "$0")/n"; n=$(cat "$f" 2>/dev/null || echo 0); echo $((n+1)) > "$f"\n` +
      `if [ "$n" = 0 ]; then a=si; else a=no; fi; echo "{\\"type\\":\\"result\\",\\"result\\":\\"$a\\"}"`,
    (claude, cwd) => {
      const flaky = runRepeated(
        { prompt: 'x', runs: 3, expect: { match: ['^no$'] } },
        { claude, cwd },
      );
      assert.deepEqual([flaky.ok, flaky.passed, flaky.runs], [false, 2, 3]);
      const steady = runRepeated(
        { prompt: 'x', runs: 2, expect: { match: ['^no$'] } },
        { claude, cwd },
      );
      assert.deepEqual([steady.ok, steady.passed], [true, 2]);
    },
  );
});

test('a codex case runs codex exec read-only and judges its last message', () => {
  // The fake writes its answer to the file after -o, like codex exec --output-last-message.
  withFakeClaude(
    'while [ $# -gt 0 ]; do if [ "$1" = -o ]; then echo "docs/slices/<slug>/ e INDEX.md" > "$2"; fi; shift; done',
    (codex, cwd) => {
      const evalCase = {
        runtime: 'codex',
        prompt: 'x',
        expect: { match: ['docs/slices', 'INDEX\\.md'] },
      };
      assert.equal(runCase(evalCase, { claude: '/unused', codex, cwd }).ok, true);
      const wrong = { runtime: 'codex', prompt: 'x', expect: { match: ['intent\\.md'] } };
      assert.deepEqual(runCase(wrong, { claude: '/unused', codex, cwd }).failures, [
        'manca /intent\\.md/',
      ]);
    },
  );
  withFakeClaude('echo "401 Unauthorized" >&2; exit 1', (codex, cwd) => {
    const failed = runCase(
      { runtime: 'codex', prompt: 'x', expect: { match: ['.*'] } },
      { claude: '/unused', codex, cwd },
    );
    assert.deepEqual(failed.failures, ['exit 1: 401 Unauthorized']);
  });
});

test('claude missing or failing is a clear failure, never a pass', () => {
  const evalCase = { prompt: 'x', expect: { match: ['.*'] } };
  const missing = runCase(evalCase, { claude: '/nonexistent/claude', cwd: os.tmpdir() });
  assert.equal(missing.ok, false);
  assert.match(missing.failures[0], /nonexistent\/claude/);
  withFakeClaude('echo "Not logged in" >&2; exit 1', (claude, cwd) => {
    const failed = runCase(evalCase, { claude, cwd });
    assert.equal(failed.ok, false);
    assert.match(failed.failures[0], /exit 1: Not logged in/);
  });
});

test('model probes require actual assistant metadata and a completed run', () => {
  for (const [family, status, expected] of [
    ['opus', 0, false],
    ['sonnet', 1, false],
    ['sonnet', 0, true],
  ]) {
    withFakeClaude(
      `echo '{"type":"assistant","message":{"model":"claude-${family}-4-6","content":[]}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"OK"}'
exit ${status}`,
      (claude, cwd) => {
        assert.equal(
          runCase({ prompt: 'x', model: 'sonnet', expect: { match: ['OK'] } }, { claude, cwd }).ok,
          expected,
        );
      },
    );
  }
});

test('local edits, new cases and missing fingerprints invalidate a green run', async () => {
  const { configDigest, currentEvals } = await import('./evals.mjs');
  const { execFileSync } = await import('node:child_process');
  withFakeClaude('', (_, cwd) => {
    execFileSync('git', ['init', '-q'], { cwd });
    writeFileSync(path.join(cwd, 'CLAUDE.md'), 'a');
    const stamp = { commit: '12345678', passed: 1, total: 1 };
    assert.equal(currentEvals(stamp, configDigest(cwd), 1), false);
    stamp.digest = configDigest(cwd);
    assert.equal(currentEvals(stamp, configDigest(cwd), 1), true);
    assert.equal(currentEvals(stamp, configDigest(cwd), 2), false);
    writeFileSync(path.join(cwd, 'CLAUDE.md'), 'b');
    assert.equal(currentEvals(stamp, configDigest(cwd), 1), false);
    writeFileSync(path.join(cwd, 'CLAUDE.md'), 'a');
    writeFileSync(path.join(cwd, 'AGENTS.md'), 'new');
    assert.equal(currentEvals(stamp, configDigest(cwd), 1), false);
  });
});

test('what a run cost and how long it took come with its outcome; a slow one is stopped', () => {
  withFakeClaude(`echo '{"type":"result","result":"ok","total_cost_usd":0.42,"duration_ms":61000,"modelUsage":{"modello-1":{}}}'`, (claude, cwd) => {
    const { ok, cost, durationMs, models } = runCase({ prompt: 'x' }, { claude, cwd });
    assert.deepEqual(models, ['modello-1']);
    assert.deepEqual([ok, cost, durationMs], [true, 0.42, 61000]);
  });
  withFakeClaude(`echo '{"type":"result","result":"ok"}'`, (claude, cwd) => {
    const { cost, durationMs } = runCase({ prompt: 'x' }, { claude, cwd });
    assert.deepEqual([cost, durationMs], [null, null]);
  });
  withFakeClaude('exec sleep 5', (claude, cwd) => {
    const { ok, broken, timedOut, failures } = runCase({ prompt: 'x' }, { claude, cwd, timeoutMs: 200 });
    assert.deepEqual([ok, broken, timedOut], [false, true, true]);
    assert.match(failures[0], /ETIMEDOUT/);
  });
  // It finished and never left: what it cost is known.
  withFakeClaude(`echo '{"type":"result","result":"fatto","total_cost_usd":1.5}'; exec sleep 5`, (claude, cwd) => {
    // It said that it had finished: the work is judged, a program that does not leave is not a wrong answer.
    const { ok, timedOut, cost, answer } = runCase({ prompt: 'x', expect: { match: ['fatto'] } }, { claude, cwd, timeoutMs: 1500 });
    assert.deepEqual([ok, Boolean(timedOut), cost, answer], [true, false, 1.5, 'fatto']);
    assert.equal(runCase({ prompt: 'x', expect: { match: ['altro'] } }, { claude, cwd, timeoutMs: 1500 }).ok, false);
  });
});

const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

test('a slow run ends with everything it started, also what does not listen', () => {
  // The agent ignores the signal, and a program of its own has left its group and its output.
  const body = `trap '' TERM
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Ho iniziato"},{"type":"tool_use","name":"Read","input":{"file_path":"/x"}}]}}'
"${process.execPath}" -e 'const c = require("node:child_process").spawn(process.execPath, ["-e", "process.on(\\"SIGTERM\\", () => {}); setTimeout(() => {}, 20000)"], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync("figlio", String(c.pid)); c.unref(); setTimeout(() => {}, 20000)' &
while :; do sleep 0.2; done`;
  withFakeClaude(body, (claude, cwd) => {
    const from = Date.now();
    const { timedOut, answer, calls } = runCase({ prompt: 'x' }, { claude, cwd, timeoutMs: 2000 });
    assert.ok(Date.now() - from < 9000, `${Date.now() - from} ms`);
    assert.deepEqual([timedOut, answer, calls.length], [true, 'Ho iniziato', 1]);
    assert.ok(gone(Number(readFileSync(path.join(cwd, 'figlio'), 'utf8'))), 'the program it started goes on');
  });
});

test('what a program left behind when it ended is ended too, however it was started', () => {
  // The one in the middle is gone at once: nobody is left to say whose child the last one is.
  const last = 'setTimeout(() => {}, 20000)';
  const middle = `const c = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(last)}], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync("figlio", String(c.pid)); c.unref()`;
  withFakeClaude(`"${process.execPath}" -e '${middle}'\necho '{"type":"result","result":"fatto"}'`, (claude, cwd) => {
    assert.equal(runCase({ prompt: 'x' }, { claude, cwd }).answer, 'fatto');
    assert.ok(gone(Number(readFileSync(path.join(cwd, 'figlio'), 'utf8'))));
  });
});

test('an empty ending does not hide what was said before it', () => {
  const said = `echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Ho iniziato"}]}}'`;
  for (const end of ['"subtype":"error_max_turns","result":""', '"subtype":"error_max_turns"']) {
    withFakeClaude(`${said}\necho '{"type":"result",${end},"total_cost_usd":1}'; exec sleep 5`, (claude, cwd) => {
      const { answer, cost } = runCase({ prompt: 'x' }, { claude, cwd, timeoutMs: 1200 });
      assert.deepEqual([answer, cost], ['Ho iniziato', 1]);
    });
    withFakeClaude(`${said}\necho '{"type":"result",${end}}'`, (claude, cwd) => assert.equal(runCase({ prompt: 'x' }, { claude, cwd }).answer, 'Ho iniziato'));
  }
});

test('the answer that is kept is the one that is judged', () => {
  const stream = `echo '{"type":"assistant","message":{"content":[{"type":"text","text":"T1"}]}}'\necho '{"type":"result","subtype":"success","result":""}'`;
  withFakeClaude(stream, (claude, cwd) => {
    assert.equal(runCase({ prompt: 'x', expect: { match: ['T1'] } }, { claude, cwd }).ok, true);
    assert.equal(runCase({ prompt: 'x', expect: { reject: ['T1'] } }, { claude, cwd }).ok, false);
  });
});

test('a usage limit is not a slow run, also when the program never leaves', () => {
  withFakeClaude(`echo '{"type":"result","is_error":true,"result":"limite raggiunto","total_cost_usd":1}'; exec sleep 5`, (claude, cwd) => {
    const { broken, timedOut, failures, cost } = runCase({ prompt: 'x' }, { claude, cwd, timeoutMs: 1200 });
    assert.deepEqual([broken, Boolean(timedOut), cost], [true, false, 1]);
    assert.match(failures[0], /limite raggiunto/);
  });
});

test('a program that is not there is told apart from one that fails', () => {
  const { broken, timedOut, failures } = runCase({ prompt: 'x' }, { claude: '/nessuno/claude', cwd: import.meta.dirname });
  assert.deepEqual([broken, Boolean(timedOut)], [true, false]);
  assert.match(failures[0], /ENOENT/);
});

test('a run stopped by the limit of turns says so', () => {
  const ended = (subtype) => `echo '{"type":"result","subtype":"${subtype}","result":""}'`;
  withFakeClaude(ended('error_max_turns'), (claude, cwd) => assert.equal(runCase({ prompt: 'x' }, { claude, cwd }).outOfTurns, true));
  withFakeClaude(ended('success'), (claude, cwd) => assert.equal(runCase({ prompt: 'x' }, { claude, cwd }).outOfTurns, false));
});
