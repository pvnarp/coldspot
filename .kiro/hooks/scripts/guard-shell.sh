#!/bin/bash
# Pre Tool Use on shell. Allows only one narrow command form on the host shell.
# Works with macOS bash 3.2 and newer (bash 3.2 features only). It uses jq when
# present and a bash-only fallback otherwise to read the command. Exit 2 blocks
# the command. Where the guard cannot vouch for a command, it blocks.
#
# The narrow form (IAC-517). A command passes only when it is exactly
#   docker compose run --rm dev
# followed by one or more words, separated by single or repeated spaces. Each
# word is built only from:
#   - plain characters: A-Z a-z 0-9 _ - . / : = , + @ %
#   - single-quoted runs '...' whose content has no ' (and, like the whole
#     command, no newline, carriage return or NUL). Inside them anything else
#     is text for the container: # \ " $ | > ; and so on. A word may join plain
#     and quoted runs, for example --grep='a b'.
# A word may not start with an unquoted = (zsh replaces =word with a command
# path); '=sh', '='sh and 'A=b' are fine. Empty quoted runs ('' '''') are looked
# past, because zsh removes them first, so ''=sh is blocked like =sh. A word may
# not start with an unquoted shell
# identifier followed by = (NAME=value, also NAME+=value): under bash's keyword
# option (set -k) such a word becomes an environment variable for docker (PATH=,
# DOCKER_HOST=, DOCKER_CONFIG=, COMPOSE_FILE= would change what runs). Quote it:
# 'NAME=value'. An = after a non-identifier is fine (--reporter=verbose, a.b=c).
# This NAME= rule needs no empty-quote change: bash -k needs the raw text before =
# to be an identifier, so ''PATH=x and PATH''=x are not assignments in bash. Any
# quoted run, empty or not, stays a % there, which breaks the identifier.
# Everything else is blocked: any other character outside single quotes (# \ "
# $ backtick ; & | < > ( ) { } [ ] * ? ~ ! ^ and tab), a newline or carriage
# return anywhere, an unclosed quote, nothing after dev, and anything before
# docker. Trailing spaces are trimmed. Leading spaces and tabs are not: the
# command must start exactly with docker. Because no character that
# bash or zsh treats as syntax can appear outside single quotes, the host shell
# runs exactly one docker command with these words, in bash 3.2 and in zsh.
# Anything complex goes inside sh -c '...', which runs in the container.
#
# Second form (docs/decisions.md, 2026-11-30, IAC-518): a command that starts with
# "git ", "gh " or "codex exec -s read-only " also passes, as one command only. See
# check_host_tool for what blocks it. The exact command bash local-ci/gate.sh quick
# also passes, with nothing after it. The docker form above is unchanged.
#
# Removed with the old scanner, because the narrow form makes it unreachable:
# the comment handling, the ANSI-C $'...' quote handling, the backslash-newline
# joining, the redirect allowlist (/dev/null and 2>&1), the $( ` <( >( checks,
# the ${...} checks, the segment splitting on ; & | and the leading VAR=value
# and wrapper checks. Every one of those characters is now blocked outright.
#
# Hook input readers (both fail closed):
# - jq: the whole input is read as a stream (jq -s) and must be exactly one
#   top-level JSON object with a string at .tool_input.command. jq's exit status
#   is checked, and a command that holds a NUL is refused.
# - No jq: a small JSON reader in bash. It accepts one object, rejects any
#   backslash in the input (the narrow form never needs one), rejects trailing
#   commas and anything it cannot parse, and takes the command only when the
#   command key is a direct member of the tool_input object.
# - Both block when the input holds a NUL byte, including trailing bytes after
#   it, and when the text "command" or "tool_input" appears more than once.
# - jq also counts the tool_input and tool_input.command members as jq sees them
#   (jq -n --stream reports every member, so an escaped spelling such as
#   "\u0063ommand" next to "command" counts twice) and blocks when either is
#   present more than once. The raw text counts stay as well (fail closed).
#
# Block log (learning loop): every block appends one line to a git-ignored log,
# four fields separated by tabs:
#   UTC time TAB the block reason TAB the first word TAB a short hash
# This describes the lines written since the no-command-text change (owner decision,
# docs/decisions.md, 2026-11-24). A log from before it, or its rotated <log>.1, may
# still hold older lines with three fields and command text. Delete such a log: the
# rotation moves an old log into <log>.1 unchanged.
# Default local/guard-blocks.log; COLDSPOT_GUARD_LOG overrides it. Nothing else
# from the command or from the raw hook input is ever written (owner decision,
# docs/decisions.md, 2026-11-24: the log keeps no command text, so there is no
# redaction to get wrong).
# - The time is UTC, or the literal unknown-time when date fails.
# - The reason is one of this script's own fixed messages.
# - The first word is the text before the first space or tab of the command,
#   written only if it is 1 to 32 characters, all from A-Za-z0-9_./-, and holds
#   no =. Otherwise (other). When the input could not be read at all,
#   (unreadable).
# - The short hash is the first 12 hex characters of the SHA-256 of the full
#   command text (of the raw input when unreadable). It tries shasum -a 256 (macOS)
#   and then sha256sum (Debian), each in turn, and uses the first that exits 0 with a
#   valid 64-hex-character digest. It is nohash when none works. It is also nohash
#   when the raw input was not read whole (it holds a NUL byte, so read stopped
#   there, or the read timed out): a hash of a prefix says nothing about the input.
#   The hash only groups repeats of one command. It is not a secret store: a short
#   or guessable command (or a password in one) could be recovered from it by
#   guessing and hashing candidates. The text reaches the hash tool through a pipe,
#   never a file. The tool's own output does go to a file in the private folder made
#   for the logging (mktemp -d, readable by the user only): the file is removed as soon
#   as the tool has ended, and the output is accepted only as exactly one line, a
#   64-hex-character digest with at most the tool's "  -" file name column. A faulty tool
#   that echoes its input would leave that text in the file for that one step, and an
#   exit at the deadline leaves it until the folder is removed a moment later.
# Allowed commands are not logged. Logging never changes the result: if the write
# fails the guard still exits 2.
# Path safety: nothing is logged when the log path or its folder is a symlink. A
# symlink higher up in the path is resolved once (cd -P) and the log is written at
# the resolved folder, so a repo under a symlinked folder (macOS /tmp) still logs.
# The log is opened once on a descriptor, and the line is written only when the
# descriptor is a regular file, has the same inode number as the path (ls -i of
# the path and ls -iL of /dev/fd/9) and the path is not a symlink. Inode only,
# not -ef: on macOS /dev/fd/9 is an fdesc node with the file's inode but another
# device number, so -ef is always false there. This gives up the device check, so
# a different file with an equal inode number on another device would pass.
# Deadline: one deadline of about 2 seconds covers the work of the logging worker: the
# time (date), the hash, the folder checks (mkdir), the size check (ls -ln), the
# rotation (mv), the open and the write. It is one shared budget, not one per step:
# the two hash tools (shasum, then sha256sum) share it with everything else, so a slow
# first tool that uses it up leaves no time for the second tool and no log line. The
# deadline does not cover the mktemp -d that makes the private folder, the rm -rf that
# removes it at the end, or the rm -f of the hash output file (all three run without a
# watchdog). All of the worker runs in the background. A watchdog sleeps 2 seconds,
# then kills the worker and the one tracked external process it has running (date, a
# hash tool, mkdir, ls or mv). The worker starts those commands in the background and
# keeps the process id in the private folder (bash 3.2 has no setsid, so the processes
# are tracked by id). The parent ends the watchdog's sleep as soon as the worker
# returns, so a normal block does not wait for the deadline. Once the deadline has
# fired, the watchdog finishes killing the worker and its child even if the parent
# signals it meanwhile, and the parent waits for it. When the deadline fires nothing more
# is logged and the guard still exits 2. The open can block for good on a FIFO swapped
# in after the check; it is a bash redirection, so the worker has no child while it
# waits and the kill stops it. It needs sleep, ls, mktemp and rm: if any is missing,
# nothing is logged (and nothing is created or moved), rather than waiting without a
# bound. The private folder holds only process ids and command output (a digest that
# is removed at once, a size, an inode number) and is removed at the end.
# A log over 1 MiB is renamed to <log>.1 (replacing an older one) before the next
# write; if <log>.1 is a symlink or not a regular file, the rotation is skipped and
# the line is still logged. The size is read in bytes: LS_BLOCK_SIZE, BLOCK_SIZE and
# BLOCKSIZE are unset for the worker. GNU ls -l shows sizes in other units when
# LS_BLOCK_SIZE or BLOCK_SIZE is set (BLOCKSIZE alone does not change it; it is unset
# as well, to be safe).
# Races that remain: a path swapped for a symlink between the checks and the open is
# followed by the open (which can create an empty file at its target, and nothing is
# written); the <log>.1 check and the rename are separate steps, so a target swapped
# in between is not caught; and a process can start in the instant between its fork
# and the record of its process id, so a deadline in that instant would not kill it.
# Rule: every new bypass or false block becomes a case in scripts/guard-cases.tsv
# before its fix. scripts/test-hooks.sh runs that file on every gate.
#
# Limits:
# - This is a text check, not a shell parser. Aliases and functions are not
#   looked into.
# - Anything inside the container is not checked, including everything inside
#   sh -c '...'. Any argument after "dev" goes to the container, and an agent
#   that edits compose.yaml could add a host mount.
# - It is a Kiro hook, so another tool is not covered.
# - It applies to every agent and chat in this workspace, so the reviewer
#   sub-agent and IDE sessions could not run host git commands. Since 2026-11-30
#   (docs/decisions.md) single git, gh and codex exec -s read-only commands pass
#   for every agent; the 2026-11-23 entry is unchanged and still covers the rest.
# - Normal commands with a pipe, a redirect, ; or && or double quotes are
#   blocked. Kiro puts them inside sh -c '...' (see .kiro/steering/tech.md).
# - The fallback reader blocks a command whose JSON form needs a backslash (a
#   double quote or backslash inside single quotes), because it does not decode
#   escapes. jq decodes them, so jq allows those commands. A literal DEL (U+007F)
#   in a JSON string is valid JSON and is accepted by both readers; other control
#   characters in a string are refused.
# - The fallback reader is not a full JSON validator beyond the shape it needs.
# - Pre Task Execution hooks warn but do not block.

