# Cache comparator A/B (V5.9): `localeCompare` vs code-unit order

Generated from `result.json`. Verdict of the change (treatment warm minus baseline warm): **`IMPROVED`**. The context-pack cache stays deprecated either way; a single-host millisecond gain does not re-promote it.

## Identity
- Head `80920b64b75f3d52fe3f4ccbb581dfc17c6a7ef3`, working tree `DIRTY_WORKTREE_RUN` (staged 0, unstaged 10, untracked 3)
- Baseline source SHA-256 `5a34cb05e1aabb03d1da79b8d4b9433c3ea700c747c0886409fb75c3f80b2d88` (V5.7 comparator `.sort((a, b) => a.key.localeCompare(b.key)).map((entry) => entry.item);`)
- Treatment source SHA-256 `a5f04aed621725d29acfbaba2beba50915a314ff7f8bc529aa47955917463c79` (current comparator `.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((entry) => entry.item);`)
- Runner SHA-256 `7e6c1e1614bff83aced29b7080ebb5e92622d2326b37031c7fe67f09c55edff0`, A/B script SHA-256 `1847260c73ca535bdc715fef98be89f7da8fbe36358e01bec277d733a082f80d`, fixture manifest SHA-256 `7cd83a4c87c3090ae01be4f1f37533633d9bf4ea522e547a14920c98d9ae2905`
- Host: darwin arm64 (27.3.0), Apple M4, Node `v24.22.1`; seed `59`; 2026-12-25T01:43:01.946Z
- Fixture `typical`, role `backend`, contract path `docs/task-contract.md`, 60 rounds, both sides run the same CLI arguments.

## Actual command
```
node benchmark/local-cache/comparator-ab.js --rounds 60 --seed 59 --out-dir benchmark/results/cache-execution-v59-20261225
```
CLI arguments per run: `build --role backend --contract docs/task-contract.md --json --task T2 --workspace <workspace> --compact --cache-dir <cache-dir, or none for uncached>`

## Per condition (CLI wall clock, ms, includes Node startup)
| Condition | Valid/total pairs | Cold median | Warm median | Warm mean | Warm p95 | Warm MAD | Uncached median | Uncached mean | Uncached p95 | Uncached MAD | Warm faster / slower | Median delta ms | Median delta % | Delta MAD | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| baseline | 60/60 | 34.834 | 33.392 | 33.505 | 35.009 | 0.546 | 29.099 | 29.275 | 30.603 | 0.562 | 0 / 60 | 4.31 | 14.773 | 0.842 | `REGRESSED` |
| treatment | 60/60 | 30.452 | 29.025 | 29.354 | 31.553 | 0.532 | 29.104 | 29.392 | 31.346 | 0.659 | 34 / 26 | -0.154 | -0.523 | 0.757 | `NO_MATERIAL_DIFFERENCE` |

Delta = warm - uncached within one condition (negative = the cache helped).

## The change itself: treatment warm - baseline warm, per round
- Valid rounds: 60/60 (failed 0)
- Median delta -4.309 ms (-12.778%), mean -4.15 ms, p95 -2.142 ms, MAD 0.686 ms
- Treatment faster in 59 rounds, slower in 1.
- Verdict `IMPROVED` (CLI thresholds 1 ms and 5%, 2 standard-error noise band from the MAD, at least 10 valid rounds).

## Limitations
- One host, one Node version, one fixture and role; other platforms and Node versions: NOT RUN.
- Wall-clock CLI timings include process startup and are sensitive to host load; the verdict uses a MAD-based noise band, not a significance test.
- This isolates the comparator only; it does not measure the full V5.8 change set (entry digest, --out) against V5.7.
- Local measurement only: no model call. Token savings: NOT MEASURED. Model cost savings: NOT MEASURED.
- The cache stays deprecated compatibility; a gain of a few milliseconds on one host is not a reason to re-promote it.

Raw paired samples for every round (order, durations, exit status, cache hit, digests, bytes, validity, delta, percent): [`result.json`](result.json).
