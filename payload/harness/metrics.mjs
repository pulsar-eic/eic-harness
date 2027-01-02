#!/usr/bin/env node
// harness/run metrics [--days N]: how the loop is doing, read only from git and the logs in .git/.
// The AI-native SDLC playbook measures every play from version control; these are its numbers
// for our loop: tickets that close in one commit, rework, slice lead time, absent reviews and
// which guard fires. No state of its own and no network.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { readErrors } from './errors.mjs';
import { RECOVERED_LOG, parseRecovered } from './review.mjs';
import { VERIFIER_LOG } from './verified.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
// "... (login-form T1)" or "... (billing-v2 V2-14)" at the end of the subject, or before the
// "(#12)" that a squash merge adds.
const TAGGED = /\(([a-z0-9][a-z0-9-]*) ([A-Z][A-Za-z0-9]*?-?\d+[a-z]?)\)(?:\s*\(#\d+\))*\s*$/;
// Program-wide ids are unique without a slug.
const PROGRAM_ID = /\b((?:V2|BP|UI|DS)-\d+)\b/;
const KIND = /^([a-z]+)(?:\([^)]*\))?!?:/;

export function ticketOf(subject) {
  const tagged = TAGGED.exec(subject);
  // `T-1` is another way to write T1.
  if (tagged) return { slug: tagged[1], key: `${tagged[1]} ${tagged[2].replace(/^T-/, 'T')}` };
  const program = PROGRAM_ID.exec(subject);
  return program ? { slug: null, key: program[1] } : null;
}

// `git log --format=%H%x1f%aI%x1f%s`, newest first.
export function parseLog(text) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, date, subject] = line.split('\x1f');
      return { hash, date, subject, kind: KIND.exec(subject)?.[1] ?? 'other' };
    });
}

// Per ticket: the first non-docs commit is the implementation, every later one is rework.
export function ticketStats(commits) {
  const tickets = new Map();
  for (const commit of [...commits].reverse()) {
    const ticket = ticketOf(commit.subject);
    if (!ticket || commit.kind === 'docs' || commit.kind === 'merge') continue;
    const entry = tickets.get(ticket.key) ?? {
      ...ticket,
      first: commit.date,
      commits: 0,
      remediations: 0,
    };
    entry.commits += 1;
    if (/remediation/i.test(commit.subject)) entry.remediations += 1;
    tickets.set(ticket.key, entry);
  }
  return [...tickets.values()];
}

// "<iso> <sha> review Codex ASSENTE: <reason>" -> distinct commits in the window that no later
// `harness/run review` range covers.
export function absentReviews(text, sinceMs, covered = () => false) {
  const commits = new Set();
  for (const line of text.split('\n')) {
    const [ts, sha] = line.split(' ');
    if (sha && Date.parse(ts) >= sinceMs && !covered(sha)) commits.add(sha);
  }
  return commits.size;
}

// A commit is covered by a recovered range base..head when it is in head's history and not in
// base's: exactly the commits `codex review --base <base>` looked at.
export function coveredBy(ranges, isAncestor) {
  return (sha) => ranges.some(({ base, head }) => isAncestor(sha, head) && !isAncestor(sha, base));
}

// Decisions that stopped or questioned the agent; `released`, `error` and `uncovered` lines of the
// stop gates are telemetry, not blocks.
const BLOCKING_DECISIONS = new Set(['deny', 'ask', 'block']);

// JSON lines from the guards; the reason is cut before the path so one rule is one row.
export function guardBlocks(text, sinceMs) {
  const reasons = new Map();
  let total = 0;
  for (const line of text.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (Date.parse(entry.ts) < sinceMs) continue;
    if (!BLOCKING_DECISIONS.has(entry.decision ?? 'deny')) continue;
    total += 1;
    const rule = `${entry.decision ?? 'deny'} ${String(entry.reason ?? '')
      .split(/ in | \(|\. |:/)[0]
      .slice(0, 70)}`;
    reasons.set(rule, (reasons.get(rule) ?? 0) + 1);
  }
  return { total, reasons: [...reasons].sort((a, b) => b[1] - a[1]) };
}

