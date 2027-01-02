// harness/run look --stress: the page where it is weakest. Every width at which the layout changes, data
// that do not fit, and what it shows while it waits, when there is nothing and when the data do not come.
import { breakpoints, hardData, measurePage, measureShape } from './look-page.mjs';

const NARROWEST = 320;
const WIDEST = 1920;
const STEP = 40;
const MAX_EDGES = 8;
const ROOM = new Set(['scorre-di-lato', 'testo-tagliato', 'comando-tagliato', 'pagina-vuota']);
/** How long an answer may take: a slow one is still an answer. */
const ANSWER_MS = 20_000;
/** Who you are and what you may do: a page without them goes to the login, which says nothing about its states. */
const IDENTITY = /\/(?:auth|session|sessions|login|logout|token|me|whoami|user|profile|config|settings|csrf|i18n|locales?)(?:[/?.]|$)/i;

/** The widths to measure, and among them those to photograph: both sides of each change of layout. */
export function widthsFor(edges) {
  const inside = edges.filter((edge) => edge > NARROWEST + 1 && edge < WIDEST).slice(0, MAX_EDGES);
  const shown = [...new Set([NARROWEST, ...inside.flatMap((edge) => [edge - 1, edge]), WIDEST])].sort((a, b) => a - b);
  const grid = [];
  for (let width = NARROWEST; width <= 1600; width += STEP) grid.push(width);
  return { shown, measured: [...new Set([...shown, ...grid])].sort((a, b) => a - b) };
}

/** Widths at which a control is missing although both a narrower and a wider page have all the others and it. */
export function lostControls(byWidth) {
  const sets = [...byWidth].map(([width, parts]) => [width, new Set(parts)]);
  return sets.flatMap(([width, here], i) => {
    const extra = ([, there]) => ([...here].every((part) => there.has(part)) ? [...there].filter((part) => !here.has(part)) : []);
    const before = sets.slice(0, i).map(extra).find((list) => list.length);
    const after = sets.slice(i + 1).map(extra).find((list) => list.length);
    return before && after ? [{ width, parts: [...new Set([...before, ...after])] }] : [];
  });
}

const ranges = (widths, measured) => {
  if (widths.length === measured.length) return 'a ogni larghezza';
  const groups = [];
  for (const width of widths) {
    const last = groups.at(-1);
    if (last && measured.indexOf(width) === measured.indexOf(last.at(-1)) + 1) last.push(width);
    else groups.push([width]);
  }
  return groups.map((group) => (group.length > 1 ? `da ${group[0]} a ${group.at(-1)}px` : `a ${group[0]}px`)).join(' e ');
};

/** One finding for each cause, at the narrowest width where it shows, with all its widths in words. */
export function gather(byWidth) {
  const measured = [...byWidth.keys()];
  const causes = new Map();
  for (const [width, found] of byWidth) {
    for (const item of found) {
      const key = item.rule === 'scorre-di-lato' ? item.rule : `${item.rule}|${item.on}`;
      const cause = causes.get(key) ?? { item, widths: [] };
      if (!cause.widths.includes(width)) cause.widths.push(width);
      causes.set(key, cause);
    }
  }
  return [...causes.values()].map(({ item, widths }) => ({ ...item, width: widths[0], text: `${item.text}, ${ranges(widths, measured)}` }));
}

