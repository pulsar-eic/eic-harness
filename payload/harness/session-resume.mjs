// SessionStart (startup, resume, clear, compact): says where the session is rooted and on which
// branch, and lists the other worktrees, because a session's git commit/merge/push/deploy land
// on the branch of the directory it was started in. After a compaction it also
// re-injects the loop entry points, so the next turn resumes from memory and the ticket, not
// from the summary alone. Prints context only; saves nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findingHint } from './review-findings.mjs';
import { continuity } from './continuity.mjs';
import { listWorktrees } from './guard-hook.mjs';
import { workHint } from './work.mjs';
import { outdated } from './instructions.mjs';
import { projectConfig } from './project.mjs';
import { proposalHint } from './propose.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WATCH_TIMEOUT_MS = 20 * 1000;

export function sessionContext({ source, root, branch, worktrees }) {
  const lines = [
    `Sessione radicata in ${root}, ramo ${branch || 'detached'}: git commit, merge, push e deploy ` +
      'di questa sessione vanno su questo ramo.',
  ];
  const others = worktrees.filter((worktree) => worktree.path !== root);
  if (others.length) {
    lines.push(
      'Altri worktree (git e scritture permessi con `git -C <worktree>` o `cd <worktree> && ...` nello stesso comando; ' +
        'nuovo ramo: `harness/worktree.sh new <nome>`):',
      ...others.map((worktree) => `- ${worktree.path} (${worktree.branch})`),
    );
  }
  if (source === 'compact') {
    lines.push(
      'Ripresa dopo compattazione (Harness):',
      '1. mem_current_project, mem_context, mem_search "<slug> <ticket>" prima dei file.',
      '2. Rileggi TICKETS.md, FILES.md, EXIT.md del ticket in corso sotto docs/slices/.',
      '3. Discovery con graphify prima di grep/Read; regola «Blocchi» per deny e sandbox.',
    );
  }
  return lines.join('\n');
}

// Closes the loop without a person starting it (AI-native SDLC playbook, Maintain): the first
// session of the day in a checkout runs harness:watch, whose bands may write draft intents, and
// puts its values in front of the agent. A failing or slow watch never blocks the session.
export function dailyWatch({ today, lastRun, run }) {
  if (lastRun === today) return { ran: false, lines: [] };
  const result = run();
  const output = `${result.stdout ?? ''}`.trim();
  if (result.error || result.status !== 0) {
    const why = result.error?.message ?? output.split('\n').at(-1) ?? `exit ${result.status}`;
    return { ran: true, ok: false, lines: [`harness:watch non e' partito: ${String(why).slice(0, 160)}`] };
  }
  const values = output
    .split('\n')
    .filter((line) => /^\w+: /.test(line) && !line.startsWith('harness:watch'))
    .join(', ');
  const verdict = output.split('\n').find((line) => line.startsWith('harness:watch')) ?? '';
  return { ran: true, ok: true, lines: [`harness:watch di oggi: ${values}. ${verdict}`.trim()] };
}

export function inboxLine(drafts) {
  const open = drafts.filter((name) => name.endsWith('.md') && name !== 'README.md');
  return open.length
    ? `Bozze di intent da smistare in docs/harness/inbox/ (${open.length}): ${open.join(', ')}. ` +
        'Triage dell\'utente: correggere ora, pianificare o scartare.'
    : null;
}

// An empty harness asks before it assumes: the choices belong to the user.
export function setupLine({ configured }) {
  return configured
    ? null
    : 'Progetto non ancora configurato (harness.config.json). Alla prima richiesta dell\'utente carica la skill ' +
        '`avvia-progetto` con lo strumento Skill e fai le sue domande, a partire dal design system, prima di ' +
        'pianificare o scrivere prodotto. Non scegliere al posto dell\'utente.';
}

// The project changed under its instructions (a new language, a new package, another choice). The
// files are tracked, so the agent rewrites them with a command instead of a hook doing it silently.
export function driftLine(files) {
  return files.length
    ? `${files.join(' e ')} non descrive più il progetto: esegui harness/run instructions prima di un nuovo ticket e dillo all'utente.`
    : null;
}