// What a correction was about, as its commit says it: `Causa: accessi`.
export const CAUSES = ['accessi', 'numeri', 'stati', 'insieme', 'altro'];
const CAUSE = new RegExp(`^Causa:[ \\t]*(${CAUSES.join('|')})\\b(?!.*\\|)`, 'im');
export const causeOf = (body) => CAUSE.exec(body)?.[1].toLowerCase() ?? null;

/** The `Tipo:` line of `ticket` in TICKETS.md, or nothing. */
export function typesIn(ticketsMd, ticket) {
  const section = ticketsMd.split(/^(?=## )/m).find((text) => /^## T-?(\d+[a-z]?)\b/.exec(text)?.[1] === ticket.replace(/^T-?/, ''));
  return /^Tipo:(.*)$/m.exec(section ?? '')?.[1].trim() ?? '';
}

/** Whether the fixes of a ticket of these types say their cause. */
export const asksCause = (types) => /\b(?:dati|api)\b/i.test(types.replace(/\([^)]*\)/g, ''));

/** The receipts of the verifier, oldest first. */
export function parseReceipts(text) {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      return entry?.key && entry.verdict ? [entry] : [];
    } catch {
      return [];
    }
  });
}

// Tickets corrected after their first PASS. The remedy of a review is a normal step of the loop; any
// other fix is something that the PASS and the review did not see. `history`: newest first. The first
// PASS may be older than the window: after a fix there is always a new one, and it must not hide the fix.
export function afterPass({ history, receipts, reviewFixes, sinceMs }) {
  const at = new Map(history.map(({ hash }, i) => [hash, i]));
  const first = new Map();
  const recent = new Set();
  for (const { key, verdict, head, ts } of receipts) {
    if (verdict !== 'PASS' || !at.has(head)) continue;
    if (!first.has(key)) first.set(key, { place: at.get(head), ms: Date.parse(ts) });
    if (Date.parse(ts) >= sinceMs) recent.add(key);
  }
  // Ticket -> whether every fix after its PASS is a remedy of the review.
  const fixed = new Map();
  history.forEach(({ hash, date, kind, subject }, i) => {
    const key = kind === 'fix' && Date.parse(date) >= sinceMs ? ticketOf(subject)?.key : null;
    const pass = first.get(key);
    // Git keeps whole seconds. Written before the PASS on another branch, and merged later, it is newer only in the list.
    if (pass && i < pass.place && !(Date.parse(date) + 1000 <= pass.ms)) fixed.set(key, (fixed.get(key) ?? true) && reviewFixes.has(hash));
  });
  const review = [...fixed.values()].filter(Boolean).length;
  return { passed: new Set([...recent, ...fixed.keys()]).size, review, later: fixed.size - review };
}

/** How many verifications ended without a result, and which rule stopped them. */
export function verdictShare(receipts, sinceMs) {
  const recent = receipts.filter(({ ts }) => Date.parse(ts) >= sinceMs);
  const stopped = recent.filter(({ verdict }) => verdict === 'NOT CHECKED');
  const reasons = new Map();
  for (const { evidence } of stopped) {
    const checks = Array.isArray(evidence?.checks) ? evidence.checks : [];
    const reason = String(checks.find((check) => check?.verdict === 'NOT CHECKED')?.reason ?? 'senza motivo').split(':')[0];
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return { total: recent.length, notChecked: stopped.length, reasons: [...reasons].sort((a, b) => b[1] - a[1]) };
}

export const RULES_FILE = 'docs/harness/RULES.md';
export const RULES_HEADER = ['id', 'regola', 'file', 'origine', 'imposta da', 'rivedere entro'];

// Rows of the rules register (D9): `| id | regola | file | origine | imposta da | rivedere entro |`.
// `line` is 1-based, for the validator's messages.
export function parseRules(text) {
  const rows = [];
  String(text ?? '')
    .split('\n')
    .forEach((raw, index) => {
      const line = raw.trim();
      if (!line.startsWith('|') || /^\|[\s|:-]+\|$/.test(line)) return;
      const cells = line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map((c) => c.trim());
      if (cells[0] === RULES_HEADER[0]) return;
      const [id, rule, file, origin, enforcedBy, reviewBy] = cells;
      rows.push({ line: index + 1, cells, id, rule, file, origin, enforcedBy, reviewBy });
    });
  return rows;
}

// "gg/mm/aaaa" → UTC midnight ms, or null when the date does not exist.
export function parseItalianDate(text) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(text ?? ''));
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? ms : null;
}

