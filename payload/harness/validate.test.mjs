import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { problems } from './validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A copy of the installed files, so that breaking one never touches the project.
function copy(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-validate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // A design system the project has already chosen is not copied: this test is about the wiring.
  for (const item of ['harness', '.claude', '.codex', 'docs/agents', 'docs/harness', '.mcp.json', 'CLAUDE.md', 'AGENTS.md', 'HARNESS.md', 'REVIEW.md', 'harness.config.json'])
    cpSync(path.join(root, item), path.join(dir, item), { recursive: true, filter: (file) => !/\.tools|\/worktrees(\/|$)/.test(path.relative(root, file)) });
  const config = JSON.parse(readFileSync(path.join(dir, 'harness.config.json'), 'utf8'));
  writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ ...config, configured: false, designSystem: { status: 'undecided' } }));
  mkdirSync(path.join(dir, 'docs/slices'), { recursive: true });
  writeFileSync(path.join(dir, 'docs/slices/INDEX.md'), '');
  const skills = JSON.parse(readFileSync(path.join(root, 'harness/skills.codex.json'), 'utf8'));
  for (const name of new Set(Object.values(skills.groups).flat())) {
    mkdirSync(path.join(dir, '.agents/skills', name), { recursive: true });
    cpSync(path.join(root, '.agents/skills', name, 'SKILL.md'), path.join(dir, '.agents/skills', name, 'SKILL.md'));
  }
  return dir;
}

test('the installed harness is complete', () => assert.deepEqual(problems(root), []));

test('a removed hook, skill or server is named', (t) => {
  const dir = copy(t);
  assert.deepEqual(problems(dir), []);
  const settings = JSON.parse(readFileSync(path.join(dir, '.claude/settings.json'), 'utf8'));
  delete settings.hooks.Stop;
  writeFileSync(path.join(dir, '.claude/settings.json'), JSON.stringify(settings));
  rmSync(path.join(dir, '.agents/skills/wayfinder'), { recursive: true });
  rmSync(path.join(dir, '.claude/ux/lean-ux'), { recursive: true });
  writeFileSync(path.join(dir, '.mcp.json'), '{}');
  const text = problems(dir).join('\n');
  assert.match(text, /hook Stop senza codex-stop-gate\.mjs/);
  assert.match(text, /manca \.agents\/skills\/wayfinder\/SKILL\.md/);
  assert.match(text, /server engram assente/);
  assert.match(text, /manca \.claude\/ux\/lean-ux\/GUIDE\.md/);
});

test('a slice without its sections is refused', (t) => {
  const dir = copy(t);
  mkdirSync(path.join(dir, 'docs/slices/demo'));
  mkdirSync(path.join(dir, 'docs/slices/.claude'));
  writeFileSync(path.join(dir, 'docs/slices/demo/MAP.md'), '# MAP\n');
  const text = problems(dir).join('\n');
  assert.match(text, /demo\/MAP\.md: manca «## Cosa esiste oggi»/);
  assert.match(text, /manca docs\/slices\/demo\/EXIT\.md/);
  assert.doesNotMatch(text, /slices\/\.claude/);
  writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ oldSlices: ['demo'] }));
  assert.doesNotMatch(problems(dir).join('\n'), /slices\/demo/);
  mkdirSync(path.join(dir, 'docs/slices/001_Login più'));
  writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ oldSlices: ['demo', '001_Login più'] }));
  assert.doesNotMatch(problems(dir).join('\n'), /oldSlices|slices\/(?:demo|001)/);
  for (const bad of ['../demo', '..', '', 'a\\b', 'a\nb']) {
    writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ oldSlices: [bad] }));
    assert.match(problems(dir).join('\n'), /oldSlices/, JSON.stringify(bad));
  }
});

test('a slice opened under the short format needs a state and a list of outcomes', (t) => {
  const dir = copy(t);
  const slice = path.join(dir, 'docs/slices/demo');
  mkdirSync(slice);
  writeFileSync(path.join(slice, 'intent.md'), '# Intent\n\nVorrei una cosa.\n');
  const row = (day) => writeFileSync(path.join(dir, 'docs/slices/INDEX.md'), `| 1 | demo | Demo | pronta | Claude | ${day} |\n`);
  const wrong = () => problems(dir).filter((line) => line.includes('demo/intent.md'));
  row('30/12/2026');
  assert.deepEqual(wrong(), []);
  row('31/12/2026');
  assert.match(wrong().join('\n'), /manca «Stato: bozza»[\s\S]*«Esito voluto» deve essere un elenco/);
});

