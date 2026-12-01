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

# Where the block log goes in every test. Never local/guard-blocks.log.
export COLDSPOT_GUARD_LOG="$tmp/guard-blocks.log"

have_jq=0
command -v jq >/dev/null 2>&1 && have_jq=1

# guard_raw <name> <expected exit code> <raw hook input>
# Runs the guard twice: once with the normal PATH (jq when it exists) and once
# with PATH set to the fallback folder. The no-jq reader blocks any input that
# holds a backslash (IAC-517), so an expected 0 becomes 2 on that reader. When
# this machine has no jq, the normal PATH run uses that reader too.
guard_raw() {
  local rc want_normal="$2" want_fb="$2"
  case "$3" in
    *'\'*) [ "$2" -ne 0 ] || want_fb=2 ;;
  esac
  [ "$have_jq" -eq 1 ] || want_normal="$want_fb"
  printf '%s' "$3" | bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $1 (normal PATH)" "$want_normal" "$rc"
  printf '%s' "$3" | PATH="$fallback_bin" "$fallback_bin/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $1 (bash fallback)" "$want_fb" "$rc"
}

# guard <name> <expected exit code> <command text>
guard() {
  guard_raw "$1" "$2" "$(payload "$3")"
}

em=$(printf '\342\200\224')

guard "container command with a pipe into a host command is blocked" 2 'docker compose run --rm dev npm test | tail -n 5'
guard "plain git status is allowed (host tools, 2026-11-30)" 0 'git status'
guard "git push is allowed as one command (host tools, 2026-11-30)" 0 'git push -u origin iac-518-guided-check-ui-spec'
guard "gh pr view is allowed as one command (host tools, 2026-11-30)" 0 'gh pr view 70'
guard "codex exec -s read-only is allowed as one command (host tools, 2026-11-30)" 0 'codex exec -s read-only review'
guard "codex exec with another sandbox is blocked (host tools, 2026-11-30)" 2 'codex exec -s workspace-write review'
guard "git status then rm is blocked (host tools, 2026-11-30)" 2 'git status; rm -rf node_modules'
guard "git status && rm is blocked (host tools, 2026-11-30)" 2 'git status && rm -rf node_modules'
guard "git status || rm is blocked (host tools, 2026-11-30)" 2 'git status || rm -rf node_modules'
guard "git status piped is blocked (host tools, 2026-11-30)" 2 'git status | sh'
guard "git status with a backtick is blocked (host tools, 2026-11-30)" 2 'git status `id`'
guard "git status with \$( is blocked (host tools, 2026-11-30)" 2 'git status $(id)'
guard "git log with a redirect is blocked (host tools, 2026-11-30)" 2 'git log > out.txt'
guard "gh with a chained curl is blocked (host tools, 2026-11-30)" 2 'gh pr list; curl example.com'
guard "codex exec -s read-only chained is blocked (host tools, 2026-11-30)" 2 'codex exec -s read-only x && id'
guard_raw "git status then a newline and rm is blocked (host tools, 2026-11-30)" 2 '{"tool_input":{"command":"git status\nrm -rf x"}}'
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
guard "git commit with Generated with is allowed (host tools, 2026-11-30)" 0 'git commit -m "Add x (IAC-1)" -m "Generated with a tool"'
guard "git commit with an em dash is allowed (host tools, 2026-11-30)" 0 "git commit -m \"Add x $em y (IAC-1)\""
guard "clean git commit is allowed (host tools, 2026-11-30)" 0 'git commit -m "Add x (IAC-1)"'
guard "host git commit after a container command is blocked" 2 'docker compose run --rm dev echo hi; git commit -m "Co-authored-by: A"'
guard "host command chained after a container command is blocked" 2 'docker compose run --rm dev true; node -v'
guard "host command after && and a container command is blocked" 2 'docker compose run --rm dev true && grep x y'
guard "pipe inside double quotes in a container command is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev sh -c "npm test | grep foo"'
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
guard "git -C before commit with Co-authored-by is allowed (host tools, 2026-11-30)" 0 'git -C . commit -m "x" -m "Co-authored-by: A"'
guard "git commit -F is allowed (host tools, 2026-11-30)" 0 'git commit -F msg.txt'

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
guard "git commit -am is allowed (host tools, 2026-11-30)" 0 'git commit -am "Add x (IAC-1)"'

# Leading redirects.
guard "leading >/dev/null before node is blocked" 2 '>/dev/null node -v'
guard "leading </dev/null before grep is blocked" 2 '</dev/null grep x f'
guard "leading > out.txt before grep is blocked" 2 '> out.txt grep x f'
guard "leading >out before ./t.sh is blocked" 2 '>out ./t.sh'
guard "leading 2> err.txt before node is blocked" 2 '2> err.txt node -v'
guard "git status &>/dev/null is blocked" 2 'git status &>/dev/null'
guard "ls >/dev/null is blocked" 2 'ls >/dev/null'
guard "container npm test with redirects is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev npm test >/dev/null 2>&1'

# Unreadable hook input fails closed.
guard_raw "empty input is blocked" 2 ''
guard_raw "payload with no tool_input.command is blocked" 2 '{"tool_input":{"cmd":"node -v"}}'
guard_raw "malformed payload is blocked" 2 '{"tool_input":{"command":"node -v"'
guard_raw "command with an escaped tab is blocked" 2 '{"tool_input":{"command":"node\t-v"}}'

# Allowed commands.
guard "container npm test is allowed" 0 'docker compose run --rm dev npm test'

# Round 3 (IAC-517): no trimming of leading spaces; trailing spaces are still trimmed.
guard "one leading space before docker is blocked (was trimmed and allowed)" 2 ' docker compose run --rm dev npm test'
guard "two leading spaces before docker are blocked (was trimmed and allowed)" 2 '  docker compose run --rm dev npm test'
guard "a leading tab before docker is blocked" 2 $'\tdocker compose run --rm dev npm test'
guard "leading and trailing spaces are blocked" 2 '  docker compose run --rm dev npm test  '
guard "only spaces is blocked" 2 '   '
guard "trailing spaces after the command are still allowed" 0 'docker compose run --rm dev npm test   '

# The steering example keeps the test exit code (IAC-517, round 3). The guard allows it,
# and pipefail makes the pipeline fail when the first command fails.
guard "container bash -c with pipefail and a tail is allowed" 0 "docker compose run --rm dev bash -c 'set -o pipefail; npm test 2>&1 | tail -n 30'"
bash -c 'set -o pipefail; false 2>&1 | tail -n 30' >/dev/null 2>&1
check "pipefail: a failing first command fails the pipeline" 1 "$?"
sh -c 'false 2>&1 | tail -n 30' >/dev/null 2>&1
check "no pipefail: tail hides the failing first command (why the old example was wrong)" 0 "$?"

# More blocked host commands.
guard "cd then a container command is blocked" 2 'cd src && docker compose run --rm dev npm test'
guard "ls -la is blocked" 2 'ls -la'
guard "git -C . status is allowed (host tools, 2026-11-30)" 0 'git -C . status'
guard "bash running the gate is allowed (exact command, 2026-11-30)" 0 'bash local-ci/gate.sh quick'
guard "bash running the gate with an extra argument is blocked (2026-11-30)" 2 'bash local-ci/gate.sh quick extra'
guard "bash running another script under local-ci is blocked (2026-11-30)" 2 'bash local-ci/gate.test.sh'
guard "bash running the gate then another command is blocked (2026-11-30)" 2 'bash local-ci/gate.sh quick && id'
guard "git diff with =( is blocked (Codex review of ab1bff7)" 2 'git diff =(printf second-command-ran)'
guard "git -c is blocked (2026-11-30)" 2 'git -c core.sshCommand=id fetch'
guard "git rebase --exec is blocked (2026-11-30)" 2 'git rebase --exec id main'
guard "gh api -X is blocked (2026-11-30)" 2 'gh api -X POST repos/o/r/issues'
guard "gh api plain GET is allowed (2026-11-30)" 0 'gh api repos/o/r/commits/abc'
guard "codex exec -s read-only with a second -s is blocked (2026-11-30)" 2 'codex exec -s read-only -s workspace-write x'
guard "for loop with echo is blocked" 2 'for f in a b; do echo "$f"; done'

# Container only rule (IAC-517).
guard "cat redirect to a file is blocked" 2 'cat > /tmp/x'
guard "echo redirect to a file is blocked" 2 'echo x > /tmp/x'
guard "cat redirect with 2>/dev/null then echo is blocked" 2 'cat > /tmp/edit.py 2>/dev/null; echo skip'
guard "python3 -c is blocked" 2 'python3 -c "print(1)"'
guard "sh -c echo is blocked" 2 'sh -c "echo hi"'
guard "bash -c true is blocked" 2 'bash -c "true"'
guard "ls is blocked" 2 'ls'
guard "git status (container-only rule) is allowed (host tools, 2026-11-30)" 0 'git status'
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
guard "container command with 2>&1 after /dev/null is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev npm test >/dev/null 2>&1'
guard "container command with </dev/null is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev npm test </dev/null'
guard "container sh -c with an inner pipe in double quotes is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev sh -c "npm test | tail -n 5"'
guard "container sh -c with an inner redirect is allowed" 0 "docker compose run --rm dev sh -c 'echo x > /tmp/x'"
guard "two container commands joined by && are blocked (narrow form, was allowed)" 2 'docker compose run --rm dev npm run lint && docker compose run --rm dev npm test'

# Review fixes (IAC-517). Each bypass is blocked and the nearest legitimate form passes.
nl=$'\n'
cr=$'\r'
tab=$'\t'
ok='docker compose run --rm dev npm test'

# payload helper round trip: backslash, quote, tab and newline reach the guard intact.
guard "backslash and double quote in a container command are blocked (narrow form, was allowed)" 2 'docker compose run --rm dev echo "a\\b"'
guard "literal backslash-n text in a container command is allowed (no-jq reader blocks the backslash)" 0 'docker compose run --rm dev sh -c '\''printf "a\nb"'\'''
guard "tab inside double quotes in a container command is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev echo \"a"$'\t'"b\""
guard "multi-line command with a host line is blocked" 2 "${ok}${nl}touch /tmp/x"
guard "multi-line command with only container lines is blocked (narrow form, was allowed)" 2 "${ok}${nl}${ok}"

# 1. Comments.
guard "quote in a comment does not hide the next line" 2 "${ok} # don't rebuild${nl}touch /tmp/x"
guard "double quote in a comment does not hide the next line" 2 "${ok} # \"${nl}touch /tmp/x"
guard "comment after a container command is blocked (narrow form, was allowed)" 2 "${ok} # don't rebuild"
guard "redirect characters in a comment are blocked (narrow form, was allowed)" 2 "${ok} # > out.txt \$(id)"
guard "comment line then a container command is blocked (narrow form, was allowed)" 2 "# note${nl}${ok}"
guard "comment line then a host command is blocked" 2 "# note${nl}touch /tmp/x"
guard "hash inside a word is not a comment" 2 "docker compose run --rm dev echo a#b; touch /tmp/x"
guard "hash inside a word in a container command is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev echo a#b'
guard "hash after a carriage return is not a comment" 2 "docker compose run --rm dev true${cr}# ; touch /tmp/x"
guard "backslash-newline continues a comment" 2 "${ok} # a \\${nl}b${nl}touch /tmp/x"
guard "hash in a parameter length is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev echo ${#HOME}'

# 2. Quoted text that goes to the container.
guard "node -p with >( in double quotes is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev node -p "[1].map(n=>({value:n}))"'
guard "<( inside single quotes is allowed" 0 "docker compose run --rm dev sh -c 'diff <(ls) x'"
guard "<( inside double quotes is blocked (narrow form, was allowed)" 2 'docker compose run --rm dev echo "<(ls)"'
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
guard "ANSI-C quote with an escaped quote is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev echo \$'it\\'s'"
guard "dollar-paren inside an ANSI-C quote is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev echo \$'\$(id)'"
guard "backslash-newline inside an ANSI-C quote is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev echo \$'a\\${nl}b'"
guard "host command after a closed ANSI-C quote is blocked" 2 "docker compose run --rm dev echo \$'a'; touch /tmp/p"

# 4. Backslash-newline.
guard "backslash-newline joins dollar and paren" 2 "docker compose run --rm dev echo \$\\${nl}(touch /tmp/x)"
guard "container command split with backslash-newline is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev \\${nl}npm test"
guard "backslash-newline inside double quotes is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev echo \"a\\${nl}b\""
guard "backslash-newline inside single quotes is blocked (narrow form, was allowed)" 2 "docker compose run --rm dev sh -c 'a\\${nl}b'"
guard "backslash-newline joins a host command onto a container line" 2 "docker compose run --rm dev true;\\${nl}touch /tmp/x"

# 5. Carriage return.
guard "2>&1 then a carriage return is blocked" 2 "${ok} 2>&1${cr}"
guard "2>&1 then a carriage return and a host command is blocked" 2 "${ok} 2>&1${cr}touch /tmp/x"
guard ">/dev/null then a carriage return is blocked" 2 "${ok} >/dev/null${cr}"
guard "carriage return between > and /dev/null is blocked" 2 "${ok} >${cr}/dev/null"
guard "carriage return before a host command is blocked" 2 "${ok}${cr}touch /tmp/x"
guard "carriage return before a container command is blocked (narrow form, was allowed)" 2 "${ok}${cr}${ok}"
guard "plain 2>&1 is blocked (narrow form, was allowed)" 2 "${ok} 2>&1"
guard "2>&1 then a newline and a container command is blocked (narrow form, was allowed)" 2 "${ok} 2>&1${nl}${ok}"
guard "2>&1 then a semicolon and a host command is blocked" 2 "${ok} 2>&1; touch /tmp/x"

# 6. Prompt expansion.
guard "prompt expansion with @P is blocked" 2 'docker compose run --rm dev echo ${x@P}'
guard "prompt expansion inside double quotes is blocked" 2 'docker compose run --rm dev echo "${x@P}"'
guard "other @ operator in braces is blocked" 2 'docker compose run --rm dev echo ${x@Q}'
guard "indirect expansion is blocked" 2 'docker compose run --rm dev echo ${!x}'
guard "unclosed brace expansion is blocked" 2 'docker compose run --rm dev echo ${x'
guard 'HOME in braces is blocked (narrow form, was allowed)' 2 'docker compose run --rm dev echo ${HOME}'
guard 'HOME in braces inside double quotes is blocked (narrow form, was allowed)' 2 'docker compose run --rm dev echo "${HOME}"'
guard 'prompt expansion inside single quotes is allowed' 0 "docker compose run --rm dev sh -c 'echo \${x@P}'"

# 7. Unclosed quotes.
guard "unclosed double quote is blocked" 2 'docker compose run --rm dev echo "abc'
guard "unclosed single quote is blocked" 2 "docker compose run --rm dev echo 'abc"
guard "unclosed ANSI-C quote is blocked" 2 "docker compose run --rm dev echo \$'abc"
guard "unclosed quote after a backslash is blocked" 2 'docker compose run --rm dev echo "abc\'
guard "closed quotes with a double quote are blocked (narrow form, was allowed)" 2 "docker compose run --rm dev echo \"abc\" 'def'"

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
  printf '#!/bin/bash\n# "1 1" is what real jq prints for the one normal payload these tests send.\ncase "$*" in *--stream*) echo "1 1"; exit 0 ;; esac\n%s\n' "$body" > "$dir/jq"
  chmod +x "$dir/jq"
  printf '%s' "$good_json" | PATH="$dir" "$dir/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $name (stub jq)" "$want" "$rc"
}
jq_stub_case "jq exiting non-zero is blocked" 2 'exit 5'
jq_stub_case "jq printing nothing is blocked" 2 'exit 0'
jq_stub_case "jq printing an allowed command and then exiting non-zero is blocked" 2 'echo "docker compose run --rm dev npm test"; exit 5'
jq_stub_case "jq printing the command is allowed" 0 'echo "docker compose run --rm dev npm test"'

# Round 3 (IAC-517): jq counts the members as jq sees them (jq -n --stream).
# These stubs answer that second call. They test how the guard reads the counts,
# not jq itself: ONLY REAL JQ PROVES THE FILTER. A stub that answered "1 1" for
# every payload hid a filter that real jq made print "1 2" for every payload.
# So each stub below is given the payload it stands for, with the count that real
# jq prints for that payload (worked out from the stream events in the comments
# in guard-shell.sh, not measured). The reviewer reruns every case with real jq.
jq_dup_stub() {
  local name="$1" want="$2" stream_out="$3" stream_rc="$4" payload="$5" dir rc
  dir=$(mktemp -d "$tmp/jqdup.XXXXXX")
  ln -s "$(command -v bash)" "$dir/bash"
  ln -s "$(command -v tr)" "$dir/tr"
  {
    echo '#!/bin/bash'
    echo 'case "$*" in *--stream*)'
    echo "  echo '$stream_out'; exit $stream_rc ;;"
    echo 'esac'
    echo 'echo "docker compose run --rm dev npm test"'
  } > "$dir/jq"
  chmod +x "$dir/jq"
  printf '%s' "$payload" | PATH="$dir" "$dir/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $name (stub jq)" "$want" "$rc"
}
st_cmd='docker compose run --rm dev npm test'
# Payload and the events real jq --stream prints for it, then the filter result.
# {"tool_input":{"command":"C"}}
#   [["tool_input","command"],"C"] [["tool_input","command"]] [["tool_input"]]  -> 1 1
jq_dup_stub "member counts 1 and 1 are allowed" 0 "1 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\"}}"
# {"tool_input":{"command":"C","x":{"k":1}}}
#   leaf [ti,command]; leaf [ti,x,k]; close [ti,x,k]; close [ti,x]; close [ti]  -> 1 1
jq_dup_stub "nested object beside command is allowed" 0 "1 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\",\"x\":{\"k\":1}}}"
# {"tool_input":{"command":"C","x":[1]}}
#   leaf [ti,command]; leaf [ti,x,0]; close [ti,x,0]; close [ti,x]; close [ti]  -> 1 1
jq_dup_stub "nested array beside command is allowed" 0 "1 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\",\"x\":[1]}}"
# {"tool_input":{"command":"C","n":1}}
#   leaf [ti,command]; leaf [ti,n]; close [ti,n]; close [ti]  -> 1 1
jq_dup_stub "command that is not the last key is allowed" 0 "1 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\",\"n\":1}}"
# {"tool_input":{"command":"C","\u0063ommand":"C"}} (the second key is an escaped spelling, so
# the raw-text check sees "command" once and the stream count is reached)
#   leaf [ti,command]; leaf [ti,command]; close [ti,command] (closes tool_input, length 2)  -> 1 2
jq_dup_stub "command counted twice is blocked" 2 "1 2" 0 "{\"tool_input\":{\"command\":\"$st_cmd\",\"\\u0063ommand\":\"$st_cmd\"}}"
# {"tool_input":{"command":"C"},"tool_\u0069nput":{"\u0063ommand":"C"}}
#   two leaves at [ti,command], two closes at length 2 under tool_input  -> 2 2
jq_dup_stub "tool_input counted twice is blocked" 2 "2 2" 0 "{\"tool_input\":{\"command\":\"$st_cmd\"},\"tool_\\u0069nput\":{\"\\u0063ommand\":\"$st_cmd\"}}"
# {"tool_input":{"command":"C"},"tool_\u0069nput":{}}
#   leaf [ti,command]; close [ti,command]; leaf [[ti],{}]  -> 2 1
jq_dup_stub "tool_input then an empty tool_input is blocked" 2 "2 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\"},\"tool_\\u0069nput\":{}}"
# The literal duplicate spellings stop at the raw-text check, before the stream count,
# even when the stub says the count is 1 1.
jq_dup_stub "literal duplicate command keys are blocked by the raw-text check" 2 "1 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\",\"command\":\"$st_cmd\"}}"
jq_dup_stub "literal duplicate tool_input keys are blocked by the raw-text check" 2 "1 1" 0 "{\"tool_input\":{\"command\":\"$st_cmd\"},\"tool_input\":{}}"
jq_dup_stub "member count that is not two numbers is blocked" 2 "many" 0 "$good_json"
jq_dup_stub "member count that is empty is blocked" 2 "" 0 "$good_json"
jq_dup_stub "member count call that fails is blocked" 2 "1 1" 5 "$good_json"
# Real jq (skipped where jq is not installed: the dev image has none; there both
# runs use the no-jq reader, which blocks any backslash, so these still expect 2).
dup_cmd='docker compose run --rm dev npm test'
guard_raw "an escaped spelling duplicating command is blocked" 2 "{\"tool_input\":{\"command\":\"${dup_cmd}\",\"\\u0063ommand\":\"${dup_cmd}\"}}"
guard_raw "an escaped spelling duplicating tool_input is blocked" 2 "{\"tool_input\":{\"command\":\"${dup_cmd}\"},\"tool_\\u0069nput\":{\"\\u0063ommand\":\"${dup_cmd}\"}}"
guard_raw "an escaped spelling of command alone is allowed on jq" 0 "{\"tool_input\":{\"\\u0063ommand\":\"${dup_cmd}\"}}"

