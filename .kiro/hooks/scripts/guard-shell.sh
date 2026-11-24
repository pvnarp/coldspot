#!/bin/bash
# Pre Tool Use on shell. Allows only container commands on the host shell.
# Works with macOS bash 3.2 and newer (bash 3.2 features only). It uses jq when
# present and a bash-only fallback otherwise to read the command. Exit 2 blocks
# the command. Where the guard cannot parse a command with confidence, it blocks.
#
# The rule: a command passes only when every segment starts with exactly
# "docker compose run --rm dev " followed by a command. Segments are made by
# splitting on these characters outside quotes and comments: ; and & and |,
# newline and carriage return. So &&, || and |& split too, and a pipe into a
# host command is blocked. A carriage return is not whitespace to bash, so it
# is a separator here and the text after it must start with the container form.
# Everything else is blocked, read-only host commands included (cat, echo, ls,
# git, cd, true, scripts, loops). Also blocked:
# - any redirect the host shell would perform, outside quotes, except
#   >/dev/null, 2>/dev/null, &>/dev/null, </dev/null and descriptor copies
#   such as 2>&1, each followed by a space, tab, newline, ; & | or the end
#   (never a carriage return);
# - $( and backticks outside single quotes and $'...' quotes (they are expanded
#   inside double quotes too), and <( and >( outside all quotes;
# - a ${...} expansion that contains @ (prompt expansion), and also one that
#   contains a quote, backslash, $, backtick, parenthesis, brace or !, or that
#   has no closing brace, because the guard cannot check those with confidence;
# - a leading VAR=value assignment or wrapper (env, sudo, nohup, time,
#   command, exec) before the docker command, because it no longer matches;
# - a command that ends inside an open single, double or $'...' quote.
# Quote handling follows bash: in single quotes everything is text; in $'...'
# a backslash escapes the next character and nothing is expanded; in double
# quotes only $( ${ and backticks are expanded. Redirect and <( >( characters
# inside quotes are text for the container command.
# Comments follow bash: outside quotes, # starts a comment only at the start of
# a word (start of the command or after a space, tab, newline, ; & | or an
# open parenthesis, never after a carriage return or inside a word such as
# a#b). The comment runs to the next newline, which still ends the segment.
# A backslash-newline pair outside single quotes and $'...' is removed before
# any other check, as bash does, so the joined text is what gets checked.
# When the hook input cannot be read as one JSON object holding a string at
# tool_input.command, the command is blocked. Plain text input is not accepted.
#
# Limits:
# - This is a text check, not a shell parser. Aliases and functions are not
#   looked into.
# - Anything inside the container is not checked.
# - Any argument after "dev" goes to the container, and an agent that edits
#   compose.yaml could add a host mount.
# - It is a Kiro hook, so another tool is not covered.
# - It applies to every agent and chat in this workspace, so the reviewer
#   sub-agent and IDE sessions cannot run host git commands either. They read
#   files with the file tools. This is kept on purpose (docs/decisions.md,
#   2026-11-23).
# - A payload that has the "command" or "tool_input" key text more than once
#   is blocked, because jq and the fallback reader could pick different ones.
# - The fallback reader checks the shape (balanced braces, the command key at
#   the top of tool_input) but is not a full JSON validator. jq is stricter.
# - Pre Task Execution hooks warn but do not block.

fail_unreadable() {
  echo "guard-shell: could not read the shell command from the hook input, so it was blocked" >&2
  exit 2
}

block() {
  echo "guard-shell: $1 Host shell commands are blocked. Run it as docker compose run --rm dev <command>" >&2
  exit 2
}

nl=$'\n'
tab=$'\t'
cr=$'\r'

# Read the event JSON from stdin, waiting at most 2 seconds.
input=""
IFS= read -r -t 2 -d '' input || true
trimmed="${input#"${input%%[![:space:]]*}"}"
trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
[ -n "$trimmed" ] || fail_unreadable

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

