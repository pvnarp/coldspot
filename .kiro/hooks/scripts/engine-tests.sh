#!/bin/bash
# Post Tool Use on write. Runs the engine tests when a file under src/engine/ was written.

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
  echo "engine-tests: engine tests passed"
  exit 0
fi
printf '%s\n' "$out" | tail -n 30 >&2
exit 1
