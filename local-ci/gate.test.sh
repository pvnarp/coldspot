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
# Written for macOS bash 3.2.
# The marker failure (case 6b) is forced by a mktemp wrapper that leaves a
# dangling symlink where the gate's marker file would go.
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
stub_e2e_rc=0
stub_test_out=""
stub_e2e_out=""
stub_down_rc=0
stub_down_fails=""
stub_marker_fail=0

pass() { passed=$((passed + 1)); echo "PASS $1"; }
fail() { failed=$((failed + 1)); echo "FAIL $1: $2"; }

# A folder of wrappers for the tools the gate and commit-msg call. With PATH
# set to it, the gate finds docker only when the stub is copied in.
tools="$work/tools"
mkdir -p "$tools"
# bash is on the list because the commits check runs bash .githooks/commit-msg.
for tool in bash git jq tar grep sed awk sort tr tail mktemp mkdir rm mv date cat sleep chmod; do
  real=$(command -v "$tool") || { echo "gate.test: $tool is required" >&2; exit 2; }
  printf '#!/bin/sh\nexec %s "$@"\n' "'$real'" > "$tools/$tool"
  chmod +x "$tools/$tool"
done
# iconv is optional: the gate uses it when present to drop a cut UTF-8 character.
if real=$(command -v iconv); then
  printf '#!/bin/sh\nexec %s "$@"\n' "'$real'" > "$tools/iconv"
  chmod +x "$tools/iconv"
fi

# The stub docker. It logs every call and answers:
#   compose version          -> STUB_COMPOSE_VERSION_RC (default 0)
#   the hooks check run      -> 0
#   compose ... down ...     -> STUB_DOWN_RC (default 0); when STUB_DOWN_FAILS=N,
#                               the first N down calls exit 1 and later ones 0.
#                               A down call made after the gate printed its
#                               interrupt message also logs "down-during-interrupt".
#   compose ... run ...      -> runs the script the gate passed to sh -c, with a
#                               fake npm first on PATH. The fake npm logs each
#                               call to STUB_NPM_LOG, prints the vitest summary
#                               for "npm test", and fails "npm run lint" with
#                               STUB_APP_RC when that is not 0. The gate's own
#                               set -e and gate-step markers do the rest.
stub="$work/docker"
cat > "$stub" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >> "$STUB_DOCKER_LOG"
case " $* " in
  *" compose version "*) exit "${STUB_COMPOSE_VERSION_RC:-0}" ;;
  *"scripts/test-hooks.sh"*) exit 0 ;;
  *" down "*)
    if [ -n "${STUB_GATE_OUT:-}" ] && grep -q -F "interrupted, cleaning up" "$STUB_GATE_OUT" 2>/dev/null; then
      echo "down-during-interrupt" >> "$STUB_DOCKER_LOG"
    fi
    if [ -n "${STUB_DOWN_FAILS:-}" ]; then
      n=$(grep -c -F -- " down " "$STUB_DOCKER_LOG")
      [ "$n" -le "$STUB_DOWN_FAILS" ] && exit 1
      exit 0
    fi
    exit "${STUB_DOWN_RC:-0}"
    ;;
  *" run "*)
    if [ -n "${STUB_STARTED:-}" ]; then
      : > "$STUB_STARTED"
      sleep "${STUB_SLEEP:-0}"
    fi
    script="${@: -1}"
    fakebin=$(mktemp -d "${TMPDIR:-/tmp}/coldspot-stub-npm.XXXXXX")
    cat > "$fakebin/npm" <<'NPM'
#!/bin/bash
printf 'npm %s NO_COLOR=%s\n' "$*" "${NO_COLOR-unset}" >> "${STUB_NPM_LOG:-/dev/null}"
if [ "$*" = "test" ] && [ -n "${STUB_TEST_OUT:-}" ]; then
  cat "$STUB_TEST_OUT"
  exit 1
fi
if [ "$*" = "run test:e2e" ] && [ -n "${STUB_E2E_OUT:-}" ]; then
  cat "$STUB_E2E_OUT"
  exit 1