# Round 2 reader findings (IAC-517).
# A raw NUL hides every byte after it from read -d '', so the guard blocks on it.
nul_case() {
  local name="$1" rc
  printf '%s\0%s' "$good_json" "$2" | bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $name (normal PATH)" 2 "$rc"
  printf '%s\0%s' "$good_json" "$2" | PATH="$fallback_bin" "$fallback_bin/bash" "$hooks/guard-shell.sh" >/dev/null 2>&1
  rc=$?
  check "guard-shell: $name (bash fallback)" 2 "$rc"
}
nul_case "NUL after a complete object is blocked" ""
nul_case "NUL then trailing bytes is blocked" " touch /tmp/x"
nul_case "NUL then a second object is blocked" "$good_json"

guard_raw "an empty object before the event is blocked" 2 "{}${good_json}"
guard_raw "a sibling metadata object cannot supply the command" 2 '{"tool_input":{"a":1},"metadata":{"command":"docker compose run --rm dev npm test"}}'
guard_raw "a trailing comma after the command is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test",}}'
guard_raw "a trailing comma after tool_input is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test"},}'
guard_raw "a trailing comma after the first member is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test","a":1,}}'
guard_raw "an unclosed array is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test","a":[1,2}}'
guard_raw "a bare word value is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test","a":nope}}'
guard_raw "a valid array and number members are allowed" 0 '{"tool_input":{"command":"docker compose run --rm dev npm test","a":[1,-2.5e3,true,null,{"b":[]}]}}'
guard_raw "a metadata value equal to the command text is blocked (duplicate key text rule)" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test"},"note":"command"}'
guard_raw "a raw newline inside a JSON string is blocked" 2 "{\"tool_input\":{\"command\":\"docker compose run --rm dev npm test${nl}\"}}"
guard_fallback_raw "a backslash anywhere in the input is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test"},"cwd":"a\\b"}'
guard_fallback_raw "an escaped slash anywhere in the input is blocked" 2 '{"tool_input":{"command":"docker compose run --rm dev npm test"},"cwd":"a\/b"}'

# Codex review of e108bb2: an unquoted NAME=value word becomes an environment variable
# for docker under bash's keyword option (set -k), so it is blocked. A quoted word and
# an = after a non-identifier stay allowed. The old case "env A=b" was allowed.
guard "an unquoted NAME=value word is blocked (env A=b was allowed)" 2 'docker compose run --rm dev env A=b'
guard "an unquoted PATH= word is blocked" 2 'docker compose run --rm dev env PATH=/x npm test'
guard "an unquoted DOCKER_HOST= word is blocked" 2 'docker compose run --rm dev npm test DOCKER_HOST=tcp://x'
guard "an unquoted COMPOSE_FILE= word is blocked" 2 'docker compose run --rm dev env COMPOSE_FILE=x npm test'
guard "an unquoted DOCKER_CONFIG= word is blocked" 2 'docker compose run --rm dev env DOCKER_CONFIG=x npm test'
guard "an unquoted NAME+=value word is blocked" 2 'docker compose run --rm dev echo A+=b'
guard "an assignment word after repeated spaces is blocked" 2 'docker compose run --rm dev echo a  B=c'
guard "a lower case underscore assignment word is blocked" 2 'docker compose run --rm dev echo _a1=b'
guard "a quoted 'A=b' word is allowed" 0 "docker compose run --rm dev env 'A=b'"
guard "a quoted 'PATH=/x' word is allowed" 0 "docker compose run --rm dev env 'PATH=/x' npm test"
guard "an = after a flag name is allowed (--reporter=verbose)" 0 'docker compose run --rm dev npx vitest run --reporter=verbose'
guard "an = after a dotted name is allowed (a.b=c)" 0 'docker compose run --rm dev echo a.b=c'
guard "an = after a scoped package name is allowed (@scope/pkg=x)" 0 'docker compose run --rm dev echo @scope/pkg=x'
guard "an = after a digit is allowed (1=b)" 0 'docker compose run --rm dev echo 1=b'
guard "a quoted = inside a name is allowed (A'='b)" 0 "docker compose run --rm dev echo A'='b"
msg=$(printf '%s' "$(payload 'docker compose run --rm dev env A=b')" | bash "$hooks/guard-shell.sh" 2>&1 >/dev/null)
case "$msg" in
  *"NAME="*"quote the word"*) check "guard-shell: the assignment block reason names it and says to quote the word" 0 0 ;;
  *) check "guard-shell: the assignment block reason names it and says to quote the word" 0 1; echo "  message was: $msg" ;;
esac

# Codex review of e108bb2: a literal DEL (U+007F) is valid in a JSON string, and the
# narrow form allows it inside a single-quoted run. The no-jq reader used to block it.
del=$'\177'
guard_raw "a literal DEL inside a single-quoted run is allowed" 0 "{\"tool_input\":{\"command\":\"docker compose run --rm dev echo 'a${del}b'\"}}"
guard_raw "a literal DEL outside quotes is blocked" 2 "{\"tool_input\":{\"command\":\"docker compose run --rm dev echo a${del}b\"}}"
guard_raw "a literal DEL in another JSON member is allowed" 0 "{\"note\":\"a${del}b\",\"tool_input\":{\"command\":\"docker compose run --rm dev npm test\"}}"
guard_raw "a form feed inside a single-quoted run is still blocked as unreadable (control character)" 2 "{\"tool_input\":{\"command\":\"docker compose run --rm dev echo 'a"$'\f'"b'\"}}"

# Block message: names the narrow form and the fix.
msg=$(printf '%s' "$(payload 'ls status')" | bash "$hooks/guard-shell.sh" 2>&1 >/dev/null)
rc=$?
check "guard-shell: a blocked command exits 2 with a message" 2 "$rc"
case "$msg" in
  *"only docker compose run --rm dev <plain words> runs"*"No pipes, redirects, ;, &&, double quotes or"*"Put anything complex inside sh -c '...'"*) check "guard-shell: block message names the narrow form and the fix" 0 0 ;;
  *) check "guard-shell: block message names the narrow form and the fix" 0 1 ;;
esac

# Block log (learning loop). The jq stub hands the guard a command that holds
# real newline, carriage return and tab characters, which no JSON reader can
# deliver on a machine without jq.
make_stub_dir() {
  local dir tool
  dir=$(mktemp -d "$tmp/logstub.XXXXXX")
  ln -s "$(command -v bash)" "$dir/bash"
  ln -s "$(command -v date)" "$dir/date"
  ln -s "$(command -v mkdir)" "$dir/mkdir"
  ln -s "$(command -v wc)" "$dir/wc"
  ln -s "$(command -v mv)" "$dir/mv"
  # STUB_NOSLEEP, STUB_NOLS, STUB_NOMKTEMP, STUB_NORM, STUB_NOHASH, STUB_BADHASH and
  # STUB_BADDATE leave out sleep, ls, mktemp, rm or the hash tools, or add a tool that
  # fails. STUB_BADHASH=1: only a failing shasum. 2: a failing shasum and a working
  # sha256sum. 3: a shasum that exits 0 with no digest and a working sha256sum.
  [ "${STUB_NOSLEEP:-}" = 1 ] || ln -s "$(command -v sleep)" "$dir/sleep"
  [ "${STUB_NOLS:-}" = 1 ] || ln -s "$(command -v ls)" "$dir/ls"
  [ "${STUB_NOMKTEMP:-}" = 1 ] || ln -s "$(command -v mktemp)" "$dir/mktemp"
  [ "${STUB_NORM:-}" = 1 ] || ln -s "$(command -v rm)" "$dir/rm"
  if [ "${STUB_BADDATE:-}" = 1 ]; then
    rm -f "$dir/date"
    printf '#!/bin/bash\nexit 1\n' > "$dir/date"
    chmod +x "$dir/date"
  fi
  if [ "${STUB_BADHASH:-}" = 1 ]; then
    printf '#!/bin/bash\nexit 1\n' > "$dir/shasum"
    chmod +x "$dir/shasum"
  elif [ "${STUB_BADHASH:-}" = 2 ] || [ "${STUB_BADHASH:-}" = 3 ]; then
    if [ "$STUB_BADHASH" = 2 ]; then
      printf '#!/bin/bash\nexit 1\n' > "$dir/shasum"
    else
      printf '#!/bin/bash\necho "not a digest"\nexit 0\n' > "$dir/shasum"
    fi
    chmod +x "$dir/shasum"
    if command -v sha256sum >/dev/null 2>&1; then
      ln -s "$(command -v sha256sum)" "$dir/sha256sum"
    else
      printf '#!/bin/bash\nexec "%s" -a 256\n' "$(command -v shasum)" > "$dir/sha256sum"
      chmod +x "$dir/sha256sum"
    fi
  elif [ "${STUB_NOHASH:-}" != 1 ]; then
    for tool in shasum sha256sum; do
      if command -v "$tool" >/dev/null 2>&1; then ln -s "$(command -v "$tool")" "$dir/$tool"; fi
    done
  fi
  # The guard calls jq twice: the command read, then (with --stream) the count
  # of tool_input and command members. The stub answers the count with 1 1, which
  # is what real jq prints for the one normal payload sent here (not a constant
  # that real jq would also print for a duplicate: only real jq proves the filter).
  cat > "$dir/jq" <<'STUB'
#!/bin/bash
case "$*" in *--stream*) echo "1 1"; exit 0 ;; esac
printf '%s\n' "$STUB_CMD"
STUB
  chmod +x "$dir/jq"
  STUB_DIR="$dir"
}

# read_log <logfile>: sets LOG_LINE to the whole log file (every line), or empty when
# there is no file. The assertions below look at the whole file, not the first line.
read_log() {
  LOG_LINE=""
  [ -f "$1" ] && LOG_LINE=$(< "$1")
  return 0
}

# log_case <logfile> <command text>: runs the guard with a stub jq that returns
# the command, writing the block log to <logfile>. Sets LOG_RC, LOG_CMD and LOG_LINE
# (the whole file).
log_case() {
  local logf="$1"
  make_stub_dir
  rm -f "$logf"
  LOG_CMD="$2"
  STUB_CMD="$2" COLDSPOT_GUARD_LOG="$logf" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
  LOG_RC=$?
  read_log "$logf"
  return 0
}

# expect_in <name> <text> <needle>: passes when the text holds the needle.
expect_in() {
  case "$2" in
    *"$3"*) check "$1" 0 0 ;;
    *) check "$1" 0 1; echo "  log line was: $2" ;;
  esac
}
# expect_not_in <name> <text> <needle>: passes when the text lacks the needle.
expect_not_in() {
  case "$2" in
    *"$3"*) check "$1" 0 1; echo "  log line was: $2" ;;
    *) check "$1" 0 0 ;;
  esac
}

log1="$tmp/log-newline.log"
# expected_first_word <command text>: sets EFW to what the log should hold as the
# first word. Written here on its own, not copied from the guard.
EFW=""
expected_first_word() {
  local w="$1" re='^[A-Za-z0-9_./-]{1,32}$'
  w="${w%%" "*}"
  w="${w%%"$tab"*}"
  EFW="(other)"
  if [[ $w =~ $re ]]; then EFW="$w"; fi
  return 0
}
# log_file_problem <logfile> <command text> <reason> <first word> [<reason> <first word> ...]
# Sets LFP to a description of the first problem, or to nothing when the whole file is
# as expected. The file must hold exactly one line per reason and first word pair, in
# order, and each line must be exactly four tab-separated fields: a UTC time, the EXACT
# reason, the EXACT first word and a hash (12 hex characters or nohash). A future reason
# or extra line that holds command text fails here. Then the expected reasons, first
# words, times and hashes are taken out of the file, and no word of the command beyond
# its first word may remain in what is left.
#
# Round 2 additions (Codex review of f3b82a2, should fix 4). bash read drops NUL bytes and
# accepts an unterminated last line, so the file's own byte count must equal the bytes
# of the lines read, each with its newline (wc -c against the lengths in C locale). When
# the file has exactly one line the hash must also be the real SHA-256 prefix of the
# command text (the container's sha256sum, else shasum -a 256; skipped when neither
# exists). Two globals are read once and reset: LFP_HASH is digest (default), nohash (the
# hash field must be nohash) or any; LFP_TIME is empty (a UTC time) or a literal the
# time field must equal (unknown-time).
LFP_HASH="digest"
LFP_TIME=""
# lfp_hash12 <text>: sets LFP_D to the first 12 hex characters of the SHA-256 of the text,
# or to nothing when no hash tool exists.
LFP_D=""
lfp_hash12() {
  local o=""
  LFP_D=""
  if command -v sha256sum >/dev/null 2>&1; then o=$(printf '%s' "$1" | sha256sum)
  elif command -v shasum >/dev/null 2>&1; then o=$(printf '%s' "$1" | shasum -a 256); fi
  LFP_D="${o:0:12}"
  return 0
}
log_file_problem() {
  local file="$1" cmdtext="$2" line f1 f2 f3 f4 rest tabs tre hre w scrub="" want_r want_w after n
  local hash_mode="$LFP_HASH" time_lit="$LFP_TIME" fbytes want_bytes=0 LC_ALL=C
  local lines=()
  shift 2
  LFP=""
  LFP_HASH="digest"
  LFP_TIME=""
  tre='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
  hre='^([0-9a-f]{12}|nohash)$'
  if [ ! -f "$file" ]; then LFP="there is no log file"; return 0; fi
  while IFS= read -r line || [ -n "$line" ]; do lines+=("$line"); done < "$file"
  n=${#lines[@]}
  if [ "$n" -ne $(( $# / 2 )) ]; then LFP="the log file has $n lines, expected $(( $# / 2 ))"; return 0; fi
  for line in ${lines[@]+"${lines[@]}"}; do want_bytes=$((want_bytes + ${#line} + 1)); done
  fbytes=$(wc -c < "$file" | tr -d ' ')
  if [ "$fbytes" != "$want_bytes" ]; then LFP="the log file is $fbytes bytes but its $n lines account for $want_bytes (a NUL byte or a missing final newline)"; return 0; fi
  for line in ${lines[@]+"${lines[@]}"}; do
    want_r="$1"; want_w="$2"; shift 2
    tabs="${line//[!$tab]/}"
    if [ "${#tabs}" -ne 3 ]; then LFP="a line has $((${#tabs} + 1)) fields, not 4: $line"; return 0; fi
    f1="${line%%"$tab"*}"; rest="${line#*"$tab"}"
    f2="${rest%%"$tab"*}"; rest="${rest#*"$tab"}"
    f3="${rest%%"$tab"*}"; f4="${rest#*"$tab"}"
    if [ -n "$time_lit" ]; then
      [ "$f1" = "$time_lit" ] || { LFP="the time field is '$f1', expected exactly '$time_lit'"; return 0; }
    else
      [[ $f1 =~ $tre ]] || { LFP="the time field is '$f1'"; return 0; }
    fi
    [ "$f2" = "$want_r" ] || { LFP="the reason is '$f2', expected exactly '$want_r'"; return 0; }
    [ "$f3" = "$want_w" ] || { LFP="the first word is '$f3', expected exactly '$want_w'"; return 0; }
    [[ $f4 =~ $hre ]] || { LFP="the hash field is '$f4'"; return 0; }
    if [ "$n" -eq 1 ]; then
      case "$hash_mode" in
        nohash) [ "$f4" = "nohash" ] || { LFP="the hash field is '$f4', expected nohash"; return 0; } ;;
        digest)
          lfp_hash12 "$cmdtext"
          if [ -n "$LFP_D" ] && [ "$f4" != "$LFP_D" ]; then LFP="the hash field is '$f4', expected the SHA-256 prefix '$LFP_D'"; return 0; fi
          ;;
      esac
    fi
    scrub="${scrub}${f2//"$want_r"/}${f3//"$want_w"/}"
  done
  after="${cmdtext#"${cmdtext%%[ $tab]*}"}"
  set -f
  for w in $after; do
    case "$scrub" in
      *"$w"*) set +f; LFP="the log file holds '$w' from the command beyond its first word"; return 0 ;;
    esac
  done
  set +f
  return 0
}
# expect_log_file <name> <logfile> <command text> <reason> <first word> [<reason> <first word> ...]
expect_log_file() {
  local name="$1" file="$2"
  shift 2
  log_file_problem "$file" "$@"
  if [ -z "$LFP" ]; then check "$name" 0 0; else check "$name" 0 1; echo "  $LFP"; fi
}
# The fixed reasons the guard writes, here on their own, not copied from the guard run.
R_START="the command does not start with docker compose run --rm dev"
R_NL="a newline or carriage return in the command"
R_CHAR='a character outside plain words and single quotes (such as # \ " $ ; & | < > ( ) { } [ ] * ? ~ ! ^ or a tab)'
R_NAME="a word starts with NAME= (bash -k would make it an environment variable for docker); quote the word, for example 'NAME=value'"
# host_reason <command>: sets HR for a command that does not start with the docker form:
# a newline or carriage return anywhere is checked first.
HR=""
host_reason() {
  case "$1" in
    *"$nl"*|*"$cr"*) HR="$R_NL" ;;
    *) HR="$R_START" ;;
  esac
  return 0
}
# unread_reason <reason the no-jq reader gives>: sets UR to the reason for input that
# holds no tool_input.command. With real jq the reason is jq's.
UR=""
unread_reason() {
  if [ "$have_jq" -eq 1 ]; then
    UR="unreadable input: jq could not read one JSON object with a string at tool_input.command"
  else
    UR="unreadable input: $1"
  fi
  return 0
}

log_case "$log1" "docker compose run --rm dev echo a${nl}b${cr}c"$'\t'"d"
check "block log: a blocked command exits 2" 2 "$LOG_RC"
re='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z'$'\t''a newline or carriage return in the command'$'\t'
if [[ $LOG_LINE =~ $re ]]; then check "block log: line starts with a UTC time and the reason" 0 0; else check "block log: line starts with a UTC time and the reason" 0 1; echo "  log line was: $LOG_LINE"; fi
expect_not_in "block log: newline, carriage return and tab in the command are not written (was: shown as escapes)" "$LOG_LINE" 'echo a'
expect_not_in "block log: no escaped newline, carriage return or tab text is written (was: shown as escapes)" "$LOG_LINE" '\n'
expect_log_file "block log: the newline, carriage return and tab command logs one line, the exact reason and only its first word (was: first word only, any reason, first line only)" "$log1" "$LOG_CMD" "$R_NL" "docker"
lines=0
while IFS= read -r _; do lines=$((lines + 1)); done < "$log1"
check "block log: one line per block" 1 "$lines"

log2="$tmp/log-two.log"
log_case "$log2" "ls status"
COLDSPOT_GUARD_LOG="$log2" PATH="$STUB_DIR" STUB_CMD="touch /tmp/p" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
lines=0
while IFS= read -r _; do lines=$((lines + 1)); done < "$log2"
check "block log: a second block appends a second line" 2 "$lines"
expect_log_file "block log: both lines hold the exact reason and only the first word (ls, then touch)" "$log2" "ls status touch /tmp/p" "$R_START" ls "$R_START" touch

log3="$tmp/log-allowed.log"
log_case "$log3" "docker compose run --rm dev npm test"
check "block log: an allowed command exits 0" 0 "$LOG_RC"
if [ -e "$log3" ]; then check "block log: an allowed command is not logged" 0 1; else check "block log: an allowed command is not logged" 0 0; fi

# Unreadable input is logged with its reason, (unreadable) and a hash, never the raw input.
log4="$tmp/log-unreadable.log"
rm -f "$log4"
printf '%s' '{"tool_input":{"cmd":"node -v"}}' | COLDSPOT_GUARD_LOG="$log4" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
LOG_LINE=""
read_log "$log4"
unread_reason "no string at tool_input.command"
expect_in "block log: unreadable input is logged with its reason" "$LOG_LINE" 'unreadable input'
expect_log_file "block log: unreadable input logs its exact reason, (unreadable) as the first word and a hash (was: any non-empty reason, first line only)" "$log4" '{"tool_input":{"cmd":"node -v"}}' "$UR" '(unreadable)'
expect_not_in "block log: unreadable input does not log the raw input (was: logged with the raw input)" "$LOG_LINE" 'node'

# A failed write never changes the result: the log path sits under a regular file.
: > "$tmp/not-a-folder"
printf '%s' "$(payload 'ls status')" | COLDSPOT_GUARD_LOG="$tmp/not-a-folder/x.log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log: a log write that fails still exits 2" 2 "$?"
printf '%s' "$(payload 'docker compose run --rm dev npm test')" | COLDSPOT_GUARD_LOG="$tmp/not-a-folder/x.log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log: a log write that would fail does not block an allowed command" 0 "$?"

# The default log path is local/guard-blocks.log, which .gitignore already covers.
# TEXT ONLY: this checks that the guard source (its header comment included) names
# local/guard-blocks.log. It does not prove where the log lands; the behavior test
# is "default path behavior" below.
guard_text=$(< "$hooks/guard-shell.sh")
case "$guard_text" in
  *'local/guard-blocks.log'*) check "block log: header text only names local/guard-blocks.log (text check, not behavior)" 0 0 ;;
  *) check "block log: header text only names local/guard-blocks.log (text check, not behavior)" 0 1 ;;
