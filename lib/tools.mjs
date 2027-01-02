// Programs: found on the machine, or installed at the locked version.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STORE, Stop, must, run, sha256, step, which } from './util.mjs';

const PYTHON = '3.13';

export function platform() {
  const key = `${process.platform}-${process.arch}`;
  if (!['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'].includes(key)) {
    throw new Stop(`sistema non supportato: ${key}. Servono macOS o Linux (su Windows usa WSL2).`);
  }
  return key;
}

/** Commands that will be run to add what is missing; Stop when nobody here can add it. */
export function prerequisites(lock, find = which, os_ = process.platform, git = run('git', ['--version']).out) {
  const plan = [];
  const blocked = [];
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) blocked.push(`Node.js ${process.versions.node}: serve la 20 o superiore`);
  if (!find('git')) blocked.push('git: installalo dal sito ufficiale o dal gestore di pacchetti');
  else {
    // rev-parse --path-format, used by every script of the harness.
    const [, first, second] = /(\d+)\.(\d+)/.exec(git) ?? [];
    if (Number(first) < 2 || (Number(first) === 2 && Number(second) < 31)) blocked.push(`${git.trim()}: serve la 2.31 o superiore`);
  }
  if (!find('npm')) blocked.push('npm: arriva con Node.js');
  if (!find('python3')) blocked.push(`python3: ${os_ === 'darwin' ? 'brew install python' : 'sudo apt-get install -y python3'}`);
  const brew = [];
  if (!find('flock')) brew.push('flock');
  if (!find('timeout') && !find('gtimeout')) brew.push('coreutils');
  if (brew.length) {
    if (os_ === 'darwin' && find('brew')) plan.push(['brew', ['install', ...brew]]);
    else blocked.push(`${brew.join(', ')}: ${os_ === 'darwin' ? `installa Homebrew (https://brew.sh), poi brew install ${brew.join(' ')}` : 'sudo apt-get install -y util-linux coreutils'}`);
  }
  for (const [program, spec] of Object.entries(lock.npm)) if (!find(program)) plan.push(['npm', ['install', '-g', spec]]);
  if (blocked.length) throw new Stop(`mancano programmi che devi installare tu:\n- ${blocked.join('\n- ')}`);
  return plan;
}

export async function download(url, expected, { attempts = 3 } = {}) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      const actual = sha256(data);
      if (actual !== expected) throw new Stop(`${url}\nSHA-256 diverso: atteso ${expected}, ricevuto ${actual}. Non installato.`);
      return data;
    } catch (error) {
      if (error instanceof Stop) throw error;
      last = error;
    }
  }
  throw new Stop(`download fallito: ${url}\n${last.cause?.message ?? last.message}`);
}

const findFile = (dir, name) => readdirSync(dir, { withFileTypes: true, recursive: true }).find((entry) => entry.isFile() && entry.name === name);

