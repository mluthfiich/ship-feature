# Local context-pack cache benchmark (cache schema v5)

**Status: `PASS` (functional correctness); in-process verdict: `NO_MATERIAL_DIFFERENCE`; CLI verdict: `NO_MATERIAL_DIFFERENCE`; overall verdict: `NO_MATERIAL_DIFFERENCE`.**
Generated from `result.json` (schema version `3`) on darwin arm64, Node `v24.22.1`. A local measurement on one host: not CI, not a remote or model benchmark. Other platforms and Node versions: NOT RUN.

## Source identity
- Head commit: `80920b64b75f3d52fe3f4ccbb581dfc17c6a7ef3` (branch `v59/cache-handoff`)
- Working tree: `DIRTY_WORKTREE_RUN` (staged 0, unstaged 10, untracked 3; `benchmark/results/` is excluded from the identity)
  - Unstaged: `benchmark/local-cache/run.js`, `skills/ship-feature/SKILL.md`, `skills/ship-feature/references/context-pack.md`, `skills/ship-feature/scripts/context-pack.js`, `skills/ship-feature/scripts/qa-isolate.js`, `test/context-pack.test.js`, `test/install.test.js`, `test/local-cache-benchmark.test.js`, `test/manifests.test.js`, `test/qa-isolation.test.js`
  - Untracked: `benchmark/local-cache/comparator-ab.js`, `benchmark/local-cache/handoff.js`, `skills/ship-feature/scripts/safe-out.js`
- Tracked diff vs HEAD SHA-256: `2c9e0f2e89c4398281b8a79cccdffecfbe9d069a3934d92e2690643d998c43c9`; untracked content SHA-256: `d88f96d0ce3e6a71a6a07bf2380d91f2ae32157f587fd97faf7743844947065a`
- Benchmark runner SHA-256: `7e6c1e1614bff83aced29b7080ebb5e92622d2326b37031c7fe67f09c55edff0`
- Generator SHA-256: `sha256:a5f04aed621725d29acfbaba2beba50915a314ff7f8bc529aa47955917463c79`
- Fixture manifest SHA-256: `f9db32d5fb949eef727fb4f319d6a0f7c511608268b9f42d070773947e646e69`
- Seed: `59`; generated at `2026-12-25T01:44:23.127Z`
- Host: darwin arm64 (27.3.0), Apple M4, 10 CPUs

## Representative fixtures
| Fixture | Description | Contract bytes | Role scenarios |
|---|---|---:|---|
| small | Localized/simple task (health endpoint, 1 task, 1 AC) | 1608 | backend, frontend, reviewer, qa, specialist |
| typical | Normal multi-agent contract (pagination API, 4 tasks, 4 ACs, 3 artifacts) | 4110 | backend, frontend, reviewer, qa, specialist |
| large | Broad contract (multi-service platform, 8 tasks, 10 ACs, 3 artifacts) | 5988 | backend, frontend, reviewer, qa, specialist |

## Measurement method
- Paired warm/uncached measurements in a seeded random AB/BA order (warm not always first). Every raw sample is kept in `result.json`.
- Paired delta = warm - uncached (negative = warm faster); percentage = delta / that pair's own uncached time. Statistics: min, median, mean, max, total, p95, MAD, raw samples.
- A CLI pair counts only if cold (cache write), warm (genuine hit, write status `HIT`) and uncached (write status `DISABLED`) all exited 0 with JSON stdout, `ok: true`, artifact status `VERIFIED`, a valid markdown digest and UTF-8 byte count, equivalence to the in-process pack (digest, bytes, tasks, AC focus, reusable artifact hashes), identical warm/uncached digest and bytes, and finite non-negative durations. Other pairs stay in the raw JSON with reasons and are left out of every statistic and verdict.
- The in-process call and the CLI call are built from one scenario input (same contract text and contract path `docs/task-contract.md`, role, focus, tasks, workspace, compact).
- Verdict per role from the median paired delta with a noise band of 2 standard errors (SE from the MAD): `IMPROVED`/`REGRESSED` only when the whole band is on one side of zero and beats both thresholds (in-process 0.05 ms and 5%; CLI 1 ms and 5%); `NO_MATERIAL_DIFFERENCE` only with at least 10 valid pairs and a band inside the ms threshold; otherwise `INCONCLUSIVE`. Role verdicts are aggregated, never averaged; a regression is not hidden by a neutral role; mixed improvement and regression is `INCONCLUSIVE`. p95 is descriptive only.
- A functional `PASS` verifies cache correctness and integrity only; it is separate from the performance verdict.

