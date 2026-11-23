#!/bin/bash
# Pre Task Execution. Refuses to start a spec task on main or a detached head.
# Reads .git/HEAD directly, so it needs no git binary. COLDSPOT_GIT_DIR
# overrides the git folder (used by scripts/test-hooks.sh).

# Drain stdin (up to 2 seconds) so the runner never blocks; the event is not used.
input=""
IFS= read -r -t 2 -d '' input || true

git_dir="${COLDSPOT_GIT_DIR:-.git}"
if [ -f "$git_dir" ]; then
  # A worktree has a .git file that points at the real git folder.
  line=""
  IFS= read -r line < "$git_dir"
  git_dir="${line#gitdir: }"
fi

head_line=""
if [ -f "$git_dir/HEAD" ]; then
  IFS= read -r head_line < "$git_dir/HEAD"
fi

case "$head_line" in
  "ref: refs/heads/main")
    echo "Start spec tasks on a feature branch, not main." >&2
    exit 1
    ;;
  "ref: refs/heads/"?*)
    exit 0
    ;;
  *)
    echo "Start spec tasks on a feature branch: HEAD is detached or unreadable." >&2
    exit 1
    ;;
esac