/** <store>/<id>-<version>/<id>, moved into place only when complete. */
async function binary(id, tool, key) {
  const home = path.join(STORE, `${id}-${tool.version}`);
  const file = path.join(home, id);
  if (existsSync(file)) return file;
  const [target, hash] = tool.assets[key];
  const data = await download(tool.url.replace('{target}', target), hash);
  mkdirSync(STORE, { recursive: true });
  const tmp = mkdtempSync(path.join(STORE, '.tmp-'));
  try {
    const archive = path.join(tmp, 'archive.tar.gz');
    writeFileSync(archive, data);
    mkdirSync(path.join(tmp, 'x'));
    must('tar', ['-xzf', archive, '-C', path.join(tmp, 'x')]);
    const entry = findFile(path.join(tmp, 'x'), id);
    if (!entry) throw new Stop(`${id}: programma assente nell'archivio`);
    mkdirSync(path.join(tmp, 'home'));
    renameSync(path.join(entry.parentPath ?? entry.path, id), path.join(tmp, 'home', id));
    must('chmod', ['755', path.join(tmp, 'home', id)]);
    rmSync(home, { recursive: true, force: true });
    renameSync(path.join(tmp, 'home'), home);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return file;
}

/** <store>/<kind>-<versions>/<package>: npm packages a command of the harness needs, without a package.json. */
export async function npmPackages(kind, packages, get = download) {
  const names = Object.entries(packages);
  const home = path.join(STORE, `${kind}-${names.map(([, { version }]) => version).join('-')}`);
  if (names.every(([name]) => existsSync(path.join(home, name, 'package.json')))) return home;
  const archives = await Promise.all(names.map(([name, { version, sha256: hash }]) => get(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, hash)));
  mkdirSync(STORE, { recursive: true });
  const tmp = mkdtempSync(path.join(STORE, '.tmp-'));
  try {
    names.forEach(([name], i) => {
      const dir = path.join(tmp, 'home', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(tmp, 'archive.tgz'), archives[i]);
      must('tar', ['-xzf', path.join(tmp, 'archive.tgz'), '-C', dir, '--strip-components', '1']);
    });
    rmSync(home, { recursive: true, force: true });
    renameSync(path.join(tmp, 'home'), home);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return home;
}

export async function fetchTools(lock) {
  const key = platform();
  const bins = {};
  const names = Object.keys(lock.tools);
  const files = await Promise.all(names.map((id) => binary(id, lock.tools[id], key)));
  names.forEach((id, i) => (bins[id] = files[i]));
  bins.look = await npmPackages('look', lock.look);
  bins.web = await npmPackages('web', lock.web);
  for (const [id, item] of Object.entries(lock.python)) {
    // The graphify wrapper finds its version two levels above the program: keep uv's own layout.
    const tools = path.join(STORE, `${id}-${item.version}`);
    const file = path.join(tools, item.dist, 'bin', id);
    if (!run(file, ['--version']).ok) {
      must(bins.uv, ['tool', 'install', '--force', '--python', PYTHON, `${item.package}==${item.version}`], {
        env: { ...process.env, UV_TOOL_DIR: tools, UV_TOOL_BIN_DIR: path.join(tools, 'bin') },
      });
    }
    bins[id] = file;
  }
  step('programmi', [...names.map((id) => `${id} ${lock.tools[id].version}`), ...Object.entries(lock.python).map(([id, item]) => `${id} ${item.version}`)].join(', '));
  return bins;
}

export function link(to, at) {
  mkdirSync(path.dirname(at), { recursive: true });
  let current = null;
  try {
    current = readlinkSync(at);
  } catch {
    if (existsSync(at)) throw new Stop(`${at} esiste e non e' un collegamento: spostalo e rilancia`);
  }
  if (current === to) return;
  if (current !== null) rmSync(at);
  symlinkSync(to, at);
}

export function linkTools(target, bins) {
  const dir = path.join(target, 'harness/.tools/bin');
  for (const id of ['engram', 'gentle-ai', 'graphify', 'code-review-graph']) link(bins[id], path.join(dir, id));
  link(bins.look, path.join(target, 'harness/.tools/look'));
  link(bins.web, path.join(target, 'harness/.tools/web'));
  if (!which('timeout')) link(which('gtimeout'), path.join(dir, 'timeout'));
}

const LAUNCHER = `#!/bin/sh
# Installed by eic-harness: runs the graphify wrapper of the project you are in.
top="$(git rev-parse --show-toplevel 2>/dev/null)"
[ -n "$top" ] && [ -x "$top/scripts/graphify" ] && exec "$top/scripts/graphify" "$@"
echo "graphify: nessun progetto con eic-harness in questa cartella" >&2
exit 1
`;

/** Agents and hooks call plain \`graphify\`. One that already works is left alone. */
export function graphifyCommand(target) {
  if (run('graphify', ['--help'], { cwd: target }).ok) return which('graphify');
  const dir = path.join(os.homedir(), '.local/bin');
  const file = path.join(dir, 'graphify');
  if (existsSync(file) && readFileSync(file, 'utf8') !== LAUNCHER) throw new Stop(`${file} esiste ma non funziona: controllalo o rimuovilo, poi rilancia`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, LAUNCHER, { mode: 0o755 });
  if (which('graphify') !== file) {
    throw new Stop(`${dir} non e' nel PATH. Aggiungi questa riga al profilo della shell, riapri il terminale e rilancia:\nexport PATH="$HOME/.local/bin:$PATH"`);
  }
  return file;
}

/** Enabled here: `plugin list` also names what another project of this machine installed for itself. */
export const pluginHere = (item, id, target) => item.id === id && item.enabled && item.projectEnabled !== false && (!item.projectPath || item.projectPath === target);

export function installPlugins(target, plugins) {
  const list = () => JSON.parse(must('claude', ['plugin', 'list', '--json'], { cwd: target }));
  const active = (plugin) => list().some((item) => pluginHere(item, plugin.id, target) && item.version === plugin.version);
  for (const plugin of plugins) {
    if (active(plugin)) continue;
    const added = run('claude', ['plugin', 'marketplace', 'add', '--json', plugin.marketplace], { cwd: target });
    const installed = run('claude', ['plugin', 'install', '--scope', 'project', '--json', plugin.id], { cwd: target });
    if (!installed.ok) throw new Stop(`plugin ${plugin.id} non installato\n${`${added.ok ? '' : added.out + added.err}\n${installed.out}${installed.err}`.trim().slice(-900)}`);
    const now = list().find((item) => pluginHere(item, plugin.id, target));
    if (!now) throw new Stop(`plugin ${plugin.id} installato ma non attivo`);
    if (now.version !== plugin.version) console.log(`! plugin ${plugin.id}: versione ${now.version}, provata la ${plugin.version}. Il tuo marketplace punta a un'altra versione.`);
  }
  step('plugin Claude Code', plugins.map((plugin) => plugin.id).join(', '));
}