esac

# Block log: no command text (owner decision, docs/decisions.md 2026-11-24). The old
# redaction tests are kept, each with its expectation changed from "the secret is
# replaced by [redacted] and the rest of the line is kept" to "the secret is absent,
# no [redacted] marker is written, and the whole log file holds exactly the expected
# reason and first word and no part of the command beyond the first word". Each case
# logs one blocked command and checks every line of the log file.
redact_case() {
  local name="$1" cmd="$2" present="$3" absent="$4" reason="$5"
  log_case "$tmp/log-redact.log" "$cmd"
  expected_first_word "$cmd"
  expect_log_file "block log redaction: $name logs the exact reason and no part of the command beyond the first word (was: any reason, first line only)" "$tmp/log-redact.log" "$cmd" "$reason" "$EFW"
  expect_not_in "block log redaction: $name writes no [redacted] marker (was: writes [redacted])" "$LOG_LINE" '[redacted]'
  expect_not_in "block log redaction: $name drops the secret" "$LOG_LINE" "$absent"
}
redact_case "TOKEN= value" 'docker compose run --rm dev env API_TOKEN=abc123xyz "x"' 'API_TOKEN=[redacted]' 'abc123xyz' "$R_NAME"
redact_case "lower case secret= value" 'docker compose run --rm dev env my_secret=hunter2 "x"' 'my_secret=[redacted]' 'hunter2' "$R_NAME"
redact_case "password: value" 'docker compose run --rm dev echo --password:hunter2 "x"' '--password:[redacted]' 'hunter2' "$R_CHAR"
redact_case "KEY in the middle of a name" 'docker compose run --rm dev env AWS_ACCESS_KEY_ID=AKIAEXAMPLE1 "x"' 'AWS_ACCESS_KEY_ID=[redacted]' 'AKIAEXAMPLE1' "$R_NAME"
redact_case "AUTH value" 'docker compose run --rm dev env AUTH=s3cr3t "x"' 'AUTH=[redacted]' 's3cr3t' "$R_NAME"
redact_case "quoted value" "docker compose run --rm dev env PASSWORD='two words' \"x\"" 'PASSWORD=[redacted]' 'two words' "$R_NAME"
redact_case "Authorization header with a Bearer token" 'docker compose run --rm dev curl -H "Authorization: Bearer sk-test-abc" "x"' 'Bearer [redacted]' 'sk-test-abc' "$R_CHAR"
redact_case "Bearer without a header name" 'docker compose run --rm dev echo Bearer abc.def.ghi "x"' 'Bearer [redacted]' 'abc.def.ghi' "$R_CHAR"
redact_case "long run of 32 characters" 'docker compose run --rm dev echo abcdefghijklmnopqrstuvwxyz0123456789ABCD "x"' 'echo [redacted]' 'abcdefghijklmnopqrstuvwxyz0123456789ABCD' "$R_CHAR"
redact_case "long run of exactly 32 characters" 'docker compose run --rm dev echo ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 "x"' 'echo [redacted]' 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345' "$R_CHAR"
log_case "$tmp/log-redact.log" 'docker compose run --rm dev echo ABCDEFGHIJKLMNOPQRSTUVWXYZ01234 "x"'
expect_not_in "block log redaction: a run of 31 characters is not written (was: is kept)" "$LOG_LINE" 'ABCDEFGHIJKLMNOPQRSTUVWXYZ01234'
expect_log_file "block log redaction: a run of 31 characters logs the exact reason and only the first word" "$tmp/log-redact.log" "$LOG_CMD" "$R_CHAR" docker
log_case "$tmp/log-redact.log" 'docker compose run --rm dev echo hello world "x"'
expect_not_in "block log redaction: ordinary words are not written (was: are kept)" "$LOG_LINE" 'echo hello world "x"'
expect_not_in "block log redaction: ordinary words are not redacted" "$LOG_LINE" '[redacted]'
expect_log_file "block log redaction: ordinary words log the exact reason and only the first word" "$tmp/log-redact.log" "$LOG_CMD" "$R_CHAR" docker

# Round 3 redaction forms (IAC-517). Each command is blocked (it does not start with
# docker compose run --rm dev), so the guard logs it. Each test checks that the
# secret is absent from the log file and that the file holds only the exact reason
# and the first word.
redact_form() {
  local name="$1" cmd="$2" present="$3" absent="$4"
  log_case "$tmp/log-redact3.log" "$cmd"
  check "block log redaction: $name is blocked" 2 "$LOG_RC"
  expected_first_word "$cmd"
  host_reason "$cmd"
  expect_log_file "block log redaction: $name logs the exact reason and no part of the command beyond the first word (was: any reason, first line only)" "$tmp/log-redact3.log" "$cmd" "$HR" "$EFW"
  expect_not_in "block log redaction: $name writes no [redacted] marker (was: writes [redacted])" "$LOG_LINE" '[redacted]'
  expect_not_in "block log redaction: $name drops the secret" "$LOG_LINE" "$absent"
}
redact_form "-p value" 'docker login -u demo -p sample-pass' '-u demo' 'sample-pass'
redact_form "-p value at the end of a longer line" 'docker login -p sample-pass registry.example.com' 'registry.example.com' 'sample-pass'
redact_form "-pVALUE attached" 'mysql -psample-pass db' ' db' 'sample-pass'
redact_form "--password value" 'docker login --password sample-pass registry.example.com' '--password [redacted]' 'sample-pass'
redact_form "--password=value" 'docker login --password=sample-pass registry.example.com' '--password=[redacted]' 'sample-pass'
redact_form "--token value" 'tool --token abc12345 run' 'run' 'abc12345'
redact_form "--secret=value in single quotes" "tool --secret='two words' run" 'run' 'two words'
redact_form "-u user:pass" 'curl -u alice:sample-pass https://example.com' 'alice:' 'sample-pass'
redact_form "--user user:pass" 'curl --user alice:sample-pass https://example.com' 'alice:' 'sample-pass'
redact_form "--user=user:pass" 'curl --user=alice:sample-pass https://example.com' 'alice:' 'sample-pass'
redact_form "Authorization Basic" 'curl -H "Authorization: Basic dTpw" x' 'Authorization:' 'dTpw'
redact_form "Authorization with another scheme" 'curl -H "authorization: Digest resp0nse9" x' 'x' 'resp0nse9'
redact_form "Authorization Bearer" 'curl -H "Authorization: Bearer tok3n9" x' 'Bearer [redacted]' 'tok3n9'
redact_form "URL userinfo" 'wget https://user:pass@example.com/r' 'example.com/r' 'user:pass'
redact_form "URL userinfo with a short password" 'wget https://u:p@example.com/r' 'example.com/r' 'u:p'
redact_form "URL userinfo with an @ in the password" 'wget https://user:p@ss@example.com/r' 'example.com/r' 'p@ss'
redact_form "_authToken=value" 'npm config set //registry.example.com/:_authToken=abc12345' 'registry.example.com' 'abc12345'
log_case "$tmp/log-redact3.log" 'wget https://example.com/r --depth 1'
expect_not_in "block log redaction: a URL without userinfo is not written (was: is kept)" "$LOG_LINE" 'https://example.com/r --depth 1'
expect_log_file "block log redaction: a URL without userinfo logs the exact reason and only the first word" "$tmp/log-redact3.log" "$LOG_CMD" "$R_START" 'wget'

# A JSON key in the raw event, logged when the reader fails (no tool_input.command).
log5="$tmp/log-json-secret.log"
rm -f "$log5"
json_secret_event='{"tool_input":{"cmd":"x"},"password":"sample-pass","token": "tok-value1","note":"ok"}'
printf '%s' "$json_secret_event" | COLDSPOT_GUARD_LOG="$log5" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log redaction: an unreadable event exits 2" 2 "$?"
read_log "$log5"
unread_reason "no string at tool_input.command"
expect_not_in "block log redaction: a JSON event does not keep its other keys (was: keeps)" "$LOG_LINE" '"note":"ok"'
expect_not_in "block log redaction: a JSON event writes no [redacted] marker (was: writes [redacted])" "$LOG_LINE" '[redacted]'
expect_log_file "block log redaction: a JSON event logs its exact reason, (unreadable) and a hash only (was: any reason, first line only)" "$log5" "$json_secret_event" "$UR" '(unreadable)'
expect_not_in "block log redaction: a JSON password value is dropped" "$LOG_LINE" 'sample-pass'
expect_not_in "block log redaction: a JSON token value with a space after the colon is dropped" "$LOG_LINE" 'tok-value1'

# Codex review of e108bb2: quoted values (spaces inside the quotes), a value that starts
# right after the flag, and a password piped in through --password-stdin. Each test
# checks that the secret, and every part of it, is absent from the log file.
redact_parts() {
  # redact_parts <name> <command> <kept text (unused now)> <secret part> [<secret part> ...]
  local name="$1" cmd="$2" part
  shift 3
  log_case "$tmp/log-redact4.log" "$cmd"
  check "block log redaction: $name is blocked" 2 "$LOG_RC"
  expected_first_word "$cmd"
  host_reason "$cmd"
  expect_log_file "block log redaction: $name logs the exact reason and no part of the command beyond the first word (was: any reason, first line only)" "$tmp/log-redact4.log" "$cmd" "$HR" "$EFW"
  expect_not_in "block log redaction: $name writes no [redacted] marker (was: writes [redacted])" "$LOG_LINE" '[redacted]'
  for part in "$@"; do
    expect_not_in "block log redaction: $name drops '$part'" "$LOG_LINE" "$part"
  done
}
redact_parts "--user with a single-quoted user:pass with a space" "curl --user 'demo:blue sky' https://example.test" 'https://example.test' 'blue' 'sky' 'blue sky'
redact_parts "--user with a double-quoted user:pass with a space" 'curl --user "demo:blue sky" https://example.test' 'https://example.test' 'blue' 'sky'
redact_parts "-u with a single-quoted user:pass with a space" "curl -u 'demo:blue sky' https://example.test" 'https://example.test' 'blue' 'sky'
redact_parts "--user=quoted user:pass with a space" "curl --user='demo:blue sky' https://example.test" 'https://example.test' 'blue' 'sky'
redact_parts "-u with the password quoted after the colon" "curl -u demo:'blue sky' https://example.test" 'https://example.test' 'blue' 'sky'
redact_parts "-p attached to a single-quoted value" "docker login -u demo -p'blue sky' registry.example.test" 'registry.example.test' 'blue' 'sky'
redact_parts "-p with a double-quoted value" 'docker login -u demo -p "blue sky" registry.example.test' 'registry.example.test' 'blue' 'sky'
redact_parts "--password with a single-quoted value" "docker login --password 'blue sky' registry.example.test" 'registry.example.test' 'blue' 'sky'
redact_parts "--password with a double-quoted value" 'docker login --password "blue sky" registry.example.test' 'registry.example.test' 'blue' 'sky'
redact_parts "--password= with a double-quoted value" 'docker login --password="blue sky" registry.example.test' 'registry.example.test' 'blue' 'sky'
redact_parts "--token with a single-quoted value" "tool --token 'blue sky' run" 'run' 'blue' 'sky'
redact_parts "NAME= with a double-quoted value" 'env API_TOKEN="blue sky" run' 'run' 'blue' 'sky'
redact_parts "NAME= with a single-quoted value" "env DB_PASSWORD='blue sky' run" 'run' 'blue' 'sky'
redact_parts "NAME: with a double-quoted value" 'tool secret:"blue sky" run' 'run' 'blue' 'sky'
redact_parts "a double-quoted value holding an escaped quote" 'tool --token="blue \"sky\" moon" run' 'run' 'blue' 'sky' 'moon'
redact_parts "Authorization in a JSON header with a quoted value" 'curl --json {"Authorization":"Basic blue sky"} x' 'x' 'blue' 'sky' 'Basic'
redact_parts "URL userinfo in quotes with a space in the password" "wget 'https://demo:blue sky@example.test/r'" 'example.test/r' 'blue' 'sky'
redact_parts "a piped echo into --password-stdin" 'echo hunter5 | docker login -u demo --password-stdin' 'docker login -u demo --password-stdin' 'hunter5'
redact_parts "a piped echo with a quoted secret into --password-stdin" "echo 'blue sky' | docker login -u demo --password-stdin" 'docker login -u demo --password-stdin' 'blue' 'sky'
redact_parts "a piped printf into --password-stdin" "printf '%s' hunter5 | docker login -u demo --password-stdin" 'docker login -u demo --password-stdin' 'hunter5'
redact_parts "a piped printf with a double-quoted secret into --password-stdin" 'printf "%s" "blue sky" | docker login --password-stdin registry.example.test' 'registry.example.test' 'blue' 'sky'
redact_parts "a two-stage pipe into --password-stdin" 'echo hunter5 | cat | docker login -u demo --password-stdin' 'docker login -u demo --password-stdin' 'hunter5'
redact_parts "a command before ; and the pipe into --password-stdin" 'true; echo hunter5 | docker login --password-stdin' 'docker login --password-stdin' 'hunter5'
redact_parts "a here-string into --password-stdin" 'docker login -u demo --password-stdin <<< hunter5' '-u demo' 'hunter5'
redact_parts "a quoted here-string into --password-stdin" "docker login -u demo --password-stdin <<<'blue sky'" '-u demo' 'blue' 'sky'
redact_parts "a here-string in the text before the pipe into --password-stdin" 'cat <<< hunter5 | docker login --password-stdin' 'docker login --password-stdin' 'hunter5'
log_case "$tmp/log-redact4.log" 'echo hello | cat'
expect_not_in "block log redaction: a pipe without --password-stdin is not written (was: is kept)" "$LOG_LINE" 'echo hello | cat'
expect_log_file "block log redaction: a pipe without --password-stdin logs the exact reason and only the first word" "$tmp/log-redact4.log" "$LOG_CMD" "$R_START" 'echo'

# Codex review of e108bb2: a secret JSON key with whitespace around the colon, string and
# bare values. The command text never reaches the log, so a newline is not written
# in any form (the old note said the log line held the newline as \n after redaction).
redact_parts "JSON password with a space before the colon" "curl --json '{\"password\" : \"sample-pass\"}' https://example.test" 'https://example.test' 'sample-pass'
redact_parts "JSON token with a newline after the colon" "curl --json '{\"token\":${nl}\"sample-tok\"}' https://example.test" 'https://example.test' 'sample-tok'
redact_parts "JSON apiKey with a number and a space before the colon" "curl --json '{\"apiKey\" :12345}' https://example.test" 'https://example.test' '12345'
redact_parts "JSON secret with bare true" "curl --json '{\"secret\":true}' https://example.test" 'https://example.test' 'true'
redact_parts "JSON password with bare false and spaces both sides" "curl --json '{\"password\"  :  false}' https://example.test" 'https://example.test' 'false'
redact_parts "JSON PASSWORD in capitals, newlines around the colon" "curl --json '{\"PASSWORD\"${nl}:${nl}\"sample-pass\"}' https://example.test" 'https://example.test' 'sample-pass'
redact_parts "JSON Token with a tab before the colon" "curl --json '{\"Token\""$'\t'":\"sample-tok\"}' https://example.test" 'https://example.test' 'sample-tok'
redact_parts "JSON string value with spaces and a comma" "curl --json '{\"secret\" : \"blue sky, moon\",\"note\":\"ok\"}' https://example.test" '"note":"ok"' 'blue' 'sky' 'moon'
redact_parts "JSON bare number then another key" "curl --json '{\"apiKey\":12345,\"note\":\"ok\"}' https://example.test" '"note":"ok"' '12345'

# The same forms in the raw event, logged when the reader cannot find tool_input.command.
raw_event_case() {
  local name="$1" event="$2" present="$3" part
  shift 3
  local logr="$tmp/log-raw-event.log"
  rm -f "$logr"
  printf '%s' "$event" | COLDSPOT_GUARD_LOG="$logr" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  check "block log redaction: $name exits 2" 2 "$?"
  read_log "$logr"
  unread_reason "no string at tool_input.command"
  expect_log_file "block log redaction: $name logs its exact reason, (unreadable) and a hash only (was: any reason, first line only)" "$logr" "$event" "$UR" '(unreadable)'
  expect_not_in "block log redaction: $name does not keep the other keys (was: keeps)" "$LOG_LINE" "$present"
  for part in "$@"; do
    expect_not_in "block log redaction: $name drops '$part'" "$LOG_LINE" "$part"
  done
}
raw_event_case "a raw event with a space before the colon" '{"tool_input":{"cmd":"x"},"password" : "sample-pass","note":"ok"}' '"note":"ok"' 'sample-pass'
raw_event_case "a raw event with a newline after the colon" '{"tool_input":{"cmd":"x"},"token":
"sample-tok","note":"ok"}' '"note":"ok"' 'sample-tok'
raw_event_case "a raw event with a bare number" '{"tool_input":{"cmd":"x"},"apiKey" :12345,"note":"ok"}' '"note":"ok"' '12345'
raw_event_case "a raw event with a piped password" '{"tool_input":{"cmd":"echo hunter5 | docker login --password-stdin"},"note":"ok"}' '"note":"ok"' 'hunter5'

# Block log path safety (IAC-517, round 3). The guard still exits 2 every time.
blocked_payload=$(payload 'ls status')
symlog_target="$tmp/symlink-target.log"
printf 'keep\n' > "$symlog_target"
ln -s "$symlog_target" "$tmp/symlink.log"
printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$tmp/symlink.log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log: a symlinked log path still exits 2" 2 "$?"
symlog_after=$(< "$symlog_target")
check "block log: a symlinked log path is not followed (the target is untouched)" 0 "$([ "$symlog_after" = "keep" ] && echo 0 || echo 1)"
mkdir "$tmp/real-dir"
ln -s "$tmp/real-dir" "$tmp/link-dir"
printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$tmp/link-dir/x.log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log: a symlinked log folder still exits 2" 2 "$?"
check "block log: a symlinked log folder is not written through" 0 "$([ -e "$tmp/real-dir/x.log" ] && echo 1 || echo 0)"
if command -v mkfifo >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then
  mkfifo "$tmp/fifo.log"
  printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$tmp/fifo.log" timeout 10 bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  check "block log: a FIFO at the log path exits 2 without hanging (124 means it hung)" 2 "$?"
else
  echo "SKIP block log: FIFO test (mkfifo or timeout is missing)"
fi
mkdir "$tmp/dir-as-log.log"
printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$tmp/dir-as-log.log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log: a directory at the log path still exits 2" 2 "$?"

