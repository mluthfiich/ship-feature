# Local context-pack cache benchmark (cache schema v4)

Deterministic local benchmark for the v4 `context-pack.js` cache and reusable-artifact checks. It calls `buildContextPack` in-process over representative **small**, **typical**, and **large** task contracts with a `docs/` workspace for five roles (`backend`, `frontend`, `reviewer`, `qa`, `specialist`), measuring local wall-clock milliseconds for:

- **cold**: first call with `--cache-dir`, writing a validated cache entry atomically;
- **warm**: repeated calls that hit the cache and verify schema, generator digest, input digest, and markdown hash;
- **uncached**: repeated calls with no cache directory, as a local in-process comparison baseline;
- **integrity probes**: corrupting a cache entry must produce an `INVALID_JSON` miss and repair on the next write; changing a workspace artifact after caching must produce an `ARTIFACT_STALE` miss, return a fresh `STALE` artifact status, and skip persistence (`SKIPPED_ARTIFACT_STALE`);

plus optional **CLI wall-clock measurement** (full `node context-pack.js build` process, including Node.js startup) and a **performance verdict** (`IMPROVED` / `NO_MATERIAL_DIFFERENCE` / `REGRESSED` / `INCONCLUSIVE` / `NOT_RUN`).

## Layout

- `fixture/contract.md` (`typical`): static 15-section task contract with four tasks, acceptance criteria, and three `COMPLETED` artifact hashes.
- `fixture/workspace/docs/{research-report,ui-ux-spec,seo-spec}.md`: verified reusable artifacts.
- `fixture/small/`: localized simple task (health endpoint, 1 task, 1 AC).
- `fixture/large/`: broad multi-service contract (8 tasks, 10 ACs, 3 artifacts).
- The fixtures are synthetic pack-builder inputs. They are not contracts `workflow-check.js check` accepts (unsupported task owners, unbound approval revision, short artifacts), so do not use them to test the workflow gates.
- `run.js`: benchmark runner and CLI. It exports `runBenchmark()` and `runAllFixtures()` for tests.

## Run

```text
# Single fixture (default: typical), 50 iterations per scenario
node benchmark/local-cache/run.js --iterations 50 --out benchmark/results/<name>/result.json

# All fixtures (small, typical, large), with CLI wall-clock measurement
node benchmark/local-cache/run.js --all-fixtures --iterations 50 --cli --cli-pairs 50 --out benchmark/results/<name>/result.json
```

The runner copies the fixture into a temporary directory and removes it afterwards; it never writes to the fixture or to historical records.

## What it does and does not show

- Measured values are local `performance.now()` wall-clock milliseconds around one in-process `buildContextPack` call, including local cache file read/write. They are not CLI process startup latency and vary by machine and filesystem load.
- `warmVsUncached` reports median ratio, paired absolute difference (ms), and paired percentage difference (%) between warm and uncached, with p95 and MAD. The ratio is uncached/warm, so above 1 means the cache is faster. The build is already sub-millisecond, and the cache overhead (file read + JSON parse + hash verification) matches or exceeds the rebuild cost. It is not model latency.
- CLI wall-clock includes Node.js process startup in both conditions. Only the CLI measurement shows first-use costs: up to V5.7 a warm hit paid several milliseconds for loading the ICU collator, which the in-process numbers hide.
- **Zero model calls, zero tokens measured, no remote campaign.** No context-token saving, model-cost saving, or code-quality improvement is claimed. Only cache behavior and output digests are deterministic.
- A functional benchmark `PASS` is separate from a performance verdict. `PASS` verifies cache correctness/integrity only.

See [`../results/cache-execution-v55-20261220/README.md`](../results/cache-execution-v55-20261220/README.md) for the recorded V5.5 local run (verdict: `NO_MATERIAL_DIFFERENCE`), and `docs/release-evidence.md` §8a for the current conclusion. The historical typical-only run remains at [`../results/local-cache-v4-20261220/README.md`](../results/local-cache-v4-20261220/README.md).
