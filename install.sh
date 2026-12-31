#!/usr/bin/env bash
# Entry point for a cloned repository: ./install.sh [project] [--force] [--dry-run]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "eic-harness: serve Node.js 20 o superiore (https://nodejs.org), poi rilancia questo comando." >&2
  exit 1
fi
exec node "$here/bin/eic-harness.mjs" install "$@"
