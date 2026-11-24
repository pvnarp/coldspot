#!/bin/bash
# Pre Tool Use on shell. Allows only container commands on the host shell.
# Works with macOS bash 3.2 and newer. It uses jq when present and a bash-only
# fallback otherwise to read the command. Exit 2 blocks the command.
#
# The rule: a command passes only when every segment starts with exactly
# "docker compose run --rm dev " followed by a command. Segments are made by
# splitting on these characters outside quotes: ; and & and | and newline.
# So &&, || and |& split too, and a pipe into a host command is blocked.
# Everything else is blocked, read-only host commands included (cat, echo, ls,
# git, cd, true, scripts, loops). Also blocked:
# - any redirect the host shell would perform, outside quotes, except
#   >/dev/null, 2>/dev/null, &>/dev/null, </dev/null and descriptor copies
#   such as 2>&1;
# - $( and backticks outside single quotes, and <( and >( anywhere outside
#   single quotes, because the host expands them before docker runs;
# - a leading VAR=value assignment or wrapper (env, sudo, nohup, time,
#   command, exec) before the docker command, because it no longer matches.
# Redirect characters inside quotes are text for the container command.
# When the hook input cannot be read, the command is blocked.
#
# Limits:
# - This is a text check, not a shell parser. Aliases and functions are not
#   looked into.
# - Anything inside the container is not checked.
# - Any argument after "dev" goes to the container, and an agent that edits
#   compose.yaml could add a host mount.
# - It is a Kiro hook, so another tool is not covered.
# - It applies to every agent in this workspace, so the reviewer sub-agent
#   and IDE sessions cannot run host git commands either.
# - Pre Task Execution hooks warn but do not block.

fail_unreadable() {
  echo "guard-shell: could not read the shell command from the hook input, so it was blocked" >&2
  exit 2
}

block() {
  echo "guard-shell: $1 Host shell commands are blocked. Run it as docker compose run --rm dev <command>" >&2
  exit 2
}

# Read the event JSON from stdin, waiting at most 2 seconds.
input=""
IFS= read -r -t 2 -d '' input || true
trimmed="${input#"${input%%[![:space:]]*}"}"
[ -n "$trimmed" ] || fail_unreadable

# Fallback reader for the command string, used when jq is missing. It sets cmd.
parse_fallback() {
  local raw="$1" rest re c="" sen bs dq nlc tab cr
  cmd=""
  case "$raw" in *'"command"'*) ;; *) return 0 ;; esac
  rest="${raw#*\"command\"}"
  rest="${rest#*:}"
  rest="${rest#"${rest%%[![:space:]]*}"}"
  case "$rest" in '"'*) ;; *) return 0 ;; esac
  rest="${rest#\"}"
  re='^(([^"\\]|\\.)*)"'
  if [[ $rest =~ $re ]]; then c="${BASH_REMATCH[1]}"; else return 0; fi
  sen=$'\001'; bs='\'; dq='"'; nlc=$'\n'; tab=$'\t'; cr=$'\r'
  # Turn \\ into a placeholder first and back last, so \\n stays a backslash and n.
  c=${c//"$bs$bs"/"$sen"}
  case "$c" in *"${bs}u"*) fail_unreadable ;; esac
  c=${c//"$bs$dq"/"$dq"}
  c=${c//"${bs}n"/"$nlc"}
  c=${c//"${bs}t"/"$tab"}
  c=${c//"${bs}r"/"$cr"}
  c=${c//"${bs}/"/"/"}
  c=${c//"$sen"/"$bs"}
  cmd="$c"
}

trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

nl=$'\n'
# An allowed redirect is followed by a space, a separator or the end.
allow_null_re='^((&>|[<>])[[:space:]]*/dev/null)([[:space:]]|[;&|]|$)'
allow_copy_re='^([<>]&[0-9]+)([[:space:]]|[;&|]|$)'

# Walk the command once. Block substitutions and every redirect except the
# allowed ones. Put the command with the allowed redirects removed in the
# global SANITIZED, with quotes kept.
sanitize() {
  local text="$1" i=0 len=${#1} ch nx q="" out="" rest d n
  while [ "$i" -lt "$len" ]; do
    ch="${text:$i:1}"
    nx="${text:$((i + 1)):1}"
    if [ "$q" = "'" ]; then
      out="$out$ch"
      [ "$ch" = "'" ] && q=""
    elif [ "$q" = '"' ]; then
      case "$ch" in
        "\\") out="$out$ch$nx"; i=$((i + 1)) ;;
        '`') block "a backtick substitution is expanded by the host shell." ;;
        '$')
          [ "$nx" = "(" ] && block "a \$( substitution is expanded by the host shell."
          out="$out$ch"
          ;;
        '<'|'>')
          [ "$nx" = "(" ] && block "a $ch( process substitution is expanded by the host shell."
          out="$out$ch"
          ;;
        '"') q=""; out="$out$ch" ;;
        *) out="$out$ch" ;;
      esac
    else
      case "$ch" in
        "'"|'"') q="$ch"; out="$out$ch" ;;
        "\\") out="$out$ch$nx"; i=$((i + 1)) ;;
        '`') block "a backtick substitution is expanded by the host shell." ;;
        '$')
          [ "$nx" = "(" ] && block "a \$( substitution is expanded by the host shell."
          out="$out$ch"
          ;;
        '<'|'>'|'&')
          if [ "$nx" = "(" ]; then
            block "a $ch( process substitution is expanded by the host shell."
          fi
          rest="${text:$i}"
          n=0
          if [ "$ch" = "&" ] && [ "$nx" != ">" ]; then
            out="$out$ch"          # a plain separator
          else
            if [[ $rest =~ $allow_null_re ]]; then
              n=${#BASH_REMATCH[1]}
            elif [ "$ch" != "&" ] && [[ $rest =~ $allow_copy_re ]]; then
              n=${#BASH_REMATCH[1]}
            fi
            [ "$n" -gt 0 ] || block "a host redirect is blocked, only /dev/null and descriptor copies such as 2>&1 are allowed."
            # Drop file descriptor digits that sit right before the operator.
            d="$out"
            while :; do
              case "${d: -1}" in [0-9]) d="${d%?}" ;; *) break ;; esac
            done
            case "${d: -1}" in
              ""|[[:space:]]|";"|"&"|"|") out="$d" ;;
            esac
            i=$((i + n - 1))
          fi
          ;;
        *) out="$out$ch" ;;
      esac
    fi
    i=$((i + 1))
  done
  SANITIZED="$out"
}