export LC_ALL=C

nl=$'\n'
tab=$'\t'
cr=$'\r'

case "$0" in
  */*) GUARD_DIR="${0%/*}" ;;
  *) GUARD_DIR="." ;;
esac

# What the block log hashes: the command, or the raw input when it was unreadable.
# Set once the input is known. It is never written to the log.
BLOCKED_TEXT=""

# 1 when BLOCKED_TEXT is the whole command or the whole input. 0 when the input was
# cut (at a NUL byte, or because the read timed out), so a hash of what was read would
# say nothing about the whole input: the log then writes nohash.
HASHABLE=1

# The logging worker (log_work and what it calls) runs in a background subshell under
# one deadline (see log_block). Every external command it starts goes through
# run_tracked, which records the process id in $WORK_DIR/cur while it runs, so the
# watchdog can kill it. WORK_DIR is a private folder made by mktemp -d.
WORK_DIR=""

# run_tracked <output file> <command> [args]: runs the command in the background with
# its output in <output file> (its errors dropped and no input), records its process id
# in $WORK_DIR/cur, waits for it and clears the record. Returns the command's status.
# A kill of the worker (the watchdog) leaves the record, and the watchdog kills the
# process it names. A small window remains between the fork and the record.
run_tracked() {
  local out="$1" p rc
  shift
  "$@" >"$out" 2>/dev/null </dev/null &
  p=$!
  printf '%s\n' "$p" > "$WORK_DIR/cur"
  wait "$p"
  rc=$?
  : > "$WORK_DIR/cur"
  return "$rc"
}

# rotate_log <path>: renames a log over 1 MiB to <path>.1 (replacing an older one).
# It never opens the log: the size comes from ls -ln (a stat), and mv renames. A
# <path>.1 that is a symlink or not a regular file skips the rotation (the line is
# still logged). GNU ls -l can show sizes in other units when LS_BLOCK_SIZE or
# BLOCK_SIZE is set (BLOCKSIZE alone does not change it), so log_work unsets all three
# (the size must be in bytes).
rotate_log() {
  local path="$1" lsl size rot
  [ -f "$path" ] && [ ! -L "$path" ] || return 0
  run_tracked "$WORK_DIR/lsl" ls -ln "$path" || return 0
  lsl=$(< "$WORK_DIR/lsl")
  IFS=' ' read -r _ _ _ _ size _ <<< "$lsl"
  case "$size" in
    ''|*[!0-9]*) return 0 ;;
  esac
  if [ "$size" -gt 1048576 ]; then
    rot="$path.1"
    if [ ! -L "$rot" ] && { [ ! -e "$rot" ] || [ -f "$rot" ]; }; then
      run_tracked "$WORK_DIR/mv" mv -f "$path" "$rot"
    fi
  fi
  return 0
}

# log_append <path> <line>: the open and the write, run inside the logging worker. The
# open on descriptor 9 is the only step that can block (a FIFO with no reader), and bash
# does it itself, so the worker has no child process while it waits and the watchdog's
# kill of the worker stops it. After the open it starts only two ls calls that stat and
# never open or wait (ls -i of the path, ls -iL of /dev/fd/9), both through run_tracked,
# so the watchdog kills them too. It writes only if the descriptor is a regular file
# that is the same file as the path and the path is not a symlink.
log_append() {
  local path="$1" line="$2" ino_path ino_fd
  {
    [ ! -L "$path" ] && [ -f /dev/fd/9 ] || exit 0
    run_tracked "$WORK_DIR/ino1" ls -i "$path" || exit 0
    run_tracked "$WORK_DIR/ino2" ls -iL /dev/fd/9 || exit 0
    ino_path=$(< "$WORK_DIR/ino1")
    ino_fd=$(< "$WORK_DIR/ino2")
    ino_path="${ino_path#"${ino_path%%[![:space:]]*}"}"
    ino_fd="${ino_fd#"${ino_fd%%[![:space:]]*}"}"
    ino_path="${ino_path%%[[:space:]]*}"
    ino_fd="${ino_fd%%[[:space:]]*}"
    case "$ino_path" in ''|*[!0-9]*) exit 0 ;; esac
    [ "$ino_path" = "$ino_fd" ] && printf '%s\n' "$line" >&9
  } 9>>"$path"
}

# first_word <command text>: sets FW to what the block log records of the command:
# the text before the first space or tab, only if it is 1 to 32 characters, all
# from A-Za-z0-9_./- (so it holds no =). Anything else is (other).
FW=""
first_word() {
  local w="$1"
  w="${w%%" "*}"
  w="${w%%"$tab"*}"
  FW="(other)"
  [ -n "$w" ] && [ "${#w}" -le 32 ] || return 0
  case "$w" in
    *[!A-Za-z0-9_./-]*) return 0 ;;
    *=*) return 0 ;;
  esac
  FW="$w"
  return 0
}

# hash_with <tool> [args]: tries one hash tool on HASH_IN. Returns 0 and sets HASH to the
# first 12 hex characters of the digest when the tool exists, exits 0 and prints exactly
# one line: a 64-hex-character digest, optionally followed by the file name column of the
# tool (for stdin: two spaces and a dash). Otherwise returns 1 and leaves HASH alone.
# The text goes in through a pipe, so it is never written to a file. The tool's own output
# does reach a file in the private folder (bash 3.2 has no way to keep its process id and
# read a pipe in one step), so the file is removed as soon as the tool has ended, before it
# is looked at: a faulty tool that echoes its input leaves that text on disk only for the
# length of this step, in a folder only the user can read, and an exit by the deadline is
# cleaned up when the folder is removed. The tool's process id goes into $WORK_DIR/cur for
# the watchdog.
HASH_IN=""
hash_with() {
  local out p rc digest rest re='^[0-9a-f]{64}$' tail_re='^ +[*]?-$'
  command -v "$1" >/dev/null 2>&1 || return 1
  printf '%s' "$HASH_IN" 2>/dev/null | "$@" > "$WORK_DIR/hash" 2>/dev/null &
  p=$!
  printf '%s\n' "$p" > "$WORK_DIR/cur"
  wait "$p"
  rc=$?
  : > "$WORK_DIR/cur"
  out=""
  [ "$rc" -ne 0 ] || out=$(< "$WORK_DIR/hash")
  rm -f "$WORK_DIR/hash"
  [ "$rc" -eq 0 ] || return 1
  case "$out" in
    *"$nl"*) return 1 ;;
  esac
  digest="${out%%[[:space:]]*}"
  rest="${out#"$digest"}"
  [[ $digest =~ $re ]] || return 1
  [ -z "$rest" ] || [[ $rest =~ $tail_re ]] || return 1
  HASH="${digest:0:12}"
  return 0
}

# hash_text <text>: sets HASH to the first 12 hex characters of the SHA-256 of the
# text. It tries shasum -a 256 (macOS) and then sha256sum (Debian), each in turn, and
# uses the first one that exits 0 with a valid 64-hex-character digest. It is nohash
# when none works, or when HASHABLE is 0 (the input was not read whole).
HASH="nohash"
hash_text() {
  HASH="nohash"
  [ "$HASHABLE" = 1 ] || return 0
  HASH_IN="$1"
  hash_with shasum -a 256 || hash_with sha256sum
  return 0
}

# log_work <reason> <text> <kind>: everything that makes and writes the log line: the
# time, the hash, the folder checks, the rotation, the open and the write. It runs in a
# background subshell under the watchdog in log_block. Only the reason, the first word
# and a short hash of the text are written, never the text.
log_work() {
  local reason="$1" text="$2" kind="${3:-command}" path ts dir base phys line
  # GNU ls -l shows sizes in other units when LS_BLOCK_SIZE or BLOCK_SIZE is set. The
  # size check needs bytes. BLOCKSIZE alone does not change it; it is unset too.
  unset LS_BLOCK_SIZE BLOCK_SIZE BLOCKSIZE
  path="${COLDSPOT_GUARD_LOG:-}"
  [ -n "$path" ] || path="$GUARD_DIR/../../../local/guard-blocks.log"
  ts=""
  if run_tracked "$WORK_DIR/date" date -u '+%Y-%m-%dT%H:%M:%SZ'; then ts=$(< "$WORK_DIR/date"); fi
  [ -n "$ts" ] || ts="unknown-time"
  reason="${reason//"$nl"/ }"
  reason="${reason//"$cr"/ }"
  reason="${reason//"$tab"/ }"
  if [ "$kind" = unreadable ]; then
    FW="(unreadable)"
  else
    first_word "$text"
  fi
  hash_text "$text"
  line="${ts}${tab}${reason}${tab}${FW}${tab}${HASH}"
  case "$path" in
    */*) dir="${path%/*}"; base="${path##*/}" ;;
    *) dir="."; base="$path" ;;
  esac
  [ -n "$dir" ] || dir="/"
  [ -n "$base" ] || exit 0
  # The log folder itself is never a symlink. A symlink higher up is resolved
  # once, here, and the log is written at the resolved folder.
  [ -L "$dir" ] && exit 0
  if [ ! -d "$dir" ]; then run_tracked "$WORK_DIR/mkdir" mkdir -p "$dir"; fi
  [ -L "$dir" ] && exit 0
  [ -d "$dir" ] || exit 0
  phys=$(cd -P -- "$dir" && pwd -P) || exit 0
  path="${phys%/}/$base"
  [ -L "$path" ] && exit 0
  rotate_log "$path"
  log_append "$path" "$line"
  exit 0
}

