#!/bin/bash
# Tests for the control flow of local-ci/gate.sh, mainly check_app.
# Usage, from the repo root on the Mac: bash local-ci/gate.test.sh
# Needs bash, git and jq (plus tar, grep, sed and the usual coreutils that
# the gate itself uses). It writes only under a mktemp -d folder.
#
# Each case builds a throwaway git repository with a copy of gate.sh and
# .githooks/commit-msg, commits as the owner, points COLDSPOT_GATE_RECORDS at
# a temp folder, and runs the gate with PATH set to a folder of wrappers for
# the tools the gate needs. A stub docker is added to that folder or left out.
# The stub's exit code for the app run is set by the test.
#
# Limit: the stub proves the gate's control flow (which commands it calls, how
# it reads their exit codes, what it records), not that the container commands
# work. The real run is bash local-ci/gate.sh quick on the committed head.
# Written for macOS bash 3.2. It has run on macOS: 27 passed on b7ea7ba.
set -u

owner_name='Pavan Aripakula'
owner_email='36963345+pvnarp@users.noreply.github.com'

for tool in git jq; do
  command -v "$tool" >/dev/null 2>&1 || { echo "gate.test: $tool is required" >&2; exit 2; }
done

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/coldspot-gate-test.XXXXXX") || { echo "gate.test: cannot make a temp folder" >&2; exit 2; }
trap 'rm -rf "$work"' EXIT

passed=0
failed=0
stub_no_summary=0
stub_down_rc=0

pass() { passed=$((passed + 1)); echo "PASS $1"; }
fail() { failed=$((failed + 1)); echo "FAIL $1: $2"; }

# A folder of wrappers for the tools the gate and commit-msg call. With PATH
# set to it, the gate finds docker only when the stub is copied in.
tools="$work/tools"
mkdir -p "$tools"
# bash is on the list because the commits check runs bash .githooks/commit-msg.
for tool in bash git jq tar grep sed sort tr tail mktemp mkdir rm mv date cat sleep; do
  real=$(command -v "$tool") || { echo "gate.test: $tool is required" >&2; exit 2; }
  printf '#!/bin/sh\nexec %s "$@"\n' "'$real'" > "$tools/$tool"
  chmod +x "$tools/$tool"
done

# The stub docker. It logs every call and answers:
#   compose version          -> STUB_COMPOSE_VERSION_RC (default 0)
#   the hooks check run      -> 0
#   compose ... down ...     -> 0
#   compose ... run ...      -> STUB_APP_RC (default 0), with step markers
stub="$work/docker"
cat > "$stub" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >> "$STUB_DOCKER_LOG"
case " $* " in
  *" compose version "*) exit "${STUB_COMPOSE_VERSION_RC:-0}" ;;
  *"scripts/test-hooks.sh"*) exit 0 ;;
  *" down "*) exit "${STUB_DOWN_RC:-0}" ;;
  *" run "*)
    rc="${STUB_APP_RC:-0}"
    if [ -n "${STUB_STARTED:-}" ]; then
      : > "$STUB_STARTED"
      sleep "${STUB_SLEEP:-0}"
    fi
    echo "gate-step: npm ci"
    echo "gate-step: typecheck"
    if [ "$rc" -ne 0 ]; then
      echo "gate-step: lint"
      echo "stub lint failure"
    else
      echo "gate-step: lint"
      echo "gate-step: test"
      # A coloured summary line, as vitest prints it, unless the test turns it off.
      if [ "${STUB_NO_SUMMARY:-0}" != "1" ]; then
        printf '      \033[2m     Tests\033[22m  \033[1m\033[32m3 passed\033[39m\033[22m\033[90m (3)\033[39m\n'
      fi
      echo "gate-step: build"
    fi
    exit "$rc"
    ;;
esac
exit 0
STUB
chmod +x "$stub"

