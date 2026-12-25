# Three paid FULL runs at `5ceeca8` (2026-12-25)

Scenario F, Claude Code 2.1.331 on macOS arm64, `claude-sonnet-5-5`, limited permissions, run one after another on a clean commit. Total $3.63 (CLI estimate). Timing comes from `workflow-check.js timing --runtime`. The raw agent reports (`*.evidence/`) stay on the machine that ran them.

| | Run 1 (`022432Z`) | Run 2 (`022858Z`) | Run 3 (`023348Z`) | Median | 19 runs, 12-17 to 12-20 |
|---|---:|---:|---:|---:|---:|
| Scenario | PASS | **FAIL** | PASS | | |
| Review / isolated QA evidence | PASS / PASS | STALE / STALE | PASS / PASS | | |
| Cost (CLI estimate) | $1.30 | $1.22 | $1.12 | $1.22 | |
| PM answer to first worker | 18.7 s | 13.6 s | 15.8 s | **15.8 s** | 39.9 s |
| Orchestrator alone, share of work time | 31% | 27% | 34% | 31% | |
| Context packs built | 0 | 0 | 0 | 0 | 0 |
| Task rows seeded in Workflow State | 0 | 0 | 0 | 0 | |

## What the runs show
- **The gap after the PM is shorter**: 15.8 s against 39.9 s. All three runs are below that older median. The skill changed in several ways in between, so this is not proof that `contract --from-agent` alone did it.
- **Run 2 is a real failure.** The contract changed what the existing `checkToken` returns for a bad token from `null` to `{ok: false}`. The HTTP behaviour was correct, but an old caller that writes `if (checkToken(t))` would accept a forged token. The change was shown at the approval gate (approval is automated here), and both reviewers and QA passed it because no other caller existed in the repository.
- **Run 2's STALE evidence is a separate matter**: the orchestrator resumed the same backend agent for a fix, and the runner treated every second start as invalid. The record is kept as the runner wrote it. For the same reason its cost total is `null`; the figure above is the cumulative cost of its last turn.
- **No run built a pack.** The instructions contradicted each other: `SKILL.md` asked for packs, the agent profiles said the contract is handed over in `FULL`. For the contract of run 1 (10,387 bytes) packs would have been 14% (backend, reviewer) and 43% (QA) smaller, about 10 KB over five reads. One extra orchestrator step re-reads about 60,700 cached tokens.
- **No run tracked its tasks**: the PM was never told the `Task graph:` format, so the task check before `DONE` had nothing to check.
- **Some steps were wasted** on denied commands (shell variables, redirects) and refused `state` values: 5 of 32 orchestrator responses in run 1.

Fixes for these points are in the commit that adds this record. No run has verified them.