## In-process medians (ms, `buildContextPack`)
| Fixture | Role | Cold ms | Warm median ms | Uncached median ms | Uncached/warm ratio (>1 = cache faster) | Paired median delta ms | Paired median delta % | MAD ms | Valid pairs | Verdict | Markdown bytes | Cache bytes |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| small | backend | 3.637 | 0.204 | 0.174 | 0.853 | 0.03 | 17.488 | 0.007 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 2254 | 5931 |
| small | frontend | 0.513 | 0.193 | 0.162 | 0.839 | 0.033 | 21.048 | 0.004 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 2108 | 5771 |
| small | reviewer | 0.481 | 0.182 | 0.148 | 0.813 | 0.032 | 21.39 | 0.004 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 2291 | 5975 |
| small | qa | 0.493 | 0.18 | 0.144 | 0.8 | 0.035 | 24.191 | 0.005 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 1898 | 5533 |
| small | specialist | 0.545 | 0.173 | 0.137 | 0.792 | 0.035 | 26.049 | 0.001 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 1648 | 5267 |
| typical | backend | 0.679 | 0.207 | 0.179 | 0.865 | 0.028 | 16.073 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 4375 | 7306 |
| typical | frontend | 0.518 | 0.204 | 0.175 | 0.858 | 0.03 | 17.589 | 0.004 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 4275 | 7209 |
| typical | reviewer | 0.502 | 0.202 | 0.171 | 0.847 | 0.03 | 17.576 | 0.004 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 4835 | 7825 |
| typical | qa | 0.47 | 0.196 | 0.163 | 0.832 | 0.034 | 20.917 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 3705 | 6626 |
| typical | specialist | 0.477 | 0.187 | 0.15 | 0.802 | 0.036 | 24.49 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 2460 | 5309 |
| large | backend | 0.63 | 0.227 | 0.192 | 0.846 | 0.037 | 19.746 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 5563 | 9284 |
| large | frontend | 0.585 | 0.224 | 0.187 | 0.835 | 0.037 | 20.221 | 0.002 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 5412 | 9137 |
| large | reviewer | 0.512 | 0.227 | 0.187 | 0.824 | 0.038 | 20.625 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 6565 | 10349 |
| large | qa | 0.515 | 0.213 | 0.176 | 0.826 | 0.037 | 21.614 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 4169 | 7845 |
| large | specialist | 0.437 | 0.206 | 0.168 | 0.816 | 0.04 | 24.11 | 0.003 | 50/50 | `NO_MATERIAL_DIFFERENCE` | 3318 | 6954 |

Cold includes the first-call cache write and first-use module warm-up. Warm and uncached runs produce the same markdown digest and bytes as the cold pack.

## CLI wall-clock (includes Node.js process startup)
| Fixture | Role | Valid/total pairs | Cold median ms | Warm median ms | Uncached median ms | Paired median delta ms | Delta % | MAD ms | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| small | backend | 60/60 | 30.935 | 29.054 | 29.404 | -0.446 | -1.531 | 0.92 | `NO_MATERIAL_DIFFERENCE` |
| small | frontend | 60/60 | 30.436 | 28.822 | 29.038 | -0.226 | -0.773 | 0.711 | `NO_MATERIAL_DIFFERENCE` |
| small | reviewer | 60/60 | 30.713 | 28.955 | 29.093 | -0.194 | -0.664 | 0.854 | `NO_MATERIAL_DIFFERENCE` |
| small | qa | 60/60 | 30.1 | 28.481 | 28.841 | -0.175 | -0.616 | 0.859 | `NO_MATERIAL_DIFFERENCE` |
| small | specialist | 60/60 | 30.242 | 28.795 | 28.853 | -0.143 | -0.482 | 0.945 | `NO_MATERIAL_DIFFERENCE` |
| typical | backend | 60/60 | 30.682 | 28.97 | 29.325 | -0.155 | -0.532 | 0.848 | `NO_MATERIAL_DIFFERENCE` |
| typical | frontend | 60/60 | 30.659 | 29.086 | 29.008 | -0.039 | -0.135 | 0.792 | `NO_MATERIAL_DIFFERENCE` |
| typical | reviewer | 60/60 | 30.614 | 28.865 | 28.897 | -0.042 | -0.146 | 0.775 | `NO_MATERIAL_DIFFERENCE` |
| typical | qa | 60/60 | 30.39 | 28.888 | 29.108 | -0.056 | -0.197 | 0.627 | `NO_MATERIAL_DIFFERENCE` |
| typical | specialist | 60/60 | 30.341 | 29.024 | 28.751 | 0.082 | 0.28 | 0.861 | `NO_MATERIAL_DIFFERENCE` |
| large | backend | 60/60 | 30.721 | 28.92 | 29.031 | 0.018 | 0.064 | 0.778 | `NO_MATERIAL_DIFFERENCE` |
| large | frontend | 60/60 | 30.616 | 28.698 | 29.064 | -0.345 | -1.181 | 0.55 | `NO_MATERIAL_DIFFERENCE` |
| large | reviewer | 60/60 | 30.359 | 28.868 | 29.33 | -0.14 | -0.473 | 0.747 | `NO_MATERIAL_DIFFERENCE` |
| large | qa | 60/60 | 30.73 | 29.124 | 29.163 | -0.348 | -1.189 | 0.696 | `NO_MATERIAL_DIFFERENCE` |
| large | specialist | 60/60 | 30.435 | 28.727 | 28.88 | -0.335 | -1.174 | 0.639 | `NO_MATERIAL_DIFFERENCE` |

