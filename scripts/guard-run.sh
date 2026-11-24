#!/bin/bash
# Runs encoded commands through guard-shell.sh on both input readers.
# Run it in the dev container: docker compose run --rm -T dev bash scripts/guard-run.sh < commands.txt
# Input: one encoded command per line. Encoding: \n newline, \r carriage return,
# \t tab, \\ backslash, \0 NUL, \x7f a literal DEL (U+007F, sent as is: valid JSON).
# Everything else is literal. Any other control byte (below 0x20, and a DEL typed
# literally in the input) is written into the JSON as \u00XX.
# Output, one line per input line: <jq reader> TAB <fallback reader> TAB <escapes>
#   reader result: allow, block, error:<exit code>, bad-encoding, or skip (no jq installed)
#   escapes: 1 when the command's JSON form needs a backslash, which the no-jq
#   reader always blocks.
# The block log goes to a temp file unless COLDSPOT_GUARD_LOG is set.
set -u
export LC_ALL=C

root=$(cd "$(dirname "$0")/.." && pwd)
guard="$root/.kiro/hooks/scripts/guard-shell.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/coldspot-guard-run.XXXXXX") || { echo "cannot make a temp folder" >&2; exit 2; }
trap 'rm -rf "$tmp"' EXIT

# A folder that holds only bash. With PATH set to it, the guard finds no jq and
# uses its bash fallback reader.
fallback_bin="$tmp/fallback-bin"
mkdir -p "$fallback_bin"
ln -s "$(command -v bash)" "$fallback_bin/bash"

have_jq=0
command -v jq >/dev/null 2>&1 && have_jq=1

COLDSPOT_GUARD_LOG="${COLDSPOT_GUARD_LOG:-$tmp/guard-blocks.log}"
export COLDSPOT_GUARD_LOG

# to_json <encoded command>: sets JSON to the command as the text of a JSON string.
to_json() {
  local s="$1" i=0 len=${#1} ch nx code out=""
  while [ "$i" -lt "$len" ]; do
    ch="${s:$i:1}"
    case "$ch" in
      '\')
        nx="${s:$((i + 1)):1}"
        case "$nx" in
          n) out="${out}\\n" ;;
          r) out="${out}\\r" ;;
          t) out="${out}\\t" ;;
          '\') out="${out}\\\\" ;;
          0) out="${out}\\u0000" ;;
          x)
            # \x7f sends a literal DEL (U+007F) into the JSON string.
            case "${s:$((i + 2)):2}" in
              7f|7F) out="${out}$(printf '\177')"; i=$((i + 2)) ;;
              *) return 1 ;;
            esac
            ;;
          *) return 1 ;;
        esac
        i=$((i + 1))
        ;;
      '"') out="${out}\\\"" ;;
      [[:cntrl:]])
        # Every other control byte (below 0x20, and 0x7f) is a \u00XX escape.
        printf -v code '%04x' "'$ch"
        out="${out}\\u${code}"
        ;;
      *) out="${out}${ch}" ;;
    esac
    i=$((i + 1))
  done
  JSON="$out"
}

# verdict <exit code>: prints allow, block or error:<code>.
verdict() {
  case "$1" in
    0) printf 'allow' ;;
    2) printf 'block' ;;
    *) printf 'error:%s' "$1" ;;
  esac
}

while IFS= read -r line || [ -n "$line" ]; do
  if ! to_json "$line"; then
    printf 'bad-encoding\tbad-encoding\t0\n'
    continue
  fi
  payload="{\"hook_event_name\":\"preToolUse\",\"tool_name\":\"shell\",\"tool_input\":{\"command\":\"${JSON}\"}}"
  esc=0
  case "$JSON" in *'\'*) esc=1 ;; esac
  if [ "$have_jq" -eq 1 ]; then
    printf '%s' "$payload" | bash "$guard" >/dev/null 2>&1
    rc=$?
    jq_result=$(verdict "$rc")
  else
    jq_result="skip"
  fi
  printf '%s' "$payload" | PATH="$fallback_bin" "$fallback_bin/bash" "$guard" >/dev/null 2>&1
  rc=$?
  fb_result=$(verdict "$rc")
  printf '%s\t%s\t%s\n' "$jq_result" "$fb_result" "$esc"
done