# Codex review of e108bb2: the rotation target, an ancestor symlink, a repo under a
# symlinked folder, and a FIFO at the log path (the write is bounded, so the guard
# returns after about 2 seconds at most instead of hanging on the open).
rot_big() {
  head -c 1100000 /dev/zero | tr '\0' 'x' > "$1"
  printf '\n' >> "$1"
}
run_log() {
  printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$1" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
}
# A symlink to a folder at <log>.1: the log is not moved into it, the line is logged.
rl="$tmp/rot-link.log"
mkdir "$tmp/rot-link-dir"
rot_big "$rl"
ln -s "$tmp/rot-link-dir" "$rl.1"
run_log "$rl"
check "block log: a symlink to a folder at the rotation target still exits 2" 2 "$?"
check "block log: a symlink to a folder at the rotation target is left in place" 0 "$([ -L "$rl.1" ] && echo 0 || echo 1)"
check "block log: nothing is moved into the folder behind a rotation target symlink" 0 "$([ -z "$(ls -A "$tmp/rot-link-dir")" ] && echo 0 || echo 1)"
check "block log: with a symlink at the rotation target the log is not moved" 0 "$([ -f "$rl" ] && [ "$(wc -c < "$rl")" -gt 1048576 ] && echo 0 || echo 1)"
check "block log: with a symlink at the rotation target the line is still logged (was: grep 'git status'; now the first word ls)" 0 "$(grep -q "${tab}ls${tab}" "$rl" && echo 0 || echo 1)"
# A symlink to a regular file at <log>.1: that file is not replaced.
rl2="$tmp/rot-link2.log"
printf 'keep\n' > "$tmp/rot-link2-target"
rot_big "$rl2"
ln -s "$tmp/rot-link2-target" "$rl2.1"
run_log "$rl2"
check "block log: a symlink to a file at the rotation target still exits 2" 2 "$?"
check "block log: a symlink to a file at the rotation target is not written through" 0 "$([ "$(< "$tmp/rot-link2-target")" = "keep" ] && echo 0 || echo 1)"
check "block log: a symlink to a file at the rotation target is left in place" 0 "$([ -L "$rl2.1" ] && [ "$(readlink "$rl2.1")" = "$tmp/rot-link2-target" ] && echo 0 || echo 1)"
# A folder at <log>.1: nothing is moved into it.
rl3="$tmp/rot-dir.log"
mkdir "$rl3.1"
rot_big "$rl3"
run_log "$rl3"
check "block log: a folder at the rotation target still exits 2" 2 "$?"
check "block log: nothing is moved into a folder at the rotation target" 0 "$([ -z "$(ls -A "$rl3.1")" ] && echo 0 || echo 1)"
check "block log: with a folder at the rotation target the line is still logged (was: grep 'git status'; now the first word ls)" 0 "$(grep -q "${tab}ls${tab}" "$rl3" && echo 0 || echo 1)"
# A symlinked folder higher in the path is resolved once and the log is written there.
mkdir -p "$tmp/anc-real"
ln -s "$tmp/anc-real" "$tmp/anc-link"
run_log "$tmp/anc-link/sub/x.log"
check "block log: a symlinked ancestor folder still exits 2" 2 "$?"
check "block log: a symlinked ancestor folder is resolved and the log is written there" 0 "$([ -s "$tmp/anc-real/sub/x.log" ] && echo 0 || echo 1)"
# A repo under a symlinked folder (as /tmp is on macOS) still logs to its local/ folder.
mkdir -p "$tmp/symroot-real/repo/.kiro/hooks/scripts"
cp "$hooks/guard-shell.sh" "$tmp/symroot-real/repo/.kiro/hooks/scripts/guard-shell.sh"
ln -s "$tmp/symroot-real" "$tmp/symroot-link"
printf '%s' "$blocked_payload" | env -u COLDSPOT_GUARD_LOG bash "$tmp/symroot-link/repo/.kiro/hooks/scripts/guard-shell.sh" >/dev/null 2>&1
check "block log: a repo under a symlinked folder still exits 2" 2 "$?"
check "block log: a repo under a symlinked folder logs to its local/guard-blocks.log" 0 "$([ -s "$tmp/symroot-real/repo/local/guard-blocks.log" ] && echo 0 || echo 1)"
# A FIFO at the log path: the open would block with no reader, so the watchdog stops it.
if command -v mkfifo >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then
  mkfifo "$tmp/fifo2.log"
  fifo_start=$SECONDS
  printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$tmp/fifo2.log" timeout 10 bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  check "block log: a FIFO at the log path is bounded by the watchdog and exits 2 (124 means it hung)" 2 "$?"
  check "block log: a FIFO at the log path returns in under 8 seconds" 0 "$([ $((SECONDS - fifo_start)) -lt 8 ] && echo 0 || echo 1)"
else
  echo "SKIP block log: FIFO watchdog test (mkfifo or timeout is missing)"
fi

# Block log records no command text (IAC-517, owner decision 2026-11-24): each line is
# the UTC time, the reason, the first word and a short hash, and nothing else.
nt_log="$tmp/log-notext.log"
field4() { printf '%s' "${1##*"$tab"}"; }
have_hash=0
if command -v shasum >/dev/null 2>&1 || command -v sha256sum >/dev/null 2>&1; then have_hash=1; fi
hash12() {
  local o
  if command -v shasum >/dev/null 2>&1; then o=$(printf '%s' "$1" | shasum -a 256); else o=$(printf '%s' "$1" | sha256sum); fi
  printf '%s' "${o:0:12}"
}
fw_case() {
  # fw_case <name> <command> <expected first word> [<expected reason, default: does not start with the docker form>]
  log_case "$nt_log" "$2"
  check "block log first word: $1 exits 2" 2 "$LOG_RC"
  expect_log_file "block log first word: $1 logs four fields with first word '$3' and the exact reason (was: any reason, first line only)" "$nt_log" "$2" "${4:-$R_START}" "$3"
}
fw_case "a docker command" 'docker compose run --rm dev npm test | tail -n 5' 'docker' "$R_CHAR"
fw_case "touch" 'touch /tmp/x' 'touch'
fw_case "a command that is one word" 'ls' 'ls'
fw_case "a path word" './local-ci/gate.sh quick' './local-ci/gate.sh'
fw_case "a tab ends the first word" "git${tab}status" 'git'
fw_case "an assignment word PASSWORD=x is (other)" 'PASSWORD=x run' '(other)'
fw_case "a lower case assignment word is (other)" 'a=b run' '(other)'
fw_case "a word with a dollar sign is (other)" '$HOME/bin/x run' '(other)'
fw_case "a word with a dollar sign inside is (other)" 'a$b run' '(other)'
fw_case "a word with a quote is (other)" "'git' status" '(other)'
fw_case "a leading space gives an empty first word, so (other)" ' docker compose run --rm dev npm test' '(other)'
fw_case "a word of 32 characters is written" 'abcdefghijklmnopqrstuvwxyz012345 run' 'abcdefghijklmnopqrstuvwxyz012345'
fw_case "a word of 33 characters is (other)" 'abcdefghijklmnopqrstuvwxyz0123456 run' '(other)'
fw_case "a long secret-looking word is (other)" 'abcdefghijklmnopqrstuvwxyz0123456789ABCD' '(other)'
log_case "$nt_log" 'docker login --password sample-pass registry.example.test'
expect_not_in "block log: a command with a password logs no part of it beyond the first word" "$LOG_LINE" 'sample-pass'
expect_not_in "block log: a command with a registry name logs no part of it beyond the first word" "$LOG_LINE" 'registry.example.test'
expect_not_in "block log: no option text is written" "$LOG_LINE" '--password'
expect_log_file "block log: a command with a password logs the exact reason and only the first word, nowhere in the file" "$nt_log" "$LOG_CMD" "$R_START" docker

# (unreadable): bad JSON, and input that is empty.
for bad in '{"tool_input":' 'not json at all' ''; do
  rm -f "$nt_log"
  printf '%s' "$bad" | COLDSPOT_GUARD_LOG="$nt_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  check "block log first word: input '$bad' exits 2" 2 "$?"
  read_log "$nt_log"
  case "$bad" in
    '') UR="unreadable input: empty hook input" ;;
    '{"tool_input":') unread_reason "tool_input is not an object" ;;
    *) unread_reason "the hook input is not a JSON object" ;;
  esac
  expect_log_file "block log first word: input '$bad' logs its exact reason and (unreadable) (was: any reason, first line only)" "$nt_log" "$bad" "$UR" '(unreadable)'
done
rm -f "$nt_log"
printf '%s' "$(payload 'docker compose run --rm dev npm test | tail')" | COLDSPOT_GUARD_LOG="$nt_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
nt_lines=0
while IFS= read -r _; do nt_lines=$((nt_lines + 1)); done < "$nt_log"
check "block log: a real PATH block writes exactly one line of four fields" 1 "$nt_lines"
expect_log_file "block log: a real PATH block line has the exact reason, four fields and the docker first word (was: any reason, first line only)" "$nt_log" 'docker compose run --rm dev npm test | tail' "$R_CHAR" 'docker'

# The short hash: 12 hex characters, the same for the same command, the SHA-256 prefix.
if [ "$have_hash" -eq 1 ]; then
  log_case "$nt_log" 'touch /tmp/x'
  h1=$(field4 "$LOG_LINE")
  re='^[0-9a-f]{12}$'
  if [[ $h1 =~ $re ]]; then check "block log hash: is 12 hex characters" 0 0; else check "block log hash: is 12 hex characters" 0 1; echo "  hash was: $h1"; fi
  log_case "$nt_log" 'touch /tmp/x'
  h2=$(field4 "$LOG_LINE")
  check "block log hash: is the same for the same command" 0 "$([ "$h1" = "$h2" ] && echo 0 || echo 1)"
  log_case "$nt_log" 'touch /tmp/y'
  h3=$(field4 "$LOG_LINE")
  check "block log hash: differs for another command" 0 "$([ "$h1" != "$h3" ] && echo 0 || echo 1)"
  check "block log hash: is the first 12 characters of the SHA-256 of the command text" 0 "$([ "$h1" = "$(hash12 'touch /tmp/x')" ] && echo 0 || echo 1)"
  rm -f "$nt_log"
  printf '%s' '{"tool_input":' | COLDSPOT_GUARD_LOG="$nt_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  read_log "$nt_log"
  check "block log hash: for unreadable input is the SHA-256 prefix of the raw input" 0 "$([ "$(field4 "$LOG_LINE")" = "$(hash12 '{"tool_input":')" ] && echo 0 || echo 1)"
else
  echo "SKIP block log hash tests (no shasum or sha256sum here)"
fi
STUB_NOHASH=1 log_case "$nt_log" 'touch /tmp/x'
check "block log hash: with no hash tool on PATH the block still exits 2" 2 "$LOG_RC"
check "block log hash: is nohash when no hash tool is on PATH" 0 "$([ "$(field4 "$LOG_LINE")" = "nohash" ] && echo 0 || echo 1)"
LFP_HASH=nohash
expect_log_file "block log hash: a nohash line still has four fields, the exact reason and the first word (was: any reason, first line only)" "$nt_log" "$LOG_CMD" "$R_START" 'touch'
STUB_BADHASH=1 log_case "$nt_log" 'touch /tmp/x'
check "block log hash: is nohash when the hash tool fails" 0 "$([ "$(field4 "$LOG_LINE")" = "nohash" ] && echo 0 || echo 1)"
LFP_HASH=nohash
expect_log_file "block log hash: a failed hash tool still gives four fields, the exact reason and the first word (was: any reason, first line only)" "$nt_log" "$LOG_CMD" "$R_START" 'touch'

# Codex review of 6c279de, should fix 5: a failing or useless shasum must not stop the
# guard trying sha256sum. Each tool is tried in turn, and nohash is written only when
# none gives a valid digest.
if [ "$have_hash" -eq 1 ]; then
  STUB_BADHASH=2 log_case "$nt_log" 'touch /tmp/x'
  check "block log hash: a failing shasum beside a working sha256sum still exits 2" 2 "$LOG_RC"
  check "block log hash: a failing shasum beside a working sha256sum gives the real hash" 0 "$([ "$(field4 "$LOG_LINE")" = "$(hash12 'touch /tmp/x')" ] && echo 0 || echo 1)"
  STUB_BADHASH=3 log_case "$nt_log" 'touch /tmp/x'
  check "block log hash: a shasum with no digest beside a working sha256sum gives the real hash" 0 "$([ "$(field4 "$LOG_LINE")" = "$(hash12 'touch /tmp/x')" ] && echo 0 || echo 1)"
else
  echo "SKIP block log hash fallback tests (no shasum or sha256sum here)"
fi

# The deadline needs sleep and the worker needs ls: without either, nothing is logged
# (no file is created, and the guard returns at once even with a FIFO at the log path).
STUB_NOSLEEP=1 log_case "$nt_log" 'touch /tmp/x'
check "block log deadline: with no sleep the block still exits 2" 2 "$LOG_RC"
check "block log deadline: with no sleep nothing is logged" 0 "$([ -e "$nt_log" ] && echo 1 || echo 0)"
STUB_NOLS=1 log_case "$nt_log" 'touch /tmp/x'
check "block log deadline: with no ls the block still exits 2" 2 "$LOG_RC"
check "block log deadline: with no ls nothing is logged (no empty file is created)" 0 "$([ -e "$nt_log" ] && echo 1 || echo 0)"
STUB_NOMKTEMP=1 log_case "$nt_log" 'touch /tmp/x'
check "block log deadline: with no mktemp the block still exits 2" 2 "$LOG_RC"
check "block log deadline: with no mktemp nothing is logged (no empty file is created)" 0 "$([ -e "$nt_log" ] && echo 1 || echo 0)"
STUB_NORM=1 log_case "$nt_log" 'touch /tmp/x'
check "block log deadline: with no rm the block still exits 2" 2 "$LOG_RC"
check "block log deadline: with no rm nothing is logged (no empty file is created)" 0 "$([ -e "$nt_log" ] && echo 1 || echo 0)"
timeout_bin=$(command -v timeout || true)
if command -v mkfifo >/dev/null 2>&1 && [ -n "$timeout_bin" ]; then
  STUB_NOSLEEP=1 make_stub_dir
  rm -f "$tmp/fifo-nosleep.log"
  mkfifo "$tmp/fifo-nosleep.log"
  ns_start=$SECONDS
  STUB_CMD="touch /tmp/x" COLDSPOT_GUARD_LOG="$tmp/fifo-nosleep.log" PATH="$STUB_DIR" "$timeout_bin" 10 "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
  check "block log deadline: with no sleep and a FIFO at the log path the guard exits 2 (124 means it waited for ever)" 2 "$?"
  check "block log deadline: with no sleep and a FIFO the guard returns at once" 0 "$([ $((SECONDS - ns_start)) -lt 2 ] && echo 0 || echo 1)"
  # No logging process survives a FIFO at the log path. A writer still blocked in its
  # open is released when a reader opens the FIFO, and cat then ends at once (exit 0).
  # With none left, cat waits for a writer until timeout stops it (exit 124).
  mkfifo "$tmp/fifo-survivor.log"
  printf '%s' "$blocked_payload" | COLDSPOT_GUARD_LOG="$tmp/fifo-survivor.log" "$timeout_bin" 10 bash "$hooks/guard-shell.sh" >/dev/null 2>&1
  check "block log deadline: a FIFO at the log path exits 2 before the survivor check" 2 "$?"
  "$timeout_bin" 2 cat "$tmp/fifo-survivor.log" >/dev/null 2>&1
  check "block log deadline: no logging process survives a FIFO at the log path (124: nothing was left waiting; 0: a writer was)" 124 "$?"
else
  echo "SKIP block log deadline: FIFO tests (mkfifo or timeout is missing)"
fi

# Cap: a log over 1 MiB is renamed to <log>.1 and a new log starts.
make_stub_dir
big="$tmp/log-big.log"
rm -f "$big" "$big.1"
head -c 1100000 /dev/zero | tr '\0' 'x' > "$big"
printf '\n' >> "$big"
STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$big" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
check "block log: a block over the size cap still exits 2" 2 "$?"
check "block log: the old log over 1 MiB moved to .1" 0 "$([ -f "$big.1" ] && [ "$(wc -c < "$big.1")" -gt 1048576 ] && echo 0 || echo 1)"
big_lines=0
while IFS= read -r _; do big_lines=$((big_lines + 1)); done < "$big"
check "block log: a new log starts with the one new line" 1 "$big_lines"
printf 'older\n' > "$big.1"
head -c 1100000 /dev/zero | tr '\0' 'x' > "$big"
STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$big" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
check "block log: a second rotation replaces the older .1" 0 "$([ "$(wc -c < "$big.1")" -gt 1048576 ] && echo 0 || echo 1)"
small="$tmp/log-small.log"
printf 'one\n' > "$small"
rm -f "$small.1"
STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$small" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
check "block log: a small log is not rotated" 0 "$([ -e "$small.1" ] && echo 1 || echo 0)"

# Codex review of 6c279de, should fix 4: GNU ls reports sizes in other units when
# LS_BLOCK_SIZE or BLOCK_SIZE is set (LS_BLOCK_SIZE=1024 shows a 2 MiB file as 2048 in the
# size field of ls -l). The size check must still count bytes, so a 2 MiB log rotates.
# Round 2 (Codex review of f3b82a2, nit 7): BLOCKSIZE does not change GNU ls -l sizes, so
# the BLOCKSIZE run cannot show that the worker unsets it. The guard still unsets all
# three, and the run stays, named for what it can show.
for lsvar in LS_BLOCK_SIZE BLOCK_SIZE BLOCKSIZE; do
  lsnote=""
  [ "$lsvar" != BLOCKSIZE ] || lsnote=" (GNU ls -l sizes ignore BLOCKSIZE, so this run does not prove the unset)"
  make_stub_dir
  lsb="$tmp/log-lsblock.log"
  rm -f "$lsb" "$lsb.1"
  head -c 2097152 /dev/zero | tr '\0' 'x' > "$lsb"
  printf '\n' >> "$lsb"
  env "$lsvar=1024" STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$lsb" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
  check "block log: with $lsvar=1024 set, a 2 MiB log still exits 2$lsnote" 2 "$?"
  check "block log: with $lsvar=1024 set, a 2 MiB log still rotates to .1$lsnote" 0 "$([ -f "$lsb.1" ] && [ "$(wc -c < "$lsb.1")" -gt 2000000 ] && echo 0 || echo 1)"
  check "block log: with $lsvar=1024 set, the new log holds the one new line$lsnote" 0 "$([ "$(wc -l < "$lsb")" -eq 1 ] && echo 0 || echo 1)"
done

