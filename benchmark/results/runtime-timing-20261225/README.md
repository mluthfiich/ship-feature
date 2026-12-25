# Where time and tokens went in 21 recorded runs (2026-12-14 to 2026-12-20)

Read from Claude Code transcripts already on one machine with `benchmark/runtime-timing/collect.js`, which uses the same code as `workflow-check.js timing --runtime`. No model was called. `result.json` holds numbers only: no session ids, prompts or paths. The transcripts are not in this repository, so nobody else can re-run this exact record.

| Median per run | Value |
|---|---:|
| Work time (wall clock without waiting for the user) | 266.7 s |
| At least one agent running | 167.6 s |
| Orchestrator alone | 118.6 s |
| Orchestrator alone, share of work time | 36% |
| Gap between one agent ending and the next starting | 11.1 s |
| Output tokens: orchestrator / all agents | 14,495 / 28,433 |
| Orchestrator share of all cache-read tokens | 88% |

- **The largest gap is between the PM's answer and the first worker**: median 39.9 s in the 19 runs from 12-17 on (76.2 s in the 7 runs from 12-18 on), against 8.8 s for the other gaps. In that gap the orchestrator wrote the contract file itself and asked for approval. `workflow-check.js contract --from-agent` (`0d9ee5f`, 12-24) was built to remove that step; no run in this record includes it, so its effect is not measured here.
- **0 of 21 runs built a context pack.** Agents got short prompts and read `docs/task-contract.md` themselves. The byte reduction in `../cache-execution-v59-20261225/handoff/` therefore describes what the command can save, not what recorded runs saved.

## Limits
- Small benchmark fixtures, one machine, several skill versions; approvals were automated, so user-wait time is about 2 s and not typical.
- Time spent on permission prompts cannot be told apart from tool time.
- Medians are taken per row, so rows do not add up.
