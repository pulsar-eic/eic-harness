#!/usr/bin/env bash
# Full installation in a throwaway project with its own HOME, Claude configuration and program
# store: nothing on this machine is read as "already installed" except the base programs.
# Exit 2 of the installer (only a login is missing) is the expected result without credentials.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="${E2E_DIR:-$(mktemp -d)}"
work="$(mkdir -p "$work" && cd "$work" && pwd -P)"
export HOME="$work/home" CLAUDE_CONFIG_DIR="$work/claude" EIC_HARNESS_HOME="$work/store" GIT_CONFIG_NOSYSTEM=1
mkdir -p "$HOME/.local/bin" "$work/bin"
# Only the base programs: a graphify or timeout of the host must not hide a missing one.
for name in node npm npx git python3 claude codex flock gtimeout; do
  found="$(command -v "$name" || true)"
  [[ -z "$found" ]] || ln -sf "$found" "$work/bin/$name"
done
export PATH="$HOME/.local/bin:$work/bin:/usr/bin:/bin:/usr/sbin:/sbin"
unset CLAUDECODE
# A space in the path, as many real folders have.
project="$work/progetto prova"
rm -rf "$project"
mkdir -p "$project/src" "$project/.claude"
cd "$project"
git init -q -b main
git config user.name probe
git config user.email probe@example.invalid
# A Python and Go project: nothing here is Node, and nothing of Node may be added to it.
printf 'def somma(a, b):\n    return a + b\n' >src/somma.py
printf 'import unittest\nfrom src.somma import somma\n\n\nclass Somma(unittest.TestCase):\n    def test_somma(self):\n        self.assertEqual(somma(1, 2), 3)\n' >test_somma.py
printf '[project]\nname = "progetto-prova"\nversion = "0.1.0"\n' >pyproject.toml
mkdir -p tools/conta && printf 'module conta\n\ngo 1.22\n' >tools/conta/go.mod && printf 'package conta\n\nfunc Conta(x []int) int { return len(x) }\n' >tools/conta/conta.go
printf '# Le mie regole\n\nNon toccare questa riga.\n' >CLAUDE.md
printf '{ "permissions": { "allow": ["Bash(make:*)"] } }\n' >.claude/settings.json
# A file already equal to one of ours: it was there first, and it has to be there at the end.
mkdir -p harness && cp "$repo/payload/harness/unsafe-text.mjs" harness/
git add -A && git commit -qm "primo commit"

status=0
"$repo/install.sh" "$project" || status=$?
echo "esito installazione: $status"
[[ "$status" == 0 || "$status" == 2 ]] || exit 1

grep -q 'Non toccare questa riga' CLAUDE.md
grep -q 'Bash(make:\*)' .claude/settings.json
[[ ! -e package.json ]]
echo "file del progetto conservati"

# The guard answers in this project, not only in its own tests.
payload='{"tool_name":"Bash","tool_input":{"command":"git commit --no-verify -m x"},"cwd":"'"$project"'"}'
CLAUDE_PROJECT_DIR="$project" node harness/guard-hook.mjs <<<"$payload" | grep -q '"permissionDecision":"deny"'
echo "guardia attiva"

# The photos: the engine is there without a package.json, and the command measures a real page.
printf '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>a</title><main><h1>Prova</h1><p style="color:#fff;background:#fff">nascosto</p></main></html>' >"$work/pagina.html"
[[ -e harness/.tools/look/playwright-core/index.mjs && -e harness/.tools/look/axe-core/axe.min.js ]]
# The guides come from a package that needs Node 22: with an older one the command says so.
if node -e 'process.exit(process.versions.node.split(".")[0] < 22 ? 0 : 1)'; then
  if said="$(harness/run web search "sortable table" 2>&1)"; then exit 1; fi
  case "$said" in *'need Node.js 22'*) ;; *) echo "$said"; exit 1 ;; esac
else
  harness/run web search "sortable table" | grep -q '^sortable-table — '
  harness/run web retrieve accessibility | grep -q 'Saved .harness-look/web-guides/accessibility.md'
fi
if harness/run web search "tabella ordinabile" 2>/dev/null; then exit 1; fi
if harness/run look "$work/pagina.html" >"$work/look.log" 2>&1; then exit 1; fi
grep -q 'testo dello stesso colore dello sfondo' "$work/look.log" || { cat "$work/look.log"; exit 1; }
[[ -e .harness-look/ultimo/pagina-360.png && ! -e package.json && -z "$(git status --porcelain .harness-look)" ]]
echo "pagina fotografata e misurata"

