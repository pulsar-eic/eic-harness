#!/usr/bin/env bash
# The end-to-end test on a clean Linux: needs Docker. Leaves no container or volume behind.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
docker run --rm --cpus "${LINUX_CPUS:-3}" -v "$repo:/repo:ro" node:22-bookworm bash -c '
  set -e
  apt-get update -qq && apt-get install -y -qq git python3 util-linux >/dev/null
  npm install -g --silent @anthropic-ai/claude-code@2.1.358 @openai/codex@0.178.0
  cp -r /repo /tmp/eic-harness && chown -R node /tmp/eic-harness
  # An ordinary user, as on a real machine.
  su node -c "cd /tmp/eic-harness && npm test --silent 2>&1 | grep -E \"^# (pass|fail)|not ok\" && bash test/e2e.sh"'
