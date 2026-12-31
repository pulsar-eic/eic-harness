import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

// Only the simple, literal forms advertised by the verifier. Never evaluate shell text.
export function preflight(command, cwd) {
  const match = /^(pnpm (?:--dir ([\w./-]+) )?(test(?::[\w-]+)*))(?:\s+|$)(.*)$/s.exec(command);
  if (!match || match[2]?.split('/').includes('..')) return {};
  const [, prefix, where = '.', runner, args] = match;
  const dir = path.join(cwd, where);
  const exists = (file) => statSync(path.join(dir, file), { throwIfNoEntry: false })?.isFile();
  const valid = (file) =>
    /^(?:[\w.-]+\/)*[\w.-]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file) &&
    !file.split('/').includes('..');
  if (runner.startsWith('test:e2e') && args) {
    const parts = /^(e2e\/[\w./-]+\.spec\.ts)(?: +-g +(.+))?$/.exec(args);
    if (!parts || !valid(parts[1]) || !exists(parts[1]))
      return { error: 'Spec E2E assente o argomenti non validi' };
    const title = parts[2];
    if (!title || /^(?:[\p{L}\p{N}_][\p{L}\p{N}_.-]*|'[^'\r\n]+'|"[^"$`\\\r\n]+")$/u.test(title))
      return {};
    if (!/^[\p{L}\p{N}_]+(?: +[\p{L}\p{N}_]+)+$/u.test(title))
      return { error: 'Usa un solo titolo Playwright fra apici dopo -g' };
    return { command: command.slice(0, -title.length) + "'" + title + "'" };
  }
  const tokens = args.split(/ +/);
  const flags = new Set(['--silent', '--verbose=false', '--runInBand', '--runTestsByPath']);
  // Jest and Vitest also accept partial filters. Leave those to the normal guard.
  const paths = tokens.filter((token) => !flags.has(token));
  if (paths.some((file) => !valid(file) || !file.includes('/'))) return {};
  if (paths.length > 3) return { error: 'Servono al massimo tre percorsi test' };
  let changed = false;
  for (const [i, file] of tokens.entries()) {
    if (flags.has(file)) continue;
    if (exists(file)) continue;
    const parent = path.posix.dirname(file);
    const candidate = path.posix.join(
      path.posix.basename(parent) === '__tests__'
        ? path.posix.dirname(parent)
        : path.posix.join(parent, '__tests__'),
      path.posix.basename(file),
    );
    if (
      !exists(candidate) ||
      realpathSync(path.join(dir, candidate)) !== path.join(realpathSync(dir), candidate)
    )
      return { error: 'Test assente. Controlla il percorso con Glob' };
    tokens[i] = candidate;
    changed = true;
  }
  if (!changed) return {};
  const fixed = prefix + ' ' + tokens.join(' ');
  return fixed === command ? {} : { command: fixed };
}
