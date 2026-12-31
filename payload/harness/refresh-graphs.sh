#!/usr/bin/env bash
# Keeps the code graphs current. Graphify, the graph agents query, follows every change of a code
# file, committed or not. code-review-graph follows HEAD and is not a discovery tool: see HARNESS.md.
#
# Two entry points, because the Claude Code Bash sandbox kills background jobs when the
# command returns: git hooks cover commits made outside Claude Code,
# and a Claude Code PostToolUse hook, which runs outside the sandbox, covers Claude's own.
#
#   refresh-graphs.sh                 refresh now, under the lock, even after a failure
#   refresh-graphs.sh --auto          the same, without repeating what already failed on this code
#   refresh-graphs.sh --wait          --auto, after a refresh already running, and say how it ended
#   refresh-graphs.sh --git-hook      from post-commit/post-merge/post-checkout
#   refresh-graphs.sh --claude-hook   from the PostToolUse hook of Bash, Edit and Write, tool input on stdin
#   refresh-graphs.sh --install-hooks write the three git hooks, and the pre-commit of commit-gate.mjs,
#                                     where the project has none of its own
set -uo pipefail

readonly REPO_ROOT="$(git -C "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" rev-parse --show-toplevel)"
# macOS has flock and timeout only through Homebrew: the installer links what is missing here.
PATH="${REPO_ROOT}/harness/.tools/bin:${PATH}"
readonly SELF="${REPO_ROOT}/harness/refresh-graphs.sh"
# HARNESS_*_BIN and HARNESS_GRAPH_REFRESH_FOREGROUND exist for refresh-graphs.test.mjs.
readonly GRAPHIFY="${HARNESS_GRAPHIFY_BIN:-${REPO_ROOT}/scripts/graphify}"
readonly CRG="${HARNESS_CRG_BIN:-${REPO_ROOT}/harness/.tools/bin/code-review-graph}"
readonly CRG_STAMP="${REPO_ROOT}/.code-review-graph/harness-built-commit"
# graphify refuses to write a graph that dedup made smaller. The refusal repeats at every commit,
# because the saved graph never changes: accept a small shrink, keep refusing a large one.
readonly MIN_KEPT_PERCENT=95
# What `graphify extract` rewrites in graphify-out. Backup and
# rollback touch only these: other files there belong to other commands.
readonly EXTRACT_FILES=(graph.json manifest.json .graphify_analysis.json .graphify_build.json
	.graphify_partition_cache.json .graphify_root)
readonly HOOK_MARKER='# installed by harness/refresh-graphs.sh'
readonly HOOKS=(post-commit post-merge post-checkout)

GIT_COMMON="$(git -C "${REPO_ROOT}" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || exit 0
readonly GIT_COMMON
# Lock and pending mark per worktree (the main checkout's git dir is the common one): a linked
# worktree refreshes its own graph and must not wait on, or re-run, another worktree's refresh.
GIT_DIR_ABS="$(git -C "${REPO_ROOT}" rev-parse --path-format=absolute --git-dir)" || exit 0
readonly GIT_DIR_ABS
readonly LOCK="${GIT_DIR_ABS}/graph-refresh.lock"
readonly PENDING="${GIT_DIR_ABS}/graph-refresh.pending"
readonly LOG="${GIT_COMMON}/graph-refresh.log"
readonly BACKUP="${GIT_DIR_ABS}/graph-refresh.backup"
# The code the graph was built from, and the code on which the last attempt failed.
readonly STATE="${GIT_DIR_ABS}/graph-refresh.state"
readonly FAILED_STATE="${GIT_DIR_ABS}/graph-refresh.failed-state"
# Seconds without new changes before a background refresh: one for a burst of edits, not one each.
readonly SETTLE="${HARNESS_GRAPH_SETTLE_SECONDS:-2}"
AUTO=0

log() {
	printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"${LOG}"
}

is_main_worktree() {
	[[ "${GIT_DIR_ABS}" == "${GIT_COMMON}" ]]
}

