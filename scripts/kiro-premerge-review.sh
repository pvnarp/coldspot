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
#      changes, kiro-cli not on PATH, no commits ahead of main, a spec task not in the committed
#      tasks.md, a git read that failed, or a prompt over 262144 bytes
#   3  a session failed, or a last line is not a verdict (the message names the pass)
#
# Inputs: the workspace guard blocks host git for every agent (docs/decisions.md, 2026-11-23),
#   and headless Kiro refuses file reads without a trust flag. So this script, which the owner
#   runs and which is not an agent, reads `git log main..HEAD`, `git diff main...HEAD` and, for a
#   spec task, the task's entry and the whole requirements it cites (from the committed HEAD),
#   and puts them in the prompts. It passes no trust flag, so the reviewer runs no tool beyond the
#   files its agent config loads (AGENTS.md and the steering files).
#
# Cost: it spends Kiro credits, two sessions per run.
# Limits: an AI review, not a proof. It reads only committed work (git diff main...HEAD) and
#   runs no tests. The reviewer sees the diff and the cited spec text, not the rest of the tree.
#   A prompt over 262144 bytes is refused rather than cut. That limit fits macOS, which caps
#   the whole argument list at 1 MiB; Linux caps one argument at 128 KiB, so a prompt between
#   the two would fail there. It changes no tracked file, makes no commit and runs no GitHub or
#   network command of its own. Kiro CLI itself talks to its service.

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

spec_text=''
if [ -n "$spec_task" ]; then
  spec_dir=${spec_task%% *}
  task_id=${spec_task#* }
  case $spec_task in
    *' '*) ;;
    *) die "spec task '$spec_task' must be a spec folder name and a task number, for example \"rules-check 28.1\"" ;;
  esac
  case $spec_dir in
    ''|*[!a-z0-9-]*|-*) die "spec folder '$spec_dir' is not a folder name under .kiro/specs/" ;;
  esac
  case $task_id in
    ''|.*|*.|*..*|*[!0-9.]*) die "task number '$task_id' does not look like 28.1" ;;
  esac
  tasks_md=$(git show "HEAD:.kiro/specs/$spec_dir/tasks.md") || die ".kiro/specs/$spec_dir/tasks.md is not committed at HEAD"
  # The task line and every line under it, up to the next task line at the same or a lower indent.
  task_entry=$(printf '%s\n' "$tasks_md" | awk -v id="$task_id" '
    function indent(s) { match(s, /^[ \t]*/); return RLENGTH }
    BEGIN { gsub(/\./, "\\.", id); task = "^[ \t]*- \\[.\\]\\*?[ \t]+"; mine = task id "\\.?([ \t]|$)" }
    on && $0 ~ task && indent($0) <= start { exit }
    on && /^#/ { exit }
    !on && $0 ~ mine { on = 1; start = indent($0) }
    on { print }')
  [ -n "$task_entry" ] || die "task $task_id is not in the committed .kiro/specs/$spec_dir/tasks.md"
  cited=$(printf '%s\n' "$task_entry" | grep -o '_Requirements:[^_]*_' | grep -oE '[0-9]+\.[0-9]+' | cut -d. -f1 | sort -un | tr '\n' ' ')
  req_text=''
  if [ -n "$cited" ]; then
    requirements_md=$(git show "HEAD:.kiro/specs/$spec_dir/requirements.md") || die ".kiro/specs/$spec_dir/requirements.md is not committed at HEAD"
    # Each cited requirement whole, from its "### Requirement N" heading to the next ## or ### heading.
    req_text=$(printf '%s\n' "$requirements_md" | awk -v list=" $cited" '
      /^## |^### / { on = 0 }
      /^### Requirement [0-9]+/ { n = $3; sub(/[^0-9].*/, "", n); on = index(list, " " n " ") > 0 }
      on { print }')
  fi
  task_text="spec task \"$spec_task\" (task $task_id in .kiro/specs/$spec_dir/tasks.md)"
  spec_text="[BEGIN SPEC TASK: task $task_id from .kiro/specs/$spec_dir/tasks.md at commit $sha] $task_entry [END SPEC TASK] [BEGIN CITED REQUIREMENTS: from .kiro/specs/$spec_dir/requirements.md at commit $sha, requirements ${cited:-none}] ${req_text:-The task cites no requirement.} [END CITED REQUIREMENTS]"
else
  task_text='no spec task'
fi

commit_log=$(git log --no-color --format='commit %h%nAuthor: %an <%ae>%n%n%B' main..HEAD) || die 'cannot read git log main..HEAD'
branch_diff=$(git diff --no-color --no-ext-diff main...HEAD) || die 'cannot read git diff main...HEAD'
git_text="[BEGIN COMMIT LOG: git log main..HEAD, full messages] $commit_log [END COMMIT LOG] [BEGIN DIFF: git diff main...HEAD] $branch_diff [END DIFF]"

no_tools='Do not run git or any other command, and do not read files: the workspace guard blocks host git, this headless run has no file access, and this prompt holds the commit log, the diff and any spec text you need, between the BEGIN and END markers.'
verdict_rule='Your last line must be exactly `VERDICT: PASS` or `VERDICT: NEEDS_CHANGES`, with nothing after it.'

if [ -n "$spec_task" ]; then
  req_body="Using the spec task entry and the cited requirements below, report for each acceptance criterion whether the diff (\`git diff main...HEAD\`, below) meets it, misses it or only partly meets it, with the file and line that show it."
  req_inputs="$spec_text $git_text"
else
  req_body="There is no spec task. Using the commit log and the diff (\`git diff main...HEAD\`) below, report what the diff and the commit subjects claim, and anything they claim that the diff does not show, with file and line."
  req_inputs=$git_text
fi

req_prompt="REQUIREMENTS ANALYSIS for Linear issue $linear_id on branch $branch, commit $sha, $task_text. $req_body $no_tools Review only the committed work at commit $sha. Say what you could not check. $req_inputs $verdict_rule"

rev_prompt="BRANCH REVIEW for Linear issue $linear_id on branch $branch, commit $sha, $task_text. Run your full checklist on the diff (\`git diff main...HEAD\`, below), including the commit subjects in the commit log below, which must each end with ($linear_id). $no_tools Review only the committed work at commit $sha. Say what you could not check. $git_text $verdict_rule"

max_prompt=262144
for pass in requirements review; do
  if [ "$pass" = requirements ]; then size=$(printf '%s' "$req_prompt" | wc -c); else size=$(printf '%s' "$rev_prompt" | wc -c); fi
  size=$((size + 0))
  [ "$size" -le "$max_prompt" ] || die "the $pass prompt is too large to send: $size bytes, over the $max_prompt byte limit. Split the branch or review it by hand."
done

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
