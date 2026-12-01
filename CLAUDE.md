# Coldspot

@AGENTS.md

Kiro builds every spec task, writes all spec text, and runs git, the gate and the pull requests
(AGENTS.md rules 1 and 5, owner decision 2026-11-30). Claude Code researches and reviews: it reads
a pull request's diff against its Linear issue and reports findings. It does not commit, push or
open pull requests, and it never edits `.kiro/specs`. Kiro CLI fixes the findings.
