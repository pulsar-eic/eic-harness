// Runs a program that may start others, and ends all of them when its time is over or someone stops the
// work. `spawnSync` alone signals one process: a program that ignores it, or what that program started,
// goes on working on a folder that is being removed, and an agent goes on spending.
//
// node supervise.mjs <mark> <milliseconds> <work file or -> <program> [arguments…]
// The program writes straight to the output of this process; the last line of the errors, which starts
// with the mark, says how it ended. The mark is also in the environment of all it starts: a process that
// left its parent and its group still carries it. Only one that also clears its environment gets away.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { constants } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const GRACE_MS = 3000;
const LOOK_MS = 1000;
const STOP_MS = 100;
const MARK = 'HARNESS_SUPERVISED';
/** A worker that has this in its environment works as long as the file is there: to take it away never needs room on the disk. */
export const WORK_FILE = 'HARNESS_WORK_FILE';
/** The start of the last line; the mark alone is in the environment, and a program may print that. */
const ending = (mark) => `\nfine ${mark} `;
// Not by the PATH of the work, which may hold no `ps`.
const PS = ['/bin/ps', '/usr/bin/ps'].find((file) => existsSync(file)) ?? 'ps';

/** The processes of the machine; none where `ps` may not run. `born` tells two processes with one number apart. */
function processes(mark) {
  const rows = (...args) => (spawnSync(PS, args, { encoding: 'utf8', maxBuffer: 256 << 20, env: { ...process.env, LC_ALL: 'C' } }).stdout ?? '').split('\n');
  const marked = new Set();
  if (process.platform === 'darwin') {
    for (const row of rows('-Eww', '-A', '-o', 'pid=,command=')) if (row.includes(`${MARK}=${mark}`)) marked.add(Number.parseInt(row, 10));
  } else {
    try {
      for (const name of readdirSync('/proc')) {
        try {
          if (/^\d+$/.test(name) && readFileSync(`/proc/${name}/environ`, 'latin1').includes(`${MARK}=${mark}`)) marked.add(Number(name));
        } catch {
          // Of another user, or just ended.
        }
      }
    } catch {
      // No /proc here: the parents are left.
    }
  }
  const found = rows('-A', '-o', 'pid=,ppid=,stat=,lstart=').flatMap((row) => {
    const [, pid, parent, state, born] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S.*\S)\s*$/.exec(row) ?? [];
    // A zombie has ended: only its parent can clear it.
    return pid && state[0] !== 'Z' ? [{ pid: Number(pid), parent: Number(parent), born, marked: marked.has(Number(pid)) }] : [];
  });
  // Known from their environment although `ps` says nothing.
  const seen = new Set(found.map(({ pid }) => pid));
  return [...found, ...[...marked].filter((pid) => !found.length && !seen.has(pid)).map((pid) => ({ pid, parent: 0, born: '', marked: true }))];
}

/** Like `spawnSync`, with a `timeout` that ends the program and everything it started. */
export function superviseSync(command, args, { timeout, ...options }) {
  const mark = `supervise-${randomUUID()}`;
  const result = spawnSync(process.execPath, [SELF, mark, String(timeout), (options.env ?? process.env)[WORK_FILE] ?? '-', command, ...args], { ...options, encoding: 'utf8', timeout: timeout + 4 * GRACE_MS });
  const stderr = result.stderr ?? '';
  const at = stderr.lastIndexOf(ending(mark));
  let end = null;
  try {
    end = at < 0 ? null : JSON.parse(stderr.slice(at + ending(mark).length));
  } catch {
    // Cut short: what `spawnSync` says is all there is.
  }
  if (!end) return result;
  const error = result.error ?? (end.code ? Object.assign(new Error(`${command}: ${end.code}`), { code: end.code }) : undefined);
  return { ...result, stderr: stderr.slice(0, at), status: end.status, signal: end.signal, ...(error && { error }) };
}

function supervise([mark, timeout, workFile, command, ...args]) {
  const parent = process.ppid;
  const report = (end) => {
    process.stderr.write(`${ending(mark)}${JSON.stringify({ status: null, signal: null, ...end })}\n`, () => process.exit(0));
  };
  const stopped = () => workFile !== '-' && !existsSync(workFile);
  if (stopped()) {
    report({ signal: 'SIGTERM', code: 'ECANCELED' });
    return;
  }
  // In a group of its own: what the terminal sends to this one comes through here.
  const { [WORK_FILE]: _, ...env } = process.env;
  const child = spawn(command, args, { stdio: 'inherit', detached: true, env: { ...env, [MARK]: mark } });
  const own = new Set();
  const key = ({ pid, born }) => `${pid} ${born}`;
  // A process whose parent has ended has another parent: it is known only if it was seen before.
  const look = () => {
    const all = processes(mark).filter(({ pid }) => pid !== process.pid);
    const pids = new Set(all.filter((item) => item.pid === child.pid || item.marked || own.has(key(item))).map(({ pid }) => pid));
    for (let size = -1; size !== pids.size; ) {
      size = pids.size;
      for (const item of all) if (pids.has(item.parent)) pids.add(item.pid);
    }
    const alive = all.filter(({ pid }) => pids.has(pid));
    for (const item of alive) own.add(key(item));
    return alive.map(({ pid }) => pid);
  };
  const send = (pids, signal) => {
    for (const pid of pids) {
      try {
        process.kill(pid, signal);
      } catch {
        // It has just ended.
      }
    }
  };

  let stopping = false;
  let ended = null;
  // `code` says why it was stopped; without it the program ended by itself, and the rest ends with it.
  const stop = async (code) => {
    if (stopping) return;
    stopping = true;
    clearInterval(watch);
    clearInterval(asked);
    clearTimeout(limit);
    const group = child.pid ? [-child.pid] : [];
    for (const until = Date.now() + GRACE_MS, first = { now: true }; Date.now() < until; first.now = false) {
      const left = look();
      if (!left.length && ended) break;
      if (first.now) send([...group, ...left], 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    send([...group, ...look()], 'SIGKILL');
    report(code ? { signal: 'SIGTERM', code } : ended);
  };
  const watch = setInterval(() => {
    // Whoever asked for the work is gone: nobody will read the answer.
    if (process.ppid !== parent) stop('ECANCELED');
    else look();
  }, LOOK_MS);
  const asked = setInterval(() => stopped() && stop('ECANCELED'), STOP_MS);
  const limit = setTimeout(() => stop('ETIMEDOUT'), Number(timeout));
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => stop('ECANCELED'));
  child.on('error', ({ code }) => {
    if (!child.pid) report({ code });
  });
  child.on('exit', (status, signal) => {
    ended = { status, signal: signal && constants.signals[signal] ? signal : null };
    stop();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) supervise(process.argv.slice(2));
