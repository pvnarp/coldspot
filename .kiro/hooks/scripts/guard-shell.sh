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
# path); '=sh' and A=b are fine.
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
# Path safety: nothing is logged when the log path or its folder is a symlink, or
# when the path exists and is not a regular file (a FIFO, a device). A log over
# 1 MiB is renamed to <log>.1 (replacing an older one) before the next write.
# The checks are not atomic: a path swapped between the check and the write is not
# caught.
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
#   escapes. jq decodes them, so jq allows those commands.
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

# redact_marker <text> <regex>: sets RED to the text with the word after each
# regex match replaced by [redacted] (a quoted word is replaced whole).
redact_marker() {
  local s="$1" mre="$2" out="" m pre rest v vre
  while [[ $s =~ $mre ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    rest="${s#*"$m"}"
    case "$rest" in
      "'"*) vre="^'[^']*'?" ;;
      '"'*) vre='^"[^"]*"?' ;;
      *) vre='^[^[:space:]]*' ;;
    esac
    v=""
    if [[ $rest =~ $vre ]]; then v="${BASH_REMATCH[0]}"; fi
    out="${out}${pre}${m}[redacted]"
    s="${rest:${#v}}"
  done
  RED="${out}${s}"
}

# redact <text>: sets RED to the text with secrets replaced by [redacted]. It
# prefers redacting too much over too little. Forms covered:
# - URL userinfo: scheme://user:pass@host becomes scheme://[redacted]@host
# - a word whose name holds TOKEN, KEY, SECRET, PASSWORD or AUTH (any case)
#   followed by = or : (an optional closing quote is allowed, so a JSON key like
#   "password":"x" works): the value after it. After Authorization: the scheme
#   word and the value word are both redacted (Basic dTpw)
# - the word after -p (or attached, -pVALUE), and after a flag whose name holds
#   pass, password, passwd, token, secret, key or auth (--password VALUE)
# - the part after the colon in -u user:pass and --user user:pass
# - everything after "Bearer "
# - any run of 32 or more characters from A-Za-z0-9+/=_-
redact() {
  local s="$1" out="" m pre rest sp v re vre bre q dq are kw
  q="'"
  dq='"'
  bre='^[Bb][Ee][Aa][Rr][Ee][Rr] '
  re="://[^/[:space:]${dq}${q}]+@"
  while [[ $s =~ $re ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    out="${out}${pre}://[redacted]@"
    s="${s#*"$m"}"
  done
  s="${out}${s}"
  out=""
  # Value for an Authorization header: the scheme word and the value word.
  are="^[^${dq}${q}[:space:]]*([[:space:]]+[^${dq}${q}[:space:]]+)?"
  re='[[:alnum:]_.-]*([Tt][Oo][Kk][Ee][Nn]|[Kk][Ee][Yy]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]|[Aa][Uu][Tt][Hh])[[:alnum:]_.-]*"?[=:]'
  while [[ $s =~ $re ]]; do
    m="${BASH_REMATCH[0]}"
    pre="${s%%"$m"*}"
    rest="${s#*"$m"}"
    out="${out}${pre}${m}"
    case "$m" in
      *:)
        sp="${rest%%[! ]*}"
        out="${out}${sp}"
        rest="${rest#"$sp"}"
        ;;
    esac
    # A Bearer value is redacted by the Bearer rule below, which keeps the word.
    if [[ $rest =~ $bre ]]; then
      s="$rest"
      continue
    fi
    case "$m" in
      *[Aa][Uu][Tt][Hh][Oo][Rr][Ii][Zz][Aa][Tt][Ii][Oo][Nn]*:) vre="$are" ;;
      *)
        case "$rest" in
          "'"*) vre="^'[^']*'?" ;;
          '"'*) vre='^"[^"]*"?' ;;
          *) vre='^[^[:space:]]*' ;;
        esac
        ;;
    esac
    v=""
    if [[ $rest =~ $vre ]]; then v="${BASH_REMATCH[0]}"; fi
    rest="${rest:${#v}}"
    out="${out}[redacted]"
    s="$rest"
  done
  s="${out}${s}"
  kw='([Pp][Aa][Ss][Ss]([Ww][Oo][Rr][Dd]|[Ww][Dd])?|[Tt][Oo][Kk][Ee][Nn]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Kk][Ee][Yy]|[Aa][Uu][Tt][Hh])'
  redact_marker "$s" "(^|[[:space:]])-p[[:space:]]*"
  redact_marker "$RED" "(^|[[:space:]])--?[[:alnum:]_.-]*${kw}[[:alnum:]_.-]*[[:space:]]+"
  redact_marker "$RED" "(^|[[:space:]])(-u|--user)[[:space:]=]+[${dq}${q}]?[^[:space:]${dq}${q}]*:"
  s="$RED"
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