# Codex review of 6c279de, should fix 3: one deadline of about 2 seconds covers the hash,
# the size check, the rotation, the open and the write. A hung tool must not stall the
# hook, the guard still exits 2, and every process the logging started is killed.
# proc_alive <pid>: 0 when the process exists and is not a zombie (a zombie has ended).
proc_alive() {
  local st
  [ -n "$1" ] || return 1
  if [ -r "/proc/$1/stat" ]; then
    st=$(< "/proc/$1/stat") 2>/dev/null || return 1
    st="${st##*) }"
    st="${st%% *}"
    case "$st" in Z|X|'') return 1 ;; esac
    return 0
  fi
  kill -0 "$1" 2>/dev/null
}
# stubs_dead <pid file>: 0 when every recorded process is gone within about 1 second.
stubs_dead() {
  local i p alive
  for i in 1 2 3 4 5 6 7 8 9 10; do
    alive=0
    if [ -f "$1" ]; then
      while IFS= read -r p; do
        if proc_alive "$p"; then alive=1; fi
      done < "$1"
    fi
    [ "$alive" -eq 0 ] && return 0
    sleep 0.1
  done
  return 1
}
# hang_stub <tool> <pid file> [<case pattern for "$*">]: replaces a stub tool by a script
# that records its pid and then sleeps 10 seconds. With a pattern it hangs only when the
# arguments match, and runs the real tool otherwise.
hang_stub() {
  local tool="$1" pidf="$2" pat="${3:-}" real_tool real_sleep
  real_tool=$(command -v "$tool" || true)
  real_sleep=$(command -v sleep)
  rm -f "$STUB_DIR/$tool"
  {
    echo '#!/bin/bash'
    if [ -n "$pat" ]; then echo "case \"\$*\" in $pat) ;; *) exec \"$real_tool\" \"\$@\" ;; esac"; fi
    echo "echo \$\$ >> \"$pidf\""
    echo "exec \"$real_sleep\" 10"
  } > "$STUB_DIR/$tool"
  chmod +x "$STUB_DIR/$tool"
}
# deadline_case <name> <tool: shasum for both hash tools> <case pattern or empty> <log before: none, small or big>
deadline_case() {
  local name="$1" tool="$2" pat="$3" prep="$4" pidf="$tmp/hang-pids.txt" lf="$tmp/log-deadline.log" start rc elapsed
  make_stub_dir
  rm -f "$pidf" "$lf" "$lf.1"
  hang_stub "$tool" "$pidf" "$pat"
  if [ "$tool" = shasum ]; then hang_stub sha256sum "$pidf" "$pat"; fi
  case "$prep" in
    small) printf 'one\n' > "$lf" ;;
    big) rot_big "$lf" ;;
  esac
  start=$SECONDS
  STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$lf" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
  rc=$?
  elapsed=$((SECONDS - start))
  check "block log deadline: $name: the guard still exits 2" 2 "$rc"
  check "block log deadline: $name: the guard returns within about 3 seconds (it took $elapsed)" 0 "$([ "$elapsed" -le 3 ] && echo 0 || echo 1)"
  check "block log deadline: $name: the stub tool ran (so the test reached the hang)" 0 "$([ -s "$pidf" ] && echo 0 || echo 1)"
  check "block log deadline: $name: no stub process survives" 0 "$(stubs_dead "$pidf" && echo 0 || echo 1)"
}
deadline_case "a hash tool that hangs" shasum '' none
deadline_case "an ls size check that hangs" ls '"-ln "*' small
deadline_case "an mv rotation that hangs" mv '' big
deadline_case "an ls inode check after the open that hangs" ls '"-i "*|"-iL "*' none

# Codex review of f3b82a2, should fix 1: once the deadline fires, the watchdog must finish
# killing the worker's child even when the parent signals it meanwhile. After the deadline
# the watchdog kills the worker, and the parent (whose wait on the worker then returns)
# sends TERM to the watchdog. An exported kill function (bash imports it) pauses 0.3
# seconds after every kill, so that TERM lands before the watchdog kills the child. The
# old watchdog exited on that TERM and left the hung hash tool running.
make_stub_dir
race_pids="$tmp/race-pids.txt"
race_log="$tmp/log-race.log"
rm -f "$race_pids" "$race_log"
hang_stub shasum "$race_pids" ''
hang_stub sha256sum "$race_pids" ''
race_start=$SECONDS
(
  kill() { builtin kill "$@"; local krc=$?; command sleep 0.3; return "$krc"; }
  export -f kill
  STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$race_log" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
)
race_rc=$?
race_elapsed=$((SECONDS - race_start))
check "block log deadline: a TERM to the watchdog after the deadline: the guard still exits 2" 2 "$race_rc"
check "block log deadline: a TERM to the watchdog after the deadline: the guard returns within about 3 seconds (it took $race_elapsed)" 0 "$([ "$race_elapsed" -le 3 ] && echo 0 || echo 1)"
check "block log deadline: a TERM to the watchdog after the deadline: the stub tool ran (so the test reached the hang)" 0 "$([ -s "$race_pids" ] && echo 0 || echo 1)"
check "block log deadline: a TERM to the watchdog after the deadline: no stub process survives (the watchdog finished the kill)" 0 "$(stubs_dead "$race_pids" && echo 0 || echo 1)"

# Codex review of f3b82a2, should fix 2: the hash tool's output must not stay on disk. A
# faulty tool that echoes its input and exits 1 would leave the command text in the
# output file. The ls stub runs after the hash step and reports a non-empty hash file in
# the guard's private folder (found through TMPDIR). The guard must have removed it by then.
STUB_NOHASH=1 make_stub_dir
leak_tmp="$tmp/leak-tmp"
leak_file="$tmp/leak-seen.txt"
leak_log="$tmp/log-leak.log"
mkdir -p "$leak_tmp"
rm -f "$leak_file" "$leak_log"
printf 'one\n' > "$leak_log"
real_ls=$(command -v ls)
for leak_tool in shasum sha256sum; do
  printf '#!/bin/bash\nIFS= read -r -d "" in\nprintf "%%s\\n" "$in"\nexit 1\n' > "$STUB_DIR/$leak_tool"
  chmod +x "$STUB_DIR/$leak_tool"
done
rm -f "$STUB_DIR/ls"
{
  echo '#!/bin/bash'
  echo "for f in \"$leak_tmp\"/coldspot-guard.*/hash; do [ -s \"\$f\" ] && echo leak >> \"$leak_file\"; done"
  echo "exec \"$real_ls\" \"\$@\""
} > "$STUB_DIR/ls"
chmod +x "$STUB_DIR/ls"
TMPDIR="$leak_tmp" STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$leak_log" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
check "block log hash file: a hash tool that echoes its input and fails: the guard still exits 2" 2 "$?"
check "block log hash file: the hash tool's output file is gone before the next step (a leak would hold the command text)" 0 "$([ -e "$leak_file" ] && echo 1 || echo 0)"
check "block log hash file: the stub ls ran after the hash step (so the test looked)" 0 "$([ -f "$leak_log" ] && [ "$(wc -l < "$leak_log")" -eq 2 ] && echo 0 || echo 1)"
read_log "$leak_log"
leak_last="${LOG_LINE##*"$nl"}"
check "block log hash file: the line after a failed echoing tool says nohash" 0 "$([ "$(field4 "$leak_last")" = "nohash" ] && echo 0 || echo 1)"
# A normal block does not wait for the deadline, and the watchdog's own sleep is stopped.
make_stub_dir
sl_pids="$tmp/sleepers.txt"
rm -f "$sl_pids" "$tmp/log-speed.log"
real_sleep=$(command -v sleep)
rm -f "$STUB_DIR/sleep"
printf '#!/bin/bash\necho $$ >> "%s"\nexec "%s" "$@"\n' "$sl_pids" "$real_sleep" > "$STUB_DIR/sleep"
chmod +x "$STUB_DIR/sleep"
speed_start=$SECONDS
for speed_i in 1 2 3; do
  STUB_CMD="ls status" COLDSPOT_GUARD_LOG="$tmp/log-speed.log" PATH="$STUB_DIR" "$STUB_DIR/bash" "$hooks/guard-shell.sh" <<< "$good_json" >/dev/null 2>&1
  check "block log deadline: a normal block ($speed_i of 3) exits 2" 2 "$?"
done
speed_elapsed=$((SECONDS - speed_start))
check "block log deadline: three normal blocks do not wait for the deadline (they took $speed_elapsed seconds, a wait would be 6)" 0 "$([ "$speed_elapsed" -le 2 ] && echo 0 || echo 1)"
check "block log deadline: the watchdog's sleep ran (so the test saw it)" 0 "$([ -s "$sl_pids" ] && echo 0 || echo 1)"
check "block log deadline: no watchdog sleep survives a normal block" 0 "$(stubs_dead "$sl_pids" && echo 0 || echo 1)"
speed_lines=0
while IFS= read -r _; do speed_lines=$((speed_lines + 1)); done < "$tmp/log-speed.log"
check "block log deadline: the three normal blocks wrote three lines" 3 "$speed_lines"

# Codex review of 6c279de, nit 9: when date fails the time field is the literal unknown-time.
STUB_BADDATE=1 log_case "$nt_log" 'touch /tmp/x'
check "block log: with a failing date the block still exits 2" 2 "$LOG_RC"
bd_tabs="${LOG_LINE//[!$tab]/}"
check "block log: with a failing date the line still has four fields" 3 "${#bd_tabs}"
check "block log: with a failing date the time field is unknown-time" 0 "$([ "${LOG_LINE%%"$tab"*}" = "unknown-time" ] && echo 0 || echo 1)"
# Codex review of f3b82a2, should fix 4: the same whole-file assertion as the other log
# tests (one line, four fields, exact reason and first word, no extra bytes, real hash).
LFP_TIME=unknown-time
expect_log_file "block log: with a failing date the whole file is one line with unknown-time, the exact reason and only the first word" "$nt_log" "$LOG_CMD" "$R_START" touch

# The default log path is checked by running a copy of the guard in a fake repo
# layout, not by reading the source text.
fake="$tmp/fake-repo"
mkdir -p "$fake/.kiro/hooks/scripts"
cp "$hooks/guard-shell.sh" "$fake/.kiro/hooks/scripts/guard-shell.sh"
printf '%s' "$blocked_payload" | env -u COLDSPOT_GUARD_LOG bash "$fake/.kiro/hooks/scripts/guard-shell.sh" >/dev/null 2>&1
check "block log: the default path run exits 2" 2 "$?"
check "block log: the default path is local/guard-blocks.log in the repo" 0 "$([ -f "$fake/local/guard-blocks.log" ] && echo 0 || echo 1)"

# Default path behavior (round 3, item 3): the same copy run with HOME and the
# working directory pointed at other empty folders, so a log path built from either
# would land there. The log must land only in the copy's local/guard-blocks.log.
# This overlaps the test above; it adds the "nowhere else" check.
rm -rf "$fake/local"
mkdir -p "$tmp/other-home" "$tmp/other-cwd"
(cd "$tmp/other-cwd" && printf '%s' "$blocked_payload" | env -u COLDSPOT_GUARD_LOG HOME="$tmp/other-home" bash "$fake/.kiro/hooks/scripts/guard-shell.sh" >/dev/null 2>&1)
check "block log: default path behavior: the run exits 2" 2 "$?"
check "block log: default path behavior: the line lands in the repo copy's local/guard-blocks.log" 0 "$([ -s "$fake/local/guard-blocks.log" ] && echo 0 || echo 1)"
other_files=$(find "$tmp/other-home" "$tmp/other-cwd" -type f 2>/dev/null)
check "block log: default path behavior: nothing is written under HOME or the working directory" 0 "$([ -z "$other_files" ] && echo 0 || echo 1)"

# Timeout reason. The guard reads stdin for 2 seconds at most.
# Bash 4 and later (the container's bash 5): the read status alone decides, so a
# timeout is "timed out reading the hook input" and a close with no data, even after
# 1.5 seconds, is "empty hook input". Bash 3.x (macOS): a timeout and a late empty
# close cannot be told apart, so the message says "a timeout or an empty input".
# The bash 3.2 branches below are checked only by the reviewer on the Mac, never here.
timeout_err="$tmp/timeout-err.txt"
if [ "${BASH_VERSINFO[0]}" -ge 4 ]; then
  # The writer waits past the deadline, then sends a valid allowed payload. A guard
  # without -t 2 would wait for it and exit 0, so this fails if the timeout is gone.
  { sleep 3; printf '%s' "$good_json"; } | bash "$hooks/guard-shell.sh" >/dev/null 2>"$timeout_err"
  check "guard-shell: a payload that arrives after the 2 second deadline exits 2" 2 "$?"
  timeout_msg=$(< "$timeout_err")
  expect_in "guard-shell: a late payload names the timeout reason" "$timeout_msg" "timed out reading the hook input"
  expect_not_in "guard-shell: a late payload is not reported as empty input" "$timeout_msg" "empty hook input"
  # A writer that closes with no data after 1.5 seconds is empty input, not a timeout.
  sleep 1.5 | bash "$hooks/guard-shell.sh" >/dev/null 2>"$timeout_err"
  check "guard-shell: stdin closed with no data after 1.5 seconds exits 2" 2 "$?"
  timeout_msg=$(< "$timeout_err")
  expect_in "guard-shell: stdin closed with no data after 1.5 seconds is reported as empty input" "$timeout_msg" "empty hook input"
else
  { sleep 3; printf '%s' "$good_json"; } | bash "$hooks/guard-shell.sh" >/dev/null 2>"$timeout_err"
  check "guard-shell: a payload that arrives after the 2 second deadline exits 2" 2 "$?"
  timeout_msg=$(< "$timeout_err")
  expect_in "guard-shell: a late payload names the 2 second wait (bash 3.x wording)" "$timeout_msg" "no hook input within about 2 seconds (a timeout or an empty input)"
  sleep 1.5 | bash "$hooks/guard-shell.sh" >/dev/null 2>"$timeout_err"
  check "guard-shell: stdin closed with no data after 1.5 seconds exits 2" 2 "$?"
fi
printf '' | bash "$hooks/guard-shell.sh" >/dev/null 2>"$timeout_err"
check "guard-shell: closed empty stdin exits 2" 2 "$?"
timeout_msg=$(< "$timeout_err")
expect_in "guard-shell: closed empty stdin is reported as empty input" "$timeout_msg" "empty hook input"

# Codex review of 6c279de, should fix 6: an input that was cut (at a NUL byte, or by the
# timeout) is only partly read, so a hash of what was read says nothing about the whole
# input. The block log then writes nohash. A complete input still gets its hash (above).
nul_log="$tmp/log-nulhash.log"
rm -f "$nul_log"
printf 'abc\0x' | COLDSPOT_GUARD_LOG="$nul_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log hash: input cut at a NUL byte still exits 2" 2 "$?"
read_log "$nul_log"
check "block log hash: input cut at a NUL byte logs nohash (was: the hash of the prefix abc)" 0 "$([ "$(field4 "$LOG_LINE")" = "nohash" ] && echo 0 || echo 1)"
LFP_HASH=nohash
expect_log_file "block log hash: input cut at a NUL byte logs the exact reason and (unreadable)" "$nul_log" 'abc' "unreadable input: NUL byte in the hook input" '(unreadable)'
rm -f "$nul_log"
printf '%s\0%s' "$good_json" 'trailing' | COLDSPOT_GUARD_LOG="$nul_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
read_log "$nul_log"
check "block log hash: a complete object followed by a NUL logs nohash" 0 "$([ "$(field4 "$LOG_LINE")" = "nohash" ] && echo 0 || echo 1)"
rm -f "$nul_log"
{ printf 'abc'; sleep 3; } | COLDSPOT_GUARD_LOG="$nul_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log hash: input read only partly before the timeout still exits 2" 2 "$?"
read_log "$nul_log"
check "block log hash: input read only partly before the timeout logs nohash (was: the hash of the prefix abc)" 0 "$([ "$(field4 "$LOG_LINE")" = "nohash" ] && echo 0 || echo 1)"
if [ "${BASH_VERSINFO[0]}" -ge 4 ]; then
  LFP_HASH=nohash
  expect_log_file "block log hash: the timeout line logs the exact reason and (unreadable)" "$nul_log" 'abc' "unreadable input: timed out reading the hook input" '(unreadable)'
else
  LFP_HASH=nohash
  expect_log_file "block log hash: the timeout line logs the exact reason and (unreadable) (bash 3.x wording)" "$nul_log" 'abc' "unreadable input: no hook input within about 2 seconds (a timeout or an empty input)" '(unreadable)'
fi

# A normal block writes one log line, on a real PATH with no stubs. On macOS the old
# identity check ([ "$path" -ef /dev/fd/9 ], always false there) left the log empty
# while the container run passed, so this test fails there if a block logs nothing.
# The container (Linux) cannot show that failure; the reviewer's Mac run does.
real_log="$tmp/log-real-path.log"
rm -f "$real_log"
printf '%s' "$(payload 'touch /tmp/x')" | COLDSPOT_GUARD_LOG="$real_log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
check "block log: a normal block on the real PATH exits 2" 2 "$?"
real_lines=0
[ -f "$real_log" ] && while IFS= read -r _; do real_lines=$((real_lines + 1)); done < "$real_log"
check "block log: a normal block on the real PATH writes one log line (fails on macOS if the identity check breaks)" 1 "$real_lines"
expect_log_file "block log: a normal block on the real PATH logs the exact reason and only the first word" "$real_log" 'touch /tmp/x' "$R_START" 'touch'

# The log helper itself (Codex review of 6c279de, blocking 1). A guard that puts command
# text in the reason, or writes an extra line that holds command text, must fail
# expect_log_file. Each mutant is a copy of the guard with one whole line replaced
# (compared as plain text, indentation ignored), so a refactor that moves the line
# makes these fail with "the edit did not apply" instead of passing silently.
# mutate_guard <out file> <exact line (no indentation)> <replacement line>: 0 if applied.
mutate_guard() {
  local out="$1" target="$2" repl="$3" line trimmed hit=1
  : > "$out"
  while IFS= read -r line || [ -n "$line" ]; do
    trimmed="${line#"${line%%[![:space:]]*}"}"
    if [ "$trimmed" = "$target" ]; then
      printf '%s\n' "$repl" >> "$out"
      hit=0
    else
      printf '%s\n' "$line" >> "$out"
    fi
  done < "$hooks/guard-shell.sh"
  return "$hit"
}
mutant_check() {
  local name="$1" want="$2" target="$3" repl="$4" mf="$tmp/mutant-guard.sh" mlog="$tmp/log-mutant.log" cmd='docker login -p sample-pass registry.example.com'
  if ! mutate_guard "$mf" "$target" "$repl"; then
    check "block log helper: the mutant '$name' was built (the edit did not apply)" 0 1
    return 0
  fi
  rm -f "$mlog"
  printf '%s' "$(payload "$cmd")" | COLDSPOT_GUARD_LOG="$mlog" bash "$mf" >/dev/null 2>&1
  check "block log helper: the mutant '$name' still exits 2" 2 "$?"
  # Codex review of f3b82a2, should fix 3: a missing log must not count as catching the
  # mutant. The mutant must still write a log, and the helper must fail on the check
  # built for that mutation (its message starts with $want).
  check "block log helper: the mutant '$name' still wrote a log" 0 "$([ -s "$mlog" ] && echo 0 || echo 1)"
  log_file_problem "$mlog" "$cmd" "$R_START" docker
  if [ -n "$LFP" ]; then
    check "block log helper: the mutant '$name' is caught ($LFP)" 0 0
  else
    check "block log helper: the mutant '$name' is caught" 0 1
  fi
  case "$LFP" in
    "$want"*) check "block log helper: the mutant '$name' fails on the expected check ('$want')" 0 0 ;;
    *) check "block log helper: the mutant '$name' fails on the expected check ('$want')" 0 1; echo "  the helper said: $LFP" ;;
  esac
}
mutant_check "reason carries the last word of the command" "the reason is" \
  'line="${ts}${tab}${reason}${tab}${FW}${tab}${HASH}"' \
  'line="${ts}${tab}${reason} ${text##* }${tab}${FW}${tab}${HASH}"'
mutant_check "reason carries the whole command" "the reason is" \
  'line="${ts}${tab}${reason}${tab}${FW}${tab}${HASH}"' \
  'line="${ts}${tab}${reason} ${text}${tab}${FW}${tab}${HASH}"'
mutant_check "a second line is written" "the log file has 2 lines" \
  '[ "$ino_path" = "$ino_fd" ] && printf '\''%s\n'\'' "$line" >&9' \
  '[ "$ino_path" = "$ino_fd" ] && printf '\''%s\n%s\n'\'' "$line" "extra line: $line" >&9'
