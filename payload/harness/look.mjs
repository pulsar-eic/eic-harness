#!/usr/bin/env node
// harness/run look <address>...: photographs the pages of the running application and measures them,
// on a phone and on a desktop. It judges only what a number can decide; the photos are for the eyes.
//
//   harness/run look http://localhost:3000/orders --name prima
//   harness/run look http://localhost:3000/orders --name dopo --against prima --ticket "ordini T1"
//   harness/run look http://localhost:3000/ --login passi.json --journey viaggio.json
//   harness/run look http://localhost:3000/ --journey giro.json --read-only   whoever explores cannot write, whatever they press
//   harness/run look --photos schermo.png --ticket "app T2"      a simulator: photos, no measures
//   harness/run look --blind prima dopo                         two versions for a judge, in an order nobody chose
//   harness/run look --unblind <folder>                         which was which, after the judgement
//
// Photos and report stay in .harness-look/<name>/, outside Git; one line for each run goes to
// harness-look.jsonl in the common Git directory, where verify looks for the proof of a ticket.
import { execFileSync } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { appendRecord } from './errors.mjs';
import { FOLDER, LOOK_LOG, workingTree } from './look-evidence.mjs';
import { focusState, measureLook, measurePage, measureShape, openWindow, openingTime, watchReaction } from './look-page.mjs';
import { stress } from './look-stress.mjs';

export const RULES_FILE = 'docs/ux/regole.json';
const WIDTHS = [360, 1440];
const TALLEST = 6000;
// A taller photo is shrunk by whoever opens it, until its words cannot be read.
const PIECE = 1400;
const limitPause = () => Number(process.env.HARNESS_LOOK_PAUSE ?? 21_000);
const MAX_STOPS = 80;
const SLOW_MS = 400;
const SLOW_OPENING_MS = 2500;
const VALUED = ['--name', '--ticket', '--against', '--login', '--journey', '--widths', '--agreed'];
const USAGE = 'Uso: harness/run look <indirizzo o file.html>... [--name <nome>] [--against <nome>] [--ticket "<slug> <Tn>"] [--login <passi.json>] [--journey <passi.json>] [--read-only] [--widths 360,1440] [--dark] [--motion] [--stress] [--agreed "<parte tolta d’accordo con l’utente>"] [--remote] | --photos <immagine>... --ticket "<slug> <Tn>" | --blind <nome> <nome> | --unblind <cartella>';

export function parseArgs(args) {
  const options = { pages: [], widths: WIDTHS, agreed: [], name: null };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) options.pages.push(arg);
    else if (['--dark', '--motion', '--remote', '--photos', '--stress'].includes(arg)) options[arg.slice(2)] = true;
    else if (arg === '--read-only') options.readOnly = true;
    else if (VALUED.includes(arg) && args[i + 1] !== undefined) {
      const value = args[(i += 1)];
      if (arg === '--agreed') options.agreed.push(value);
      else options[arg.slice(2)] = arg === '--widths' ? value.split(',').map(Number) : value;
    } else throw new Error(`${arg}: opzione sconosciuta o senza valore. ${USAGE}`);
  }
  options.name ??= options.against ? 'dopo' : options.stress ? 'limiti' : 'ultimo';
  if (options.stress && (options.ticket || options.journey || options.photos)) throw new Error('--stress prova i limiti di una pagina: niente --ticket, --journey o --photos');
  if (options.motion && (options.ticket || options.photos || options.stress)) throw new Error('--motion fa vedere il movimento: niente --ticket, --photos o --stress. Le prove si scattano con il movimento ridotto');
  // It finds its own widths: this is where it starts.
  if (options.stress) options.widths = [1440];
  if (!options.pages.length) throw new Error(USAGE);
  for (const name of [options.name, options.against]) if (name && !/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) throw new Error('Il nome usa solo lettere minuscole, numeri e trattini');
  if (options.name === options.against) throw new Error('--name e --against devono essere due nomi diversi');
  if (!options.widths.every((width) => Number.isInteger(width) && width >= 240 && width <= 3840)) throw new Error('--widths: larghezze intere da 240 a 3840');
  if (options.ticket && !/^[a-z0-9][a-z0-9-]* T\d+[a-z]?$/.test(options.ticket)) throw new Error('--ticket "<slug> <Tn>"');
  return options;
}

const isLocal = (url) => url.protocol === 'file:' || (['http:', 'https:'].includes(url.protocol) && /^(?:localhost|127(?:\.\d+){3}|\[::1\]|.+\.localhost)$/.test(url.hostname));
const AWAY = 'fuori da questo computer: percorsi e accessi si fermano lì, niente dati su una pagina di altri';

/** A journey writes and presses: only against an application of this machine, with test data. */
export function address(text, { remote = false, acts = false } = {}) {
  const url = /^[a-z]+:\/\//i.test(text) ? new URL(text) : pathToFileURL(realpathSync(text));
  if (!['http:', 'https:', 'file:'].includes(url.protocol)) throw new Error(`${text}: indirizzo non ammesso`);
  const local = isLocal(url);
  if (!local && acts) throw new Error(`${url.host}: percorsi e accessi si provano solo su un'applicazione di questo computer, con dati di prova`);
  if (!local && !remote) throw new Error(`${url.host} non è su questo computer: aggiungi --remote solo se la pagina è pubblica e senza dati reali`);
  return url;
}

const DOES = ['goto', 'click', 'again', 'fill', 'select', 'press', 'scroll', 'go', 'wait', 'photo'];
/** What a person does outside the page: the back button, a reload, a lost connection. */
const GO = {
  back: (page) => page.goBack(),
  reload: (page) => page.reload(),
  offline: (page) => page.context().setOffline(true),
  online: (page) => page.context().setOffline(false),
};
/** [{"goto":"/x"},{"fill":["#email","env:E2E_USER"]},{"click":"text=Salva"},{"wait":"text=Salvato"},{"photo":"salvato"}]
 * {"again":["text=Salva",150]} presses twice on the same spot, 150 ms apart; {"scroll":0.5} goes half way down,
 * and the photo after it is the screen as it is there. */
