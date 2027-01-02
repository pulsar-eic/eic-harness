import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { render } from './instructions.mjs';
import { applyProfiles, hiddenSkills, typesOf } from './profiles.mjs';
import { DEFAULTS, PROFILES, TRAIT_NAMES, configProblems } from './project.mjs';
import { TYPES } from './skill-route.mjs';

const root = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'profiles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, '.claude'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
};
const having = (...profiles) => ({ ...DEFAULTS, profiles });

test('every profile uses known ticket types and traits', () => {
  for (const [name, { types, traits, proofs, label }] of Object.entries(PROFILES)) {
    assert.ok(label && proofs.length, name);
    for (const type of types) assert.ok(Object.hasOwn(TYPES, type), `${name}: ${type}`);
    for (const trait of traits) assert.ok(TRAIT_NAMES.includes(trait), `${name}: ${trait}`);
  }
});

test('a service hides the skills of the screen, two profiles add up, no profile hides nothing', (t) => {
  const dir = root(t);
  assert.ok(hiddenSkills(dir, having('api')).includes('interfaccia'));
  assert.deepEqual(hiddenSkills(dir, having('api', 'sito')), ['pytest']);
  assert.deepEqual(hiddenSkills(dir, having()), []);
  writeFileSync(path.join(dir, 'a.py'), '');
  assert.deepEqual(hiddenSkills(dir, having('sito')), []);
  assert.deepEqual(typesOf(having('sito', 'api')), ['web', 'difetto', 'riordino', 'dati', 'api']);
});

test('the choice is written once, follows a change and keeps what the user set', (t) => {
  const dir = root(t);
  const file = path.join(dir, '.claude/settings.local.json');
  writeFileSync(file, JSON.stringify({ model: 'opus', skillOverrides: { altra: 'off', playwright: 'name-only' } }));
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(applyProfiles(dir, having('api')), true);
  assert.equal(applyProfiles(dir, having('api')), false);
  assert.equal(read().skillOverrides['interfaccia'], 'off');
  assert.equal(read().skillOverrides.playwright, 'name-only');
  assert.equal(applyProfiles(dir, having('sito')), true);
  assert.deepEqual(read(), { model: 'opus', skillOverrides: { altra: 'off', playwright: 'name-only', pytest: 'off' } });
});

test('a skill the user switched off stays off through every change of profile', (t) => {
  const dir = root(t);
  const file = path.join(dir, '.claude/settings.local.json');
  writeFileSync(file, JSON.stringify({ skillOverrides: { playwright: 'off' } }));
  const read = () => JSON.parse(readFileSync(file, 'utf8')).skillOverrides;
  assert.equal(applyProfiles(dir, having()), false);
  for (const profile of ['sito', 'api', 'sito']) {
    applyProfiles(dir, having(profile));
    assert.equal(read().playwright, 'off', profile);
  }
  assert.deepEqual(read(), { playwright: 'off', pytest: 'off' });
  applyProfiles(dir, having());
  assert.deepEqual(read(), { playwright: 'off' });
});

test('a write that fails at any point is recovered by the next run', (t) => {
  // Writes of one change: record, settings, record.
  for (const failing of [1, 2, 3]) {
    for (const [from, to] of [['api', 'sito'], ['sito', 'api']]) {
      const dir = root(t);
      const file = path.join(dir, '.claude/settings.local.json');
      writeFileSync(file, JSON.stringify({ skillOverrides: { playwright: 'off' } }));
      applyProfiles(dir, having(from));
      let count = 0;
      // A full disk: the file is opened, emptied and half written before the error.
      const broken = (name, text, options) => {
        count += 1;
        writeFileSync(name, count === failing ? text.slice(0, failing - 1) : text, options);
        if (count === failing) throw new Error('disk full');
      };
      assert.throws(() => applyProfiles(dir, having(to), broken), /disk full/);
      assert.deepEqual(readdirSync(path.join(dir, '.claude')), ['settings.local.json']);
      applyProfiles(dir, having(to));
      const off = Object.keys(JSON.parse(readFileSync(file, 'utf8')).skillOverrides).sort();
      assert.deepEqual(off, [...new Set(['playwright', ...hiddenSkills(dir, having(to))])].sort(), `${from} ${to} ${failing}`);
      applyProfiles(dir, having());
      assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).skillOverrides, { playwright: 'off' });
    }
  }
});

test('a link waiting in place of the temporary file is neither followed nor removed', (t) => {
  const dir = root(t);
  const victim = path.join(dir, 'altro.txt');
  writeFileSync(victim, 'contenuto');
  let link;
  const trapped = (name, text, options) => {
    link = name;
    symlinkSync(victim, name);
    writeFileSync(name, text, options);
  };
  assert.throws(() => applyProfiles(dir, having('api'), trapped), /EEXIST/);
  assert.equal(readFileSync(victim, 'utf8'), 'contenuto');
  assert.equal(readlinkSync(link), victim);
  const names = new Set();
  applyProfiles(dir, having('api'), (name, ...rest) => (names.add(name), writeFileSync(name, ...rest)));
  assert.equal(names.size, 3);
});

test('the instructions say the kind of project, its tickets and its proofs', (t) => {
  const dir = root(t);
  const text = render(dir, having('app-mobile'));
  assert.match(text, /Tipo di progetto: app per telefono\. Tipi di ticket: `app`, `dati`, `api`, `difetto`, `riordino`\./);
  assert.match(text, /senza rete/);
  assert.doesNotMatch(render(dir, having()), /Tipo di progetto/);
  writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ profiles: ['gioco'] }));
  assert.match(configProblems(dir).join(), /profiles: valori ammessi gestionale/);
});
