#!/usr/bin/env bash
# Pre-merge review with Kiro CLI (IAC-517).
#
# Purpose: before the gate and the merge, run two headless Kiro CLI sessions with the read-only
#   `reviewer` agent on the committed branch: a requirements analysis and a branch review.
#
# Usage (owner, on the Mac, from the repo root):
#   bash scripts/kiro-premerge-review.sh <LINEAR-ID> [spec task]
#   bash scripts/kiro-premerge-review.sh IAC-520 "rules-check 28.1"
#
# Output: local/reviews/<branch>-<short sha>-requirements.md and ...-review.md (local/ is
#   git-ignored). KIRO_REVIEW_DIR overrides the folder.
#
# Exit codes:
#   0  both passes ended with exactly `VERDICT: PASS`
#   1  at least one pass ended with `VERDICT: NEEDS_CHANGES`
#   2  refused: bad arguments or Linear id, on main or detached HEAD, uncommitted or untracked
#      changes, kiro-cli not on PATH, or no commits ahead of main
#   3  a session failed, or a last line is not a verdict (the message names the pass)
#
# Cost: it spends Kiro credits, two sessions per run.
# Limits: an AI review, not a proof. It reads only committed work (git diff main...HEAD) and
#   runs no tests. It changes no tracked file, makes no commit and runs no GitHub or network
#   command of its own. Kiro CLI itself talks to its service.

set -u

die() { printf 'kiro-premerge-review: %s\n' "$1" >&2; exit "${2:-2}"; }

[ "$#" -ge 1 ] && [ "$#" -le 2 ] || die 'usage: kiro-premerge-review.sh <LINEAR-ID> [spec task]'
linear_id=$1
spec_task=${2:-}

case $linear_id in
  IAC-[0-9]*) ;;
  *) die "Linear id '$linear_id' does not look like IAC-123" ;;
esac
case ${linear_id#IAC-} in
  *[!0-9]*) die "Linear id '$linear_id' does not look like IAC-123" ;;
esac

branch=$(git symbolic-ref --short -q HEAD) || die 'HEAD is detached; check out the branch to review'
[ -n "$branch" ] || die 'HEAD is detached; check out the branch to review'
[ "$branch" != main ] || die 'the current branch is main; check out the branch to review'

status=$(git status --porcelain) || die 'git status failed'
[ -z "$status" ] || die 'the tree has uncommitted or untracked changes; commit or stash them first'

command -v kiro-cli >/dev/null 2>&1 || die 'kiro-cli is not on PATH'

ahead=$(git rev-list --count main..HEAD) || die 'cannot compare the branch with main'
[ "${ahead:-0}" -gt 0 ] 2>/dev/null || die 'the branch has no commits ahead of main'

sha=$(git rev-parse --short HEAD) || die 'cannot read the HEAD commit'
safe_branch=$(printf '%s' "$branch" | tr -c 'A-Za-z0-9._-' '-')
out_dir=${KIRO_REVIEW_DIR:-local/reviews}
mkdir -p "$out_dir" || die "cannot create $out_dir"
req_file="$out_dir/$safe_branch-$sha-requirements.md"
rev_file="$out_dir/$safe_branch-$sha-review.md"

if [ -n "$spec_task" ]; then
  task_text="spec task \"$spec_task\" (a spec folder name under .kiro/specs/ and a task number)"
else
  task_text='no spec task'
fi

verdict_rule='Your last line must be exactly `VERDICT: PASS` or `VERDICT: NEEDS_CHANGES`, with nothing after it.'

if [ -n "$spec_task" ]; then
  req_body="Read the tasks.md entry for $task_text under .kiro/specs/, and every requirement it cites. Read the branch diff with \`git diff main...HEAD\`. For each acceptance criterion, report whether the diff meets it, misses it or only partly meets it, with the file and line that show it."
else
  req_body="There is no spec task. Read \`git log main..HEAD\` and \`git diff main...HEAD\`. Report what the diff and the commit subjects claim, and anything they claim that the diff does not show, with file and line."
fi

req_prompt="REQUIREMENTS ANALYSIS for Linear issue $linear_id on branch $branch, commit $sha, $task_text. $req_body Review only the committed work at commit $sha. Say what you could not check. $verdict_rule"

rev_prompt="BRANCH REVIEW for Linear issue $linear_id on branch $branch, commit $sha, $task_text. Run your full checklist on \`git diff main...HEAD\`, including the commit subjects from \`git log main..HEAD\`, which must each end with ($linear_id). Review only the committed work at commit $sha. Say what you could not check. $verdict_rule"

# Runs one pass. Args: label, prompt, output file. Sets `verdict` to PASS, NEEDS_CHANGES or "".
# Returns 3 when the session fails or the verdict line is missing or malformed.
run_pass() {
  local label=$1 prompt=$2 dest=$3 raw last
  raw=$(mktemp "${TMPDIR:-/tmp}/kiro-premerge.XXXXXX") || die "cannot create a temporary file for the $label pass" 3
  if ! kiro-cli chat --v3 --no-interactive --agent reviewer "$prompt" < /dev/null > "$raw"; then
    rm -f "$raw"
    printf 'kiro-premerge-review: the %s pass failed (kiro-cli exited non-zero)\n' "$label" >&2
    return 3
  fi
  # Strip terminal colour codes and carriage returns, then save the full output.
  sed -e $'s/\x1b\\[[0-9;?]*[A-Za-z]//g' -e 's/\r$//' "$raw" > "$dest"
  rm -f "$raw"
  last=$(awk 'NF { line = $0 } END { print line }' "$dest")
  case $last in
    'VERDICT: PASS') verdict=PASS ;;
    'VERDICT: NEEDS_CHANGES') verdict=NEEDS_CHANGES ;;
    *)
      verdict=''
      printf 'kiro-premerge-review: the %s pass has no valid verdict line; see %s\n' "$label" "$dest" >&2
      return 3
      ;;
  esac
  return 0
}

failed=0
verdict=''
run_pass requirements "$req_prompt" "$req_file" || failed=3
req_verdict=$verdict
verdict=''
run_pass review "$rev_prompt" "$rev_file" || failed=3
rev_verdict=$verdict

[ -f "$req_file" ] && printf 'requirements: %s\n' "$req_file"
[ -f "$rev_file" ] && printf 'review:       %s\n' "$rev_file"
printf 'requirements verdict: %s\n' "${req_verdict:-none}"
printf 'review verdict:       %s\n' "${rev_verdict:-none}"

[ "$failed" -eq 0 ] || exit 3
if [ "$req_verdict" = PASS ] && [ "$rev_verdict" = PASS ]; then
  exit 0
fi
exit 1
