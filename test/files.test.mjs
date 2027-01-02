import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { clashText, dropNotebook, uninstall } from '../lib/commands.mjs';
import { MERGED, conflicts, downgrade, dropBlock, ignoredFiles, installState, keepOriginals, mergeJson, mergedFiles, obstacles, ownedFiles, projectOf, putBlock, readState, seedFiles, slugOf, trackedText, userTexts, walk, write, writeState } from '../lib/files.mjs';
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

const read = (dir, rel) => readFileSync(path.join(dir, rel), 'utf8');
const json = (dir, rel) => JSON.parse(read(dir, rel));
// The part of install() that touches merged files, without programs and downloads.
function merge(dir) {
  const state = installState(dir);
  const merged = mergedFiles(dir, project, state);
  const owned = Object.fromEntries([...ownedFiles(emptySkills(path.join(dir, '.git')), project)].map(([rel, { data }]) => [rel, sha256(data)]));
  writeState(dir, { version: '9', owned, seeds: [], replaced: state.replaced, made: state.made, merged: userTexts(dir, project, state, Object.keys(owned)) });
  for (const [rel, text] of merged) write(dir, rel, text);
  write(dir, 'harness/installed.json', trackedText('9', project, {}));
}
// The state 4.5 to 4.6.1 left: the text before the first installation, and the hash of now.
function oldState(dir, before) {
  const merged = Object.fromEntries(MERGED.map((rel) => [rel, { before: before[rel] ?? null, hash: existsSync(path.join(dir, rel)) ? sha256(read(dir, rel)) : null }]));
  writeState(dir, { version: '4.6.1', owned: {}, merged, seeds: [] });
}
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

test('what the user wrote between two installations survives the uninstall', (t) => {
  for (const old of [false, true]) {
    const dir = repo(t);
    const first = { 'CLAUDE.md': 'Le mie regole\n', '.gitignore': 'node_modules\n', '.claude/settings.json': '{"permissions":{"allow":["Bash(make:*)","Bash(git log:*)"]}}\n' };
    for (const [rel, text] of Object.entries(first)) write(dir, rel, text);
    merge(dir);
    write(dir, 'CLAUDE.md', `${read(dir, 'CLAUDE.md')}\nAggiunta\n`);
    write(dir, 'AGENTS.md', `${read(dir, 'AGENTS.md')}\nSolo Codex\n`);
    write(dir, '.gitignore', `${read(dir, '.gitignore')}\n.env\n`);
    write(dir, '.codex/config.toml', `${read(dir, '.codex/config.toml').replace('model_reasoning_effort = "medium"', 'model_reasoning_effort = "high"')}\n[mcp_servers.mio]\ncommand = "mio"\n`);
    const settings = json(dir, '.claude/settings.json');
    settings.permissions.deny.push('Bash(terraform apply:*)');
    settings.model = 'opus';
    settings.hooks.PreToolUse[1].hooks[0].timeout = 30;
    write(dir, '.claude/settings.json', JSON.stringify(settings));
    // As 4.6.1 left it after an update: the edits are in the file, the recorded text is the first one.
    if (old) oldState(dir, first);
    merge(dir);
    assert.equal(json(dir, '.claude/settings.json').hooks.PreToolUse.length, 2);
    assert.equal(uninstall(dir), 0);
    assert.equal(read(dir, 'CLAUDE.md'), 'Le mie regole\nAggiunta\n');
    assert.equal(read(dir, 'AGENTS.md'), 'Solo Codex\n');
    assert.equal(read(dir, '.gitignore'), 'node_modules\n.env\n');
    assert.equal(read(dir, '.codex/config.toml').trim(), 'model_reasoning_effort = "high"\n\n[mcp_servers.mio]\ncommand = "mio"');
    assert.deepEqual(json(dir, '.claude/settings.json'), { permissions: { allow: ['Bash(make:*)', 'Bash(git log:*)'], deny: ['Bash(terraform apply:*)'] }, model: 'opus' });
    assert.equal(existsSync(path.join(dir, '.mcp.json')), false);
  }
});

