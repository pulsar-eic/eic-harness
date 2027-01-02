import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { browserOf, engine } from './look.mjs';
import { plan } from './scene.mjs';

const box = [0, 0, 0, 1, 1, 1, 'rosso'];
const scene = (more = {}) => ({ materials: { rosso: { color: '#c03020' } }, objects: { cubo: [box] }, ...more });

test('a description becomes boxes with their centre, in one scale', () => {
  const made = plan(scene({ objects: { cubo: [box], grande: [[0, 0, 0, 4, 2, 1, 'rosso']] } }));
  const [[, [small]], [, [large]]] = made.objects;
  assert.ok(Math.abs(large[3] / small[3] - 4) < 1e-9);
  assert.ok(Math.abs(small[1] - small[4]) < 1e-9, 'it stands on the floor');
});
test('each mistake is refused with its place', () => {
  for (const [wrong, says] of [
    [{ objects: { cubo: [[0, 0, 0, 1, 1, 1, 'oro']] } }, /blocco 1: il materiale «oro»/],
    [{ objects: { cubo: [[0, 0, 0, 1, 0, 1, 'rosso']] } }, /blocco 1:.*misure positive/],
    [{ objects: { '../fuori': [box] } }, /nome «\.\.\/fuori»/],
    [{ objects: { stanza: [box] } }, /nome «stanza»/],
    [{ objects: { cubo: Array(91).fill(box) } }, /da 1 a 90 blocchi/],
    [{ materials: { rosso: { color: 'red' } } }, /#rrggbb/],
    [{ materials: { rosso: { color: '#c03020', kind: 'vetro' } } }, /kind è/],
    [{ room: { wall: '#223344', floor: 'oro' } }, /stanza, floor/],
    [{ objects: {} }, /almeno un oggetto/],
  ]) assert.throws(() => plan(scene(wrong)), says);
});
test('the picture has the object, its shadow and nothing else', { timeout: 110_000 }, async (t) => {
  let tools;
  let browser;
  try {
    tools = engine(fileURLToPath(new URL('..', import.meta.url)));
    if (!tools) return t.skip('motore delle foto non installato');
    const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')));
    browser = await browserOf(chromium);
  } catch (error) {
    if (!/nessun browser|motore/.test(error.message)) throw error;
    return t.skip(error.message);
  }
  t.after(() => browser.close());
  const dir = mkdtempSync(path.join(os.tmpdir(), 'scene-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.json');
  writeFileSync(file, JSON.stringify(scene()));
  execFileSync(process.execPath, [fileURLToPath(new URL('scene.mjs', import.meta.url)), file, '--out', dir, '--quality', 'draft'], { env: { ...process.env, HARNESS_LOOK_ENGINE: tools } });
  const page = await browser.newPage();
  const at = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/webp;base64,${data}`;
    await image.decode();
    const pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
    pen.drawImage(image, 0, 0);
    const pixel = (x, y) => [...pen.getImageData(x, y, 1, 1).data];
    let shadow = 0;
    for (let x = 0; x < image.width; x += 4) for (let y = 300; y < image.height; y += 4) { const [r, , , a] = pixel(x, y); if (a > 40 && a < 220 && r < 40) shadow += 1; }
    return { corner: pixel(2, 2), middle: pixel(330, 400), shadow };
  }, readFileSync(path.join(dir, 'cubo.webp')).toString('base64'));
  assert.equal(at.corner[3], 0);
  assert.equal(at.middle[3], 255);
  assert.ok(at.middle[0] > at.middle[2] * 1.5, `red: ${at.middle}`);
  assert.ok(at.shadow > 50, `shadow: ${at.shadow}`);
});
