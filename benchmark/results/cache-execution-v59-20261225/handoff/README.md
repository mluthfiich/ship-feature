# Context handoff efficiency (V5.9, local bytes and milliseconds only)

Generated from `result.json` on darwin arm64, Node `v24.22.1`, head `80920b64b75f3d52fe3f4ccbb581dfc17c6a7ef3` (`DIRTY_WORKTREE_RUN`).

- Token savings: NOT MEASURED
- Model cost savings: NOT MEASURED
- Agent orchestration latency: NOT AVAILABLE FROM RUNTIME

These are output-channel bytes: what `context-pack.js build` prints to stdout inline versus the one-line `--out-dir` receipt, and what `qa-isolate.js fingerprint` prints versus its receipt. They are not tokens and not cost.

## Context packs
| Fixture | Role | Markdown bytes | Inline stdout bytes | Receipt stdout bytes | File bytes | Receipt matches file | Output-channel reduction | Generation ms (inline / to file) |
|---|---|---:|---:|---:|---:|---|---:|---|
| small | backend | 2254 | 2254 | 325 | 2254 | yes | 85.581% | 30.2 / 30.567 |
| small | frontend | 2108 | 2108 | 327 | 2108 | yes | 84.488% | 29.984 / 29.178 |
| small | reviewer | 2291 | 2291 | 327 | 2291 | yes | 85.727% | 29.236 / 28.64 |
| small | qa | 1898 | 1898 | 315 | 1898 | yes | 83.404% | 28.685 / 30.131 |
| small | specialist | 1648 | 1648 | 331 | 1648 | yes | 79.915% | 28.266 / 29.082 |
| typical | backend | 4375 | 4375 | 327 | 4375 | yes | 92.526% | 28.173 / 29.564 |
| typical | frontend | 4275 | 4275 | 329 | 4275 | yes | 92.304% | 30.499 / 31.663 |
| typical | reviewer | 4835 | 4835 | 329 | 4835 | yes | 93.195% | 29.64 / 29.547 |
| typical | qa | 3705 | 3705 | 317 | 3705 | yes | 91.444% | 28.123 / 28.723 |
| typical | specialist | 2460 | 2460 | 333 | 2460 | yes | 86.463% | 29.268 / 28.989 |
| large | backend | 5563 | 5563 | 325 | 5563 | yes | 94.158% | 29.921 / 30.963 |
| large | frontend | 5412 | 5412 | 327 | 5412 | yes | 93.958% | 29.412 / 30.243 |
| large | reviewer | 6565 | 6565 | 327 | 6565 | yes | 95.019% | 28.659 / 29.759 |
| large | qa | 4169 | 4169 | 315 | 4169 | yes | 92.444% | 27.922 / 29.784 |
| large | specialist | 3318 | 3318 | 331 | 3318 | yes | 90.024% | 28.732 / 29.491 |

## QA fingerprints
| Fixture | Inline stdout bytes | Receipt stdout bytes | File bytes | Receipt matches file | Generation ms (inline / to file) |
|---|---:|---:|---:|---|---|
| small | 715 | 244 | 715 | yes | 27.476 / 29.157 |
| typical | 719 | 246 | 719 | yes | 26.806 / 27.434 |
| large | 717 | 244 | 717 | yes | 26.069 / 28.693 |

## Wave model
one wave of 3 agents sharing one pack for the typical fixture, per role. Pack invocations: 1 (inline) and 1 (via file); rebuilds avoided by the cache: 0 (the cache is not used by the default workflow). Inline, the pack text passes through the orchestrator once and is then copied into each agent prompt; via a file the orchestrator sees only the receipt and each agent reads the file. Whether agents re-read costs model tokens is not measured here.

## Limits
- Bytes and milliseconds of local processes only; nothing here counts tokens or model cost.
- The reduction is of the orchestrator output channel, not of what an agent ultimately reads.
- One host and one Node version; other platforms: NOT RUN.