export function readSteps(file) {
  const steps = JSON.parse(readFileSync(file, 'utf8'));
  const text = (value) => typeof value === 'string' && value;
  const ok = (step) => {
    const [[does, value] = [], ...more] = Object.entries(step ?? {});
    if (more.length || !DOES.includes(does)) return false;
    if (does === 'again') return Array.isArray(value) && value.length === 2 && text(value[0]) && Number.isInteger(value[1]) && value[1] >= 0 && value[1] <= 5000;
    if (does === 'scroll') return typeof value === 'number' && value >= 0 && value <= 1;
    if (does === 'go') return Object.hasOwn(GO, value);
    if (does === 'fill' || does === 'select') return Array.isArray(value) && value.length === 2 && value.every((item) => typeof item === 'string');
    return does === 'photo' ? /^[a-z0-9][a-z0-9-]{0,40}$/.test(value) : text(value);
  };
  if (!Array.isArray(steps) || !steps.length) throw new Error(`${file}: serve una lista di passi`);
  const bad = steps.findIndex((step) => !ok(step));
  if (bad >= 0) throw new Error(`${file}: passo ${bad + 1} non valido. Passi ammessi, uno per voce: ${DOES.join(', ')}`);
  return steps;
}

/** Every address the steps name, before a browser opens: the first page alone says nothing of the others. */
export function onlyHere(steps, base) {
  for (const [i, { goto }] of steps.entries()) if (goto && !isLocal(new URL(goto, base))) throw new Error(`passo ${i + 1}: ${new URL(goto, base).host || 'l’indirizzo'} è ${AWAY}`);
}

/** What the user asked for this project, in a form a program can check. */
export function readRules(root) {
  const file = path.join(root, RULES_FILE);
  if (!existsSync(file)) return [];
  const rules = JSON.parse(readFileSync(file, 'utf8'));
  const list = (value) => value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'));
  const number = (value) => value === undefined || Number.isFinite(value);
  const limits = ['is', 'not', 'min', 'max'];
  const known = ['id', 'says', 'date', 'on', 'css', 'allow', ...limits];
  const ok = (rule) =>
    /^[a-z0-9][a-z0-9-]{0,40}$/.test(rule?.id ?? '') && [rule.says, rule.date, rule.on].every((value) => typeof value === 'string' && value.trim()) &&
    Object.keys(rule).every((key) => known.includes(key)) && list(rule.is) && list(rule.not) && [rule.min, rule.max, rule.allow].every(number) &&
    // A property without a limit, or a limit without a property, would check nothing.
    Boolean(rule.css) === limits.some((key) => rule[key] !== undefined);
  if (!Array.isArray(rules)) throw new Error(`${RULES_FILE}: serve una lista di regole`);
  const bad = rules.findIndex((rule) => !ok(rule));
  if (bad >= 0) throw new Error(`${RULES_FILE}: regola ${bad + 1} non valida. Servono id, says (le parole dell’utente), date, on (selettore); con css anche is, not, min o max`);
  return rules;
}

const engineAt = (dir) => existsSync(path.join(dir, 'playwright-core/index.mjs')) && existsSync(path.join(dir, 'axe-core/axe.min.js'));
/** The folder with playwright-core and axe-core: installed with the harness, never by the project. */
export function engine(root) {
  const main = path.dirname(path.resolve(root, execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim()));
  return [process.env.HARNESS_LOOK_ENGINE, path.join(root, 'harness/.tools/look'), path.join(main, 'harness/.tools/look')].filter(Boolean).find(engineAt) ?? null;
}

export async function browserOf(chromium, more = {}) {
  const own = process.env.HARNESS_BROWSER;
  const tries = own ? [{ executablePath: own }] : [{ channel: 'chrome' }, { channel: 'chromium' }, { channel: 'msedge' }];
  let last;
  for (const options of tries) {
    try {
      return await chromium.launch({ ...options, ...more });
    } catch (error) {
      last = error;
    }
  }
  throw new Error(`nessun browser utilizzabile: installa Google Chrome o indica il programma in HARNESS_BROWSER (${last.message.split('\n')[0]})`);
}

const same = (a, b) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

async function settled(page) {
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});
  await page.waitForTimeout(250);
}

async function photograph(page, file, { screen = false } = {}) {
  const size = page.viewportSize();
  if (screen) {
    await page.screenshot({ path: file, animations: 'disabled' });
    return { cut: false, pieces: [] };
  }
  // An application that scrolls inside a panel: make room for all of it, then put things back.
  const hidden = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('body *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight > innerHeight / 2).map((el) => el.scrollHeight - el.clientHeight)));
  if (hidden) {
    await page.setViewportSize({ width: size.width, height: Math.min(TALLEST, size.height + hidden) });
    await page.waitForTimeout(150);
  }
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled', ...(height > TALLEST ? { clip: { x: 0, y: 0, width: size.width, height: TALLEST } } : {}) });
  const pieces = [];
  const seen = Math.min(height, TALLEST);
  if (seen > PIECE * 1.2) {
    for (let y = 0; y < seen; y += PIECE) {
      const piece = file.replace(/\.png$/, `-pezzo-${pieces.length + 1}.png`);
      await page.screenshot({ path: piece, fullPage: true, animations: 'disabled', clip: { x: 0, y, width: size.width, height: Math.min(PIECE, seen - y) } });
      pieces.push(path.basename(piece));
    }
  }
  if (hidden) await page.setViewportSize(size);
  return { cut: height > TALLEST || size.height + hidden > TALLEST, pieces };
}

/** A window that opens and leaves the keyboard behind: who does not use a mouse is still on the page under it. */
async function windowFindings(page, { walk = false } = {}) {
  const open = await page.evaluate(openWindow).catch(() => null);
  if (!open) return [];
  const say = (text) => [{ level: 'errore', rule: 'finestra-senza-tastiera', law: 20, text, on: `finestra «${open.name}»` }];
  if (!open.inside) return say('la finestra è aperta ma la tastiera è rimasta sulla pagina sotto');
  // Tab moves the keyboard, and the next step of a journey would press another command: only at the end.
  for (let i = 0; walk && i < 12; i += 1) {
    await page.keyboard.press('Tab');
    const now = await page.evaluate(openWindow).catch(() => null);
    // Out on the browser's own buttons is right; on the page below is not.
    if (now && !now.inside && !now.body) return say('con Tab si esce dalla finestra e si arriva ai comandi sotto');
  }
  return [];
}

async function focusFindings(page) {
  const found = [];
  await page.evaluate(() => { delete window.__lookSeen; }).catch(() => {});
  for (let i = 0; i < MAX_STOPS; i += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(focusState).catch(() => null);
    if (!state || state.again) break;
    if (!state.shown) found.push({ level: 'errore', rule: 'focus-invisibile', law: 20, text: 'da tastiera non si vede dove sei', on: state.name });
    if (state.covered) found.push({ level: 'attenzione', rule: 'focus-coperto', law: 20, text: 'il comando attivo è coperto da un altro elemento', on: state.name });
  }
  return found;
}

async function axeFindings(page, source) {
  await page.evaluate(source);
  const { violations, incomplete } = await page.evaluate(() => globalThis.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], rules: { 'target-size': { enabled: false } } }));
  const each = (list) => list.flatMap(({ id, help, impact, nodes }) => nodes.map((node) => ({ level: /critical|serious/.test(impact) ? 'errore' : 'attenzione', rule: `axe-${id}`, law: id === 'color-contrast' ? 10 : null, text: help, on: String(node.target) })));
  const unsure = incomplete.find(({ id }) => id === 'color-contrast')?.nodes.length ?? 0;
  return [
    ...each(violations),
    ...(unsure ? [{ level: 'nota', rule: 'contrasto-da-guardare', law: 10, text: `${unsure} testi con uno sfondo che il programma non sa leggere: il contrasto si giudica sulla foto`, on: 'pagina' }] : []),
  ];
}