# Empty: the first session is told to ask, and a verdict of "configured" needs real choices.
start() { echo '{"source":"startup","cwd":"'"$project"'"}' | node harness/session-resume.mjs; }
start | grep -q 'avvia-progetto'
if grep -rliE '\beicds\b' --include='*' harness .claude .agents docs HARNESS.md REVIEW.md CLAUDE.md AGENTS.md .mcp.json .codex; then exit 1; fi
[[ "$(ls docs/harness/inbox)" == README.md ]]
echo "harness vuoto: chiede le scelte, nessun residuo"
cp harness.config.json "$work/config.json"
node -e '
  const fs = require("fs"), c = JSON.parse(fs.readFileSync("harness.config.json"));
  fs.writeFileSync("harness.config.json", JSON.stringify({ ...c, configured: true, description: "Una prova.", userLanguage: "inglese", designSystem: { status: "created", source: "DESIGN.md", tokens: "design/tokens.css" } }));'
if node harness/validate.mjs 2>"$work/validate.log"; then exit 1; fi
grep -q 'DESIGN.md non esiste' "$work/validate.log"
node -e '
  const fs = require("fs"), c = JSON.parse(fs.readFileSync("harness.config.json"));
  fs.writeFileSync("harness.config.json", JSON.stringify({ ...c, designSystem: { status: "none", source: null, tokens: null } }));'
harness/run validate
harness/run instructions
node -e '
  const fs = require("fs"), c = JSON.parse(fs.readFileSync("harness.config.json"));
  fs.writeFileSync("harness.config.json", JSON.stringify({ ...c, profiles: ["api"] }));'
harness/run instructions
grep -q 'Tipo di progetto: API' CLAUDE.md && grep -q '"interfaccia": "off"' .claude/settings.local.json
harness/run validate
echo "profilo applicato"
for name in CLAUDE.md AGENTS.md; do
  grep -q 'Python in `.`, Go in `tools/conta`' "$name" && grep -q 'python3 -m unittest discover' "$name" && grep -q 'go -C tools/conta test -v ./...' "$name"
  if grep -qiE 'npm|typescript|package\.json' "$name"; then exit 1; fi
done
harness/run instructions --check
echo '[package]' >Cargo.toml
if harness/run instructions --check 2>/dev/null; then exit 1; fi
start | grep -q 'non descrive più il progetto'
rm Cargo.toml
echo "istruzioni scritte dal progetto, e segnalate quando cambia"
echo '{"prompt":"hai sbagliato","cwd":"'"$project"'"}' | node harness/correction-hook.mjs | grep -q self-improve
proposal='{"target":".claude/rules/somme.md","old":"","new":"Le somme vuote valgono zero.\n","why":"Due volte la somma vuota ha dato errore.","evidence":["correzione dell utente nella prova"],"expect":"somma di una lista vuota uguale a zero"}'
id="$(harness/run propose new <<<"$proposal" | grep -oE '[0-9a-f]{8}')"
[[ ! -e .claude/rules/somme.md ]]
approve='{"tool_name":"Bash","tool_input":{"command":"harness/run propose approve '"$id"'"},"cwd":"'"$project"'"}'
CLAUDE_PROJECT_DIR="$project" node harness/guard-hook.mjs <<<"$approve" | grep -q '"permissionDecision":"ask"'
if harness/run propose approve "$id" 2>/dev/null; then exit 1; fi
harness/run propose approve "$id" --untested "richiesta dell utente" && [[ -e .claude/rules/somme.md ]]
harness/run propose rollback "$id" && [[ ! -e .claude/rules/somme.md ]]
echo "miglioramento proposto, approvato e annullato"
head="$(git rev-parse HEAD)"
printf '{"kind":"found","id":"00000000000000aa","source":"codex","head":"%s","text":"src/somma.py:2 lista vuota"}\n{"kind":"fixed","id":"00000000000000aa","fix":"%s"}\n' "$head" "$head" >.git/harness-errors.jsonl
harness/run errors | grep -q 'senza lezione'
harness/run errors lesson 00000000000000aa --cue 'quando si somma una lista che può essere vuota' --do 'parti da zero e prova la lista vuota' --proof 'python3 -m unittest discover' --scope generale
harness/run errors lessons generale | grep -q 'parti da zero'
rm .git/harness-errors.jsonl
echo "lezione scritta e ritrovata"
if start | grep -q 'avvia-progetto'; then exit 1; fi
# The registered Stop hook keeps the session at work until every step has a proof.
echo '{"type":"user","origin":{"kind":"human"},"timestamp":"2026-01-01T00:00:00Z","message":{"content":"vai"}}' >"$work/prova.jsonl"
end_turn() { echo '{"session_id":"prova","transcript_path":"'"$work"'/prova.jsonl","cwd":"'"$project"'"}' | HARNESS_CODEX_STOP_GATE=0 node harness/codex-stop-gate.mjs; }
CLAUDE_CODE_SESSION_ID=prova harness/run work steps "scrivi la somma"
end_turn | grep -q '"decision":"block"'
CLAUDE_CODE_SESSION_ID=prova harness/run work done 1 "test verde"
end_turn | grep -q 'Lavoro finito'
echo "lavoro aperto portato in fondo"
cp "$work/config.json" harness.config.json
echo "scelte controllate: una dichiarazione senza file non passa"