# log_block <reason> <text> <kind>: appends one line to the block log. kind is
# unreadable when the hook input could not be read (the text is then the raw
# input), and anything else for a command. It never fails the guard: every error is
# dropped and the caller still exits 2.
#
# One deadline of about 2 seconds is shared by the worker's steps (log_work: the time,
# the hash tools, mkdir, the size check, the rotation, the open and the write); see the
# Deadline paragraph in the header for what it does not cover. A watchdog sleeps 2
# seconds and then kills the worker and the one tracked external process it has running
# (whose process id the worker keeps in $WORK_DIR/cur). bash 3.2 has no setsid, so the
# processes are tracked by id. When the deadline fires, nothing more is logged and the
# guard still exits with its verdict. A normal block does not wait for the deadline: the
# parent ends the watchdog's sleep as soon as the worker returns. After the deadline has
# fired, a TERM from the parent does not stop the watchdog from killing the child. Needs
# sleep, ls, mktemp and rm: if any is missing nothing is logged, and nothing is created
# or moved.
log_block() {
  (
    local reason="$1" text="$2" kind="${3:-command}" wk wd
    command -v sleep >/dev/null 2>&1 || exit 0
    command -v ls >/dev/null 2>&1 || exit 0
    command -v mktemp >/dev/null 2>&1 || exit 0
    command -v rm >/dev/null 2>&1 || exit 0
    WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/coldspot-guard.XXXXXX" 2>/dev/null) || exit 0
    [ -d "$WORK_DIR" ] || exit 0
    : > "$WORK_DIR/cur"
    log_work "$reason" "$text" "$kind" >/dev/null 2>&1 </dev/null &
    wk=$!
    (
      # The watchdog. It sleeps 2 seconds in the background and waits for that sleep. The
      # parent sends TERM when the worker is done: the handler only ends the sleep, so the
      # wait returns with a status other than 0 and the watchdog leaves. It never exits
      # inside the handler. A TERM that arrives after the sleep has ended (the deadline
      # path has started, and the parent's wait on the killed worker returns) is therefore
      # harmless: the watchdog goes on to kill the worker and then the one process the
      # worker was waiting for. The trap is set before the sleep starts, so ending the
      # watchdog always ends its sleep too.
      stop=0
      sp=""
      trap 'stop=1; [ -z "$sp" ] || kill "$sp" 2>/dev/null' TERM
      sleep 2 &
      sp=$!
      [ "$stop" = 0 ] || kill "$sp" 2>/dev/null
      wait "$sp"
      wrc=$?
      sp=""
      [ "$wrc" -eq 0 ] || exit 0
      kill "$wk" 2>/dev/null
      cur=""
      read -r cur < "$WORK_DIR/cur"
      [ -z "$cur" ] || kill "$cur" 2>/dev/null
    ) >/dev/null 2>&1 </dev/null &
    wd=$!
    wait "$wk"
    kill "$wd" 2>/dev/null
    wait "$wd"
    rm -rf "$WORK_DIR"
  ) 2>/dev/null
  return 0
}