# json_depth <text>: sets JD to the brace and bracket depth at the end of the
# text, or -1 when the text ends inside a string or closes more than it opens.
json_depth() {
  local s="$1" i=0 len=${#1} ch d=0 ins=0
  while [ "$i" -lt "$len" ]; do
    ch="${s:$i:1}"
    if [ "$ins" -eq 1 ]; then
      case "$ch" in
        "\\") i=$((i + 1)) ;;
        '"') ins=0 ;;
      esac
    else
      case "$ch" in
        '"') ins=1 ;;
        "{"|"[") d=$((d + 1)) ;;
        "}"|"]")
          d=$((d - 1))
          if [ "$d" -lt 0 ]; then JD=-1; return 0; fi
          ;;
      esac
    fi
    i=$((i + 1))
  done
  if [ "$ins" -eq 1 ]; then JD=-1; else JD=$d; fi
}

# Fallback reader for the command string, used when jq is missing. It sets cmd.
# It accepts only one complete object that holds "tool_input":{ ... "command":"..." ... }
# with the command key directly inside tool_input. Anything else is unreadable.
parse_fallback() {
  local t="$1" pre rest mid c sen bs dq nlc tab2 cr2 re lastc
  cmd=""
  case "$t" in "{"*"}") ;; *) fail_unreadable ;; esac
  json_depth "$t"
  [ "$JD" -eq 0 ] || fail_unreadable
  case "$t" in *'"tool_input"'*) ;; *) fail_unreadable ;; esac
  pre="${t%%\"tool_input\"*}"
  json_depth "$pre"
  [ "$JD" -eq 1 ] || fail_unreadable
  pre="${pre%"${pre##*[![:space:]]}"}"
  case "${pre: -1}" in "{"|",") ;; *) fail_unreadable ;; esac
  rest="${t#*\"tool_input\"}"
  re='^[[:space:]]*:[[:space:]]*[{]'
  if [[ $rest =~ $re ]]; then rest="${rest:${#BASH_REMATCH[0]}}"; else fail_unreadable; fi
  case "$rest" in *'"command"'*) ;; *) fail_unreadable ;; esac
  mid="{${rest%%\"command\"*}"
  json_depth "$mid"
  [ "$JD" -eq 1 ] || fail_unreadable
  mid="${mid%"${mid##*[![:space:]]}"}"
  lastc="${mid: -1}"
  case "$lastc" in "{"|",") ;; *) fail_unreadable ;; esac
  rest="${rest#*\"command\"}"
  re='^[[:space:]]*:[[:space:]]*"'
  if [[ $rest =~ $re ]]; then rest="${rest:${#BASH_REMATCH[0]}}"; else fail_unreadable; fi
  re='^(([^"\\]|\\.)*)"'
  if [[ $rest =~ $re ]]; then
    c="${BASH_REMATCH[1]}"
    rest="${rest:${#BASH_REMATCH[0]}}"
  else
    fail_unreadable
  fi
  re='^[[:space:]]*[,}]'
  [[ $rest =~ $re ]] || fail_unreadable
  sen=$'\001'; bs='\'; dq='"'; nlc=$'\n'; tab2=$'\t'; cr2=$'\r'
  # Turn \\ into a placeholder first and back last, so \\n stays a backslash and n.
  c=${c//"$bs$bs"/"$sen"}
  c=${c//"$bs$dq"/"$dq"}
  c=${c//"${bs}n"/"$nlc"}
  c=${c//"${bs}t"/"$tab2"}
  c=${c//"${bs}r"/"$cr2"}
  c=${c//"${bs}/"/"/"}
  # Any backslash left is an escape the guard does not decode (\u, \b, \f).
  case "$c" in *"$bs"*) fail_unreadable ;; esac
  c=${c//"$sen"/"$bs"}
  cmd="$c"
}

# trim only spaces and tabs, the blanks bash itself skips between words.
trim() {
  local s="$1" ws=$' \t'
  s="${s#"${s%%[!$ws]*}"}"
  s="${s%"${s##*[!$ws]}"}"
  printf '%s' "$s"
}

# An allowed redirect is followed by a space, tab, newline, ; & | or the end.
# A carriage return is not in this list. Between > and /dev/null only a space
# or tab is allowed.
allow_end='([ '$'\t'$'\n'';&|]|$)'
allow_null_re='^((&>|[<>])['$' \t'']*/dev/null)'"$allow_end"
allow_copy_re='^([<>]&[0-9]+)'"$allow_end"

# Remove backslash-newline pairs the way bash does: outside single quotes and
# $'...' quotes, and also inside double quotes and comments. Sets JOINED.
join_lines() {
  local text="$1" i=0 len=${#1} ch nx q="" out="" last
  while [ "$i" -lt "$len" ]; do
    ch="${text:$i:1}"
    nx="${text:$((i + 1)):1}"
    case "$q" in
      "'")
        out="$out$ch"
        [ "$ch" = "'" ] && q=""
        ;;
      "A")
        out="$out$ch"
        if [ "$ch" = "\\" ]; then
          out="$out$nx"; i=$((i + 1))
        elif [ "$ch" = "'" ]; then
          q=""
        fi
        ;;
      '"')
        if [ "$ch" = "\\" ]; then
          if [ "$nx" = "$nl" ]; then
            i=$((i + 1))
          else
            out="$out$ch$nx"; i=$((i + 1))
          fi
        else
          out="$out$ch"
          [ "$ch" = '"' ] && q=""
        fi
        ;;
      "#")
        if [ "$ch" = "\\" ] && [ "$nx" = "$nl" ]; then
          i=$((i + 1))
        else
          out="$out$ch"
          [ "$ch" = "$nl" ] && q=""
        fi
        ;;
      *)
        case "$ch" in
          "'") q="'"; out="$out$ch" ;;
          '"') q='"'; out="$out$ch" ;;
          "\\")
            if [ "$nx" = "$nl" ]; then
              i=$((i + 1))
            else
              out="$out$ch$nx"; i=$((i + 1))
            fi
            ;;
          '$')
            if [ "$nx" = "'" ]; then
              q="A"; out="$out$ch$nx"; i=$((i + 1))
            else
              out="$out$ch"
            fi
            ;;
          "#")
            last="${out: -1}"
            case "$last" in
              ""|" "|"$tab"|"$nl"|";"|"&"|"|"|"(") q="#" ;;
            esac
            out="$out$ch"
            ;;
          *) out="$out$ch" ;;
        esac
        ;;
    esac
    i=$((i + 1))
  done
  JOINED="$out"
}