test('an unknown ticket type is refused, several known ones are not', (t) => {
  const dir = copy(t);
  const slice = path.join(dir, 'docs/slices/demo');
  mkdirSync(slice);
  const wrong = (type, status = 'pronta') => {
    writeFileSync(path.join(dir, 'docs/slices/INDEX.md'), `| 1 | demo | Demo | ${status} | Claude | 31/12/2026 |\n`);
    writeFileSync(path.join(slice, 'TICKETS.md'), `## T1 — Uno\n\nBloccato da: nessuno\n${type}\n`);
    return problems(dir).filter((line) => line.includes('demo/TICKETS.md'));
  };
  for (const type of ['Tipo: web', 'Tipo: web, dati', 'Tipo: Dati (solo schema)', 'Tipo: api e web', 'Tipo:', '']) assert.deepEqual(wrong(type), [], type);
  assert.match(wrong('Tipo: pagina').join(), /tipo sconosciuto «pagina», usa dati, api, web/);
  assert.match(wrong('Tipo: web, pagina').join(), /«pagina»/);
  // Finished work stays as it was written.
  assert.deepEqual(wrong('Tipo: pagina', 'chiusa'), []);
});

test('a criterion of an approved path that no ticket carries is refused, until the work is closed', (t) => {
  const dir = copy(t);
  const slice = path.join(dir, 'docs/slices/demo');
  mkdirSync(slice);
  mkdirSync(path.join(dir, 'docs/ux'), { recursive: true });
  writeFileSync(path.join(dir, 'docs/ux/ordini.md'), '# Percorso: ordini\nStato: approvato il 01/01/2027\n## Criteri\n- P1: uno\n- P2: due\n');
  writeFileSync(path.join(slice, 'MAP.md'), 'Percorso: docs/ux/ordini.md\n');
  writeFileSync(path.join(slice, 'TICKETS.md'), '## T1 — Uno\n\nTipo: web\n');
  const wrong = (exit, status = 'pronta') => {
    writeFileSync(path.join(dir, 'docs/slices/INDEX.md'), `| 1 | demo | Demo | ${status} | Claude | 31/12/2026 |\n`);
    writeFileSync(path.join(slice, 'EXIT.md'), exit);
    return problems(dir).filter((line) => line.startsWith('docs/slices/demo: '));
  };
  assert.match(wrong('- ordini/P1 (T1): uno').join(), /non porta ordini\/P2/);
  assert.deepEqual(wrong('- ordini/P1 (T1): uno\n- ordini/P2 (fuori): non serve più'), []);
  assert.deepEqual(wrong('- ordini/P1 (T1): uno', 'chiusa'), []);
});

test('a server of the project counts, also remote or written another way', (t) => {
  const dir = copy(t);
  const servers = JSON.parse(readFileSync(path.join(dir, '.mcp.json'), 'utf8'));
  servers.mcpServers.context7 = { type: 'http', url: 'https://example.invalid/mcp' };
  writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify(servers));
  const toml = readFileSync(path.join(dir, '.codex/config.toml'), 'utf8');
  writeFileSync(path.join(dir, '.codex/config.toml'), toml.replace('[mcp_servers.context7]', '[mcp_servers."context7"]'));
  assert.deepEqual(problems(dir), []);
  writeFileSync(path.join(dir, '.codex/config.toml'), '# [mcp_servers.engram]\n# [mcp_servers.context7]\n');
  assert.equal(problems(dir).filter((line) => line.startsWith('.codex/config.toml')).length, 2);
});

test('a command started through a link to the project still answers', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(root, path.join(dir, 'link'));
  for (const args of [['validate.mjs'], ['stack.mjs'], ['instructions.mjs', '--check'], ['review-findings.mjs']]) {
    const result = spawnSync(process.execPath, [path.join(dir, 'link/harness', args[0]), ...args.slice(1)], { cwd: root, encoding: 'utf8' });
    assert.notEqual(`${result.stdout}${result.stderr}`, '', args[0]);
  }
});
