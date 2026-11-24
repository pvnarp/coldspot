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
# Block log (learning loop): every block appends one line to a git-ignored log:
# UTC time, the reason, the command with newline, carriage return and tab shown
# as \n, \r, \t. Default local/guard-blocks.log; COLDSPOT_GUARD_LOG overrides it.
# Secrets are redacted first (see redact). Logging never changes the result:
# if the write fails the guard still exits 2, and allowed commands are not logged.
# Path safety: nothing is logged when the log path or its folder is a symlink. A
# symlink higher up in the path is resolved once (cd -P) and the log is written at
# the resolved folder, so a repo under a symlinked folder (macOS /tmp) still logs.
# The log is opened once on a descriptor, and the line is written only when the
# descriptor is a regular file, has the same inode number as the path (ls -i of
# the path and ls -iL of /dev/fd/9) and the path is not a symlink. Inode only,
# not -ef: on macOS /dev/fd/9 is an fdesc node with the file's inode but another
# device number, so -ef is always false there. This gives up the device check, so
# a different file with an equal inode number on another device would pass; if ls
# is missing nothing is logged. The open and write run in a background subshell that a watchdog
# kills after about 2 seconds, so a FIFO swapped in after the check cannot hang the
# hook (without a sleep command there is no watchdog). A log over 1 MiB is renamed
# to <log>.1 (replacing an older one) before the next write; if <log>.1 is a
# symlink or not a regular file, the rotation is skipped and the line is still logged.
# Races that remain: a path swapped for a symlink between the checks and the open is
# followed by the open (which can create an empty file at its target, and nothing is
# written); the <log>.1 check and the rename are separate steps, so a target swapped
# in between is not caught.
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
#   sub-agent and IDE sessions cannot run host git commands either. They read
#   files with the file tools. This is kept on purpose (docs/decisions.md,
#   2026-11-23).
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
e_n='\n'
e_r='\r'
e_t='\t'

