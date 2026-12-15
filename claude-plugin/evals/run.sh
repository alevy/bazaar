#!/usr/bin/env bash
# Runs one scenario eval. See README.md.
#   bash claude-plugin/evals/run.sh <scenario.md> [--without-skill <name>] [--model <model>] [--keep]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$here/lib/run.mjs" "$@"