// The files of the harness travel with the clone; programs, graphs and git hooks do not.
export function cloneLine(root, linked) {
  if (existsSync(path.join(root, 'harness/.tools/bin/engram'))) return null;
  return linked
    ? `Worktree senza i programmi dell'harness: esegui harness/worktree.sh setup ${root}.`
    : "Clone senza i programmi, i grafi e gli hook Git dell'harness: memoria e grafo non rispondono e i commit non sono controllati. " +
        "Dillo subito all'utente: deve eseguire su questa cartella l'installatore dell'harness (install.sh).";
}

function ownState(root) {
  try {
    return [setupLine(projectConfig(root)), driftLine(outdated(root)), proposalHint(root)].filter(Boolean);
  } catch (error) {
    return [`Stato del progetto non letto: ${String(error.message).slice(0, 160)}`];
  }
}

function loopContext(root, source) {
  if (source !== 'startup' && source !== 'clear') return [];
  const lines = [];
  if (source === 'startup') {
    const gitDir = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
    const stamp = path.join(path.resolve(root, gitDir.stdout.trim()), 'harness-watch-last');
    const today = new Date().toISOString().slice(0, 10);
    const lastRun = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : null;
    const watch = dailyWatch({
      today,
      lastRun,
      run: () =>
        spawnSync(process.execPath, [path.join(HERE, 'watch.mjs')], {
          cwd: root,
          encoding: 'utf8',
          timeout: WATCH_TIMEOUT_MS,
        }),
    });
    if (watch.ok) {
      try {
        writeFileSync(stamp, `${today}\n`);
      } catch {
        // Read-only .git (sandbox): the watch simply runs again next session.
      }
    }
    lines.push(...watch.lines);
  }
  const inbox = path.join(root, 'docs/harness/inbox');
  const line = existsSync(inbox) ? inboxLine(readdirSync(inbox)) : null;
  if (line) lines.push(line);
  return lines;
}

function isLinked(root) {
  const [own, common] = spawnSync('git', ['rev-parse', '--absolute-git-dir', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).stdout.split('\n');
  return Boolean(own) && own !== common;
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, 'utf8') || '{}') ?? {};
  } catch {
    // No input: still print the context.
  }
  // cwd first: with `claude -w` CLAUDE_PROJECT_DIR is the main checkout, cwd the worktree.
  const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // After a `cd` a compaction starts from a subfolder: the state is the one of its checkout.
  const root = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).stdout?.trim() || cwd;
  const branch = spawnSync('git', ['branch', '--show-current'], {
    cwd: root,
    encoding: 'utf8',
  }).stdout?.trim();
  const hints = [];
  if (!input.agent_id) {
    try {
      const hint = branch?.startsWith('wt/') ? continuity(root) : findingHint(root);
      let work = '';
      try {
        work = workHint(root, input.session_id);
      } catch (error) {
        hints.push(`Lavoro aperto non letto: ${String(error.message).slice(0, 300)}`);
      }
      if (work) hints.push(work);
      if (hint) hints.push(...(work ? [] : ['Solo per ripresa, non avviare lavoro autonomamente.']), hint);
    } catch {
      hints.push('Ripresa da verificare manualmente con harness/run resume.');
    }
  }
  const context = [
    sessionContext({ source: input.source, root, branch, worktrees: listWorktrees(root) }),
    ...hints,
    ...(process.env.HARNESS_VERIFY_CHILD || input.agent_id ? [] : [cloneLine(root, isLinked(root))].filter(Boolean)),
    ...(process.env.HARNESS_VERIFY_CHILD || input.agent_id ? [] : ownState(root)),
    ...(process.env.HARNESS_VERIFY_CHILD ? [] : loopContext(root, input.source)),
  ].join('\n');
  process.stdout.write(
    `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } })}\n`,
  );
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