case "$0" in
  */*) GUARD_DIR="${0%/*}" ;;
  *) GUARD_DIR="." ;;
esac

# What the block log records as the command. Set once the input is known.
BLOCKED_TEXT=""
RED=""

# Regex pieces for secret values. A value is a shell word: plain characters and
# whole quoted runs, so 'blue sky', "blue sky" and -p'x y' are each one value.
# Double-quoted runs allow backslash escapes (JSON strings use them). A run with no
# closing quote runs to the end of the text, and only there: a closed run is always
# at least as long as the unclosed prefix of the same run, so the longest match
# takes the closed one.
sq="'"
dq='"'
bs='\'
SQC="${sq}[^${sq}]*${sq}"
SQU="${sq}[^${sq}]*"
DQC="${dq}([^${dq}${bs}${bs}]|${bs}${bs}.)*${dq}"
DQU="${dq}([^${dq}${bs}${bs}]|${bs}${bs}.)*"
WORD_RE="^([^[:space:]${sq}${dq}]|${SQC}|${DQC})*(${SQU}|${DQU})?"
STR_RE="^(${SQC}|${DQC}|${SQU}|${DQU})"
BARE_RE='^[^],}[:space:]]*'

# take_value <text> <json>: sets V to the secret value at the start of the text.
# json=0: a whole shell word (quoted runs included, spaces inside quotes too).
# json=1 (the key had a closing quote, as in JSON): one quoted string, or a bare
# value (number, true, false) that ends at whitespace, a comma or a closing brace.
V=""
take_value() {
  local rest="$1" json="$2"
  V=""
  if [ "$json" = 1 ]; then
    case "${rest:0:1}" in
      "$sq"|"$dq") if [[ $rest =~ $STR_RE ]]; then V="${BASH_REMATCH[0]}"; fi ;;
      *) if [[ $rest =~ $BARE_RE ]]; then V="${BASH_REMATCH[0]}"; fi ;;
    esac
  else
    if [[ $rest =~ $WORD_RE ]]; then V="${BASH_REMATCH[0]}"; fi
  fi
  return 0
}

# redact_marker <text> <regex> <mode>: sets RED to the text with the value after
# each regex match replaced by [redacted]. mode all: the whole value. mode user:
# the part after the first colon (user:pass keeps the user).
redact_marker() {
  local s="$1" mre="$2" mode="$3" out="" m pre rest v keep
  while [[ $s =~ $mre ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    rest="${s#*"$m"}"
    take_value "$rest" 0
    v="$V"
    keep=""
    if [ "$mode" = user ]; then
      case "$v" in
        *:*) keep="${v%%:*}:" ;;
        *)
          out="${out}${pre}${m}${v}"
          s="${rest:${#v}}"
          continue
          ;;
      esac
    fi
    out="${out}${pre}${m}${keep}[redacted]"
    s="${rest:${#v}}"
  done
  RED="${out}${s}"
}

# redact <text>: sets RED to the text with secrets replaced by [redacted]. It
# prefers redacting too much over too little. A value is a whole quoted or
# unquoted word (see take_value), so a quoted value with spaces is redacted whole.
# Forms covered:
# - URL userinfo: scheme://user:pass@host becomes scheme://[redacted]@host
# - a name that holds PASS, PASSWORD, PASSWD, TOKEN, KEY, SECRET or AUTH (any
#   case) followed by = or : (an optional closing quote and any whitespace,
#   newlines included, may come before the separator, and whitespace after a colon
#   is skipped, so JSON keys such as "password" : "x" and "apiKey" :12345 work):
#   the value after it. In JSON form (the key had a closing quote) a value is one
#   quoted string or a bare value up to whitespace, a comma or a closing brace.
#   After Authorization: the scheme word and the value word are both redacted.
# - the value after -p (or attached, -pVALUE), and after a flag whose name holds
#   one of those names (--password VALUE)
# - the part after the colon in -u user:pass and --user user:pass (also quoted)
# - with --password-stdin: the word after <<<, and all text before the pipe into
#   it (so echo secret | docker login --password-stdin is redacted)
# - everything after "Bearer "
# - any run of 32 or more characters from A-Za-z0-9+/=_-
redact() {
  local s="$1" out="" m pre rest sp v re bre are kw isjson auth quoted before head ph=$'\001'
  bre='^[Bb][Ee][Aa][Rr][Ee][Rr] '
  re="://[^/${dq}${sq}]+@"
  while [[ $s =~ $re ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    out="${out}${pre}://[redacted]@"
    s="${s#*"$m"}"
  done
  s="${out}${s}"
  out=""
  # Value for an Authorization header: the scheme word and the value word.
  are="^[^${dq}${sq}[:space:]]*([[:space:]]+[^${dq}${sq}[:space:]]+)?"
  kw='([Pp][Aa][Ss][Ss]([Ww][Oo][Rr][Dd]|[Ww][Dd])?|[Tt][Oo][Kk][Ee][Nn]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Kk][Ee][Yy]|[Aa][Uu][Tt][Hh])'
  re="[[:alnum:]_.-]*${kw}[[:alnum:]_.-]*[${dq}${sq}]?[[:space:]]*[=:]"
  while [[ $s =~ $re ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    rest="${s#*"$m"}"
    out="${out}${pre}${m}"
    case "$m" in
      *:)
        sp="${rest%%[![:space:]]*}"
        out="${out}${sp}"
        rest="${rest#"$sp"}"
        ;;
    esac
    # A Bearer value is redacted by the Bearer rule below, which keeps the word.
    if [[ $rest =~ $bre ]]; then
      s="$rest"
      continue
    fi
    isjson=0
    case "$m" in
      *"$dq"*|*"$sq"*) isjson=1 ;;
    esac
    auth=0
    case "$m" in
      *[Aa][Uu][Tt][Hh][Oo][Rr][Ii][Zz][Aa][Tt][Ii][Oo][Nn]*:) auth=1 ;;
    esac
    quoted=0
    case "${rest:0:1}" in
      "$sq"|"$dq") quoted=1 ;;
    esac
    v=""
    if [ "$auth" = 1 ] && [ "$quoted" = 0 ]; then
      if [[ $rest =~ $are ]]; then v="${BASH_REMATCH[0]}"; fi
    else
      take_value "$rest" "$isjson"
      v="$V"
    fi
    out="${out}[redacted]"
    s="${rest:${#v}}"
  done
  s="${out}${s}"
  # --password-stdin: the secret is piped in or given as a here-string, so it is
  # not next to a flag. Redact the here-string word, and everything before the
  # last pipe that comes before the flag (more than the secret, on purpose). This
  # runs before the flag rules below, which would otherwise take the <<< as the
  # value of --password-stdin.
  case "$s" in
    *"--password-stdin"*)
      redact_marker "$s" "<<<[[:space:]]*" all
      s="$RED"
      before="${s%%--password-stdin*}"
      case "$before" in
        *"|"*)
          head="${before%"|"*}"
          s="[redacted]${s#"$head"}"
          ;;
      esac
      ;;
  esac
  # --password-stdin is a flag name, not a value: hide it from the flag rule below
  # (which would redact the word after it) and put it back afterwards.
  s="${s//--password-stdin/$ph}"
  redact_marker "$s" "(^|[[:space:]])-p[[:space:]]*" all
  redact_marker "$RED" "(^|[[:space:]])--?[[:alnum:]_.-]*${kw}[[:alnum:]_.-]*[[:space:]]+" all
  redact_marker "$RED" "(^|[[:space:]])(-u|--user)[[:space:]=]*" user
  s="${RED//$ph/--password-stdin}"
  re='[Bb][Ee][Aa][Rr][Ee][Rr] '
  if [[ $s =~ $re ]]; then
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    s="${pre}${m}[redacted]"
  fi
  out=""
  re='[[:alnum:]+/=_-]{32,}'
  while [[ $s =~ $re ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    out="${out}${pre}[redacted]"
    s="${s#*"$m"}"
  done
  RED="${out}${s}"
}

# log_append <path> <line>: runs in a background subshell (see log_block). It
# rotates a log over 1 MiB, then opens the log once on descriptor 9 and writes
# only if the descriptor is a regular file that is the same file as the path and
# the path is not a symlink. A rotation target that is a symlink or not a regular
# file skips the rotation (the line is still logged).
log_append() {
  local path="$1" line="$2" size rot ino_path ino_fd
  if [ -f "$path" ] && [ ! -L "$path" ]; then
    size=$(wc -c < "$path")
    size="${size// /}"
    case "$size" in
      ''|*[!0-9]*) ;;
      *)
        if [ "$size" -gt 1048576 ]; then
          rot="$path.1"
          if [ ! -L "$rot" ] && { [ ! -e "$rot" ] || [ -f "$rot" ]; }; then
            mv -f "$path" "$rot"
          fi
        fi
        ;;
    esac
  fi
  {
    [ ! -L "$path" ] && [ -f /dev/fd/9 ] || exit 0
    ino_path=$(ls -i "$path")
    ino_fd=$(ls -iL /dev/fd/9)
    ino_path="${ino_path#"${ino_path%%[![:space:]]*}"}"
    ino_fd="${ino_fd#"${ino_fd%%[![:space:]]*}"}"
    ino_path="${ino_path%%[[:space:]]*}"
    ino_fd="${ino_fd%%[[:space:]]*}"
    case "$ino_path" in ''|*[!0-9]*) exit 0 ;; esac
    [ "$ino_path" = "$ino_fd" ] && printf '%s\n' "$line" >&9
  } 9>>"$path"
}

# log_block <reason> <text>: appends one line to the block log. It never fails
# the guard: every error is dropped and the caller still exits 2.
log_block() {
  (
    local reason="$1" text="$2" path ts dir base phys line cpid wpid
    path="${COLDSPOT_GUARD_LOG:-}"
    [ -n "$path" ] || path="$GUARD_DIR/../../../local/guard-blocks.log"
    ts=$(date -u '+%Y-%m-%dT%H:%M:%SZ') || ts="unknown-time"
    redact "$text"
    text="$RED"
    text=${text//"$nl"/"$e_n"}
    text=${text//"$cr"/"$e_r"}
    text=${text//"$tab"/"$e_t"}
    line="${ts}${tab}${reason}${tab}${text}"
    case "$path" in
      */*) dir="${path%/*}"; base="${path##*/}" ;;
      *) dir="."; base="$path" ;;
    esac
    [ -n "$dir" ] || dir="/"
    [ -n "$base" ] || exit 0
    # The log folder itself is never a symlink. A symlink higher up is resolved
    # once, here, and the log is written at the resolved folder.
    [ -L "$dir" ] && exit 0
    if [ ! -d "$dir" ]; then mkdir -p "$dir"; fi
    [ -L "$dir" ] && exit 0
    [ -d "$dir" ] || exit 0
    phys=$(cd -P -- "$dir" && pwd -P) || exit 0
    path="${phys%/}/$base"
    [ -L "$path" ] && exit 0
    # The open can block for good on a FIFO swapped in after the check, so the
    # write runs in the background and a watchdog kills it after 2 seconds. Without
    # a sleep command there is no watchdog and the write is waited for.
    log_append "$path" "$line" >/dev/null 2>&1 </dev/null &
    cpid=$!
    if command -v sleep >/dev/null 2>&1; then
      (
        trap 'kill "$sp" 2>/dev/null; exit 0' TERM
        sleep 2 &
        sp=$!
        wait "$sp"
        kill "$cpid" 2>/dev/null
      ) >/dev/null 2>&1 </dev/null &
      wpid=$!
      wait "$cpid"
      kill "$wpid" 2>/dev/null
      wait "$wpid"
    else
      wait "$cpid"
    fi
  ) 2>/dev/null
  return 0
}