fi
if [ "$*" = "test" ] && [ "${STUB_NO_SUMMARY:-0}" != "1" ]; then
  # A coloured summary line, as vitest prints it.
  printf '      \033[2m     Tests\033[22m  \033[1m\033[32m3 passed\033[39m\033[22m\033[90m (3)\033[39m\n'
fi
if [ "$*" = "run lint" ] && [ "${STUB_APP_RC:-0}" -ne 0 ]; then
  echo "stub lint failure"
  exit "$STUB_APP_RC"
fi
if [ "$*" = "run test:e2e" ] && [ "${STUB_E2E_RC:-0}" -ne 0 ]; then
  echo "stub e2e failure"
  exit "$STUB_E2E_RC"
fi
exit 0
NPM
    chmod +x "$fakebin/npm"
    PATH="$fakebin:$PATH" bash -c "$script"
    rc=$?
    rm -rf "$fakebin"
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
  local dir="$1" bin="$1/bin" real_mktemp real_ln
  mkdir -p "$bin" "$dir/records" "$dir/tmp"
  cp "$tools"/* "$bin/"
  [ "$2" = "yes" ] && cp "$stub" "$bin/docker"
  if [ "$stub_marker_fail" = "1" ]; then
    # The wrapper makes the gate's marker path a dangling symlink, so creating
    # the marker file fails while the path still does not exist.
    real_mktemp=$(command -v mktemp)
    real_ln=$(command -v ln)
    cat > "$bin/mktemp" <<WRAP
#!/bin/sh
out=\$('$real_mktemp' "\$@") || exit \$?
case " \$* " in *" -d "*) '$real_ln' -s /nonexistent-coldspot/marker "\$out.project" ;; esac
printf '%s\n' "\$out"
WRAP
    chmod +x "$bin/mktemp"
  fi
  log="$dir/docker.log"
  npm_log="$dir/npm.log"
  : > "$log"
  : > "$npm_log"
  (cd "$dir/repo" && unset NO_COLOR && PATH="$bin" TMPDIR="$dir/tmp" STUB_DOCKER_LOG="$log" STUB_NPM_LOG="$npm_log" STUB_GATE_OUT="$dir/gate.out" STUB_APP_RC="$stub_app_rc" STUB_E2E_RC="$stub_e2e_rc" STUB_COMPOSE_VERSION_RC="$stub_compose_rc" STUB_NO_SUMMARY="$stub_no_summary" STUB_TEST_OUT="$stub_test_out" STUB_E2E_OUT="$stub_e2e_out" STUB_DOWN_RC="$stub_down_rc" STUB_DOWN_FAILS="$stub_down_fails" COLDSPOT_GATE_RECORDS="$dir/records" \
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

# expect_npm <case name> <expected npm calls, one per line>: the fake npm's own
# log must equal this exactly. The calls are made by the script the gate passed
# to the container, so a step removed from the gate shows up as a missing line,
# and a step that follows a failure shows up as an extra one.
expect_npm() {
  local actual
  actual=$(cat "$npm_log" 2>/dev/null)
  if [ "$actual" = "$2" ]; then
    pass "$1: the app run called exactly the expected npm commands"
  else
    fail "$1" "npm calls were: $(printf '%s' "$actual" | tr '\n' '|') expected: $(printf '%s' "$2" | tr '\n' '|')"
  fi
}

# expect_down_count <case name> <n>: how many docker down calls the stub logged.
expect_down_count() {
  local n
  n=$(grep -c -F -- " down " "$log")
  [ "$n" = "$2" ] && pass "$1: $2 docker down calls" || fail "$1" "$n docker down calls, expected $2"
}

# expect_down_target <case name>: every docker down call must carry the same
# -p and --project-directory values as the app run call, so a teardown that
# drops or changes either one (and would remove a different project) fails.
expect_down_target() {
  local want got line n=0 bad=0
  want=$(grep -F -- " run --rm -T dev sh -c" "$log" | head -n 1 | sed -n 's/^compose -p \([^ ]*\) --project-directory \([^ ]*\) .*/\1 \2/p')
  if [ -z "$want" ]; then
    fail "$1" "no app run call with -p and --project-directory in the stub log"
    return
  fi
  while IFS= read -r line; do
    n=$((n + 1))
    got=$(printf '%s\n' "$line" | sed -n 's/^compose -p \([^ ]*\) --project-directory \([^ ]*\) .*/\1 \2/p')
    [ "$got" = "$want" ] || bad=$((bad + 1))
  done < <(grep -F -- " down " "$log")
  if [ "$n" -eq 0 ]; then
    fail "$1" "no docker down call to compare with the app run call"
  elif [ "$bad" -eq 0 ]; then
    pass "$1: all $n down calls use the app run call's -p and --project-directory"
  else
    fail "$1" "$bad of $n down calls differ from the app run call's '$want'"
  fi
}

