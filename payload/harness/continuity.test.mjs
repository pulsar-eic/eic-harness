import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { continuity, snapshot } from './continuity.mjs';
import { record, route } from './skill-route.mjs';
import { parseTickets } from './next-ticket.mjs';

test('resume preserves unfinished work and checks the latest tagged commit', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-continuity-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd, encoding: 'utf8' },
    ).trim();
  const write = (file, data) => writeFileSync(path.join(cwd, file), data);
  git('init', '-q', '-b', 'wt/demo');
  const router = fileURLToPath(new URL('./skill-route.mjs', import.meta.url));
  execFileSync(process.execPath, [router, '--hook'], {
    cwd,
    input: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_name: 'Skill',
      session_id: 'fixture',
      tool_input: { skill: 'implementa', args: 'omitted' },
    }),
  });
  const usage = execFileSync(process.execPath, [router, '--usage'], { cwd, encoding: 'utf8' });
  assert.match(usage, /implementa/);
  assert.doesNotMatch(
    readFileSync(path.join(cwd, '.git/harness-skills.jsonl'), 'utf8'),
    /fixture|omitted/,
  );
  mkdirSync(path.join(cwd, 'docs/slices/demo'), { recursive: true });
  write('docs/slices/demo/MAP.md', 'Stato: pronta');
  write('docs/slices/demo/TICKETS.md', '## T7 — Work\n## T8 — Next\nBloccato da: T7');
  git('add', 'docs');
  git('commit', '-qm', 'plan');
  write('draft', 'work');
  assert.match(continuity(cwd), /Modifiche locali[\s\S]*Candidato T7/);
  git('add', 'draft');
  git('commit', '-qm', 'feat: work (demo T7)');
  assert.match(continuity(cwd), /superato: T7/);
  assert.doesNotMatch(continuity(cwd), /Candidato T8/);
  const pass = JSON.stringify({ key: 'demo T7', head: git('rev-parse', 'HEAD'), verdict: 'PASS' });
  write('.git/harness-verifier.log', pass);
  assert.match(continuity(cwd), /Candidato T8/);
  write(
    '.git/codex-review-absent.log',
    '2026-01-01 ' + git('rev-parse', '--short', 'HEAD') + ' review Codex ASSENTE: timeout',
  );
  assert.match(continuity(cwd), /Review segnalata assente/);
  assert.doesNotMatch(continuity(cwd), /Candidato T8/);
  write(
    '.git/codex-review-recovered.log',
    '2026-01-02 ' + git('rev-parse', 'HEAD^') + '..' + git('rev-parse', 'HEAD') + ' exit 0',
  );
  assert.match(continuity(cwd), /Candidato T8/);
  write('.git/harness-verifier.log', pass + '\n' + pass.replace('PASS', 'FAIL'));
  assert.match(continuity(cwd), /superato: T7/);
  write('.git/harness-verifier.log', pass);
  git('commit', '--allow-empty', '-qm', 'fix: revision (demo T7)');
  for (const source of ['resume', 'compact', 'clear']) {
    const script = fileURLToPath(new URL('./session-resume.mjs', import.meta.url));
    const data = execFileSync(process.execPath, [script], {
      cwd,
      input: JSON.stringify({ source, cwd }),
      encoding: 'utf8',
    });
    assert.match(JSON.parse(data).hookSpecificOutput.additionalContext, /superato: T7/);
  }
  write('docs/slices/demo/MAP.md', 'Stato: mappa');
  assert.match(continuity(cwd), /Mappa non pronta/);
  assert.match(continuity(cwd, '../demo'), /non univoco/);
  git('branch', '-m', 'main');
  assert.match(continuity(cwd), /non univoco/);
});
test('a revert reopens its ticket; a slice in corso can start; a link to the project resumes too', (t) => {
  const base = mkdtempSync(path.join(tmpdir(), 'harness-revert-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const cwd = path.join(base, 'p');
  mkdirSync(path.join(cwd, 'docs/slices/demo'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'wt/demo');
  writeFileSync(path.join(cwd, 'docs/slices/INDEX.md'), '| 1 | demo | Demo | in corso |');
  const slice = { MAP: 'Stato: in corso', intent: 'x', FILES: 'x', EXIT: 'x', TICKETS: '## T1 — Uno\n## T2 — Due\nBloccato da: T1\n' };
  for (const [name, text] of Object.entries(slice)) writeFileSync(path.join(cwd, `docs/slices/demo/${name}.md`), text);
  git('add', '-A');
  git('commit', '-qm', 'docs: piano');
  assert.equal(snapshot(cwd).ready, true, snapshot(cwd).text);
  git('commit', '-q', '--allow-empty', '-m', 'feat: x (demo T1)');
  writeFileSync(path.join(cwd, '.git/harness-verifier.log'), JSON.stringify({ key: 'demo T1', head: git('rev-parse', 'HEAD'), verdict: 'PASS' }));
  assert.match(continuity(cwd), /Candidato T2/);
  git('commit', '-q', '--allow-empty', '-m', 'Revert "feat: x (demo T1)"', '-m', `This reverts commit ${git('rev-parse', 'HEAD')}.`);
  assert.match(continuity(cwd), /Candidato T1/);
  assert.deepEqual(snapshot(cwd).passed, []);
  symlinkSync(path.dirname(fileURLToPath(import.meta.url)), path.join(base, 'link'));
  assert.match(execFileSync(process.execPath, [path.join(base, 'link/continuity.mjs')], { cwd, encoding: 'utf8' }), /Ripresa demo/);
});
test('lettered blockers remain distinct', () => {
  const tickets = parseTickets('## T6b — test\n## T7 — run\nBloccato da: T6b');
  assert.equal(tickets[0].id, 'T6b');
  assert.deepEqual(tickets[1].blockedBy, ['T6b']);
});
test('only implementation uses Ponytail alongside Caveman in both runtimes', () => {
  for (const runtime of ['claude', 'codex']) {
    const { groups, off } = JSON.parse(
      readFileSync(new URL('./skills.' + runtime + '.json', import.meta.url)),
    );
    assert.ok(groups.alwaysOn.includes('caveman'));
    assert.ok(groups.ticketTriggered.includes('ponytail'));
    assert.ok(off.includes('minimalism-ladder'));
  }
  assert.ok(route(['apps/web/src/example.ts']).skills.includes('ponytail'));
  for (const task of ['audit', 'architecture', 'deep-audit', 'review', 'verify', 'plan'])
    assert.ok(!route([task]).skills.includes('ponytail'), task);
});
test('routes reference registered skills and local guides', () => {
  const registry = JSON.parse(readFileSync(new URL('./skills.claude.json', import.meta.url)));
  const doc = readFileSync(
    new URL('../docs/harness/CONTINUITA.md', import.meta.url),
    'utf8',
  );
  const { skills, guides } = route([
    'apps/api/src/auth/a.ts',
    'db',
    'bug',
    'ui',
    'react-perf',
    'motion',
    'audit',
    'endpoint',
    'a.py',
    'architecture',
  ]);
  for (const skill of skills)
    assert.ok(Object.values(registry.groups).flat().includes(skill), skill);
  for (const guide of guides) assert.ok(doc.includes('### ' + guide + '\n'), guide);
  assert.ok(skills.includes('project-design-system') && skills.includes('security-and-hardening'));
  assert.ok(!route(['ui']).skills.includes('motion-craft'));
  assert.ok(!route(['ui', 'audit']).guides.includes('tdd'));
  assert.ok(route(['endpoint']).guides.includes('api'));
});
test('skill statistics exclude prompt, arguments and raw identifiers', () => {
  const data = {
    session_id: 'private-id',
    hook_event_name: 'PostToolUse',
    tool_name: 'Skill',
    tool_input: { skill: 'implementa', args: 'private-text' },
  };
  assert.equal(record(data).skill, 'implementa');
  assert.doesNotMatch(JSON.stringify(record(data)), /private/);
  assert.equal(record({ ...data, tool_name: 'Read' }), null);
  assert.equal(record({ ...data, tool_input: { skill: 'unknown' } }), null);
});

test('known plugin calls are counted without accepting arbitrary skill names', () => {
  const event = { hook_event_name: 'PostToolUse', tool_name: 'Skill', session_id: 'fixture' };
  for (const skill of [
    'caveman:caveman',
    'superpowers:systematic-debugging',
    'superpowers:test-driven-development',
    'ponytail:ponytail',
  ]) {
    assert.equal(record({ ...event, tool_input: { skill } })?.skill, skill);
  }
  assert.equal(record({ ...event, tool_input: { skill: 'superpowers:private-data' } }), null);
});
