import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { snapshot } from './continuity.mjs';
import { lessonsDue } from './errors.mjs';
import { retryHint } from './retry.mjs';
import { exitWarning, nextTicket } from './next-ticket.mjs';
import { currentCheckpoint, checkpoint } from './checkpoint.mjs';
import { busy, lock } from './run-lock.mjs';
import { endNotes } from './work.mjs';

function inspect(cwd, arg) {
  const state = snapshot(cwd, arg);
  if (!state.slug) return state;
  const last = currentCheckpoint(cwd);
  const done = new Set(state.passed);
  const unfinished = last?.phase !== 'COMPLETED' && last?.ticket;
  const allowed = (t) => !t.waits && t.blockedBy.every((id) => done.has(id));
  const waiting = state.tickets.find((t) => state.pending.includes(t.id) && allowed(t));
  const resume = state.tickets.find(
    (t) => t.id === unfinished && allowed(t) && (!done.has(t.id) || last.due || last.phase === 'REVIEWING'),
  );
  // A delivered ticket that waits for the user holds only the ones that need it.
  const stuck = state.pending.filter((id) => !state.tickets.find((t) => t.id === id)?.waits);
  const target = resume ?? (stuck.length ? waiting : nextTicket(state.tickets, done));
  const ticket = target?.id;
  const phase = done.has(ticket)
    ? 'REVIEWING'
    : state.commits.has(ticket)
      ? 'VERIFYING'
      : 'IMPLEMENTING';
  const text = [state.text, done.size + '/' + state.tickets.length + ' PASS registrati.'];
  text.push(...state.tickets.filter((t) => t.waits).map((t) => `${t.id} aspetta una risposta: ${t.waits}`));
  if (!state.ready) text.push('Avvio sospeso. Controlla piano, stato, ramo e review.');
  else if (ticket) text.push('Passo operativo ' + phase + ' ' + ticket + '.');
  else text.push('Nessun ticket avviabile. Controlla dipendenze, review e chiusura.');
  const note = state.ready && lessonsDue(cwd);
  if (note) text.push(note);
  if (state.ready && phase === 'IMPLEMENTING' && ticket) {
    const exit = path.join(state.root, 'docs/slices', state.slug, 'EXIT.md');
    const warning = exitWarning(readFileSync(exit, 'utf8'));
    if (warning) text.push(warning);
  }
  return { ...state, ticket, phase, text: text.join('\n') };
}

function launch(state, interactive) {
  const { root, slug, ticket, phase } = state;
  const prompt = `Carica la skill implementa. Riprendi solo ${slug} ${ticket}, fase ${phase}, nel checkout corrente.
Esegui harness/run resume ${slug} e riconcilia Git, RESUME.md, test e review. Nessun nuovo Wayfinder.
Rispetta FILES.md, EXIT.md e le regole del progetto. Non ripetere commit, prove valide o review già svolte.
Solo se devi scrivere codice, carica la skill ponytail e implementa con TDD. Usa Caveman per la sintesi, conserva prove ed errori integrali. Escludi Ponytail da verifica e review.
Per ogni errore corretto scrivi la lezione con harness/run errors lesson, o che non insegna nulla. Per errori ricorrenti o correzioni esplicite usa self-improve in chiusura solo per proposte, senza leggere transcript o modificare file. Rispetta sempre gli stop.
Esegui i test del ticket e la verifica UI reale quando pertinente.
Dopo il commit del ticket controlla harness/run risk e harness/run verify ${slug} ${ticket} con il livello richiesto.
Serve il PASS indipendente. Completa la review Codex secondo REVIEW.md una sola volta.
Su errore, permesso assente, decisione aperta, BLOCK o prova incompleta fermati e indica cosa manca.
Non chiudere la slice. Solo a verifiche e review concluse esegui harness/run checkpoint COMPLETED ${ticket}.
Non avviare altri ticket o harness/run start. Nessun cambio ramo, push, merge, deploy o modifica dell'harness.`;
  const result = spawnSync('claude', [...(interactive ? [] : ['-p']), '--model', 'opus', prompt], {
    cwd: root,
    env: { ...process.env, HARNESS_RUN_SLUG: slug, HARNESS_RUN_TICKET: ticket, HARNESS_CODEX_STOP_GATE: '1' },
    stdio: interactive ? 'inherit' : ['ignore', 'inherit', 'inherit'],
  });
  if (result.status !== 0)
    throw new Error(
      'Claude Code interrotto: ' + (result.error?.code ?? result.signal ?? result.status),
    );
}

function main(args) {
  const status = args.includes('--status');
  const dry = args.includes('--dry-run');
  const all = args.includes('--all');
  const interactive = args.includes('--interactive');
  const positional = args.filter(
    (a) => !['--status', '--dry-run', '--all', '--interactive'].includes(a),
  );
  const [arg] = positional;
  if (positional.length > 1 || (arg !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(arg)))
    throw new Error('Uso: harness/run start [numero|slug] [--dry-run] [--all] [--interactive]');
  const cwd = process.cwd();
  if (status || dry) {
    const state = inspect(cwd, arg);
    console.log(state.text);
    if (busy(cwd, 'start')) console.log('Coordinatore attivo.');
    if (busy(cwd, 'verify')) console.log('Verifier attivo.');
    return state.slug ? 0 : 2;
  }
  if (interactive && !process.stdin.isTTY) throw new Error('Usa --interactive da un terminale.');
  if (process.env.HARNESS_VERIFY_CHILD || process.env.HARNESS_RUN_TICKET)
    throw new Error('Avvio ricorsivo vietato');
  const since = new Date().toISOString();
  const release = lock(cwd, 'start');
  if (!release) {
    console.error('Coordinatore attivo. Nessun secondo avvio.');
    return 75;
  }
  try {
    let state = inspect(cwd, arg);
    console.log(state.text);
    const seen = new Set();
    while (state.ready && state.ticket) {
      if (busy(cwd, 'verify')) {
        console.error('Verifier attivo. Attendi il risultato.');
        return 75;
      }
      const { slug, ticket, phase } = state;
      if (seen.has(ticket)) throw new Error('Nessun avanzamento. Controlla la ripresa.');
      seen.add(ticket);
      if (currentCheckpoint(cwd)?.ticket !== ticket) checkpoint(cwd, phase, ticket);
      if (interactive)
        console.log('Esci da Claude al termine del ticket per restituire il controllo.');
      try {
        launch(state, interactive);
      } finally {
        const due = lessonsDue(cwd);
        if (due) console.log(due);
        const again = retryHint(cwd, slug, ticket);
        if (again) console.log(again);
      }
      const after = inspect(cwd, slug);
      console.log(after.text);
      const last = currentCheckpoint(cwd);
      if (
        !after.passed?.includes(ticket) ||
        last?.ticket !== ticket ||
        last.phase !== 'COMPLETED' ||
        !after.ready ||
        busy(cwd, 'verify')
      )
        throw new Error(
          'Ticket sospeso. Controlla PASS, checkpoint, review e stato del piano prima di avanzare.',
        );
      if (JSON.stringify(after.tickets) !== JSON.stringify(state.tickets))
        throw new Error('Piano ticket cambiato. Ricontrolla Wayfinder.');
      for (const note of endNotes({ root: cwd, slug, tickets: [ticket], since })) console.log(note);
      if (!all || after.passed.length === after.tickets.length) return 0;
      state = after;
    }
    return 2;
  } finally {
    release();
  }
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