# A linked worktree refreshes only a graph of its own (worktree.sh setup copies one in). A
# symlinked graphify-out is the main checkout's: extracting through it would overwrite the
# main graph with this branch.
has_own_graph() {
	[[ -d "${REPO_ROOT}/graphify-out" && ! -L "${REPO_ROOT}/graphify-out" ]]
}

# code-review-graph (1.6G, ~70 s to build) stores ABSOLUTE paths, so a copy of the main
# checkout's graph is useless in a linked worktree: a worktree gets a graph of its own only
# when diff-risk.sh first asks for one (it creates the directory), and is kept at HEAD after.
has_own_crg() {
	[[ -d "${REPO_ROOT}/.code-review-graph" && ! -L "${REPO_ROOT}/.code-review-graph" ]]
}

graphify_built_commit() {
	tail -c 300 "${REPO_ROOT}/graphify-out/graph.json" 2>/dev/null |
		sed -nE 's/.*"built_at_commit": *"([0-9a-f]+)".*/\1/p' | head -n 1
}

# harness:doctor reads the mark: a graph behind HEAD is normal while a refresh runs, not after it failed.
failure_mark() {
	printf '%s/graph-refresh.failed.%s' "${GIT_DIR_ABS}" "$1"
}

# "<nodes> <nodes of files that no longer exist>" of the graph in place.
graph_nodes() {
	node "${REPO_ROOT}/harness/graph-state.mjs" nodes "${REPO_ROOT}/graphify-out/graph.json" "${REPO_ROOT}" 2>/dev/null
}

code_state() {
	node "${REPO_ROOT}/harness/graph-state.mjs" state "${REPO_ROOT}" 2>/dev/null
}

graph_is_current() {
	local head="$1" state="$2"
	[[ "$(graphify_built_commit)" == "${head}" ]] || return 1
	[[ -z "${state}" || "$(cat "${STATE}" 2>/dev/null)" == "${state}" ]]
}

# The same code fails the same way: a refusal was once repeated 14 times, a minute and a half each.
already_failed() {
	[[ "${AUTO}" == 1 && -n "$1" && "$(cat "${FAILED_STATE}" 2>/dev/null)" == "$1" ]]
}

keeps_enough() {
	[[ "${2:-}" =~ ^[0-9]+$ ]] && (($2 * 100 >= $1 * MIN_KEPT_PERCENT))
}

run_extract() {
	local status=0
	output="$(cd "${REPO_ROOT}" && timeout 900 "${GRAPHIFY}" extract . --code-only "$@" 2>&1)" || status=$?
	output="$(grep -v 'AST extraction:' <<<"${output}")"
	printf '%s\n' "${output}" >>"${LOG}"
	return "${status}"
}

copy_files() {
	local name
	for name in "${EXTRACT_FILES[@]}"; do
		[[ -f "$1/${name}" ]] || continue
		cp -p "$1/${name}" "$2/" || return 1
	done
}

# The backup has its final name only while it is complete and needed: finding one means that the
# graph in place was never validated.
drop_backup() {
	rm -rf "${BACKUP}.partial"
	[[ ! -d "${BACKUP}" ]] || { mv "${BACKUP}" "${BACKUP}.partial" && rm -rf "${BACKUP}.partial"; }
}

# A file the rejected attempt created is not in the backup: left in place it would describe a
# graph that is gone.
remove_new_files() {
	local name
	for name in "${EXTRACT_FILES[@]}"; do
		[[ -e "${BACKUP}/${name}" ]] || rm -f "${REPO_ROOT}/graphify-out/${name}" || return 1
	done
}

restore_backup() {
	[[ -d "${BACKUP}" ]] || return 0
	if [[ -s "${BACKUP}/graph.json" ]] &&
		copy_files "${BACKUP}" "${REPO_ROOT}/graphify-out" 2>>"${LOG}" &&
		remove_new_files 2>>"${LOG}"; then
		drop_backup
	else
		echo "ripristino non riuscito, copia valida in ${BACKUP}" >"$(failure_mark graphify)"
		return 1
	fi
}