// Rules whose review date is past: confirm them with a new date or propose their removal.
export function rulesOverdue(rules, nowMs) {
  return rules.filter((rule) => {
    const due = parseItalianDate(rule.reviewBy);
    return due !== null && due + DAY_MS <= nowMs;
  }).length;
}

// For each rule enforced by a hook (`hook:<id>` in "imposta da"), how many times that hook
// stopped or questioned the agent in the window: a rule that never fires is a removal candidate.
export function ruleFirings(rules, logText, sinceMs) {
  const counts = new Map();
  for (const line of String(logText ?? '').split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (Date.parse(entry.ts) < sinceMs || !BLOCKING_DECISIONS.has(entry.decision ?? 'deny')) continue;
    counts.set(entry.hook, (counts.get(entry.hook) ?? 0) + 1);
  }
  return rules
    .map((rule) => ({ id: rule.id, hook: /hook:([\w-]+)/.exec(rule.enforcedBy ?? '')?.[1] }))
    .filter((rule) => rule.hook)
    .map((rule) => ({ ...rule, count: counts.get(rule.hook) ?? 0 }));
}

const days = (fromIso, toIso) => (Date.parse(toIso) - Date.parse(fromIso)) / DAY_MS;
const pct = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : '-');

// The numbers behind the report, for harness:watch and its bands.
// `history`: every commit. The first one of a ticket may be older than the window, and then what the
// window holds is rework.
export function measure({ commits, history = commits, absent, blocks, rules = [], nowMs = Date.now() }) {
  const recent = new Set(ticketStats(commits).map((t) => t.key));
  const tickets = ticketStats(history).filter((t) => recent.has(t.key));
  const onePass = tickets.filter((t) => t.commits === 1).length;
  const code = commits.filter((c) => ['feat', 'fix', 'refactor', 'perf', 'test'].includes(c.kind));
  const untagged = code.filter((c) => !ticketOf(c.subject)).length;
  const topDeny = blocks.reasons.find(([rule]) => rule.startsWith('deny ')) ?? [null, 0];
  return {
    tickets,
    onePass,
    code,
    untagged,
    values: {
      onePassShare: tickets.length ? onePass / tickets.length : null,
      untaggedShare: code.length ? untagged / code.length : null,
      absentReviews: absent,
      repeatedDeny: topDeny[1],
      rulesOverdue: rulesOverdue(rules, nowMs),
    },
    topDenyRule: topDeny[0],
  };
}

// Playbook, Plan and Design plays: how many intents reach the build (survival), and how often the
// map is rewritten after the build started (requirements rework). `intents` are the intent.md
// files added in the window; `mapCommits(slug)` the dates of every commit touching MAP.md.
export function planHealth({ tickets, intents, mapCommits }) {
  const firstTicket = (slug) =>
    tickets.filter((t) => t.slug === slug).map((t) => t.first).sort()[0] ?? null;
  const survived = intents.filter((intent) => firstTicket(intent.slug)).length;
  const rework = [...new Set(tickets.map((t) => t.slug).filter(Boolean))]
    .map((slug) => {
      const start = Date.parse(firstTicket(slug));
      return { slug, count: mapCommits(slug).filter((date) => Date.parse(date) > start).length };
    })
    .filter((entry) => entry.count > 0);
  return { intents: intents.length, survived, rework };
}

