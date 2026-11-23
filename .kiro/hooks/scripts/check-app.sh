#!/bin/bash
# Post Task Execution. Runs typecheck, lint and tests in the dev container, stopping at the first failure.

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
    echo "check-app: '$step' failed. Last 40 lines:" >&2
    printf '%s\n' "$out" | tail -n 40 >&2
    exit 1
  fi
done

echo "check-app: typecheck, lint and tests all passed"
exit 0
