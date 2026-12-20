# Local context-pack cache benchmark (v4)

Deterministic local benchmark for the v4 `context-pack.js` cache and reusable-artifact checks. It calls `buildContextPack` in-process over a fixed 15-section contract and a small `docs/` workspace for five roles (`backend`, `frontend`, `reviewer`, `qa`, `specialist`), measuring local wall-clock milliseconds for:

- **cold**: first call with `--cache-dir`, writing a validated cache entry atomically;
- **warm**: repeated calls that hit the cache and verify schema, generator digest, input digest, and markdown hash;
- **uncached**: repeated calls with no cache directory, as a local in-process comparison baseline;
- **integrity probes**: corrupting a cache entry must produce an `INVALID_JSON` miss and repair on the next write; changing a workspace artifact after caching must produce an `ARTIFACT_STALE` miss, return a fresh `STALE` artifact status, and skip persistence (`SKIPPED_ARTIFACT_STALE`).

## Layout

- `fixture/contract.md`: static task contract with four tasks, acceptance criteria, and three `COMPLETED` artifact hashes.
- `fixture/workspace/docs/{research-report,ui-ux-spec,seo-spec}.md`: verified reusable artifacts.
- `run.js`: benchmark runner and CLI. It exports `runBenchmark()` for tests.

## Run

```text
node benchmark/local-cache/run.js --iterations 25 --out benchmark/results/local-cache-v4-20261220/result.json
```

The runner copies the fixture into a temporary directory and removes it afterwards; it never writes to the fixture or to historical records.

## What it does and does not show

- Measured values are local `performance.now()` wall-clock milliseconds around one in-process `buildContextPack` call, including local cache file read/write. They are not CLI process startup latency and vary by machine and filesystem load.
- `warmVsUncached.medianSpeedup` is only the ratio of medians of local in-process calls; the current build is already sub-millisecond, so the ratio may be near 1. It is not model latency.
- **Zero model calls, zero tokens measured, no remote campaign.** No context-token saving, model-cost saving, or code-quality improvement is claimed. Only cache behavior and output digests are deterministic.

See [`../results/local-cache-v4-20261220/README.md`](../results/local-cache-v4-20261220/README.md) for the recorded local run.