test('nothing of ours stays after an interrupted installation or in a clone', (t) => {
  const dir = repo(t);
  write(dir, 'CLAUDE.md', 'Le mie regole\n');
  merge(dir);
  // No record of the text before: the clone received the files already merged.
  rmSync(path.join(dir, '.git/harness-install'), { recursive: true });
  merge(dir);
  uninstall(dir);
  assert.equal(read(dir, 'CLAUDE.md'), 'Le mie regole\n');
  for (const rel of MERGED.filter((name) => name !== 'CLAUDE.md')) assert.equal(existsSync(path.join(dir, rel)), false, rel);
});

test('a server of the project is never entered, ours follows the pinned version', (t) => {
  const dir = repo(t);
  const mine = { context7: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] }, engram: { type: 'http', url: 'http://localhost:1' } };
  const text = `${JSON.stringify({ mcpServers: mine })}\n`;
  write(dir, '.mcp.json', text);
  merge(dir);
  assert.deepEqual(json(dir, '.mcp.json').mcpServers, mine);

  // The damage of 4.6.1: our arguments after those of the project.
  const ours = json(PACKAGE_ROOT, 'templates/mcp.json').mcpServers;
  write(dir, '.mcp.json', JSON.stringify({ mcpServers: { context7: mergeJson(mine.context7, ours.context7), engram: mine.engram } }));
  oldState(dir, { '.mcp.json': text });
  merge(dir);
  assert.deepEqual(json(dir, '.mcp.json').mcpServers, mine);
  uninstall(dir);
  assert.equal(read(dir, '.mcp.json'), text);

  const pin = /context7-mcp@([\d.]+)/.exec(JSON.stringify(ours))[1];
  // In the second project the older version is the one we wrote; in the first the user chose it.
  for (const [recorded, expected] of [[pin, '4.0.0'], ['4.0.0', pin]]) {
    const other = repo(t);
    merge(other);
    for (const rel of ['.mcp.json', '.codex/config.toml']) write(other, rel, read(other, rel).replaceAll(`context7-mcp@${pin}`, 'context7-mcp@4.0.0'));
    write(other, 'harness/installed.json', JSON.stringify({ ...JSON.parse(trackedText('4.7.0', project, {})), context7: recorded }));
    merge(other);
    merge(other);
    for (const rel of ['.mcp.json', '.codex/config.toml']) assert.deepEqual(read(other, rel).match(/context7-mcp@[\d.]+/g), [`context7-mcp@${expected}`], rel);
  }
});

test('a hook whose timeout the user changed is not added a second time', (t) => {
  const dir = repo(t);
  merge(dir);
  const settings = json(dir, '.claude/settings.json');
  settings.hooks.Stop[1].hooks[0].timeout = 60;
  write(dir, '.claude/settings.json', JSON.stringify(settings));
  merge(dir);
  assert.deepEqual(json(dir, '.claude/settings.json').hooks, settings.hooks);
});

test('a Codex server is recognised however it is written', (t) => {
  for (const [toml, added] of [
    ['[mcp_servers."context7"]\ncommand = "mio"\n', ['engram']],
    ['[mcp_servers]\ncontext7 = { command = "mio" }\n', ['engram']],
    ['mcp_servers = { context7 = { command = "mio" } }\n', []],
    ['# [mcp_servers.engram]\nmodel = "mio"\n', ['engram', 'context7']],
  ]) {
    const dir = repo(t);
    write(dir, '.codex/config.toml', toml);
    const text = mergedFiles(dir, project).get('.codex/config.toml') ?? toml;
    assert.deepEqual([...text.matchAll(/^\[mcp_servers\.(\w+)\]/gm)].map(([, name]) => name), added, toml);
  }
});

