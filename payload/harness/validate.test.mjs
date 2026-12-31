import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  writeFileSync(path.join(dir, '.mcp.json'), '{}');
  const text = problems(dir).join('\n');
  assert.match(text, /hook Stop senza codex-stop-gate\.mjs/);
  assert.match(text, /manca \.agents\/skills\/wayfinder\/SKILL\.md/);
  assert.match(text, /server engram assente/);
});

test('a slice without its sections is refused', (t) => {
  const dir = copy(t);
  mkdirSync(path.join(dir, 'docs/slices/demo'));
  writeFileSync(path.join(dir, 'docs/slices/demo/MAP.md'), '# MAP\n');
  const text = problems(dir).join('\n');
  assert.match(text, /demo\/MAP\.md: manca «## Cosa esiste oggi»/);
  assert.match(text, /manca docs\/slices\/demo\/EXIT\.md/);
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
