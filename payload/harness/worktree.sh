#!/usr/bin/env bash
# One linked worktree per session, and a session started INSIDE it: the shell of a session
# started in the main checkout returns there after every command, so its git commit, merge,
# push and deploy land on the main checkout's branch whatever the session works on.
#
#   harness/worktree.sh new <name> [base]   -> ../<project>-<name> on branch wt/<name>, ready
#   harness/worktree.sh setup <dir>         -> make an existing linked worktree ready
#   harness/worktree.sh rm <name>           -> remove it (the branch stays)
#   harness/worktree.sh clean [--yes]       -> report, and with --yes remove, the
#                                                       worktrees that cannot lose anything
#
# Ready means: the setup commands of the project done (real node_modules with pnpm), the pinned tools of the main checkout
# (Engram MCP, graphify) and a graphify graph of the worktree's own branch, which
# refresh-graphs.sh keeps at HEAD after every commit. Claude's auto memory is already shared
# across worktrees of one repository.
set -euo pipefail

# The main checkout, also when this copy of the script runs inside a linked worktree.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
main="$(dirname "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")"
cmd="${1:-}"
arg="${2:-}"

usage() {
  echo "Uso: $0 new <nome-kebab> [base] | setup <cartella-worktree> | rm <nome-kebab> | clean [--yes]" >&2
  exit 1
}

# Copies the graph files graphify needs (not its dated backups, ~2G) and extracts only what
# differs on this branch.
own_graph() {
  local dir="$1" item
  [[ -L "$dir/graphify-out" ]] && rm "$dir/graphify-out"
  if [[ ! -d "$dir/graphify-out" && -d "$main/graphify-out" ]]; then
    mkdir "$dir/graphify-out"
    for item in graph.json manifest.json cache .graphify_analysis.json .graphify_labels.json \
      .graphify_labels.json.sig; do
      [[ -e "$main/graphify-out/$item" ]] && cp -r "$main/graphify-out/$item" "$dir/graphify-out/"
    done
    printf '%s\n' "$dir" >"$dir/graphify-out/.graphify_root"
  fi
  (cd "$dir" && "$main/scripts/graphify" extract . --code-only >/dev/null)
}

