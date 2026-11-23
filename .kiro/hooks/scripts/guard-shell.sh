#!/bin/bash
# Pre Tool Use on shell. Blocks host node and python tooling and bad commit text.
# Works with macOS bash 3.2 and newer. It uses jq when present and a bash-only
# fallback otherwise to read the command. Exit 2 blocks the command.
#
# This is a text check, not a shell parser. It splits the command into
# segments on these characters outside quotes: ; and & and | and newline.
# So &&, || and |& split too. It checks the first word of every segment.
# A segment that starts with "docker compose run --rm dev" is allowed.
# When the hook input cannot be read, the command is blocked.
#
# Limits:
# - It does not look inside $(...), <(...) or backticks, or into aliases or functions.
# - Case patterns are not parsed.
# - Interpreters not on the blocklist are not checked.
# - Scripts run inside the container are not checked.
# - Any docker command passes the guard, and an agent that edits compose.yaml
#   could add a host mount, so coldspot.json asks before docker commands other
#   than docker compose run --rm dev.
# - Pre Task Execution hooks warn but do not block.

fail_unreadable() {
  echo "guard-shell: could not read the shell command from the hook input, so it was blocked" >&2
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

is_commit=0    # 1 when some segment is a git commit
assign_re='^[A-Za-z_][A-Za-z0-9_]*='
redir_re='^([0-9]*[<>]|&>)'
redir_op_re='^([0-9]*(>|>>)|<|&>)$'
nl=$'\n'

block_word() {
  echo "guard-shell: '$1' is blocked on the host. Run it as docker compose run --rm dev <command>" >&2
  exit 2
}

# Drop leading option words from the caller's variable rest. $1 lists the
# options that take a separate argument; that argument is dropped too.
drop_opts() {
  local w1
  while :; do
    rest=$(trim "$rest")
    w1="${rest%%[[:space:]]*}"
    case "$w1" in
      --) rest=$(trim "${rest#"$w1"}"); return 0 ;;
      -?*) ;;
      *) return 0 ;;
    esac
    rest=$(trim "${rest#"$w1"}")
    case " $1 " in
      *" $w1 "*) w1="${rest%%[[:space:]]*}"; rest=$(trim "${rest#"$w1"}") ;;
    esac
  done
}

# Read the next shell word from the caller's variable t into tok, without quotes.
next_token() {
  local i=0 len ch q=""
  t=$(trim "$t")
  len=${#t}
  tok=""
  while [ "$i" -lt "$len" ]; do
    ch="${t:$i:1}"
    if [ -n "$q" ]; then
      if [ "$ch" = "$q" ]; then
        q=""
      elif [ "$q" = '"' ] && [ "$ch" = "\\" ]; then
        i=$((i + 1))
        tok="$tok${t:$i:1}"
      else
        tok="$tok$ch"
      fi
    else
      case "$ch" in
        [[:space:]]) break ;;
        "'"|'"') q="$ch" ;;
        "\\") i=$((i + 1)); tok="$tok${t:$i:1}" ;;
        *) tok="$tok$ch" ;;
      esac
    fi
    i=$((i + 1))
  done
  t="${t:$i}"
}

