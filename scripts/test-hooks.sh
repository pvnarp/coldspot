#!/bin/bash
# Feeds sample hook payloads to the four hook scripts and checks each exit code.
# Run it in the dev container: docker compose run --rm dev bash scripts/test-hooks.sh
# Needs only bash. It runs no docker command and no git command.
# Limit: it checks the scripts' exit codes on sample payloads, not the Kiro hook runner.
# The tests run on the container's bash, not macOS bash 3.2.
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

# A folder that holds only bash and tr. With PATH set to it, guard-shell.sh
# finds no jq and uses its bash fallback parser.
fallback_bin="$tmp/fallback-bin"
mkdir -p "$fallback_bin"
ln -s "$(command -v bash)" "$fallback_bin/bash"
ln -s "$(command -v tr)" "$fallback_bin/tr"

# guard_raw <name> <expected exit code> <raw hook input>
# Runs the guard twice: once with the normal PATH (jq when it exists) and once
# with PATH set to the fallback folder.
guard_raw() {
  local rc
  printf '%s' "$3" | bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $1 (normal PATH)" "$2" "$rc"
  printf '%s' "$3" | PATH="$fallback_bin" "$fallback_bin/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $1 (bash fallback)" "$2" "$rc"
}

# guard <name> <expected exit code> <command text>
guard() {
  guard_raw "$1" "$2" "$(payload "$3")"
}

em=$(printf '\342\200\224')

guard "container command with a pipe into a host command is blocked" 2 'docker compose run --rm dev npm test | tail -n 5'
guard "plain git status is blocked" 2 'git status'
guard "VAR=value prefix is blocked" 2 'FOO=1 node x'
guard "quoted VAR=value prefix is blocked" 2 'FOO="a b" node x'
guard "env prefix is blocked" 2 'env node'
guard "env with an assignment is blocked" 2 'env FOO=1 node x'
guard "absolute path is blocked" 2 '/usr/bin/node x'
guard "bash -c is blocked" 2 'bash -c "node x"'
guard "sh -c is blocked" 2 "sh -c 'node x'"
guard "host tool after && is blocked" 2 'ls && grep foo bar'
guard "echo of git commit is blocked" 2 'echo "git commit"'
guard "git commit with Co-authored-by is blocked" 2 'git commit -m "Add x (IAC-1)" -m "Co-authored-by: A <a@b.c>"'
guard "git commit with Generated with is blocked" 2 'git commit -m "Add x (IAC-1)" -m "Generated with a tool"'
guard "git commit with an em dash is blocked" 2 "git commit -m \"Add x $em y (IAC-1)\""
guard "clean git commit is blocked" 2 'git commit -m "Add x (IAC-1)"'
guard "commit check still applies after a container command" 2 'docker compose run --rm dev echo hi; git commit -m "Co-authored-by: A"'
guard "host command chained after a container command is blocked" 2 'docker compose run --rm dev true; node -v'
guard "host command after && and a container command is blocked" 2 'docker compose run --rm dev true && grep x y'
guard "pipe inside quotes in a container command is allowed" 0 'docker compose run --rm dev sh -c "npm test | grep foo"'
guard "semicolon inside a commit message is one host commit and blocked" 2 'git commit -m "a; b"'
guard "semicolon inside a commit message with a trailer is blocked" 2 'git commit -m "a; b" -m "Co-authored-by: A"'
guard "semicolon inside quotes does not hide a host command after it" 2 'echo "a; b"; node -v'

