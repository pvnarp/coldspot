#!/bin/bash
# Feeds sample hook payloads to the four hook scripts and checks each exit code.
# Run it in the dev container: docker compose run --rm dev bash scripts/test-hooks.sh
# Needs only bash. It runs no docker command and no git command.
# Limit: it checks the scripts' exit codes on sample payloads, not the Kiro hook runner.
set -u

root=$(cd "$(dirname "$0")/.." && pwd)
hooks="$root/.kiro/hooks/scripts"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/coldspot-hooks.XXXXXX") || { echo "cannot make a temp folder" >&2; exit 2; }
trap 'rm -rf "$tmp"' EXIT

passed=0
failed=0

# check <name> <expected exit code> <actual exit code>
check() {
  if [ "$3" -eq "$2" ]; then
    passed=$((passed + 1)); echo "PASS $1"
  else
    failed=$((failed + 1)); echo "FAIL $1 (expected exit $2, got $3)"
  fi
}

# Build a shell tool event for a command, escaping backslashes and quotes.
payload() {
  local c="${1//\\/\\\\}"
  c="${c//\"/\\\"}"
  printf '{"hook_event_name":"preToolUse","tool_name":"shell","tool_input":{"command":"%s"}}' "$c"
}

# guard <name> <expected exit code> <command text>
guard() {
  local rc
  payload "$3" | bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $1" "$2" "$rc"
}

em=$(printf '\342\200\224')

guard "container command with a pipe is allowed" 0 'docker compose run --rm dev npm test | tail -n 5'
guard "plain git status is allowed" 0 'git status'
guard "VAR=value prefix is blocked" 2 'FOO=1 node x'
guard "quoted VAR=value prefix is blocked" 2 'FOO="a b" node x'
guard "env prefix is blocked" 2 'env node'
guard "env with an assignment is blocked" 2 'env FOO=1 node x'
guard "absolute path is blocked" 2 '/usr/bin/node x'
guard "bash -c is blocked" 2 'bash -c "node x"'
guard "sh -c is blocked" 2 "sh -c 'node x'"
guard "host tool after && is blocked" 2 'ls && grep foo bar'
guard "echo of git commit is allowed" 0 'echo "git commit"'
guard "git commit with Co-authored-by is blocked" 2 'git commit -m "Add x (IAC-1)" -m "Co-authored-by: A <a@b.c>"'
guard "git commit with Generated with is blocked" 2 'git commit -m "Add x (IAC-1)" -m "Generated with a tool"'
guard "git commit with an em dash is blocked" 2 "git commit -m \"Add x $em y (IAC-1)\""
guard "clean git commit is allowed" 0 'git commit -m "Add x (IAC-1)"'
guard "commit check still applies after a container command" 2 'docker compose run --rm dev echo hi; git commit -m "Co-authored-by: A"'
guard "host command chained after a container command is blocked" 2 'docker compose run --rm dev true; node -v'
guard "host command after && and a container command is blocked" 2 'docker compose run --rm dev true && grep x y'
guard "pipe inside quotes in a container command is allowed" 0 'docker compose run --rm dev sh -c "npm test | grep foo"'
guard "semicolon inside a commit message is one commit and allowed" 0 'git commit -m "a; b"'
guard "semicolon inside a commit message with a trailer is blocked" 2 'git commit -m "a; b" -m "Co-authored-by: A"'
guard "semicolon inside quotes does not hide a host command after it" 2 'echo "a; b"; node -v'

# block-main: a fake git folder with a HEAD file.
head_case() {
  local name="$1" want="$2" content="$3" d rc
  d=$(mktemp -d "$tmp/git.XXXXXX")
  printf '%s\n' "$content" > "$d/HEAD"
  echo '{}' | COLDSPOT_GIT_DIR="$d" bash "$hooks/block-main.sh" >/dev/null 2>&1
  rc=$?
  check "block-main: $name" "$want" "$rc"
}

head_case "main is blocked" 1 "ref: refs/heads/main"
head_case "detached head is blocked" 1 "0123456789abcdef0123456789abcdef01234567"
head_case "feature branch is allowed" 0 "ref: refs/heads/iac-514-engine-wrapper"

# engine-tests: a project with package.json and an engine file but no test files.
proj="$tmp/proj"
mkdir -p "$proj/src/engine"
echo '{}' > "$proj/package.json"
echo 'export {}' > "$proj/src/engine/a.ts"
out=$(cd "$proj" && echo '{"tool_input":{"path":"src/engine/a.ts"}}' | bash "$hooks/engine-tests.sh" 2>&1)
rc=$?
check "engine-tests: passes with no engine test files" 0 "$rc"
case "$out" in
  *"no engine test files"*) check "engine-tests: says it skipped" 0 0 ;;
  *) check "engine-tests: says it skipped" 0 1 ;;
esac
(cd "$proj" && echo '{"tool_input":{"path":"README.md"}}' | bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: ignores a write outside src/engine" 0 "$?"

# check-app: no package.json means nothing to check.
empty="$tmp/empty"
mkdir -p "$empty"
(cd "$empty" && echo '{}' | bash "$hooks/check-app.sh" >/dev/null 2>&1)
check "check-app: skips when there is no package.json" 0 "$?"

echo "test-hooks: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