block() {
  echo "guard-shell: only docker compose run --rm dev <plain words> runs. No pipes, redirects, ;, &&, double quotes or \$. Put anything complex inside sh -c '...'. One git, gh or codex exec -s read-only command also runs, with nothing chained. ($1)" >&2
  log_block "$1" "$BLOCKED_TEXT" command
  exit 2
}

fail_unreadable() {
  local why="${1:-the hook input is not one JSON object with a string at tool_input.command}"
  echo "guard-shell: could not read the shell command from the hook input, so it was blocked. Only docker compose run --rm dev <plain words> runs. ($why)" >&2
  log_block "unreadable input: $why" "$BLOCKED_TEXT" unreadable
  exit 2
}

# Read the event JSON from stdin, waiting at most 2 seconds. read -d '' stops at
# the first NUL: status 0 means a NUL was found (so bytes after it were not
# read), 1 means end of input with no NUL, above 1 means a timeout or error.
#
# bash 3.2 (macOS) returns 1 on a timeout and leaves the variable empty, so a
# status of 1 alone cannot tell a timeout from end of input. On bash 3.x only, when
# the status is 1 and nothing was read, a wait of 2 or more seconds on $SECONDS
# (whole seconds, so it can also reach 2 for an empty input closed after about
# 1.2 seconds) gives the honest wording "a timeout or an empty input". On bash 4
# and later the status alone decides: above 128 is a timeout, 1 with no data is
# empty input. This only changes the reason given: empty input blocks either way.
input=""
read_start=$SECONDS
IFS= read -r -t 2 -d '' input
read_rc=$?
BLOCKED_TEXT="$input"
[ "$read_rc" -ne 0 ] || { HASHABLE=0; fail_unreadable "NUL byte in the hook input"; }
[ "$read_rc" -le 1 ] || { HASHABLE=0; fail_unreadable "timed out reading the hook input"; }
if [ -z "$input" ] && [ "${BASH_VERSINFO[0]}" -le 3 ] && [ $((SECONDS - read_start)) -ge 2 ]; then
  HASHABLE=0
  fail_unreadable "no hook input within about 2 seconds (a timeout or an empty input)"
