import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dropNotebook, uninstall } from '../lib/commands.mjs';
import { conflicts, dropBlock, installState, mergeJson, mergedFiles, ownedFiles, projectOf, putBlock, readState, seedFiles, slugOf, trackedText, walk, write, writeState } from '../lib/files.mjs';
import { download, pluginHere, prerequisites } from '../lib/tools.mjs';
import { PACKAGE_ROOT, sha256 } from '../lib/util.mjs';

const lock = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'lock.json'), 'utf8'));
// Names that must never ship: one regular expression per line in test/private-words.txt, which Git ignores.
const privateWords = existsSync(new URL('./private-words.txt', import.meta.url))
  ? readFileSync(new URL('./private-words.txt', import.meta.url), 'utf8').split('\n').map((line) => line.trim()).filter(Boolean)
  : [];
const forbidden = (...patterns) => new RegExp([...patterns, ...privateWords].join('|'), 'i');
const project = { slug: 'mio-progetto', name: 'Mio Progetto' };

function repo(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'eic-harness-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args], { cwd: dir });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}
const emptySkills = (dir) => {
  for (const runtime of ['codex', 'claude']) mkdirSync(path.join(dir, 'skills', runtime), { recursive: true });
  return path.join(dir, 'skills');
};

test('merging keeps the values of the project and adds only what is missing', () => {
  const merged = mergeJson({ model: 'opus', list: ['a'], deep: { x: false } }, { model: 'fable', list: ['a', 'b'], deep: { x: true, y: 1 } });
  assert.deepEqual(merged, { model: 'opus', list: ['a', 'b'], deep: { x: false, y: 1 } });
});

test('a block is replaced in place, never duplicated, and can be taken out', () => {
  const marks = ['<!-- A -->', '<!-- B -->'];
  const once = putBlock('mio testo\n', 'uno', marks);
  const twice = putBlock(once, 'due', marks);
  assert.equal(twice.match(/<!-- A -->/g).length, 1);
  assert.match(twice, /mio testo[\s\S]*due/);
  assert.equal(dropBlock(twice, marks), 'mio testo\n');
});

test('merging twice changes nothing', (t) => {
  const dir = repo(t);
  for (const [rel, text] of mergedFiles(dir, project)) write(dir, rel, text);
  assert.deepEqual([...mergedFiles(dir, project).keys()], []);
  assert.match(readFileSync(path.join(dir, '.mcp.json'), 'utf8'), /"mio-progetto"/);
});

test('an existing Codex profile only gains the missing servers', (t) => {
  const dir = repo(t);
  write(dir, '.codex/config.toml', 'model = "mio"\n');
  const text = mergedFiles(dir, project).get('.codex/config.toml');
  assert.match(text, /^model = "mio"\n/);
  assert.match(text, /\[mcp_servers\.engram\]\ncommand/);
  assert.match(text, /\[mcp_servers\.context7\]\ncommand/);
  assert.doesNotMatch(text, /permissions/);
});

test('invalid project JSON stops before any write', (t) => {
  const dir = repo(t);
  write(dir, '.mcp.json', '{ rotto');
  assert.throws(() => mergedFiles(dir, project), /\.mcp\.json del progetto non e' JSON valido/);
});

test('a file the user has or changed is a conflict; ours from a previous version is not', (t) => {
  const dir = repo(t);
  const owned = new Map([['REVIEW.md', { data: Buffer.from('nuovo') }]]);
  assert.deepEqual(conflicts(dir, owned, { owned: {} }), []);
  write(dir, 'REVIEW.md', 'vecchio');
  assert.deepEqual(conflicts(dir, owned, { owned: {} }), ['REVIEW.md']);
  assert.deepEqual(conflicts(dir, owned, { owned: { 'REVIEW.md': sha256('vecchio') } }), []);
});

test('a clone keeps the name of the project and tells our previous files from changed ones', (t) => {
  const dir = repo(t);
  assert.deepEqual(projectOf(dir), { name: path.basename(dir), slug: slugOf(path.basename(dir)) });
  write(dir, 'harness/manifest.json', '{"project":"dal-manifesto"}');
  assert.equal(projectOf(dir).slug, 'dal-manifesto');
  write(dir, 'REVIEW.md', 'vecchio');
  write(dir, 'HARNESS.md', 'cambiato a mano');
  write(dir, 'harness/installed.json', trackedText('4.2.0', project, { 'REVIEW.md': sha256('vecchio'), 'HARNESS.md': sha256('vecchio') }));
  assert.deepEqual(projectOf(dir), { name: project.name, slug: project.slug });
  const next = new Map([['REVIEW.md', { data: Buffer.from('nuovo') }], ['HARNESS.md', { data: Buffer.from('nuovo') }]]);
  assert.deepEqual(conflicts(dir, next, installState(dir)), ['HARNESS.md']);
  assert.equal(readState(dir).version, undefined);
  write(dir, 'harness/installed.json', '{ rotto');
  assert.deepEqual(installState(dir).owned, {});
});

test('nothing is written through a linked directory', (t) => {
  const dir = repo(t);
  const outside = path.join(dir, 'fuori');
  mkdirSync(outside);
  symlinkSync(outside, path.join(dir, '.claude'));
  assert.throws(() => write(dir, '.claude/x.md', 'x'), /collegamento/);
  assert.equal(existsSync(path.join(outside, 'x.md')), false);
});

test('uninstall restores merged files, removes ours and keeps what the user changed', (t) => {
  const dir = repo(t);
  write(dir, '.mcp.json', '{"mcpServers":{}}\n');
  write(dir, 'CLAUDE.md', 'Le mie regole\n');
  const before = Object.fromEntries(['.mcp.json', 'CLAUDE.md'].map((rel) => [rel, readFileSync(path.join(dir, rel), 'utf8')]));
  const state = { version: '1', owned: {}, merged: {}, seeds: [] };
  for (const [rel, text] of mergedFiles(dir, project)) {
    write(dir, rel, text);
    state.merged[rel] = { before: before[rel] ?? null, hash: sha256(text) };
  }
  for (const rel of ['harness/a.mjs', 'harness/b.mjs']) {
    write(dir, rel, rel);
    state.owned[rel] = sha256(rel);
  }
  writeState(dir, state);
  write(dir, 'harness/b.mjs', 'modificato da me');
  write(dir, 'CLAUDE.md', `${readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8')}\nAggiunta dopo\n\n<!-- HARNESS:PROJECT:START -->\ngenerata\n<!-- HARNESS:PROJECT:END -->\n`);
  write(dir, 'AGENTS.md', `${readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')}\n<!-- HARNESS:PROJECT:START -->\ngenerata\n<!-- HARNESS:PROJECT:END -->\n`);

  assert.equal(uninstall(dir), 0);

  assert.equal(readFileSync(path.join(dir, '.mcp.json'), 'utf8'), before['.mcp.json']);
  assert.equal(readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), 'Le mie regole\nAggiunta dopo\n');
  assert.equal(existsSync(path.join(dir, 'AGENTS.md')), false);
  assert.equal(existsSync(path.join(dir, 'harness/a.mjs')), false);
  assert.equal(readFileSync(path.join(dir, 'harness/b.mjs'), 'utf8'), 'modificato da me');
  assert.equal(readState(dir).version, undefined);
});

test('seeds are written once and then belong to the project', (t) => {
  const dir = repo(t);
  const seeds = seedFiles(dir, new Date('2026-12-28T12:00:00Z'));
  assert.match(seeds.get('docs/harness/RULES.md'), /\| R1 \| .* \| 28\/03\/2027 \|/);
  for (const [rel, text] of seeds) write(dir, rel, text);
  assert.equal(seedFiles(dir).size, 0);
});

test('the old notebook goes away only when nobody wrote in it', (t) => {
  const dir = repo(t);
  const file = path.join(dir, '.claude/napkin.md');
  dropNotebook(dir);
  write(dir, '.claude/napkin.md', '# Napkin Runbook\n');
  dropNotebook(dir);
  assert.equal(existsSync(file), false);
  write(dir, '.claude/napkin.md', '# Napkin Runbook\nmy note\n');
  dropNotebook(dir);
  assert.equal(existsSync(file), true);
});

test('a download whose checksum differs is refused', async () => {
  await assert.rejects(download('data:text/plain,ciao', '0'.repeat(64)), /SHA-256 diverso/);
  assert.equal((await download('data:text/plain,ciao', sha256('ciao'))).toString(), 'ciao');
});

test('a plugin another project installed for itself does not count here', () => {
  const item = { id: 'a@b', enabled: true, projectEnabled: true };
  assert.equal(pluginHere({ ...item, projectPath: '/altro' }, 'a@b', '/qui'), false);
  assert.equal(pluginHere({ ...item, projectPath: '/qui' }, 'a@b', '/qui'), true);
  assert.equal(pluginHere(item, 'a@b', '/qui'), true);
});

test('missing programs are planned, or named with the command to run', () => {
  const has = (...names) => (name) => (names.includes(name) ? `/bin/${name}` : null);
  const base = ['git', 'npm', 'python3', 'flock', 'timeout'];
  assert.deepEqual(prerequisites(lock, has(...base, 'claude', 'codex'), 'linux'), []);
  assert.deepEqual(prerequisites(lock, has(...base, 'claude'), 'linux'), [['npm', ['install', '-g', lock.npm.codex]]]);
  assert.deepEqual(prerequisites(lock, has('git', 'npm', 'python3', 'brew', 'claude', 'codex'), 'darwin'), [['brew', ['install', 'flock', 'coreutils']]]);
  assert.throws(() => prerequisites(lock, has('git', 'npm', 'python3'), 'linux'), /apt-get install -y util-linux coreutils/);
});

test('the package carries no private data and no file of third-party skills', () => {
  const dirs = ['payload', 'templates', 'patches', 'lib'];
  const secret = forbidden('@gmail', '\\b(?:192\\.168|10\\.\\d+|100\\.\\d+)\\.\\d+\\.\\d+', '-----BEGIN [A-Z ]*PRIVATE KEY');
  for (const dir of dirs) {
    for (const rel of walk(path.join(PACKAGE_ROOT, dir))) {
      // The guard's own tests hold fake keys on purpose.
      if (rel.endsWith('guard-hook.test.mjs')) continue;
      assert.doesNotMatch(readFileSync(path.join(PACKAGE_ROOT, dir, rel), 'utf8'), secret, `${dir}/${rel}`);
    }
  }
  const shipped = new Set(walk(path.join(PACKAGE_ROOT, 'payload')).map((rel) => /skills\/([^/]+)\//.exec(rel)?.[1]).filter(Boolean));
  assert.deepEqual(lock.skills.filter((skill) => shipped.has(skill.name)), []);
});

test('the package is neutral: no name, stack or domain of the project it was born in', () => {
  const inherited = forbidden('\\beicd?s?\\b', '\\bEIC[_-]', 'drizzle', 'nestjs', 'apps/(?:api|web|admin)/src', 'packages/design-system', 'tenant_id\\s*=');
  for (const dir of ['payload', 'templates', 'patches']) {
    for (const rel of walk(path.join(PACKAGE_ROOT, dir))) {
      // Synthetic paths in the harness's own tests are not instructions.
      if (rel.endsWith('.test.mjs')) continue;
      assert.doesNotMatch(readFileSync(path.join(PACKAGE_ROOT, dir, rel), 'utf8'), inherited, `${dir}/${rel}`);
    }
  }
});

test('no stack is imposed: no package.json, no package manager, the same commands everywhere', (t) => {
  const dir = repo(t);
  assert.equal(mergedFiles(dir, project).has('package.json'), false);
  assert.equal(ownedFiles(emptySkills(dir), project).get('harness/run').mode & 0o111, 0o111);
  assert.equal(Object.hasOwn(lock.npm, 'pnpm'), false);
  for (const root of ['payload', 'templates']) {
    for (const rel of walk(path.join(PACKAGE_ROOT, root))) {
      if (!/\.(?:md|toml)$|settings\.json$/.test(rel)) continue;
      assert.doesNotMatch(readFileSync(path.join(PACKAGE_ROOT, root, rel), 'utf8'), /\bpnpm\b|\bnpm (?:run|test)\b|harness:(?:next|verify|risk|doctor)/, `${root}/${rel}`);
    }
  }
});

test('a new project starts unconfigured, and its choices survive an update', (t) => {
  const dir = repo(t);
  const config = JSON.parse(seedFiles(dir).get('harness.config.json'));
  assert.equal(config.configured, false);
  assert.equal(config.designSystem.status, 'undecided');
  write(dir, 'harness.config.json', '{"configured":true}');
  assert.equal(seedFiles(dir).has('harness.config.json'), false);
  assert.equal(ownedFiles(emptySkills(dir), project).has('harness.config.json'), false);
  for (const [rel, { data }] of ownedFiles(emptySkills(dir), project)) assert.doesNotMatch(data.toString(), /__PROJECT_(?:SLUG|NAME)__/, rel);
  for (const [rel, text] of mergedFiles(dir, project)) assert.doesNotMatch(text, /__PROJECT_(?:SLUG|NAME)__/, rel);
});

test('every allowed skill is shipped or locked, and every lock is a full commit', (t) => {
  const shipped = walk(path.join(PACKAGE_ROOT, 'payload'));
  for (const runtime of ['claude', 'codex']) {
    const list = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, `payload/harness/skills.${runtime}.json`), 'utf8'));
    for (const name of new Set(Object.values(list.groups).flat())) {
      const locked = lock.skills.some((skill) => skill.name === name && skill.runtimes.includes(runtime));
      assert.ok(locked || shipped.includes(`${list.root}/${name}/SKILL.md`), `${runtime}: ${name}`);
    }
  }
  for (const skill of lock.skills) assert.match(skill.ref, /^[0-9a-f]{40}$/, skill.name);
  const dir = repo(t);
  const files = ownedFiles(emptySkills(dir), project);
  assert.match(files.get('docs/harness/MEMORY_POLICY.md').data.toString(), /`mio-progetto`/);
  assert.equal(slugOf('Città & Co'), 'citta-co');
});

test('documents name only harness files that exist after the installation', (t) => {
  const dir = repo(t);
  const known = new Set([...ownedFiles(emptySkills(dir), project).keys(), ...mergedFiles(dir, project).keys(), ...seedFiles(dir).keys()]);
  const lost = [];
  for (const [rel, { data }] of ownedFiles(emptySkills(dir), project)) {
    if (!/^(HARNESS|REVIEW|docs\/|\.claude\/(agents|commands)|\.codex)/.test(rel)) continue;
    for (const [name] of data.toString().matchAll(/(?<!\.\.\/)\b(?:harness|docs\/(?:harness|agents))\/[\w./-]+\.(?:md|mjs|sh|json)\b/g)) if (!known.has(name)) lost.push(`${rel}: ${name}`);
  }
  assert.deepEqual([...new Set(lost)], []);
});