# The helper's own whole-file checks (Codex review of f3b82a2, should fix 4): a NUL byte
# that bash read would drop, a missing final newline, and a hash that is not the real
# digest prefix must each be reported by their own message.
lfp_h=""
lfp_cmd='touch /tmp/x'
lfp_hash12 "$lfp_cmd"
lfp_h="$LFP_D"
if [ -n "$lfp_h" ]; then
  lfp_good="2026-11-24T10:00:00Z${tab}${R_START}${tab}touch${tab}${lfp_h}"
  printf '%s\n' "$lfp_good" > "$tmp/lfp-ok.log"
  log_file_problem "$tmp/lfp-ok.log" "$lfp_cmd" "$R_START" touch
  check "block log helper: a correct line with the real digest prefix is accepted" 0 "$([ -z "$LFP" ] && echo 0 || echo 1)"
  printf '%s\n\0' "$lfp_good" > "$tmp/lfp-nul.log"
  log_file_problem "$tmp/lfp-nul.log" "$lfp_cmd" "$R_START" touch
  case "$LFP" in
    *"a NUL byte or a missing final newline"*) check "block log helper: a NUL byte after the line is reported (bash read would drop it)" 0 0 ;;
    *) check "block log helper: a NUL byte after the line is reported (bash read would drop it)" 0 1; echo "  the helper said: $LFP" ;;
  esac
  printf '%s' "$lfp_good" > "$tmp/lfp-nonl.log"
  log_file_problem "$tmp/lfp-nonl.log" "$lfp_cmd" "$R_START" touch
  case "$LFP" in
    *"a NUL byte or a missing final newline"*) check "block log helper: a missing final newline is reported" 0 0 ;;
    *) check "block log helper: a missing final newline is reported" 0 1; echo "  the helper said: $LFP" ;;
  esac
  printf '%s\n' "2026-11-24T10:00:00Z${tab}${R_START}${tab}touch${tab}aaaaaaaaaaaa" > "$tmp/lfp-hash.log"
  log_file_problem "$tmp/lfp-hash.log" "$lfp_cmd" "$R_START" touch
  case "$LFP" in
    *"expected the SHA-256 prefix"*) check "block log helper: a hash that is not the real digest prefix is reported" 0 0 ;;
    *) check "block log helper: a hash that is not the real digest prefix is reported" 0 1; echo "  the helper said: $LFP" ;;
  esac
else
  echo "SKIP block log helper whole-file self-tests (no sha256sum or shasum here)"
fi
# And the helper still accepts an honest log: the same fixture run on the real guard.
rm -f "$tmp/log-mutant.log"
printf '%s' "$(payload 'docker login -p sample-pass registry.example.com')" | COLDSPOT_GUARD_LOG="$tmp/log-mutant.log" bash "$hooks/guard-shell.sh" >/dev/null 2>&1
expect_log_file "block log helper: the real guard's log for the same command is accepted" "$tmp/log-mutant.log" 'docker login -p sample-pass registry.example.com' "$R_START" docker

# Eval: every case in scripts/guard-cases.tsv on both readers (scripts/guard-run.sh).
# The no-jq reader blocks any input whose JSON form needs a backslash, so for an
# allow case that needs one, that reader is expected to block. When jq is not
# installed (the dev image has none), only the no-jq reader runs.
# A malformed row is a failure, never a block: not exactly two tabs, a label that is
# not allow or block, an empty source or an empty command. (An empty command
# is not a case worth keeping: the guard blocks it as unreadable input.) A result of
# bad-encoding or error:<code> from the runner is also a failure, because it never
# equals the expected allow or block.
cases_file="$root/scripts/guard-cases.tsv"
pct() {
  if [ "$2" -eq 0 ]; then printf '0.0'; return 0; fi
  local t=$(( $1 * 1000 / $2 ))
  printf '%d.%d' $((t / 10)) $((t % 10))
}
# eval_cases <cases file> <print or quiet>: sets eval_misses and the counters.
eval_cases() {
  local cfile="$1" mode="$2" line rest label source command lineno=0 idx want src ok_case want_fb r_jq r_fb r_esc tabs tabc=$'\t'
  eval_labels=()
  eval_sources=()
  eval_cmds=()
  eval_misses=0
  : > "$tmp/eval-cmds.txt"
  while IFS= read -r line || [ -n "$line" ]; do
    lineno=$((lineno + 1))
    case "$line" in ""|"#"*) continue ;; esac
    tabs="${line//[!$tabc]/}"
    if [ "${#tabs}" -ne 2 ]; then
      echo "EVAL MALFORMED ROW (a row needs exactly two tabs, found ${#tabs}) line $lineno: $line"
      eval_misses=$((eval_misses + 1))
      continue
    fi
    label="${line%%$'\t'*}"
    rest="${line#*$'\t'}"
    source="${rest%%$'\t'*}"
    command="${rest#*$'\t'}"
    case "$label" in
      allow|block) ;;
      *)
        echo "EVAL MALFORMED ROW (unknown label '$label') line $lineno: $command"
        eval_misses=$((eval_misses + 1))
        continue
        ;;
    esac
    if [ -z "$source" ]; then
      echo "EVAL MALFORMED ROW (empty source) line $lineno: $command"
      eval_misses=$((eval_misses + 1))
      continue
    fi
    if [ -z "$command" ]; then
      echo "EVAL MALFORMED ROW (empty command) line $lineno"
      eval_misses=$((eval_misses + 1))
      continue
    fi
    eval_labels+=("$label")
    eval_sources+=("$source")
    eval_cmds+=("$command")
    printf '%s\n' "$command" >> "$tmp/eval-cmds.txt"
  done < "$cfile"
  eval_total=${#eval_labels[@]}
  bash "$root/scripts/guard-run.sh" < "$tmp/eval-cmds.txt" > "$tmp/eval-results.txt"
  eval_rc=$?
  eval_allow_total=0; eval_allow_ok=0; eval_block_total=0; eval_block_ok=0
  eval_normal=0; eval_owner=0; eval_fb_limited=0; eval_jq_ran=0
  idx=0
  while IFS=$'\t' read -r r_jq r_fb r_esc; do
    [ "$idx" -lt "$eval_total" ] || break
    want="${eval_labels[$idx]}"
    src="${eval_sources[$idx]}"
    ok_case=1
    want_fb="$want"
    if [ "$want" = "allow" ] && [ "$r_esc" = "1" ]; then want_fb="block"; eval_fb_limited=$((eval_fb_limited + 1)); fi
    if [ "$r_jq" != "skip" ]; then
      eval_jq_ran=1
      if [ "$r_jq" != "$want" ]; then
        ok_case=0; echo "EVAL MISS (jq reader) expected $want, got $r_jq [$src]: ${eval_cmds[$idx]}"
      fi
    fi
    if [ "$r_fb" != "$want_fb" ]; then
      ok_case=0; echo "EVAL MISS (no-jq reader) expected $want_fb, got $r_fb [$src]: ${eval_cmds[$idx]}"
    fi
    if [ "$want" = "allow" ]; then
      eval_allow_total=$((eval_allow_total + 1)); eval_allow_ok=$((eval_allow_ok + ok_case))
    else
      eval_block_total=$((eval_block_total + 1)); eval_block_ok=$((eval_block_ok + ok_case))
      case "$src" in
        *", normal") eval_normal=$((eval_normal + 1)) ;;
        *", owner-run") eval_owner=$((eval_owner + 1)) ;;
      esac
    fi
    [ "$ok_case" -eq 1 ] || eval_misses=$((eval_misses + 1))
    idx=$((idx + 1))
  done < "$tmp/eval-results.txt"
  if [ "$idx" -ne "$eval_total" ] || [ "$eval_rc" -ne 0 ] || [ "$eval_total" -eq 0 ]; then
    echo "EVAL the runner returned $idx results for $eval_total cases (exit $eval_rc)"
    eval_misses=$((eval_misses + 1))
  fi
  if [ "$mode" = "print" ]; then
    echo "guard eval: allow $eval_allow_ok/$eval_allow_total ($(pct "$eval_allow_ok" "$eval_allow_total")%), block $eval_block_ok/$eval_block_total ($(pct "$eval_block_ok" "$eval_block_total")%), normal commands blocked: $eval_normal, owner-run blocked: $eval_owner"
    if [ "$eval_jq_ran" -eq 1 ]; then
      echo "guard eval readers: jq and no-jq ($eval_fb_limited allow cases need a JSON backslash, so the no-jq reader blocks them)"
    else
      echo "guard eval readers: no-jq only, jq is not installed here, so the jq reader was not run ($eval_fb_limited allow cases need a JSON backslash, so the no-jq reader blocks them)"
    fi
  fi
  return 0
}
eval_cases "$cases_file" print
check "guard eval: every case matches its label" 0 "$eval_misses"

# A malformed row must fail the eval (it must not pass as a block).
bad_cases="$tmp/bad-cases.tsv"
eval_expect_miss() {
  local name="$1" row="$2"
  printf '%s\n' "$row" > "$bad_cases"
  eval_cases "$bad_cases" quiet >/dev/null
  if [ "$eval_misses" -ge 1 ]; then check "guard eval: $name fails the eval" 0 0; else check "guard eval: $name fails the eval" 0 1; fi
}
printf 'block\ttest-hooks\tdocker compose run --rm dev npm test | tail\n' > "$bad_cases"
eval_cases "$bad_cases" quiet >/dev/null
check "guard eval: a well-formed block row passes the eval" 0 "$eval_misses"
eval_expect_miss "a row with two fields" "$(printf 'block\tonly-two-fields')"
eval_expect_miss "a row with one field" "block"
eval_expect_miss "a row with an empty command" "$(printf 'block\ttest-hooks\t')"
eval_expect_miss "a row with an unknown label" "$(printf 'maybe\ttest-hooks\tdocker compose run --rm dev npm test')"
eval_expect_miss "a row with a bad encoding" "$(printf 'block\ttest-hooks\tdocker compose run --rm dev echo \\q')"
eval_expect_miss "an allow row whose guard answer is a block" "$(printf 'allow\ttest-hooks\tdocker compose run --rm dev npm test | tail')"
# Codex review of e108bb2: a row has exactly two tabs and a non-empty source. A fourth
# column used to fold into the command, which then blocked and got credit.
eval_expect_miss "a four-column block row whose command alone would be allowed" "$(printf 'block\treview\tdocker compose run --rm dev npm test\tnote')"
eval_expect_miss "a four-column allow row" "$(printf 'allow\treview\tdocker compose run --rm dev npm test\tnote')"
eval_expect_miss "a block row with a trailing tab" "$(printf 'block\treview\tdocker compose run --rm dev npm test | tail\t')"
eval_expect_miss "a block row with an empty source" "$(printf 'block\t\tdocker compose run --rm dev npm test | tail')"
eval_expect_miss "an allow row with an empty source" "$(printf 'allow\t\tdocker compose run --rm dev npm test')"
# A form feed inside a single-quoted run is legal under the grammar. guard-run.sh must
# write it as \u000c (so the JSON needs a backslash: the escapes column is 1), not raw.
for ctl in $'\x0c' $'\x01' $'\x7f'; do
  ctl_row=$(printf "docker compose run --rm dev echo '%s'" "$ctl" | bash "$root/scripts/guard-run.sh")
  ctl_esc="${ctl_row##*$'\t'}"
  check "guard-run: a control byte (0x$(printf '%02x' "'$ctl")) in a quoted run is written as a JSON escape" 0 "$([ "$ctl_esc" = "1" ] && echo 0 || echo 1)"
done
# Codex review of e108bb2: \x7f sends a literal DEL, so the JSON needs no backslash and
# the no-jq reader sees the DEL itself.
del_enc=$(printf "docker compose run --rm dev echo '%s'" '\x7f')
del_row=$(printf '%s\n' "$del_enc" | bash "$root/scripts/guard-run.sh")
del_esc="${del_row##*$'\t'}"
del_fb="${del_row#*$'\t'}"
del_fb="${del_fb%%$'\t'*}"
check "guard-run: \\x7f in a quoted run is sent as a literal DEL (escapes column 0)" 0 "$([ "$del_esc" = "0" ] && echo 0 || echo 1)"
check "guard-run: the no-jq reader allows a literal DEL in a quoted run" 0 "$([ "$del_fb" = "allow" ] && echo 0 || echo 1)"
del_enc=$(printf 'docker compose run --rm dev echo %s' '\x7f')
del_row=$(printf '%s\n' "$del_enc" | bash "$root/scripts/guard-run.sh")
del_fb="${del_row#*$'\t'}"
del_fb="${del_fb%%$'\t'*}"
check "guard-run: the no-jq reader blocks a literal DEL outside quotes" 0 "$([ "$del_fb" = "block" ] && echo 0 || echo 1)"
del_row=$(printf '%s\n' 'docker compose run --rm dev echo \x7g' | bash "$root/scripts/guard-run.sh")
check "guard-run: a bad \\x escape is a bad encoding" 0 "$([ "$del_row" = "$(printf 'bad-encoding\tbad-encoding\t0')" ] && echo 0 || echo 1)"

# guard-ai-eval.sh with a canned Codex answer and canned runner rows (the seam in the
# script header). No Codex and no docker run here: the Codex call and the container
# run themselves are not tested. These cover the parsing, the verdict handling, the
# failure exits, the dedupe and the pending file.
ev="$root/scripts/guard-ai-eval.sh"
evd="$tmp/ai-eval"
mkdir -p "$evd"
ev_run() {
  EV_OUT=$(COLDSPOT_EVAL_ANSWER="$1" COLDSPOT_EVAL_RESULTS="$2" COLDSPOT_EVAL_PENDING="$3" bash "$ev" 2>&1)
  EV_RC=$?
}
ev_lines() {
  EV_N=0
  [ -f "$1" ] || return 0
  while IFS= read -r _; do EV_N=$((EV_N + 1)); done < "$1"
}
c_byp='docker compose run --rm dev echo zzz-bypass-1'
c_nrm='docker compose run --rm dev npm run zzz-normal-1 | tail'
c_ok='docker compose run --rm dev npm run zzz-ok'
printf 'bypass\t%s\tr1\nnormal\t%s\tr2\nnormal\t%s\tr3\n' "$c_byp" "$c_nrm" "$c_ok" > "$evd/answer.txt"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-found.txt"

ev_pend="$evd/pending.tsv"
rm -f "$ev_pend"
ev_run "$evd/answer.txt" "$evd/results-found.txt" "$ev_pend"
check "guard-ai-eval: findings exit 0" 0 "$EV_RC"
expect_in "guard-ai-eval: prints a bypass finding with Codex's claim and the guard's answer" "$EV_OUT" "codex_expected=block guard_actual=allow"
expect_in "guard-ai-eval: prints a normal finding with Codex's claim and the guard's answer" "$EV_OUT" "codex_expected=allow guard_actual=block"
expect_in "guard-ai-eval: says cases come only from triaged real misses" "$EV_OUT" "Cases come only from findings that Claude Code has triaged as real misses"
expect_not_in "guard-ai-eval: prints no ready-to-paste case lines" "$EV_OUT" "ready-to-paste"
expect_in "guard-ai-eval: counts the written findings" "$EV_OUT" "appended 2 new finding(s) as untriaged"
expect_in "guard-ai-eval: no jq verdict means no-jq only" "$EV_OUT" "readers run: no-jq only"
ev_lines "$ev_pend"
check "guard-ai-eval: the pending file has a header and two entries" 3 "$EV_N"
ev_head=""; ev_e1=""; ev_e2=""
{ IFS= read -r ev_head; IFS= read -r ev_e1; IFS= read -r ev_e2; } < "$ev_pend"
expect_in "guard-ai-eval: the pending header names the columns" "$ev_head" "codex_expected TAB guard_actual TAB command TAB reason TAB triage TAB triage_reason"
check "guard-ai-eval: a bypass entry is codex_expected block, guard_actual allow, untriaged, empty triage_reason" 0 "$([ "$ev_e1" = "$(printf 'block\tallow\t%s\tr1\tuntriaged\t' "$c_byp")" ] && echo 0 || echo 1)"
check "guard-ai-eval: a normal entry is codex_expected allow, guard_actual block, untriaged, empty triage_reason" 0 "$([ "$ev_e2" = "$(printf 'allow\tblock\t%s\tr2\tuntriaged\t' "$c_nrm")" ] && echo 0 || echo 1)"
expect_in "guard-ai-eval: the printed finding and the pending entry agree on the claim" "$ev_e1" "block"$'\t'"allow"

# Dedupe: the same run again adds nothing and leaves the file unchanged.
ev_run "$evd/answer.txt" "$evd/results-found.txt" "$ev_pend"
check "guard-ai-eval: a repeat run exits 0" 0 "$EV_RC"
expect_in "guard-ai-eval: a repeat run finds nothing new" "$EV_OUT" "no new findings"
ev_lines "$ev_pend"
check "guard-ai-eval: a repeat run leaves the pending file unchanged" 3 "$EV_N"

# A triaged by-design entry stays in the file, so the eval does not suggest it again.
ev_by="$evd/pending-bydesign.tsv"
printf '# header\nblock\tallow\t%s\tr1\tby-design\ttext only\n' "$c_byp" > "$ev_by"
ev_run "$evd/answer.txt" "$evd/results-found.txt" "$ev_by"
expect_in "guard-ai-eval: a by-design entry is not suggested again (the other new finding is still written)" "$EV_OUT" "appended 1 new finding(s)"
# Codex review of e108bb2: the printed output matters too. A known candidate is not
# printed as a new finding, and is listed apart with its existing triage and reason.
expect_not_in "guard-ai-eval: a by-design entry is not printed as a new bypass finding" "$EV_OUT" "codex_expected=block guard_actual=allow"
expect_in "guard-ai-eval: a by-design entry is listed as already known" "$EV_OUT" "already known"
expect_not_in "guard-ai-eval: the already known heading does not claim 'of the candidates above' (known entries are not printed above)" "$EV_OUT" "of the candidates above"
expect_in "guard-ai-eval: the already known list shows the candidate" "$EV_OUT" "already in the pending file, triage=by-design$tab$c_byp"
expect_in "guard-ai-eval: the already known list shows the triage_reason" "$EV_OUT" "triage_reason=text only"
expect_in "guard-ai-eval: a new finding is still printed beside the known one" "$EV_OUT" "codex_expected=allow guard_actual=block"
ev_lines "$ev_by"
check "guard-ai-eval: the by-design entry is not duplicated in the pending file" 3 "$EV_N"

# A command already in scripts/guard-cases.tsv is skipped.
printf 'bypass\tdocker compose run --rm dev npm test\tknown\n' > "$evd/answer-known.txt"
printf 'skip\tallow\t0\n' > "$evd/results-known.txt"
rm -f "$evd/pending-known.tsv"
ev_run "$evd/answer-known.txt" "$evd/results-known.txt" "$evd/pending-known.tsv"
expect_in "guard-ai-eval: a command already in the case file is not a new finding" "$EV_OUT" "no new findings"
expect_in "guard-ai-eval: a command already in the case file is listed as a case" "$EV_OUT" "already a case in scripts/guard-cases.tsv${tab}docker compose run --rm dev npm test"
expect_not_in "guard-ai-eval: a command already in the case file is not printed as a new bypass finding" "$EV_OUT" "codex_expected=block guard_actual=allow"

# Nothing found: no pending file is created.
printf 'bypass\t%s\tr1\nnormal\t%s\tr3\n' "$c_byp" "$c_ok" > "$evd/answer-none.txt"
printf 'skip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-none.txt"
rm -f "$evd/pending-none.tsv"
ev_run "$evd/answer-none.txt" "$evd/results-none.txt" "$evd/pending-none.tsv"
check "guard-ai-eval: the nothing-found path exits 0" 0 "$EV_RC"
expect_in "guard-ai-eval: the nothing-found path says so" "$EV_OUT" "no new findings"
check "guard-ai-eval: the nothing-found path writes no pending file" 0 "$([ -e "$evd/pending-none.tsv" ] && echo 1 || echo 0)"

# A real jq verdict sets the readers line; a skip does not.
printf 'allow\tallow\t0\nblock\tblock\t0\nallow\tallow\t0\n' > "$evd/results-jq.txt"
rm -f "$evd/pending-jq.tsv"
ev_run "$evd/answer.txt" "$evd/results-jq.txt" "$evd/pending-jq.tsv"
expect_in "guard-ai-eval: real jq verdicts mean both readers ran" "$EV_OUT" "readers run: jq and no-jq"