# A worktree has only what Git has: a skill never committed, or ignored, is not there, and the
# session that opens in it works without that guide and does not know.
missing_guides() {
  local dir="$1" file missing=()
  while IFS= read -r -d '' file; do
    [[ -e "$main/$file" && ! -e "$dir/$file" ]] && missing+=("$file")
  done < <(cd "$main" && find -L HARNESS.md CLAUDE.md AGENTS.md REVIEW.md .claude/skills .claude/agents .claude/rules .agents/skills \
    -name node_modules -prune -o -type f -name '*.md' -print0 2>/dev/null)
  ((${#missing[@]})) || return 0
  echo "ATTENZIONE: guide del checkout principale che nel worktree non ci sono (${#missing[@]}): $(printf '%s\n' "${missing[@]:0:3}" | paste -sd ';' -)" >&2
  echo "Committale nel ramo di partenza (se Git le ignora, togli prima la riga da .gitignore), poi ricrea il worktree." >&2
}

# Asked before anything is created: without these files a worktree is born without hooks and commands.
has_harness() {
  git -C "$main" cat-file -e "$1:harness/project.mjs" 2>/dev/null && return 0
  echo "worktree: $1 non contiene l'harness. Committa i suoi file su quel ramo (git add harness .claude .agents, poi git commit), o parti da un ramo che li ha." >&2
  return 1
}

# The first ignored .env files: `git worktree remove` deletes them and says nothing.
secrets_in() {
  git -C "$1" ls-files --others --ignored --exclude-standard -- \
    ':(glob)**/.env*' ':(exclude,glob)**/node_modules/**' ':(exclude,glob)**/.env*.example' \
    ':(exclude,glob)**/.env*.sample' ':(exclude,glob)**/.env*.template' ':(exclude,glob)**/.env*.dist' | sed -n 1,3p | tr '\n' ' '
}

setup() {
  local dir
  dir="$(cd "$1" && pwd)"
  [[ "$dir" != "$main" ]] || { echo "worktree: $dir e' il checkout principale" >&2; exit 1; }
  [[ "$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir)" == \
    "$(git -C "$main" rev-parse --path-format=absolute --git-common-dir)" ]] ||
    { echo "worktree: $dir non e' un worktree di $main" >&2; exit 1; }
  if [[ ! -d "$dir/node_modules" || -L "$dir/node_modules" ]]; then
    [[ -L "$dir/node_modules" ]] && rm "$dir/node_modules"
    if [[ -f "$dir/pnpm-lock.yaml" ]] && command -v pnpm >/dev/null; then
      (cd "$dir" && pnpm install --offline --frozen-lockfile --ignore-scripts >/dev/null)
      [[ ! -d "$dir/packages" ]] || (cd "$dir" && pnpm --filter "./packages/**" build >/dev/null)
    fi
  fi
  # Any other stack: the commands of `setupCommands` in harness.config.json.
  (cd "$dir" && node --input-type=module -e '
    import { spawnSync } from "node:child_process";
    import { pathToFileURL } from "node:url";
    const { plainCommand, projectConfig } = await import(pathToFileURL(process.cwd() + "/harness/project.mjs"));
    for (const command of projectConfig(process.cwd()).setupCommands.filter(plainCommand)) {
      const [program, ...args] = command.trim().split(/\s+/);
      const done = spawnSync(program, args, { stdio: ["ignore", "ignore", "inherit"] });
      if (done.status !== 0) { console.error(`worktree: ${command} non riuscito`); process.exit(1); }
    }')
  [[ -e "$dir/harness/.tools" ]] || ln -s "$main/harness/.tools" "$dir/harness/.tools"
  # Older branches ignore only a .tools directory: without this the symlink is an
  # untracked file that a `git add -A` would commit.
  local exclude
  exclude="$(git -C "$main" rev-parse --path-format=absolute --git-common-dir)/info/exclude"
  grep -qxF '/harness/.tools' "$exclude" 2>/dev/null ||
    printf '%s\n' '/harness/.tools' >>"$exclude"
  own_graph "$dir"
  missing_guides "$dir"
  echo "worktree: $dir pronto sul ramo $(git -C "$dir" branch --show-current)"
  echo "Avvia la sessione DENTRO il worktree:  cd $dir && claude"
}

# `main`, or the default branch of the remote, or what the main checkout is on.
base_branch() {
  local remote name
  remote="$(git -C "$main" symbolic-ref --quiet --short refs/remotes/origin/HEAD || true)"
  for name in main "${remote#origin/}"; do
    if [[ -n "$name" ]] && git -C "$main" rev-parse -q --verify "refs/heads/$name" >/dev/null; then
      echo "$name"
      return 0
    fi
  done
  name="${remote:-$(git -C "$main" branch --show-current)}"
  echo "${name:-HEAD}"
}

# The pid of a process working inside the worktree (a live Claude session, a dev server), if any.
# Status 2: no way to tell, so the caller keeps the worktree.
active_in() {
  local dir="$1" proc cwd line pid="" seen=""
  if [[ ! -d /proc/self ]]; then
    # In the C locale lsof escapes the letters of a path that are not ASCII.
    while IFS= read -r line; do
      case "$line" in
        p*) pid="${line#p}" ;;
        n*)
          seen=1
          if [[ "$line" == "n$dir" || "$line" == "n$dir"/* ]]; then
            echo "$pid"
            return 0
          fi
          ;;
      esac
    done < <(LC_ALL=en_US.UTF-8 lsof -a -d cwd -Fpn 2>/dev/null)
    # This very script has a cwd: an empty list means that lsof is missing or failed.
    [[ -n "$seen" ]] && return 1
    return 2
  fi
  for proc in /proc/[0-9]*; do
    cwd="$(readlink "$proc/cwd" 2>/dev/null)" || continue
    if [[ "$cwd" == "$dir" || "$cwd" == "$dir"/* ]]; then
      echo "${proc#/proc/}"
      return 0
    fi
  done
  return 1
}

# Removable = nothing to lose: no tracked or untracked change, no commit outside the base branch, no process
# working in it, no ignored .env. Never --force, never the main checkout; the other ignored files
# (node_modules, the graph) are rebuilt by `setup`. Without --yes it only reports.
clean() {
  local apply="${1:-}" dir branch changes ahead pid entry base secrets status
  base="$(base_branch)"
  local removable=() reasons
  while IFS= read -r dir; do
    [[ "$dir" != "$main" && -d "$dir" ]] || continue
    branch="$(git -C "$dir" branch --show-current)"
    branch="${branch:-detached}"
    changes="$(git -C "$dir" status --porcelain | wc -l)"
    ahead="$(git -C "$dir" rev-list --count "$(git -C "$main" rev-parse "$base")..HEAD")"
    reasons=()
    ((ahead == 0)) || reasons+=("$ahead commit non in $base")
    ((changes == 0)) || reasons+=("$changes file modificati")
    secrets="$(secrets_in "$dir")"
    [[ -z "$secrets" ]] || reasons+=("file ignorati da salvare: ${secrets% }")
    status=0
    pid="$(active_in "$dir")" || status=$?
    ((status != 0)) || reasons+=("processo attivo $pid")
    ((status != 2)) || reasons+=("non so se un processo ci lavora: lsof assente o fallito")
    if ((${#reasons[@]})); then
      printf 'TENUTO       %s (%s): %s\n' "$dir" "$branch" "$(IFS=';' && echo "${reasons[*]}")"
    else
      printf 'RIMUOVIBILE  %s (%s)\n' "$dir" "$branch"
      removable+=("$dir|$branch")
    fi
  done < <(git -C "$main" worktree list --porcelain | sed -n 's/^worktree //p')
  if [[ "$apply" != "--yes" ]]; then
    echo "Nessuna modifica fatta: rilancia con --yes per rimuovere i RIMUOVIBILE."
    return 0
  fi
  for entry in ${removable[@]+"${removable[@]}"}; do
    dir="${entry%|*}"
    branch="${entry##*|}"
    [[ -L "$dir/harness/.tools" ]] && rm "$dir/harness/.tools"
    git -C "$main" worktree remove "$dir"
    # Already in the base branch (checked above), so deleting the branch loses nothing.
    [[ "$branch" == detached ]] || git -C "$main" branch -D "$branch" >/dev/null
    echo "rimosso $dir ($branch)"
  done
  git -C "$main" worktree prune
}

case "$cmd" in
  new)
    [[ "$arg" =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage
    dir="$(dirname "$main")/$(basename "$main")-$arg"
    base="${3:-HEAD}"
    [[ ! -e "$dir" ]] || { echo "worktree: $dir esiste gia'" >&2; exit 1; }
    # `rm` keeps the branch, so a second `new` resumes it instead of failing on `-b`.
    if git -C "$main" rev-parse -q --verify "refs/heads/wt/$arg" >/dev/null; then
      has_harness "wt/$arg"
      git -C "$main" worktree add -q "$dir" "wt/$arg"
    else
      has_harness "$base"
      git -C "$main" worktree add -q -b "wt/$arg" "$dir" "$base"
    fi
    setup "$dir"
    ;;
  setup)
    [[ -n "$arg" && -d "$arg" ]] || usage
    setup "$arg"
    ;;
  clean)
    clean "$arg"
    ;;
  rm)
    [[ "$arg" =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage
    dir="$(dirname "$main")/$(basename "$main")-$arg"
    secrets=""
    [[ ! -d "$dir" ]] || secrets="$(secrets_in "$dir")"
    [[ -z "$secrets" ]] || { echo "worktree: $dir resta: ha file ignorati da salvare (${secrets% }). Copiali altrove o cancellali, poi rilancia." >&2; exit 1; }
    git -C "$main" worktree remove "$dir"
    echo "worktree: rimosso $dir (ramo wt/$arg conservato)"
    ;;
  *)
    usage
    ;;
esac