# The retry extracts again, from a checkout that may have changed since the refusal: judge the graph
# it published, and put back the saved files together, or the manifest would vouch for a lost graph.
accept_shrink() {
	local old="$1" published vanished
	drop_backup
	if ! mkdir "${BACKUP}.partial" ||
		! copy_files "${REPO_ROOT}/graphify-out" "${BACKUP}.partial" 2>>"${LOG}" ||
		[[ ! -s "${BACKUP}.partial/graph.json" ]] ||
		! mv "${BACKUP}.partial" "${BACKUP}"; then
		rm -rf "${BACKUP}.partial"
		output="backup del grafo non riuscito"
		return 1
	fi
	if run_extract --allow-dedup-shrink; then
		read -r published vanished < <(graph_nodes)
		[[ -z "${published}" ]] || published=$((published - vanished))
		if keeps_enough "${old}" "${published}"; then
			drop_backup
			return 0
		fi
		output="grafo pubblicato con ${published:-?} nodi su ${old}: ripristinato quello salvato"
	fi
	restore_backup || output="ripristino non riuscito, copia valida in ${BACKUP}"
	return 1
}

extract_graph() {
	local output old new total vanished
	if run_extract; then
		rm -f "$(failure_mark graphify)"
		return 0
	fi
	read -r old new < <(sed -nE 's/.*would shrink the graph from ([0-9]+) nodes to ([0-9]+) nodes.*/\1 \2/p' <<<"${output}")
	if [[ -n "${old}" ]]; then
		read -r total vanished < <(graph_nodes)
		old=$((old - ${vanished:-0}))
	fi
	if [[ -n "${old}" ]] && keeps_enough "${old}" "${new}"; then
		log "graphify: dedup shrink ${old} -> ${new} within limits (${vanished:-0} nodes of deleted files not counted), retrying"
		if accept_shrink "${old}"; then
			rm -f "$(failure_mark graphify)"
			return 0
		fi
	fi
	tail -n 1 <<<"${output}" | cut -c1-300 >"$(failure_mark graphify)"
	return 1
}

run_crg() {
	(cd "${REPO_ROOT}" && timeout 900 "${CRG}" "$@") >>"${LOG}" 2>&1
}

refresh_once() {
	local head state stamp=""
	head="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null)" || return 0

	# Only into a graph of this worktree's own: through a symlinked graphify-out the extract
	# would overwrite the main checkout's graph with this branch.
	# An interrupted retry leaves its graph at HEAD: restore before trusting the stamp.
	if { is_main_worktree || has_own_graph; } && restore_backup; then
		# Read before the extract: what changes while it runs is still to be indexed.
		state="$(code_state)" || state=""
		if ! graph_is_current "${head}" "${state}" && ! already_failed "${state}"; then
			log "graphify: extract --code-only at ${head:0:8}"
			printf '%s\n' "${state}" >"${STATE}.next"
			if extract_graph; then
				# The wrapper compares files with the date of the graph, which an extract that
				# finds nothing new leaves as it was.
				[[ ! "${STATE}.next" -nt "${REPO_ROOT}/graphify-out/graph.json" ]] ||
					touch -r "${STATE}.next" "${REPO_ROOT}/graphify-out/graph.json"
				mv "${STATE}.next" "${STATE}"
				rm -f "${FAILED_STATE}"
			else
				mv "${STATE}.next" "${FAILED_STATE}"
				log "graphify: failed"
			fi
		fi
	fi

	is_main_worktree || has_own_crg || return 0
	if [[ ! -x "${CRG}" ]]; then
		[[ "${AUTO}" == 1 ]] || log "code-review-graph: ${CRG} not installed, skipped"
		return 0
	fi
	[[ -f "${CRG_STAMP}" ]] && stamp="$(tr -d '[:space:]' <"${CRG_STAMP}")"
	[[ "${stamp}" == "${head}" ]] && return 0
	[[ "${AUTO}" == 1 ]] && grep -qsF "a ${head:0:8}" "$(failure_mark code-review-graph)" && return 0
	local crg_args=(build)
	if [[ -n "${stamp}" ]] && git -C "${REPO_ROOT}" cat-file -e "${stamp}^{commit}" 2>/dev/null; then
		crg_args=(update --base "${stamp}" --skip-flows)
	fi
	log "code-review-graph: ${crg_args[*]}"
	# Its graph keeps absolute paths: after the folder was moved or renamed only a full build works.
	if run_crg "${crg_args[@]}" || { [[ "${crg_args[0]}" == update ]] && log "code-review-graph: build after a failed update" && run_crg build; }; then
		mkdir -p "$(dirname "${CRG_STAMP}")"
		printf '%s\n' "${head}" >"${CRG_STAMP}"
		rm -f "$(failure_mark code-review-graph)"
	else
		echo "exit diverso da zero a ${head:0:8}" >"$(failure_mark code-review-graph)"
		log "code-review-graph: failed"
	fi
}

