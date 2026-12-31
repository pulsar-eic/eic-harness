import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Pinned programs shared by every project on this machine.
export const STORE = process.env.EIC_HARNESS_HOME || path.join(os.homedir(), '.local/share/eic-harness');

/** An expected stop: printed without a stack trace. */
export class Stop extends Error {}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 27, ...options });
  return { ok: result.status === 0, status: result.status, out: result.stdout ?? '', err: result.error?.message ?? result.stderr ?? '' };
}

/** Runs a command that must succeed; the error keeps the program's own last lines. */
export function must(command, args, options = {}) {
  const result = run(command, args, options);
  if (!result.ok) {
    const tail = `${result.err}\n${result.out}`.trim().split('\n').slice(-6).join('\n');
    throw new Stop(`comando fallito (${result.status}): ${command} ${args.join(' ')}\n${tail}`);
  }
  return result.out;
}

export function runAsync(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('error', (error) => resolve({ ok: false, out: error.message }));
    child.on('close', (code) => resolve({ ok: code === 0, out }));
  });
}

export function which(name) {
  const found = run('/bin/sh', ['-c', 'command -v -- "$1"', 'sh', name]);
  return found.ok ? found.out.trim() : null;
}

export const step = (name, detail = '') => console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`);
