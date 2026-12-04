#!/bin/bash
# Project gate for the Coldspot repo. Usage: bash local-ci/gate.sh quick
#
# Runs the checks on the committed HEAD (a snapshot made with git archive, so
# ignored and untracked files never count) and writes exactly one JSON record
# per run, pass or fail. A dirty tree, a bad argument or a missing HEAD is
# refused with exit 2 and no record. Exit 0 means every check passed. An
# interrupt (INT or TERM) cleans up, writes a record marked interrupted and
# exits 130 or 143.
#
# Needs bash, git, grep, tar, awk and jq, plus Docker with Compose for the hooks
# and app checks.
set -u

owner_email='36963345+pvnarp@users.noreply.github.com'

mode="${1:-}"
if [ "$mode" != "quick" ] || [ $# -ne 1 ]; then
  echo "usage: bash local-ci/gate.sh quick" >&2
  exit 2
fi

top=$(git rev-parse --show-toplevel) || { echo "gate: not inside a git repository" >&2; exit 2; }
cd "$top" || exit 2
commit=$(git rev-parse --verify 'HEAD^{commit}') || { echo "gate: no commit at HEAD" >&2; exit 2; }
tree=$(git rev-parse --verify 'HEAD^{tree}') || { echo "gate: no tree at HEAD" >&2; exit 2; }

if [ -n "$(git status --porcelain --untracked-files=all)" ]; then
  echo "gate: refused, the working tree is not clean. Commit or stash first; the gate runs on the committed HEAD." >&2
  exit 2
fi

# From here the run is accepted: it must end in exactly one record, so the
# state the handlers and the cleanup read is set first, then the handlers are
# installed, and only then are the records folder and the snapshot made.
records="${COLDSPOT_GATE_RECORDS:-$HOME/.cache/coldspot-gate/records}"
results='[]'
status=0
startMs=$(( $(date +%s) * 1000 ))
snapok=1
snap=""
cleanup_error=""

# The app check runs in a command substitution, so the project name is set here
# and a marker file ($snap.project, set once the snapshot folder exists) tells
# the cleanup that a Compose project was started.
project="coldspot-gate-$$-$(date +%s)"
marker=""

# remove_project: removes the app check's containers, volumes and built image.
# It makes one attempt. The marker stays until docker compose down succeeds, so
# a later call retries. When down fails it prints a message and returns 1, so
# the caller can put the message in the output and the record.
remove_project() {
  local down_rc
  [ -e "$marker" ] || return 0
  docker compose -p "$project" --project-directory "$snap" down -v --rmi local --remove-orphans >/dev/null 2>&1
  down_rc=$?
  if [ "$down_rc" -ne 0 ]; then
    echo "cleanup failed: docker compose down -v exited $down_rc, so project $project may still hold a volume or image"
    return 1
  fi
  rm -f "$marker"
  return 0
}

# cleanup: removes the Compose project, retrying once when the first teardown
# fails, and only then deletes the snapshot (down needs it as the project
# directory). The marker file is removed at the end either way. It runs once:
# after the snapshot is gone it does nothing. The normal path calls it before
# the record is written, so cleanup_error is final when the record is made.
cleanup() {
  local msg
  [ -n "$snap" ] && [ -d "$snap" ] || return 0
  msg=$(remove_project) || {
    msg=$(remove_project) || { cleanup_error="$msg"; echo "gate: $msg" >&2; }
  }
  rm -rf "$snap"
  [ -z "$marker" ] || rm -f "$marker"
}

# write_record <exit code> <interrupted: true|false>: writes the one JSON record
# of this run and sets record_path. Returns 1 when it cannot write.
write_record() {
  local endMs stamp
  mkdir -p "$records" || return 1
  endMs=$(( $(date +%s) * 1000 ))
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  record_path="$records/$stamp-${commit:0:8}-quick-$$.json"
  jq -n --arg tool "gate.sh" --arg commit "$commit" --arg tree "$tree" \
    --argjson exitCode "$1" --argjson interrupted "$2" --arg cleanupError "$cleanup_error" \
    --argjson startMs "$startMs" --argjson endMs "$endMs" --argjson checks "$results" \
    '{tool: $tool, args: ["quick"], commit: $commit, tree: $tree, startMs: $startMs, endMs: $endMs, exitCode: $exitCode, interrupted: $interrupted, checks: $checks}
      + (if $cleanupError == "" then {} else {cleanupError: $cleanupError} end)' \
    > "$record_path.tmp" && mv "$record_path.tmp" "$record_path"
}

# On INT or TERM: clean up, write a record marked interrupted (with the checks
# finished so far) and exit with the signal's conventional code. Bash runs the
# trap once the command it is waiting on has returned.
interrupted() {
  trap '' INT TERM
  echo "gate: interrupted, cleaning up" >&2
  cleanup
  if write_record "$1" true; then
    echo "gate quick: interrupted, record $record_path" >&2
  else
    echo "gate: could not write the record" >&2
  fi
  exit "$1"
}
# The handlers are installed before the records folder and the snapshot are
# made, so a signal at any point of an accepted run still ends in one record.
# They are disarmed just before the final cleanup and the normal record.
trap cleanup EXIT
trap 'interrupted 130' INT
trap 'interrupted 143' TERM

mkdir -p "$records" || { echo "gate: cannot create $records" >&2; exit 2; }
snap=$(mktemp -d "${TMPDIR:-/tmp}/coldspot-gate.XXXXXX") || { snap=""; echo "gate: cannot make a temp folder" >&2; exit 2; }
marker="$snap.project"

git archive HEAD | tar -x -C "$snap" || snapok=0

# record_check <name> <rc> <evidence>
record_check() {
  results=$(jq -c --arg n "$1" --argjson rc "$2" --arg ev "$3" \
    '. + [{name: $n, exitCode: $rc} + (if $ev == "" then {} else {evidence: $ev} end)]' <<<"$results") || status=1
  [ "$2" -eq 0 ] || status=1
}

check_dashes() {
  local em en hits
  em=$(printf '\342\200\224')
  en=$(printf '\342\200\223')
  [ "$snapok" -eq 1 ] || { echo "snapshot of HEAD failed"; return 1; }
  # grep exits 1 for no match, which is the pass case, so its status is not read;
  # an empty hits list is the pass condition.
  hits=$(cd "$snap" && grep -r -I -l -F -e "$em" -e "$en" . | sed 's|^\./||' | sort)
  if [ -n "$hits" ]; then
    echo "em or en dash in: $(printf '%s' "$hits" | tr '\n' ' ')"
    return 1
  fi
  return 0
}

check_secrets() {
  local hits names
  [ "$snapok" -eq 1 ] || { echo "snapshot of HEAD failed"; return 1; }
  # Content: private key headers and common API key shapes (binary files too).
  # The patterns are regexes that do not match their own text.
  hits=$(cd "$snap" && grep -r -a -l -E \
    -e 'BEGIN [A-Z ]*PRIVATE KEY' \
    -e 'AKIA[0-9A-Z]{16}' \
    -e 'ghp_[A-Za-z0-9]{36}' \
    -e 'github_pat_[A-Za-z0-9_]{22,}' \
    -e 'sk-[A-Za-z0-9_-]{32,}' \
    -e 'AIza[0-9A-Za-z_-]{35}' \
    -e 'xox[baprs]-[0-9A-Za-z-]{10,}' \
    . | sed 's|^\./||' | sort)
  # Names: .env files (not .env.example) and key or certificate containers.
  names=$(git ls-files | grep -E '(^|/)\.env($|\.)|\.(pem|key|p12|pfx|jks|keystore)$' | grep -v -E '(^|/)\.env\.example$')
  if [ -n "$hits" ] || [ -n "$names" ]; then
    echo "secret-like content in: $(printf '%s' "$hits" | tr '\n' ' ') ; secret-like file names: $(printf '%s' "$names" | tr '\n' ' ')"
    return 1
  fi
  return 0
}

# Every commit reachable from HEAD is authored by the owner and passes the
# repo's own commit-msg hook (no tool trailers, no dashes).
check_commits() {
  local sha bad="" msg
  [ "$snapok" -eq 1 ] || { echo "snapshot of HEAD failed"; return 1; }
  msg=$(mktemp "${TMPDIR:-/tmp}/coldspot-msg.XXXXXX") || { echo "cannot make a temp file"; return 1; }
  for sha in $(git rev-list HEAD); do
    if [ "$(git log -1 --format=%ae "$sha")" != "$owner_email" ]; then
      bad="$bad ${sha:0:8}(author)"
    fi
    git log -1 --format=%B "$sha" > "$msg"
    if ! bash "$snap/.githooks/commit-msg" "$msg" 2>/dev/null; then # status-ok: the exit code alone decides
      bad="$bad ${sha:0:8}(message)"
    fi
  done
  rm -f "$msg"
  if [ -n "$bad" ]; then
    echo "commits that break the identity or message rules:$bad"
    return 1
  fi
  return 0
}

# The contest disqualifies an entry whose .kiro folder is ignored.
check_kiro() {
  local ignored rc
  # check-ignore exits 0 when a path is ignored, 1 when none is, and 128 on error.
  ignored=$(git check-ignore --no-index .kiro .kiro/steering/product.md .kiro/specs/x/requirements.md)
  rc=$?
  case "$rc" in
    1) return 0 ;;
    0) echo ".gitignore ignores: $(printf '%s' "$ignored" | tr '\n' ' ')"; return 1 ;;
    *) echo "git check-ignore failed with exit $rc"; return 1 ;;
  esac
}