# Leading words and wrappers.
guard "backslash before the command is blocked" 2 '\node -v'
guard "command wrapper is blocked" 2 'command node -v'
guard "exec wrapper is blocked" 2 'exec node -v'
guard "time wrapper is blocked" 2 'time node -v'
guard "nice with -n is blocked" 2 'nice -n 5 node x'
guard "timeout with a duration is blocked" 2 'timeout 5 node x'
guard "nohup wrapper is blocked" 2 'nohup node x'
guard "sudo wrapper is blocked" 2 'sudo node x'
guard "env -u is blocked" 2 'env -u FOO node -v'
guard "xargs wrapper is blocked" 2 'xargs grep foo'
guard "xargs after a pipe is blocked" 2 'find . -name "*.md" | xargs grep foo'
guard "find -exec is blocked" 2 'find . -exec sed -i s/a/b/ {} +'
guard "for loop body is blocked" 2 'for f in *.md; do grep x "$f"; done'
guard "if condition is blocked" 2 'if grep -q x f; then echo y; fi'
guard "subshell is blocked" 2 '(grep x f)'
guard "brace group is blocked" 2 '{ grep x f; }'
guard "negation is blocked" 2 '! grep x f'
guard "bash -euc is blocked" 2 'bash -euc "node -v"'

# More host tools.
guard "egrep is blocked" 2 'egrep x f'
guard "fgrep is blocked" 2 'fgrep x f'
guard "perl is blocked" 2 'perl -pi -e s/a/b/ f'
guard "ruby is blocked" 2 'ruby -e 1'
guard "versioned python is blocked" 2 'python3.12 -c 1'

# Shell scripts and commits.
guard "bash running a script outside the allowed folders is blocked" 2 'bash tmp.sh'
guard "git -C before commit with Co-authored-by is blocked" 2 'git -C . commit -m "x" -m "Co-authored-by: A"'
guard "git commit -F is blocked" 2 'git commit -F msg.txt'

# Second review: direct script runs, stdin shells, eval, macOS wrappers, Homebrew tools.
guard "./t.sh is blocked" 2 './t.sh'
guard "chmod then ./t.sh is blocked" 2 'chmod +x t.sh && ./t.sh'
guard "node_modules/.bin/vitest is blocked" 2 'node_modules/.bin/vitest run'
guard "~/t.sh is blocked" 2 '~/t.sh'
guard "cat into bash is blocked" 2 'cat t.sh | bash'
guard "echo into sh is blocked" 2 'echo "node -v" | sh'
guard "bash reading stdin redirect is blocked" 2 'bash < t.sh'
guard "eval of a host command is blocked" 2 'eval "node -v"'
guard "arch wrapper is blocked" 2 'arch -arm64 python3 x'
guard "caffeinate wrapper is blocked" 2 'caffeinate node x'
guard "stdbuf wrapper is blocked" 2 'stdbuf -oL grep x f'
guard "watch wrapper is blocked" 2 'watch grep x f'
guard "osascript is blocked" 2 'osascript -e 1'
guard "rg is blocked" 2 'rg foo'
guard "gsed is blocked" 2 'gsed -i s/a/b/ f'
guard "gawk is blocked" 2 'gawk 1 f'
guard "bun is blocked" 2 'bun x'
guard "deno is blocked" 2 'deno run x'
guard "corepack is blocked" 2 'corepack enable'
guard "./local-ci/gate.sh is blocked" 2 './local-ci/gate.sh quick'
guard "/bin/ls -la is blocked" 2 '/bin/ls -la'
guard "bash running the guard script is blocked" 2 'bash .kiro/hooks/scripts/guard-shell.sh'
guard "command -v jq is blocked" 2 'command -v jq'
guard "find -exec ls is blocked" 2 'find . -name x -exec ls {} \;'
guard "git commit -am is blocked" 2 'git commit -am "Add x (IAC-1)"'

# Leading redirects.
guard "leading >/dev/null before node is blocked" 2 '>/dev/null node -v'
guard "leading </dev/null before grep is blocked" 2 '</dev/null grep x f'
guard "leading > out.txt before grep is blocked" 2 '> out.txt grep x f'
guard "leading >out before ./t.sh is blocked" 2 '>out ./t.sh'
guard "leading 2> err.txt before node is blocked" 2 '2> err.txt node -v'
guard "git status &>/dev/null is blocked" 2 'git status &>/dev/null'
guard "ls >/dev/null is blocked" 2 'ls >/dev/null'
guard "container npm test with redirects is allowed" 0 'docker compose run --rm dev npm test >/dev/null 2>&1'