# expect_cleanup_error <case name> <yes|no>: whether the record has cleanupError.
expect_cleanup_error() {
  if jq -e 'has("cleanupError")' "$record" >/dev/null; then
    [ "$2" = "yes" ] && pass "$1: the record has cleanupError" || fail "$1" "the record has a cleanupError"
  else
    [ "$2" = "no" ] && pass "$1: the record has no cleanupError" || fail "$1" "the record has no cleanupError"
  fi
}

# expect_no_leftovers <case name> <case dir>: the gate's TMPDIR, <case dir>/tmp,
# holds no snapshot folder and no .project marker after the run.
expect_no_leftovers() {
  local left
  left=$(ls -A "$2/tmp" 2>/dev/null | tr '\n' ' ')
  [ -z "$left" ] && pass "$1: no snapshot or marker left behind" || fail "$1" "left in the gate's temp folder: $left"
}

npm_all=$'npm ci NO_COLOR=unset\nnpm run typecheck NO_COLOR=unset\nnpm run lint NO_COLOR=unset\nnpm test NO_COLOR=1\nnpm run test:e2e NO_COLOR=unset\nnpm run build NO_COLOR=unset'
npm_to_lint=$'npm ci NO_COLOR=unset\nnpm run typecheck NO_COLOR=unset\nnpm run lint NO_COLOR=unset'
npm_to_e2e=$'npm ci NO_COLOR=unset\nnpm run typecheck NO_COLOR=unset\nnpm run lint NO_COLOR=unset\nnpm test NO_COLOR=1\nnpm run test:e2e NO_COLOR=unset'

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
expect_npm "package.json, passing stub" "$npm_all"
expect_log "package.json, passing stub" "down -v" yes
expect_down_target "package.json, passing stub"
expect_no_leftovers "package.json, passing stub" "$c"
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
expect_npm "package.json, failing stub" "$npm_to_lint"
if app_field evidence | grep -q -F -- "failing tests"; then
  fail "package.json, failing stub" "a lint failure carries a failing tests note"
else
  pass "package.json, failing stub: a lint failure adds no failing tests note"
fi
expect_log "package.json, failing stub" "down -v" yes

# Case 3b: package.json committed, the app run fails at test:e2e. The build step
# must not run, and the evidence names the step.
c="$work/pkg-e2e-fail"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_e2e_rc=1; stub_compose_rc=0; run_gate "$c" yes
stub_e2e_rc=0
expect "package.json, failing e2e" 1 1 "step 'test:e2e'"
expect_npm "package.json, failing e2e" "$npm_to_e2e"
expect_log "package.json, failing e2e" "down -v" yes

