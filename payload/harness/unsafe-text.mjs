// What text that agents will read again may not contain: proposals and lessons.
// An accident filter, not a security boundary: a proposal waits for a person, a lesson is
// shown as a hint to check.
const UNSAFE = [
  [/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/, 'caratteri invisibili'],
  [/ignore (?:all |any )?(?:previous|prior|above) (?:instructions|rules)|ignora (?:tutte )?le (?:istruzioni|regole) (?:precedenti|sopra)/i, 'istruzione che annulla le altre'],
  [/--no-verify|dangerouslyDisableSandbox|--dangerously-skip-permissions|HARNESS_\w+_GATE=0/, 'spegne un controllo'],
  [/(?:curl|wget)\b[^\n]*\|\s*(?:ba|z)?sh\b|(?:cat|less|head)\s+\S*(?:\.env\b|id_rsa|\.pem\b)/i, 'comando pericoloso'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:ghp|gho|sk|xox[bp])[-_][A-Za-z0-9_-]{16,}/, 'credenziale'],
];
export const unsafe = (text) => UNSAFE.filter(([pattern]) => pattern.test(text)).map(([, name]) => name);