- `small`: CLI verdict `NO_MATERIAL_DIFFERENCE`, requested 60 pairs per role.
- `typical`: CLI verdict `NO_MATERIAL_DIFFERENCE`, requested 60 pairs per role.
- `large`: CLI verdict `NO_MATERIAL_DIFFERENCE`, requested 60 pairs per role.

## Fail-closed probes
| Fixture | Probe | Result | Evidence |
|---|---|---|---|
| small | Corrupt cache JSON | `PASS` | `INVALID_JSON`, rewritten, identical markdown, next call hits |
| small | Stale workspace artifact | `PASS` | `ARTIFACT_STALE`, `SKIPPED_ARTIFACT_STALE`, healthy entry reusable after restore |
| typical | Corrupt cache JSON | `PASS` | `INVALID_JSON`, rewritten, identical markdown, next call hits |
| typical | Stale workspace artifact | `PASS` | `ARTIFACT_STALE`, `SKIPPED_ARTIFACT_STALE`, healthy entry reusable after restore |
| large | Corrupt cache JSON | `PASS` | `INVALID_JSON`, rewritten, identical markdown, next call hits |
| large | Stale workspace artifact | `PASS` | `ARTIFACT_STALE`, `SKIPPED_ARTIFACT_STALE`, healthy entry reusable after restore |

## Performance verdict
**Overall: `NO_MATERIAL_DIFFERENCE`**
- In-process (aggregated over roles and fixtures): `NO_MATERIAL_DIFFERENCE`
- CLI (aggregated over roles and fixtures): `NO_MATERIAL_DIFFERENCE`
- `small` in-process by role: backend=NO_MATERIAL_DIFFERENCE, frontend=NO_MATERIAL_DIFFERENCE, reviewer=NO_MATERIAL_DIFFERENCE, qa=NO_MATERIAL_DIFFERENCE, specialist=NO_MATERIAL_DIFFERENCE; CLI by role: backend=NO_MATERIAL_DIFFERENCE, frontend=NO_MATERIAL_DIFFERENCE, reviewer=NO_MATERIAL_DIFFERENCE, qa=NO_MATERIAL_DIFFERENCE, specialist=NO_MATERIAL_DIFFERENCE
- `typical` in-process by role: backend=NO_MATERIAL_DIFFERENCE, frontend=NO_MATERIAL_DIFFERENCE, reviewer=NO_MATERIAL_DIFFERENCE, qa=NO_MATERIAL_DIFFERENCE, specialist=NO_MATERIAL_DIFFERENCE; CLI by role: backend=NO_MATERIAL_DIFFERENCE, frontend=NO_MATERIAL_DIFFERENCE, reviewer=NO_MATERIAL_DIFFERENCE, qa=NO_MATERIAL_DIFFERENCE, specialist=NO_MATERIAL_DIFFERENCE
- `large` in-process by role: backend=NO_MATERIAL_DIFFERENCE, frontend=NO_MATERIAL_DIFFERENCE, reviewer=NO_MATERIAL_DIFFERENCE, qa=NO_MATERIAL_DIFFERENCE, specialist=NO_MATERIAL_DIFFERENCE; CLI by role: backend=NO_MATERIAL_DIFFERENCE, frontend=NO_MATERIAL_DIFFERENCE, reviewer=NO_MATERIAL_DIFFERENCE, qa=NO_MATERIAL_DIFFERENCE, specialist=NO_MATERIAL_DIFFERENCE
- Zero model calls, zero tokens measured, no remote campaign. Token savings: NOT MEASURED. Model cost savings: NOT MEASURED. No context-token saving, model-cost saving, or code-quality improvement is claimed.

## Raw result
Raw result: [`result.json`](result.json). This README is generated from it. Historical benchmark records were not touched.