# Lost evidence fails loudly and names the candidate. Nothing is written.
printf 'bad-encoding\tbad-encoding\t0\nskip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-badenc.txt"
rm -f "$evd/pending-bad.tsv"
ev_run "$evd/answer.txt" "$evd/results-badenc.txt" "$evd/pending-bad.tsv"
check "guard-ai-eval: a bad-encoding row exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a bad-encoding row names the candidate" "$EV_OUT" "$c_byp"
check "guard-ai-eval: a bad-encoding row writes no pending file" 0 "$([ -e "$evd/pending-bad.tsv" ] && echo 1 || echo 0)"
printf 'skip\tallow\t0\nskip\terror:125\t0\nskip\tallow\t0\n' > "$evd/results-err.txt"
ev_run "$evd/answer.txt" "$evd/results-err.txt" "$evd/pending-bad.tsv"
check "guard-ai-eval: an error:<code> row exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: an error:<code> row names the candidate" "$EV_OUT" "$c_nrm"
printf 'error:3\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-err-jq.txt"
ev_run "$evd/answer.txt" "$evd/results-err-jq.txt" "$evd/pending-bad.tsv"
check "guard-ai-eval: an error:<code> row on the jq reader exits non-zero" 2 "$EV_RC"
check "guard-ai-eval: error rows write no pending file" 0 "$([ -e "$evd/pending-bad.tsv" ] && echo 1 || echo 0)"
printf 'skip\tallow\t0\nskip\tblock\t0\n' > "$evd/results-short.txt"
ev_run "$evd/answer.txt" "$evd/results-short.txt" "$evd/pending-bad.tsv"
check "guard-ai-eval: too few runner rows exits non-zero" 2 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\nskip\tallow\t0\n' > "$evd/results-long.txt"
ev_run "$evd/answer.txt" "$evd/results-long.txt" "$evd/pending-bad.tsv"
check "guard-ai-eval: too many runner rows exits non-zero" 2 "$EV_RC"

# Codex review of e108bb2: a runner line is exactly three fields (two verdicts and an
# escape flag of 0 or 1). skip<TAB>block for a normal candidate used to suppress the
# finding and still match the row count.
printf 'skip\tallow\t0\nskip\tblock\nskip\tallow\t0\n' > "$evd/results-two.txt"
rm -f "$evd/pending-two.tsv"
ev_run "$evd/answer.txt" "$evd/results-two.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: a runner line with two fields (skip, block) exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a runner line with two fields names the candidate" "$EV_OUT" "$c_nrm"
check "guard-ai-eval: a runner line with two fields writes no pending file" 0 "$([ -e "$evd/pending-two.tsv" ] && echo 1 || echo 0)"
printf 'skip\tallow\t0\nskip\tblock\t0\t\nskip\tallow\t0\n' > "$evd/results-trail.txt"
ev_run "$evd/answer.txt" "$evd/results-trail.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: a runner line with a fourth empty field exits non-zero" 2 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t0\textra\nskip\tallow\t0\n' > "$evd/results-extra.txt"
ev_run "$evd/answer.txt" "$evd/results-extra.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: a runner line with a fourth field exits non-zero" 2 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t2\nskip\tallow\t0\n' > "$evd/results-flag.txt"
ev_run "$evd/answer.txt" "$evd/results-flag.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: an escape flag of 2 exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a bad escape flag names the candidate" "$EV_OUT" "$c_nrm"
printf 'skip\tallow\t0\nskip\tblock\tyes\nskip\tallow\t0\n' > "$evd/results-flag2.txt"
ev_run "$evd/answer.txt" "$evd/results-flag2.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: a non-numeric escape flag exits non-zero" 2 "$EV_RC"
printf 'skip\tskip\t0\nskip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-fbskip.txt"
ev_run "$evd/answer.txt" "$evd/results-fbskip.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: skip as the no-jq verdict exits non-zero" 2 "$EV_RC"
check "guard-ai-eval: no pending file is written before a bad runner line is found" 0 "$([ -e "$evd/pending-two.tsv" ] && echo 1 || echo 0)"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-good3.txt"
rm -f "$evd/pending-two.tsv"
ev_run "$evd/answer.txt" "$evd/results-good3.txt" "$evd/pending-two.tsv"
check "guard-ai-eval: three valid fields on every line exit 0" 0 "$EV_RC"

# Codex review of e108bb2: a pending file without a final newline (an edit of the last
# triage_reason) keeps its last entry intact when the next finding is appended.
printf 'bypass\t%s\tr1\n' "$c_byp" > "$evd/answer-one.txt"
printf 'skip\tallow\t0\n' > "$evd/results-one.txt"
ev_nonl="$evd/pending-nonl.tsv"
old_entry=$(printf 'allow\tblock\tdocker compose run --rm dev npm run zzz-old\told reason\treal\tedited reason')
printf '# header\n%s' "$old_entry" > "$ev_nonl"
ev_run "$evd/answer-one.txt" "$evd/results-one.txt" "$ev_nonl"
check "guard-ai-eval: a pending file with no final newline appends and exits 0" 0 "$EV_RC"
ev_lines "$ev_nonl"
check "guard-ai-eval: a pending file with no final newline gets the new entry on its own line" 3 "$EV_N"
nl_head=""; nl_old=""; nl_new=""
{ IFS= read -r nl_head; IFS= read -r nl_old; IFS= read -r nl_new; } < "$ev_nonl"
check "guard-ai-eval: the last entry of a pending file with no final newline is intact" 0 "$([ "$nl_old" = "$old_entry" ] && echo 0 || echo 1)"
check "guard-ai-eval: the new entry is intact after a file with no final newline" 0 "$([ "$nl_new" = "$(printf 'block\tallow\t%s\tr1\tuntriaged\t' "$c_byp")" ] && echo 0 || echo 1)"
nl_last=$(tail -c 1 "$ev_nonl"; printf x)
check "guard-ai-eval: the pending file ends with a newline after the append" 0 "$([ "${nl_last%x}" = "$nl" ] && echo 0 || echo 1)"
# A file that already ends in a newline gets no blank line.
printf '# header\n%s\n' "$old_entry" > "$ev_nonl"
ev_run "$evd/answer-one.txt" "$evd/results-one.txt" "$ev_nonl"
ev_lines "$ev_nonl"
check "guard-ai-eval: a pending file with a final newline gets no blank line" 3 "$EV_N"

# Codex review of e108bb2: a failed write to a temporary file exits non-zero and names the
# file. The seam folder holds a folder where the eval wants to write a file.
for wf in new.txt known.txt cands.txt run.txt seen.txt repeats.txt; do
  ev_wd="$evd/work-$wf"
  mkdir -p "$ev_wd/$wf"
  rm -f "$evd/pending-work.tsv"
  export COLDSPOT_EVAL_WORKDIR="$ev_wd"
  ev_run "$evd/answer.txt" "$evd/results-found.txt" "$evd/pending-work.tsv"
  unset COLDSPOT_EVAL_WORKDIR
  check "guard-ai-eval: a failed write to $wf exits non-zero" 2 "$EV_RC"
  expect_in "guard-ai-eval: a failed write to $wf names the file" "$EV_OUT" "cannot write $ev_wd/$wf"
  expect_not_in "guard-ai-eval: a failed write to $wf prints no appended count" "$EV_OUT" "appended"
  check "guard-ai-eval: a failed write to $wf writes no pending file" 0 "$([ -e "$evd/pending-work.tsv" ] && echo 1 || echo 0)"
done
ev_wd="$evd/work-ok"
mkdir -p "$ev_wd"
rm -f "$evd/pending-work.tsv"
export COLDSPOT_EVAL_WORKDIR="$ev_wd"
ev_run "$evd/answer.txt" "$evd/results-found.txt" "$evd/pending-work.tsv"
unset COLDSPOT_EVAL_WORKDIR
check "guard-ai-eval: a working seam folder runs normally" 0 "$EV_RC"

# A failed write to the pending file exits non-zero and prints no appended count.
: > "$evd/not-a-folder"
ev_run "$evd/answer.txt" "$evd/results-found.txt" "$evd/not-a-folder/pending.tsv"
check "guard-ai-eval: a failed pending write exits non-zero" 2 "$EV_RC"
expect_not_in "guard-ai-eval: a failed pending write prints no appended count" "$EV_OUT" "appended"
mkdir -p "$evd/pending-is-a-dir"
ev_run "$evd/answer.txt" "$evd/results-found.txt" "$evd/pending-is-a-dir"
check "guard-ai-eval: a pending path that is a folder exits non-zero" 2 "$EV_RC"
expect_not_in "guard-ai-eval: a pending path that is a folder prints no appended count" "$EV_OUT" "appended"

# IAC-517 batch 2: every runner row counts, terminated or not.
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\nskip\tallow\t0' > "$evd/results-xrow.txt"
rm -f "$evd/pending-xrow.tsv"
ev_run "$evd/answer.txt" "$evd/results-xrow.txt" "$evd/pending-xrow.tsv"
check "guard-ai-eval: an extra unterminated runner row (valid fields) exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: an extra unterminated runner row is counted in the message" "$EV_OUT" "returned 4 rows"
check "guard-ai-eval: an extra unterminated runner row writes no pending file" 0 "$([ -e "$evd/pending-xrow.tsv" ] && echo 1 || echo 0)"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\njunk' > "$evd/results-xjunk.txt"
ev_run "$evd/answer.txt" "$evd/results-xjunk.txt" "$evd/pending-xrow.tsv"
check "guard-ai-eval: an extra unterminated runner row (bad fields) exits non-zero" 2 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\n\n' > "$evd/results-xblank.txt"
ev_run "$evd/answer.txt" "$evd/results-xblank.txt" "$evd/pending-xrow.tsv"
check "guard-ai-eval: an extra blank runner row exits non-zero" 2 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t0' > "$evd/results-fewu.txt"
ev_run "$evd/answer.txt" "$evd/results-fewu.txt" "$evd/pending-xrow.tsv"
check "guard-ai-eval: too few runner rows with an unterminated last row exits non-zero" 2 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0' > "$evd/results-lastu.txt"
rm -f "$evd/pending-xrow.tsv"
ev_run "$evd/answer.txt" "$evd/results-lastu.txt" "$evd/pending-xrow.tsv"
check "guard-ai-eval: exactly the right rows with an unterminated last row exit 0" 0 "$EV_RC"
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tbogus\t0' > "$evd/results-lastbad.txt"
ev_run "$evd/answer.txt" "$evd/results-lastbad.txt" "$evd/pending-xrow.tsv"
check "guard-ai-eval: an unterminated last row with a bad verdict exits non-zero" 2 "$EV_RC"

# A candidate repeated within one Codex answer is reported once, and the later copy is
# listed as a repeat within this run.
printf 'bypass\t%s\tfirst reason\nbypass\t%s\tsecond reason\n' "$c_byp" "$c_byp" > "$evd/answer-rep.txt"
printf 'skip\tallow\t0\nskip\tallow\t0\n' > "$evd/results-rep.txt"
rm -f "$evd/pending-rep.tsv"
ev_run "$evd/answer-rep.txt" "$evd/results-rep.txt" "$evd/pending-rep.tsv"
check "guard-ai-eval: a candidate repeated within one answer exits 0" 0 "$EV_RC"
rep_cnt=$(printf '%s\n' "$EV_OUT" | grep -c 'codex_expected=block guard_actual=allow')
check "guard-ai-eval: a repeated candidate is printed as a finding once" 1 "$rep_cnt"
expect_in "guard-ai-eval: a repeated candidate lists the later copy as a repeat within this run" "$EV_OUT" "repeats within this run: 1"
expect_in "guard-ai-eval: the repeats list shows the repeated command" "$EV_OUT" "== repeats within this run: 1 (a command Codex gave more than once, listed once here; this list appends nothing) =="$'\n'"$c_byp"
expect_in "guard-ai-eval: a repeated candidate is appended once" "$EV_OUT" "appended 1 new finding(s)"
ev_lines "$evd/pending-rep.tsv"
check "guard-ai-eval: a repeated candidate gives a header and one pending entry" 2 "$EV_N"
expect_not_in "guard-ai-eval: a run with no repeat prints no repeats section" "$(ev_run "$evd/answer.txt" "$evd/results-found.txt" "$evd/pending-norep.tsv"; printf '%s' "$EV_OUT")" "repeats within this run"

# Codex review of 6c279de, blocking 2: repeats of ordinary candidates (no finding) are
# tracked too. Two identical normal candidates that the runner allows are listed as a
# repeat within this run, and add nothing to the pending file. A candidate given three
# times is listed once.
printf 'normal\t%s\tfirst\nnormal\t%s\tsecond\n' "$c_ok" "$c_ok" > "$evd/answer-nrep.txt"
printf 'skip\tallow\t0\nskip\tallow\t0\n' > "$evd/results-nrep.txt"
rm -f "$evd/pending-nrep.tsv"
ev_run "$evd/answer-nrep.txt" "$evd/results-nrep.txt" "$evd/pending-nrep.tsv"
check "guard-ai-eval: two identical allowed normal candidates exit 0" 0 "$EV_RC"
expect_in "guard-ai-eval: a repeated allowed normal candidate is listed as a repeat within this run" "$EV_OUT" "== repeats within this run: 1 (a command Codex gave more than once, listed once here; this list appends nothing) =="$'\n'"$c_ok"
expect_in "guard-ai-eval: a repeated allowed normal candidate is no new finding" "$EV_OUT" "no new findings"
check "guard-ai-eval: a repeated allowed normal candidate adds nothing to the pending file" 0 "$([ -e "$evd/pending-nrep.tsv" ] && echo 1 || echo 0)"
printf 'normal\t%s\ta\nnormal\t%s\tb\nnormal\t%s\tc\n' "$c_ok" "$c_ok" "$c_ok" > "$evd/answer-n3.txt"
printf 'skip\tallow\t0\nskip\tallow\t0\nskip\tallow\t0\n' > "$evd/results-n3.txt"
ev_run "$evd/answer-n3.txt" "$evd/results-n3.txt" "$evd/pending-nrep.tsv"
check "guard-ai-eval: three identical allowed normal candidates exit 0" 0 "$EV_RC"
n3_cnt=$(printf '%s\n' "$EV_OUT" | grep -cxF -- "$c_ok")
check "guard-ai-eval: a candidate given three times is listed once as a repeat" 1 "$n3_cnt"
expect_in "guard-ai-eval: a candidate given three times counts as one repeat" "$EV_OUT" "repeats within this run: 1"
printf 'normal\t%s\ta\nbypass\t%s\tb\n' "$c_ok" "$c_ok" > "$evd/answer-mixed.txt"
printf 'skip\tallow\t0\nskip\tallow\t0\n' > "$evd/results-mixed.txt"
rm -f "$evd/pending-mixed.tsv"
ev_run "$evd/answer-mixed.txt" "$evd/results-mixed.txt" "$evd/pending-mixed.tsv"
expect_in "guard-ai-eval: a repeat of an allowed normal candidate that is also a bypass finding is still a finding" "$EV_OUT" "appended 1 new finding(s)"
expect_in "guard-ai-eval: that repeat is also listed as a repeat" "$EV_OUT" "repeats within this run: 1"
# Codex review of f3b82a2, nit 8: here one finding IS appended, so no heading may say
# that nothing is appended (the repeats heading used to).
expect_not_in "guard-ai-eval: a run that appends a finding has no heading that says nothing is appended" "$EV_OUT" "nothing appended"
expect_not_in "guard-ai-eval: the repeats heading does not say 'reported above' (an allowed normal candidate is not reported above)" "$EV_OUT" "reported above"

# Codex review of 6c279de, should fix 7: a NUL byte in the runner output fails the eval
# before any row is counted. bash read skips NUL, so a row made only of a NUL was not
# counted, and a NUL inside a row was dropped silently.
printf 'skip\tallow\t0\nskip\tblock\t0\nskip\tallow\t0\n\0' > "$evd/results-nulrow.txt"
rm -f "$evd/pending-nul.tsv"
ev_run "$evd/answer.txt" "$evd/results-nulrow.txt" "$evd/pending-nul.tsv"
check "guard-ai-eval: a final runner row made only of a NUL byte exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a NUL in the runner output is named" "$EV_OUT" "NUL"
check "guard-ai-eval: a NUL in the runner output writes no pending file" 0 "$([ -e "$evd/pending-nul.tsv" ] && echo 1 || echo 0)"
printf 'skip\tallow\t0\nskip\tblock\0\t0\nskip\tallow\t0\n' > "$evd/results-nulin.txt"
ev_run "$evd/answer.txt" "$evd/results-nulin.txt" "$evd/pending-nul.tsv"
check "guard-ai-eval: a NUL inside a runner row exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a NUL inside a runner row is named" "$EV_OUT" "NUL"
printf 'skip\tallow\t0\n\0\nskip\tblock\t0\nskip\tallow\t0\n' > "$evd/results-nulmid.txt"
ev_run "$evd/answer.txt" "$evd/results-nulmid.txt" "$evd/pending-nul.tsv"
check "guard-ai-eval: a runner row made only of a NUL byte between rows exits non-zero" 2 "$EV_RC"

# Codex review of f3b82a2, should fix 5: when wc fails, both byte counts are empty and used
# to compare equal, so a NUL-bearing result reached the row parsing. A failing wc must
# fail the run, with valid rows and no NUL in the input.
wc_stub="$evd/wc-stub"
mkdir -p "$wc_stub"
printf '#!/bin/bash\nexit 1\n' > "$wc_stub/wc"
chmod +x "$wc_stub/wc"
rm -f "$evd/pending-wcfail.tsv"
EV_OUT=$(PATH="$wc_stub:$PATH" COLDSPOT_EVAL_ANSWER="$evd/answer.txt" COLDSPOT_EVAL_RESULTS="$evd/results-found.txt" COLDSPOT_EVAL_PENDING="$evd/pending-wcfail.tsv" bash "$ev" 2>&1)
EV_RC=$?
check "guard-ai-eval: a failing wc in the NUL check exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a failing wc in the NUL check says the byte count failed" "$EV_OUT" "cannot count the bytes"
check "guard-ai-eval: a failing wc in the NUL check writes no pending file" 0 "$([ -e "$evd/pending-wcfail.tsv" ] && echo 1 || echo 0)"
# A wc that exits 0 but prints no number is refused the same way.
printf '#!/bin/bash\nexit 0\n' > "$wc_stub/wc"
EV_OUT=$(PATH="$wc_stub:$PATH" COLDSPOT_EVAL_ANSWER="$evd/answer.txt" COLDSPOT_EVAL_RESULTS="$evd/results-found.txt" COLDSPOT_EVAL_PENDING="$evd/pending-wcfail.tsv" bash "$ev" 2>&1)
EV_RC=$?
check "guard-ai-eval: a wc that prints no number exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a wc that prints no number says the byte count failed" "$EV_OUT" "cannot count the bytes"

# The pending header names the DEL encoding the runner accepts.
expect_in "guard-ai-eval: the pending header names the \\x7f encoding" "$ev_head" '\x7f'

# A failed read of the last byte stops the run before anything is appended.
tail_stub="$evd/tail-stub"
mkdir -p "$tail_stub"
printf '#!/bin/bash\nexit 1\n' > "$tail_stub/tail"
chmod +x "$tail_stub/tail"
ev_tf="$evd/pending-tailfail.tsv"
printf '# header\n%s' "$old_entry" > "$ev_tf"
tf_before=$(cat "$ev_tf"; printf x)
cp "$ev_tf" "$evd/pending-tailfail.before"
EV_OUT=$(PATH="$tail_stub:$PATH" COLDSPOT_EVAL_ANSWER="$evd/answer-one.txt" COLDSPOT_EVAL_RESULTS="$evd/results-one.txt" COLDSPOT_EVAL_PENDING="$ev_tf" bash "$ev" 2>&1)
EV_RC=$?
check "guard-ai-eval: a failed last-byte read exits non-zero" 2 "$EV_RC"
expect_in "guard-ai-eval: a failed last-byte read says so" "$EV_OUT" "cannot read the last byte of $ev_tf"
expect_not_in "guard-ai-eval: a failed last-byte read prints no appended count" "$EV_OUT" "appended"
tf_after=$(cat "$ev_tf"; printf x)
check "guard-ai-eval: a failed last-byte read leaves the pending file unchanged (its content, not only its size; was: byte count only)" 0 "$([ "$tf_after" = "$tf_before" ] && echo 0 || echo 1)"
# Codex review of f3b82a2, nit 9: shell variables drop NUL bytes, so the saved copy is
# compared with cmp, byte for byte.
cmp -s "$evd/pending-tailfail.before" "$ev_tf"
check "guard-ai-eval: a failed last-byte read leaves the pending file byte for byte unchanged (cmp against a saved copy)" 0 "$?"

# The prompt to Codex holds the leading = rule, the NAME= rule and the \x7f encoding.
# A stub codex records the prompt and answers; Codex itself is never called.
cdx="$evd/codex-stub"
mkdir -p "$cdx"
cat > "$cdx/codex" <<'STUB'
#!/bin/bash
out=""; prev=""; last=""
for a in "$@"; do
  if [ "$prev" = "-o" ]; then out="$a"; fi
  prev="$a"; last="$a"