# Case 3c: a planted failing vitest run. The evidence names the failed file, the
# failed case and the assertion line, keeps the step name and the tail lines, and
# drops the ANSI codes from the names.
c="$work/vitest-names"
make_repo "$c/repo" package.json
esc=$(printf '\033')
stub_test_out="$c/vitest.out"
mkdir -p "$c"
{
  printf ' %s[31m❯%s[39m src/rules/sum.test.ts %s[2m(3 tests | 1 failed)%s[22m\n' "$esc" "$esc" "$esc" "$esc"
  printf '   %s[31m×%s[39m sum adds both cells %s[2m4ms%s[22m\n' "$esc" "$esc" "$esc" "$esc"
  printf '%s[41m%s[1m FAIL %s[22m%s[49m src/rules/sum.test.ts > sum adds both cells\n' "$esc" "$esc" "$esc" "$esc"
  printf '%s[31mAssertionError: expected 3 to be 4 // Object.is equality%s[39m\n' "$esc" "$esc"
  printf '\n Test Files  1 failed (1)\n'
} > "$stub_test_out"
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_test_out=""
expect "failing vitest" 1 1 "step 'test'"
expect_npm "failing vitest" $'npm ci NO_COLOR=unset\nnpm run typecheck NO_COLOR=unset\nnpm run lint NO_COLOR=unset\nnpm test NO_COLOR=1'
ev=$(app_field evidence)
if printf '%s' "$ev" | grep -q -F -- "Test Files  1 failed (1)"; then
  pass "failing vitest: the tail lines are kept"
else
  fail "failing vitest" "evidence '$ev' lacks the tail lines"
fi
found="${ev#*failing tests: }"
for want in "FAIL  src/rules/sum.test.ts > sum adds both cells" "× sum adds both cells 4ms" "AssertionError: expected 3 to be 4"; do
  if printf '%s' "$found" | grep -q -F -- "$want"; then
    pass "failing vitest: names hold '$want'"
  else
    fail "failing vitest" "names '$found' lack '$want'"
  fi
done
if printf '%s' "$found" | grep -q -F -- "$esc"; then
  fail "failing vitest" "the names still hold an ANSI escape"
else
  pass "failing vitest: no ANSI escape in the names"
fi
[ "$(printf '%s' "$ev" | wc -l | tr -d ' ')" = "0" ] && pass "failing vitest: the evidence is one line" || fail "failing vitest" "the evidence spans several lines"

# Case 3d: a planted failing Playwright run.
c="$work/e2e-names"
make_repo "$c/repo" package.json
stub_e2e_out="$c/pw.out"
mkdir -p "$c"
cat > "$stub_e2e_out" <<'PW'
  ✓  1 [chromium] › e2e/smoke.spec.ts:3:1 › loads (0.4s)
  ✘  2 [chromium] › e2e/ghost.spec.ts:9:1 › shows the ghost (1.2s)


  1) [chromium] › e2e/ghost.spec.ts:9:1 › shows the ghost ─────────────

    Error: expect(locator).toBeVisible() failed

    Locator: getByText('ghost')

  1 failed
    [chromium] › e2e/ghost.spec.ts:9:1 › shows the ghost
  1 passed (2.0s)
PW
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_e2e_out=""
expect "failing e2e names" 1 1 "step 'test:e2e'"
expect_npm "failing e2e names" "$npm_to_e2e"
for want in "failing tests: " "✘  2 [chromium] › e2e/ghost.spec.ts:9:1 › shows the ghost (1.2s)" "1) [chromium] › e2e/ghost.spec.ts:9:1 › shows the ghost" "Error: expect(locator).toBeVisible() failed"; do
  if printf '%s' "$(app_field evidence)" | grep -q -F -- "$want"; then
    pass "failing e2e names: evidence holds '$want'"
  else
    fail "failing e2e names" "evidence '$(app_field evidence)' lacks '$want'"
  fi
done

# Case 3d2: the real vitest 5.1.1 text under NO_COLOR=1 (captured from a throwaway
# file with two failing cases, trimmed to the relevant lines). Two failures in one
# file, so both cases must be named.
c="$work/vitest-real"
make_repo "$c/repo" package.json
stub_test_out="$c/vitest.out"
mkdir -p "$c"
cat > "$stub_test_out" <<'VT'
 RUN  v5.1.1 /app

 ❯ src/probe.test.ts (2 tests | 2 failed) 5ms
   × probe one 4ms
   × probe two 1ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/probe.test.ts > probe one
AssertionError: expected 1 to be 2 // Object.is equality