# log_block <reason> <text>: appends one line to the block log. It never fails
# the guard: every error is dropped and the caller still exits 2.
log_block() {
  (
    local reason="$1" text="$2" path ts dir size
    path="${COLDSPOT_GUARD_LOG:-}"
    [ -n "$path" ] || path="$GUARD_DIR/../../../local/guard-blocks.log"
    ts=$(date -u '+%Y-%m-%dT%H:%M:%SZ') || ts="unknown-time"
    redact "$text"
    text="$RED"
    text=${text//"$nl"/"$e_n"}
    text=${text//"$cr"/"$e_r"}
    text=${text//"$tab"/"$e_t"}
    dir="${path%/*}"
    if [ "$dir" != "$path" ]; then
      [ -L "$dir" ] && exit 0
      if [ ! -d "$dir" ]; then mkdir -p "$dir"; fi
      [ -L "$dir" ] && exit 0
      [ -d "$dir" ] || exit 0
    fi
    # Never follow a symlink and never open a FIFO or other special file.
    [ -L "$path" ] && exit 0
    if [ -e "$path" ] && [ ! -f "$path" ]; then exit 0; fi
    # Cap: a log over 1 MiB is renamed to <log>.1 before the next write.
    if [ -f "$path" ]; then
      size=$(wc -c < "$path")
      size="${size// /}"
      case "$size" in
        ''|*[!0-9]*) ;;
        *) if [ "$size" -gt 1048576 ]; then mv -f "$path" "$path.1"; fi ;;
      esac
    fi
    printf '%s\t%s\t%s\n' "$ts" "$reason" "$text" >> "$path"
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
# status of 1 alone cannot tell a timeout from end of input. When the status is 1
# and nothing was read, a wait of 2 or more seconds on $SECONDS (whole seconds,
# so a 2 second timeout always shows a difference of 2 or more) means a timeout.
# This only changes the reason given: empty input blocks either way.
input=""
read_start=$SECONDS
IFS= read -r -t 2 -d '' input
read_rc=$?
BLOCKED_TEXT="$input"
[ "$read_rc" -ne 0 ] || fail_unreadable "NUL byte in the hook input"
[ "$read_rc" -le 1 ] || fail_unreadable "timed out reading the hook input"
if [ -z "$input" ] && [ $((SECONDS - read_start)) -ge 2 ]; then
  fail_unreadable "timed out reading the hook input"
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
  local rest
  [ "${T:$P:1}" = '"' ] || fail_unreadable "the JSON reader expected a string"
  rest="${T:$((P + 1))}"
  case "$rest" in
    *'"'*) ;;
    *) fail_unreadable "a JSON string is not closed" ;;
  esac
  STR="${rest%%\"*}"
  case "$STR" in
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
  local c="$1" t pre="docker compose run --rm dev" rest s plain="" q="'" quotes before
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
  # Replace each quoted run by the plain letter q, so it counts as a word part.
  s="$rest"
  while :; do
    case "$s" in
      *"$q"*)
        before="${s%%$q*}"
        plain="${plain}${before}q"
        s="${s#*$q}"
        s="${s#*$q}"
        ;;
      *)
        plain="${plain}${s}"
        break
        ;;
    esac
  done
  # zsh replaces a word that starts with an unquoted = by a command path (the
  # EQUALS option), so the host would not pass these exact words. A quoted run is
  # now the letter q, so '=sh' and '='sh start with q and pass.
  case "$plain" in
    "="*|*" ="*) block "a word starts with = (zsh replaces =word with a command path)" ;;
  esac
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