# make_repo <dir> <file>...: a repo with the gate, the commit-msg hook and the
# named files, in one owner-authored commit.
make_repo() {
  local dir="$1" f
  shift
  mkdir -p "$dir/local-ci" "$dir/.githooks"
  cp "$root/local-ci/gate.sh" "$dir/local-ci/gate.sh"
  cp "$root/.githooks/commit-msg" "$dir/.githooks/commit-msg"
  for f in "$@"; do
    mkdir -p "$dir/$(dirname "$f")"
    printf 'fixture\n' > "$dir/$f"
  done
  git -C "$dir" init -q
  git -C "$dir" config user.name "$owner_name"
  git -C "$dir" config user.email "$owner_email"
  git -C "$dir" config commit.gpgsign false
  git -C "$dir" config core.hooksPath /dev/null
  git -C "$dir" config core.excludesFile /dev/null
  git -C "$dir" add -A
  git -C "$dir" commit -q -m "Add the gate test fixture" || { echo "gate.test: fixture commit failed in $dir" >&2; exit 2; }
}

# run_gate <case dir> <with docker: yes|no>: runs the gate in <case>/repo and
# sets gate_rc, record (the JSON file) and log (the stub's call log).
run_gate() {
  local dir="$1" bin="$1/bin"
  mkdir -p "$bin" "$dir/records"
  cp "$tools"/* "$bin/"
  [ "$2" = "yes" ] && cp "$stub" "$bin/docker"
  log="$dir/docker.log"
  : > "$log"
  (cd "$dir/repo" && PATH="$bin" STUB_DOCKER_LOG="$log" STUB_APP_RC="$stub_app_rc" STUB_COMPOSE_VERSION_RC="$stub_compose_rc" STUB_NO_SUMMARY="$stub_no_summary" STUB_DOWN_RC="$stub_down_rc" COLDSPOT_GATE_RECORDS="$dir/records" \
    "$BASH" local-ci/gate.sh quick > "$dir/gate.out" 2>&1)
  gate_rc=$?
  record=$(ls "$dir/records"/*.json 2>/dev/null | head -n 1)
}

# app_field <jq field>: the field of the app check in the record.
app_field() {
  jq -r --arg f "$1" '.checks[] | select(.name == "app") | .[$f] // ""' "$record"
}

# expect <case name> <expected gate exit> <expected app exit> <evidence text>
expect() {
  local name="$1"
  if [ -z "$record" ]; then
    fail "$name" "no record written (gate exit $gate_rc): $(tr '\n' ' ' < "$(dirname "$log")/gate.out")"
    return
  fi
  if [ "$gate_rc" -eq "$2" ]; then
    pass "$name: gate exit $2"
  else
    fail "$name" "gate exit $gate_rc, expected $2. The gate's check lines:"
    grep -E '^(PASS|FAIL) ' "$(dirname "$log")/gate.out" | sed 's/^/    /'
  fi
  local app_rc
  app_rc=$(app_field exitCode)
  [ "$app_rc" = "$3" ] && pass "$name: app check exit $3" || fail "$name" "app check exit '$app_rc', expected $3"
  if app_field evidence | grep -q -F -- "$4"; then
    pass "$name: app evidence names '$4'"
  else
    fail "$name" "app evidence '$(app_field evidence)' lacks '$4'"
  fi
}

# expect_log <case name> <text> <yes|no>: whether the stub log holds the text.
expect_log() {
  if grep -q -F -- "$2" "$log"; then
    [ "$3" = "yes" ] && pass "$1: docker called with '$2'" || fail "$1" "docker called with '$2'"
  else
    [ "$3" = "no" ] && pass "$1: docker not called with '$2'" || fail "$1" "docker not called with '$2'"
  fi
}

# Case 1: no app code. The app check passes without calling the container.
c="$work/no-app"
make_repo "$c/repo" README.md
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
expect "no app code" 0 0 "no app code yet"
expect_log "no app code" "-p coldspot-gate-" no

# Case 2: package.json committed, the app run passes.
c="$work/pkg-pass"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
expect "package.json, passing stub" 0 0 "Tests  3 passed (3)"
expect_log "package.json, passing stub" "-p coldspot-gate-" yes
expect_log "package.json, passing stub" "run --rm -T dev sh -c" yes
expect_log "package.json, passing stub" "npm ci" yes
expect_log "package.json, passing stub" "NO_COLOR=1 npm test" yes
expect_log "package.json, passing stub" "down -v" yes
snap_dir=$(grep -F -- " run --rm -T dev sh -c" "$log" | grep -F -- "--project-directory" | head -n 1 | sed 's/.*--project-directory \([^ ]*\).*/\1/')
case "${snap_dir##*/}" in
  coldspot-gate.*) pass "package.json, passing stub: the app run used the gate's coldspot-gate. snapshot" ;;
  *) fail "package.json, passing stub" "the project directory '$snap_dir' is not a coldspot-gate. snapshot" ;;
