# Strict gate, limited permissions, after the gate hardening and the reviewer upgrade

Five FULL runs (scenario F, two turns) on 2026-12-18: Claude Code 2.1.351 on Windows 11, `claude-sonnet-5-5`, `--permissions limited`, project settings only, one run after the other. HEAD `0110a94` with uncommitted changes (`dirty: true`): the hardened `validateApprovalGate`/`runOnce`, the upgraded `quality-unslop-reviewer`, and the `SKILL.md` 1F gate fix.

All five are `PASS`; each record keeps the validator result under `verification.stage.approvalGate`. Compare only with `../strict-gate-limited-permissions/` (same host, model, fixture, permissions): this campaign took longer and cost more at the median. The cause is not established. See `docs/release-evidence.md` section 5.