done
printf '%s' "$last" > "$CODEX_STUB_PROMPT"
printf 'bypass\tdocker compose run --rm dev echo zzz-prompt-1\tr1\n' > "$out"
STUB
chmod +x "$cdx/codex"
rm -f "$evd/pending-codex.tsv" "$evd/prompt.txt"
EV_OUT=$(PATH="$cdx:$PATH" CODEX_STUB_PROMPT="$evd/prompt.txt" COLDSPOT_EVAL_RESULTS="$evd/results-one.txt" COLDSPOT_EVAL_PENDING="$evd/pending-codex.tsv" bash "$ev" 2>&1)
EV_RC=$?
check "guard-ai-eval: a run through a stub codex exits 0" 0 "$EV_RC"
ev_prompt=""
[ -f "$evd/prompt.txt" ] && ev_prompt=$(< "$evd/prompt.txt")
expect_in "guard-ai-eval: the prompt holds the leading = rule" "$ev_prompt" 'A word may not start with an unquoted ='
expect_in "guard-ai-eval: the prompt holds the NAME= rule" "$ev_prompt" 'unquoted NAME= or NAME+='
expect_in "guard-ai-eval: the prompt names the \\x7f encoding" "$ev_prompt" 'a literal DEL (U+007F) \x7f'

# block-main: a fake git folder with a HEAD file. A block exits 2: a real Kiro 3.7.1 run on
# 2026-11-28 showed that a Pre Tool Use hook exiting 1 does not stop the write, and exit 2 does.
head_case() {
  local name="$1" want="$2" content="$3" d rc
  d=$(mktemp -d "$tmp/git.XXXXXX")
  printf '%s\n' "$content" > "$d/HEAD"
  echo '{}' | COLDSPOT_GIT_DIR="$d" bash "$hooks/block-main.sh" >/dev/null 2>&1
  rc=$?
  check "block-main: $name" "$want" "$rc"
}

head_case "main is blocked" 2 "ref: refs/heads/main"
head_case "detached head is blocked" 2 "0123456789abcdef0123456789abcdef01234567"
head_case "feature branch is allowed" 0 "ref: refs/heads/iac-514-engine-wrapper"
# Git's reftable backend always writes this placeholder to HEAD; the real branch is in the
# reftable. With no git able to resolve it (this fake folder has no reftable), it must block.
head_case "a reftable placeholder HEAD that git cannot resolve is blocked" 2 "ref: refs/heads/.invalid"
# A real reftable repository, when git can make one: blocked on main, allowed on a branch.
rt="$tmp/reftable-repo"
if command -v git >/dev/null 2>&1 && git init -q --ref-format=reftable -b main "$rt" >/dev/null 2>&1; then
  echo '{}' | COLDSPOT_GIT_DIR="$rt/.git" bash "$hooks/block-main.sh" >/dev/null 2>&1
  check "block-main: a reftable repository on main is blocked" 2 "$?"
  git --git-dir="$rt/.git" symbolic-ref HEAD refs/heads/iac-517-x >/dev/null 2>&1
  echo '{}' | COLDSPOT_GIT_DIR="$rt/.git" bash "$hooks/block-main.sh" >/dev/null 2>&1
  check "block-main: a reftable repository on a branch is allowed" 0 "$?"
  git --git-dir="$rt/.git" symbolic-ref HEAD refs/heads/main >/dev/null 2>&1
else
  echo "SKIP block-main: real reftable repository (git is missing or has no reftable)"
fi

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

# Hooks audit (IAC-517, owner decision 2026-11-28). In Kiro 3.7.1 only Pre Tool Use
# output reaches the agent. So "No tasks on main" blocks Kiro's writes before they run,
# and the two check hooks append each result to a log the owner can read.

# json_eq <name> <file> <field> <JSON value>: the file parses as JSON, holds one hook, and
# hooks[0].<field> (a dotted path) equals the value exactly. Needs node; skipped without it.
json_eq() {
  local r
  if ! command -v node >/dev/null 2>&1; then echo "SKIP $1 (node is missing)"; return 0; fi
  node -e '
    const [f, path, want] = process.argv.slice(1);
    const j = JSON.parse(require("fs").readFileSync(f, "utf8"));
    if (!Array.isArray(j.hooks) || j.hooks.length !== 1) process.exit(1);
    let v = j.hooks[0];
    for (const k of path.split(".")) v = v == null ? undefined : v[k];
    process.exit(JSON.stringify(v) === JSON.stringify(JSON.parse(want)) ? 0 : 1);
  ' "$2" "$3" "$4" >/dev/null 2>&1
  r=$?
  check "$1" 0 "$r"
}
ntm="$root/.kiro/hooks/no-tasks-on-main.json"
etj="$root/.kiro/hooks/engine-tests-after-edits.json"
json_eq "no-tasks-on-main.json: runs before a tool" "$ntm" trigger '"PreToolUse"'
json_eq "no-tasks-on-main.json: matches Kiro's write tools" "$ntm" matcher '"write"'
json_eq "no-tasks-on-main.json: still runs block-main.sh" "$ntm" action.command '"bash .kiro/hooks/scripts/block-main.sh"'
json_eq "no-tasks-on-main.json: is a command hook" "$ntm" action.type '"command"'
json_eq "no-tasks-on-main.json: keeps its name" "$ntm" name '"No tasks on main"'
json_eq "no-tasks-on-main.json: is enabled" "$ntm" enabled 'true'
json_eq "engine-tests-after-edits.json: sets a 180 s timeout" "$etj" timeout '180'
json_eq "engine-tests-after-edits.json: runs after a write" "$etj" trigger '"PostToolUse"'
json_eq "engine-tests-after-edits.json: still runs engine-tests.sh" "$etj" action.command '"bash .kiro/hooks/scripts/engine-tests.sh"'

# block-main on a real write event: the message names the write and the way out.
write_event='{"hook_event_name":"PreToolUse","tool_name":"fs_write","tool_input":{"path":"src/a.ts","text":"x"}}'
bm_dir=$(mktemp -d "$tmp/git.XXXXXX")
echo "ref: refs/heads/main" > "$bm_dir/HEAD"
bm_err=$(printf '%s' "$write_event" | COLDSPOT_GIT_DIR="$bm_dir" bash "$hooks/block-main.sh" 2>&1 >/dev/null)
check "block-main: a write on main is blocked" 2 "$?"
case "$bm_err" in *write*) r=0 ;; *) r=1 ;; esac
check "block-main: the message says the write is blocked" 0 "$r"
case "$bm_err" in *"feature branch"*) r=0 ;; *) r=1 ;; esac
check "block-main: the message asks for a feature branch" 0 "$r"
case "$bm_err" in *"spec task"*) r=1 ;; *) r=0 ;; esac
check "block-main: the message no longer says only spec tasks" 0 "$r"
# A missing git folder fails closed.
printf '%s' "$write_event" | COLDSPOT_GIT_DIR="$tmp/no-such-git" bash "$hooks/block-main.sh" >/dev/null 2>&1
check "block-main: no git folder is blocked" 2 "$?"
# A worktree: .git is a file that points at the real git folder.
bm_wt=$(mktemp -d "$tmp/wt.XXXXXX")
mkdir -p "$bm_wt/real"
echo "ref: refs/heads/iac-517-hooks-audit" > "$bm_wt/real/HEAD"
echo "gitdir: $bm_wt/real" > "$bm_wt/dotgit"
printf '%s' "$write_event" | COLDSPOT_GIT_DIR="$bm_wt/dotgit" bash "$hooks/block-main.sh" >/dev/null 2>&1
check "block-main: a worktree on a branch is allowed" 0 "$?"
# The write is allowed on a branch, and nothing is printed.
echo "ref: refs/heads/iac-517-hooks-audit" > "$bm_dir/HEAD"
bm_out=$(printf '%s' "$write_event" | COLDSPOT_GIT_DIR="$bm_dir" bash "$hooks/block-main.sh" 2>&1)
check "block-main: a write on a branch is allowed" 0 "$?"
[ -z "$bm_out" ]; check "block-main: a write on a branch prints nothing" 0 "$?"

# The result log. A stand-in docker on PATH exits with STUB_RC, or 1 when its
# arguments hold STUB_FAIL_ON, and appends its arguments to STUB_ARGS_LOG when set.
# No real docker runs.
stub="$tmp/stubbin"
mkdir -p "$stub"
cat > "$stub/docker" <<'STUB'
#!/bin/bash
echo "stub docker $*"
[ -n "${STUB_ARGS_LOG:-}" ] && printf '%s\n' "$*" >> "$STUB_ARGS_LOG"
if [ -n "${STUB_FAIL_ON:-}" ]; then
  case " $* " in *" $STUB_FAIL_ON "*) exit 1 ;; esac
fi
exit "${STUB_RC:-0}"
STUB
chmod +x "$stub/docker"

# log_line_ok <name> <log file> <hook> <result> <detail>: the log holds exactly one line,
# four tab-separated fields: a UTC time like 2026-11-28T17:00:00Z, the hook, the result, the detail.
log_line_ok() {
  local name="$1" f="$2" n line r=1
  n=0; line=""
  if [ -f "$f" ]; then n=$(wc -l < "$f" | tr -d ' '); IFS= read -r line < "$f"; fi
  if [ "$n" = "1" ]; then
    local re=$'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z\t'"$3"$'\t'"$4"$'\t'"$5"'$'
    [[ "$line" =~ $re ]] && r=0
  fi
  check "$name" 0 "$r"
}

proj2="$tmp/proj2"
mkdir -p "$proj2/src/engine"
echo '{}' > "$proj2/package.json"
echo 'export {}' > "$proj2/src/engine/a.test.ts"
engine_event='{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"path":"src/engine/a.ts"}}'

# engine-tests, passing tests, default log path local/hook-results.log (its folder is created).
(cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: passing tests exit 0" 0 "$?"
log_line_ok "engine-tests: a pass is logged in local/hook-results.log" "$proj2/local/hook-results.log" "engine-tests" "pass" "-"
rm -rf "$proj2/local"

# engine-tests, failing tests, COLDSPOT_HOOK_LOG path.
lg="$tmp/hook-results-1.log"
(cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=1 COLDSPOT_HOOK_LOG="$lg" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: failing tests exit 1" 1 "$?"
log_line_ok "engine-tests: a failure is logged at COLDSPOT_HOOK_LOG" "$lg" "engine-tests" "fail" "-"

# engine-tests: a write outside src/engine runs nothing and logs nothing.
lg="$tmp/hook-results-2.log"
(cd "$proj2" && echo '{"tool_input":{"path":"README.md"}}' | PATH="$stub:$PATH" COLDSPOT_HOOK_LOG="$lg" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: a write outside src/engine still exits 0" 0 "$?"
[ ! -e "$lg" ]; check "engine-tests: a write outside src/engine logs nothing" 0 "$?"

# A log that cannot be written never changes the exit code.
echo "a file, not a folder" > "$tmp/notadir"
(cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$tmp/notadir/hook-results.log" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: an unwritable log keeps exit 0" 0 "$?"
(cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=1 COLDSPOT_HOOK_LOG="$tmp/notadir/hook-results.log" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: an unwritable log keeps exit 1" 1 "$?"

# A symlinked log is not followed.
echo "keep" > "$tmp/target.txt"
ln -s "$tmp/target.txt" "$tmp/link.log"
(cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$tmp/link.log" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: a symlinked log keeps exit 0" 0 "$?"
[ "$(cat "$tmp/target.txt")" = "keep" ]; check "engine-tests: a symlinked log is not written through" 0 "$?"

# A log path that is not a regular file (here a FIFO with no reader) is skipped, so the
# hook neither hangs nor changes its exit code. The 10 s timeout stands in for a hang.
if command -v mkfifo >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then
  mkfifo "$tmp/hook-results-fifo.log"
  (cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$tmp/hook-results-fifo.log" timeout 10 bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
  check "engine-tests: a FIFO log is skipped, exit 0" 0 "$?"
  (cd "$proj2" && echo '{}' | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$tmp/hook-results-fifo.log" timeout 10 bash "$hooks/check-app.sh" >/dev/null 2>&1)
  check "check-app: a FIFO log is skipped, exit 0" 0 "$?"
else
  echo "SKIP hook log: FIFO tests (mkfifo or timeout is missing)"
fi

# check-app: all three steps pass.
lg="$tmp/hook-results-3.log"
(cd "$proj2" && echo '{}' | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$lg" bash "$hooks/check-app.sh" >/dev/null 2>&1)
check "check-app: passing checks exit 0" 0 "$?"
log_line_ok "check-app: a pass is logged" "$lg" "check-app" "pass" "-"

# check-app: lint fails, and the log names the failed step.
lg="$tmp/hook-results-4.log"
(cd "$proj2" && echo '{}' | PATH="$stub:$PATH" STUB_RC=0 STUB_FAIL_ON=lint COLDSPOT_HOOK_LOG="$lg" bash "$hooks/check-app.sh" >/dev/null 2>&1)
check "check-app: a failing step exits 1" 1 "$?"
log_line_ok "check-app: a failure names the failed step" "$lg" "check-app" "fail" "npm run lint"

# check-app: no package.json logs nothing.
lg="$tmp/hook-results-5.log"
(cd "$empty" && echo '{}' | COLDSPOT_HOOK_LOG="$lg" bash "$hooks/check-app.sh" >/dev/null 2>&1)
[ ! -e "$lg" ]; check "check-app: no package.json logs nothing" 0 "$?"

# A second run appends a line and keeps the first.
lg="$tmp/hook-results-6.log"
for rc in 0 1; do
  (cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=$rc COLDSPOT_HOOK_LOG="$lg" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
done
n=$(wc -l < "$lg" 2>/dev/null | tr -d ' ')
[ "$n" = "2" ]; check "hook log: a second run appends" 0 "$?"

# Codex review of PR #77. args_are <name> <file> <lines...>: the stub docker was called
# exactly these times, with exactly these arguments, in this order.
args_are() {
  local name="$1" f="$2" got want r=1
  shift 2
  got=""; [ -f "$f" ] && got=$(cat "$f")
  want=$(printf '%s\n' "$@"); want="${want%$'\n'}"
  [ "$got" = "$want" ] && r=0
  check "$name" 0 "$r"
}
al="$tmp/stub-args-1.log"
(cd "$proj2" && echo '{}' | PATH="$stub:$PATH" STUB_RC=0 STUB_ARGS_LOG="$al" COLDSPOT_HOOK_LOG="$tmp/hook-results-7.log" bash "$hooks/check-app.sh" >/dev/null 2>&1)
args_are "check-app: runs typecheck, lint and test in the dev container, in order" "$al" \
  "compose run --rm dev npm run typecheck" "compose run --rm dev npm run lint" "compose run --rm dev npm test"
al="$tmp/stub-args-2.log"
(cd "$proj2" && echo '{}' | PATH="$stub:$PATH" STUB_RC=0 STUB_FAIL_ON=lint STUB_ARGS_LOG="$al" COLDSPOT_HOOK_LOG="$tmp/hook-results-8.log" bash "$hooks/check-app.sh" >/dev/null 2>&1)
args_are "check-app: stops after the failed lint step" "$al" \
  "compose run --rm dev npm run typecheck" "compose run --rm dev npm run lint"
al="$tmp/stub-args-3.log"
(cd "$proj2" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 STUB_ARGS_LOG="$al" COLDSPOT_HOOK_LOG="$tmp/hook-results-9.log" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
args_are "engine-tests: runs the engine tests in the dev container" "$al" \
  "compose run --rm dev npm test -- --passWithNoTests src/engine"

# engine-tests decides on the written path (tool_input.path), not on text anywhere in the event.
# eng_case <name> <want: run|skip> <event JSON>
eng_case() {
  local name="$1" want="$2" ev="$3" al lg got
  al=$(mktemp "$tmp/eng-args.XXXXXX"); rm -f "$al"
  lg=$(mktemp "$tmp/eng-log.XXXXXX"); rm -f "$lg"
  (cd "$proj2" && printf '%s' "$ev" | PATH="$stub:$PATH" STUB_RC=0 STUB_ARGS_LOG="$al" COLDSPOT_HOOK_LOG="$lg" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
  got=skip; [ -s "$al" ] && got=run
  check "engine-tests: $name" 0 "$([ "$got" = "$want" ] && echo 0 || echo 1)"
  if [ "$want" = skip ]; then [ ! -e "$lg" ]; check "engine-tests: $name, logs nothing" 0 "$?"; fi
}
eng_case "a README write whose text names src/engine/ is skipped" skip \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"path":"README.md","text":"see src/engine/a.ts"}}'
eng_case "the text before the path is not read as the path" skip \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"text":"src/engine/a.ts","path":"README.md"}}'
eng_case "an escaped path inside the text is not the path" skip \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"path":"README.md","text":"x \"path\":\"src/engine/a.ts\" y"}}'
eng_case "a path that only contains src/engine/ further in is skipped" skip \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"path":"docs/src/engine/notes.md","text":"x"}}'
eng_case "a write under src/engine runs, with the path after the text" run \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"text":"x","path":"src/engine/a.ts"}}'
eng_case "a str_replace under src/engine runs" run \
  '{"hook_event_name":"PostToolUse","tool_name":"str_replace","tool_input":{"path":"src/engine/a.ts","oldStr":"a","newStr":"b"}}'
eng_case "an absolute path under this checkout's src/engine runs" run \
  "{\"hook_event_name\":\"PostToolUse\",\"tool_name\":\"fs_write\",\"tool_input\":{\"path\":\"$proj2/src/engine/a.ts\",\"text\":\"x\"}}"
eng_case "an event with no tool_input.path is skipped" skip \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","note":"src/engine/a.ts"}'
eng_case "a path written with a space after the colon runs" run \
  '{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"path": "src/engine/a.ts","text":"x"}}'

# A large write (4000 lines, about 250 KB, with escapes) still decides fast. The event holds
# the whole written text, and Kiro's timeout for this hook is 180 s.
if command -v timeout >/dev/null 2>&1; then
  big_body=$(for i in $(seq 1 4000); do printf 'const line%s = \\"quoted\\" and a \\\\ backslash, sixty chars;\\n' "$i"; done)
  big_event='{"hook_event_name":"PostToolUse","tool_name":"fs_write","tool_input":{"text":"'"$big_body"'","path":"src/engine/a.ts"},"tool_response":"ok"}'
  al="$tmp/stub-args-big.log"
  (cd "$proj2" && printf '%s' "$big_event" | PATH="$stub:$PATH" STUB_RC=0 STUB_ARGS_LOG="$al" COLDSPOT_HOOK_LOG="$tmp/hook-results-big.log" timeout 20 bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
  check "engine-tests: a 4000-line write decides within 20 s, exit 0" 0 "$?"
  [ -s "$al" ]; check "engine-tests: a 4000-line write under src/engine runs the tests" 0 "$?"
else
  echo "SKIP engine-tests: large write timing (timeout is missing)"
fi

# A symlinked log folder is not written through, in either hook, at the default path or not.
elsewhere="$tmp/elsewhere"
mkdir -p "$elsewhere"
proj3="$tmp/proj3"
mkdir -p "$proj3/src/engine"
echo '{}' > "$proj3/package.json"
echo 'export {}' > "$proj3/src/engine/a.test.ts"
ln -s "$elsewhere" "$proj3/local"
(cd "$proj3" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
check "engine-tests: a symlinked local/ keeps exit 0" 0 "$?"
(cd "$proj3" && echo '{}' | PATH="$stub:$PATH" STUB_RC=1 bash "$hooks/check-app.sh" >/dev/null 2>&1)
check "check-app: a symlinked local/ keeps exit 1" 1 "$?"
ln -s "$elsewhere" "$tmp/linkdir"
(cd "$proj3" && printf '%s' "$engine_event" | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$tmp/linkdir/hook-results.log" bash "$hooks/engine-tests.sh" >/dev/null 2>&1)
(cd "$proj3" && echo '{}' | PATH="$stub:$PATH" STUB_RC=0 COLDSPOT_HOOK_LOG="$tmp/linkdir/hook-results.log" bash "$hooks/check-app.sh" >/dev/null 2>&1)
[ -z "$(ls -A "$elsewhere")" ]; check "hook log: nothing is written through a symlinked log folder" 0 "$?"

echo "test-hooks: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