# failing_test_names <step: test|test:e2e> <app output>: prints the names of the
# failing tests on one line, joined by " | ", or nothing when none are found.
# Only the output of the last gate-step is read (set -e stops at the first
# failure, so that is the failed step). ANSI escapes are stripped first.
# For "test" (vitest) it keeps lines that start with "FAIL " and the case lines
# that start with a cross; for "test:e2e" (Playwright) the lines that start with
# a cross and the numbered "1) [chromium]" headers. After a FAIL line or a
# numbered header it also keeps the next non-empty line when it holds "Error" or
# "expected". Repeats are dropped. At most 20 lines are kept, then "(N more)".
# The text is bounded: each kept line is cut to 300 bytes and ends with "..."
# when cut, and the whole text is cut to 4000 bytes and ends with " (truncated)".
# awk and sed run with LC_ALL=C so the cuts count bytes on GNU awk, mawk and
# BSD awk alike. A cut can leave half of a UTF-8 character, so the result goes
# through iconv -c, which drops invalid bytes. Without iconv the half character
# stays, and jq turns it into U+FFFD instead of failing.
failing_test_names() {
  local esc
  esc=$(printf '\033')
  {
    printf '%s\n' "$2" | LC_ALL=C sed "s/${esc}\[[0-9;]*[A-Za-z]//g" | LC_ALL=C awk -v step="$1" -v max=20 -v linemax=300 -v totalmax=4000 '
    function add(s) {
      if (length(s) > linemax) s = substr(s, 1, linemax) "..."
      if (!(s in seen)) { seen[s] = 1; names[++n] = s }
    }
    BEGIN { n = 0; want = 0 }
    /^gate-step: / { n = 0; want = 0; delete seen; next }
    {
      line = $0
      sub(/^[ \t]+/, "", line)
      sub(/[ \t\r]+$/, "", line)
    }
    line == "" { next }
    step == "test" && line ~ /^FAIL / { add(line); want = 1; next }
    step == "test" && line ~ /^(×|✗|✘) / { add(line); want = 0; next }
    step == "test:e2e" && line ~ /^✘/ { add(line); want = 0; next }
    step == "test:e2e" && line ~ /^[0-9]+\) \[/ { add(line); want = 1; next }
    want { if (line ~ /(Error|expected)/) add(line); want = 0 }
    END {
      out = ""
      for (i = 1; i <= n && i <= max; i++) out = out (i > 1 ? " | " : "") names[i]
      if (n > max) out = out " | (" (n - max) " more)"
      if (length(out) > totalmax) out = substr(out, 1, totalmax) " (truncated)"
      if (out != "") print out
    }'
  } | if command -v iconv >/dev/null 2>&1; then iconv -c -f UTF-8 -t UTF-8 2>/dev/null || true; else cat; fi
}