test('an update can start again after an interruption, from this clone or from a pulled one', (t) => {
  const dir = repo(t);
  const next = new Map([['REVIEW.md', { data: Buffer.from('nuovo') }]]);
  write(dir, 'REVIEW.md', 'vecchio');
  assert.deepEqual(conflicts(dir, next, { owned: { 'REVIEW.md': sha256('nuovo') }, previous: { 'REVIEW.md': [sha256('vecchio')] } }), []);
  // A colleague updated the project: the clone's own record is older than the files.
  writeState(dir, { version: '4.5.0', owned: { 'REVIEW.md': sha256('ancora prima') }, merged: {}, seeds: [] });
  write(dir, 'harness/installed.json', trackedText('4.6.0', project, { 'REVIEW.md': sha256('vecchio') }));
  assert.deepEqual(conflicts(dir, next, installState(dir)), []);
  write(dir, 'REVIEW.md', 'mio');
  assert.deepEqual(conflicts(dir, next, installState(dir)), ['REVIEW.md']);
  uninstall(dir);
  assert.equal(read(dir, 'REVIEW.md'), 'mio');
});

test('line endings rewritten by Git are not a change of the user', (t) => {
  const dir = repo(t);
  write(dir, 'REVIEW.md', 'uno\r\ndue\r\n');
  assert.deepEqual(conflicts(dir, new Map([['REVIEW.md', { data: Buffer.from('uno\ndue\n') }]]), { owned: {} }), []);
  assert.deepEqual(conflicts(dir, new Map([['REVIEW.md', { data: Buffer.from('uno\ntre\n') }]]), { owned: {} }), ['REVIEW.md']);
});

test('linked folders and files in the way are all named before the first write', (t) => {
  const dir = repo(t);
  mkdirSync(path.join(dir, 'shared'));
  mkdirSync(path.join(dir, '.claude'));
  symlinkSync('../shared', path.join(dir, '.claude/skills'));
  writeFileSync(path.join(dir, 'scripts'), 'x');
  mkdirSync(path.join(dir, 'CLAUDE.md'));
  const found = obstacles(dir, ['.claude/skills/a/SKILL.md', 'scripts/graphify', 'harness/run', ...MERGED]);
  assert.deepEqual(found.map((line) => line.split(' ')[0]), ['.claude/skills', 'scripts', 'CLAUDE.md']);
});