# Split text on ; & && || | and newlines, only outside single and double
# quotes. The pieces go into the global array SEGS.
split_command() {
  local text="$1" i=0 len=${#1} ch q="" cur=""
  SEGS=()
  while [ "$i" -lt "$len" ]; do
    ch="${text:$i:1}"
    if [ -n "$q" ]; then
      cur="$cur$ch"
      if [ "$q" = '"' ] && [ "$ch" = "\\" ] && [ $((i + 1)) -lt "$len" ]; then
        i=$((i + 1))
        cur="$cur${text:$i:1}"
      elif [ "$ch" = "$q" ]; then
        q=""
      fi
    else
      case "$ch" in
        "'"|'"') q="$ch"; cur="$cur$ch" ;;
        "\\")
          cur="$cur$ch"
          if [ $((i + 1)) -lt "$len" ]; then
            i=$((i + 1))
            cur="$cur${text:$i:1}"
          fi
          ;;
        ";"|"|"|"&"|"$nl") SEGS+=("$cur"); cur="" ;;
        *) cur="$cur$ch" ;;
      esac
    fi
    i=$((i + 1))
  done
  SEGS+=("$cur")
}

# Read the command from the event JSON.
cmd=""
if command -v jq >/dev/null 2>&1; then
  cmd=$(printf '%s' "$input" | jq -r 'if (.tool_input.command | type) == "string" then .tool_input.command else empty end' 2>/dev/null)
else
  parse_fallback "$input"
fi
if [ -z "$cmd" ]; then
  case "$trimmed" in
    "{"*) fail_unreadable ;;   # JSON event with no readable shell command
    *) cmd="$input" ;;         # plain command text
  esac
fi

prefix="docker compose run --rm dev "
SANITIZED=""
sanitize "$cmd"
split_command "$SANITIZED"
segs=("${SEGS[@]}")
count=0
for seg in "${segs[@]}"; do
  seg=$(trim "$seg")
  [ -n "$seg" ] || continue
  count=$((count + 1))
  case "$seg" in
    "$prefix"?*) ;;
    *) block "'${seg%%[[:space:]]*}' does not start with the container form." ;;
  esac
done
[ "$count" -gt 0 ] || fail_unreadable

exit 0