export function report({
  commits,
  history,
  sinceIso,
  mapAddedAt,
  absent,
  blocks,
  intents = [],
  mapCommits = () => [],
  rules = [],
  firings = [],
  corrected = { passed: 0, review: 0, later: 0 },
  verdicts = { total: 0, notChecked: 0, reasons: [] },
  causes = [],
  nowMs = Date.now(),
}) {
  const { tickets, onePass, code, untagged, values } = measure({ commits, history, absent, blocks, rules, nowMs });
  const plan = planHealth({ tickets, intents, mapCommits });
  const rework = tickets.reduce((sum, t) => sum + t.commits - 1, 0);
  const remediations = tickets.reduce((sum, t) => sum + t.remediations, 0);
  const lines = [
    `harness:metrics dal ${sinceIso.slice(0, 10)} (${commits.length} commit)`,
    '',
    `Ticket: ${tickets.length} · un solo commit ${onePass} (${pct(onePass, tickets.length)})` +
      ` · commit successivi al primo ${rework} · remediation ${remediations}`,
  ];
  for (const t of [...tickets].sort((a, b) => b.commits - a.commits).slice(0, 5)) {
    if (t.commits > 1) lines.push(`  ${t.key}: ${t.commits} commit`);
  }
  lines.push(`Commit di codice senza ticket: ${untagged}/${code.length} (${pct(untagged, code.length)})`);
  const share = (part, whole) => (whole ? `${part}/${whole} (${pct(part, whole)})` : '-');
  lines.push(
    `Corretti dopo il PASS: ${share(corrected.later, corrected.passed)}${corrected.review ? ` · altri ${corrected.review} solo per la review` : ''}`,
    `Verifiche senza esito: ${share(verdicts.notChecked, verdicts.total)}`,
    ...verdicts.reasons.slice(0, 5).map(([reason, count]) => `  ${count} ${reason}`),
  );
  const named = CAUSES.map((cause) => [cause, causes.filter((item) => item === cause).length]).filter(([, count]) => count);
  const unnamed = causes.filter((cause) => !cause).length;
  lines.push(`Cause dei fix: ${[named.map(([cause, count]) => `${cause} ${count}`).join(', '), unnamed ? `senza causa ${unnamed}` : ''].filter(Boolean).join(' · ') || '-'}`);
  const slugs = [...new Set(tickets.map((t) => t.slug).filter(Boolean))];
  const lead = slugs
    .map((slug) => {
      const firstTicket = tickets.filter((t) => t.slug === slug).map((t) => t.first).sort()[0];
      const map = mapAddedAt(slug);
      return map ? `  ${slug}: ${days(map, firstTicket).toFixed(1)} g` : null;
    })
    .filter(Boolean);
  if (lead.length) lines.push('', 'Da MAP.md al primo commit di ticket:', ...lead);
  lines.push(
    '',
    `Intent: ${plan.intents} · arrivati al build ${plan.survived} (${pct(plan.survived, plan.intents)})`,
    `Mappa riscritta dopo il primo ticket: ${
      plan.rework.length ? plan.rework.map((r) => `${r.slug} ${r.count}`).join(', ') : 'nessuna'
    }`,
  );
  lines.push('', `Review Codex assenti: ${absent} commit`);
  lines.push(`Decisioni delle guardie: ${blocks.total}`);
  for (const [rule, count] of blocks.reasons.slice(0, 8)) lines.push(`  ${count} ${rule}`);
  lines.push('', `Regole (${RULES_FILE}): ${rules.length} · rulesOverdue ${values.rulesOverdue}`);
  for (const firing of firings) lines.push(`  ${firing.id} hook:${firing.hook} scattata ${firing.count} volte in 90 giorni`);
  return lines.join('\n');
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
  return result.stdout;
}

