// The open descriptor owns the advisory lock. No PID file to clean up on a crash.
// One coordinator per checkout and one independent verifier per checkout.
import { closeSync, openSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';

export function lock(cwd, kind) {
  const directory = execFileSync(
    'git',
    ['rev-parse', kind === 'verify' ? '--absolute-git-dir' : '--show-toplevel'],
    { cwd, encoding: 'utf8' },
  ).trim();
  const fd = openSync(directory, 'r');
  const result = spawnSync('flock', ['-n', '-E', '75', '3'], {
    stdio: ['ignore', 'ignore', 'pipe', fd],
  });
  if (result.status === 0) return () => closeSync(fd);
  closeSync(fd);
  if (result.status === 75) return null;
  throw new Error(
    'Verifica flock non disponibile: ' + (result.error?.code ?? result.stderr.toString().trim()),
  );
}
export function busy(cwd, kind) {
  const release = lock(cwd, kind);
  if (!release) return true;
  release();
  return false;
}