# The app checks. While the repo holds no package.json or src/ the check
# passes. Otherwise it runs npm ci, typecheck, lint, tests, the Playwright smoke
# test (test:e2e) and build inside the dev
# container on the git archive snapshot, under a fresh Compose project name,
# so the node_modules volume is new and every run installs from the lockfile.
# The project's containers, volumes and built image are removed afterwards.
# It fails when Docker or Compose is missing: a gate must not pass on code it
# never ran.
check_app() {
  local code out rc step summary esc down_note down_failed=0 names
  # NUL-separated output is never quoted, so a path such as src/café.ts is seen
  # as it is (plain git ls-files quotes non-ASCII paths and hides the src/ prefix).
  code=$(git ls-files -z | tr '\0' '\n' | grep -E '^(package\.json$|src/)')
  if [ -z "$code" ]; then
    echo "no app code yet"
    return 0
  fi
  [ "$snapok" -eq 1 ] || { echo "snapshot of HEAD failed"; return 1; }
  if ! command -v docker >/dev/null 2>&1; then
    echo "docker not found, so the app checks did not run"
    return 1
  fi
  if ! docker compose version >/dev/null 2>&1; then
    echo "docker compose not available, so the app checks did not run"
    return 1
  fi
  # Without the marker no teardown would ever run, so Compose is not started
  # when it cannot be created.
  if ! : > "$marker" 2>/dev/null; then
    echo "cannot create the project marker $marker, so the app checks did not run and no Compose project was started"
    return 1
  fi
  # Each step prints a marker first, so a failure names the step that broke.
  out=$(docker compose -p "$project" --project-directory "$snap" run --rm -T dev sh -c '
    set -e
    echo "gate-step: npm ci"; npm ci
    echo "gate-step: typecheck"; npm run typecheck
    echo "gate-step: lint"; npm run lint
    echo "gate-step: test"; NO_COLOR=1 npm test
    echo "gate-step: test:e2e"; npm run test:e2e
    echo "gate-step: build"; npm run build
  ' 2>&1)
  rc=$?
  # A failed teardown fails the app check, with the cleanup message as evidence.
  # The marker stays, so the EXIT cleanup retries before the snapshot is deleted.
  down_note=$(remove_project) || { down_failed=1; down_note=" ; $down_note"; }
  if [ "$rc" -ne 0 ]; then
    step=$(printf '%s\n' "$out" | grep '^gate-step: ' | tail -n 1 | sed 's/^gate-step: //')
    names=""
    case "$step" in
      test|test:e2e)
        names=$(failing_test_names "$step" "$out")
        names=" ; failing tests: ${names:-none found in the output}"
        ;;
    esac
    echo "app checks failed at step '${step:-container start}' (exit $rc): $(printf '%s' "$out" | tail -n 8 | tr '\n' ' ')$names$down_note"
    return 1
  fi
  if [ "$down_failed" -eq 1 ]; then
    echo "the app steps passed, but the project was not removed$down_note"
    return 1
  fi
  # vitest can colour its summary even without a terminal, and NO_COLOR is not
  # always honoured, so strip ANSI escape sequences before matching.
  esc=$(printf '\033')
  summary=$(printf '%s\n' "$out" | sed "s/${esc}\[[0-9;]*[A-Za-z]//g" | grep -E '^ *Tests +[0-9]' | tail -n 1 | sed 's/^ *//')
  # The step exit codes decide pass or fail. The summary line is evidence only.
  echo "npm ci, typecheck, lint, test, test:e2e and build passed. vitest: ${summary:-vitest summary not found}"
  return 0
}

# The hook scripts' own tests, run in the dev container. The tree is clean here
# (checked above), so the working tree equals HEAD.
check_hooks() {
  local out rc
  out=$(cd "$top" && docker compose run --rm -T dev bash scripts/test-hooks.sh 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "hook tests failed (exit $rc): $(printf '%s' "$out" | tail -n 6 | tr '\n' ' ')"
    return 1
  fi
  return 0
}

for c in dashes:check_dashes secrets:check_secrets commits:check_commits kiro:check_kiro hooks:check_hooks app:check_app; do
  name="${c%%:*}"; fn="${c#*:}"
  ev=$("$fn"); rc=$?
  record_check "$name" "$rc" "$ev"
  if [ "$rc" -eq 0 ]; then echo "PASS $name${ev:+ ($ev)}"; else echo "FAIL $name: $ev"; fi
done

# Disarm the signal handlers: the run is over, and a late signal must not write
# a second record. Finish the cleanup, retry included, before the record is
# written, so the record shows cleanupError when the retry also failed.
trap '' INT TERM
cleanup
write_record "$status" false || { echo "gate: could not write the record" >&2; exit 2; }
echo "gate quick: exit $status, record $record_path"
exit "$status"
