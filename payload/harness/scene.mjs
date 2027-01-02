// harness/run scene <file.json> [--out folder] [--quality draft|final]: real-looking pictures of simple objects, made here.
// Objects are boxes described in metres; each becomes a transparent webp with its shadow, and the room a background.
// No library, no picture of others: the browser that `look` already uses does the light.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { browserOf, engine } from './look.mjs';

const KINDS = { plain: 0, wood: 1, metal: 2, cloth: 3 };
const GLOSS = { plain: 0.08, wood: 0.14, metal: 0.7, cloth: 0 };
const MOST = { boxes: 90, materials: 16 };
const FRAMES = { draft: 24, final: 260 };
export const USAGE = 'Uso: harness/run scene <file.json> [--out cartella] [--quality draft|final]. Esempio del file in .claude/skills/interfaccia/references/scena-3d.md';

/** #rrggbb as the light sees it. */
const linear = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));

/** Checks the description and turns it into what the page draws. Throws with the place of the first mistake. */
export function plan(scene) {
  const fail = (text) => {
    throw new Error(`scena: ${text}`);
  };
  const colour = (value, where) => (/^#[0-9a-f]{6}$/i.test(value ?? '') ? linear(value) : fail(`${where}: serve un colore #rrggbb`));
  const names = Object.keys(scene?.materials ?? {});
  if (!names.length || names.length > MOST.materials) fail(`servono da 1 a ${MOST.materials} materiali`);
  const materials = names.map((name) => {
    const { kind = 'plain', color, color2 = color, gloss = GLOSS[kind] } = scene.materials[name];
    if (!Object.hasOwn(KINDS, kind)) fail(`materiale «${name}»: kind è ${Object.keys(KINDS).join(', ')}`);
    if (!(gloss >= 0 && gloss <= 1)) fail(`materiale «${name}»: gloss va da 0 a 1`);
    return { a: colour(color, `materiale «${name}»`), b: colour(color2, `materiale «${name}»`), kind: KINDS[kind], gloss };
  });
  const index = (name, where) => (names.includes(name) ? names.indexOf(name) : fail(`${where}: il materiale «${name}» non c’è`));
  const objects = Object.entries(scene.objects ?? {}).map(([name, boxes]) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name === 'stanza') fail(`nome «${name}»: minuscole, cifre e trattini, e non «stanza»`);
    if (!Array.isArray(boxes) || !boxes.length || boxes.length > MOST.boxes) fail(`«${name}»: da 1 a ${MOST.boxes} blocchi`);
    return [name, boxes.map((box, i) => {
      const [x, y, z, w, h, d, material] = Array.isArray(box) ? box : [];
      if (![x, y, z, w, h, d].every(Number.isFinite) || Math.min(w, h, d) <= 0 || y < 0) fail(`«${name}», blocco ${i + 1}: [x, base, z, larghezza, altezza, profondità, materiale], misure positive`);
      return [x, y + h / 2, z, w / 2, h / 2, d / 2, index(material, `«${name}», blocco ${i + 1}`)];
    })];
  });
  const { room } = scene;
  if (!objects.length && !room) fail('serve almeno un oggetto o la stanza');
  // One scale for all: a bedside table stays smaller than a wardrobe.
  const reach = (boxes) => Math.max(...boxes.map(([x, y, z, w, h, d]) => Math.max((Math.hypot(Math.abs(x) + w, Math.abs(z) + d)) / 1.45, (y + h) / 2.2)));
  const size = objects.length ? Math.max(...objects.map(([, boxes]) => reach(boxes))) : 1;
  const sized = objects.map(([name, boxes]) => [name, boxes.map((box) => [...box.slice(0, 6).map((v) => v / size), box[6]])]);
  const turn = scene.turn ?? -24;
  if (!Number.isFinite(turn)) fail('turn è un numero di gradi');
  return {
    materials,
    objects: sized,
    turn: (turn * Math.PI) / 180,
    room: room && { wall: colour(room.wall, 'stanza, wall'), floor: index(room.floor, 'stanza, floor') },
  };
}

async function main(args) {
  const value = (flag, other) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : other);
  const [file] = args;
  const quality = value('--quality', 'final');
  const out = value('--out', '.harness-look/scena');
  if (!file || file.startsWith('--') || !out || !Object.hasOwn(FRAMES, quality)) throw new Error(USAGE);
  const { materials, objects, turn, room } = plan(JSON.parse(readFileSync(file, 'utf8')));
  const tools = engine(process.cwd());
  if (!tools) throw new Error('manca ciò che serve alle foto: rilancia l’installazione dell’harness');
  const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')));
  const browser = await browserOf(chromium, { args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
  try {
    const page = await browser.newPage();
    const broken = new Promise((_, no) => page.on('pageerror', no));
    broken.catch(() => {});
    await page.setContent('<canvas></canvas>');
    await page.addScriptTag({ type: 'module', content: readFileSync(new URL('scene-page.mjs', import.meta.url), 'utf8') });
    await Promise.race([page.waitForFunction(() => globalThis.render), broken]);
    mkdirSync(out, { recursive: true });
    const draw = async (name, job) => {
      const picture = await Promise.race([page.evaluate((one) => globalThis.render(one), { materials, wall: [0, 0, 0], floor: 0, boxes: [], frames: FRAMES[quality], ...job }), broken]);
      const bytes = Buffer.from(picture, 'base64');
      writeFileSync(path.join(out, `${name}.webp`), bytes);
      console.log(`${path.join(out, `${name}.webp`)}  ${Math.round(bytes.length / 1024)} KB`);
    };
    if (room) await draw('stanza', { ...room, room: true, width: 2400, height: 1200, camera: { YAW: 0, CX: 0, CY: 1.55, DIST: 6.6, LOOK: 0.42, FOV: 0.56 } });
    for (const [name, boxes] of objects) await draw(name, { boxes, width: 720, height: 620, camera: { YAW: turn, CX: 0.12, CY: 1.75, DIST: 7.2, LOOK: 0.95, FOV: 0.43 } });
  } finally {
    await browser.close();
  }
}

// Closed by `| head`: the pictures are what matters, the list is not.
process.stdout.on('error', () => {});
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