# brace_check <text> <index of the $>: blocks a ${...} expansion the guard
# cannot vouch for. Prompt expansion (${x@P}) can run a command held in a variable.
brace_check() {
  local t="$1" i="$2" body rb='}' bc
  body="${t:$((i + 2))}"
  case "$body" in
    *"$rb"*) body="${body%%"$rb"*}" ;;
    *) block "a \${ expansion has no closing brace, so it cannot be checked." ;;
  esac
  for bc in '@' "'" '"' '\' '$' '`' '(' ')' '{' '!'; do
    case "$body" in
      *"$bc"*) block "a \${...} expansion containing $bc can run code in the host shell." ;;
    esac
  done
}

# Walk the joined command once. Track quote and comment state like bash, block
# substitutions and every redirect except the allowed ones, and split on
# ; & | newline and carriage return outside quotes and comments. The segments,
# with allowed redirects and comments removed and quotes kept, go in SEGS.
# States: "" none, ' single, A $'...', " double, # comment.
scan() {
  local text="$1" i=0 len=${#1} ch nx np prev="" q="" cur="" rest n d
  SEGS=()
  while [ "$i" -lt "$len" ]; do
    ch="${text:$i:1}"
    nx="${text:$((i + 1)):1}"
    np="$ch"
    case "$q" in
      "'")
        cur="$cur$ch"
        [ "$ch" = "'" ] && q=""
        ;;
      "A")
        cur="$cur$ch"
        if [ "$ch" = "\\" ]; then
          cur="$cur$nx"; i=$((i + 1))
        elif [ "$ch" = "'" ]; then
          q=""
        fi
        ;;
      '"')
        case "$ch" in
          "\\") cur="$cur$ch$nx"; i=$((i + 1)) ;;
          '`') block "a backtick substitution is expanded by the host shell." ;;
          '$')
            [ "$nx" = "(" ] && block "a \$( substitution is expanded by the host shell."
            [ "$nx" = "{" ] && brace_check "$text" "$i"
            cur="$cur$ch"
            ;;
          '"') q=""; cur="$cur$ch" ;;
          *) cur="$cur$ch" ;;
        esac
        ;;
      "#")
        if [ "$ch" = "$nl" ]; then
          SEGS+=("$cur"); cur=""; q=""
        fi
        ;;
      *)
        case "$ch" in
          "'") q="'"; cur="$cur$ch" ;;
          '"') q='"'; cur="$cur$ch" ;;
          "\\") cur="$cur$ch$nx"; i=$((i + 1)); np="$nx" ;;
          '`') block "a backtick substitution is expanded by the host shell." ;;
          '$')
            if [ "$nx" = "'" ]; then
              q="A"; cur="$cur$ch$nx"; i=$((i + 1)); np="'"
            else
              [ "$nx" = "(" ] && block "a \$( substitution is expanded by the host shell."
              [ "$nx" = "{" ] && brace_check "$text" "$i"
              cur="$cur$ch"
            fi
            ;;
          "#")
            case "$prev" in
              ""|" "|"$tab"|"$nl"|";"|"&"|"|"|"(") q="#" ;;
              *) cur="$cur$ch" ;;
            esac
            ;;
          "<"|">"|"&")
            if [ "$nx" = "(" ]; then
              block "a $ch( process substitution is expanded by the host shell."
            fi
            if [ "$ch" = "&" ] && [ "$nx" != ">" ]; then
              SEGS+=("$cur"); cur=""     # a plain separator
            else
              rest="${text:$i}"
              n=0
              if [[ $rest =~ $allow_null_re ]]; then
                n=${#BASH_REMATCH[1]}
              elif [ "$ch" != "&" ] && [[ $rest =~ $allow_copy_re ]]; then
                n=${#BASH_REMATCH[1]}
              fi
              [ "$n" -gt 0 ] || block "a host redirect is blocked, only /dev/null and descriptor copies such as 2>&1 are allowed."
              # Drop file descriptor digits that sit right before the operator.
              d="$cur"
              while :; do
                case "${d: -1}" in [0-9]) d="${d%?}" ;; *) break ;; esac
              done
              case "${d: -1}" in
                ""|" "|"$tab"|";"|"&"|"|") cur="$d" ;;
              esac
              i=$((i + n - 1))
              np=" "
            fi
            ;;
          ";"|"|"|"$nl"|"$cr") SEGS+=("$cur"); cur="" ;;
          *) cur="$cur$ch" ;;
        esac
        ;;
    esac
    prev="$np"
    i=$((i + 1))
  done
  case "$q" in
    ""|"#") ;;
    *) block "a quote is still open at the end of the command, so it cannot be checked." ;;
  esac
  SEGS+=("$cur")
}

# Read the command from the event JSON. Both readers fail closed.
count_key "$input" '"command"'
[ "$COUNT" -le 1 ] || fail_unreadable
count_key "$input" '"tool_input"'
[ "$COUNT" -le 1 ] || fail_unreadable

cmd=""
if command -v jq >/dev/null 2>&1; then
  cmd=$(printf '%s' "$input" | jq -er '.tool_input.command | select(type == "string")' 2>/dev/null) || fail_unreadable
else
  parse_fallback "$trimmed"
fi
[ -n "$cmd" ] || fail_unreadable

prefix="docker compose run --rm dev "
JOINED=""
join_lines "$cmd"
scan "$JOINED"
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
