// harness/run propose: how the harness improves itself. An agent writes a proposal, a person
// approves it, one command takes it back. Learning from Hermes Agent (NousResearch), with two
// differences: nothing is written without a yes, and what checks the work can never be a target.
//
//   propose new <file.json>          { target, old, new, why, evidence: [..], expect, case }
//   propose try <id> [--runs 3]      the case with and without the change, in throwaway copies
//                                    and, when it helps, the cases of the changes approved before
//   propose list | show <id>
//   propose approve <id> [--untested '<reason>'] | reject <id> | rollback <id>
//                                    the guard asks the user before try, approve and rollback
//   propose stale                    project skills that nobody loaded in 60 days
//
// Proposals and ledger live in the common .git directory: every worktree sees the same ones and no
// ticket carries them by mistake.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { appendRecord } from './errors.mjs';
import { MARKS } from './instructions.mjs';
import { CONFIG_FILE, projectConfig } from './project.mjs';
import { MAX_RUNS, MIN_RUNS, TARGETS, caseProblems, protect, trial } from './trial.mjs';
import { unsafe } from './unsafe-text.mjs';

const DAY_MS = 86400000;
export const STALE_DAYS = 60;
const sha = (text) => createHash('sha256').update(text).digest('hex');

const MANAGED = [['<!-- HARNESS:START -->', '<!-- HARNESS:END -->'], MARKS];
// Dates, commits and ticket numbers tell a story; a rule says what to do next time.
const LOG_LIKE = /\b[0-9a-f]{40}\b|\bT\d+[a-z]?\b.*\bT\d+[a-z]?\b/;

const places = (root) => {
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  return { dir: path.join(common, 'harness-proposals'), ledger: path.join(common, 'harness-improvements.jsonl'), install: path.join(common, 'harness-install/state.json'), common };
};
const readJson = (file, other) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return other;
  }
};

