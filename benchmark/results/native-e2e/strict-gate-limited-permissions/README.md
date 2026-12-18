# Strict gate, limited permissions, after the SKILL fix

Five FULL runs (scenario F, two turns) on 2026-12-18: Claude Code 2.1.351 on Windows 11, `claude-sonnet-5-5`, `--permission-mode acceptEdits` with the allowlist in `LIMITED_TOOLS` (`benchmark/native-e2e/run.js`), project settings only.

All five are `PASS`. Each record keeps the whole validator result under `verification.stage.approvalGate` (exit code, `ok`, `action`, `phase`, computed, recorded and file revision), the probe results, test counts, and `permissionDenials` per turn.

Not comparable with the runs in the parent folder, which ran with permission checks off on macOS. The failing runs from before the fix are in `../strict-gate-limited-permissions-before-skill-fix/`. See `docs/release-evidence.md` section 5.
