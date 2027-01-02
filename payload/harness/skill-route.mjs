// Explicit scope only. Never infer a ticket from unrelated local edits.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

import { projectConfig } from './project.mjs';

/** The files a person sees. Swift and Dart say nothing by their name: there the type `app` of the ticket does. */
export const SCREEN = /\.(?:tsx|jsx|vue|svelte|astro|css|s[ac]ss|less|html?|blade\.php|twig|erb|hbs|ejs|heex|cshtml|razor)$/;

const { sensitivePaths } = projectConfig(fileURLToPath(new URL('..', import.meta.url)));
const registry = JSON.parse(readFileSync(new URL('./skills.claude.json', import.meta.url)));
const allowed = new Set(Object.values(registry.groups).flat());
export const TYPES = JSON.parse(readFileSync(new URL('./ticket-types.json', import.meta.url)));

// The second, security verification is for what cannot be undone cheaply: personal data,
// permissions, isolation, access, money, uploaded files and migrations. An API path alone is not one.
const SENSITIVE_NAME =
  /^(db|security|dati)$|\.sql$|(?:^|\/)(?:db|database|migrations|schema|prisma)\/|auth|permission|guard|\brls|secur|tenant|rbac|abac|role[s.]|gdpr|invoice|payment|payroll|fattur|finanz|financ|billing|banking|cashflow|pric(?:e|ing)|reconciliation|employee|patient|customer|\busers?\b|document|upload|storage|signature|\bocr\b|session|token(?!s?\.(?:css|scss)$)|secret|credential|webhook|password|external-access/i;
// What a neutral file name does not reveal: who may call, and raw SQL.
const SENSITIVE_CHANGE =
  /^[+-].*(?:@(?:Roles|Public|UseGuards|PreAuthorize|Secured|RolesAllowed|AllowAnonymous|Authorize)\b|\b(?:login_required|permission_classes|permission_required|before_action|authorize!?|csrf_exempt|set_config|bypassrls)\b|\bsql\.raw\b|\$queryRawUnsafe\b)/im;

// Money and data about a person, by the names the code gives them: totalAmount, unit_price, IBAN.
const MONEY_OR_PERSON = /(?<![a-z])(?:amount|price|refund|invoice|salary|salarie|importo|importi|prezzo|prezzi|fattur[ae]|rimbors[oi]|stipendio|stipendi|iban|tax_?id|codice_?fiscale|partita_?iva|birth_?(?:date|day)|date_?of_?birth|data_?(?:di_?)?nascita|ssn|passport)s?(?![a-z])/;
const COMMENT = /^\s*(?:\/\/|\/?\*|#\s|--\s)/;
const words = (line) => line.replace(/([a-z\d])(?=[A-Z])/g, '$1_').replace(/([A-Z])(?=[A-Z][a-z])/g, '$1_').toLowerCase();
/** Changed lines of the code that decides: a page that shows a price does not, and neither does a comment. */
const touchesMoneyOrPerson = (diff) =>
  diff.split(/^(?=diff --git )/m).some((part) => !SCREEN.test(/^\+\+\+ "?b\/(.*?)"?$/m.exec(part)?.[1] ?? /^--- "?a\/(.*?)"?$/m.exec(part)?.[1] ?? '') &&
    part.split('\n').some((line) => /^[+-](?![+-]{2} )/.test(line) && !COMMENT.test(line.slice(1)) && MONEY_OR_PERSON.test(words(line.slice(1)))));

export const isTest = (file) =>
  /\.(?:spec|test)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|e2e|tests?|spec)\/|(?:^|\/)test_[^/]*\.py$|_test\.(?:go|py|exs|dart|rb)$|_spec\.rb$|Tests?\.(?:java|kt|cs|swift|php)$/.test(file);
/**
 * Files that decide the level. A test that names RLS or invoices is the proof, not the risk: it
 * counts when it is deleted, or when the ticket holds nothing else.
 */
export function riskFiles(files, exists) {
  const kept = files.filter((file) => !isTest(file) || !exists(file));
  return kept.length ? kept : files;
}

