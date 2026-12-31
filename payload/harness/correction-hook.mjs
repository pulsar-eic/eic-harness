// UserPromptSubmit: notices when the user corrects the agent and asks for a lasting improvement at
// the end of the work, while the reason is still in front of it. Counts days only: the words of the
// user are never stored.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CORRECTIONS_LOG = 'harness-corrections.log';
// Phrases that speak about what the agent did, not any sentence with a "no" in it.
const SIGNALS = [
  /\b(?:hai|avete) (?:sbagliato|frainteso|capito male)\b/,
  /\bnon (?:e'?|era) (?:quello|questo|cio'?|cosi'?)(?: che (?:ho|avevo|volevo|ti)\b|[.,!]|$)/,
  /\bt[ei] (?:l'|lo )?(?:ho|avevo) (?:gia'? )?(?:detto|chiesto|spiegato)\b/,
  /\bnon (?:dovevi|intendevo|ti avevo chiesto|volevo)\b|\b(?:ancora|di nuovo) (?:una volta )?lo stesso (?:errore|problema)\b/,
  /\b(?:you (?:got it|were|are|did (?:it|this|that)) wrong|that'?s wrong|that is wrong|not what i (?:asked|meant|wanted)|i (?:already )?told you|you (?:should not|shouldn'?t) have|same mistake again)\b/,
];

// These also open a new request: they count only as an answer to something the agent did.
const REPLIES = [
  /^(?:(?:no|ma|e|allora|ok|guarda)[\s,.!:]+)*(?:(?:ancora|adesso|ora|cosi') )?non (?:funziona|va (?:bene|ancora))\b[^?]*$/,
  /\b(?:ancora non|continua a non|non) (?:funziona(?:re)? (?:ancora|lo stesso|comunque)|funzionare)\b|\bancora non (?:funziona|va)\b/,
  /\be'? sbagliat[oa]\b/,
  /\b(?:rifallo|rifalla|rifai (?:tutto|da capo)|rimettil[oa]|rimetti (?:com'era|tutto)|torna (?:a )?com'era)\b/,
  /\bperche' (?:mi )?(?:hai|avete) (?:cambiato|modificato|tolto|cancellato|rimosso|eliminato|aggiunto|riscritto|spostato)\b/,
  /^(?:no[\s,.!]+)?(?:it )?(?:still )?(?:does ?n[o']t|is ?n[o']t) work(?:ing)?\b[^?]*$|\bstill (?:broken|not working|does ?n[o']t work)\b|\b(?:redo it|why did you (?:change|remove|delete|add))\b/,
];

/** `replied`: the agent has already answered in this session. */
export const isCorrection = (prompt, replied = false) => {
  // Quoted and pasted text belongs to somebody else.
  const own = String(prompt ?? '').replace(/<pasted_content[\s\S]*?<\/pasted_content[^>]*>|```[\s\S]*?```|^>.*$/gm, '')
    .replaceAll('’', "'").normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  // «perché» and «perche'» are the same word.
  const plain = own.replace(/\bperche\b'?/g, "perche'").replace(/\bcosi\b'?/g, "cosi'");
  return SIGNALS.some((signal) => signal.test(own)) || (replied && REPLIES.some((signal) => signal.test(plain)));
};

const hasReplied = (transcript) => {
  try {
    return /"type":\s*"assistant"/.test(readFileSync(transcript, 'utf8'));
  } catch {
    return false;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    if (isCorrection(input.prompt, hasReplied(input.transcript_path)) && !input.agent_id && !process.env.HARNESS_RUN_TICKET && !process.env.HARNESS_VERIFY_CHILD) {
      const cwd = input.cwd || process.cwd();
      const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' }).stdout?.trim();
      try {
        if (common) appendFileSync(path.join(common, CORRECTIONS_LOG), `${new Date().toISOString().slice(0, 10)}\n`, { mode: 0o600 });
      } catch {
        // A read-only .git loses the count, not the hint.
      }
      console.log(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext:
            "Il messaggio sembra una correzione. Prima risolvi ciò che chiede l'utente. Alla chiusura carica `self-improve`: " +
            'se la causa può ripetersi, registra una proposta con `harness/run propose new` e mostrala. Se non può ripetersi, non proporre nulla.',
        },
      }));
    }
  } catch {
    // A hint must never block a prompt.
  }
}
