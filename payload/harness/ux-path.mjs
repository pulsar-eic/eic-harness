// A path approved in docs/ux/<name>.md has criteria P1, P2… Each one must reach a ticket, or it is lost on
// the way without anybody saying so. EXIT.md carries them as «<name>/P1 (T2): …», or «(fuori): <reason>».
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const CARRIED = /^[-*\s]*[`*]*([a-z0-9][a-z0-9-]*)\/(P\d+)[`*]*\s*\(([^)\n]+)\)[`*]*:[ \t]*(\S.*)$/gm;
const NAMED = /\bdocs\/ux\/([a-z0-9][a-z0-9-]*)\.md\b/g;

/** The criteria of EXIT.md that come from a path: [{ id, name, tickets, out, text }]. */
export const carried = (exit) => [...exit.matchAll(CARRIED)].map(([, name, number, where, text]) => ({
  id: `${name}/${number}`, name, text, tickets: where.match(/\bT\d+[a-z]?\b/g) ?? [], out: /^fuori$/i.test(where.trim()),
}));

/** The criteria a ticket has to show, as they are named in the photos: ordini/P1 is ordini-p1. */
export const pathCriteria = (exit, ticket) => carried(exit).filter(({ tickets }) => tickets.includes(ticket)).map(({ id }) => id);

const defined = (text) => {
  const section = /^## Criteri[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? '';
  return [...section.matchAll(/^[-*\s]*[`*]*(P\d+)\b/gm)].map(([, number]) => number);
};

/** What is wrong between the plan of a slice and the paths it names. */
export function pathProblems(root, files, tickets) {
  const lines = carried(files['EXIT.md'] ?? '');
  const names = new Set([...Object.values(files).flatMap((text) => [...text.matchAll(NAMED)].map(([, name]) => name)), ...lines.map(({ name }) => name)]);
  return [...names].flatMap((name) => {
    const file = `docs/ux/${name}.md`;
    const text = existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : null;
    if (text === null) return [`manca ${file}, nominato nel piano`];
    // Studied by the team and never asked: the design would rest on guesses nobody declared.
    const study = path.join(root, `docs/ux/studio/${name}`);
    const answers = path.join(study, '3-risposte.md');
    if (existsSync(study) && !(existsSync(answers) && readFileSync(answers, 'utf8').trim())) return [`docs/ux/studio/${name} non ha 3-risposte.md: prima le domande all'utente (interfaccia/references/squadra.md, passo 3)`];
    const wanted = defined(text);
    const own = lines.filter((line) => line.name === name);
    // A review or a list of improvements is not a path: it has nothing to carry.
    if (!wanted.length) return own.map(({ id }) => `${id} non è fra i criteri di ${file}`);
    return [
      ...(/^.*\bStato: approvato\b/m.test(text) ? [] : [`${file} non è approvato: serve «Stato: approvato il <gg/mm/aaaa>»`]),
      ...wanted.filter((number) => !own.some(({ id }) => id === `${name}/${number}`)).map((number) => `EXIT.md non porta ${name}/${number}: scrivi «${name}/${number} (Tn): …», oppure «${name}/${number} (fuori): <motivo>»`),
      ...own.filter(({ id }) => !wanted.includes(id.split('/')[1])).map(({ id }) => `${id} non è fra i criteri di ${file}`),
      ...own.filter((line) => !line.out && !(line.tickets.length && line.tickets.every((ticket) => tickets.includes(ticket)))).map(({ id }) => `${id} non ha un ticket di TICKETS.md`),
    ];
  });
}