const linesOf = (text) => text.split('\n').map((line) => line.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()).filter(Boolean);
/** What the words of a page say, or do not say, while it waits, without data and without an answer. */
export function stateFindings({ full, waiting, empty, failed }) {
  const [all, wait, none, fail] = [full, waiting, empty, failed].map(linesOf);
  const same = (a, b) => a.join('\n') === b.join('\n');
  const adds = (list) => list.some((line) => !all.includes(line));
  // The answers changed nothing on the page: these requests do not feed it.
  if (same(all, none) && same(all, fail)) return [];
  const found = [];
  const say = (state, level, rule, text) => found.push({ state, level, rule, law: 6, text, on: 'pagina' });
  if (same(fail, none)) say('errore', 'errore', 'errore-come-vuoto', 'quando i dati non arrivano la pagina dice le stesse parole di quando non ce ne sono');
  else if (same(fail, wait)) say('errore', 'errore', 'attesa-senza-fine', 'quando i dati non arrivano la pagina resta come in attesa');
  else if (!adds(fail)) say('errore', 'errore', 'errore-muto', 'quando i dati non arrivano la pagina non lo dice');
  if (!same(all, none) && !adds(none)) say('vuoto', 'attenzione', 'vuoto-muto', 'senza dati la pagina non dice nulla e non propone che cosa fare');
  if (same(wait, none) && adds(wait)) say('attesa', 'errore', 'attesa-come-vuoto', 'mentre aspetta i dati la pagina dice già che non ce ne sono');
  return found;
}

function emptied(value, depth = 0) {
  if (Array.isArray(value)) return [];
  if (!value || typeof value !== 'object' || depth > 3) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typeof item === 'number' && /count|total|size|numero|totale/i.test(key) ? 0 : emptied(item, depth + 1)]));
}

const data = (request) => request.method() === 'GET' && ['fetch', 'xhr'].includes(request.resourceType()) && !IDENTITY.test(new URL(request.url()).pathname);
const json = (response) => /json/.test(response.headers()['content-type'] ?? '');

