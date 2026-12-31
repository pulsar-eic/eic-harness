// The kind of project (harness.config.json, `profiles`) decides which ticket types are used and which
// skills Claude sees. A project may have more than one. No profile chosen: everything stays visible.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { PROFILES, projectConfig } from './project.mjs';
import { projectFiles } from './stack.mjs';

const SCREEN = ['project-design-system', 'frontend-ui-engineering', 'playwright', 'motion-craft', 'ui-audit'];

export const chosen = (config) => config.profiles.filter((name) => Object.hasOwn(PROFILES, name)).map((name) => PROFILES[name]);
export const typesOf = (config) => [...new Set(chosen(config).flatMap((profile) => profile.types))];

export function hiddenSkills(root, config = projectConfig(root)) {
  const types = typesOf(config);
  if (!types.length) return [];
  const screens = types.includes('web') || types.includes('app');
  const python = projectFiles(root).some((file) => file.endsWith('.py'));
  return [...(screens ? [] : SCREEN), ...(python ? [] : ['pytest'])];
}

/**
 * Written in .claude/settings.local.json: it belongs to this clone, so a removal of the harness
 * finds settings.json as it left it. The names switched off here are recorded in the Git directory:
 * only those are switched on again, never one the user switched off.
 */
export function applyProfiles(root, config = projectConfig(root), write = writeFileSync) {
  const file = path.join(root, '.claude/settings.local.json');
  if (existsSync(file) && !lstatSync(file).isFile()) return false;
  const json = (name, empty) => (existsSync(name) ? JSON.parse(readFileSync(name, 'utf8') || empty) : JSON.parse(empty));
  const record = path.join(execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim(), 'harness-profile-skills.json');
  const ours = json(record, '[]');
  const settings = json(file, '{}');
  const before = settings.skillOverrides ?? {};
  const hidden = hiddenSkills(root, config);
  const overrides = Object.fromEntries(Object.entries(before).filter(([name, value]) => !(ours.includes(name) && value === 'off' && !hidden.includes(name))));
  const applied = hidden.filter((name) => !(name in overrides) || (ours.includes(name) && overrides[name] === 'off'));
  for (const name of applied) overrides[name] = 'off';
  // Whole or not at all: a full disk leaves the previous file, never an empty one. `wx` refuses a
  // file or link that is already there, which is not ours to follow or to remove.
  const save = (target, text) => {
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      write(temporary, text, { mode: existsSync(target) ? lstatSync(target).mode & 0o777 : 0o644, flag: 'wx' });
      renameSync(temporary, target);
    } catch (error) {
      if (error.code !== 'EEXIST') rmSync(temporary, { force: true });
      throw error;
    }
  };
  const own = (names) => save(record, `${JSON.stringify(names)}\n`);
  const changed = JSON.stringify(overrides) !== JSON.stringify(before);
  if (changed) {
    // Old and new names until the settings are saved: after a failure the next run still knows them.
    own([...new Set([...ours, ...applied])]);
    mkdirSync(path.dirname(file), { recursive: true });
    save(file, `${JSON.stringify({ ...settings, skillOverrides: overrides }, null, 2)}\n`);
  }
  if (changed || JSON.stringify(applied) !== JSON.stringify(ours)) own(applied);
  return changed;
}
