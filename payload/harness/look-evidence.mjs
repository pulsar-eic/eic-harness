// Did somebody look at the screen of this ticket? verify asks here before it spends a model: a ticket
// that changes a page has photos and measures (look.mjs) taken on its committed code, or a line in
// EXIT.md that says why nothing visible changes.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { isTest } from './skill-route.mjs';

export const FOLDER = '.harness-look';
export const LOOK_LOG = 'harness-look.jsonl';
/** Photos the verifier must open: more than these it would skim. */
export const MAX_PHOTOS = 8;

const TOOLING = /^(?:docs|harness|\.harness-look|\.claude|\.agents|\.codex)\//;
// Swift and Dart say nothing by their name: there the type `app` of the ticket does.
const SCREEN = /\.(?:tsx|jsx|vue|svelte|astro|css|s[ac]ss|less|html?|blade\.php|twig|erb|hbs|ejs|heex|cshtml|razor)$/;
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|s[ac]ss|less|html?|php|py|rb|erb|go|java|kt|cs|cshtml|razor|swift|dart|twig|hbs|ejs|ex|heex|rs)$/;
/** The words of the screens: they change what a person sees as much as code does. */
const WORDS = /(?:^|\/)(?:locales?|i18n|lang|langs|messages|translations|l10n)\/.*\.(?:json|ya?ml|po|properties|arb|strings)$/i;
const product = (file) => (CODE.test(file) || WORDS.test(file)) && !isTest(file) && !TOOLING.test(file);

export const showsScreen = (types, files) => types.some((type) => ['web', 'app'].includes(type)) || files.some((file) => SCREEN.test(file) && !isTest(file) && !TOOLING.test(file));

/** `Senza foto T3: cambia solo il nome di una funzione` in EXIT.md. The verifier judges the reason. */
export const noPhotos = (exit, ticket) => new RegExp(`^[-*\\s]*Senza foto ${ticket}:[ \\t]*(\\S.{9,})$`, 'm').exec(exit)?.[1].trim() ?? null;

/** The commit in the checkout, and whether the product code is exactly that commit. */
export function workingTree(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const changed = git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all').split('\0').filter((line) => product(line.slice(3)));
  const state = createHash('sha256').update(changed.map((line) => {
    const file = path.join(root, line.slice(3));
    return line + (existsSync(file) ? readFileSync(file, 'base64') : '');
  }).join('\0')).digest('hex');
  return { head: git('rev-parse', 'HEAD').trim(), clean: !changed.length, state };
}

function entries(root, key) {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim();
  const log = path.join(common, LOOK_LOG);
  return (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      return entry?.key === key ? [entry] : [];
    } catch {
      return [];
    }
  });
}

/** Product files changed between two commits, or null when the first is not behind the second. */
export function changedSince(root, from, to) {
  const quiet = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (quiet('merge-base', '--is-ancestor', from, to).status !== 0) return null;
  return quiet('diff', '--name-only', '--no-renames', '-z', from, to).stdout.split('\0').filter(product);
}

/** The first photo that is gone or is not the one of the proof. */
export const alteredPhoto = (root, photos) => photos.find(({ file, sha256 }) => !existsSync(path.join(root, file)) || createHash('sha256').update(readFileSync(path.join(root, file))).digest('hex') !== sha256);

/** The last run for this ticket as { photos, lost, … }, or { problem } in words the author can act on. */
export function lookEvidence(root, { key, head, types, commits, criteria = [] }) {
  const ask = `Scatta: harness/run look <pagine> --against <foto di prima> --ticket "${key}"`;
  const last = entries(root, key).at(-1);
  if (!last) return { problem: `mancano le foto della schermata. ${ask}` };
  const quiet = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const within = (older, newer) => quiet('merge-base', '--is-ancestor', older, newer).status === 0;
  if (!last.clean) return { problem: `le foto sono di codice non committato: ripetile sul commit. ${ask}` };
  const since = changedSince(root, last.head, head);
  if (!since) return { problem: `le foto sono di un altro ramo: ripetile. ${ask}` };
  if (since.length) return { problem: `il codice è cambiato dopo le foto (${since.slice(0, 3).join(', ')}): ripetile. ${ask}` };
  const altered = alteredPhoto(root, last.photos);
  if (altered) return { problem: `${altered.file} manca o è diversa da quella scattata: ripeti le foto. ${ask}` };
  const app = types.includes('app');
  if (!last.measured && !app) return { problem: `una pagina web va anche misurata, non solo fotografata. ${ask}` };
  const has = (ok) => last.photos.some(({ width }) => width && ok(width));
  if (last.measured && !has((width) => width <= 430)) return { problem: `manca la foto da telefono (larghezza fino a 430). ${ask}` };
  if (last.measured && !app && !has((width) => width >= 1024)) return { problem: `manca la foto da computer (larghezza da 1024). ${ask}` };
  // An earlier fault may stay, one of this ticket may not: the photos «before» cannot already hold it.
  if (last.base && (!last.base.clean || commits.some((sha) => within(sha, last.base.head)))) return { problem: 'le foto «prima» contengono già il lavoro di questo ticket: scattale sul codice di partenza' };
  if (last.blocking) return { problem: `${last.blocking} errori misurati${last.base ? ' nuovi' : ''}: correggili, oppure confronta con le foto di prima se c’erano già. ${ask}` };
  if (last.missing.length) return { problem: `pagine fotografate prima e non dopo: ${last.missing.join(', ')}. ${ask}` };
  // A criterion of an approved path is walked, not read: its photo is taken by the steps that reach it.
  const shows = criteria.map((id) => ({ id, name: id.toLowerCase().replace('/', '-') })).map(({ id, name }) => ({ id, name, all: last.photos.filter(({ page }) => new RegExp(`^${name}(?:-|\\.[a-z]+$|$)`).test(page)) }));
  const unseen = shows.filter(({ all }) => !all.length);
  if (unseen.length) return { problem: `nessuna foto per ${unseen.map(({ id }) => id).join(', ')}: percorri il criterio con --journey e fotografa la fine, per esempio {"photo":"${unseen[0].name}"}. Se non si può fotografare scrivi in EXIT.md «Senza foto ${unseen[0].id}: <motivo>»` };
  const first = shows.flatMap(({ all }) => all);
  const photos = [...new Set([...first, ...last.photos])].slice(0, Math.max(MAX_PHOTOS, first.length));
  return { photos: photos.map(({ file, sha256 }) => ({ file, sha256 })), ...(shows.length ? { criteria: Object.fromEntries(shows.map(({ id, all }) => [id, all.map(({ file }) => file)])) } : {}), lost: last.lost, agreed: last.agreed, old: last.errors - last.blocking, measured: last.measured };
}
