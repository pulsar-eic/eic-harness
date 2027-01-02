// harness/run instructions [--check]: the part of CLAUDE.md and AGENTS.md that belongs to this
// project, written from harness.config.json and from the build files. Same input, same text: running
// it again changes nothing. Everything outside the two markers stays as the user wrote it.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { applyProfiles, chosen, typesOf } from './profiles.mjs';
import { projectConfig } from './project.mjs';
import { detectStacks, languages, projectFiles, verifyCommands } from './stack.mjs';

export const FILES = ['CLAUDE.md', 'AGENTS.md'];
export const MARKS = ['<!-- HARNESS:PROJECT:START -->', '<!-- HARNESS:PROJECT:END -->'];

// Only what the project declared it has. A command line tool does not read rules about screens.
export const TRAITS = {
  database: [
    'Non modificare migration già applicate: creane una in avanti.',
    'SQL grezzo solo se parametrizzato, giustificato accanto alla query e testato.',
  ],
  money: ['Denaro, quantità, percentuali e misure con decimali esatti, mai in virgola mobile.'],
  'personal-data': ['Dati personali: accesso minimo, mai nei log, nelle fixture o nei messaggi di errore.'],
  api: ['Ogni nuovo punto di accesso ha test per input non valido e per utente senza permesso.'],
  library: ['L’interfaccia pubblica è un contratto: un cambiamento incompatibile si dichiara e si versiona.'],
  offline: ['Le funzioni principali restano usabili senza rete e i conflitti di sincronizzazione sono testati.'],
};

export function render(root, config = projectConfig(root)) {
  const files = projectFiles(root);
  const units = detectStacks(root, files);
  const { status, source } = config.designSystem;
  const lines = ['## Questo progetto', ''];
  const add = (text) => lines.push(`- ${text}`);
  if (config.description) add(config.description);
  const kinds = chosen(config);
  if (kinds.length) add(`Tipo di progetto: ${kinds.map((kind) => kind.label).join(', ')}. Tipi di ticket: ${typesOf(config).map((type) => `\`${type}\``).join(', ')}.`);
  const used = languages(files);
  if (used.length) add(`Linguaggi: ${used.join(', ')}.`);
  if (units.length) add(`Struttura: ${units.map((unit) => `${unit.label} in \`${unit.dir}\``).join(', ')}.`);
  const commands = verifyCommands(root, config);
  add(commands.length ? `Test e controlli: ${commands.map((command) => `\`${command}\``).join(', ')}.` : 'Nessun comando di test: il primo ticket che scrive codice lo introduce.');
  if (config.setupCommands.length) add(`Preparazione: ${config.setupCommands.map((command) => `\`${command}\``).join(', ')}.`);
  add(`Testi per gli utenti in ${config.userLanguage ?? 'lingua da decidere'}, codice e commenti in ${config.codeLanguage}.`);
  if (status === 'existing' || status === 'created') add(`L’interfaccia segue \`${source}\`: carica \`interfaccia\` prima di toccarla. Si cambia solo su richiesta dell’utente.`);
  if (config.tenantColumn) add(`Dati separati per cliente con \`${config.tenantColumn}\`: ogni accesso conserva l’isolamento e ha un test negativo.${config.tenantPolicy ? ` Ogni policy confronta \`${config.tenantColumn} = ${config.tenantPolicy}\`.` : ''}`);
  for (const kind of kinds) for (const proof of kind.proofs) add(proof);
  for (const trait of config.traits) for (const text of TRAITS[trait] ?? []) add(text);
  for (const rule of config.rules) add(rule);
  return `${MARKS[0]}\n${lines.join('\n')}\n${MARKS[1]}`;
}

function damaged(text) {
  const times = MARKS.map((mark) => text.split(mark).length - 1);
  return Math.max(...times) > 1 || times[0] !== times[1] || text.indexOf(MARKS[1]) < text.indexOf(MARKS[0]);
}

/** The text with the block in its place. Markers that do not pair are refused: between them there may be words of the user. */
export function placed(text, block) {
  if (damaged(text)) throw new Error(`i segni ${MARKS.join(' e ')} devono esserci una volta sola, in quest'ordine: sistemali a mano, tra l'uno e l'altro il testo viene riscritto`);
  const start = text.indexOf(MARKS[0]);
  const end = text.indexOf(MARKS[1]);
  if (start >= 0) return text.slice(0, start) + block + text.slice(end + MARKS[1].length);
  return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
}

/** The instruction files that no longer say what the project is. Nothing to say before the choices. */
export function outdated(root, config = projectConfig(root)) {
  if (!config.configured) return [];
  const block = render(root, config);
  return FILES.filter((name) => {
    const file = path.join(root, name);
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    return damaged(text) || !text.includes(block);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
  const config = projectConfig(root);
  const stale = outdated(root, config);
  const skills = () => applyProfiles(root, config) && console.log('Skill del profilo aggiornate: valgono dalla prossima sessione.');
  if (!config.configured) {
    console.error('Progetto non configurato: prima la skill avvia-progetto.');
    process.exitCode = 2;
  } else if (!stale.length) {
    if (!process.argv.includes('--check')) skills();
    console.log('Istruzioni del progetto aggiornate.');
  }
  else if (process.argv.includes('--check')) {
    console.error(`Istruzioni del progetto da aggiornare: ${stale.join(', ')}. Esegui harness/run instructions.`);
    process.exitCode = 1;
  } else {
    const block = render(root, config);
    // All of them are read before one is written.
    const texts = stale.map((name) => {
      const file = path.join(root, name);
      try {
        return [file, placed(existsSync(file) ? readFileSync(file, 'utf8') : '', block)];
      } catch (error) {
        console.error(`${name} non aggiornato: ${error.message}.`);
        return null;
      }
    });
    if (texts.includes(null)) process.exitCode = 1;
    else {
      skills();
      for (const [file, text] of texts) writeFileSync(file, text);
      console.log(`Aggiornati: ${stale.join(', ')}.`);
    }
  }
}
