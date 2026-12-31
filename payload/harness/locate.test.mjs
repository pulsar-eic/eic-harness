import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { locate, report, terms } from './locate.mjs';

function repo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'locate-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root });
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const commit = (subject) => {
    git('add', '-A');
    git('commit', '-qm', subject);
  };
  git('init', '-q');
  put('.gitignore', 'graphify-out\nnode_modules\n');
  return { root, put, commit, git, top: async (words, options) => (await locate(root, words, options)).files.map(({ file }) => file) };
}

test('the words of a request lose what every request has, in both languages', () => {
  assert.deepEqual(terms('Aggiungi un ordinamento per le cartelle'), terms('ordinamento cartella'));
  assert.deepEqual(terms('add sort option for folders'), terms('sort options, folder'));
  assert.deepEqual(terms('fatture'), terms('fattura'));
  assert.deepEqual(terms('vorrei modificare'), []);
});

test('path, content, uncommitted files and past commits all lead to the file', async (t) => {
  const { put, commit, top } = repo(t);
  put('src/folder-grid.ts', 'export const grid = 1;\n');
  put('src/a.ts', 'export const sendInvoice = () => 1;\n');
  put('src/b.ts', 'export const x = 1;\n');
  put('src/store.ts', 'export const store = "score";\n');
  put('docs/folder.md', 'folder folder folder\n');
  put('src/folder-grid.test.ts', 'folder\n');
  put('harness/folder.mjs', 'folder\n');
  put('db/migrations/001_folder.sql', 'create table folder ();\n');
  commit('inizio');
  put('src/b.ts', 'export const x = 2;\n');
  commit('feat: calendario delle ferie');
  put('src/nuovo file è.ts', 'export function warehouseStock() {}\n');
  assert.deepEqual(await top('ordina la folder'), ['src/folder-grid.ts']);
  assert.deepEqual(await top('invoices'), ['src/a.ts']);
  assert.deepEqual(await top('calendario ferie'), ['src/b.ts']);
  assert.deepEqual(await top('warehouse'), ['src/nuovo file è.ts']);
  assert.deepEqual(await top('ore'), [], 'a short word is not a piece of another');
});

test('the graph adds symbols, users and tests; what is not found is said', async (t) => {
  const { root, put, commit, git } = repo(t);
  put('src/pay.ts', 'export function chargeCard() {}\n');
  put('src/page.ts', 'import "./pay";\n');
  put('src/pay.test.ts', 'import "./pay";\n');
  commit('x');
  const node = (id, label, source_file, source_location) => ({ id, label, source_file, source_location });
  put('graphify-out/graph.json', JSON.stringify({
    nodes: [node('f', 'pay.ts', 'src/pay.ts', 'L1'), node('c', 'chargeCard()', 'src/pay.ts', 'L1'), node('p', 'page.ts', 'src/page.ts', 'L1'), node('t', 'pay.test.ts', 'src/pay.test.ts', 'L1')],
    links: [{ source: 'p', target: 'c', relation: 'calls' }, { source: 't', target: 'f', relation: 'imports_from' }, { source: 'f', target: 'c', relation: 'contains' }],
  }));
  const found = await locate(root, 'charge unicorno');
  assert.deepEqual(found.files, [{ file: 'src/pay.ts', symbols: [{ name: 'chargeCard()', line: 1 }], usedBy: ['src/page.ts'], tests: ['src/pay.test.ts'] }]);
  assert.match(report(found, 'x'), /chargeCard\(\):1 · usato da 1 file \(src\/page\.ts\) · test src\/pay\.test\.ts/);
  assert.match(report(found, 'x'), /Senza riscontro nel codice: unicorn/);
  const linked = `${root}-linked`;
  t.after(() => rmSync(linked, { recursive: true, force: true }));
  git('worktree', 'add', '-q', linked, '-b', 'altro');
  assert.deepEqual((await locate(linked, 'charge')).files[0].usedBy, ['src/page.ts'], 'the graph of the main checkout');
  put('graphify-out/graph.json', '{ rotto');
  assert.match(report(await locate(root, 'charge'), 'x'), /Grafo assente/);
});

test('the command: usage, no result, no commits, and words that look like options or patterns', async (t) => {
  const { root, put, commit } = repo(t);
  put('src/a.ts', 'export const folder = 1;\n');
  const run = (...args) => spawnSync('sh', [fileURLToPath(new URL('./run', import.meta.url)), 'locate', ...args], { cwd: root, encoding: 'utf8' });
  assert.match(run('folder').stdout, /^src\/a\.ts/);
  commit('x');
  assert.equal(run().status, 2);
  assert.equal(run('folder', '--limit', '0').status, 2);
  assert.equal(run('zebra').status, 1);
  assert.equal(JSON.parse(run('folder', '--limit', '1', '--json').stdout).files.length, 1);
  for (const odd of ['--open-files-in-pager=x folder', 'folder(.*', '$(touch pwned) folder']) assert.match(run(odd).stdout, /src\/a\.ts/, odd);
});

test('short words are found in all their forms, and never as a piece of another', async (t) => {
  const { put, commit, top } = repo(t);
  put('src/product-rating.ts', 'export class ProductRating {}\n');
  put('src/table.ts', 'export const paging = 1;\n');
  put('src/text.ts', 'export const formatString = 1;\n');
  put('src/tags.ts', 'export const list = [];\n');
  put('src/news.ts', 'export const list = [];\n');
  put('src/util.ts', 'export const cache = new Map();\nconst stage = "strong";\n');
  commit('x');
  assert.deepEqual(await top('aggiungi il rating ai prodotti'), ['src/product-rating.ts']);
  assert.deepEqual(await top('paging della tabella'), ['src/table.ts']);
  assert.deepEqual(await top('string'), ['src/text.ts']);
  assert.deepEqual(await top('tags'), ['src/tags.ts']);
  assert.deepEqual(await top('tag'), ['src/tags.ts']);
  assert.equal((await top('mostra le news in home'))[0], 'src/news.ts');
});

test('a file name with quotes is a file like the others', async (t) => {
  const { put, commit, top } = repo(t);
  put('src/vista "finale".ts', 'export const x = 1;\n');
  put('src/a.ts', 'export const y = 1;\n');
  commit('feat: magazzino');
  put('src/a.ts', 'export const y = 2;\n');
  commit('feat: calendario');
  assert.deepEqual(await top('finale'), ['src/vista "finale".ts']);
  assert.deepEqual((await top('magazzino')).sort(), ['src/a.ts', 'src/vista "finale".ts']);
  assert.deepEqual(await top('calendario'), ['src/a.ts']);
});
