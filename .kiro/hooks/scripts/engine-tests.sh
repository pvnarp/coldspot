#!/bin/bash
# Post Tool Use on write. Runs the engine tests when the written path (tool_input.path) is under src/engine/.
# When the tests ran, appends one line to the result log (COLDSPOT_HOOK_LOG, default
# local/hook-results.log): UTC time, hook, pass or fail, detail, separated by tabs.

# log_result <result> <detail>: best effort. Never follows a symlink, never changes the exit code.
log_result() {
  local log="${COLDSPOT_HOOK_LOG:-local/hook-results.log}" dir ts
  {
    [ -L "$log" ] && return 0
    # Skip a path that exists but is not a regular file (FIFO, device, folder): `>>` could block.
    if [ -e "$log" ] && [ ! -f "$log" ]; then return 0; fi
    dir=$(dirname "$log")
    # Never write through a symlinked log folder.
    [ -L "$dir" ] && return 0
    [ -d "$dir" ] || mkdir -p "$dir" || return 0
    ts=$(date -u +%Y-%m-%dT%H:%M:%SZ) || return 0
    printf '%s\t%s\t%s\t%s\n' "$ts" "engine-tests" "$1" "$2" >> "$log"
  } 2>/dev/null
  return 0
}

# Read the event JSON from stdin, waiting at most 2 seconds.
input=""
IFS= read -r -t 2 -d '' input || true

# read_path_nojq <json>: used only when jq is missing. Sets written_path to a placeholder under
# src/engine/ when the event holds, as plain text, "path":"<dir>src/engine/ (with or without a
# space after the colon), where <dir> is empty, "$PWD/" or "$(pwd -P)/".
# Inside a JSON string every quote is escaped, so an unescaped "path":" can only be a real key,
# never written text. Limit: without jq any path key in the event counts, not only the one in
# tool_input (Kiro 3.7.1 events have no other). A ".." right after src/engine/ skips.
# Glob matches only, so the time stays linear in the event size. Bash 3.2 only.
read_path_nojq() {
  local dir sep here_phys
  here_phys=$(pwd -P 2>/dev/null) || here_phys="$PWD"
  written_path=""
  for dir in "" "$PWD/" "$here_phys/"; do
    for sep in '"path":"' '"path": "'; do
      case "$1" in
        *"$sep${dir}src/engine/.."*) return 1 ;;
        *"$sep${dir}src/engine/"?*)
          written_path="src/engine/(event)"
          return 0
          ;;
      esac
    done
  done
  return 1
}

# Decide on the written path only: tool_input.path.
written_path=""
if command -v jq >/dev/null 2>&1; then
  written_path=$(printf '%s' "$input" | jq -r 'if (.tool_input | type) == "object" and (.tool_input.path | type) == "string" then .tool_input.path else empty end' 2>/dev/null) || exit 0
else
  read_path_nojq "$input" || exit 0
fi
[ -n "$written_path" ] || exit 0

# Run only for src/engine/... relative to the checkout, or <current directory>/src/engine/...
here_phys=$(pwd -P 2>/dev/null) || here_phys="$PWD"
case "$written_path" in
  *"/../"* | *"/..") exit 0 ;;
  ../*) exit 0 ;;
  src/engine/?*) ;;
  "$PWD"/src/engine/?*) ;;
  "$here_phys"/src/engine/?*) ;;
  *) exit 0 ;;
esac
[ -f package.json ] || exit 0

# Pass when no engine test file exists yet.
first=$(find src/engine \( -name '*.test.ts' -o -name '*.test.tsx' \) 2>/dev/null | head -n 1)
if [ -z "$first" ]; then
  echo "engine-tests: no engine test files yet, skipped"
  exit 0
fi

out=$(docker compose run --rm dev npm test -- --passWithNoTests src/engine 2>&1)
status=$?
if [ "$status" -eq 0 ]; then
  log_result pass -
  echo "engine-tests: engine tests passed"
  exit 0
fi
log_result fail -
printf '%s\n' "$out" | tail -n 30 >&2
exit 1
