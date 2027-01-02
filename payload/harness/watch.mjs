#!/usr/bin/env node
// harness/run watch: closes the loop (AI-native SDLC playbook, Maintain). Detection stays
// deterministic: the metrics of harness:metrics against the bands in harness/bands.json.
// A breached band writes a draft intent.md into the inbox for the user to triage (fix now,
// schedule, dismiss); nothing here calls a model or touches code.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CONFIG_PATHS, EVALS_STAMP, configDigest, currentEvals, loadCases } from './evals.mjs';
import { collect, measure } from './metrics.mjs';

export function breaches(values, bands) {
  return bands
    .filter((band) => {
      const value = values[band.metric];
      if (value === null || value === undefined) return false;
      return (band.below !== undefined && value < band.below) || (band.above !== undefined && value > band.above);
    })
    .map((band) => ({ ...band, value: values[band.metric] }));
}

const show = (value) => (value > 0 && value < 1 ? `${Math.round(value * 100)}%` : String(value));

export function draftIntent(breach, { date, windowDays, evidence }) {
  const limit = breach.below !== undefined ? `sotto ${show(breach.below)}` : `sopra ${show(breach.above)}`;
  return `# Intent: ${breach.title}

Autore: harness:watch. Data: ${date}. Origine: anomalia (harness:watch). Stato: bozza da triare.

## Problema
\`${breach.metric}\` vale ${show(breach.value)} negli ultimi ${windowDays} giorni, soglia ${limit}
(\`harness/bands.json\`).
${evidence ? `\nProva: ${evidence}\n` : ''}
## Esito voluto
La metrica torna dentro la banda senza indebolire un gate.

## Utenti e sistemi toccati
Harness: ${breach.hint}

## Vincoli
Nessuna modifica al codice da questa bozza. Triage dell'utente: correggere ora, pianificare
(si sposta in \`docs/slices/<slug>/intent.md\`), oppure scartare (e, se e' rumore, ritoccare la banda).

## Domande aperte
- La soglia e' giusta o la banda va tarata?
`;
}

// One open draft per metric: an untriaged draft from an earlier day already says it (the daily
// SessionStart run wrote 2026-10-03- and 2026-10-04-absentReviews.md side by side).
export function watch({ values, bands, windowDays, inbox, date, evidence = {}, exists, write, pending = [] }) {
  const written = [];
  for (const breach of breaches(values, bands)) {
    const file = path.join(inbox, `${date}-${breach.metric}.md`);
    if (exists(file) || pending.some((name) => name.endsWith(`-${breach.metric}.md`))) continue;
    write(file, draftIntent(breach, { date, windowDays, evidence: evidence[breach.metric] }));
    written.push(file);
  }
  return written;
}

// One line, because the SessionStart hook keeps only the first. A draft written in the past does
// not mean the band holds today, and a band back inside its limits makes its drafts disposable.
export function verdict({ values, bands, written, pending }) {
  const out = breaches(values, bands);
  const recovered = bands
    .filter(({ metric }) => values[metric] != null && !out.some((breach) => breach.metric === metric))
    .flatMap(({ metric }) => pending.filter((name) => name.endsWith(`-${metric}.md`)));
  return (
    'harness:watch: ' +
    [
      out.length
        ? `fuori banda ${out.map((breach) => `${breach.metric} ${show(breach.value)}`).join(', ')}`
        : 'tutte le bande rispettate',
      written.length && `nuove bozze: ${written.map((file) => path.basename(file)).join(', ')}`,
      recovered.length && `rientrate, scartabili: ${recovered.join(', ')}`,
    ]
      .filter(Boolean)
      .join('. ')
  );
}

// The last full harness:evals run against the configuration files changed since its commit.
export function evalsState(root) {
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const stampFile = path.join(
    path.resolve(root, git(['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim()),
    EVALS_STAMP,
  );
  let stamp = null;
  try {
    stamp = JSON.parse(readFileSync(stampFile, 'utf8'));
  } catch {
    // No run yet, or an unreadable stamp.
  }
  const diff = stamp ? git(['diff', '--name-only', stamp.commit, 'HEAD', '--', ...CONFIG_PATHS]) : null;
  const changed = diff?.status === 0 ? diff.stdout.split('\n').filter(Boolean) : [];
  const count = loadCases(path.join(root, 'evals/harness')).length;
  // Never run is not a regression: a new project has nothing to compare with (doctor says so).
  const stale = stamp ? (currentEvals(stamp, configDigest(root), count) ? 0 : 1) : null;
  if (stale && !changed.length) changed.push(`configurazione locale da verificare (${count} casi)`);
  if (!stamp) return { stale, evidence: null };
  const evidence = stamp.passed !== stamp.total
    ? `ultimo giro ${stamp.passed}/${stamp.total} al commit ${String(stamp.commit).slice(0, 8)}`
    : `cambiati dopo ${String(stamp.commit).slice(0, 8)}: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', …' : ''}`;
  return { stale, evidence };
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const config = JSON.parse(readFileSync(path.join(here, 'bands.json'), 'utf8'));
  const data = collect(process.cwd(), config.windowDays);
  const measured = measure(data);
  const evals = evalsState(data.root);
  measured.values.evalsStale = evals.stale;
  const inbox = path.join(data.root, config.inbox);
  const date = new Date().toISOString().slice(0, 10);
  const pending = existsSync(inbox) ? readdirSync(inbox) : [];
  const written = watch({
    values: measured.values,
    bands: config.bands,
    windowDays: config.windowDays,
    inbox,
    date,
    evidence: {
      repeatedDeny: measured.topDenyRule ? `regola "${measured.topDenyRule}"` : null,
      evalsStale: evals.evidence,
    },
    exists: existsSync,
    pending,
    write: (file, text) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    },
  });
  for (const [metric, value] of Object.entries(measured.values)) {
    console.log(`${metric}: ${value === null ? '-' : show(value)}`);
  }
  console.log(verdict({ values: measured.values, bands: config.bands, written, pending }));
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
