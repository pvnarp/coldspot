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

# Build a shell tool event for a command. The command is escaped as JSON:
# backslash, double quote, newline, carriage return and tab.
payload() {
  local bs='\' c="$1"
  c=${c//"$bs"/"$bs$bs"}
  c=${c//'"'/"$bs\""}
  c=${c//$'\n'/"${bs}n"}
  c=${c//$'\r'/"${bs}r"}
  c=${c//$'\t'/"${bs}t"}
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
guard "host git commit after a container command is blocked" 2 'docker compose run --rm dev echo hi; git commit -m "Co-authored-by: A"'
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

# More blocked host commands.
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

# Review fixes (IAC-517). Each bypass is blocked and the nearest legitimate form passes.
nl=$'\n'
cr=$'\r'
ok='docker compose run --rm dev npm test'

# payload helper round trip: backslash, quote, tab and newline reach the guard intact.
guard "backslash and double quote in a container command are allowed" 0 'docker compose run --rm dev echo "a\\b"'
guard "literal backslash-n text in a container command is allowed" 0 'docker compose run --rm dev sh -c '\''printf "a\nb"'\'''
guard "tab inside quotes in a container command is allowed" 0 "docker compose run --rm dev echo \"a"$'\t'"b\""
guard "multi-line command with a host line is blocked" 2 "${ok}${nl}touch /tmp/x"
guard "multi-line command with only container lines is allowed" 0 "${ok}${nl}${ok}"

# 1. Comments.
guard "quote in a comment does not hide the next line" 2 "${ok} # don't rebuild${nl}touch /tmp/x"
guard "double quote in a comment does not hide the next line" 2 "${ok} # \"${nl}touch /tmp/x"
guard "comment after a container command is allowed" 0 "${ok} # don't rebuild"
guard "redirect characters in a comment are ignored" 0 "${ok} # > out.txt \$(id)"
guard "comment line then a container command is allowed" 0 "# note${nl}${ok}"
guard "comment line then a host command is blocked" 2 "# note${nl}touch /tmp/x"
guard "hash inside a word is not a comment" 2 "docker compose run --rm dev echo a#b; touch /tmp/x"
guard "hash inside a word in a container command is allowed" 0 'docker compose run --rm dev echo a#b'
guard "hash after a carriage return is not a comment" 2 "docker compose run --rm dev true${cr}# ; touch /tmp/x"
guard "backslash-newline continues a comment" 2 "${ok} # a \\${nl}b${nl}touch /tmp/x"
guard "hash in a parameter length is allowed" 0 'docker compose run --rm dev echo ${#HOME}'

# 2. Quoted text that goes to the container.
guard "node -p with >( in double quotes is allowed" 0 'docker compose run --rm dev node -p "[1].map(n=>({value:n}))"'
guard "<( inside single quotes is allowed" 0 "docker compose run --rm dev sh -c 'diff <(ls) x'"
guard "<( inside double quotes is allowed" 0 'docker compose run --rm dev echo "<(ls)"'
guard "unquoted >( is blocked" 2 'docker compose run --rm dev tee >(cat)'
guard "unquoted <( is blocked" 2 'docker compose run --rm dev diff <(ls) x'
guard "dollar-paren in double quotes is blocked" 2 'docker compose run --rm dev echo "$(id)"'
guard "backtick in double quotes is blocked" 2 'docker compose run --rm dev echo "`id`"'
guard "dollar-paren in double quotes with a file write is blocked" 2 'docker compose run --rm dev echo "$(touch /tmp/x)"'
guard "unquoted dollar-paren with no redirect is blocked" 2 'docker compose run --rm dev echo $(id)'
guard "unquoted backtick with no redirect is blocked" 2 'docker compose run --rm dev echo `id`'
guard "dollar-paren inside single quotes is allowed" 0 "docker compose run --rm dev echo '\$(id)'"
guard "backtick inside single quotes is allowed" 0 'docker compose run --rm dev echo '\''`id`'\'''

# 3. ANSI-C quotes.
guard "escaped quote in an ANSI-C quote does not hide a host command" 2 "docker compose run --rm dev echo \$'it\\'s'; touch /tmp/p"
guard "ANSI-C quote with an escaped quote is allowed" 0 "docker compose run --rm dev echo \$'it\\'s'"
guard "dollar-paren inside an ANSI-C quote is allowed" 0 "docker compose run --rm dev echo \$'\$(id)'"
guard "backslash-newline inside an ANSI-C quote is kept and allowed" 0 "docker compose run --rm dev echo \$'a\\${nl}b'"
guard "host command after a closed ANSI-C quote is blocked" 2 "docker compose run --rm dev echo \$'a'; touch /tmp/p"

# 4. Backslash-newline.
guard "backslash-newline joins dollar and paren" 2 "docker compose run --rm dev echo \$\\${nl}(touch /tmp/x)"
guard "container command split with backslash-newline is allowed" 0 "docker compose run --rm dev \\${nl}npm test"
guard "backslash-newline inside double quotes is allowed" 0 "docker compose run --rm dev echo \"a\\${nl}b\""
guard "backslash-newline inside single quotes is allowed" 0 "docker compose run --rm dev sh -c 'a\\${nl}b'"
guard "backslash-newline joins a host command onto a container line" 2 "docker compose run --rm dev true;\\${nl}touch /tmp/x"

# 5. Carriage return.
guard "2>&1 then a carriage return is blocked" 2 "${ok} 2>&1${cr}"
guard "2>&1 then a carriage return and a host command is blocked" 2 "${ok} 2>&1${cr}touch /tmp/x"
guard ">/dev/null then a carriage return is blocked" 2 "${ok} >/dev/null${cr}"
guard "carriage return between > and /dev/null is blocked" 2 "${ok} >${cr}/dev/null"
guard "carriage return before a host command is blocked" 2 "${ok}${cr}touch /tmp/x"
guard "carriage return before a container command is allowed" 0 "${ok}${cr}${ok}"
guard "plain 2>&1 is allowed" 0 "${ok} 2>&1"
guard "2>&1 then a newline and a container command is allowed" 0 "${ok} 2>&1${nl}${ok}"
guard "2>&1 then a semicolon and a host command is blocked" 2 "${ok} 2>&1; touch /tmp/x"

# 6. Prompt expansion.
guard "prompt expansion with @P is blocked" 2 'docker compose run --rm dev echo ${x@P}'
guard "prompt expansion inside double quotes is blocked" 2 'docker compose run --rm dev echo "${x@P}"'
guard "other @ operator in braces is blocked" 2 'docker compose run --rm dev echo ${x@Q}'
guard "indirect expansion is blocked" 2 'docker compose run --rm dev echo ${!x}'
guard "unclosed brace expansion is blocked" 2 'docker compose run --rm dev echo ${x'
guard 'HOME in braces is allowed' 0 'docker compose run --rm dev echo ${HOME}'
guard 'HOME in braces inside double quotes is allowed' 0 'docker compose run --rm dev echo "${HOME}"'
guard 'prompt expansion inside single quotes is allowed' 0 "docker compose run --rm dev sh -c 'echo \${x@P}'"

# 7. Unclosed quotes.
guard "unclosed double quote is blocked" 2 'docker compose run --rm dev echo "abc'
guard "unclosed single quote is blocked" 2 "docker compose run --rm dev echo 'abc"
guard "unclosed ANSI-C quote is blocked" 2 "docker compose run --rm dev echo \$'abc"
guard "unclosed quote after a backslash is blocked" 2 'docker compose run --rm dev echo "abc\'
guard "closed quotes in a container command are allowed" 0 "docker compose run --rm dev echo \"abc\" 'def'"

# 8. Malformed input. Each payload holds a command that would otherwise be allowed,
# so exit 2 can only come from the reader.
good_json='{"hook_event_name":"preToolUse","tool_name":"shell","tool_input":{"command":"docker compose run --rm dev npm test"}}'
guard_raw "well-formed payload is allowed" 0 "$good_json"
guard_raw "well-formed payload with another tool_input key first is allowed" 0 '{"tool_name":"shell","tool_input":{"timeout":5,"command":"docker compose run --rm dev npm test"}}'
guard_raw "well-formed payload with spaces is allowed" 0 '{ "tool_input" : { "command" : "docker compose run --rm dev npm test" } }'
guard_raw "payload with no closing brace is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test"}'
guard_raw "payload with text after the object is blocked" 2 "${good_json}x"
guard_raw "payload with a second object is blocked" 2 "${good_json}${good_json}"
guard_raw "command outside tool_input is blocked" 2 '{"command":"docker compose run --rm dev npm test","tool_input":{}}'
guard_raw "command after an empty tool_input is blocked" 2 '{"tool_input":{},"command":"docker compose run --rm dev npm test"}'
guard_raw "command nested below tool_input is blocked" 2 '{"tool_input":{"x":{"command":"docker compose run --rm dev npm test"}}}'
guard_raw "two command keys are blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test","command":"docker compose run --rm dev npm test"}}'
guard_raw "two tool_input keys are blocked" 2 '{"tool_input":{},"tool_input":{"command":"docker compose run --rm dev npm test"}}'
guard_raw "command that is not a string is blocked" 2 '{"tool_input":{"command":5}}'
guard_raw "plain command text is blocked" 2 'docker compose run --rm dev npm test'

# The fallback reader does not decode \u or \b, so it blocks them. jq decodes them,
# so these two run on the fallback only.
guard_fallback_raw() {
  local rc
  printf '%s' "$3" | PATH="$fallback_bin" "$fallback_bin/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $1 (bash fallback)" "$2" "$rc"
}
guard_fallback_raw "command with a unicode escape is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev echo \u0041"}}'
guard_fallback_raw "command with a backspace escape is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev echo a\bb"}}'

# jq failing: a stub jq that exits non-zero, and one that prints nothing.
jq_stub_case() {
  local name="$1" want="$2" body="$3" dir rc
  dir=$(mktemp -d "$tmp/jqstub.XXXXXX")
  ln -s "$(command -v bash)" "$dir/bash"
  ln -s "$(command -v tr)" "$dir/tr"
  printf '#!/bin/bash\n%s\n' "$body" > "$dir/jq"
  chmod +x "$dir/jq"
  printf '%s' "$good_json" | PATH="$dir" "$dir/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $name (stub jq)" "$want" "$rc"
}
jq_stub_case "jq exiting non-zero is blocked" 2 'exit 5'
jq_stub_case "jq printing nothing is blocked" 2 'exit 0'
jq_stub_case "jq printing the command is allowed" 0 'echo "docker compose run --rm dev npm test"'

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
