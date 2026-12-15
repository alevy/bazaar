#!/usr/bin/env bash
# Runs every check for the bazaar plugin and prints a pass/fail table:
#   - every scenario under scenarios/ WITH all skills (GREEN), via run.sh
#     (a scenario with `expect_verdict: FAIL` passes when it fails as expected)
#   - test-template.sh (starter template + Pages workflow)
#   - check-references.mjs (SDK names in the reference files exist in the SDK source)
#   - the MCP server's unit tests (pnpm test in mcp/)
#
#   bash claude-plugin/evals/run-all.sh [-j <parallel>] [--sdk <sdk-src-dir>] [--strict-judge] [scenario.md | dir ...]
#
# -j        scenarios run in parallel (default 4). Each run has its own mock, workspace and port.
# --sdk     the Bazaar SDK's src/ directory for check-references.mjs (or set BAZAAR_SDK_SRC).
#           Without it that check is SKIPPED (shown in the table, not a failure).
# --strict-judge  a scenario that passed only because the judge's re-check reversed a FAIL row
#           counts as failed (without it, such rows pass but the summary counts them).
# Arguments limit the scenarios to those files or directories (default: all of scenarios/).
# Logs go to results/run-all/<timestamp>/. Exit 0 only if nothing failed; exit 2 on a usage error
# (missing option value, a target that doesn't exist, or no scenarios selected).
# Scenarios are real claude sessions: a full run takes a while and costs money (see README.md).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JOBS=4
SDK="${BAZAAR_SDK_SRC:-}"
STRICT_JUDGE=0
TARGETS=()
while [ $# -gt 0 ]; do
  case "$1" in
    -j|--sdk)
      if [ $# -lt 2 ] || [ -z "$2" ] || [ "${2#-}" != "$2" ]; then
        echo "run-all.sh: $1 needs a value (see --help)" >&2; exit 2
      fi
      if [ "$1" = -j ]; then JOBS="$2"; else SDK="$2"; fi
      shift 2 ;;
    --strict-judge) STRICT_JUDGE=1; shift ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) TARGETS+=("$1"); shift ;;
  esac
done
[ ${#TARGETS[@]} -eq 0 ] && TARGETS=("$HERE/scenarios")
case "$JOBS" in ''|*[!0-9]*|0) echo "run-all.sh: -j needs a positive number, got '$JOBS'" >&2; exit 2 ;; esac
for t in "${TARGETS[@]}"; do
  [ -e "$t" ] || { echo "run-all.sh: no such scenario file or directory: $t" >&2; exit 2; }
done

# Scenario files: Markdown with frontmatter (RESULTS.md and other notes have none).
SCENARIOS=()
while IFS= read -r f; do
  head -1 "$f" | grep -qx -- '---' && SCENARIOS+=("$f")
done < <(for t in "${TARGETS[@]}"; do
  if [ -d "$t" ]; then find "$t" -name '*.md' -type f; else echo "$t"; fi
done | sort -u)

if [ ${#SCENARIOS[@]} -eq 0 ]; then
  echo "run-all.sh: no scenarios selected (no .md files with frontmatter under: ${TARGETS[*]})" >&2
  exit 2
fi

LOGDIR="$HERE/results/run-all/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$LOGDIR"

name_of() { local d; d="$(basename "$(dirname "$1")")"; echo "$d/$(basename "$1" .md)"; }

run_scenario() {
  local f="$1" n log
  n="$(name_of "$f")"
  log="$LOGDIR/${n//\//__}.log"
  bash "$HERE/run.sh" "$f" >"$log" 2>&1
  echo $? >"$log.exit"
}

echo "Running ${#SCENARIOS[@]} scenarios ($JOBS at a time); logs in $LOGDIR"
running=0
for f in "${SCENARIOS[@]}"; do
  run_scenario "$f" &
  running=$((running + 1))
  if [ "$running" -ge "$JOBS" ]; then wait -n; running=$((running - 1)); fi
done

# Non-scenario checks run while the last scenarios finish.
( bash "$HERE/test-template.sh" >"$LOGDIR/test-template.log" 2>&1; echo $? >"$LOGDIR/test-template.log.exit" ) &
( cd "$HERE/../mcp" && pnpm test >"$LOGDIR/mcp-test.log" 2>&1; echo $? >"$LOGDIR/mcp-test.log.exit" )
if [ -n "$SDK" ]; then
  node "$HERE/check-references.mjs" "$SDK" >"$LOGDIR/check-references.log" 2>&1
  echo $? >"$LOGDIR/check-references.log.exit"
fi
wait

fails=0
skipped=0
reversed=0
row() { printf '%-6s %-42s %s\n' "$1" "$2" "$3"; }
verdict() { # <logfile> -> PASS | FAIL (exit N) | HARNESS ERROR
  local code
  code="$(cat "$1.exit" 2>/dev/null || echo missing)"
  case "$code" in
    0) echo PASS ;;
    2) echo ERROR ;;
    *) echo FAIL ;;
  esac
}
echo
row RESULT CHECK DETAIL
row ------ ----- ------
for f in "${SCENARIOS[@]}"; do
  n="$(name_of "$f")"
  log="$LOGDIR/${n//\//__}.log"
  v="$(verdict "$log")"
  detail="$(grep -Eo 'results/[^ ]+\.md' "$log" | tail -1)"
  if [ "$v" != PASS ]; then
    fails=$((fails + 1))
    failed_rows="$(grep -E '^  FAIL ' "$log" | head -3 | sed 's/^  FAIL  //' | cut -c1-90 | paste -sd ';' -)"
    detail="${detail:-$log} ${failed_rows:+- $failed_rows}"
  fi
  if [ "$v" = PASS ] && grep -q '^  (judge disagreements:' "$log"; then
    reversed=$((reversed + 1))
    if [ "$STRICT_JUDGE" = 1 ]; then
      v=FAIL; fails=$((fails + 1))
      detail="$detail (passed only after a judge re-check; --strict-judge counts it as failed)"
    else
      detail="$detail (passed only after a judge re-check: review it)"
    fi
  fi
  row "$v" "$n" "$detail"
done
for c in test-template mcp-test; do
  v="$(verdict "$LOGDIR/$c.log")"
  [ "$v" != PASS ] && fails=$((fails + 1))
  row "$v" "$c" "$LOGDIR/$c.log"
done
if [ -n "$SDK" ]; then
  v="$(verdict "$LOGDIR/check-references.log")"
  [ "$v" != PASS ] && fails=$((fails + 1))
  row "$v" check-references "$(tail -1 "$LOGDIR/check-references.log")"
else
  skipped=$((skipped + 1))
  row SKIP check-references "no SDK path: pass --sdk <bazaar>/sdk/src or set BAZAAR_SDK_SRC"
fi
echo
skipnote=""
[ "$skipped" -gt 0 ] && skipnote=" ($skipped skipped)"
if [ "$reversed" -gt 0 ] && [ "$STRICT_JUDGE" = 0 ]; then
  skipnote="$skipnote ($reversed passed only after a judge re-check: review them)"
fi
if [ "$fails" -eq 0 ]; then echo "All checks passed$skipnote."; else echo "$fails check(s) failed$skipnote. Logs: $LOGDIR"; fi
[ "$fails" -eq 0 ]
