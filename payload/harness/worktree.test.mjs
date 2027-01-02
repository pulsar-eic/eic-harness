import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worktree.sh');

// `clean` removes only worktrees that cannot lose anything: no changes, nothing outside main,
// no process working in them. Without --yes it only reports.
test('clean: only a clean worktree already in main goes, and only with --yes', () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'wt-clean-'));
  const main = path.join(base, 'repo');
  mkdirSync(path.join(main, 'harness'), { recursive: true });
  const git = (cwd, ...args) =>
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    });
  try {
    copyFileSync(script, path.join(main, 'harness/worktree.sh'));
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'init');
    const add = (name, ...extra) => {
      const dir = path.join(base, name);
      git(main, 'worktree', 'add', '-q', ...extra, dir);
      return dir;
    };
    const merged = add('merged', '-b', 'merged');
    const ahead = add('ahead', '-b', 'ahead');
    writeFileSync(path.join(ahead, 'a.ts'), 'x');
    git(ahead, 'add', 'a.ts');
    git(ahead, 'commit', '-qm', 'not in main');
    const dirty = add('dirty', '-b', 'dirty');
    writeFileSync(path.join(dirty, 'wip.ts'), 'x');
    const detached = add('detached', '--detach');

    const run = (...args) =>
      spawnSync(path.join(main, 'harness/worktree.sh'), ['clean', ...args], {
        cwd: main,
        encoding: 'utf8',
      });

    const report = run();
    assert.equal(report.status, 0, report.stderr);
    assert.match(report.stdout, /RIMUOVIBILE\s+.*merged/);
    assert.match(report.stdout, /RIMUOVIBILE\s+.*detached/);
    assert.match(report.stdout, /TENUTO\s+.*ahead.*1 commit non in main/);
    assert.match(report.stdout, /TENUTO\s+.*dirty.*1 file modificati/);
    assert.ok(existsSync(merged), 'without --yes nothing is removed');

    const applied = run('--yes');
    assert.equal(applied.status, 0, applied.stderr);
    assert.equal(existsSync(merged), false);
    assert.equal(existsSync(detached), false);
    assert.ok(existsSync(ahead) && existsSync(dirty));
    assert.notEqual(git(main, 'rev-parse', '--verify', '--quiet', 'refs/heads/merged').status, 0);
    assert.equal(git(main, 'rev-parse', '--verify', '--quiet', 'refs/heads/ahead').status, 0);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

function repo(t, branch) {
  // Physical path, with a space and a letter that lsof escapes in the C locale.
  const base = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), 'wt-clean-'))), 'perché no');
  t.after(() => rmSync(path.dirname(base), { recursive: true, force: true }));
  const main = path.join(base, 'repo');
  mkdirSync(path.join(main, 'harness'), { recursive: true });
  const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
  copyFileSync(script, path.join(main, 'harness/worktree.sh'));
  writeFileSync(path.join(main, '.gitignore'), '.env\n.env.*\nnode_modules\n');
  git(main, 'init', '-q', '-b', branch);
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'init');
  const add = (name) => {
    git(main, 'worktree', 'add', '-q', '-b', name, path.join(base, name));
    return path.join(base, name);
  };
  const clean = (env = {}) => spawnSync(path.join(main, 'harness/worktree.sh'), ['clean', '--yes'], { cwd: main, encoding: 'utf8', env: { ...process.env, ...env } });
  return { base, main, git, add, clean };
}

test('clean: nothing to remove is not an error, and a repository without main works', (t) => {
  const r = repo(t, 'trunk');
  const none = r.clean();
  assert.equal(none.status, 0, none.stderr);
  const merged = r.add('merged');
  const ahead = r.add('ahead');
  r.git(ahead, 'commit', '-q', '--allow-empty', '-m', 'x');
  const run = r.clean();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /ahead.*1 commit non in trunk/);
  assert.equal(existsSync(merged), false);
  assert.ok(existsSync(ahead));
});

test('clean: a worktree in use, or with an ignored .env, stays', async (t) => {
  const r = repo(t, 'main');
  const [used, secret, modules] = ['used', 'secret', 'modules'].map(r.add);
  mkdirSync(path.join(secret, 'app'));
  writeFileSync(path.join(secret, 'app/.env.local'), 'A=1');
  mkdirSync(path.join(modules, 'node_modules/x'), { recursive: true });
  writeFileSync(path.join(modules, 'node_modules/x/.env'), 'A=1');
  const session = spawn(process.execPath, ['-e', 'console.log(1); setTimeout(() => {}, 60000)'], { cwd: used });
  t.after(() => session.kill());
  await once(session.stdout, 'data');
  const run = r.clean();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, new RegExp(`TENUTO.*used.*processo attivo ${session.pid}`));
  assert.match(run.stdout, /TENUTO.*secret.*app\/\.env\.local/);
  assert.ok(existsSync(used) && existsSync(path.join(secret, 'app/.env.local')));
  assert.equal(existsSync(modules), false, 'a dependency with its own .env is rebuilt by setup');
});