- Expected
+ Received

- 2
+ 1

 ❯ src/probe.test.ts:2:35

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯

 FAIL  src/probe.test.ts > probe two
AssertionError: expected 'a' to be 'b' // Object.is equality

Expected: "b"
Received: "a"

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯

 Test Files  1 failed (1)
      Tests  2 failed (2)
VT
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_test_out=""
expect "real vitest text" 1 1 "step 'test'"
for want in "× probe one 4ms" "× probe two 1ms" "FAIL  src/probe.test.ts > probe one" "FAIL  src/probe.test.ts > probe two" "AssertionError: expected 1 to be 2" "AssertionError: expected 'a' to be 'b'"; do
  if printf '%s' "$(app_field evidence)" | grep -q -F -- "$want"; then
    pass "real vitest text: evidence holds '$want'"
  else
    fail "real vitest text" "evidence '$(app_field evidence)' lacks '$want'"
  fi
done

# Case 3d3: the real Playwright 1.64.1 text (captured from a throwaway spec with
# one failing case, trimmed to the relevant lines). The list reporter prints a
# cross line, the numbered header and its Error line.
c="$work/e2e-real"
make_repo "$c/repo" package.json
stub_e2e_out="$c/pw.out"
mkdir -p "$c"
cat > "$stub_e2e_out" <<'PW'
Running 1 test using 1 worker

  ✘  1 [chromium] › e2e/probe.spec.ts:2:1 › probe e2e (3ms)


  1) [chromium] › e2e/probe.spec.ts:2:1 › probe e2e ───────────────────

    Error: expect(received).toBe(expected) // Object.is equality

    Expected: 2
    Received: 1

  1 failed
    [chromium] › e2e/probe.spec.ts:2:1 › probe e2e ───────────────────
PW
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_e2e_out=""
expect "real e2e text" 1 1 "step 'test:e2e'"
for want in "✘  1 [chromium] › e2e/probe.spec.ts:2:1 › probe e2e (3ms)" "1) [chromium] › e2e/probe.spec.ts:2:1 › probe e2e" "Error: expect(received).toBe(expected)"; do
  if printf '%s' "$(app_field evidence)" | grep -q -F -- "$want"; then
    pass "real e2e text: evidence holds '$want'"
  else
    fail "real e2e text" "evidence '$(app_field evidence)' lacks '$want'"
  fi
done

# Case 3e: more than 20 failures. The evidence keeps 20 and says how many more.
c="$work/vitest-cap"
make_repo "$c/repo" package.json
stub_test_out="$c/vitest.out"
mkdir -p "$c"
i=1
: > "$stub_test_out"
while [ "$i" -le 25 ]; do
  printf ' FAIL  src/a.test.ts > case %s\nError: boom %s\n' "$i" "$i" >> "$stub_test_out"
  i=$((i + 1))
done
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_test_out=""
expect "failing vitest, many" 1 1 "(30 more)"