fi
case "$input" in
  *[![:space:]]*) ;;
  *) fail_unreadable "empty hook input" ;;
esac

# count_key <text> <key text>: sets COUNT to the number of times the key text appears.
count_key() {
  local s="$1" k="$2"
  COUNT=0
  while :; do
    case "$s" in
      *"$k"*) s="${s#*"$k"}"; COUNT=$((COUNT + 1)) ;;
      *) break ;;
    esac
  done
}

# Fallback JSON reader (no jq). Globals: T text, P position, STR last string.
# It accepts one object whose strings hold no backslash (checked before it runs).
jp_ws() {
  while :; do
    case "${T:$P:1}" in
      " "|"$tab"|"$nl"|"$cr") P=$((P + 1)) ;;
      *) break ;;
    esac
  done
}

# jp_string: reads a "..." string at P into STR. No escapes exist (no backslash
# in the input), and a raw control character is not valid JSON, so both fail.
jp_string() {
  local rest chk del=$'\177'
  [ "${T:$P:1}" = '"' ] || fail_unreadable "the JSON reader expected a string"
  rest="${T:$((P + 1))}"
  case "$rest" in
    *'"'*) ;;
    *) fail_unreadable "a JSON string is not closed" ;;
  esac
  STR="${rest%%\"*}"
  # JSON allows a literal DEL (U+007F) in a string; every other control character
  # is refused.
  chk="${STR//"$del"/}"
  case "$chk" in
    *[[:cntrl:]]*) fail_unreadable "a JSON string holds a control character" ;;
  esac
  P=$((P + ${#STR} + 2))
}

# jp_value <depth>: skips one JSON value of any kind.
jp_value() {
  local rest re
  [ "$1" -le 16 ] || fail_unreadable "the JSON is nested too deeply"
  jp_ws
  case "${T:$P:1}" in
    '"') jp_string ;;
    "{") jp_object "$1" 0 ;;
    "[") jp_array "$1" ;;
    *)
      re='^(true|false|null|-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?)'
      rest="${T:$P}"
      [[ $rest =~ $re ]] || fail_unreadable "the JSON reader found an unreadable value"
      P=$((P + ${#BASH_REMATCH[0]}))
      ;;
  esac
}

jp_array() {
  P=$((P + 1))
  jp_ws
  if [ "${T:$P:1}" = "]" ]; then P=$((P + 1)); return 0; fi
  while :; do
    jp_value $(($1 + 1))
    jp_ws
    case "${T:$P:1}" in
      ",") P=$((P + 1)) ;;
      "]") P=$((P + 1)); return 0 ;;
      *) fail_unreadable "the JSON reader found a bad array" ;;
    esac
  done
}