test('clean: when no tool can tell who works there, the worktree stays', { skip: existsSync('/proc/self') && 'this system has /proc' }, (t) => {
  const r = repo(t, 'main');
  const dir = r.add('forse');
  const bin = path.join(r.base, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'lsof'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const run = r.clean({ PATH: `${bin}:${process.env.PATH}` });
  assert.match(run.stdout, /TENUTO.*forse.*non so/);
  assert.ok(existsSync(dir));
});

test('clean: an ignored example of .env does not keep a worktree; thousands of .env files do not stop the command', (t) => {
  const r = repo(t, 'main');
  const [example, many] = ['example', 'many'].map(r.add);
  for (const name of ['.env.example', '.env.sample', '.env.local.template', '.env.dist']) writeFileSync(path.join(example, name), 'A=');
  const folder = path.join(many, 'una-cartella-dal-nome-lungo-per-riempire-la-pipe');
  mkdirSync(folder);
  for (let i = 0; i < 3000; i += 1) writeFileSync(path.join(folder, `.env.${i}`), '');
  const run = r.clean();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(existsSync(example), false);
  assert.match(run.stdout, /TENUTO.*many/);
});

test('setup names the guides that the worktree did not get, and is silent when it has them all', (t) => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'wt-guides-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const main = path.join(base, 'repo');
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(main, file)), { recursive: true });
    writeFileSync(path.join(main, file), text, { mode: 0o755 });
  };
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: main }).status, 0, args.join(' '));
  copyFileSync(script, (put('harness/worktree.sh', ''), path.join(main, 'harness/worktree.sh')));
  put('harness/project.mjs', 'export const plainCommand = () => true;\nexport const projectConfig = () => ({ setupCommands: [] });\n');
  put('scripts/graphify', '#!/bin/sh\n');
  put('.claude/skills/interfaccia/SKILL.md', 'x');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  const create = (name) => {
    const made = spawnSync(path.join(main, 'harness/worktree.sh'), ['new', name], { cwd: main, encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    return made;
  };
  assert.doesNotMatch(create('intero').stderr, /guide/);
  put('.claude/skills/interfaccia/references/due parole.md', 'x');
  assert.match(create('nuove').stderr, /guide.*\(1\): .*references\/due parole\.md[\s\S]*Committale/);
  // A skill that is a link, or a clone of its own: Git says nothing of what is inside.
  put('altrove/SKILL.md', 'x');
  symlinkSync(path.join(main, 'altrove'), path.join(main, '.claude/skills/collegata'));
  put('.claude/skills/clonata/SKILL.md', 'x');
  spawnSync('git', ['init', '-q'], { cwd: path.join(main, '.claude/skills/clonata') });
  assert.match(create('collegate').stderr, /guide.*\(3\)/);
  rmSync(path.join(main, '.claude/skills/collegata'));
  rmSync(path.join(main, '.claude/skills/clonata'), { recursive: true });
  put('.gitignore', '.claude/skills/\n');
  put('.claude/skills/interfaccia/references/ux.md', 'x');
  assert.match(create('ignorate').stderr, /guide.*\(2\)[\s\S]*\.gitignore/);
});

test('rm keeps a worktree with an ignored .env, and says which file', (t) => {
  const r = repo(t, 'main');
  const dir = `${r.main}-segreti`;
  r.git(r.main, 'worktree', 'add', '-q', '-b', 'wt/segreti', dir);
  const rm = () => spawnSync(path.join(r.main, 'harness/worktree.sh'), ['rm', 'segreti'], { cwd: r.main, encoding: 'utf8' });
  writeFileSync(path.join(dir, '.env'), 'A=1');
  const kept = rm();
  assert.equal(kept.status, 1);
  assert.match(kept.stderr, /\.env/);
  assert.ok(existsSync(path.join(dir, '.env')));
  rmSync(path.join(dir, '.env'));
  assert.equal(rm().status, 0);
  assert.equal(existsSync(dir), false);
});

test('new: a branch without the harness is named before anything is created', (t) => {
  const r = repo(t, 'main');
  const made = spawnSync(path.join(r.main, 'harness/worktree.sh'), ['new', 'vuoto'], { cwd: r.main, encoding: 'utf8' });
  assert.equal(made.status, 1);
  assert.match(made.stderr, /non contiene l'harness[\s\S]*ommit/);
  assert.equal(existsSync(`${r.main}-vuoto`), false);
  assert.notEqual(r.git(r.main, 'rev-parse', '--verify', '--quiet', 'refs/heads/wt/vuoto').status, 0);
});