# One refresh at a time. A trigger that finds the lock taken leaves a pending mark, and
# the running refresh goes round once more: ten commits in a row cost at most two runs,
# not ten concurrent rebuilds of the same graph.
# $1: seconds to let a burst of changes settle. After a slow refresh the pause is as long as the
# refresh, up to a minute, so that a very large project does not extract without a break.
refresh_locked() {
	local settle="${1:-0}" began
	is_main_worktree || has_own_graph || has_own_crg || return 0
	exec 9>"${LOCK}"
	while :; do
		if flock -n 9; then
			((settle == 0)) || sleep "${settle}"
			rm -f "${PENDING}"
			if [[ -f "${LOG}" ]] && (($(wc -l <"${LOG}") > 400)); then
				tail -n 200 "${LOG}" >"${LOG}.tmp" && mv "${LOG}.tmp" "${LOG}"
			fi
			began=${SECONDS}
			refresh_once
			if ((settle > 0)); then
				settle=$((SECONDS - began))
				((settle >= SETTLE)) || settle="${SETTLE}"
				((settle <= 60)) || settle=60
			fi
			flock -u 9
			[[ -e "${PENDING}" ]] || break
		else
			touch "${PENDING}"
			flock -n 9 && flock -u 9 && continue
			break
		fi
	done
}

# For whoever needs the graph now: a green ticket, the risk map.
refresh_and_report() {
	local head state
	if ! is_main_worktree && ! has_own_graph && ! has_own_crg; then
		echo "grafo: questo worktree usa quello del checkout principale"
		return 0
	fi
	exec 9>"${LOCK}"
	flock -w 900 9 || {
		echo "grafo NON aggiornato: un altro aggiornamento è fermo da 15 minuti"
		return 0
	}
	rm -f "${PENDING}"
	refresh_once
	flock -u 9
	# A change made meanwhile found the lock taken and left its mark: nobody else will look at it.
	[[ ! -e "${PENDING}" ]] || start
	is_main_worktree || has_own_graph || return 0
	head="$(git -C "${REPO_ROOT}" rev-parse HEAD)"
	state="$(code_state)" || state=""
	if graph_is_current "${head}" "${state}"; then
		echo "grafo aggiornato a ${head:0:8}"
	else
		echo "grafo NON aggiornato a ${head:0:8}: $(cat "$(failure_mark graphify)" 2>/dev/null || echo 'il codice è cambiato durante l’aggiornamento')"
	fi
}

start() {
	[[ "${HARNESS_GRAPH_REFRESH:-1}" != "0" ]] || return 0
	if [[ "${HARNESS_GRAPH_REFRESH_FOREGROUND:-0}" == "1" ]]; then
		AUTO=1
		refresh_locked
	else
		# macOS ships nohup but no setsid executable. Keep launch errors visible.
		nohup nice -n 10 "${SELF}" --auto "${SETTLE}" </dev/null >>"${LOG}" 2>&1 &
	fi
}

# The hooks folder belongs to this project: a global core.hooksPath serves every repository of the user.
own_hooks_dir() {
	local dir="$1" common
	while [[ ! -d "${dir}" ]]; do dir="$(dirname "${dir}")"; done
	dir="$(cd "${dir}" && pwd -P)" && common="$(cd "${GIT_COMMON}" && pwd -P)" || return 1
	[[ "${dir}/" == "${REPO_ROOT}/"* || "${dir}/" == "${common}/"* ]]
}

