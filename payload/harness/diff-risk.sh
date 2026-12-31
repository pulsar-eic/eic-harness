#!/usr/bin/env bash
# Loop step 5b: risk map of the committed diff (changed functions, test gaps, risk score)
# from code-review-graph, the one job graphify does not do. Discovery stays on graphify.
# Refuses a dirty tree: in a shared worktree detect-changes also measures other sessions'
# uncommitted work.
set -euo pipefail

# git, not pwd: code-review-graph stores absolute paths, and a session whose PWD differs only in
# case (/Users/x/projects vs Projects on a case-insensitive disk) would miss every file.
root="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
base="${1:-HEAD^}"

# A tracked file the Claude Code sandbox masks (bind-mounted /dev/null, a character device)
# reads as modified inside the sandbox and is untouched on disk: nobody's change.
while IFS= read -r -d '' entry; do
  [[ -c "$root/${entry:3}" ]] && continue
  echo "diff-risk: tracked changes not committed; commit first or run in a clean worktree" >&2
  exit 2
done < <(git -C "$root" status --porcelain -z --untracked-files=no)

# A linked worktree has no code-review-graph until the first risk map asks for one: the
# directory tells refresh-graphs.sh to build it (~70 s once, incremental after every commit).
[[ -e "$root/.code-review-graph" ]] || mkdir "$root/.code-review-graph"

# Loop step 5a: the diff stays inside FILES.md of the slice tagged in the subject. Reported
# first, failed last, so the risk map still prints.
drift=0
node "$root/harness/plan-drift.mjs" "$base" || drift=$?

# The graph is refreshed after every commit, but asynchronously: wait for a refresh already running. refresh-graphs.sh
# exits 0 even when it skips or fails: prove the graph is at HEAD.
"$root/harness/refresh-graphs.sh" --wait >/dev/null
head="$(git -C "$root" rev-parse HEAD)"
stamp="$(tr -d '[:space:]' <"$root/.code-review-graph/harness-built-commit" 2>/dev/null || true)"
if [[ "$stamp" != "$head" ]]; then
  echo "diff-risk: code-review-graph is at '${stamp:-none}', not HEAD $head; see .git/graph-refresh.log" >&2
  exit 3
fi
"$root/harness/.tools/bin/code-review-graph" detect-changes --repo "$root" --base "$base" --brief
exit "$drift"
