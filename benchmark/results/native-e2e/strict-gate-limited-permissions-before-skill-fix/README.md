# Strict gate, before the SKILL fix (kept as evidence)

Five FULL runs on 2026-12-18 with Claude Code 2.1.351 on Windows, `claude-sonnet-5-5`, limited permissions, and the validator-checked approval gate, but **before** `SKILL.md` section 1F told the orchestrator to record the contract revision and run `check`.

Every run stopped before the `approved` turn and is `FAIL`. In each one the contract existed and `src/` was untouched, but the validator rejected the gate: `recordedRevision` was `null` (`BLOCKED_CONTRACT_REVISION` ×3, `BLOCKED_INVALID_ARTIFACT` ×1, `BLOCKED_ROUTING_CONFLICT` ×1). There were no permission denials. The cause was the missing instruction, which is why these runs are not counted as product failures of the code under test or as harness errors.

The passing runs after the fix are in `../strict-gate-limited-permissions/`. See `docs/release-evidence.md` section 5.
