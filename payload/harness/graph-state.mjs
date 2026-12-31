// What refresh-graphs.sh needs to know and shell cannot tell cheaply.
//   graph-state.mjs state <root>           HEAD and the code files changed since, as one line: the
//                                          graph is current only while this line stays the same
//   graph-state.mjs nodes <graph> <root>   "<nodes> <nodes of files that no longer exist>"
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { SOURCE } from './source-files.mjs';

const CODE = new RegExp(`\\.${SOURCE}$`, 'i');

export function codeState(root) {
  // Runs after every command: it must not take the index lock another git command needs.
  const git = (...args) => {
    const run = spawnSync('git', ['--no-optional-locks', '-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (run.status !== 0) throw new Error(run.stderr);
    return run.stdout;
  };
  const head = git('rev-parse', 'HEAD').trim();
  const names = [git('diff', '--name-only', '--no-renames', '-z', 'HEAD'), git('ls-files', '--others', '--exclude-standard', '-z')]
    .flatMap((list) => list.split('\0'))
    .filter((name) => CODE.test(name));
  if (!names.length) return `${head} clean`;
  const hash = createHash('sha256');
  for (const name of [...new Set(names)].sort()) {
    const stat = lstatSync(path.join(root, name), { throwIfNoEntry: false });
    hash.update(JSON.stringify([name, stat?.size ?? null, stat?.mtimeMs ?? null]));
  }
  return `${head} ${hash.digest('hex')}`;
}

/** Nodes of deleted files are right to go: they must not count as a graph that lost pieces. */
export function countNodes(graph, root) {
  const known = new Map();
  const gone = (file) => {
    if (typeof file !== 'string' || !file) return false;
    if (!known.has(file)) known.set(file, !existsSync(path.resolve(root, file)));
    return known.get(file);
  };
  return { total: graph.nodes.length, vanished: graph.nodes.filter((node) => gone(node?.source_file)).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [action, target, root] = process.argv.slice(2);
  try {
    if (action === 'state') console.log(codeState(target));
    else {
      const { total, vanished } = countNodes(JSON.parse(readFileSync(target, 'utf8')), root);
      console.log(`${total} ${vanished}`);
    }
  } catch {
    process.exitCode = 1;
  }
}
