---
inclusion: fileMatch
fileMatchPattern: "**/*.test.{ts,tsx}"
---

# Testing standards

- Write unit tests and property tests for every engine rule.
- Each property test names the rule it checks.
- Each property test must shrink to the smallest failing input.
- Do not write snapshot tests of engine output.
- Never skip the optional test tasks in a spec.
- Run tests only through `docker compose run --rm dev <command>`, never on the Mac.
- Kiro runs its own property-based test runs only in the IDE (see `.kiro/steering/tech.md`). Every other test run goes through the container.
