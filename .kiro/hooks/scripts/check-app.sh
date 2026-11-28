#!/bin/bash
# Post Task Execution. Runs typecheck, lint and tests in the dev container, stopping at the first failure.
# When the checks ran, appends one line to the result log (COLDSPOT_HOOK_LOG, default
# local/hook-results.log): UTC time, hook, pass or fail, detail (the failed step), separated by tabs.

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
    printf '%s\t%s\t%s\t%s\n' "$ts" "check-app" "$1" "$2" >> "$log"
  } 2>/dev/null
  return 0
}

# Drain stdin (up to 2 seconds) so the runner never blocks; the event is not used.
input=""
IFS= read -r -t 2 -d '' input || true

if [ ! -f package.json ]; then
  echo "check-app: no app code yet, skipped"
  exit 0
fi

for step in "npm run typecheck" "npm run lint" "npm test"; do
  out=$(docker compose run --rm dev $step 2>&1)
  if [ "$?" -ne 0 ]; then
    log_result fail "$step"
    echo "check-app: '$step' failed. Last 40 lines:" >&2
    printf '%s\n' "$out" | tail -n 40 >&2
    exit 1
  fi
done

log_result pass -
echo "check-app: typecheck, lint and tests all passed"
exit 0
