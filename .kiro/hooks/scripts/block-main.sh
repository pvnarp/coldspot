#!/bin/bash
# Pre Tool Use on write. Blocks Kiro's file writes while HEAD is main or a detached head.
# Reads .git/HEAD directly, so it needs no git binary. COLDSPOT_GIT_DIR
# overrides the git folder (used by scripts/test-hooks.sh).
# Blocks with exit 2: in Kiro 3.7.1 exit 1 does not stop the write.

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
    echo "Stop: Kiro does not write files on main or a detached head. Ask the owner to create a feature branch first." >&2
    exit 2
    ;;
  "ref: refs/heads/"?*)
    exit 0
    ;;
  *)
    echo "Stop: Kiro does not write files on main or a detached head. Ask the owner to create a feature branch first." >&2
    exit 2
    ;;
esac