hook_text() {
	if [[ "$1" == pre-commit ]]; then
		cat <<EOF
#!/bin/sh
${HOOK_MARKER}
root="\$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
[ -f "\$root/harness/commit-gate.mjs" ] || exit 0
command -v node >/dev/null 2>&1 || { echo "commit-gate: node not found, commit not checked" >&2; exit 0; }
exec node "\$root/harness/commit-gate.mjs"
EOF
	else
		cat <<EOF
#!/bin/sh
${HOOK_MARKER}
# post-checkout: only branch checkouts (\$3 = 1) move HEAD.
[ "\${0##*/}" = post-checkout ] && [ "\$3" != 1 ] && exit 0
root="\$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
[ -x "\$root/harness/refresh-graphs.sh" ] || exit 0
"\$root/harness/refresh-graphs.sh" --git-hook
exit 0
EOF
	fi
}

# Many projects have hooks of their own (husky, git-lfs): theirs stay, also when they are ours with
# lines added, and they are told the line to add. harness:doctor repeats it until it is there.
# Whoever changes hook_text must also accept the text of the versions before.
install_hooks() {
	local dir name file line
	dir="$(git -C "${REPO_ROOT}" rev-parse --path-format=absolute --git-path hooks)" || return 1
	if ! own_hooks_dir "${dir}"; then
		echo "refresh-graphs: core.hooksPath (${dir}) is outside this project: no hook written; harness/run doctor lists the lines to add" >&2
		return 0
	fi
	mkdir -p "${dir}" || return 1
	for name in "${HOOKS[@]}" pre-commit; do
		file="${dir}/${name}"
		if [[ -e "${file}" || -L "${file}" ]]; then
			[[ "$(cat "${file}" 2>/dev/null)" != "$(hook_text "${name}")" ]] || { chmod +x "${file}"; continue; }
			line='harness/refresh-graphs.sh --git-hook'
			[[ "${name}" != pre-commit ]] || line='harness/run commit-gate || exit 1'
			grep -qE 'commit-gate|refresh-graphs\.sh"? --git-hook' "${file}" ||
				echo "refresh-graphs: ${file} is yours and stays; add this line to it: ${line}" >&2
			continue
		fi
		hook_text "${name}" >"${file}" && chmod +x "${file}" || return 1
	done
	echo "refresh-graphs: hooks checked in ${dir}"
}

case "${1:-}" in
--install-hooks)
	install_hooks || exit 1
	;;
--git-hook)
	# Claude Code's sandbox would kill the background refresh; its PostToolUse hook runs
	# the same refresh outside the sandbox instead.
	[[ -n "${CLAUDECODE:-}" ]] || start
	;;
--claude-hook)
	input="$(cat)"
	# The hook runs from CLAUDE_PROJECT_DIR, which stays on the main checkout in a `claude -w`
	# session: hand over to the copy of this script in the worktree of the edited file, or of the
	# directory the command ran in.
	file="$(printf '%s' "${input}" | sed -nE 's/.*"file_path" *: *"([^"]*)".*/\1/p' | head -n 1)"
	cwd="$(printf '%s' "${input}" | sed -nE 's/.*"cwd" *: *"([^"]*)".*/\1/p' | head -n 1)"
	[[ "${file}" != /* ]] || cwd="$(dirname "${file}")"
	top="$(git -C "${cwd:-.}" rev-parse --show-toplevel 2>/dev/null || true)"
	if [[ -n "${top}" && "${top}" != "${REPO_ROOT}" && -x "${top}/harness/refresh-graphs.sh" ]]; then
		printf '%s' "${input}" | "${top}/harness/refresh-graphs.sh" --claude-hook
		exit 0
	fi
	# Any command can rewrite a file, so none is excluded by its text: the refresh compares the code
	# with the graph and ends at once when nothing changed.
	start
	;;
--auto)
	AUTO=1
	refresh_locked "${2:-0}"
	;;
--wait)
	AUTO=1
	refresh_and_report
	;;
"")
	refresh_locked
	;;
*)
	echo "usage: refresh-graphs.sh [--auto | --wait | --git-hook | --claude-hook | --install-hooks]" >&2
	exit 2
	;;
esac
exit 0