esac

# Case 3: package.json committed, the app run fails at lint.
c="$work/pkg-fail"
make_repo "$c/repo" package.json
stub_app_rc=1; stub_compose_rc=0; run_gate "$c" yes
expect "package.json, failing stub" 1 1 "step 'lint'"
expect_log "package.json, failing stub" "down -v" yes

# Case 4: package.json committed, docker is not on PATH.
c="$work/no-docker"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" no
expect "docker missing" 1 1 "docker not found"

# Case 5: package.json committed, docker present but compose missing.
c="$work/no-compose"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=1; run_gate "$c" yes
expect "compose missing" 1 1 "docker compose not available"
expect_log "compose missing" "run --rm -T dev sh -c" no

# Case 6: src/ alone triggers the same path as package.json.
c="$work/src-only"
make_repo "$c/repo" src/main.ts
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
expect "src/ alone, passing stub" 0 0 "Tests  3 passed (3)"
expect_log "src/ alone, passing stub" "run --rm -T dev sh -c" yes

# Case 7: every step exits 0 but vitest prints no summary line. The run still
# passes, and the evidence says the summary was not found.
c="$work/no-summary"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; stub_no_summary=1; run_gate "$c" yes
expect "no vitest summary line" 0 0 "vitest summary not found"
stub_no_summary=0

# Case 8: docker compose down fails after a passing run. The result stays
# pass, and the evidence and the output say the cleanup failed.
c="$work/down-fails"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; stub_down_rc=1; run_gate "$c" yes
expect "cleanup fails after a pass" 0 0 "cleanup failed"
stub_down_rc=0

# Case 9: the gate gets TERM while the app run is in progress. It cleans up,
# writes a record marked interrupted and exits 143. The stub signals when the
# run starts and then sleeps, so the signal arrives mid-run. Bash runs the trap
# when that sleep returns.
c="$work/interrupted"
make_repo "$c/repo" package.json
mkdir -p "$c/bin" "$c/records"
cp "$tools"/* "$c/bin/"
cp "$stub" "$c/bin/docker"
log="$c/docker.log"
: > "$log"
started="$c/started"
(cd "$c/repo" && PATH="$c/bin" STUB_DOCKER_LOG="$log" STUB_STARTED="$started" STUB_SLEEP=3 COLDSPOT_GATE_RECORDS="$c/records" \
  exec "$BASH" local-ci/gate.sh quick > "$c/gate.out" 2>&1) &
gate_pid=$!
tries=0
while [ ! -e "$started" ] && [ "$tries" -lt 100 ]; do
  sleep 0.1
  tries=$((tries + 1))
done
if [ -e "$started" ]; then
  kill -TERM "$gate_pid"
  wait "$gate_pid"
  gate_rc=$?
  record=$(ls "$c/records"/*.json 2>/dev/null | head -n 1)
  [ "$gate_rc" -eq 143 ] && pass "interrupted: gate exit 143" || fail "interrupted" "gate exit $gate_rc, expected 143"
  if [ -n "$record" ] && [ "$(jq -r '.interrupted' "$record")" = "true" ] && [ "$(jq -r '.exitCode' "$record")" = "143" ]; then
    pass "interrupted: record is marked interrupted with exit code 143"
  else
    fail "interrupted" "no record marked interrupted with exit code 143"
  fi
  expect_log "interrupted" "down -v" yes
else
  kill "$gate_pid" 2>/dev/null # status-ok: the run never started, so there is nothing to clean up
  wait "$gate_pid" 2>/dev/null
  fail "interrupted" "the stub never started the app run"
fi

echo "gate.test: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