block() {
  echo "guard-shell: only docker compose run --rm dev <plain words> runs. No pipes, redirects, ;, &&, double quotes or \$. Put anything complex inside sh -c '...'. ($1)" >&2
  log_block "$1" "$BLOCKED_TEXT"
  exit 2
}

fail_unreadable() {
  local why="${1:-the hook input is not one JSON object with a string at tool_input.command}"
  echo "guard-shell: could not read the shell command from the hook input, so it was blocked. Only docker compose run --rm dev <plain words> runs. ($why)" >&2
  log_block "unreadable input: $why" "$BLOCKED_TEXT"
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
[ "$read_rc" -ne 0 ] || fail_unreadable "NUL byte in the hook input"
[ "$read_rc" -le 1 ] || fail_unreadable "timed out reading the hook input"
if [ -z "$input" ] && [ "${BASH_VERSINFO[0]}" -le 3 ] && [ $((SECONDS - read_start)) -ge 2 ]; then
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

# check_command <command>: exit 2 unless it is the narrow form.
check_command() {
  local c="$1" t pre="docker compose run --rm dev" rest s plain="" eqplain="" content q="'" quotes before asg_re
  case "$c" in
    *"$nl"*|*"$cr"*) block "a newline or carriage return in the command" ;;
  esac
  t="${c%"${c##*[! ]}"}"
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
