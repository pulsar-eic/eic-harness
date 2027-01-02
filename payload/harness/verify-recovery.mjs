import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { models } from './models.mjs';

export function timeoutMs(commits, files) {
  // One extra minute per commit or pair of files beyond the ordinary budget.
  return Math.min(120, 60 + Math.max(0, commits - 20, Math.ceil(files / 2) - 20)) * 60000;
}

// Programs a receipt may name. Anything else, paths included, is only "altro comando".
const PROGRAMS = new Set(
  'awk cat cd echo find git graphify grep head jq ls node npx pnpm rg sed tail wc'.split(' '),
);

// Store only runner, test paths or a known program name. No arbitrary flags, values or tool output.
export function namedCommand(command) {
  const runner = /^pnpm (?:--dir (?:apps|packages|services)\/[\w-]+ )?test(?::[\w-]+)*(?= |$)/.exec(command ?? '')?.[0];
  const files = runner
    ? command
        .split(' ')
        .filter((x) => /^(?:src|e2e|tests?|app|lib)\/[\w./-]+\.(?:spec|test)\.[jt]sx?$/.test(x))
        .slice(0, 3)
    : [];
  const program = command?.trim().split(/\s/)[0];
  const named = runner ?? (program && (PROGRAMS.has(program) ? program : 'altro comando'));
  return [named, ...files].filter(Boolean).join(' ');
}

export function failureReason(command, text) {
  const label = /No test files found|No tests found/i.test(text)
    ? 'Nessun test trovato'
    : /timed out|ETIMEDOUT/i.test(text)
      ? 'Timeout'
      : /permission denied|not allowed|has been denied/i.test(text)
        ? 'Permesso negato'
        : /hook error:|guard-hook:/i.test(text)
          ? 'Bloccato da un hook'
          : /\b[1-9]\d* failed\b/i.test(text)
            ? 'Test fallito'
            : 'Prova fallita';
  return [label, namedCommand(command)].filter(Boolean).join(' ').slice(0, 500);
}

export function reviewKey(root, slug, ticket, head, evidence) {
  const hash = createHash('sha256').update(
    JSON.stringify([root, slug, ticket, head, evidence.level, evidence.scopeHash, evidence.look ?? null, models]),
  );
  for (const name of [
    ...[
      'verify',
      'verify-recovery',
      'criteria',
      'checkpoint',
      'run-lock',
      'verify-preflight',
      'test-evidence',
      'test-runners',
      'stack',
      'project',
      'verified',
      'guard-hook',
      'models',
      'skill-route',
      'look-evidence',
      'ux-path',
      'ux-laws',
    ].map((n) => 'harness/' + n + '.mjs'),
    ...['verifier', 'security-reviewer', 'security-verifier'].map(
      (n) => '.claude/agents/' + n + '.md',
    ),
    '.claude/settings.json',
    '.claude/settings.local.json',
    'CLAUDE.md',
    'harness.config.json',
    'docs/harness/SECURITY.md',
    ...['MAP', 'FILES', 'EXIT', 'TICKETS'].map((n) => 'docs/slices/' + slug + '/' + n + '.md'),
  ]) {
    const file = path.join(root, name);
    hash.update(JSON.stringify([name, existsSync(file) ? readFileSync(file, 'utf8') : null]));
  }
  return hash.digest('hex');
}

// Only reuse a completed first stage of a recent incomplete pair, never a final verdict.
export function priorReviewer(log, key, fingerprint, head) {
  if (!existsSync(log)) return;
  for (const line of readFileSync(log, 'utf8').trim().split('\n').reverse()) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!entry) return;
    if (entry.key !== key) continue;
    const checks = entry.evidence?.checks;
    if (
      entry.head !== head ||
      entry.verdict !== 'NOT CHECKED' ||
      entry.evidence?.reviewKey !== fingerprint ||
      !Array.isArray(checks) ||
      checks.length !== 2 ||
      !checks[0] ||
      checks[1]?.agent !== 'security-verifier' ||
      checks[1].verdict !== 'NOT CHECKED'
    )
      return;
    const first = checks[0];
    const age = Date.now() - Date.parse(first.completedAt);
    if (
      first.agent === 'security-reviewer' &&
      first.verdict === 'PASS' &&
      /^[a-f0-9]{64}$/.test(first.proof) &&
      typeof first.model === 'string' &&
      first.model.split(',').every((m) => m.startsWith('claude-' + models[first.agent] + '-')) &&
      age >= 0 &&
      age < 24 * 3600000
    )
      return { ...first, reused: true };
    return;
  }
}
