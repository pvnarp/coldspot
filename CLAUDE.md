# Coldspot

@AGENTS.md

Kiro builds every spec task and writes all spec text. Claude Code researches, reviews, and writes
review fixes, carried items, gate fixes and small follow-ups (AGENTS.md rule 1, owner decision
2026-11-25). Each fix starts with a failing test that reproduces the finding, then the fix, then
the gate. Claude Code never edits `.kiro/specs`: a fix that needs spec text to change stops and goes
to the owner. A review reads the pull request's diff against its Linear issue and reports findings,
which Claude Code then fixes.
