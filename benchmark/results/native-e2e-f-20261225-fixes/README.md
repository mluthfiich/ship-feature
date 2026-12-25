# Three paid FULL runs at `f8a0632`, after the fixes (2026-12-25)

Same setup as `../native-e2e-f-20261225/` (scenario F, Claude Code 2.1.331 on macOS arm64, `claude-sonnet-5-5`, limited permissions, one after another, clean commit). Total $3.42 (CLI estimate). The raw agent reports (`*.evidence/`) stay on the machine that ran them.

| | Run 1 (`024521Z`) | Run 2 (`024956Z`) | Run 3 (`025349Z`) | Median | Median at `5ceeca8` |
|---|---:|---:|---:|---:|---:|
| Scenario | PASS | PASS | PASS | 3 of 3 | 2 of 3 |
| Review / isolated QA evidence | PASS / PASS | PASS / PASS | PASS / PASS | | |
| Cost (CLI estimate) | $1.28 | $1.01 | $1.13 | $1.13 | $1.22 |
| PM answer to first worker | 14.9 s | 12.9 s | 15.4 s | 14.9 s | 15.8 s |
| Orchestrator alone, share of work time | 29% | 27% | 28% | 28% | 31% |
| Orchestrator responses | 29 | 22 | 28 | 28 | 31 |

## The fixes, checked one by one
- **Return value kept**: `checkToken` still returns the payload or `null` in 3 of 3; the detail is in a new `verifyToken`.
- **Tasks tracked**: 2 task rows seeded from `Task graph:` in 3 of 3, and `DONE` was accepted with them closed.
- **Resumed implementer**: run 3 resumed the backend agent for a fix; its evidence is valid and not `STALE`.
- **`fingerprint . --temp`**: used in 3 of 3 and drift-free. Each run lost one step because the call was first chained with other commands, which limited permissions deny. One `state` call in run 1 was refused for an unknown finding status.
- **Packs**: 0 of 3, which is now the documented behaviour for a short contract.

## Limits
Three runs of one small task on one machine and one model. At `5ceeca8` the return-value defect appeared in 1 of 3 runs, so three clean runs can also be chance. The cost and time differences to `5ceeca8` are within what single runs vary by. No run had a long contract or parallel workers, so packs are still untested in real use.