/** A GraphQL request that only reads, by its own text. */
function graphqlRead(body) {
  try {
    return [JSON.parse(body)].flat().every(({ query }) => /^\s*(?:query\b|\{)/.test(query) && !/\b(?:mutation|subscription)\b/.test(query));
  } catch {
    return false;
  }
}

/** What a press would send is stopped before it leaves. What the page already sent by itself, to renew the
 * session for example, goes on only if it is the same request, body included: where every action has one
 * address, the address alone says nothing. */
async function holdWrites(context) {
  const usual = new Set();
  const addresses = new Set();
  const held = [];
  let acting = false;
  await context.route('**/*', async (route) => {
    const request = route.request();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.fallback();
    const { origin, pathname } = new URL(request.url());
    const body = request.postDataBuffer()?.toString('latin1') ?? null;
    const same = `${request.method()} ${request.url()} ${body}`;
    // A body the browser does not show (a file, for example) is never «the same».
    const hidden = body === null && Boolean(request.headers()['content-type']);
    if (!acting) {
      addresses.add(origin + pathname);
      if (!hidden) usual.add(same);
    } else if (hidden || !(usual.has(same) || (addresses.has(origin + pathname) && graphqlRead(body)))) {
      held.push({ level: 'nota', rule: 'scrittura-fermata', law: null, text: 'questa richiesta poteva scrivere: fermata da --read-only, l’errore che segue non è della pagina', on: `${request.method()} ${pathname}` });
      return route.abort('blockedbyclient');
    }
    return route.fallback();
  });
  return { start: () => { acting = true; }, take: () => held.splice(0) };
}

/** A link or a form that leads the page to another machine is stopped; a redirect is seen when it has arrived. */
async function keepHere(context) {
  let away = null;
  await context.route('**/*', (route) => {
    const request = route.request();
    if (!request.isNavigationRequest() || isLocal(new URL(request.url()))) return route.fallback();
    try {
      if (request.frame().parentFrame()) return route.fallback();
    } catch {
      // A new tab has no frame yet: it is a page, not a part of one.
    }
    away = new URL(request.url()).host;
    return route.abort('blockedbyclient');
  });
  return (page) => {
    const url = new URL(page.url());
    const where = away ?? (/^https?:$/.test(url.protocol) && !isLocal(url) ? url.host : null);
    if (where) throw new Error(`${where} è ${AWAY}`);
  };
}

/** Finds the element, looks where the page is now, then acts on that very element: while a step waits for its field a page of others may arrive. */
async function onElement(page, selector, stillHere, use) {
  const end = Date.now() + 10_000;
  for (;;) {
    const timeout = Math.max(1, end - Date.now());
    const element = await page.locator(selector).first().elementHandle({ timeout });
    stillHere(page);
    try {
      return await use(element, { timeout });
    } catch (error) {
      // Drawn again in the meantime: look for it again.
      if (Date.now() >= end || !/not attached|detached|context was destroyed|Cannot find context/i.test(error.message)) throw error;
    }
  }
}

/** To a part of the way down, in the page or in the panel that scrolls in its place. */
async function scrollTo(page, part) {
  await page.evaluate((way) => {
    const room = (el) => el.scrollHeight - el.clientHeight;
    const boxes = [...document.querySelectorAll('body *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight > innerHeight / 2);
    const box = [document.scrollingElement, ...boxes].sort((a, b) => room(b) - room(a))[0];
    box.scrollTo({ top: room(box) * way, behavior: 'instant' });
  }, part);
  await page.waitForTimeout(200);
}

/** Two presses of a hurried finger on the same spot, whatever is there the second time. */
async function twice(page, [selector, ms], notes, stillHere, held) {
  const sent = new Map();
  const count = (request) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || graphqlRead(request.postData())) return;
    const key = `${request.method()} ${new URL(request.url()).pathname} ${request.postData() ?? ''}`;
    sent.set(key, (sent.get(key) ?? 0) + 1);
  };
  let spot;
  await onElement(page, selector, stillHere, async (element, left) => {
    await element.scrollIntoViewIfNeeded(left);
    const box = await element.boundingBox();
    if (!box) throw new Error(`${selector} non si vede`);
    spot = [box.x + box.width / 2, box.y + box.height / 2];
  });
  page.on('request', count);
  await page.mouse.click(...spot);
  await page.waitForTimeout(ms);
  stillHere(page);
  await page.mouse.click(...spot);
  await page.waitForTimeout(500);
  page.off('request', count);
  // --read-only refused the first one: what the page did next answers that refusal, not the press.
  if (held && sent.size) return notes.push({ level: 'nota', rule: 'doppio-invio-non-provato', law: 6, text: 'con --read-only le scritture sono fermate: la doppia pressione si prova senza, su dati di prova', on: selector });
  for (const [key, times] of sent) if (times > 1) notes.push({ level: 'attenzione', rule: 'doppio-invio', law: 6, text: `due pressioni a ${ms} ms hanno mandato ${times} volte la stessa scrittura: ${key.split(' ').slice(0, 2).join(' ')}`, on: selector });
}

async function act(page, step, base, notes, stillHere, held) {
  const [does, value] = Object.entries(step)[0];
  const wait = { timeout: 10_000 };
  if (does === 'goto') await page.goto(new URL(value, base).href);
  else if (does === 'wait') await page.locator(value).first().waitFor(wait);
  else if (does === 'scroll') await scrollTo(page, value);
  else if (does === 'again') await twice(page, value, notes, stillHere, held);
  else if (does === 'go') {
    await GO[value](page);
    await settled(page);
  } else if (does === 'select') await onElement(page, value[0], stillHere, (element, left) => element.selectOption(value[1], left));
  else if (does === 'fill') {
    const [target, text] = value;
    const secret = /^env:(\w+)$/.exec(text)?.[1];
    if (secret && process.env[secret] === undefined) throw new Error(`manca la variabile ${secret}`);
    await onElement(page, target, stillHere, (element, left) => element.fill(secret ? process.env[secret] : text, left));
  } else {
    const from = page.url();
    await page.evaluate(watchReaction);
    if (does === 'click') await onElement(page, value, stillHere, (element, left) => element.click(left));
    else {
      stillHere(page);
      await page.keyboard.press(value);
    }
    // A page that has been replaced has reacted: its watcher is gone with it.
    await page.waitForFunction(() => !window.__lookReaction || window.__lookReaction.ms !== null, null, { timeout: 1500 }).catch(() => {});
    const ms = await page.evaluate(() => window.__lookReaction?.ms ?? null).catch(() => null);
    const moved = page.url() !== from || (await page.evaluate(() => !window.__lookReaction).catch(() => true));
    if (ms === null && !moved) notes.push({ level: 'attenzione', rule: 'nessuna-reazione', law: 6, text: 'dopo la pressione non cambia nulla per 1,5 secondi', on: value });
    else if (ms > SLOW_MS) notes.push({ level: 'attenzione', rule: 'reazione-lenta', law: 6, text: `la prima reazione arriva dopo ${ms} ms, meglio entro ${SLOW_MS}`, on: value });
  }
}

const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const slug = (text) => text.toLowerCase().replace(/\.html?$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'inizio';
/** What tells a page from another: the same path with another question is another page. The question itself
 * may hold a token or an email, and labels stay in the log: only its fingerprint is written. */
export const labelOf = (url) => {
  if (url.protocol === 'file:') return path.basename(url.pathname);
  const rest = url.search + url.hash;
  return rest ? `${url.pathname}~${createHash('sha256').update(rest).digest('hex').slice(0, 8)}` : url.pathname;
};
/** `name`, or `name-2`… when a photo has it already: a second one would write over the first. */
export function oneName(used, name) {
  let free = name;
  for (let n = 2; used.has(free); n += 1) free = `${name}-${n}`;
  used.add(free);
  return free;
}

/** The project writes its dark theme under an attribute or a class: the system alone would not turn it on. */
function turnDark() {
  const turn = () => {
    for (const name of ['data-theme', 'data-bs-theme', 'data-mode', 'data-color-scheme']) document.documentElement.setAttribute(name, 'dark');
    document.documentElement.classList.add('dark');
  };
  if (document.documentElement) return turn();
  // Before the page has a root, when it runs at every opening.
  new MutationObserver((_, watcher) => document.documentElement && (watcher.disconnect(), turn())).observe(document, { childList: true });
}

async function darken(page) {
  // Again: the code of the page may have written its own theme over it.
  await page.evaluate(turnDark);
  await page.waitForTimeout(150);
  const shot = (await page.screenshot({ type: 'jpeg', quality: 50, animations: 'disabled' })).toString('base64');
  // What is painted decides: the ground may be on a wrapper, or a white panel may cover a dark body.
  const light = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${data}`;
    await image.decode();
    const side = 40;
    const paint = Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d');
    paint.drawImage(image, 0, 0, side, side);
    const { data: points } = paint.getImageData(0, 0, side, side);
    let bright = 0;
    for (let at = 0; at < points.length; at += 4) bright += Math.max(points[at], points[at + 1], points[at + 2]) > 150;
    return bright > (side * side) / 2;
  }, shot).catch(() => false);
  return light ? [{ level: 'attenzione', rule: 'tema-scuro-assente', law: null, text: 'chiesto il tema scuro, la pagina resta in gran parte chiara', on: 'pagina' }] : [];
}

const FRAMES = [0, 150, 350, 700];
async function shoot(root, options, dir) {
  const acts = Boolean(options.login || options.journey);
  const targets = options.pages.map((text) => address(text, { remote: options.remote, acts }));
  const [login, journey] = [options.login, options.journey].map((file) => (file ? readSteps(file) : []));
  for (const list of [login, journey]) onlyHere(list, targets[0]);
  const rules = readRules(root);
  const home = engine(root);
  if (!home) throw new Error('manca il motore delle foto: rilancia l’installazione dell’harness in questo progetto');
  const { chromium } = await import(pathToFileURL(path.join(home, 'playwright-core/index.mjs')).href);
  const axe = readFileSync(path.join(home, 'axe-core/axe.min.js'), 'utf8');
  const browser = await browserOf(chromium);
  // One login for all the widths: applications limit them, and many renew the session at every page.
  let session;
  const atWidth = async (width) => {
    const touch = width < 800;
    const pages = [];
    const [labels, files] = [new Set(), new Set()];
    const context = await browser.newContext({ viewport: { width, height: touch ? 800 : 900 }, hasTouch: touch, isMobile: touch, reducedMotion: options.motion ? 'no-preference' : 'reduce', bypassCSP: true, ...(options.readOnly ? { serviceWorkers: 'block' } : {}), ...(session ? { storageState: session } : {}), ...(options.dark ? { colorScheme: 'dark' } : {}) });
    if (options.dark) await context.addInitScript(turnDark);
    const stillHere = acts ? await keepHere(context) : () => {};
    const writes = options.readOnly ? await holdWrites(context) : null;
    const page = await context.newPage();
    const broken = [];
    page.on('pageerror', (error) => broken.push({ level: 'errore', rule: 'pagina-rotta', law: 20, text: `errore della pagina: ${error.message.split('\n')[0].slice(0, 160)}`, on: 'pagina' }));
    // Answers the page is still waiting for: a photo taken now shows the waiting, not the page.
    const late = new Set();
    page.on('request', (request) => { if (['fetch', 'xhr'].includes(request.resourceType())) late.add(request); });
    for (const end of ['requestfinished', 'requestfailed']) page.on(end, (request) => late.delete(request));
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) late.clear(); });
    let refused = false;
    page.on('response', (response) => { refused ||= response.status() === 429; });
    // An application that limits its requests sends to the login page: wait for it, then enter again.
    const open = async (url) => {
      const arrived = () => same(new URL(page.url()).pathname, url.pathname);
      let response;
      for (let tries = 0; ; tries += 1) {
        refused = false;
        response = await page.goto(url.href, { timeout: 30_000 });
        await settled(page);
        if (!refused || arrived() || tries === 3) break;
        await page.waitForTimeout(limitPause());
      }
      return { response, arrived: arrived() };
    };
    const snap = async (title, at, found, more = {}) => {
      // A sweep photographs one page at many widths: there the width is the difference.
      const label = oneName(labels, `${title}|${at}`).replace(`|${at}`, '');
      const file = `${oneName(files, `${slug(label)}-${at}`)}.png`;
      const { screen, ...rest } = more;
      const { cut, pieces } = await photograph(page, path.join(dir, file), { screen });
      const entry = { page: label, width: at, photo: file, pieces, sha256: digest(path.join(dir, file)), parts: [], ...rest, found: [...found, ...(cut ? [{ level: 'nota', rule: 'foto-tagliata', law: null, text: `pagina più alta di ${TALLEST}px: la foto si ferma lì`, on: 'pagina' }] : [])] };
      pages.push(entry);
      return entry;
    };
    // What moves, as it moves: the photo below is taken when everything has stopped.
    const film = async (label) => {
      const from = Date.now();
      const frames = [];
      let moving = 0;
      for (const at of FRAMES) {
        await page.waitForTimeout(Math.max(0, from + at - Date.now()));
        const file = `${oneName(files, `${slug(label)}-${width}-moto-${frames.length + 1}`)}.png`;
        moving += await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length).catch(() => 0);
        await page.screenshot({ path: path.join(dir, file) });
        frames.push(file);
      }
      const still = !moving && new Set(frames.map((file) => digest(path.join(dir, file)))).size === 1;
      return { frames, notes: still ? [{ level: 'nota', rule: 'nessun-movimento', law: null, text: `nei primi ${FRAMES.at(-1)} ms non si muove nulla`, on: 'pagina' }] : [] };
    };
    const record = async (label, notes, { screen = false, frames } = {}) => {
      if (options.motion && !frames) {
        const seen = await film(label);
        frames = seen.frames;
        notes = [...notes, ...seen.notes];
      }
      await settled(page);
      if (options.dark) notes = [...notes, ...(await darken(page))];
      if (late.size) notes = [...notes, { level: 'nota', rule: 'dati-in-arrivo', law: 6, text: `foto scattata mentre la pagina aspettava ancora ${late.size === 1 ? 'una risposta' : `${late.size} risposte`}: può mostrare l’attesa, non i dati`, on: [...late].slice(0, 2).map((request) => new URL(request.url()).pathname).join(', ') }];
      const entry = await snap(label, width, [], { screen, ...(frames ? { frames } : {}) });
      const { found: all, ...rest } = await page.evaluate(measurePage, { touch, rules });
      const found = options.motion ? all.filter(({ rule }) => rule !== 'movimento-ridotto') : all;
      const shape = await page.evaluate(measureShape);
      const { looks, found: foreign } = await page.evaluate(measureLook);
      Object.assign(entry, rest);
      entry.found.unshift(...broken.splice(0), ...notes, ...(writes?.take() ?? []), ...found, ...shape, ...foreign, ...(await axeFindings(page, axe)));
      return looks;
    };
    const steps = async (list, base, onPhoto) => {
      const notes = [];
      let scrolled = false;
      for (const [i, step] of list.entries()) {
        stillHere(page);
        if (step.photo) {
          await onPhoto(step.photo, notes.splice(0), { screen: scrolled });
          continue;
        }
        const was = page.url();
        if ('scroll' in step) scrolled = step.scroll > 0;
        await act(page, step, base, notes, stillHere, Boolean(writes)).catch(async (error) => {
          const file = path.join(root, FOLDER, `fermo-${width}.png`);
          const seen = await page.screenshot({ path: file, timeout: 5000 }).then(() => `. Dove si è fermato: ${file}`, () => '');
          throw new Error(`passo ${i + 1} a ${width}px (${Object.keys(step)[0]}): ${error.message.split('\n')[0]}${seen}`);
        });
        stillHere(page);
        // Another page opens at its top.
        if (page.url() !== was || 'goto' in step || 'go' in step) scrolled = false;
      }
      return notes;
    };
    if (login.length) {
      // A session kept only by the tab does not come along: then the steps are repeated.
      if (!(await open(targets[0])).arrived || !session) await steps(login, targets[0], async () => {});
      await settled(page);
      broken.length = 0;
    }
    for (const url of targets) {
      const label = labelOf(url);
      if (options.stress) {
        const first = pages.length;
        await stress({ page, url, label, open, snap, broken: () => broken.splice(0) });
        if (options.dark) pages[first]?.found.push(...(await open(url), await darken(page)));
        continue;
      }
      const { response } = await open(url);
      const notes = [];
      if (response && response.status() >= 400) notes.push({ level: 'errore', rule: 'pagina-non-servita', law: 20, text: `il server risponde ${response.status()}`, on: 'pagina' });
      const landed = new URL(page.url());
      if (!same(landed.pathname, url.pathname)) notes.push({ level: 'errore', rule: 'altra-pagina', law: null, text: `chiesta ${url.pathname}, aperta ${landed.pathname}: forse serve --login`, on: 'pagina' });
      const opening = await page.evaluate(openingTime).catch(() => null);
      if (opening > SLOW_OPENING_MS) notes.push({ level: 'attenzione', rule: 'apertura-lenta', law: 6, text: `il contenuto principale si vede dopo ${opening} ms, meglio entro ${SLOW_OPENING_MS}`, on: 'pagina' });
      let film1;
      if (options.motion) {
        // Opened again: the entrance is over by the time a page has settled.
        await page.goto(url.href, { waitUntil: 'commit' });
        // An application draws after its code has arrived: until then there is nothing to film.
        await page.waitForFunction(() => document.body && (document.body.innerText.trim() || document.querySelector('img, svg, canvas, video')), null, { timeout: 10_000 }).catch(() => {});
        film1 = await film(label);
        notes.push(...film1.notes);
      }
      const looks = await record(label, notes, { frames: film1?.frames });
      Object.assign(pages.at(-1), { opening, looks });
      pages.at(-1).found.push(...(await focusFindings(page)));
    }
    if (journey.length) {
      await open(targets[0]);
      writes?.start();
      const seen = async (label, notes, more) => {
        await record(label, notes, more);
        pages.at(-1).found.push(...(await windowFindings(page)));
      };
      const rest = await steps(journey, targets[0], seen);
      if (rest.length || !journey.at(-1).photo) await seen('fine-percorso', rest);
      // Only at the end: the keyboard moves through the page and would change the steps that follow.
      if (!pages.at(-1).found.some(({ rule }) => rule === 'finestra-senza-tastiera')) pages.at(-1).found.push(...(await windowFindings(page, { walk: true })));
      pages.at(-1).found.push(...(await focusFindings(page)));
    }
    if (login.length) session = await context.storageState();
    await context.close();
    return pages;
  };
  try {
    // A journey writes: two widths at once on the same data would disturb each other.
    if (!login.length && !journey.length) return (await Promise.all(options.widths.map(atWidth))).flat();
    const pages = [];
    for (const width of options.widths) pages.push(...(await atWidth(width)));
    return pages;
  } finally {
    await browser.close();
  }
}

// The numbers of a text change with the data: the same fault keeps its key.
// A sweep moves the width of a fault with every correction: there the fault is the same at any width.
const keyOf = ({ page, width, sweep }, item) => [page, sweep ? 'ogni' : width, item.rule, item.on.replace(/\d+/g, '#')].join('|');
const errorsOf = (pages) => pages.flatMap((page) => page.found.filter(({ level }) => level === 'errore').map((item) => ({ ...item, page: page.page, width: page.width, key: keyOf(page, item) })));

/** What a change brought: errors that were not there, errors gone, parts of the page that disappeared. */
export function compare(before, after, agreed = []) {
  const [old, now] = [errorsOf(before), errorsOf(after)];
  const count = (list) => list.reduce((all, { key }) => all.set(key, (all.get(key) ?? 0) + 1), new Map());
  const minus = (list, other) => {
    const left = count(other);
    return list.filter(({ key }) => !(left.get(key) > 0 && left.set(key, left.get(key) - 1)));
  };
  const lost = [];
  const missing = [];
  for (const page of before) {
    const twin = after.find((item) => item.page === page.page && item.width === page.width);
    if (!twin && page.sweep) continue;
    if (!twin) missing.push(`${page.page} a ${page.width}px`);
    else {
      // Dates and amounts change by themselves: a part is the same when only its numbers differ.
      const plain = (part) => part.replace(/\d+/g, '0');
      const left = twin.parts.filter((part) => !page.parts.includes(part)).map(plain);
      for (const part of page.parts) {
        if (twin.parts.includes(part) || agreed.includes(part)) continue;
        const at = left.indexOf(plain(part));
        if (at >= 0) left.splice(at, 1);
        else lost.push({ page: page.page, width: page.width, part });
      }
    }
  }
  const opening = after.flatMap(({ page, width, opening: ms }) => {
    const was = before.find((item) => item.page === page && item.width === width)?.opening;
    return Number.isFinite(was) && Number.isFinite(ms) ? [{ page, width, was, ms }] : [];
  });
  // At the first width where it shows: the others say the same.
  const flatter = after.flatMap(({ page, width, depth }) => {
    const was = before.find((item) => item.page === page && item.width === width)?.depth;
    const less = Object.entries(was ?? {}).filter(([kind, times]) => depth && times > 0 && depth[kind] < times / 2);
    return less.length ? [{ page, width, text: less.map(([kind, times]) => `${kind} ${times} → ${depth[kind]}`).join(', ') }] : [];
  }).filter(({ page }, i, all) => all.findIndex((item) => item.page === page) === i);
  return { introduced: minus(now, old), solved: minus(old, now), lost, missing, opening, flatter };
}

const faultsOf = (pages) => [...new Set(errorsOf(pages.filter(({ sweep }) => !sweep)).map(({ page, width, rule }) => `${page}|${width}|${rule}`))];
/** The faults of now that had already gone away from the same page at the same width: a correction that taught nothing. */
export function comeback(history, pages) {
  const back = faultsOf(pages).filter((fault) => {
    const [page, width] = fault.split('|');
    const seen = history.filter(({ faults, photos }) => faults && photos.some((item) => item.page === page && String(item.width) === width)).map(({ faults }) => faults.includes(fault));
    return seen.includes(true) && seen.lastIndexOf(false) > seen.indexOf(true);
  });
  return pages.flatMap(({ page, width, found }) => found.filter(({ rule }) => back.includes(`${page}|${width}|${rule}`)).map(({ rule, text }) => ({ page, width, rule, text })))
    .filter((item, i, all) => all.findIndex(({ page, rule }) => page === item.page && rule === item.rule) === i);
}

/** The same thing with two looks on two pages: which value where. At least two pages photographed at one width. */
export function coherence(pages) {
  const seen = new Map();
  for (const { page, width, looks } of pages) {
    for (const [role, traits] of Object.entries(looks ?? {})) {
      for (const [trait, value] of Object.entries(traits)) {
        const key = `${role}|${trait}|${width}`;
        const item = seen.get(key) ?? { role, trait, width, values: new Map() };
        item.values.set(value, [...(item.values.get(value) ?? []), page]);
        seen.set(key, item);
      }
    }
  }
  const merged = new Map();
  for (const { role, trait, width, values } of seen.values()) {
    if (values.size < 2) continue;
    const list = [...values].sort((a, b) => b[1].length - a[1].length).map(([value, where]) => ({ value, pages: where }));
    const key = `${role}|${trait}|${JSON.stringify(list)}`;
    merged.set(key, { role, trait, widths: [...(merged.get(key)?.widths ?? []), width], values: list });
  }
  return [...merged.values()];
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function sheet(report, base) {
  const rows = report.pages.map((page) => {
    const twin = base?.pages.find((item) => item.page === page.page && item.width === page.width);
    const shot = (title, src) => `<figure><figcaption>${title}</figcaption><img src="${escape(src)}" alt="${escape(`${page.page} a ${page.width}px, ${title}`)}"></figure>`;
    const list = page.found.map((item) => `<li><b>${item.level}</b> ${escape(item.text)} <i>${escape(item.on)}</i></li>`).join('');
    return `<section><h2>${escape(page.page)} · ${page.width}px</h2><div>${twin ? shot('prima', `../${base.name}/${twin.photo}`) : ''}${shot(twin ? 'dopo' : 'oggi', page.photo)}</div><details><summary>${page.found.length} segnalazioni</summary><ul>${list}</ul></details></section>`;
  });
  return `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(report.name)}</title><style>body{font:16px/1.5 system-ui;margin:24px;color:#1a1a1a;background:#f4f4f2}section{margin-bottom:48px}section>div{display:flex;gap:24px;align-items:flex-start;overflow-x:auto}figure{margin:0;flex:0 1 auto}img{max-width:100%;border:1px solid #bbb;background:#fff}figcaption{font-weight:600;margin-bottom:8px}</style><h1>Foto «${escape(report.name)}»</h1>${rows.join('')}</html>`;
}

const readReport = (root, name) => {
  const file = path.join(root, FOLDER, name, 'report.json');
  if (!existsSync(file)) throw new Error(`nessuna foto «${name}»: scattale con --name ${name}`);
  return JSON.parse(readFileSync(file, 'utf8'));
};

export async function look(cwd, args, take = shoot) {
  const options = parseArgs(args);
  const git = (...argv) => execFileSync('git', argv, { cwd, encoding: 'utf8' }).trim();
  const root = git('rev-parse', '--show-toplevel');
  const base = options.against ? readReport(root, options.against) : null;
  const dir = path.join(root, FOLDER, options.name);
  // Photos replace the folder of their name: a draft or the steps somebody keeps there would go with it.
  const there = existsSync(dir) ? readdirSync(dir) : [];
  if (there.length && (!there.includes('report.json') || there.some((name) => !/^(?:index\.html|report\.json)$|\.(?:png|jpe?g|webp)$/i.test(name)))) throw new Error(`${path.join(FOLDER, options.name)} contiene file che non sono foto di look e andrebbero persi: scegli un altro --name`);
  const at = workingTree(root);
  const ready = `${dir}.nuovo`;
  rmSync(ready, { recursive: true, force: true });
  mkdirSync(ready, { recursive: true });
  let pages;
  try {
    if (options.photos) {
      pages = options.pages.map((file, i) => {
        const type = path.extname(file).toLowerCase();
        if (!['.png', '.jpg', '.jpeg', '.webp'].includes(type) || !statSync(file).isFile()) throw new Error(`${file}: serve un'immagine`);
        const photo = `${i + 1}-${slug(path.basename(file, path.extname(file)))}${type}`;
        copyFileSync(file, path.join(ready, photo));
        return { page: path.basename(file), width: null, photo, sha256: digest(path.join(ready, photo)), parts: [], found: [] };
      });
    } else pages = await take(root, options, ready);
    // The code changed while the photos were taken: they show neither version.
    const now = workingTree(root);
    if (now.head !== at.head || now.state !== at.state) throw new Error('il codice è cambiato durante le foto: ripetile');
  } catch (error) {
    rmSync(ready, { recursive: true, force: true });
    throw error;
  }
  const report = { schema: 1, ts: new Date().toISOString(), name: options.name, ticket: options.ticket ?? null, head: at.head, clean: at.clean, measured: !options.photos, against: options.against ?? null, coherence: coherence(pages), pages };
  writeFileSync(path.join(ready, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(path.join(ready, 'index.html'), sheet(report, base));
  rmSync(dir, { recursive: true, force: true });
  execFileSync('mv', [ready, dir]);
  const change = base && compare(base.pages, pages, options.agreed);
  const errors = errorsOf(pages);
  const log = path.join(path.resolve(root, git('rev-parse', '--path-format=absolute', '--git-common-dir')), LOOK_LOG);
  const history = (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').flatMap((line) => {
    try {
      return line ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
  const back = report.measured ? comeback(history, pages) : [];
  appendRecord(log, `${JSON.stringify({
    ts: report.ts, name: report.name, key: report.ticket, head: at.head, clean: at.clean, measured: report.measured,
    base: base && { head: base.head, clean: base.clean, measured: base.measured },
    errors: errors.length, blocking: (change ? change.introduced : errors).length, lost: change ? change.lost.map(({ part }) => part) : [], missing: change?.missing ?? [], agreed: options.agreed, ...(report.measured && { faults: faultsOf(pages) }),
    photos: pages.map(({ page, width, photo, sha256 }) => ({ page, width, file: path.join(FOLDER, options.name, photo), sha256 })),
  })}\n`);
  return { report, change, errors, dir, back };
}

export function summary({ report, change, errors, dir, back = [] }) {
  const lines = [`Foto: ${path.join(dir, 'index.html')}`];
  const sound = report.pages.filter(({ sweep, found }) => sweep && !found.length);
  for (const name of new Set(sound.map(({ page }) => page))) lines.push(`\n${name}, nessun difetto che comincia a: ${sound.filter(({ page }) => page === name).map(({ width }) => `${width}px`).join(', ')} (foto da guardare)`);
  for (const page of report.pages.filter((item) => !sound.includes(item))) {
    const count = (level) => page.found.filter((item) => item.level === level).length;
    lines.push(`\n${page.page}${page.width ? ` a ${page.width}px` : ''} — ${page.photo}: ${count('errore')} errori, ${count('attenzione')} da valutare`);
    if (Number.isFinite(page.opening)) lines.push(`  aperta in ${page.opening} ms`);
    if (page.frames?.length) lines.push(`  il movimento, in ordine: ${page.frames.join(', ')}`);
    if (page.pieces?.length) lines.push(`  da leggere a pezzi, dall’alto: ${page.pieces.join(', ')}`);
    const grouped = new Map();
    for (const item of page.found) {
      const key = `${item.level}|${item.rule}`;
      grouped.set(key, [...(grouped.get(key) ?? []), item]);
    }
    for (const items of [...grouped.values()].sort((a, b) => ['errore', 'attenzione', 'nota'].indexOf(a[0].level) - ['errore', 'attenzione', 'nota'].indexOf(b[0].level))) {
      const [first] = items;
      lines.push(`  ${first.level}${first.law ? ` (legge ${first.law})` : ''}: ${first.text} — ${items.slice(0, 3).map(({ on }) => on).join('; ')}${items.length > 3 ? ` e altri ${items.length - 3}` : ''}`);
    }
  }
  const measured = report.pages.filter(({ idle }) => idle);
  const idle = (measured[0]?.idle ?? []).filter((id) => measured.every((page) => page.idle.includes(id)));
  if (idle.length) lines.push(`\nRegole di ${RULES_FILE} che non hanno trovato nulla in queste pagine: ${idle.join(', ')}. Se la cosa c’è ancora, il selettore è cambiato e la regola non controlla più: correggila.`);
  if (report.coherence?.length) {
    lines.push('\nStessa cosa, aspetto diverso fra le pagine (da valutare):');
    for (const { role, trait, widths, values } of report.coherence) lines.push(`  ${role}, ${trait}${widths.length > 1 ? '' : ` a ${widths[0]}px`}: ${values.map(({ value, pages }) => `${value} in ${pages.join(', ')}`).join(' · ')}`);
  }
  if (change) {
    lines.push(`\nRispetto a «${report.against}»: ${change.solved.length} errori risolti, ${change.introduced.length} nuovi`);
    for (const item of change.introduced.slice(0, 10)) lines.push(`  nuovo: ${item.page} a ${item.width}px, ${item.text} — ${item.on}`);
    for (const { page, width, was, ms } of change.opening) lines.push(`  apertura di ${page} a ${width}px: prima ${was} ms, ora ${ms} ms`);
    if (change.lost.length) lines.push(`Non più sulla pagina (dillo all’utente, o ripeti con --agreed "<parte>"):\n${change.lost.slice(0, 30).map(({ page, width, part }) => `  ${page} a ${width}px: ${part}`).join('\n')}`);
    if (change.flatter?.length) lines.push(`Profondità persa rispetto a prima (voluta? confrontala con «Gusto»):\n${change.flatter.map(({ page, width, text }) => `  ${page} a ${width}px: ${text}`).join('\n')}`);
    if (change.missing.length) lines.push(`Non rifotografate: ${change.missing.join(', ')}`);
  }
  if (back.length) lines.push(`\nGià corretto una volta, è tornato:\n${back.slice(0, 5).map(({ page, width, text }) => `  ${page} a ${width}px: ${text}`).join('\n')}\nCorreggi la causa, poi scrivi che cosa insegna in docs/ux/lezioni.md, sotto il mestiere che lo ha rifatto; se si misura, un controllo in docs/ux/regole.json.`);
  if (!report.clean) lines.push('\nCodice non ancora committato: queste foto non valgono come prova del ticket.');
  const blocking = change ? change.introduced.length : errors.length;
  const old = report.pages.flatMap(({ found }) => found).filter(({ level }) => level === 'errore').length;
  lines.push(`\nlook: ${blocking ? `${blocking} errori${change ? ' nuovi' : ''} da correggere` : `${old ? `nessun errore nuovo, ${old} c’erano già` : 'nessun errore misurabile'}. Il resto si giudica guardando le foto`}`);
  return { text: lines.join('\n'), code: blocking ? 1 : 0 };
}

const BLIND_LOG = 'harness-look-blind.jsonl';
/** Two sets of photos as 1 and 2: the order is drawn here and written where the judge does not look. */
export function blind(cwd, [a, b, ...rest], draw = () => randomInt(2)) {
  if (!a || !b || a === b || rest.length) throw new Error('Uso: harness/run look --blind <nome> <nome>, due serie di foto già scattate');
  const git = (...argv) => execFileSync('git', argv, { cwd, encoding: 'utf8' }).trim();
  const root = git('rev-parse', '--show-toplevel');
  const [one, two] = [a, b].map((name) => readReport(root, name));
  const shots = (report) => report.pages.map(({ page, width }) => `${page} a ${width}px`).sort().join(', ');
  // A page that only one of them shows would tell the judge which is which.
  if (shots(one) !== shots(two)) throw new Error(`le due serie non mostrano le stesse pagine: ${shots(one)} / ${shots(two)}`);
  const dir = mkdtempSync(path.join(root, FOLDER, 'cieca-'));
  const order = draw() ? [two, one] : [one, two];
  for (const [i, report] of order.entries()) {
    mkdirSync(path.join(dir, String(i + 1)));
    for (const { photo, pieces = [], frames = [] } of report.pages) for (const file of [photo, ...pieces, ...frames]) copyFileSync(path.join(root, FOLDER, report.name, file), path.join(dir, String(i + 1), file));
  }
  appendFileSync(path.resolve(root, git('rev-parse', '--path-format=absolute', '--git-common-dir'), BLIND_LOG), `${JSON.stringify({ dir: path.basename(dir), order: order.map(({ name }) => name) })}\n`);
  return dir;
}

export function unblind(cwd, name) {
  const file = path.resolve(cwd, execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim(), BLIND_LOG);
  const lines = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  const found = lines.find(({ dir }) => dir === path.basename(name ?? ''));
  if (!found) throw new Error(`nessun confronto «${name ?? ''}»`);
  return found.order;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const [first, ...names] = process.argv.slice(2);
    if (first === '--blind') console.log(`Per il giudice: ${blind(process.cwd(), names)}, cartelle 1 e 2. Dopo il giudizio: harness/run look --unblind <cartella>`);
    else if (first === '--unblind') console.log(unblind(process.cwd(), names[0]).map((name, i) => `${i + 1} = ${name}`).join('\n'));
    else {
      const { text, code } = summary(await look(process.cwd(), process.argv.slice(2)));
      console.log(text);
      process.exitCode = code;
    }
  } catch (error) {
    console.error(`look: ${error.message}`);
    process.exitCode = 2;
  }
}
