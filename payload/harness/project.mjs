// The choices of this project (harness.config.json), written by the avvia-progetto skill. Everything
// that used to depend on one stack reads them here; a missing or broken file means the defaults.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { namesSession } from './rls-condition.mjs';

export const CONFIG_FILE = 'harness.config.json';
export const DESIGN_STATUS = ['undecided', 'existing', 'created', 'none'];
export const DEFAULTS = {
  configured: false,
  description: null,
  userLanguage: null,
  codeLanguage: 'inglese',
  designSystem: { status: 'undecided', source: null, tokens: null },
  verifyCommands: [],
  checks: [],
  testRunners: [],
  setupCommands: [],
  profiles: [],
  traits: [],
  rules: [],
  tenantColumn: null,
  // The expression every policy compares it with; null accepts any function or query.
  tenantPolicy: null,
  sensitivePaths: [],
  // Slices planned before this harness: kept as they are, without the sections it asks of a new one.
  oldSlices: [],
  // How many tickets may start again with a new agent after two FAIL (retry.mjs); 0 turns it off.
  freshRetry: 5,
};
export const PROFILES = JSON.parse(readFileSync(new URL('./profiles.json', import.meta.url)));
export const TRAIT_NAMES = ['database', 'money', 'personal-data', 'api', 'library', 'offline'];

/** A program with literal arguments: it is split on spaces and never reaches a shell. */
export const plainCommand = (command) => typeof command === 'string' && Boolean(command.trim()) && !/[;&|><`$()*'"\\\r\n]/.test(command);

export function projectConfig(root) {
  try {
    const own = JSON.parse(readFileSync(path.join(root, CONFIG_FILE), 'utf8'));
    const config = { ...DEFAULTS, ...own, designSystem: { ...DEFAULTS.designSystem, ...own.designSystem } };
    // A list written as something else is named by configProblems; the hooks go on without it.
    for (const [key, value] of Object.entries(DEFAULTS)) if (Array.isArray(value) && !Array.isArray(config[key])) config[key] = value;
    return config;
  } catch {
    return DEFAULTS;
  }
}

/** One summary line of an unusual runner; the captured number proves that at least one test ran. */
function validSummary(text) {
  try {
    return typeof text === 'string' && text.length <= 200 && text.includes('(\\d+)') && Boolean(new RegExp(text));
  } catch {
    return false;
  }
}

/** What is wrong in the file, in words the user can act on. */
export function configProblems(root) {
  const file = path.join(root, CONFIG_FILE);
  if (!existsSync(file)) return [`manca ${CONFIG_FILE}`];
  let own;
  try {
    own = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return [`${CONFIG_FILE}: JSON non valido (${error.message})`];
  }
  const found = [];
  const need = (ok, text) => ok || found.push(`${CONFIG_FILE}: ${text}`);
  const config = projectConfig(root);
  for (const [key, value] of Object.entries(DEFAULTS)) need(!Array.isArray(value) || !(key in own) || Array.isArray(own[key]), `${key} deve essere una lista`);
  const texts = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim());
  for (const key of Object.keys(own)) need(key === '$comment' || Object.hasOwn(DEFAULTS, key), `campo sconosciuto «${key}»`);
  need(typeof config.configured === 'boolean', 'configured deve essere true o false');
  for (const key of ['verifyCommands', 'setupCommands']) {
    need(texts(config[key]), `${key} deve essere una lista di comandi`);
    need(!texts(config[key]) || config[key].every(plainCommand), `${key} accetta comandi semplici, senza simboli della shell`);
  }
  const list = (key, ok, text) => need(Array.isArray(config[key]) && config[key].every(ok), `${key}: ${text}`);
  list('checks', (item) => texts(item?.files) && item.files.length && item.files.every((ext) => /^\.[\w.]+$/.test(ext)) && plainCommand(item.run), 'ogni voce ha files (estensioni, per esempio ".go") e run (un comando semplice)');
  list('testRunners', (item) => plainCommand(item?.command) && validSummary(item.success), 'ogni voce ha command e success, un\'espressione regolare per l\'intera riga con (\\d+) al posto del numero di test');
  list('profiles', (item) => Object.hasOwn(PROFILES, item), `valori ammessi ${Object.keys(PROFILES).join(', ')}`);
  list('traits', (item) => TRAIT_NAMES.includes(item), `valori ammessi ${TRAIT_NAMES.join(', ')}`);
  // They end up in CLAUDE.md and AGENTS.md: one short line each.
  const line = (value) => typeof value === 'string' && value.trim() && value.length <= 300 && !/[\r\n]|<!--/.test(value);
  list('rules', line, 'ogni regola è una riga di massimo 300 caratteri');
  need(config.rules.length <= 15, 'rules: massimo 15 regole; il resto va in docs/project/PROGETTO.md');
  need(config.description === null || line(config.description), 'description deve essere una riga di massimo 300 caratteri');
  need(!config.configured || config.description, 'description è vuota: che cosa si costruisce e per chi');
  need(texts(config.sensitivePaths), 'sensitivePaths deve essere una lista di percorsi');
  list('oldSlices', (item) => typeof item === 'string' && item.trim() && !/^\.{1,2}$|[\\/\p{Cc}]/u.test(item), 'ogni voce è il nome di una cartella di docs/slices');
  need(Number.isInteger(config.freshRetry) && config.freshRetry >= 0 && config.freshRetry <= 100, 'freshRetry deve essere un numero intero da 0 a 100');
  need(
    config.tenantColumn === null || /^[a-z_][a-z0-9_]*$/.test(config.tenantColumn),
    'tenantColumn deve essere null o il nome di una colonna',
  );
  need(
    config.tenantPolicy === null || (config.tenantColumn && typeof config.tenantPolicy === 'string' && config.tenantPolicy.trim() && !/[;\r\n]/.test(config.tenantPolicy) && !config.tenantPolicy.replace(/'[^']*'/g, '').includes('=') && namesSession(config.tenantPolicy, config.tenantColumn)),
    'tenantPolicy deve essere null o, con tenantColumn, la sola espressione SQL del cliente, senza la colonna e senza «=»: per esempio app.current_tenant_id()',
  );
  const { status, source, tokens } = config.designSystem;
  need(DESIGN_STATUS.includes(status), `designSystem.status deve essere ${DESIGN_STATUS.join(', ')}`);
  need(!config.configured || status !== 'undecided', 'designSystem.status è ancora da decidere: chiedilo all’utente');
  need(!config.configured || config.userLanguage, 'userLanguage è vuoto');
  if (status === 'existing' || status === 'created') {
    need(source, 'designSystem.source è vuoto');
    // An existing design system may live behind a link.
    for (const item of [source, tokens]) {
      need(!item || /^https?:\/\//.test(item) || existsSync(path.join(root, item)), `${item} non esiste`);
    }
  }
  return found;
}

/** Directories with their own tsconfig.json: the root and the packages of a monorepo. */
export function typescriptDirs(root) {
  const has = (dir) => existsSync(path.join(root, dir, 'tsconfig.json'));
  const nested = ['apps', 'packages', 'services'].flatMap((group) =>
    existsSync(path.join(root, group))
      ? readdirSync(path.join(root, group), { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => `${group}/${entry.name}`)
      : [],
  );
  return ['.', ...nested].filter(has);
}
