import { models } from './models.mjs';

export function requiredChecks(level) {
  if (level === 'ordinary') return ['verifier'];
  if (level === 'sensitive' || level === 'deep') return ['security-reviewer', 'security-verifier'];
  return [];
}

function validPass(entry) {
  if (entry.verdict !== 'PASS') return false;
  if (!Object.hasOwn(entry, 'evidence')) return true;
  const expected = requiredChecks(entry.evidence?.level);
  const checks = entry.evidence?.checks;
  return (
    expected.length > 0 &&
    Array.isArray(checks) &&
    checks.length === expected.length &&
    expected.every((name, i) => {
      const check = checks[i];
      return (
        check?.agent === name &&
        check.verdict === 'PASS' &&
        /^[a-f0-9]{64}$/.test(check.proof) &&
        typeof check.model === 'string' &&
        check.model.split(',').every((m) => m.startsWith('claude-' + models[name] + '-'))
      );
    })
  );
}

// Legacy receipts stay readable. Only verify.mjs writes new verdicts.
export const VERIFIER_LOG = 'harness-verifier.log';

// `T6` and a lettered sub-ticket such as `T6b`: the same shape metrics.mjs TAGGED reads from commit subjects.
export const TICKET_PATTERN = /^T\d+[a-z]?$/;

export function verifierEntry({ ts, head, slug, ticket, verdict, line, evidence }) {
  return `${JSON.stringify({ ts, head, key: `${slug} ${ticket}`, verdict, line, evidence })}\n`;
}

// Ticket key -> the HEAD its latest verdict was recorded on, for tickets whose latest verdict is
// PASS. The HEAD matters: a PASS only covers the commits that existed when it was given.
export function passedTickets(text) {
  const latest = new Map();
  for (const raw of text.split('\n')) {
    try {
      const entry = JSON.parse(raw);
      if (entry.key) latest.set(entry.key, entry);
    } catch {
      // Not a verdict line.
    }
  }
  return new Map(
    [...latest].filter(([, entry]) => validPass(entry)).map(([key, entry]) => [key, entry.head]),
  );
}
