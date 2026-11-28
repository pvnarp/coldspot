#!/bin/bash
# Post Tool Use on write. Runs the engine tests when a file under src/engine/ was written.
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
    [ -d "$dir" ] || mkdir -p "$dir" || return 0
    ts=$(date -u +%Y-%m-%dT%H:%M:%SZ) || return 0
    printf '%s\t%s\t%s\t%s\n' "$ts" "engine-tests" "$1" "$2" >> "$log"
  } 2>/dev/null
  return 0
}

# Read the event JSON from stdin, waiting at most 2 seconds.
input=""
IFS= read -r -t 2 -d '' input || true

# Do nothing unless the write touched src/engine/ and the app exists.
case "$input" in
  *src/engine/*) ;;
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