/** The text of the target, or null when it does not exist. Never through a link. */
function current(root, target) {
  for (let at = target; at !== '.'; at = path.posix.dirname(at)) {
    if (lstatSync(path.join(root, at), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${at} è un collegamento: non lo modifico.`);
  }
  const file = path.join(root, target);
  if (!existsSync(file)) return null;
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  // Written back, every byte that is not UTF-8 would be lost.
  if (!Buffer.from(text).equals(bytes)) throw new Error(`${target} non è testo UTF-8: convertilo prima di modificarlo.`);
  return text;
}

export function changed(before, { old, new: text }) {
  if (!old) {
    if (before) throw new Error('Il file esiste: indica in «old» il testo da sostituire.');
    return text;
  }
  if (before === null || before.split(old).length !== 2) throw new Error('«old» deve comparire una sola volta nel file.');
  return before.replace(old, () => text);
}

/** Why a proposal cannot be accepted, in words its author can act on. */
export function problems(root, proposal) {
  const { target, old = '', new: text, why, evidence, expect } = proposal ?? {};
  const found = [];
  const rule = TARGETS.find((item) => typeof target === 'string' && item.match.test(target));
  if (!rule) return [`bersaglio non ammesso: ${target}. Si possono migliorare istruzioni, regole e skill, mai guardie, permessi, verifier o test.`];
  if (typeof text !== 'string' || typeof old !== 'string') return ['«new» e «old» devono essere testo'];
  if (/^\.(?:claude|agents)\/skills\/(?:implementa|avvia-progetto|self-improve)\//.test(target)) found.push('questa skill governa i controlli: la cambia solo l’utente');
  if (readJson(places(root).install, {}).owned?.[target]) found.push('questo file appartiene al pacchetto e un aggiornamento lo sostituirebbe: aggiungi una regola o una skill del progetto');
  if (typeof why !== 'string' || why.trim().length < 20) found.push('«why»: la causa comune, in una frase');
  if (typeof expect !== 'string' || expect.trim().length < 10) found.push('«expect»: che cosa si vedrà se funziona');
  if (!Array.isArray(evidence) || !evidence.length || !evidence.every((item) => typeof item === 'string' && item.trim().length >= 10)) found.push('«evidence»: almeno un fatto osservato (comando ed esito, correzione dell’utente, file)');
  found.push(...unsafe(text).map((name) => `testo rifiutato: ${name}`));
  if (LOG_LIKE.test(text)) found.push('scrivi la regola, non la cronaca: togli commit e numeri di ticket');
  if (proposal.case !== undefined) found.push(...caseProblems(proposal.case, text));
  let before = null;
  let after = null;
  try {
    before = current(root, target);
    after = changed(before, { old, new: text });
    for (const [open, close] of MANAGED) {
      const block = (value) => (value?.includes(open) ? value.slice(value.indexOf(open), value.indexOf(close)) : '');
      if (block(before) !== block(after)) found.push('il testo fra i segni HARNESS è generato: scrivi fuori, oppure usa harness.config.json');
    }
  } catch (error) {
    found.push(error.message);
  }
  if (after !== null && after.length > rule.limit && after.length >= (before?.length ?? 0)) found.push(`${target} diventerebbe di ${after.length} caratteri, il limite è ${rule.limit}: unisci o togli voci nella stessa proposta`);
  if (/SKILL\.md$/.test(target) && after !== null && !/^---\r?\nname: [a-z0-9-]+\r?\ndescription: \S[^\n]*\r?\n/.test(after)) found.push('una skill comincia con name e description');
  return found;
}

export function add(root, proposal, now = new Date()) {
  const found = problems(root, proposal);
  if (found.length) throw new Error(`Proposta non accettata:\n- ${found.join('\n- ')}`);
  const { dir } = places(root);
  const { target, old = '', new: text, why, evidence, expect, case: evalCase } = proposal;
  const id = sha(JSON.stringify([target, old, text])).slice(0, 8);
  mkdirSync(dir, { recursive: true });
  const before = current(root, target);
  writeFileSync(path.join(dir, `${id}.json`), `${JSON.stringify({ id, created: now.toISOString(), target, old, new: text, why, evidence, expect, case: evalCase, base: before === null ? null : sha(before) }, null, 1)}\n`, { mode: 0o600 });
  return id;
}

export function list(root) {
  const { dir } = places(root);
  return existsSync(dir) ? readdirSync(dir).filter((name) => /^[0-9a-f]{8}\.json$/.test(name)).map((name) => readJson(path.join(dir, name), null)).filter(Boolean).sort((a, b) => a.created.localeCompare(b.created)) : [];
}

function find(root, id) {
  const proposal = list(root).find((item) => item.id === id);
  if (!proposal) throw new Error(`Proposta ${id} assente. Vedi harness/run propose list.`);
  return proposal;
}

const readLedger = (root) => {
  const { ledger } = places(root);
  return (existsSync(ledger) ? readFileSync(ledger, 'utf8') : '').split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)].filter(Boolean);
    } catch {
      return []; // A torn line must not take the way back from the others.
    }
  });
};
// Written before the file: without a record there is no change, because there would be no way back.
const record = (root, entry) => {
  const { ledger } = places(root);
  appendRecord(ledger, `${JSON.stringify(entry)}\n`);
};

const caseFile = (id) => `evals/harness/proposta-${id}.json`;
const score = ({ before, after, runs, verdict, lost = [], weak = [], protected: safe = [] }) =>
  [
    `senza ${before}/${runs}, con ${after}/${runs}: ${lost.length ? `migliora, ma rompe la modifica approvata ${lost.join(', ')}` : verdict}`,
    ...(lost.length ? [] : safe.length ? [`funzionano ancora le modifiche approvate prima (${safe.length - weak.length})`] : []),
    ...(weak.length ? [`${weak.join(', ')} non funzionava già prima`] : []),
  ].join('; ');

/** The cases of the approved changes, kept in the project: what the next change must not break. */
function approvedCases(root) {
  const dir = path.join(root, 'evals/harness');
  return (existsSync(dir) ? readdirSync(dir).sort() : []).flatMap((name) => {
    const id = /^proposta-([0-9a-f]{8})\.json$/.exec(name)?.[1];
    if (!id) return [];
    const evalCase = readJson(path.join(dir, name), null);
    // `source` is the reason in the words of its author: no agent reads it as an instruction.
    const found = caseProblems(evalCase && { ...evalCase, source: undefined });
    if (found.length) throw new Error(`evals/harness/${name} non si può riprovare: ${found.join('; ')}`);
    return [{ id, evalCase }];
  });
}

/** Text of the target now and after the change; a proposal written on another text is refused. */
function versions(root, proposal) {
  const before = current(root, proposal.target);
  if ((before === null ? null : sha(before)) !== proposal.base) throw new Error(`${proposal.target} è cambiato dopo la proposta: riscrivila sul testo di adesso.`);
  return { before, after: changed(before, proposal) };
}

export async function tryOut(root, id, runs = MIN_RUNS) {
  const proposal = find(root, id);
  if (!proposal.case) throw new Error('Questa proposta non ha un caso da provare: registrala di nuovo con «case», ricavato dall’errore vero. Vedi la skill self-improve.');
  if (!Number.isInteger(runs) || runs < MIN_RUNS || runs > MAX_RUNS) throw new Error(`--runs: da ${MIN_RUNS} a ${MAX_RUNS}.`);
  if (existsSync(path.join(root, CONFIG_FILE)) && !projectConfig(root).configured) throw new Error('Progetto non ancora configurato: nella prova l’agente chiederebbe le scelte iniziali invece di lavorare. Prima avvia-progetto.');
  const found = caseProblems(proposal.case, proposal.new);
  if (found.length) throw new Error(found.join('\n'));
  const { before, after } = versions(root, proposal);
  const cases = approvedCases(root);
  const result = await trial(root, proposal.case, proposal.target, before, after, runs);
  if (result.verdict === 'migliora' && cases.length) {
    Object.assign(result, await protect(root, cases, proposal.target, before, after), { protected: cases.map((item) => item.id) });
    if (result.lost.length) result.verdict = 'rompe';
  }
  // It takes minutes, and meanwhile the user may have decided.
  if (list(root).find((item) => item.id === id)?.created !== proposal.created) throw new Error(`${id} è stata decisa o registrata di nuovo durante la prova: questo risultato non vale.`);
  writeFileSync(path.join(places(root).dir, `${id}.json`), `${JSON.stringify({ ...proposal, trial: result }, null, 1)}\n`, { mode: 0o600 });
  return result;
}

/** `untested`: the words of the user, who may want a change nobody measured. */
export function approve(root, id, now = new Date(), untested = '') {
  const proposal = find(root, id);
  if (untested ? untested.trim().length < 10 : proposal.trial?.verdict !== 'migliora') {
    throw new Error(
      `${proposal.trial ? `Prova: ${score(proposal.trial)}. Resta il testo di prima.` : `Mai provata: harness/run propose try ${id}.`} Se l'utente la vuole comunque: harness/run propose approve ${id} --untested '<il suo motivo>'`,
    );
  }
  const later = untested ? [] : approvedCases(root).filter((item) => !proposal.trial.protected?.includes(item.id));
  if (later.length) throw new Error(`Dopo la prova è stata approvata ${later.map((item) => item.id).join(', ')}: le due modifiche insieme non sono mai state provate. Ripeti harness/run propose try ${id}.`);
  const { before, after } = versions(root, proposal);
  // The rules may have changed since it was written.
  const found = problems(root, proposal);
  if (found.length) throw new Error(`Proposta non più valida:\n- ${found.join('\n- ')}`);
  // The case that proved it stays with the project and says when the improvement is lost.
  const kept = proposal.trial?.verdict === 'migliora' ? `${JSON.stringify({ source: proposal.why, ...proposal.case }, null, 1)}\n` : null;
  record(root, { ts: now.toISOString(), action: 'approve', id, target: proposal.target, why: proposal.why, expect: proposal.expect, trial: proposal.trial, untested: untested || undefined, evalHash: kept ? sha(kept) : undefined, before, hash: sha(after) });
  if (kept) {
    mkdirSync(path.join(root, 'evals/harness'), { recursive: true });
    writeFileSync(path.join(root, caseFile(id)), kept);
  }
  mkdirSync(path.dirname(path.join(root, proposal.target)), { recursive: true });
  writeFileSync(path.join(root, proposal.target), after);
  rmSync(path.join(places(root).dir, `${id}.json`));
  return proposal;
}

export function reject(root, id, now = new Date()) {
  const proposal = find(root, id);
  record(root, { ts: now.toISOString(), action: 'reject', id, target: proposal.target, why: proposal.why });
  rmSync(path.join(places(root).dir, `${id}.json`));
  return proposal;
}

export function rollback(root, id, now = new Date()) {
  const entries = readLedger(root).filter((entry) => entry.id === id && entry.action !== 'reject');
  // The ledger is one for all the worktrees, the file is not: the text says whether it is active here.
  const text = entries.length ? current(root, entries[0].target) : null;
  const last = entries.findLast((entry) => entry.action === 'approve' && text !== null && entry.hash === sha(text));
  if (!last) throw new Error(entries.at(-1)?.action === 'approve' ? `${entries[0].target} è stato modificato dopo: annulla a mano con Git.` : `Nessuna modifica attiva con id ${id}.`);
  record(root, { ts: now.toISOString(), action: 'rollback', id, target: last.target });
  if (last.before === null) rmSync(path.join(root, last.target));
  else writeFileSync(path.join(root, last.target), last.before);
  const kept = path.join(root, caseFile(id));
  if (last.evalHash && existsSync(kept) && sha(readFileSync(kept, 'utf8')) === last.evalHash) rmSync(kept);
  return last;
}

/** Skills born from an approved proposal and not loaded for STALE_DAYS: candidates for removal. */
export function stale(root, now = Date.now()) {
  const { common } = places(root);
  const logs = [common, ...(existsSync(path.join(common, 'worktrees')) ? readdirSync(path.join(common, 'worktrees')).map((name) => path.join(common, 'worktrees', name)) : [])];
  const used = new Map();
  for (const dir of logs) {
    const file = path.join(dir, 'harness-skills.jsonl');
    for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []) {
      try {
        const { day, skill } = JSON.parse(line);
        if (!used.has(skill) || used.get(skill) < day) used.set(skill, day);
      } catch {
        // A torn line.
      }
    }
  }
  const born = new Map();
  for (const entry of readLedger(root)) {
    const name = /^\.claude\/skills\/([a-z0-9-]+)\/SKILL\.md$/.exec(entry.target)?.[1];
    if (name && entry.action === 'approve' && entry.before === null) born.set(name, entry.ts);
    if (name && entry.action === 'rollback') born.delete(name);
  }
  return [...born].filter(([name, ts]) => existsSync(path.join(root, `.claude/skills/${name}/SKILL.md`)) && now - Math.max(Date.parse(ts), Date.parse(used.get(name) ?? ts)) > STALE_DAYS * DAY_MS).map(([name]) => name);
}