# jp_object <depth> <mode>: mode 1 is the top-level object (looks for
# tool_input), mode 2 is the tool_input object (looks for command), 0 is any
# other object. A trailing comma fails because a key must follow every comma.
jp_object() {
  local mode="$2" key
  P=$((P + 1))
  jp_ws
  if [ "${T:$P:1}" = "}" ]; then P=$((P + 1)); return 0; fi
  while :; do
    jp_ws
    jp_string
    key="$STR"
    jp_ws
    [ "${T:$P:1}" = ":" ] || fail_unreadable "the JSON reader expected a colon"
    P=$((P + 1))
    jp_ws
    if [ "$mode" = 1 ] && [ "$key" = "tool_input" ]; then
      [ "$TI_SEEN" = 0 ] || fail_unreadable "tool_input appears twice"
      TI_SEEN=1
      [ "${T:$P:1}" = "{" ] || fail_unreadable "tool_input is not an object"
      jp_object $(($1 + 1)) 2
    elif [ "$mode" = 2 ] && [ "$key" = "command" ]; then
      [ "$CMD_SEEN" = 0 ] || fail_unreadable "command appears twice"
      CMD_SEEN=1
      jp_string
      cmd="$STR"
    else
      jp_value $(($1 + 1))
    fi
    jp_ws
    case "${T:$P:1}" in
      ",") P=$((P + 1)) ;;
      "}") P=$((P + 1)); return 0 ;;
      *) fail_unreadable "the JSON reader found a bad object" ;;
    esac
  done
}

parse_fallback() {
  T="$1"
  P=0
  STR=""
  TI_SEEN=0
  CMD_SEEN=0
  cmd=""
  case "$T" in
    *'\'*) fail_unreadable "a backslash in the hook input (the no-jq reader does not decode escapes)" ;;
  esac
  jp_ws
  [ "${T:$P:1}" = "{" ] || fail_unreadable "the hook input is not a JSON object"
  jp_object 1 1
  jp_ws
  [ "$P" -eq "${#T}" ] || fail_unreadable "text after the JSON object"
  [ "$CMD_SEEN" = 1 ] || fail_unreadable "no string at tool_input.command"
}

# check_host_tool <command>: the command starts with "git ", "gh " or
# "codex exec -s read-only " (docs/decisions.md, 2026-11-30). It passes only when
# it holds none of the characters that chain, redirect or expand: ; & | a backtick,
# any $, > and <, =( <( >( (zsh process substitution), and a ( right after * ? or ]
# (a zsh glob qualifier, which can run code). It also blocks the options and
# subcommands that make git, gh or codex run another program: git -c, --config-env,
# --exec-path, --upload-pack, --receive-pack, --ext-diff, rebase --exec or -x,
# bisect run, submodule foreach, filter-branch, difftool; codex exec with a second
# -s, --sandbox, --dangerously-bypass-approvals-and-sandbox, --full-auto, -c or
# --config; gh api with -X, --method, -f, -F, --field, --raw-field, --input or
# graphql; gh alias and gh extension. A newline, carriage return, tab or other control
# character is refused. git long options shortened to a unique prefix of 3 or more
# characters (--upl, --upload-p, --rece, --exe, --ext-d, --config-e) are refused too,
# by git_long_option_prefix_check. These are word checks on the text, not a parser.
# The owner's Kiro permissions file stops dangerous pushes and git config changes.
check_host_tool() {
  local c="$1" rest
  case "$c" in
    *";"*) block "a ; after a host tool command (nothing may be chained)" ;;
    *"&"*) block "a & after a host tool command (nothing may be chained)" ;;
    *"|"*) block "a | after a host tool command (nothing may be chained)" ;;
    *'`'*) block "a backtick in a host tool command" ;;
    *'$'*) block "a \$ in a host tool command (no substitution or expansion)" ;;
    *">"*|*"<"*) block "a redirect in a host tool command" ;;
    *"=("*|*"<("*|*">("*) block "a zsh process substitution in a host tool command" ;;
    *"*("*|*"?("*|*"]("*) block "a zsh glob qualifier ( after * ? or ] in a host tool command" ;;
    *[[:cntrl:]]*) block "a control character (such as a tab) in a host tool command" ;;
  esac
  case "$c" in
    "git "*)
      git_long_option_prefix_check "$c"
      hp "$c" -c && block "git -c (runs code through config) in a host tool command"
      hp "$c" --config-env && block "git --config-env in a host tool command"
      hp "$c" --exec-path && block "git --exec-path in a host tool command"
      hp "$c" --upload-pack && block "git --upload-pack in a host tool command"
      hp "$c" --receive-pack && block "git --receive-pack in a host tool command"
      hp "$c" --ext-diff && block "git --ext-diff in a host tool command"
      if hw "$c" rebase; then
        hp "$c" --exec && block "git rebase --exec in a host tool command"
        hp "$c" -x && block "git rebase -x in a host tool command"
      fi
      if hw "$c" bisect && hw "$c" run; then block "git bisect run in a host tool command"; fi
      if hw "$c" submodule && hw "$c" foreach; then block "git submodule foreach in a host tool command"; fi
      hw "$c" filter-branch && block "git filter-branch in a host tool command"
      hw "$c" difftool && block "git difftool in a host tool command"
      ;;
    "gh api "*)
      hp "$c" -X && block "gh api -X in a host tool command"
      hp "$c" --method && block "gh api --method in a host tool command"
      hp "$c" -f && block "gh api -f in a host tool command"
      hp "$c" -F && block "gh api -F in a host tool command"
      hp "$c" --field && block "gh api --field in a host tool command"
      hp "$c" --raw-field && block "gh api --raw-field in a host tool command"
      hp "$c" --input && block "gh api --input in a host tool command"
      hw "$c" graphql && block "gh api graphql (a POST) in a host tool command"
      ;;
    "gh alias"*|"gh extension"*)
      block "gh alias or gh extension (can run a shell) in a host tool command"
      ;;
    "codex exec -s read-only "*)
      rest="${c#codex exec -s read-only }"
      hp "$rest" -s && block "a second -s after codex exec -s read-only"
      hp "$rest" --sandbox && block "codex --sandbox after codex exec -s read-only"
      hp "$rest" --dangerously-bypass-approvals-and-sandbox && block "codex --dangerously-bypass-approvals-and-sandbox"
      hp "$rest" --full-auto && block "codex --full-auto"
      hp "$rest" -c && block "codex -c after codex exec -s read-only"
      hp "$rest" --config && block "codex --config after codex exec -s read-only"
      ;;
  esac
}

