# Efficiency pilot: ship-feature QUICK vs direct, scenario Q (2026-12-19)

**Status: pilot, descriptive only. No efficiency or saving claim.** Runtime Claude Code 2.1.352, model claude-sonnet-5-5, fixture scenario Q, limited permissions, working tree `0a78587` plus uncommitted runner changes (`--arm direct`). Arms alternated direct, skill, direct, skill, direct, skill, plus one replacement skill run (below). Medians over PASS runs only.

| arm | runs | PASS | latency s | cost USD | processed | nonCached | cacheRead/processed | src lines changed |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3 | 3 | 15.2 | 0.0857 | 164790 | 15901 | 0.904 | 3 |
| skill | 4 | 3 | 30.3 | 0.1755 | 89597 | 3044 | 0.966 | 3 |

**Non-PASS records kept, not edited:**
- `20261219T021434Z-claude-Q-1` (skill) FAIL: turn 1 exit 1 after 0.4 s, stderr: `error: Failed to start HTTP Client thread: The paging file is too small for this operation to complete. (os error 1455)`

This failure is an environment error (Windows paging file) with no model call, but the runner recorded it as `FAIL` because it had no separate status then. The runner now records such failures as `ERROR`; this record was not rewritten. One extra skill run was made after it so both arms have three PASS runs. The decision was made because the run never reached the model, not because of its result.

**What this does and does not show**
- `direct` is the same prompt with the `/ship-feature` command removed and nothing installed. PASS means the scenario probes and tests passed, not that a reviewer accepted the change.
- Cache state was not controlled. `nonCached` includes cache creation, so the large gap in `nonCached` and `processed` between arms may reflect what was already cached, not the skill. Do not read it as a token saving or cost.
- N=3 per arm, one scenario, one model, one runtime. Q has no review or QA phase, so review and QA overhead are not measured. Rework is not measured.
- Cost is runtime-reported `total_cost_usd`. A larger skill cost here is an observation, not a finding about quality: no quality comparison beyond PASS was made.
