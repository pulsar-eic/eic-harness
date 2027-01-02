// The twenty laws of interfaccia/references/ux.md are a rule, not a reading: a ticket with a screen has an
// outcome and a proof for each one, written by who did not build it, on the code that is being verified.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { changedSince } from './look-evidence.mjs';

export const LAWS = 20;
export const lawFile = (slug, ticket) => `docs/ux/leggi/${slug}-${ticket}.md`;

const OUTCOMES = ['rispettata', 'non applicabile', 'violata, senza danno', 'violata, danno'];
const clean = (cell) => cell.replace(/[*`]/g, '').trim();

/** { file, sha256, minor } when every law has its outcome, or { problem } in words the author can act on. */
export function lawEvidence(root, { slug, ticket, head }) {
  const file = lawFile(slug, ticket);
  const ask = `Chiedi a interface-reviewer l'esito delle ${LAWS} leggi e salvalo in ${file} (forma: interfaccia/references/squadra.md)`;
  if (!existsSync(path.join(root, file))) return { problem: `manca l'esito delle leggi UX. ${ask}` };
  const text = readFileSync(path.join(root, file), 'utf8');
  const sha = /^Commit:[ \t]*`?([0-9a-f]{7,40})`?[ \t]*$/m.exec(text)?.[1];
  if (!sha) return { problem: `${file} non dice su quale commit: serve una riga «Commit: <sha>»` };
  const since = changedSince(root, sha, head);
  if (!since) return { problem: `${file} parla di un commit che non è in questo ramo. ${ask}` };
  if (since.length) return { problem: `il codice è cambiato dopo il controllo delle leggi (${since.slice(0, 3).join(', ')}). ${ask}` };
  // «| 1. Bellezza |» is law 1 too. A row without an outcome of a law belongs to another table, such as the findings.
  const rows = [...text.matchAll(/^\|[ \t*]*(\d+)\b([^|\n]*)\|([^|\n]*)\|(.*)\|[ \t]*$/gm)]
    .map(([, number, , outcome, proof]) => ({ number: Number(number), outcome: clean(outcome).toLowerCase().replace(/^violata,?\s+(?:con\s+)?/, 'violata, '), proof: clean(proof) }))
    .filter(({ outcome }) => OUTCOMES.includes(outcome));
  const numbers = Array.from({ length: LAWS }, (_, i) => i + 1);
  const wrong = numbers.filter((number) => {
    const own = rows.filter((row) => row.number === number);
    return own.length !== 1 || own[0].proof.length < 10;
  });
  if (wrong.length) return { problem: `${file}: le leggi ${wrong.join(', ')} non hanno un solo esito (${OUTCOMES.join(' | ')}) con la sua prova` };
  const broken = (outcome) => rows.filter((row) => row.outcome === outcome);
  const harm = broken('violata, danno');
  if (harm.length) return { problem: `leggi UX violate con danno: ${harm.map(({ number, proof }) => `${number} (${proof.slice(0, 120)})`).join('; ')}. Correggi la pagina e ripeti il controllo` };
  return { file, sha256: createHash('sha256').update(text).digest('hex'), minor: broken('violata, senza danno').map(({ number }) => number) };
}