# git_long_option_prefix_check <command>: git takes a long option shortened to any
# unique prefix, so --upload-p=x runs the same program as --upload-pack=x. Blocks any
# word that starts with -- whose name (the text before the first =) has at least 3
# characters and is a prefix of one of the blocked long options. A full name that only
# starts the same way (--unified, --upstream, --exclude, --exit-code) is not a prefix of
# a blocked option, so it passes. Words are split on spaces only; check_host_tool has
# already refused tabs and other control characters.
git_long_option_prefix_check() {
  local rest="$1" w n d
  while [ -n "$rest" ]; do
    w="${rest%% *}"
    if [ "$w" = "$rest" ]; then rest=""; else rest="${rest#* }"; fi
    case "$w" in
      --*)
        n="${w#--}"
        n="${n%%=*}"
        [ "${#n}" -ge 3 ] || continue
        for d in config-env exec-path upload-pack receive-pack ext-diff exec; do
          case "$d" in
            "$n"*) block "a git long option that is a prefix of --$d in a host tool command" ;;
          esac
        done
        ;;
    esac
  done
}

# hw <text> <word>: succeeds when the word is one of the space-separated words of the text.
# hp <text> <prefix>: succeeds when some word of the text starts with the prefix.
hw() {
  case " $1 " in *" $2 "*) return 0 ;; esac
  return 1
}
hp() {
  case " $1 " in *" $2"*) return 0 ;; esac
  return 1
}

# check_command <command>: exit 2 unless it is the narrow form or a host tool command.
check_command() {
  local c="$1" t pre="docker compose run --rm dev" rest s plain="" eqplain="" content q="'" quotes before asg_re
  case "$c" in
    *"$nl"*|*"$cr"*) block "a newline or carriage return in the command" ;;
  esac
  t="${c%"${c##*[! ]}"}"
  # Host tools for the PR flow (IAC-518): one git, gh or codex exec -s read-only
  # command, with nothing chained after it. The gate is the one exact command below.
  case "$t" in
    "bash local-ci/gate.sh quick") return 0 ;;
  esac
  case "$t" in
    "git "*|"gh "*|"codex exec -s read-only "*)
      check_host_tool "$t"
      return 0
      ;;
  esac
  case "$t" in
    "$pre "*) ;;
    "$pre") block "nothing after dev" ;;
    *) block "the command does not start with docker compose run --rm dev" ;;
  esac
  rest="${t#"$pre"}"
  rest="${rest#"${rest%%[! ]*}"}"
  [ -n "$rest" ] || block "nothing after dev"
  # Every quote outside a quoted run opens one, and a quoted run holds no quote,
  # so an odd number of quotes means one is not closed.
  quotes="${rest//[!$q]/}"
  [ $(( ${#quotes} % 2 )) -eq 0 ] || block "a single quote is not closed"
  # Replace each quoted run by the plain character %, so it counts as a word part
  # (and, unlike a letter, cannot pass for part of an identifier).
  s="$rest"
  while :; do
    case "$s" in
      *"$q"*)
        before="${s%%$q*}"
        plain="${plain}${before}%"
        s="${s#*$q}"
        content="${s%%$q*}"
        eqplain="${eqplain}${before}"
        [ -z "$content" ] || eqplain="${eqplain}%"
        s="${s#*$q}"
        ;;
      *)
        plain="${plain}${s}"
        eqplain="${eqplain}${s}"
        break
        ;;
    esac
  done
  # zsh removes empty quoted runs ('') first and then replaces a word that starts
  # with an unquoted = by a command path (the EQUALS option), so the host would not
  # pass these exact words. eqplain drops empty runs, so ''=sh is =sh. A non-empty
  # quoted run is %, so '=sh' and '='sh start with % and pass.
  case "$eqplain" in
    "="*|*" ="*) block "a word starts with = (zsh replaces =word with a command path)" ;;
  esac
  # Under bash's keyword option (set -k) an unquoted NAME=value word anywhere
  # becomes an environment variable for docker (PATH=, DOCKER_HOST=, ...). A quoted
  # run is %, so 'NAME=value' and A'='b do not match.
  asg_re='(^| )[A-Za-z_][A-Za-z0-9_]*[+]?='
  if [[ $plain =~ $asg_re ]]; then
    block "a word starts with NAME= (bash -k would make it an environment variable for docker); quote the word, for example 'NAME=value'"
  fi
  plain="${plain// /}"
  case "$plain" in
    *[![:alnum:]_./:=,+@%-]*) block "a character outside plain words and single quotes (such as # \\ \" \$ ; & | < > ( ) { } [ ] * ? ~ ! ^ or a tab)" ;;
  esac
}

