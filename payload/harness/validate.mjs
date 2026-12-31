#!/usr/bin/env node
// harness/run validate: is the installed harness complete and wired in this repository?
// Structure only, no network. The programs themselves are probed by harness:mcp:check.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { intentProblems, mustFollow } from './intent.mjs';
import { models } from './models.mjs';
import { indexRows } from './next-ticket.mjs';
import { configProblems } from './project.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOOKS = {
  UserPromptSubmit: ['correction-hook.mjs'],
  PreToolUse: ['graph-first-hook.mjs', 'guard-hook.mjs'],
  PostToolUse: ['skill-route.mjs', 'refresh-graphs.sh'],
  PreCompact: ['checkpoint.mjs'],
  Stop: ['checkpoint.mjs', 'codex-stop-gate.mjs'],
  SessionStart: ['session-resume.mjs'],
  WorktreeCreate: ['claude-worktree-hook.mjs'],
  WorktreeRemove: ['claude-worktree-hook.mjs'],
};
const DOCS = [
  'HARNESS.md', 'REVIEW.md', 'docs/agents/agent-workflow.md', 'docs/agents/issue-tracker.md', 'docs/slices/INDEX.md',
  'docs/harness/CONTINUITA.md', 'docs/harness/INSTRUCTION_POLICY.md',
  'docs/harness/MEMORY_POLICY.md', 'docs/harness/SECURITY.md', 'docs/harness/RULES.md',
];
const SLICE_SECTIONS = {
  'MAP.md': ['Written against:', '## Cosa esiste oggi', '## Regressioni da proteggere', '## Domande aperte'],
  'EXIT.md': ['Written against:', 'Cosa può cambiare'],
};

export function problems(root) {
  const found = [];
  const need = (ok, text) => ok || found.push(text);
  const file = (name) => path.join(root, name);
  const read = (name) => {
    if (existsSync(file(name))) return readFileSync(file(name), 'utf8');
    found.push(`manca ${name}`);
    return '';
  };
  const json = (name) => {
    const text = read(name);
    try {
      return text ? JSON.parse(text) : {};
    } catch (error) {
      found.push(`${name}: JSON non valido (${error.message})`);
      return {};
    }
  };

  DOCS.forEach(read);
  found.push(...configProblems(root));
  const settings = json('.claude/settings.json');
  for (const [event, scripts] of Object.entries(HOOKS)) {
    const commands = (settings.hooks?.[event] ?? []).flatMap((group) => group.hooks ?? []).map((hook) => hook.command ?? '');
    for (const script of scripts) {
      need(commands.some((command) => command.includes(`harness/${script}`)), `.claude/settings.json: hook ${event} senza ${script}`);
      need(existsSync(file(`harness/${script}`)), `manca harness/${script}`);
    }
  }
  need(settings.disableAllHooks !== true, '.claude/settings.json: disableAllHooks spegne le guardie');
  for (const plugin of ['codex@openai-codex', 'caveman@caveman']) need(settings.enabledPlugins?.[plugin] === true, `.claude/settings.json: plugin ${plugin} non attivo`);

  const servers = json('.mcp.json').mcpServers ?? {};
  const codex = read('.codex/config.toml');
  for (const name of ['engram', 'context7']) {
    need(servers[name]?.command, `.mcp.json: server ${name} assente`);
    need(codex.includes(`[mcp_servers.${name}]`), `.codex/config.toml: server ${name} assente`);
  }

  need(existsSync(file('harness/run')) && statSync(file('harness/run')).mode & 0o100, 'harness/run assente o non eseguibile: chmod +x harness/run');

  for (const runtime of ['claude', 'codex']) {
    const list = json(`harness/skills.${runtime}.json`);
    for (const name of new Set(Object.values(list.groups ?? {}).flat())) {
      const skill = `${list.root}/${name}/SKILL.md`;
      need(/^---\r?\n[\s\S]*?^name:/m.test(read(skill)), `${skill}: intestazione non valida`);
    }
  }
  for (const [name, model] of Object.entries(models)) {
    const agent = `.claude/agents/${name}.md`;
    need(/^model:\s*(\S+)\s*$/m.exec(read(agent))?.[1] === model, `${agent}: modello atteso ${model}`);
  }

  const shared = (name) => /<!-- HARNESS:RULES:START -->[\s\S]*<!-- HARNESS:RULES:END -->/.exec(read(name))?.[0];
  need(shared('CLAUDE.md') && shared('CLAUDE.md') === shared('AGENTS.md'), 'CLAUDE.md e AGENTS.md: regole condivise assenti o diverse');

  const slices = file('docs/slices');
  const created = new Map(indexRows(read('docs/slices/INDEX.md')).map((row) => [row.slug, row.created]));
  for (const entry of existsSync(slices) ? readdirSync(slices, { withFileTypes: true }) : []) {
    if (!entry.isDirectory()) continue;
    const dir = `docs/slices/${entry.name}`;
    for (const name of ['intent.md', 'MAP.md', 'TICKETS.md', 'FILES.md', 'EXIT.md']) {
      const text = read(`${dir}/${name}`);
      for (const marker of text ? (SLICE_SECTIONS[name] ?? []) : []) need(text.includes(marker), `${dir}/${name}: manca «${marker}»`);
      if (name === 'intent.md' && text && mustFollow(text, created.get(entry.name)))
        found.push(...intentProblems(text).map((problem) => `${dir}/${name}: ${problem}`));
    }
  }
  return [...new Set(found)];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--root');
  const found = problems(at > 0 ? path.resolve(process.argv[at + 1]) : DEFAULT_ROOT);
  if (found.length) {
    console.error(`Harness validation failed:\n${found.map((line) => `- ${line}`).join('\n')}`);
    process.exitCode = 1;
  } else console.log('Harness validation passed');
}