/** `open` loads the page again, `snap` photographs it with what was found, `broken` gives the errors of its code. */
export async function stress({ page, url, label, open: load, snap, broken }) {
  const asked = new Set();
  // Paths that never answered the first time, such as a stream: nobody waits for them again.
  const mute = new Set();
  const pathOf = (request) => new URL(request.url()).pathname;
  const awaited = () => [...asked].some((request) => !mute.has(pathOf(request)));
  page.on('request', (request) => data(request) && asked.add(request));
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (request) => asked.delete(request));
  const open = async (address, { wait = true } = {}) => {
    asked.clear();
    await load(address);
    if (!wait || !awaited()) return;
    for (const end = Date.now() + ANSWER_MS; awaited() && Date.now() < end; ) await page.waitForTimeout(100);
    for (const request of asked) mute.add(pathOf(request));
    await page.waitForTimeout(250);
  };
  const measure = async () => {
    const { found, parts } = await page.evaluate(measurePage, { touch: false, rules: [] });
    return { found: [...found.filter(({ rule }) => ROOM.has(rule)), ...(await page.evaluate(measureShape))], controls: parts.filter((part) => /^(?:comando|campo|collegamento): /.test(part)) };
  };
  const room = async () => (await measure()).found;
  const resize = async (width) => {
    await page.setViewportSize({ width, height: width < 800 ? 800 : 900 });
    await page.waitForTimeout(100);
  };
  const words = () => page.evaluate(() => (document.querySelector('main, [role=main]') ?? document.body).innerText);

  const feeds = new Set();
  const listen = (response) => data(response.request()) && json(response) && feeds.add(new URL(response.url()).pathname);
  page.on('response', listen);
  await open(url);
  page.off('response', listen);
  const silent = [...mute];
  const full = await words();
  const { edges, unread } = await page.evaluate(breakpoints);
  const { shown, measured } = widthsFor(edges);

  const faults = new Map();
  const controls = new Map();
  for (const width of measured) {
    await resize(width);
    const at = await measure();
    faults.set(width, at.found);
    controls.set(width, at.controls);
  }
  for (const { width, parts } of lostControls(controls)) faults.get(width).push({ level: 'errore', rule: 'comandi-spariti', law: 4, text: 'questi comandi ci sono più stretto e più largo, qui no', on: parts.slice(0, 6).join(', ') });
  const found = gather(faults);
  const notes = [
    ...(unread ? [{ level: 'nota', rule: 'stili-non-letti', law: null, text: `${unread} fogli di stile di un altro sito: i loro cambi di forma non si conoscono, provati solo ogni ${STEP}px`, on: 'pagina' }] : []),
    ...(edges.length > MAX_EDGES ? [{ level: 'nota', rule: 'troppi-cambi', law: 8, text: `la pagina cambia forma a ${edges.length} larghezze diverse: ${edges.join(', ')}`, on: 'pagina' }] : []),
  ];
  for (const width of [...new Set([...shown, ...found.map((item) => item.width)])].sort((a, b) => a - b)) {
    await resize(width);
    await snap(label, width, [...(width === NARROWEST ? [...broken(), ...notes] : []), ...found.filter((item) => item.width === width).map(({ width: _, ...item }) => item)], { sweep: true });
  }

  // Just past a change of layout there is the least room for what that layout shows.
  const tight = edges.filter((edge) => edge > 400 && edge < 1400).slice(0, 4);
  for (const width of [360, ...tight, 1440]) {
    await resize(width);
    await open(url);
    const before = await room();
    const { words: names, amounts } = await page.evaluate(hardData);
    await page.waitForTimeout(150);
    const left = before.reduce((count, { rule }) => count.set(rule, (count.get(rule) ?? 0) + 1), new Map());
    const known = new Set(before.map(({ rule, on }) => `${rule}|${on}`));
    // The names changed with the data: the faults of before are counted, not recognised.
    const after = (await room()).sort((a, b) => known.has(`${b.rule}|${b.on}`) - known.has(`${a.rule}|${a.on}`)).filter(({ rule }) => !(left.get(rule) > 0 && left.set(rule, left.get(rule) - 1)));
    const none = { level: 'nota', rule: 'nessun-dato', law: null, text: 'nessun dato da allungare in tabelle, elenchi o schede: apri la pagina con dati di prova', on: 'pagina' };
    await snap(`${label} · dati difficili`, width, [...broken(), ...after, ...(names + amounts ? [] : [none])]);
  }

  if (!feeds.size) {
    await snap(`${label} · stati`, 1440, [silent.length ? { level: 'nota', rule: 'dati-mai-arrivati', law: 6, text: `${silent.slice(0, 3).join(', ')} non ha risposto in ${ANSWER_MS / 1000} secondi: attesa, vuoto ed errore non sono stati provati`, on: 'pagina' } : { level: 'nota', rule: 'stati-a-mano', law: null, text: 'la pagina arriva già pronta dal server: attesa, vuoto ed errore si provano cambiando i dati o spegnendo ciò che li fornisce', on: 'pagina' }]);
    return;
  }
  await resize(360);
  const said = { full };
  const states = [['attesa', 'waiting'], ['vuoto', 'empty'], ['errore', 'failed']];
  const shots = [];
  for (const [state, key] of states) {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const handler = async (route) => {
      try {
        if (!data(route.request())) return await route.fallback();
        const response = await route.fetch();
        if (!json(response)) return await route.fulfill({ response });
        if (key === 'waiting') await gate;
        if (key === 'failed') return await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"prova"}' });
        return await route.fulfill({ response, json: key === 'empty' ? emptied(await response.json()) : await response.json() });
      } catch {
        // The page moved on and no longer waits for this answer.
        return undefined;
      }
    };
    await page.route('**/*', handler);
    await open(url, { wait: key !== 'waiting' });
    said[key] = await words();
    // Many programs ask again two or three times before they give up.
    for (let tries = 0; key === 'failed' && linesOf(said.failed).join() === linesOf(said.waiting).join() && tries < 8; tries += 1) {
      await page.waitForTimeout(1000);
      said.failed = await words();
    }
    const landed = new URL(page.url()).pathname;
    const away = landed === url.pathname ? [] : [{ level: 'nota', rule: 'altra-pagina', law: null, text: `in questo stato si finisce su ${landed}`, on: 'pagina' }];
    const entry = await snap(`${label} · ${state}`, 360, [...broken(), ...away, ...(await room())]);
    shots.push([state, entry]);
    release();
    await page.unroute('**/*', handler);
  }
  for (const { state, ...item } of stateFindings(said)) shots.find(([name]) => name === state)[1].found.push(item);
}
