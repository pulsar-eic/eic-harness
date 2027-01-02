// Small jobs with a path that is easy to forget. Each folder of cases/ holds `project` (what the agent
// finds), `hidden` (the tests it never sees), and two answers written by hand: `solution`, and `trap`,
// which does what the ticket names and forgets the rest. The two prove the hidden tests without a model.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NODE = process.execPath;

/** { path: text } of a folder, paths relative to it. */
function filesIn(dir, base = dir) {
  if (!existsSync(dir)) return {};
  return Object.assign({}, ...readdirSync(dir, { withFileTypes: true }).map((item) => {
    const file = path.join(dir, item.name);
    return item.isDirectory() ? filesIn(file, base) : { [path.relative(base, file)]: readFileSync(file, 'utf8') };
  }));
}

export function loadCases(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map(({ name }) => {
      const at = path.join(dir, name);
      const hidden = Object.fromEntries(Object.entries(filesIn(path.join(at, 'hidden'))).map(([file, text]) => [`hidden/${file}`, text]));
      const project = filesIn(path.join(at, 'project'));
      // What worked before has to work after, judged by the tests as they were.
      for (const [file, text] of Object.entries(project)) if (/^test\/[^/]+\.test\.mjs$/.test(file)) hidden[`hidden/visible-${path.basename(file)}`] = text;
      return { name, ...JSON.parse(readFileSync(path.join(at, 'case.json'), 'utf8')), project, hidden, solution: filesIn(path.join(at, 'solution')), trap: filesIn(path.join(at, 'trap')) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** By name: `node --test <folder>` does not mean the same in every version. */
export const testCommand = (files) => ['--test', ...Object.keys(files).filter((name) => name.endsWith('.test.mjs'))];

/** Runs `tests` on the project with one of the two answers on top of it. */
export function check(testCase, variant, tests = testCase.hidden) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'backend-case-'));
  try {
    for (const [name, text] of Object.entries({ ...testCase.project, ...testCase[variant], ...tests })) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    // Inherited from a test runner, it makes this one skip its files and say that all is well.
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const result = spawnSync(NODE, testCommand(tests), { cwd: dir, env, encoding: 'utf8', timeout: 60_000 });
    return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
