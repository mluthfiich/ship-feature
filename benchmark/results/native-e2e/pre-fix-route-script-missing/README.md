# Superseded runs: the router script was never found

Fifteen Claude Code runs (Q ×5, C ×5, F ×5, `claude-sonnet-5-5`, 2026-12-17, repo `74c0382` plus uncommitted changes) made before two defects were fixed:

1. `SKILL.md` told the orchestrator to run `node scripts/workflow-check.js route …` without saying that the path is relative to the skill directory. In an installed project that path does not exist, so every run failed with "Cannot find module" and the orchestrator **routed by hand**, so no run exercised the deterministic router.
2. When `route` could not run, nothing forbade hand routing. The FULL scenario (JWT change) was therefore classified QUICK/MEDIUM with one agent, no contract and no approval gate.

| Scenario | Recorded status | What it really shows |
|---|---|---|
| Q | 5 × PASS | correct result, but hand-routed |
| C | 5 × PASS | correct result and agents, but hand-routed |
| F | 5 × FAIL | feature correct (probes true), but no contract, no approval gate, `backend-engineer` only |

The records are kept unedited. They are not counted in the benchmark summary (the summariser reads only the parent directory). The post-fix campaign is in the parent directory.