// Everything the report reads, from the repository at `cwd` over the last `window` days.
export function collect(cwd, window) {
  if (!Number.isFinite(window) || window <= 0) throw new Error('--days vuole un numero positivo');
  const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  const gitDir = path.resolve(root, git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim());
  const sinceMs = Date.now() - window * DAY_MS;
  const sinceIso = new Date(sinceMs).toISOString();
  const read = (name) => {
    const file = path.join(gitDir, name);
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  };
  // Before the first commit `git log` fails.
  const born = spawnSync('git', ['rev-parse', '-q', '--verify', 'HEAD'], { cwd: root }).status === 0;
  const log = (...args) => (born ? git(root, ['log', ...args]) : '');
  const commits = parseLog(log(`--since=${sinceIso}`, '--format=%H%x1f%aI%x1f%s'));
  const history = parseLog(log('--format=%H%x1f%aI%x1f%s'));
  // Where a shallow clone is cut, the oldest commit seems to add every file.
  const shallow = path.join(gitDir, 'shallow');
  const cut = existsSync(shallow) ? readFileSync(shallow, 'utf8').split('\n').filter(Boolean).map((sha) => `^${sha}`) : [];
  const rulesPath = path.join(root, RULES_FILE);
  const rules = existsSync(rulesPath) ? parseRules(readFileSync(rulesPath, 'utf8')) : [];
  const mapAddedAt = (slug) =>
    log('--diff-filter=A', '--format=%aI', 'HEAD', ...cut, '--', `docs/slices/${slug}/MAP.md`)
      .trim()
      .split('\n')
      .pop() || null;
  const lines = (...args) => log(...args).split('\n').filter(Boolean);
  const intents = lines(
    `--since=${sinceIso}`,
    '--diff-filter=A',
    '--name-only',
    '--format=',
    'HEAD',
    ...cut,
    '--',
    'docs/slices/*/intent.md',
  ).map((file) => ({ slug: file.split('/')[2] }));
  const mapCommits = (slug) =>
    lines('--format=%aI', 'HEAD', ...cut, '--', `docs/slices/${slug}/MAP.md`);
  const receipts = parseReceipts(read(VERIFIER_LOG));
  // A correction is recorded with the name its author gave it, often a short one.
  const reviewFixes = new Set(
    readErrors(root)
      .filter(({ source, fix }) => source === 'codex' && fix)
      .map(({ fix }) => spawnSync('git', ['rev-parse', '-q', '--verify', '--end-of-options', `${fix}^{commit}`], { cwd: root, encoding: 'utf8' }).stdout.trim())
      .filter(Boolean),
  );
  const tickets = new Map();
  const typesOf = ({ slug, key }) => {
    const file = path.join(root, 'docs/slices', slug, 'TICKETS.md');
    if (!tickets.has(slug)) tickets.set(slug, existsSync(file) ? readFileSync(file, 'utf8') : '');
    return typesIn(tickets.get(slug), key.slice(slug.length + 1));
  };
  const causes = log(`--since=${sinceIso}`, '--format=%s%x1f%b%x1e')
    .split('\x1e')
    .map((entry) => entry.trimStart().split('\x1f'))
    .filter(([subject]) => {
      const ticket = KIND.exec(subject)?.[1] === 'fix' && ticketOf(subject);
      return ticket?.slug && asksCause(typesOf(ticket));
    })
    .map(([, body]) => causeOf(body));
  return {
    root,
    corrected: afterPass({ history, receipts, reviewFixes, sinceMs }),
    verdicts: verdictShare(receipts, sinceMs),
    causes,
    commits,
    history,
    sinceIso,
    mapAddedAt,
    intents,
    mapCommits,
    absent: absentReviews(
      read('codex-review-absent.log'),
      sinceMs,
      coveredBy(parseRecovered(read(RECOVERED_LOG)), (sha, of) =>
        spawnSync('git', ['merge-base', '--is-ancestor', sha, of], { cwd: root }).status === 0,
      ),
    ),
    blocks: guardBlocks(read('harness-blocks.log'), sinceMs),
    rules,
    firings: ruleFirings(rules, read('harness-blocks.log'), Date.now() - 90 * DAY_MS),
  };
}

async function main(argv) {
  const at = argv.indexOf('--days');
  const data = collect(process.cwd(), at >= 0 ? Number(argv[at + 1]) : 30);
  console.log(data.history.length
    ? `Cronologia Git · ${git(data.root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()} @ ${git(data.root, ['rev-parse', '--short', 'HEAD']).trim()}`
    : 'Cronologia Git · nessun commit');
  console.log(report(data));
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main(process.argv.slice(2));