# Read the command from the event JSON. Both readers fail closed.
count_key "$input" '"command"'
[ "$COUNT" -le 1 ] || fail_unreadable '"command" appears more than once'
count_key "$input" '"tool_input"'
[ "$COUNT" -le 1 ] || fail_unreadable '"tool_input" appears more than once'

cmd=""
if command -v jq >/dev/null 2>&1; then
  # The shell appends the jq status after the output, so a trailing newline in
  # the command survives and the status is checked. jq -r adds one newline.
  jq_filter='if (length == 1) and ((.[0] | type) == "object") and ((.[0].tool_input | type) == "object") and ((.[0].tool_input.command | type) == "string") and ((.[0].tool_input.command | contains("\u0000")) | not) then .[0].tool_input.command else error("unreadable") end'
  jq_out=$(printf '%s' "$input" | jq -s -r "$jq_filter" 2>/dev/null; printf 'X%s' "$?")
  jq_rc="${jq_out##*X}"
  jq_out="${jq_out%X*}"
  [ "$jq_rc" = "0" ] || fail_unreadable "jq could not read one JSON object with a string at tool_input.command"
  cmd="${jq_out%$'\n'}"
  # Count the members as jq sees them (escaped key spellings included).
  # jq --stream emits a leaf event [path, value] (two elements) for each scalar
  # or empty container, and a closing event [path] (one element) for each
  # non-empty container, where path is the path of that container's LAST child.
  # So a container at depth d closes with a path of length d + 1.
  #   tool_input members (depth 1): a leaf with path exactly ["tool_input"]
  #     (scalar or empty object), or a closing event with a path of length 2
  #     starting "tool_input" (a non-empty tool_input object closing).
  #   command members (depth 2): a leaf with path exactly ["tool_input","command"],
  #     or a closing event with a path of length 3 starting "tool_input","command"
  #     (a non-empty command container closing). The closing event of tool_input
  #     itself, [["tool_input","command"]] when command is the last key, has
  #     length 2 and is not counted as a command member.
  # Expected output "<tool_input count> <command count>" for:
  #   {"tool_input":{"command":"x"}}  events: [[ti,command],"x"] [[ti,command]] [[ti]]   -> 1 1
  #   {"tool_input":{"command":"x","command":"y"}}  two leaves at [ti,command]          -> 1 2
  #   {"tool_input":{"command":"x"},"tool_input":{"command":"y"}}  two of each           -> 2 2
  #   {"tool_input":{"command":"x","o":{"k":1}}}  [[ti,o,k],1] [[ti,o,k]] [[ti,o]] ...  -> 1 1
  #   {"tool_input":{"command":"x","o":[1]}}  same shape with index 0                     -> 1 1
  #   {"tool_input":{"command":"x","n":1}}  command not last: [[ti,n],1] [[ti,n]]        -> 1 1
  #   {"tool_input":{}}  one leaf [["tool_input"],{}]                                    -> 1 0
  # Only real jq proves this filter; scripts/test-hooks.sh stubs return fixed text.
  jq_dup_filter='reduce inputs as $e ([0,0]; ($e | length) as $n | $e[0] as $p | (if ($n == 2 and $p == ["tool_input"]) or ($n == 1 and ($p | length) == 2 and $p[0] == "tool_input") then .[0] += 1 else . end) | (if ($n == 2 and $p == ["tool_input","command"]) or ($n == 1 and ($p | length) == 3 and $p[0] == "tool_input" and $p[1] == "command") then .[1] += 1 else . end)) | "\(.[0]) \(.[1])"'
  jq_out=$(printf '%s' "$input" | jq -n --stream -r "$jq_dup_filter" 2>/dev/null; printf 'X%s' "$?")
  jq_rc="${jq_out##*X}"
  jq_out="${jq_out%X*}"
  jq_out="${jq_out%$'\n'}"
  [ "$jq_rc" = "0" ] || fail_unreadable "jq could not count the tool_input and command members"
  dup_re='^[0-9]+ [0-9]+$'
  [[ $jq_out =~ $dup_re ]] || fail_unreadable "jq gave an unreadable member count"
  [ "${jq_out% *}" -le 1 ] || fail_unreadable "tool_input appears more than once (as jq reads the keys)"
  [ "${jq_out#* }" -le 1 ] || fail_unreadable "tool_input.command appears more than once (as jq reads the keys)"
else
  parse_fallback "$input"
fi
[ -n "$cmd" ] || fail_unreadable "empty command"

BLOCKED_TEXT="$cmd"
check_command "$cmd"

exit 0
