// Third-party skills, fetched from their authors at the locked commit. Git checks the content
// against the commit id, so a changed or tampered upstream cannot be installed.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Stop, must, runAsync } from './util.mjs';

const PARALLEL = 8;

async function checkout(repo, ref, paths, dir) {
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const patterns = [...paths.map((p) => (p ? `/${p}` : '/*')), '/LICENSE*', '/LICENCE*', '/NOTICE*'];
  for (const args of [
    ['init', '-q'],
    ['remote', 'add', 'origin', `https://github.com/${repo}`],
    ['sparse-checkout', 'set', '--no-cone', ...patterns],
    ['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', ref],
    ['-c', 'core.autocrlf=false', 'checkout', '-q', 'FETCH_HEAD'],
  ]) {
    const result = await runAsync('git', args, { cwd: dir, env });
    if (!result.ok) throw new Stop(`skill da ${repo}@${ref}: git ${args[0]} fallito\n${result.out.trim().slice(-400)}`);
  }
  const head = must('git', ['rev-parse', 'HEAD'], { cwd: dir }).trim();
  if (head !== ref) throw new Stop(`skill da ${repo}: atteso ${ref}, ricevuto ${head}`);
}

/** Writes <out>/<runtime>/<skill>/ for every skill, corrections applied. */
export async function fetchSkills(skills, out, { patches }) {
  const repos = new Map();
  for (const skill of skills) {
    const key = `${skill.repo}@${skill.ref}`;
    repos.set(key, [...(repos.get(key) ?? []), skill]);
  }
  const clones = path.join(out, '.clones');
  const queue = [...repos.values()];
  const errors = [];
  const dirOf = (skill) => path.join(clones, `${skill.repo.replace('/', '__')}-${skill.ref.slice(0, 12)}`);
  const worker = async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      const paths = group.flatMap((skill) => [skill.path, ...Object.keys(skill.extra ?? {})]);
      try {
        await checkout(group[0].repo, group[0].ref, paths, dirOf(group[0]));
      } catch (error) {
        errors.push(error.message);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (errors.length) throw new Stop(errors.join('\n'));

  for (const skill of skills) {
    const clone = dirOf(skill);
    const from = path.join(clone, skill.path);
    if (!existsSync(path.join(from, 'SKILL.md'))) throw new Stop(`skill ${skill.name}: SKILL.md assente in ${skill.repo}/${skill.path}`);
    for (const runtime of skill.runtimes) {
      const to = path.join(out, runtime, skill.name);
      cpSync(from, to, { recursive: true, filter: (file) => !/^\.git(hub)?$/.test(path.relative(clone, file).split(path.sep)[0]) || skill.path.startsWith('.github') });
      for (const [source, target] of Object.entries(skill.extra ?? {})) cpSync(path.join(clone, source), path.join(to, target));
      // The author's licence travels with the skill, also when it sits at the root of the repository.
      if (!readdirSync(to).some((name) => /^licen[cs]e/i.test(name))) {
        for (const name of readdirSync(clone).filter((n) => /^(licen[cs]e|notice)/i.test(n))) cpSync(path.join(clone, name), path.join(to, name), { recursive: true });
      }
      const patch = patches && path.join(patches, `${skill.name}.${runtime}.patch`);
      // The diff was taken between two folders, a/ and b/: two path components to drop.
      if (patch && existsSync(patch)) must('git', ['apply', '-p2', '--whitespace=nowarn', patch], { cwd: to, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(to) } });
    }
  }
  rmSync(clones, { recursive: true, force: true });
}
