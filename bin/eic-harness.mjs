#!/usr/bin/env node
import { doctor, install, uninstall } from '../lib/commands.mjs';
import { Stop } from '../lib/util.mjs';

const USAGE = `Uso: eic-harness <comando> [cartella]

  install [cartella] [--dry-run] [--force]   installa o aggiorna l'harness nel progetto
  doctor [cartella]                          prova che funzioni davvero
  uninstall [cartella]                       toglie l'harness e ripristina i tuoi file`;

const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith('--'));
const [command, dir = '.', ...extra] = args.filter((arg) => !arg.startsWith('--'));
const known = command === 'install' ? ['--dry-run', '--force'] : [];

try {
  if (!command || flags.includes('--help')) console.log(USAGE);
  // An empty folder is a variable that was not set: Git would take the current one.
  else if (!dir || extra.length || flags.some((flag) => !known.includes(flag))) throw new Stop(USAGE);
  else if (command === 'install') process.exitCode = await install(dir, { force: flags.includes('--force'), dryRun: flags.includes('--dry-run') });
  else if (command === 'doctor') process.exitCode = await doctor(dir);
  else if (command === 'uninstall') process.exitCode = uninstall(dir);
  else throw new Stop(USAGE);
} catch (error) {
  console.error(error instanceof Stop ? `✗ ${error.message}` : error);
  process.exitCode = 1;
}
