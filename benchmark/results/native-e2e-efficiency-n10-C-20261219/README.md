# Direct vs skill, scenario C (COORDINATED), N=10 attempted per arm, 2026-12-19

**Status: INCOMPLETE (`BLOCKED`).** The run stopped on a real HTTP 429 ("You've hit your 5-hour limit, resets 1pm Asia/Jakarta") during the tenth skill run, so that run is recorded `BLOCKED` and excluded from every figure below, scenario Q was never started, and the planned blind review of the final diffs was not run (it would use the same account quota). Nothing was retried. Claude Code 2.1.352, `claude-sonnet-5-5`, limited permissions, source `70d6bb4` plus uncommitted runner changes (`--arm direct`, `--warm`, patch saving). Pairs ran back to back (direct, skill), same fixture and task text, warm-up turn before each measured run (controls the system-prompt and tool prefix only).

## Results (min / median / max over PASS runs)

| arm | attempted | PASS / finished | probes 4/4 | build passes | new tests | latency s | cost USD | processed tokens |
|---|---:|---:|---:|---:|---|---|---|---|
| direct | 10 | 10/10 | 10/10 | 10/10 | 4 / 4 / 13 | 29.0 / 31.7 / 33.2 | 0.119 / 0.126 / 0.134 | 139559 / 178733 / 217086 |
| skill | 10 | 8/9 | 8/8 | 8/8 | 12 / 20 / 23 | 52.8 / 81.4 / 217.2 | 0.323 / 0.336 / 0.373 | 521583 / 569679 / 814893 |

Cost per PASS run: skill median $0.336 against direct $0.126 (2.67 times). Finished-run cost (PASS + FAIL, excluding `BLOCKED`) was $2.8529302 for 8 passes ($0.3566 per pass); the blocked attempt's recorded cost estimate is $0.2809342, so all-attempt cost is $3.1338644 ($0.3917 per pass). See "Cost scope reconciliation" below.

## Findings

1. **Same acceptance outcome when it finishes.** All 10 direct and all 8 passing skill runs passed all four acceptance probes and the build. The skill arm wrote more tests (median 19.5 against 4); more tests are an output difference, not proof of better tests.
2. **One skill run did not do the task.** It stopped after 11.5 s with no code change: the skill's router flagged two clauses of the task as ambiguous and the skill says to stop and ask. In a one-shot `-p` run that counts as `FAIL` (probes all false). The direct arm never asked. In an interactive session that stop may be the intended behaviour; it is still a cost the one-shot comparison shows.
3. **Cost is stable, token volume is not.** Skill cost per run was $0.323 to $0.373 across 8 runs, close to the $0.331 to $0.377 seen in the earlier N=3 run. Skill `processed` tokens were 0.52M to 0.81M here against 0.10M to 0.32M there, so the N=3 token figures were not representative. Read cost and latency; treat `processed` as noisy.
4. **Latency spread.** Skill latency ranged 53 to 217 s (median 81.4); direct was tight (29 to 33 s).

## Not measured

- Quality beyond the harness probes and build: the blind review of the saved patches (20 `*.patch` files, src and test only; one is the blocked run's partial change) is `NOT RUN`.
- Scenario Q and any F baseline: `NOT RUN`.
- Review, QA and rework overhead: the records do not split by phase.
- Cache: only the prefix was warmed; tokens the task writes to the cache still vary.

## Records

21 run records (10 direct PASS; skill: 8 PASS, 1 FAIL, 1 BLOCKED), their progress logs and patches, and `summary.json`. The blocked run's raw stream shows `api_error_status: 429` and `rate_limit_info.status: rejected`.

## Cost scope reconciliation (historical v2 records, unchanged)

The 20 raw run records and `summary.json` in this directory are historical v2 records and were **not rewritten**. Their `totals.costUsd` is rounded to 4 decimals; the unrounded runtime cost estimate is in `accounting.cost.providerReportedCost` and matches `turns[0].tokens.costUsd` in every record. Sums from those unrounded fields (USD):

| Scope | Direct | Skill |
|---|---:|---:|
| All attempted runs (10 each) | $1.2625579 (`summary.json` $1.2626) | $3.1338644 (`summary.json` $3.1339) |
| PASS runs | $1.2625579 | $2.7477631 |
| FAIL runs | $0 | $0.1051671 |
| BLOCKED runs | $0 | $0.2809342 |
| Finished runs (PASS + FAIL) | $1.2625579 | $2.8529302 |
| PASS count | 10 | 8 |

- **All-attempt scope** (historical `costPerAcceptedTaskUsd`, v3 name `runtimeEstimatedCostPerScenarioAcceptedTaskUsd`): direct $1.2625579 / 10 = $0.1263; skill $3.1338644 / 8 = $0.3917. This includes the blocked run's recorded estimate because it is an attempted run.
- **Finished-run scope** (`perPass.costUsd`): direct $0.1263; skill $2.8529302 / 8 = $0.3566. `perPass` excludes `BLOCKED`/`ERROR`/`TIMEOUT` from its numerator.
- These are CLI runtime-estimated costs (`result.total_cost_usd` reconciled with `result.modelUsage[].costUSD`), not provider invoices; `providerInvoiceCostUsd` is always `null`.
- Current `node benchmark/native-e2e/run.js summarize <copy>` reads these v2 records through its compatibility path (without touching the source directory), reports the same scopes under v3 names, keeps the records' historical statuses/accounting intact, and emits `NOT_EVALUATED` for reviewer/QA verdicts. No remote benchmark was re-run.