for command in 'rm -rf ~' 'git reset --hard' 'vercel --prod' 'rm harness/verify.mjs'; do
  CLAUDE_PROJECT_DIR="$project" node harness/guard-hook.mjs <<<'{"tool_name":"Bash","tool_input":{"command":"'"$command"'"},"cwd":"'"$project"'"}' | grep -qE '"permissionDecision":"(deny|ask)"'
done
echo "comandi distruttivi, deploy e modifiche ai controlli fermati"

# A commit moves both graphs through the installed git hook, and the package passes its own gate.
git add -A && git commit -qm "installa eic-harness"
python3 -c "open('chiave.py', 'w').write('K = \"AKIA' + 'Q' * 16 + '\"\n')"
git add chiave.py
if git commit -qm "chiave" 2>"$work/gate.log"; then exit 1; fi
grep -q 'chiave AWS' "$work/gate.log"
git rm -q --cached chiave.py && rm chiave.py
echo "controllo al commit attivo"
head="$(git rev-parse HEAD)"
for _ in $(seq 60); do
  [[ "$(cat .code-review-graph/harness-built-commit 2>/dev/null)" == "$head" ]] && break
  sleep 1
done
[[ "$(cat .code-review-graph/harness-built-commit)" == "$head" ]]
tail -c 300 graphify-out/graph.json | grep -q "$head"
graphify explain somma | grep -q 'src/somma.py'
graphify explain Conta | grep -q 'tools/conta/conta.go'
echo "grafi a HEAD dopo il commit"

node "$repo/bin/eic-harness.mjs" install "$project" --dry-run | tee "$work/dry.log"
grep -q 'nessun conflitto' "$work/dry.log" && grep -q 'unirei nessuno, creerei nessuno' "$work/dry.log"
[[ -z "$(git status --porcelain)" ]]
echo "seconda installazione: nulla da cambiare"

# A colleague: another folder name, no state in .git, a newer version of the package.
rm -rf "$work/clone-collega"
git clone -q "$project" "$work/clone-collega"
newer="$work/pacchetto-nuovo"
rm -rf "$newer" && mkdir "$newer" && (cd "$repo" && cp -R bin lib payload patches templates lock.json package.json "$newer/")
echo '// novita' >>"$newer/payload/harness/models.mjs"
(cd "$work/clone-collega" && echo '{"source":"startup","cwd":"'"$work/clone-collega"'"}' | node harness/session-resume.mjs) | grep -q 'Clone senza i programmi'
if start | grep -q 'Clone senza i programmi'; then exit 1; fi
node "$newer/bin/eic-harness.mjs" install "$work/clone-collega" --dry-run >"$work/clone.log"
grep -q 'nessun conflitto' "$work/clone.log" && grep -q 'unirei nessuno' "$work/clone.log"
echo "clone di un collega: avvisato, e aggiornabile senza conflitti"

sed -i.bak 's/"version": "[^"]*"/"version": "99.0.0"/' "$work/clone-collega/harness/installed.json"
if node "$repo/bin/eic-harness.mjs" install "$work/clone-collega" --dry-run 2>"$work/older.log"; then exit 1; fi
grep -q 'lo riporterebbe indietro' "$work/older.log"
echo "pacchetto vecchio su un progetto nuovo: fermato"

echo 'modifica mia' >>REVIEW.md
if node "$repo/bin/eic-harness.mjs" install "$project" 2>"$work/clash.log"; then exit 1; fi
grep -q 'Nessun file scritto' "$work/clash.log" && grep -q -- '- REVIEW.md' "$work/clash.log"
git checkout -q REVIEW.md
echo "modifica dell'utente rispettata"

node "$repo/bin/eic-harness.mjs" uninstall "$project"
[[ ! -e package.json && ! -e AGENTS.md && ! -e graphify-out && ! -e .atl ]]
[[ "$(cat CLAUDE.md)" == "$(printf '# Le mie regole\n\nNon toccare questa riga.')" ]]
[[ "$(ls -A harness)" == unsafe-text.mjs && ! -e .claude/settings.local.json && ! -e .mcp.json && ! -e .git/hooks/post-commit && ! -e .git/hooks/pre-commit ]]
echo "disinstallazione: file originali ripristinati"
echo "E2E OK"