# Unreadable hook input fails closed.
guard_raw "empty input is blocked" 2 ''
guard_raw "payload with no tool_input.command is blocked" 2 '{"tool_input":{"cmd":"node -v"}}'
guard_raw "malformed payload is blocked" 2 '{"tool_input":{"command":"node -v"'
guard_raw "command with an escaped tab is blocked" 2 '{"tool_input":{"command":"node\t-v"}}'

# Allowed commands.
guard "container npm test is allowed" 0 'docker compose run --rm dev npm test'
guard "cd then a container command is blocked" 2 'cd src && docker compose run --rm dev npm test'
guard "ls -la is blocked" 2 'ls -la'
guard "git -C . status is blocked" 2 'git -C . status'
guard "bash running the gate is blocked" 2 'bash local-ci/gate.sh quick'
guard "for loop with echo is blocked" 2 'for f in a b; do echo "$f"; done'

# Container only rule (IAC-517).
guard "cat redirect to a file is blocked" 2 'cat > /tmp/x'
guard "echo redirect to a file is blocked" 2 'echo x > /tmp/x'
guard "cat redirect with 2>/dev/null then echo is blocked" 2 'cat > /tmp/edit.py 2>/dev/null; echo skip'
guard "python3 -c is blocked" 2 'python3 -c "print(1)"'
guard "sh -c echo is blocked" 2 'sh -c "echo hi"'
guard "bash -c true is blocked" 2 'bash -c "true"'
guard "ls is blocked" 2 'ls'
guard "git status (container-only rule) is blocked" 2 'git status'
guard "container npm test piped to a host tail is blocked" 2 'docker compose run --rm dev npm test | tail -n 5'
guard "container npm test redirected to a file is blocked" 2 'docker compose run --rm dev npm test > out.txt'
guard "dollar-paren substitution in a container command is blocked" 2 'docker compose run --rm dev echo $(cat > /tmp/x)'
guard "backtick substitution in a container command is blocked" 2 'docker compose run --rm dev echo `cat > /tmp/x`'
guard "VAR=value before the container command is blocked" 2 'FOO=1 docker compose run --rm dev npm test'
guard "docker compose run with -T is blocked" 2 'docker compose run --rm -T dev npm test'
guard "docker run is blocked" 2 'docker run --rm node:26 node -v'
guard "process substitution in a container command is blocked" 2 'docker compose run --rm dev diff <(ls) x'
guard "append redirect in a container command is blocked" 2 'docker compose run --rm dev npm test >> out.txt'
guard "stdin redirect from a file is blocked" 2 'docker compose run --rm dev npm test < in.txt'
guard "container command with no command after dev is blocked" 2 'docker compose run --rm dev'
guard "sudo before the container command is blocked" 2 'sudo docker compose run --rm dev npm test'
guard "container npm run lint is allowed" 0 'docker compose run --rm dev npm run lint'
guard "container bash scripts/test-hooks.sh is allowed" 0 'docker compose run --rm dev bash scripts/test-hooks.sh'
guard "container sh check-lockfile-integrity is allowed" 0 'docker compose run --rm dev sh scripts/check-lockfile-integrity.sh'
guard "container command with 2>&1 after /dev/null is allowed" 0 'docker compose run --rm dev npm test >/dev/null 2>&1'
guard "container command with </dev/null is allowed" 0 'docker compose run --rm dev npm test </dev/null'
guard "container sh -c with an inner pipe is allowed" 0 'docker compose run --rm dev sh -c "npm test | tail -n 5"'
guard "container sh -c with an inner redirect is allowed" 0 "docker compose run --rm dev sh -c 'echo x > /tmp/x'"
guard "two container commands joined by && are allowed" 0 'docker compose run --rm dev npm run lint && docker compose run --rm dev npm test'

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
