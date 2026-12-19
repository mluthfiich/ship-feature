# Controlled direct-vs-skill benchmark, scenario C (COORDINATED), 2026-12-19

**Status: small controlled comparison, N=3 per arm. It supports a descriptive statement about this scenario, model and runtime, not a general efficiency claim.** Claude Code 2.1.352, `claude-sonnet-5-5`, limited permissions, source `f6aae22` plus uncommitted runner changes (`--arm direct`, `--warm`). Pairs ran back to back (direct, skill, three times), same fixture and same task text; the `direct` arm sends the task without the `/ship-feature` command and installs nothing.

**Token fields in these records were re-derived from the retained raw result streams on 2026-12-19** after a parser fix (`usage` on the last result event to the `modelUsage` aggregate; see the [N=10 campaign README](../native-e2e-efficiency-n10-C-20261219/README.md#token-accounting-correction-applied-after-these-runs)). Statuses, durations, costs, verification fields and patches were not changed. Before the fix the skill arm's token counts came from one event's own `usage` and were severely undercounted; cost was already `total_cost_usd` and is unchanged. The direct arm also includes a small auxiliary `claude-haiku-5-5` call (~1.3k tokens) in its token totals now, matching the billed cost.

## Results

| arm | runs | PASS | acceptance probes per run | build passes | new tests (range) | latency s | cost USD | processed tokens | cache-read share |
|---|---:|---:|---|---|---|---|---|---|---|
| direct | 3 | 3 | 4/4, 4/4, 4/4 | 3/3 | 4–5 | 27.8–30.1 (median 29.4) | 0.126–0.128 (median 0.126) | 178,925–180,893 (median 180,320) | 0.873–0.874 |
| skill | 3 | 3 | 4/4, 4/4, 4/4 | 3/3 | 11–26 | 63.7–211.3 (median 81.0) | 0.331–0.377 (median 0.352) | 583,568–666,463 (median 652,422) | 0.887–0.911 |

Skill cost divided by direct cost, per pair: 2.98, 2.80, 2.59. Every PASS run passed all four acceptance probes (`page2Items`, `defaultPage10`, `invalid400`, `uiPaged`: the scenario's own behavioural checks run by the harness against the finished project) and `npm run build`.

## What was controlled

- Same fixture, same task wording, same model, same runtime version, alternating order, one run per invocation.
- **Cache:** a throwaway warm-up turn (`Reply with the single word OK.`) ran in the same directory immediately before the measured turns, so the system prompt and tool definitions were already cached. Its usage is recorded under `cache.warmup` and is not in the totals. This controls the *prefix* only. Tokens the task itself writes to the cache are still counted in `nonCached` and vary between runs (58.0k to 75.1k in the three skill PASS runs, 22.5k to 23.0k in the direct runs), so `nonCached` is not a cache-free measure here; `processed` and cost are the figures to read, and cost still includes whatever the provider billed for cache writes.
- **Final-result quality** was measured from the run's own verification (acceptance probes, build, new tests, source diff against a reference change), not from the agent's report. No reviewer judged the diffs, so code quality beyond these checks is not measured.

## Limits

- N=3 per arm, one scenario (C), one model, one runtime, one host. The skill arm's latency ranged from 64 s to 211 s across three runs, so the median is unstable.
- Review, QA and rework overhead are not separated: the records of scenario C do not split time or tokens by phase, and the FULL scenario (F) has an approval turn that the direct arm cannot take, so F has no direct baseline.
- The test counts differ because the skill arm writes more tests; that is an output difference, not proof of better tests.
- Working tree was dirty (runner changes), recorded in each run's `repo.dirty`.