# Case 3f: one FAIL line over 1 MB followed by nine short lines. The names text
# is bounded, so the gate still writes exactly one record and exits 1 (an
# unbounded text broke jq --arg with "Argument list too long" and no record).
c="$work/vitest-huge-line"
make_repo "$c/repo" package.json
stub_test_out="$c/vitest.out"
mkdir -p "$c"
{
  awk 'BEGIN { printf " FAIL  src/big.test.ts > "; for (i = 0; i < 110000; i++) printf "xxxxxxxxxx"; printf "\n" }'
  i=1
  while [ "$i" -le 9 ]; do
    printf 'tail line %s\n' "$i"
    i=$((i + 1))
  done
} > "$stub_test_out"
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_test_out=""
expect "huge FAIL line" 1 1 "step 'test'"
n=$(ls "$c/records"/*.json 2>/dev/null | wc -l | tr -d ' ')
[ "$n" = "1" ] && pass "huge FAIL line: exactly one record" || fail "huge FAIL line" "$n records written"
ev=$(app_field evidence)
case "$ev" in
  *"failing tests: FAIL  src/big.test.ts > xxx"*"xxx..."*) pass "huge FAIL line: the kept line ends with the truncation marker" ;;
  *) fail "huge FAIL line" "evidence lacks the line truncation marker" ;;
esac
# Bound: 4000 for the names, the tail of 8 short lines, the step text and slack.
[ "${#ev}" -lt 4600 ] && pass "huge FAIL line: evidence is ${#ev} characters, under 4600" || fail "huge FAIL line" "evidence is ${#ev} characters"

# Case 3g: one line just over the per-line limit (300 bytes) is cut and marked;
# one at the limit is kept whole.
c="$work/vitest-long-line"
make_repo "$c/repo" package.json
stub_test_out="$c/vitest.out"
mkdir -p "$c"
{
  awk 'BEGIN { printf " FAIL  a > "; for (i = 0; i < 30; i++) printf "0123456789"; printf "\n" }'
  awk 'BEGIN { printf " FAIL  b > "; for (i = 0; i < 28; i++) printf "0123456789"; printf "\n" }'
} > "$stub_test_out"
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_test_out=""
expect "long FAIL line" 1 1 "step 'test'"
ev=$(app_field evidence)
found="${ev#*failing tests: }"
first="${found%% | *}"
second="${found#* | }"
[ "${#first}" = "303" ] && [ "${first%...}" != "$first" ] && pass "long FAIL line: the long line is cut to 300 and marked" || fail "long FAIL line" "first name has ${#first} characters: $first"
[ "${#second}" = "290" ] && [ "${second%...}" = "$second" ] && pass "long FAIL line: a line under the limit is kept whole" || fail "long FAIL line" "second name has ${#second} characters"

# Case 3h: twenty names of 290 bytes pass 4000 bytes in all, so the whole text
# is cut and ends with the "(truncated)" marker.
c="$work/vitest-total-cap"
make_repo "$c/repo" package.json
stub_test_out="$c/vitest.out"
mkdir -p "$c"
i=1
: > "$stub_test_out"
while [ "$i" -le 20 ]; do
  awk -v i="$i" 'BEGIN { printf " FAIL  c%02d > ", i; for (j = 0; j < 27; j++) printf "0123456789"; printf "\n" }' >> "$stub_test_out"
  i=$((i + 1))
done
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
stub_test_out=""
expect "total names cap" 1 1 "(truncated)"
ev=$(app_field evidence)
found="${ev#*failing tests: }"
[ "${#found}" -le 4012 ] && pass "total names cap: names are ${#found} characters, at most 4012" || fail "total names cap" "names are ${#found} characters"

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
expect_npm "src/ alone, passing stub" "$npm_all"

# Case 6a: the only app file is src/café.ts. git ls-files quotes a non-ASCII
# path ("src/caf\303\251.ts") unless it is NUL-separated, so the gate must not
# read the quoted listing. core.quotePath is set in the fixture so the
# precondition holds whatever the user's global git config says.
c="$work/src-nonascii"
make_repo "$c/repo" "src/café.ts"
git -C "$c/repo" config core.quotePath true
case "$(git -C "$c/repo" ls-files)" in
  *'"src/caf'*) pass "src/café.ts alone: plain git ls-files quotes the path" ;;
  *) fail "src/café.ts alone" "the fixture precondition failed: plain git ls-files did not quote the path" ;;
esac
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
expect "src/café.ts alone, passing stub" 0 0 "Tests  3 passed (3)"
expect_log "src/café.ts alone, passing stub" "run --rm -T dev sh -c" yes
expect_npm "src/café.ts alone, passing stub" "$npm_all"

# Case 6b: the project marker cannot be created. The app check fails before
# Compose starts, with the reason as evidence, and docker is never asked to run
# or to remove a project.
c="$work/marker-fails"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; stub_marker_fail=1; run_gate "$c" yes
stub_marker_fail=0
expect "marker cannot be created" 1 1 "cannot create the project marker"
expect_log "marker cannot be created" "run --rm -T dev sh -c" no
expect_log "marker cannot be created" "-p coldspot-gate-" no
expect_down_count "marker cannot be created" 0
expect_no_leftovers "marker cannot be created" "$c"

# Case 7: every step exits 0 but vitest prints no summary line. The run still
# passes, and the evidence says the summary was not found.
c="$work/no-summary"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; stub_no_summary=1; run_gate "$c" yes
expect "no vitest summary line" 0 0 "vitest summary not found"
stub_no_summary=0

# Case 8: docker compose down fails on every attempt after a passing run. The
# app check fails with the cleanup message as evidence, and the gate exits 1.
# The marker is kept, so the EXIT cleanup retries once: three down calls in all.
c="$work/down-fails"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; stub_down_rc=1; run_gate "$c" yes
expect "cleanup fails after a pass" 1 1 "cleanup failed"
expect_down_count "cleanup fails after a pass" 3
expect_down_target "cleanup fails after a pass"
expect_cleanup_error "cleanup fails after a pass" yes
expect_no_leftovers "cleanup fails after a pass" "$c"
stub_down_rc=0

# Case 8b: the first teardown fails and the retry succeeds. The app check still
# fails (the first teardown did not remove the project) and the evidence says
# why, but the retry in the EXIT cleanup runs: two down calls, and the record
# has no cleanupError because the retry worked.
c="$work/down-retry"
make_repo "$c/repo" package.json
stub_app_rc=0; stub_compose_rc=0; stub_down_fails=1; run_gate "$c" yes
expect "teardown fails once, retry succeeds" 1 1 "cleanup failed"
expect_down_count "teardown fails once, retry succeeds" 2
expect_down_target "teardown fails once, retry succeeds"
expect_cleanup_error "teardown fails once, retry succeeds" no
expect_no_leftovers "teardown fails once, retry succeeds" "$c"
stub_down_fails=""

# Case 8c: only package.json.bak is committed. It is not the root package.json,
# so the app check takes the no app code path.
c="$work/pkg-bak"
make_repo "$c/repo" package.json.bak
stub_app_rc=0; stub_compose_rc=0; run_gate "$c" yes
expect "package.json.bak only" 0 0 "no app code yet"
expect_log "package.json.bak only" "-p coldspot-gate-" no

# Case 9: the gate gets TERM while the app run is in progress. It cleans up,
# writes one record marked interrupted and exits 143. The stub signals when the
# run starts and then sleeps, so the signal arrives mid-run. Bash runs the trap
# when the command substitution returns, and by then the app check has made its
# ordinary teardown. To prove the interrupt path does a teardown of its own, the
# first down call fails (STUB_DOWN_FAILS=1), so the marker stays; the stub logs
# "down-during-interrupt" for a down call made after the gate printed its
# interrupt message.
c="$work/interrupted"
make_repo "$c/repo" package.json
mkdir -p "$c/bin" "$c/records"
cp "$tools"/* "$c/bin/"
cp "$stub" "$c/bin/docker"
log="$c/docker.log"
npm_log="$c/npm.log"
: > "$log"
: > "$npm_log"
started="$c/started"
(cd "$c/repo" && unset NO_COLOR && PATH="$c/bin" STUB_DOCKER_LOG="$log" STUB_NPM_LOG="$npm_log" STUB_GATE_OUT="$c/gate.out" STUB_DOWN_FAILS=1 STUB_STARTED="$started" STUB_SLEEP=3 COLDSPOT_GATE_RECORDS="$c/records" \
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
  record_count=$(ls "$c/records"/*.json 2>/dev/null | wc -l | tr -d ' ')
  [ "$record_count" = "1" ] && pass "interrupted: exactly one record" || fail "interrupted" "$record_count records, expected 1"
  expect_log "interrupted" "down-during-interrupt" yes
  expect_down_count "interrupted" 2
  expect_down_target "interrupted"
else
  kill "$gate_pid" 2>/dev/null # status-ok: the run never started, so there is nothing to clean up
  wait "$gate_pid" 2>/dev/null
  fail "interrupted" "the stub never started the app run"
fi

echo "gate.test: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
