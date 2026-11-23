#!/bin/bash
# Pre Tool Use on shell. Blocks host node/python tooling and bad commit text.
# Works with macOS bash 3.2 (and newer). Uses jq when present, with a bash-only
# fallback to read the command. Exit 2 blocks the command.
#
# Limits: this is a text check, not a shell parser. It does not look inside
# $(...), backticks, aliases or functions, and it splits on ; & | without
# inside quotes. A segment that starts with "docker compose run --rm dev" is
# allowed; every other segment is checked.

# Read the event JSON from stdin, waiting at most 2 seconds.
input=""
IFS= read -r -t 2 -d '' input || true

if [ -z "$input" ]; then
  echo "guard-shell: no event input, nothing checked" >&2
  exit 0
fi

# Print the shell command from the event JSON.
extract_command() {
  local raw="$1" c="" rest re
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$raw" | jq -r '.tool_input.command // empty' 2>/dev/null
    return 0
  fi
  case "$raw" in *'"command"'*) ;; *) return 0 ;; esac
  rest="${raw#*\"command\"}"
  rest="${rest#*:}"
  rest="${rest#"${rest%%[![:space:]]*}"}"
  rest="${rest#\"}"
  re='^(([^"\\]|\\.)*)'
  if [[ $rest =~ $re ]]; then c="${BASH_REMATCH[1]}"; fi
  c="${c//\\\"/\"}"
  c="${c//\\n/$'\n'}"
  c="${c//\\\\/\\}"
  printf '%s' "$c"
}

cmd=$(extract_command "$input")
if [ -z "$cmd" ]; then
  case "$input" in
    "{"*) exit 0 ;;   # JSON event with no shell command in it
    *) cmd="$input" ;; # plain command text
  esac
fi

trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

is_commit=0    # 1 when some segment starts with git commit
assign_re='^[A-Za-z_][A-Za-z0-9_]*='
nl=$'\n'

block_word() {
  echo "guard-shell: '$1' is blocked on the host. Run it as docker compose run --rm dev <command>" >&2
  exit 2
}

check_segment() {
  local seg="$1" depth="$2" w base val q rest w2 inner first last
  seg=$(trim "$seg")

  # Strip leading VAR=value assignments and an env prefix.
  while [ -n "$seg" ]; do
    w="${seg%%[[:space:]]*}"
    if [[ $w =~ $assign_re ]]; then
      val="${w#*=}"
      seg=$(trim "${seg#"$w"}")
      q="${val:0:1}"
      if [ "$q" = '"' ] || [ "$q" = "'" ]; then
        case "${val:1}" in
          *"$q"*) ;;
          *) seg=$(trim "${seg#*"$q"}") ;;
        esac
      fi
      continue
    fi
    base="${w##*/}"
    if [ "$base" = "env" ]; then
      seg=$(trim "${seg#"$w"}")
      while :; do
        w="${seg%%[[:space:]]*}"
        case "$w" in -*) seg=$(trim "${seg#"$w"}") ;; *) break ;; esac
      done
      continue
    fi
    break
  done
  [ -n "$seg" ] || return 0

  # A segment that starts with the container command is allowed.
  case "$seg" in
    "docker compose run --rm dev"|"docker compose run --rm dev "*) return 0 ;;
  esac

  w="${seg%%[[:space:]]*}"
  rest=$(trim "${seg#"$w"}")
  w="${w//\"/}"
  w="${w//\'/}"
  base="${w##*/}"

  case "$base" in
    node|npm|npx|pnpm|yarn|python|python3|pip|pip3|sed|awk|grep)
      block_word "$base"
      ;;
    bash|sh|zsh|dash)
      if [ "$depth" -lt 3 ]; then
        rest=" $rest"
        case "$rest" in
          *" -c "*|*" -lc "*|*" -ec "*)
            inner="${rest#*" -c "}"
            [ "$inner" = "$rest" ] && inner="${rest#*" -lc "}"
            [ "$inner" = "$rest" ] && inner="${rest#*" -ec "}"
            inner=$(trim "$inner")
            first="${inner:0:1}"
            if [ "$first" = '"' ] || [ "$first" = "'" ]; then
              inner="${inner:1}"
              last="${inner: -1}"
              [ "$last" = "$first" ] && inner="${inner%?}"
              [ "$first" = '"' ] && inner="${inner//\\\"/\"}"
            fi
            check_command "$inner" $((depth + 1))
            ;;
        esac
      fi
      ;;
    git)
      w2="${rest%%[[:space:]]*}"
      [ "$w2" = "commit" ] && is_commit=1
      ;;
  esac
  return 0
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

# Check every segment of a command.
check_command() {
  local text="$1" depth="$2" seg
  local segs=()
  split_command "$text"
  segs=("${SEGS[@]}")
  for seg in "${segs[@]}"; do
    check_segment "$seg" "$depth"
  done
}

check_command "$cmd" 0

# For git commit, refuse tool trailers and dashes in the command text.
if [ "$is_commit" -eq 1 ]; then
  em=$(printf '\342\200\224')
  en=$(printf '\342\200\223')
  lower=$(printf '%s' "$cmd" | tr '[:upper:]' '[:lower:]')
  case "$lower" in
    *co-authored-by*)
      echo "guard-shell: commit text contains Co-authored-by, which AGENTS.md rule 5 forbids" >&2; exit 2 ;;
    *"generated with"*|*"generated by"*)
      echo "guard-shell: commit text contains a Generated with/by trailer, which AGENTS.md rule 5 forbids" >&2; exit 2 ;;
  esac
  case "$cmd" in
    *"$em"*|*"$en"*|*'\u2014'*|*'\u2013'*)
      echo "guard-shell: commit text contains an em or en dash, which AGENTS.md rule 9 forbids" >&2; exit 2 ;;
  esac
fi

exit 0