/** One line for the start of a session, or null. */
export function proposalHint(root) {
  const open = list(root);
  const old = stale(root);
  const lines = [];
  if (open.length) lines.push(`Miglioramenti proposti in attesa dell'utente (${open.length}): ${open.map((item) => `${item.id} ${item.target}`).join(', ')}. Mostrali con harness/run propose show <id>: approva solo l'utente.`);
  if (old.length) lines.push(`Skill del progetto non usate da ${STALE_DAYS} giorni: ${old.join(', ')}. Proponi all'utente di toglierle.`);
  return lines.length ? lines.join('\n') : null;
}

function show({ id, target, why, expect, evidence, old, new: text, case: evalCase, trial: result }) {
  const mark = (value, sign) => value.replace(/\n$/, '').split('\n').map((line) => `${sign} ${line}`).join('\n');
  return [`${id} · ${target}`, `Perché: ${why}`, ...evidence.map((item) => `Prova: ${item}`), `Atteso: ${expect}`, result ? `Provata: ${score(result)}` : 'Non ancora provata', ...(evalCase ? [`Caso: ${evalCase.prompt}`, ...(evalCase.check ? [`Controllo nascosto: ${evalCase.check.run.join(' ')}`, ...Object.entries(evalCase.check.files).map(([name, body]) => mark(`${name}\n${body}`, '|'))] : [])] : []), '', ...(old ? [mark(old, '-')] : []), mark(text, '+')].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const [action = 'list', id, option, value] = process.argv.slice(2);
  const run = async () => {
    if (process.env.HARNESS_VERIFY_CHILD || (process.env.HARNESS_RUN_TICKET && !['list', 'show'].includes(action))) throw new Error('Durante un ticket o una verifica le istruzioni non si toccano: proponi alla chiusura.');
    if (action === 'new') console.log(`Proposta ${add(root, JSON.parse(readFileSync(id ?? 0, 'utf8')))} registrata. Nulla è cambiato: mostrala all'utente.`);
    else if (action === 'show') console.log(show(find(root, id)));
    else if (action === 'try') {
      if (option && option !== '--runs') throw new Error('Uso: harness/run propose try <id> [--runs 3]');
      const result = await tryOut(root, id, option ? Number(value) : MIN_RUNS);
      console.log([`Prova di ${id}: ${score(result)}`, ...result.failures.map((item) => `- con la modifica: ${item}`), result.verdict === 'migliora' ? 'Mostra il risultato all’utente: approva solo dopo il suo sì.' : 'Resta il testo di prima: correggi la proposta o scartala.'].join('\n'));
      process.exitCode = result.verdict === 'migliora' ? 0 : 1;
    } else if (action === 'approve') console.log(`Applicata a ${approve(root, id, new Date(), option === '--untested' ? (value ?? '') || '-' : '').target}. Per tornare indietro: harness/run propose rollback ${id}`);
    else if (action === 'reject') console.log(`Scartata: ${reject(root, id).target}`);
    else if (action === 'rollback') console.log(`Ripristinato ${rollback(root, id).target}`);
    else if (action === 'stale') console.log(stale(root).join('\n') || 'Nessuna skill inutilizzata.');
    else if (action === 'list') console.log(list(root).map((item) => `${item.id} · ${item.target} · ${item.trial ? score(item.trial) : 'non provata'} · ${item.why}`).join('\n') || 'Nessuna proposta in attesa.');
    else throw new Error('Uso: harness/run propose new|list|show|try|approve|reject|rollback|stale [id]');
  };
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