/** `diff`: the patch of the product code, tests left out. */
export function riskLevel(scope, diff = '', extra = sensitivePaths) {
  if (scope.includes('deep-audit')) return 'deep';
  if (scope.some((item) => extra.some((prefix) => item.replace(/^\.\//, '').startsWith(prefix)))) return 'sensitive';
  return scope.some((item) => SENSITIVE_NAME.test(item.replace(/^\.\//, ''))) || SENSITIVE_CHANGE.test(diff) || touchesMoneyOrPerson(diff)
    ? 'sensitive'
    : 'ordinary';
}
export function route(scope) {
  if (scope.length === 1 && scope[0] === 'self-improve') {
    return { skills: [...scope], guides: [] };
  }
  const skills = new Set();
  const guides = new Set();
  const add = (...names) => names.forEach((name) => skills.add(name));
  const as = (type) => {
    add(...TYPES[type].skills);
    TYPES[type].guides.forEach((guide) => guides.add(guide));
  };
  if (riskLevel(scope) !== 'ordinary') {
    add('security-and-hardening');
    guides.add('security');
  }
  for (const item of scope) {
    const file = item.replace(/^\.\//, '');
    if (Object.hasOwn(TYPES, item)) as(item);
    if (SCREEN.test(file) || file === 'ui') {
      as('web');
      add('playwright');
    }
    if (/(?:^|\/)(?:api|server|backend)\/|^api$/.test(file)) guides.add('api');
    if (/\.py$/.test(file)) add('pytest');
    if (/\.sql$|(?:^|\/)(?:db|database|migrations|schema|prisma)\/|^db$/.test(file)) guides.add('postgres');
    if (item === 'endpoint') {
      as('dati');
      guides.add('api');
    }
    if (['motion', 'audit'].includes(item)) add('interfaccia');
    if (item === 'bug') as('difetto');
    if (item === 'architecture') guides.add('architecture');
    if (item === 'react-perf') guides.add('react');
  }
  if (
    scope.length &&
    !scope.includes('deep-audit') &&
    !scope.includes('audit') &&
    !scope.includes('architecture')
  ) {
    add('test-driven-development');
    if (!scope.some((tag) => ['review', 'verify', 'plan'].includes(tag))) add('ponytail');
    guides.add('tdd');
  }
  return { skills: [...skills], guides: [...guides] };
}

// Observe even unexpected calls to disabled plugins, without activating them.
const observedNames = new Set([
  ...allowed,
  'caveman:caveman',
  'ponytail:ponytail',
  ...[
    'systematic-debugging',
    'test-driven-development',
    'verification-before-completion',
    'brainstorming',
    'writing-plans',
    'executing-plans',
    'using-superpowers',
    'writing-skills',
    'using-git-worktrees',
    'finishing-a-development-branch',
    'dispatching-parallel-agents',
    'requesting-code-review',
    'receiving-code-review',
    'subagent-driven-development',
  ].map((name) => 'superpowers:' + name),
]);
// Skills added by the project count too: `propose stale` reads this log.
const ownSkill = (name) => /^[a-z0-9][a-z0-9-]*$/.test(name ?? '') && existsSync(new URL(`../.claude/skills/${name}/SKILL.md`, import.meta.url));
export function record(input) {
  const skill = input.tool_input?.skill;
  if (
    input.hook_event_name !== 'PostToolUse' ||
    input.tool_name !== 'Skill' ||
    !(observedNames.has(skill) || ownSkill(skill)) ||
    !input.session_id
  )
    return null;
  const session = createHash('sha256').update(input.session_id).digest('hex').slice(0, 12);
  return { day: new Date().toISOString().slice(0, 10), session, skill };
}

const LOG = 'harness-skills.jsonl';
/** Earlier versions wrote in the git directory of each worktree, which goes away with the worktree. */
function gather(common) {
  const worktrees = path.join(common, 'worktrees');
  for (const name of existsSync(worktrees) ? readdirSync(worktrees) : []) {
    const old = path.join(worktrees, name, LOG);
    if (!existsSync(old)) continue;
    try {
      // Renamed first: of two sessions that find it, one takes it.
      const taken = `${old}.${process.pid}`;
      renameSync(old, taken);
      appendFileSync(path.join(common, LOG), `${readFileSync(taken, 'utf8').trimEnd()}\n`, { mode: 0o600 });
      rmSync(taken);
    } catch {
      // Taken by another session.
    }
  }
}

function main(args) {
  const git = (...argv) => execFileSync('git', argv, { encoding: 'utf8' }).trim();
  const common = path.resolve(git('rev-parse', '--path-format=absolute', '--git-common-dir'));
  const log = path.join(common, LOG);
  if (args[0] === '--hook') {
    const entry = record(JSON.parse(readFileSync(0, 'utf8')));
    if (!entry) return;
    gather(common);
    appendFileSync(log, JSON.stringify(entry) + '\n', { mode: 0o600 });
  } else if (args[0] === '--usage') {
    gather(common);
    const totals = new Map();
    for (const line of (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n')) {
      try {
        const { skill } = JSON.parse(line);
        if (observedNames.has(skill) || ownSkill(skill)) totals.set(skill, (totals.get(skill) ?? 0) + 1);
      } catch {
        /* Partial record. */
      }
    }
    console.log('Chiamate Skill osservate in tutti i worktree, esclusi i precaricamenti');
    console.table(Object.fromEntries(totals));
  } else {
    const { skills, guides } = route(args);
    console.log('Livello di controllo', riskLevel(args));
    console.log(
      'Skill Claude pertinenti da confermare sul ticket:',
      skills.join(', ') || 'nessuna',
    );
    console.log('Sezioni di docs/harness/CONTINUITA.md:', guides.join(', ') || 'nessuna');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main(process.argv.slice(2));
