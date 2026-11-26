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
- Property tests are fast-check under Vitest. They run with `npm test` in the container and in the gate (see `.kiro/steering/tech.md`).