test('a merged file keeps its permissions, and one that is not UTF-8 stops the installation', (t) => {
  const dir = repo(t);
  write(dir, '.mcp.json', '{}');
  chmodSync(path.join(dir, '.mcp.json'), 0o600);
  merge(dir);
  assert.equal(statSync(path.join(dir, '.mcp.json')).mode & 0o777, 0o600);
  uninstall(dir);
  assert.equal(statSync(path.join(dir, '.mcp.json')).mode & 0o777, 0o600);
  writeFileSync(path.join(dir, 'CLAUDE.md'), Buffer.from('Città', 'latin1'));
  assert.throws(() => mergedFiles(dir, project), /CLAUDE\.md non e' in UTF-8/);
});

for (const [file, link] of [['CLAUDE.md', 'AGENTS.md'], ['AGENTS.md', 'CLAUDE.md']]) test(`uninstall puts back what --force replaced, also the link ${link}`, (t) => {
  const dir = repo(t);
  write(dir, file, 'Regole\n');
  symlinkSync(file, path.join(dir, link));
  const state = { ...installState(dir), replaced: { [link]: `ora/${link}`, 'REVIEW.md': 'ora/REVIEW.md' }, made: ['graphify-out'] };
  const merged = mergedFiles(dir, project);
  const backup = path.join(dir, '.git/harness-install/backup/ora');
  mkdirSync(backup, { recursive: true });
  writeFileSync(path.join(backup, 'REVIEW.md'), 'mia');
  writeState(dir, { ...state, version: '9', owned: { 'REVIEW.md': sha256('vostra') }, merged: userTexts(dir, project, state, []) });
  renameSync(path.join(dir, link), path.join(backup, link));
  for (const [rel, text] of merged) write(dir, rel, text);
  write(dir, 'REVIEW.md', 'vostra');
  write(dir, 'graphify-out/graph.json', '{}');
  write(dir, '.atl/mio.md', 'gia presente');
  assert.notEqual(read(dir, 'CLAUDE.md'), read(dir, 'AGENTS.md'));
  uninstall(dir);
  assert.equal(readlinkSync(path.join(dir, link)), file);
  assert.equal(read(dir, file), 'Regole\n');
  assert.equal(read(dir, 'REVIEW.md'), 'mia');
  assert.equal(existsSync(path.join(dir, 'graphify-out')), false);
  assert.equal(existsSync(path.join(dir, '.atl/mio.md')), true);
});

// What uninstall says, one line per item.
function uninstallSays(t, dir) {
  const lines = [];
  const log = t.mock.method(console, 'log', (text) => lines.push(text));
  uninstall(dir);
  log.mock.restore();
  return lines.join('\n');
}

test('uninstall keeps and names a server of ours the user edited, before or after an update', (t) => {
  for (const updated of [false, true]) {
    const dir = repo(t);
    merge(dir);
    const { mcpServers } = json(dir, '.mcp.json');
    mcpServers.engram.env = { ENGRAM_DATA_DIR: '/dati' };
    mcpServers.context7.env = { CONTEXT7_API_KEY: 'mia' };
    write(dir, '.mcp.json', JSON.stringify({ mcpServers }));
    // A key inside our table, and a table of the user's below the other one.
    write(dir, '.codex/config.toml', `${read(dir, '.codex/config.toml').replace('[mcp_servers.engram]\n', '[mcp_servers.engram]\nenabled = false\n').trimEnd()}\n\n[mcp_servers.context7.env]\nCONTEXT7_API_KEY = "mia"\n`);
    if (updated) merge(dir);
    const said = uninstallSays(t, dir);
    assert.deepEqual(json(dir, '.mcp.json').mcpServers, mcpServers);
    const toml = read(dir, '.codex/config.toml');
    assert.match(toml, /\[mcp_servers\.engram\]\nenabled = false\ncommand = /);
    assert.match(toml, /\[mcp_servers\.context7\]\ncommand = [\s\S]*\[mcp_servers\.context7\.env\]\nCONTEXT7_API_KEY = "mia"/);
    assert.doesNotMatch(toml, /permissions/);
    for (const rel of ['.mcp.json', '.codex/config.toml']) assert.match(said, new RegExp(`^- ${rel.replaceAll('.', '\\.')}`, 'm'));
  }
});

test('a generated folder goes away only when every file in it is ours', (t) => {
  const generated = ['graphify-out/graph.json', 'graphify-out/.graphify_root', 'graphify-out/cache/stat-index.json', 'graphify-out/cache/ast/v1/0a1b.json', '.code-review-graph/graph.db', '.code-review-graph/.gitignore', '.atl/skill-registry.md'];
  for (const extra of [[], ['graphify-out/note.md', '.atl/mio/appunti.md', '.code-review-graph/note.md'], ['graphify-out/cache/ast/note.md']]) {
    const dir = repo(t);
    for (const rel of [...generated, ...extra]) write(dir, rel, 'x');
    writeState(dir, { version: '9', owned: {}, merged: {}, seeds: [], made: ['graphify-out', '.code-review-graph', '.atl'] });
    const said = uninstallSays(t, dir);
    for (const folder of ['graphify-out', '.code-review-graph', '.atl']) {
      const mine = extra.find((rel) => rel.startsWith(`${folder}/`));
      assert.equal(existsSync(path.join(dir, folder)), Boolean(mine), folder);
      if (mine) assert.ok(said.includes(`- ${folder}`) && said.includes(mine), said);
    }
    for (const rel of extra) assert.equal(read(dir, rel), 'x');
  }
});

test('the stop for a link says that it is one and what --force does, in both directions', (t) => {
  assert.match(clashText(['AGENTS.md'], ['AGENTS.md']), /^1 file .*collegament[\s\S]*- AGENTS\.md[\s\S]*--force[\s\S]*file[\s\S]*disinstalla/);
  assert.doesNotMatch(clashText(['AGENTS.md'], ['AGENTS.md']), /diversi da quelli del pacchetto/);
  assert.doesNotMatch(clashText(['REVIEW.md'], []), /collegament/);
  const both = clashText(['REVIEW.md', 'CLAUDE.md'], ['CLAUDE.md']);
  assert.match(both, /diversi da quelli del pacchetto[\s\S]*- REVIEW\.md[\s\S]*collegament[\s\S]*- CLAUDE\.md/);
});

test('uninstall takes out only our lines of a Git hook, and never works from a linked worktree', (t) => {
  const dir = repo(t);
  mkdirSync(path.join(dir, 'harness'));
  writeFileSync(path.join(dir, 'harness/refresh-graphs.sh'), read(PACKAGE_ROOT, 'payload/harness/refresh-graphs.sh'), { mode: 0o755 });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  execFileSync(path.join(dir, 'harness/refresh-graphs.sh'), ['--install-hooks'], { env, stdio: 'ignore' });
  const gate = path.join(dir, '.git/hooks/pre-commit');
  writeFileSync(gate, readFileSync(gate, 'utf8').replace('exec node', 'npm run lint || exit 1\nexec node'));
  writeState(dir, { version: '9', owned: {}, merged: {}, seeds: [] });
  const linked = `${dir}-wt`;
  t.after(() => rmSync(linked, { recursive: true, force: true }));
  execFileSync('git', ['worktree', 'add', '-q', linked], { cwd: dir, env: { ...env, HARNESS_GRAPH_REFRESH: '0' }, stdio: 'ignore' });
  assert.throws(() => uninstall(linked), /worktree collegato/);
  assert.equal(readState(dir).version, '9');
  uninstall(dir);
  assert.equal(readFileSync(gate, 'utf8'), '#!/bin/sh\nroot="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0\nnpm run lint || exit 1\n');
  assert.ok(statSync(gate).mode & 0o100);
  for (const name of ['post-commit', 'post-merge', 'post-checkout']) assert.equal(lstatSync(path.join(dir, '.git/hooks', name), { throwIfNoEntry: false }), undefined);
});

test('a project name with quotes or `$&` is written as it is', (t) => {
  const dir = repo(t);
  assert.match(mergedFiles(dir, { slug: 'x', name: 'a "$&" b' }).get('.codex/config.toml'), /^name = "a \\"\$&\\" b"$/m);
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
  assert.throws(() => prerequisites(lock, has(...base, 'claude', 'codex'), 'linux', 'git version 2.25.1'), /2\.25\.1: serve la 2\.31/);
  assert.deepEqual(prerequisites(lock, has(...base, 'claude', 'codex'), 'linux', 'git version 2.31.0'), []);
  assert.throws(() => prerequisites(lock, has('git', 'npm', 'python3'), 'linux'), /apt-get install -y util-linux coreutils/);
});

test('the npm packages of look and web are pinned, downloaded once and complete or absent', async (t) => {
  for (const [name, { version, sha256 }] of Object.entries({ ...lock.look, ...lock.web })) assert.ok(/^\d+\.\d+\.\d+$/.test(version) && /^[0-9a-f]{64}$/.test(sha256), name);
  const work = mkdtempSync(path.join(tmpdir(), 'engine-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  mkdirSync(path.join(work, 'package'));
  writeFileSync(path.join(work, 'package/package.json'), '{}');
  execFileSync('tar', ['-czf', path.join(work, 'p.tgz'), '-C', work, 'package']);
  const script = `import { existsSync, readFileSync, readdirSync } from 'node:fs';
    import { npmPackages } from ${JSON.stringify(path.join(PACKAGE_ROOT, 'lib/tools.mjs'))};
    const packages = { a: { version: '1.0.0', sha256: 'x' }, b: { version: '2.0.0', sha256: 'y' } };
    const store = process.env.EIC_HARNESS_HOME;
    await npmPackages('look', packages, async (url) => { if (url.includes('/b/')) throw new Error('rete'); return readFileSync(process.argv[1]); }).catch(() => {});
    const half = existsSync(store) ? readdirSync(store).length : 0;
    let calls = 0;
    const get = async () => { calls += 1; return readFileSync(process.argv[1]); };
    const home = await npmPackages('look', packages, get);
    await npmPackages('look', packages, get);
    console.log(JSON.stringify([half, calls, existsSync(home + '/a/package.json') && existsSync(home + '/b/package.json'), readdirSync(store)]));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script, path.join(work, 'p.tgz')], { encoding: 'utf8', env: { ...process.env, EIC_HARNESS_HOME: path.join(work, 'store') } });
  assert.deepEqual(JSON.parse(out), [0, 2, true, ['look-1.0.0-2.0.0']]);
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

test('a file the project already had, equal to ours, is still there after the uninstall', (t) => {
  const dir = repo(t);
  write(dir, 'harness/mio.mjs', 'uguale');
  const owned = new Map([['harness/mio.mjs', { data: Buffer.from('uguale'), mode: 0o644 }], ['harness/nuovo.mjs', { data: Buffer.from('b'), mode: 0o644 }]]);
  const first = installState(dir);
  const replaced = keepOriginals(dir, owned, first, 'prima');
  assert.deepEqual(replaced, { 'harness/mio.mjs': 'prima/harness/mio.mjs' });
  const hashes = (map) => Object.fromEntries([...map].map(([rel, { data }]) => [rel, sha256(data)]));
  const merged = Object.fromEntries(MERGED.map((rel) => [rel, { before: null }]));
  for (const [rel, { data, mode }] of owned) write(dir, rel, data, mode);
  writeState(dir, { version: '1', owned: hashes(owned), merged, seeds: [], replaced });
  // An update writes another text there: the one of the user is the first.
  const next = new Map([['harness/mio.mjs', { data: Buffer.from('versione due'), mode: 0o644 }]]);
  assert.deepEqual(keepOriginals(dir, next, installState(dir), 'seconda'), {});
  write(dir, 'harness/mio.mjs', 'versione due');
  writeState(dir, { version: '2', owned: hashes(next), merged, seeds: [], replaced });
  assert.equal(uninstall(dir), 0);
  assert.equal(read(dir, 'harness/mio.mjs'), 'uguale');
});

test('an older package does not take a newer project back in silence', (t) => {
  const dir = repo(t);
  assert.equal(downgrade(dir, '5.1.0'), undefined, 'never installed');
  write(dir, 'harness/installed.json', trackedText('5.10.0', project, { a: 'b' }));
  assert.equal(downgrade(dir, '5.9.9'), '5.10.0');
  assert.equal(downgrade(dir, '5.10.0'), undefined);
  assert.equal(downgrade(dir, '6.0.0'), undefined);
});

test('files of the harness that Git ignores are named: a colleague would not get them', (t) => {
  const dir = repo(t);
  write(dir, '.gitignore', '.claude/\n');
  write(dir, '.claude/a.md', 'x');
  write(dir, 'harness/b.mjs', 'x');
  assert.deepEqual(ignoredFiles(dir, ['.claude/a.md', 'harness/b.mjs']), ['.claude/a.md']);
  assert.deepEqual(ignoredFiles(dir, []), []);
});

test('uninstall switches on again the skills the harness had switched off, and no other', (t) => {
  const dir = repo(t);
  const state = () => writeState(dir, { version: '1', owned: {}, merged: Object.fromEntries(MERGED.map((rel) => [rel, { before: null }])), seeds: [] });
  const off = (settings) => {
    state();
    write(dir, '.claude/settings.local.json', JSON.stringify(settings));
    write(dir, '.git/harness-profile-skills.json', '["playwright","pytest"]');
    assert.equal(uninstall(dir), 0);
    assert.equal(existsSync(path.join(dir, '.git/harness-profile-skills.json')), false);
  };
  off({ model: 'opus', skillOverrides: { altra: 'off', playwright: 'off', pytest: 'on' } });
  assert.deepEqual(json(dir, '.claude/settings.local.json'), { model: 'opus', skillOverrides: { altra: 'off', pytest: 'on' } });
  off({ skillOverrides: { playwright: 'off' } });
  assert.equal(existsSync(path.join(dir, '.claude/settings.local.json')), false);
});

test('the Git folder is always asked as an absolute path: from a subfolder a relative one is another place', () => {
  const dir = path.join(PACKAGE_ROOT, 'payload/harness');
  for (const name of walk(dir).filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs')))
    for (const line of read(dir, name).split('\n')) if (/'rev-parse'.*'--git-common-dir'/.test(line)) assert.match(line, /--path-format=absolute/, name);
});