# A script file may run on the host only from these folders.
script_check() {
  local f="${1//\"/}"
  f=${f//\'/}
  f="${f#./}"
  case "$f" in
    *..*) ;;
    .kiro/hooks/scripts/*|scripts/*|local-ci/*) return 0 ;;
  esac
  echo "guard-shell: running '$f' on the host is blocked. Run it as docker compose run --rm dev bash $f" >&2
  exit 2
}

# Check text as a command one level deeper. Strips one pair of outer quotes.
# Uses depth from the calling check_segment.
nested_check() {
  local inner="$1" first last
  if [ "$depth" -ge 3 ]; then
    echo "guard-shell: shell commands nested more than 3 deep are blocked" >&2
    exit 2
  fi
  first="${inner:0:1}"
  if [ "$first" = '"' ] || [ "$first" = "'" ]; then
    inner="${inner:1}"
    last="${inner: -1}"
    [ "$last" = "$first" ] && inner="${inner%?}"
    [ "$first" = '"' ] && inner="${inner//\\\"/\"}"
  fi
  check_command "$inner" $((depth + 1))
}

# bash, sh, zsh or dash: check the -c command, or the script file.
shell_check() {
  local r="$rest" w1 mode="" f
  while :; do
    r=$(trim "$r")
    w1="${r%%[[:space:]]*}"
    [ -n "$w1" ] || break
    case "$w1" in
      --) r=$(trim "${r#"$w1"}"); break ;;
      -o|+o|-O|+O|--rcfile|--init-file)
        r=$(trim "${r#"$w1"}")
        w1="${r%%[[:space:]]*}"
        r=$(trim "${r#"$w1"}")
        ;;
      --*|+*) r=$(trim "${r#"$w1"}") ;;
      -*c*) mode=c; r=$(trim "${r#"$w1"}"); break ;;
      -*) r=$(trim "${r#"$w1"}") ;;
      *) break ;;
    esac
  done
  if [ "$mode" = "c" ]; then
    nested_check "$r"
    return 0
  fi
  f="${r%%[[:space:]]*}"
  case "$f" in
    ""|"<"*)
      echo "guard-shell: a shell reading commands from stdin is blocked on the host. Run it as docker compose run --rm dev bash <file>" >&2
      exit 2
      ;;
  esac
  script_check "$f"
}

# git: find commit after the global options, and refuse -F and -t.
git_check() {
  local t="$rest" tok="" k len ch
  while :; do
    next_token
    case "$tok" in
      "") return 0 ;;
      -C|-c|--git-dir|--work-tree|--namespace|--exec-path) next_token ;;
      -*) ;;
      commit) break ;;
      *) return 0 ;;
    esac
  done
  is_commit=1
  while :; do
    next_token
    [ -n "$tok" ] || return 0
    case "$tok" in
      --) return 0 ;;
      -F|--file|--file=*|-t|--template|--template=*)
        echo "guard-shell: git commit with -F, --file, -t or --template is blocked. Pass the message with -m so it can be checked" >&2
        exit 2
        ;;
      -m|--message|--reuse-message|--reedit-message|--author|--date|--fixup|--squash|--cleanup) next_token ;;
      --*) ;;
      -?*)
        len=${#tok}
        k=1
        while [ "$k" -lt "$len" ]; do
          ch="${tok:$k:1}"
          case "$ch" in
            F|t)
              echo "guard-shell: git commit with -F, --file, -t or --template is blocked. Pass the message with -m so it can be checked" >&2
              exit 2
              ;;
            m|C|c)
              [ "$k" -eq $((len - 1)) ] && next_token
              break
              ;;
          esac
          k=$((k + 1))
        done
        ;;
    esac
  done
}

check_segment() {
  local seg="$1" depth="$2" w nw base val q rest t opt
  while :; do
    seg=$(trim "$seg")
    [ -n "$seg" ] || return 0

    # Drop a leading ( or { or !.
    case "${seg:0:1}" in
      "("|"{"|"!") seg="${seg:1}"; continue ;;
    esac

    w="${seg%%[[:space:]]*}"

    # Drop a leading VAR=value assignment.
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

    # Drop a leading redirect word: starts with >, <, &>, or digits then > or <.
    # When the word is only the operator, the next word is its target; drop it too.
    if [[ $w =~ $redir_re ]]; then
      seg=$(trim "${seg#"$w"}")
      if [[ $w =~ $redir_op_re ]]; then
        nw="${seg%%[[:space:]]*}"
        seg=$(trim "${seg#"$nw"}")
      fi
      continue
    fi

    # The first word without backslashes and quotes, and its base name.
    nw=${w//\\/}
    nw=${nw//\"/}
    nw=${nw//\'/}
    base="${nw##*/}"
    rest=$(trim "${seg#"$w"}")

    case "$base" in
      if|then|elif|else|do|while|until|builtin|nohup)
        seg="$rest"; continue ;;
      time)
        drop_opts ""; seg="$rest"; continue ;;
      exec)
        drop_opts "-a"; seg="$rest"; continue ;;
      command)
        case "${rest%%[[:space:]]*}" in
          -p) rest=$(trim "${rest#-p}") ;;
        esac
        seg="$rest"; continue ;;
      env)
        drop_opts "-u -C --unset --chdir"; seg="$rest"; continue ;;
      nice)
        drop_opts "-n --adjustment"; seg="$rest"; continue ;;
      sudo)
        drop_opts "-u -g -h -p -C -D -R -T -U -r -t"; seg="$rest"; continue ;;
      timeout)
        drop_opts "-s -k --signal --kill-after"
        w="${rest%%[[:space:]]*}"
        seg=$(trim "${rest#"$w"}"); continue ;;
      xargs)
        drop_opts "-I -n -P -L -d -E -s -a --max-args --max-procs --max-lines --delimiter --eof --arg-file"
        seg="$rest"; continue ;;
      arch)
        drop_opts ""; seg="$rest"; continue ;;
      caffeinate)
        drop_opts "-t -w"; seg="$rest"; continue ;;
      stdbuf)
        drop_opts "-i -o -e"; seg="$rest"; continue ;;
      watch)
        drop_opts "-n"; seg="$rest"; continue ;;
    esac
    break
  done

  # A segment that starts with the container command is allowed.
  case "$seg" in
    "docker compose run --rm dev"|"docker compose run --rm dev "*) return 0 ;;
  esac

  # A script run directly by a relative or home path is checked like bash <file>.
  # Absolute paths keep the base-name check below.
  # A word that starts with > or < is a redirect left over from a split on &.
  case "$nw" in
    /*|">"*|"<"*) ;;
    ./*|../*|"~/"*|*/*) script_check "$nw" ;;
  esac

  case "$base" in
    node|npm|npx|pnpm|yarn|python|python3|pip|pip3|sed|awk|grep|egrep|fgrep|perl|ruby|osascript|rg|gsed|gawk|bun|deno|tsx|ts-node|corepack)
      block_word "$base"
      ;;
    eval)
      nested_check "$rest"
      ;;
    python*|pip*)
      block_word "$base"
      ;;
    bash|sh|zsh|dash)
      shell_check
      ;;
    source|.)
      w="${rest%%[[:space:]]*}"
      [ -n "$w" ] && script_check "$w"
      ;;
    find)
      for opt in -exec -execdir -ok -okdir; do
        t=" $rest "
        while :; do
          case "$t" in *" $opt "*) ;; *) break ;; esac
          t="${t#*" $opt "}"
          check_segment "$t" "$depth"
        done
      done
      ;;
    git)
      git_check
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

check_command "$cmd" 0

# For git commit, refuse tool trailers and dashes anywhere in the command text.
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
