# Release Evidence (single source of truth for HEAD)

This is the only document that states the **current** verification status. Every other document records evidence tied to the commit it names and is historical unless it points here.

Status vocabulary: `PASS` (run, passed, on the stated commit) · `HISTORICAL PASS` (passed on an earlier commit) · `PARTIALLY VERIFIED` · `NOT RUN` · `BLOCKED` (external condition, e.g. HTTP 429 quota) · `FAIL`. CI results and local results are never merged into one number.

## 0. Current state — CI-verified v3 product tree at `50eb7c4` (CI #111, 7/7)

| Field | Value |
|---|---|
| CI-verified product commit | **`50eb7c4`** on `main` (`origin/main`). CI run [#111](https://github.com/mluthfiich/ship-feature/actions/runs/50493004891) (`50493004891`, `push`): **7/7 `success`** (`ubuntu`/`windows` × Node `18`/`22`/`24`, `macos` × Node `22`; 7 jobs read from the jobs API). It carries the v3 token-accounting, snapshot/resume, acceptance, and summary hardening described below. Previous product commits: `ab74783` (CI #110, 7/7; v2 whole-tree accounting/acceptance contract, N=10 C campaign, single F record), `70d6bb4` (CI #109, 7/7), `f6aae22` (CI #108, 7/7), `0a78587` (CI #107, 7/7). |
| Working tree after `50eb7c4` | **Clean at `50eb7c4`**; a later release-evidence sync is documentation-only and does not change the product tree. The committed v3 hardening in `benchmark/native-e2e/run.js`, `benchmark/native-e2e/scenarios.json`, `test/telemetry.test.js`, `test/native-e2e-methodology.test.js`, `skills/ship-feature/SKILL.md`, `skills/ship-feature/references/context-pack.md`, and documentation: (a) Per-field `fieldProvenance`; observed main/subagent/unallocated blocks keep `outputTokens`/`nonCached`/`processed` `null`; whole-tree derived totals only when complete; assistant dedupe compares observed input/cache only and counts output placeholders (`dedupe.assistantOutputPlaceholders`). (b) v3 cost contract `runtimeEstimatedCostUsd`, `providerInvoiceCostUsd: null`, `runtimeEstimateConsistency` `RECONCILED`/`MISMATCH`/`PARTIAL`/`NONE`/`INVALID`, `runtimeEstimateBasis`, `runtimeEstimateSource`, `costScope`, `currency`, `reasons`; legacy names omitted on new v3 output, per-model raw `costUSD` retained. (c) `resultSnapshotVerification` plus cumulative `verifyCumulativeResume`/`resumeVerification` and `incrementalTurnAccountings`; the latest verified cumulative snapshot is used, otherwise whole-tree/cost are withheld as `UNKNOWN`/`null`. (d) Acceptance v3 (`scenarioPass`, `scenarioAccepted`, `fullyAcceptedTask`, `fullyAcceptedTaskStatus`, policy validation and `profileRules`; reviewer/QA verdicts always `null`/`NOT_EVALUATED`; FULL never `ACCEPTED`) and per-scenario `profileRules` in `scenarios.json`. (e) Summary v3 `totalAttemptsRuntimeEstimatedCostUsd`, `runtimeEstimatedCostPerScenarioAcceptedTaskUsd`, `runtimeEstimatedCostPerFullyAcceptedTaskUsd`, `runtimeEstimatedCostPerScenarioPassUsd`, `runtimeEstimatedCostBasis`, `perPass`, `costCoverage`, `costSourceCounts`, acceptance counts and observed median nulls, with v2/legacy compatibility. Historical raw records and `summary.json` (N=10, F, pilot, C N=3) are unchanged and read-only; no paid remote run was performed. |
| Local full suite | `node --test --test-concurrency=2` on macOS arm64 (Darwin), Node `v24.22.1`: **375 tests: 368 pass, 0 fail, 7 skipped** on commit `50eb7c4` (the 7 skipped are Windows-only). Local only; CI counts are separate. Local Windows execution of this tree was `NOT RUN` in this round. |
| Agent generation | `node scripts/build-agents.js --check`: exit 0, `agent files are up to date` (all 18 files regenerated from `agent-roles.md`). |
| Debt ledger on this repo | `node skills/ship-feature/scripts/workflow-check.js debt . --compact`: exit 0, `count: 2`, `noTriggerCount: 0`, `malformedCount: 0` (`benchmark/native-e2e/run.js:39` and `:1314`). |
| Reviewer dataset | `node benchmark/reviewer-ground-truth/check-dataset.js`: `ok: true`, 4 cases, 19 expected findings, 11 known non-findings, 12 baseline runs, plus 6 `case-03` and 6 `case-04` runs recomputed from `separate_case_runs`. Baseline metrics unchanged (precision 0.818182, recall 1). **`case-03` (`PARTIALLY VERIFIED`)**: 6 runs, 3 per role, Claude Code in-session subagents on one inherited model, one run each over a corrected snapshot: recall 18/18, precision 18/29 (0.621), 0 of 18 known non-findings flagged, exact severity 7/18, within one level 18/18. Protocol precision stays 18/29 (0.621). The 11 unmatched findings are adjudicated in `adjudication-case-03.json` (`PARTIALLY VERIFIED`: one adjudicator, not independent of the fixture author): 9 valid additional (2 topics, Low), 2 unsupported; adjudicated precision 27/29 (0.931) is reported next to, never instead of, the protocol number. Proposed severity relabels (`RGT-13` Medium to High) are not applied to the ground truth. |
| Native benchmarks | The 12-run Antigravity baseline was **not re-run** (no cost/quota budget), so its metrics describe the earlier reviewer text on `case-01` and `case-02`. The six `case-03` runs are the only measurement of the current reviewer prompts, on one fixture. No token or cost saving is claimed. The native E2E summary is grouped per campaign (runtime, model, scenario, commit); the earlier pooled summary is kept as `summary-pooled-legacy.json`. agy cache/thinking accounting is `UNVERIFIED`, so agy `processed` and `nonCached` are `null`. **Controlled direct-vs-skill, scenario C (`benchmark/results/native-e2e-efficiency-c-20261219/`, `N=3` per arm):** warm-up turn before the measured turns (controls the system-prompt/tool prefix only), same task and model, alternating order. All acceptance probes and builds passed in both arms. Skill cost 2.6 to 3.0 times the direct cost per pair (median $0.352 against $0.126), took longer (median 81.0 s against 29.4 s, range 63.7 to 211.3 s), processed 583,568–666,463 tokens against 178,925–180,893, and wrote 11 to 26 new tests against 4 to 5. **N=10 extension (`benchmark/results/native-e2e-efficiency-n10-C-20261219/`, 10 attempts per arm):** direct 10/10 PASS; skill 8 PASS, 1 FAIL (limited-permission denial of a compound command, then the agent's self-paraphrased route prompt returned `AMBIGUOUS` and it asked instead of editing; no patch; one PASS run hit the same path and recovered by rerunning the exact wording) and 1 BLOCKED (5-hour quota mid-run). In the 8 both-PASS pairs skill cost 2.50–3.06 times direct (median 2.67), latency 1.67–7.31 times (median 2.53), processed tokens 2.40–4.61 times; skill PASS runs wrote 12–23 new tests (direct 4–13) and passed all probes and builds. These are descriptive results on one scenario, one model, one runtime, with limited permissions and a dirty tree, not a saving or a quality claim; review, QA and rework overhead are not measured. **Cost-scope reconciliation from the historical v2 records (files unmodified):** unrounded `accounting.cost.providerReportedCost` (equal to `turns[0].tokens.costUsd`) gives direct 10 attempts $1.2625579 (`summary.json` $1.2626; $0.1263 per pass) and skill 10 attempts $3.1338644 (`summary.json` $3.1339), including PASS $2.7477631, FAIL $0.1051671 and BLOCKED $0.2809342. All-attempt cost per pass is $3.1338644 / 8 = $0.3917; finished PASS+FAIL `perPass` is $2.8529302 / 8 = $0.3566. Current v3 `summarize` reads these v2 records through compatibility without rewriting them; pilot Q and C N=3 remain legacy-labelled. The official Claude Code headless/cost-tracking docs were checked: `modelUsage` is the per-model breakdown, assistant messages in one turn share an id (dedupe by id), `total_cost_usd`/`costUSD` are client-side estimates, and resumed/conversation totals can include earlier runs, so unverified multi-turn whole-run totals are withheld rather than summed. Remote benchmarks were not re-run. |

## 1. Verified commit

| Field | Value |
|---|---|
| Last CI-verified commit | **`50eb7c4`** (`main`, package `1.5.2`) — CI #111 run [`50493004891`](https://github.com/mluthfiich/ship-feature/actions/runs/50493004891): **7/7 `success`**. Earlier milestones: `ab74783` (CI #110, 7/7), `70d6bb4` (CI #109, 7/7), `f6aae22` (CI #108, 7/7), `0a78587` (CI #107, 7/7), `3202413` (CI #106, 7/7), `2f2bd25` (CI #105, 7/7), `3dc2a51` (CI #104, 7/7), `faf4641` (CI #97, 7/7). See §0 for the current tree and §2 for history. |
| Earlier CI milestones | `0110a94` (CI #96 `50207887194`, 7/7) · `f608f2a` (CI #93 `50179587424`, 7/7) · `913cdc3` (CI #92 `50179267056`, 7/7) · `f07dd57` (CI #91 `50170373477`, 7/7) · `ff60d46` (CI #90 `50132188194`, 7/7 after macOS capacity rerun) · `740ad53` (CI #89 `50101496423`, 7/7) · `74c0382` (CI #88 `50080167446`, 7/7) |
| Earlier CI failure | **`883b9a0`**: CI #95 run [`50201240288`](https://github.com/mluthfiich/ship-feature/actions/runs/50201240288) was `cancelled` with 6/7 `success`: `Node 22 on windows-latest` ran `npm test` for 9 min 45 s and hit the job's `timeout-minutes: 10` (the step normally takes about 25 s). That is a hang, not runner capacity. It was not re-run, and one later green run (#96) does not show that an intermittent hang is gone. Cause **unknown** (see §2) |
| Local verification (working tree) | macOS arm64 (Darwin), Node `v24.22.1`, commit `50eb7c4`: **375 tests: 368 pass, 0 fail, 7 skipped** (Windows-only skips). Historical: Windows 10 Node `v22.23.2` after `70d6bb4` gave 362 tests: 361 pass, 1 fail (known intermittent FileShare lock test, passed 24/24 alone); `0110a94` plus the §6 changes gave 248/248 (235 before the remediation: +12 in `test/approval-gate.test.js`, +1 in `test/skill.test.js`); six consecutive runs of the earlier tree gave 228/228. |
| Version | `package.json`, `.claude-plugin/*`, `.antigravity-plugin/plugin.json` all `1.5.2` (`test/manifests.test.js`) |

## 2. CI history — latest `PASS` at `50eb7c4` (#111), 7/7; earlier successes and failures below

CI history on `main` (all failures are explained, none hidden):

| Commit | Run | Result | Why |
|---|---|---|---|
| `74c0382` | 50080167446 | `success` 7/7 | — |
| `ae80317` | 50095687541 | `failure` | my new race-test count assertion was timing-dependent on Windows Node 22 (§4); fixed |
| `53fd987` | 50097487497 | `failure` (6/7 green) | macOS job was cancelled by the concurrency group when a newer push queued |
| `38f1084` | 50100038268 | `cancelled` | whole run cancelled 2 s after the next push (`740ad53`) created its run: the old group `ci-<ref>` cancels *pending* runs even with `cancel-in-progress: false` |
| `740ad53` | 50101496423 | `success` 7/7 | — |
| `ff60d46` | 50132188194 | `success` 7/7 | macOS cancelled once by GitHub runner capacity, succeeded on `gh run rerun --failed` |
| `f07dd57` | 50170373477 | `success` 7/7 | — |
| `913cdc3` | 50179267056 | `success` 7/7 | — |
| `f608f2a` | 50179587424 | `success` 7/7 | — |
| `678d056` | 50183649481 | `success` 7/7 | last green `main` commit (`2026-12-17T23:31:44Z`) |
| `883b9a0` | 50201240288 | `cancelled` (6/7 `success`) | `Node 22 on windows-latest`: `npm test` hit the 10-minute job timeout (hang). Not a runner-capacity cancel: the step had been running for 9 min 45 s. It was **not** re-run |
| `0110a94` | 50207887194 | `success` 7/7 | approval-gate tests; `Node 22 on windows-latest` 57 s, `Node 18` 70 s, `Node 24` 50 s |
| `faf4641` | 50270464787 | `success` 7/7 | `660875f` + Superpowers/Ponytail 5 methodology + `debt` ledger; six jobs finished in 19–55 s, macOS queued ~5 min then 30 s |
| `d345ac9` | 50325718694 | `success` | CI #101, read from the public Actions API; commits between `faf4641` and `d345ac9` are not listed |
| `3e44529` | 50327404632 | `failure` (6/7 `success`) | CI #102: `Node 22 on macos-latest` ended `cancelled`; the cause was not read from logs and the job was not re-run. The next push (`6f6df58`) was green |
| `6f6df58` | 50335501112 | `success` | CI #103 |
| `3dc2a51` | 50424059384 | `success` 7/7 | CI #104: DRY, WET, and SOLID rules and principle-tagged reviewer categories; all seven jobs `success` |
| `2f2bd25` | 50425284927 | `success` 7/7 | CI #105: tightened DRY/WET wording, `case-03` seeded, release-evidence sync; all seven jobs `success` |
| `3202413` | 50426700095 | `success` 7/7 | CI #106: corrected `case-03` fixture and six recorded reviewer runs |
| `0a78587` | 50428577501 | `success` 7/7 | CI #107: token-telemetry hardening, per-campaign native summary, `case-03` adjudication, 20 dataset mutation tests |
| `f6aae22` | 50433925843 | `success` 7/7 | CI #108: second adjudication, `case-04`, `ERROR` status, `--arm direct`, telemetry completeness fields |
| `70d6bb4` | 50436651110 | `success` 7/7 | CI #109: telemetry `gaps` field, `case-04` adjudication, `--warm` cache control, final-result quality columns, C N=3 direct-vs-skill records |
| `ab74783` | 50456957357 | `success` 7/7 | CI #110: v2 whole-tree accounting/acceptance, N=10 C campaign, single F record; all seven jobs `success` (jobs API read) |
| `50eb7c4` | 50493004891 | `success` 7/7 | CI #111: v3 token accounting/provenance, cost contract, snapshot/resume verification, acceptance policy, summary scopes and compatibility; all seven jobs `success` (jobs API read) |

**Open CI item (`883b9a0`).** Six local Windows Node 22.23.2 runs of the same `npm test` did not hang (228/228 each), so the hang is not reproduced and not explained. The job log was not readable from this host (no authenticated GitHub access), so the test that stalled is unknown. A re-run of that one job on the same SHA needs repository access, so it was not done; the next push (`0110a94`) created a new run on a new SHA and it was 7/7 (#96). That makes CI `PASS` at `0110a94`, but it does not explain or rule out an intermittent Windows hang, so the hang stays an open risk. Candidates, not findings: the `powershell.exe` `FileShare` locker tests and the racer-process handshake in `test/risk-classification.test.js`, which run only on Windows.

The group is now `ci-<sha>` for pushes (and `ci-<ref>` for pull requests, which still supersede), so every `main` SHA keeps its own complete result. The per-SHA group is `PASS` by `actionlint` only; it is exercised the first time two pushes land back to back.

Matrix at `74c0382` (`.github/workflows/ci.yml`): Ubuntu and Windows × Node 18/22/24, macOS × Node 22 = **7 jobs**. Each job runs `npm test` and `node scripts/build-agents.js --check`.

| OS | Node | Tests | Pass | Fail | Skipped | Duration |
|---|---|---:|---:|---:|---:|---:|
| ubuntu-latest | 18 | 191 | 184 | 0 | 7 | 7.3 s |
| ubuntu-latest | 22 | 191 | 184 | 0 | 7 | 7.4 s |
| ubuntu-latest | 24 | 191 | 184 | 0 | 7 | 8.5 s |
| windows-latest | 18 | 191 | 191 | 0 | 0 | 22.3 s |
| windows-latest | 22 | 191 | 191 | 0 | 0 | 25.8 s |
| windows-latest | 24 | 191 | 191 | 0 | 0 | 30.2 s |
| macos-latest | 22 | 191 | 184 | 0 | 7 | 10.2 s |

The 7 skipped tests are Windows-only (`process.platform !== 'win32'`) and run, unskipped, on the three Windows jobs (including real `FileShare.None`/`FileShare.Read` locks from a separate process). No test is skipped to hide a regression.

Notes:
- The macOS job waited about 10 minutes for a runner (GitHub macOS arm64 capacity) and then ran in 19 s. `timeout-minutes: 10` covers job execution only (slowest job: 30 s of tests); queue time is GitHub's own limit.
- `cancel-in-progress` applies to pull requests only, so every `main` SHA keeps a complete result.
- Each job logs `sha=… os=… node=…` so a log line ties the result to the tested commit.
- **Not in CI:** macOS with Node 18 and Node 24. macOS Node 24 passes locally (§3). macOS Node 18 is `PASS` locally, not in CI: on macOS arm64 (Darwin) with Node v18.20.8 (the `node@18` npm binary in a scratch directory) at `f07dd57`, `node --test` gave 203 tests, 196 pass, 0 fail, 7 Windows-only skipped, and `node scripts/build-agents.js --check` exited 0 (`agent files are up to date`).

## 3. Local verification at `678d056` + working-tree hardening — `PASS`

| Check | Result |
|---|---|
| `node --test --test-concurrency=2` (Windows Node `v22.23.2`, `678d056` baseline) | 204 tests: 204 pass, 0 fail, 0 skipped (55.6 s) |
| `node --test --test-concurrency=2` (Windows Node `v22.23.2`, working tree) | **206 tests: 206 pass, 0 fail, 0 skipped** (replaces single stress test with 30-case deterministic boundary race, failure-category suite, and `RACER_ACTIVE`-synchronized stress test, plus `FileShare.Read\|Delete` + clean locker termination) |
| `node scripts/build-agents.js --check` | exit 0, `agent files are up to date` |
| `node benchmark/reviewer-ground-truth/check-dataset.js` | exit 0, `status: VERIFIED`, 12 recorded runs |
| `npm pack --dry-run` (via `test/manifests.test.js`) | `PASS`, `ship-feature-1.5.2.tgz` |
| `claude plugin validate .` / `agy plugin validate --strict .` / `actionlint` | `NOT RUN` on this Windows host (binaries absent); historical `PASS WITH WARNINGS` / `PASS` / exit 0 on macOS `740ad53` (`claude` 2.1.331, `agy` 1.5.32) |

## 4. Security regression — `PASS` at `678d056` + working-tree deterministic/stress suite (Windows verified locally; pending CI re-run for working-tree tests)

`readStateFileSafely`, `validateWritableStateTarget`, `atomicRenameCrossOs`, `writePrivateStateFile` (`skills/ship-feature/scripts/workflow-check.js`) were audited against all race and Windows locking scenarios. No production code defect was found.

| Threat | Covered by | Result |
|---|---|---|
| Symlink as state file (read and overwrite) | `readStateFileSafely` (`lstat`, `O_NOFOLLOW`, post-open `lstat` where `O_NOFOLLOW` is absent), `validateWritableStateTarget` | `PASS` |
| Boundary-exact swap between check and open/fstat/read | `Deterministic race…` (`30` cases: `native` & `no-O_NOFOLLOW` × `afterLstat`/`beforeOpen`/`afterOpen`/`beforeFstat`/`beforeRead` × `symlink`/`replace`/`delete`; `24` applied, `6` OS-blocked post-open, `0` leaks, 100% fd balance) | `PASS` |
| Failure categories (corrupt/empty/plain JSON, dir, dangling/secret symlink, `EACCES`) | `State-file failure categories fail closed…` | `PASS` |
| Real concurrent swap by a separate process | `Multi-process stress…` (`RACER_ACTIVE` handshake -> `300` reads, `30` writes, `RACER_DONE` graceful exit `0`; `0` secret leaks, `0` secret in temp files, `0` `*.tmp` left) | `PASS`, 0 leaks |
| Windows lock (`EBUSY`/`EPERM`, `FileShare.None`/`Read`/`Read\|Delete`, transient) | `atomicRenameCrossOs` retries 20/50/100 ms; real `FileShare.None`, `FileShare.Read`, `FileShare.Read\|Delete`, and `25 ms` transient lock via `powershell.exe` (all exit `0`, never killed) | `PASS` locally on Windows Node `v22.23.2` |

Measured under a real separate-process race on macOS (scratch script, 3 × 20,000 reads): `OK_managed` ≈ 3%, `SYMLINK_STATE_FILE` ≈ 23%, `STATE_FILE_READ_ERROR` ≈ 74%, `STATE_FILE_RACE_ERROR` < 0.2%, `INVALID_STATE_JSON` **0**, secret leaks **0**. Because atomic rename never yields a torn read, the race test no longer accepts `INVALID_STATE_JSON` and now asserts that the race rejected at least one read. CI run `50095687541` (`ae80317`) showed the first version of that assertion was timing-dependent: on Windows Node 22 all 150 reads finished in 104 ms before the racer process interleaved, so no read was rejected and the test failed (the security assertions did not fail: no leak, only managed payloads accepted). The loop now reads at least 150 times and continues (max 5 s) until the racer has produced a rejection.

Residual risk: a swap between the final `validateWritableStateTarget` and `rename` cannot be closed in user space, but `rename(2)`/`MoveFileEx` replace the directory entry and never write through a symlink, so no secret is read or overwritten. When a filesystem reports `ino = 0`, the read side falls back to the post-open `lstat` symlink check only.

## 5. Native E2E, benchmark, reviewer evaluation

**Native campaign at `740ad53` (2026-12-17):** Claude Code QUICK / COORDINATED / FULL with at least 5 valid runs each, and one Antigravity COORDINATED run (§5 "Post-fix native campaign"). Reviewer benchmark: `NOT RUN` again (it needs Gemini quota, which is now exhausted). Quota after the campaign (`agy usage`): Gemini weekly 0% (resets `2026-12-23`); Claude/GPT weekly 81%.

Historical results (do not read as HEAD results):

| Runtime / commit | Scenario | Status | Key numbers |
|---|---|---|---|
| Claude Code 2.1.331, `claude-sonnet-5-5`, `d517fdf` | QUICK read-only, QUICK bugfix, ambiguity gate, COORDINATED, FULL (2-turn approval) | `HISTORICAL PASS` 5/5, N=1 each | non-cached tokens: QUICK bugfix 67,685; COORDINATED 80,038; FULL 351,110; latency 50.56 s / 84.85 s / 375.79 s |
| Antigravity 1.5.32, `gemini-4-carbon-medium`, `d517fdf` | QUICK read-only, QUICK bugfix, ambiguity gate | `HISTORICAL PASS`, N=1 each | — |
| same | COORDINATED | `PARTIALLY VERIFIED` | harness 420 s timeout before the JSON report; 3 files implemented, 9/9 tests pass, tokens not available |
| same | FULL with checkpoint resume | `HISTORICAL PASS` overall; turn 2 `PARTIALLY VERIFIED` | turn 2 hit the 420 s timeout; resume from `PHASE_4` ran 0 duplicate agents |
| Antigravity 1.5.31, Gemini 4 Neon (High), `8c2dae2`/`64df22d` | 12 isolated reviewer runs (`evaluation-status.json`) | `PARTIALLY VERIFIED` | precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one 98.6% (71/72), 0 NF false alarms; single adjudicator |
| Antigravity in-session, Gemini 4 Hydrogen (High), `4ccc6ea` | 12 isolated reviewer re-runs (re-verified from transcripts `dfc66ec3`..`5d4f03dc`) | `PARTIALLY VERIFIED` | precision 88.9% (72/81; 90.0% per raw block denominator 72/80), recall 100% (72/72), exact severity 84.7% (61/72), within-one 100% (72/72), 0 NF false alarms; single adjudicator |

**Runner status:** `benchmark/native-e2e/run.js` ran the campaign below; its oracle (independent HTTP probes + `npm test`) is tested (§6).

### Defects found by the first native runs (Claude Code 2.1.331, `claude-sonnet-5-5`)

Fifteen runs (Q ×5 `PASS`, C ×5 `PASS`, F ×5 `FAIL`) were made first. Their traces show that **every run failed to execute the router**: `SKILL.md` said `node scripts/workflow-check.js route …` without saying the path is relative to the skill directory, so in an installed project the command failed with "Cannot find module" and the orchestrator **routed by hand**. Consequences:

1. No run exercised the deterministic router, so the Q and C `PASS` results prove the outcome, not the routing.
2. The FULL scenario (a JWT validation change) was hand-routed to QUICK/MEDIUM with one agent, **no contract and no approval gate**: the workflow failed open when its router was unavailable. `FAIL` 5/5 with correct code (all probes true) but no gate.

3. After the first fix the router was found but crashed: the skill's scripts are CommonJS and Node takes the module type from the nearest `package.json`, which in a project with `"type": "module"` is the project's own, so `require is not defined`. **Installed skills could not run their helper scripts in any ES-module project.** Of five runs, three correctly stopped (the new fail-closed rule) and two worked around it by copying the skill elsewhere (`benchmark/results/native-e2e/pre-fix-esm-require-error/`).

4. Benchmark artifact, not a product defect: with the router working, four of five Q runs took about 148 s because the fixture's seeded bug crashed the handler inside the test process, so the agent's red regression test hung `npm test` for the tool's 120 s limit (the fifth run fixed first and took 24 s). The fixture now turns handler exceptions into a 500 so a red test fails fast; those five runs are archived in `superseded-fixture-hang/` (tokens and cost valid, latency not).

5. Benchmark specification, not a product defect: "pageSize capped at 50" was read two ways (clamp vs reject), so 2 of 5 COORDINATED runs failed my independent probe with both agents, tests and build fine. The prompt now says to return 400 above 50; those runs are in `superseded-ambiguous-prompt/`.

Fixes: `SKILL.md` now states where the scripts live and forbids routing, risk classification or skipping the gate by hand when `route` cannot run (guarded by a test). A one-line `skills/ship-feature/scripts/package.json` (`{ "type": "commonjs" }`) pins the scripts to CommonJS (test installs into an ES-module project and runs the installed router; it fails without the file). Records are kept, unedited, in `benchmark/results/native-e2e/pre-fix-route-script-missing/` and `pre-fix-esm-require-error/` `superseded-fixture-hang/` and `superseded-ambiguous-prompt/` and are not part of any summary.

Router findings (no contract change made):
- The clause splitter cut commas inside `{ … }` and produced an action-less fragment (`message } }`) that triggered the ambiguity gate. Fixed (one regex character class) with a regression test that fails on the old splitter.
- The gate stops on any comma-separated or standalone requirement clause without an action verb (e.g. "It must return 404 …", "with 30 seconds of clock skew allowed"). That is the documented design, so the benchmark prompts were written as imperative clauses and a test pins each prompt to its expected profile. Whether such clauses should attach to the preceding action is a contract decision left to the maintainer.
- Risk is vocabulary-driven: "JWT"/"authentication" gives `FULL/HIGH` with an approval gate, but "token check in src/auth.js" gives `QUICK/LOW`. The SKILL's post-discovery `--paths` reassessment is what is meant to cover this.

### Methodology measurement (Superpowers / Ponytail) — `PASS` on Claude Code (N=5 per profile) for the measured properties; no cost claim

Each Claude Code run record carries `verification.methodology` (`test/native-e2e-methodology.test.js`): whether a failing test run preceded the first production edit (`redFirst`), whether the last test run after the last edit passed (`greenAfterLastEdit`), and lines changed under `src/` and `test/` against the committed fixture, as a ratio to the reference solution (`srcRatio`). All of it is read from the tool-call trace and git, not from the agent's report. It is a measurement; PASS/FAIL is unchanged. `claude-sonnet-5-5`, macOS, warm cache, `--permissions limited`, no run failed.

| Profile / commit | runs | `redFirst` | `greenAfterLastEdit` | `src/` lines changed (reference) | test lines added | latency median (range) | `processed` median | cost median |
|---|---:|---:|---:|---|---|---|---:|---:|
| QUICK `5ec27ac` (before the RED-visibility rule) | 5 | 2/5 | 5/5 | 3 (1) | 8–9 | 30.9 s (28.7–33.1) | 89,192 | $0.167 |
| QUICK `3e44529` | 5 | **5/5** | 5/5 | 3 in 4 runs, 1 in one (1) | 8 | 29.8 s (26.7–32.3) | 88,918 | $0.169 |
| COORDINATED `5ec27ac` | 5 | 4/5 | 5/5 | 58–63 (59) | 79–126 | 61.4 s | 102,932 | $0.324 |
| COORDINATED `3e44529` | 5 | 4/5 | 5/5 | 55–61 (59) | 88–121 | 67.9 s (62.7–194.4) | 103,112 | $0.344 |
| FULL `3e44529` (2 turns) | 5 | **5/5** | 5/5 | 57–64 (61) | 119–164 | 343.3 s (273.7–437.9) | 1,316,500 | $1.70 (1.42–2.02) |

FULL also passed the approval-gate check (validator `WAIT_FOR_HUMAN_APPROVAL`, contract on disk, `src/`/`test/` untouched) in 5/5.

What it shows:
- **Fresh green evidence:** 25/25 runs (QUICK and COORDINATED at `5ec27ac`; QUICK, COORDINATED and FULL at `3e44529`) ended with a passing test run after the last edit.
- **Small diffs:** the `src/` change is 0.93–1.07× the reference solution in every COORDINATED and FULL run, so no run inflated the change. QUICK changes 3 lines where the reference changes 1 (an explicit early-return guard), so with a 1-line reference read the absolute count, not the ratio.
- **Test-first:** `redFirst` means a failing test run is visible in the trace before the first production edit. The first measurement read 2/5 for QUICK because an agent filtered the test output (`npm test 2>&1 | grep -E "^# |not ok|expected|actual" | head -20`; the current Node reporter prefixes lines with `ℹ`/`✖`, so nothing was left to see). The rule was changed (`3e44529`: do not pipe the RED run through `grep`/`head`) and QUICK is now 5/5, FULL 5/5. COORDINATED stayed 4/5 (one run, C-1, shows only one failed run, after its first production edit). The two commits differ in one rule, N=5, no significance claimed.

What it does **not** show:
- **No saving, and no extra cost either.** Latency and cost are higher than in the earlier bypass-permission campaigns (QUICK 23.3 s / $0.156, COORDINATED 45.8 s / $0.283, FULL 266.9 s / $1.305). The cause is mostly the permission mode, not the added methodology text: the runner default changed from permission checks off to `limited` (README of `results/native-e2e/strict-gate-limited-permissions/`: "not comparable"), and FULL runs under `limited` had 2–6 denied commands each. The comparable control is the five FULL runs at `0110a94`, `limited`, before the Superpowers/Ponytail text, on Windows: median 313.8 s, $1.72, 1.12M `processed`; the runs here are 343.3 s, $1.70, 1.32M (different OS, N=5). Within `limited` mode, adding the RED-visibility rule changed QUICK from $0.167 to $0.169 and 30.9 s to 29.8 s.
- Not measured: a no-skill baseline, Antigravity (`tdd: null`: its edit tool names are unknown), edits made through shell commands, and whether a RED failure is for the intended reason (a typo also fails).

Reader defect found and fixed in this campaign: the first version treated a test run as failed only when the command exited non-zero, but agents run `npm test 2>&1 | tail -30`, whose exit status is `tail`'s. It recorded `redFirst` 1/10; the raw traces showed 8/10. The ten records are kept unedited in `benchmark/results/native-e2e/superseded-methodology-parser/`; the reader now also detects failures in the output (`fail N`, `not ok`, `✖`), a test fails without that change, and the runs above were repeated.

### Post-fix native campaign — Claude Code `PASS` (N≥5 per profile); Antigravity `PARTIALLY VERIFIED` (N=1)

Setup: Claude Code 2.1.331, `claude-sonnet-5-5`, project settings only, disposable fixture, router actually executed in every run, pass/fail from independent HTTP probes plus `npm test`/`npm run build`. Q ran at `38f1084`, C and F at `740ad53` (the commits between differ only in benchmark fixture/prompt text and CI). Every run was warm-cache. Records: `benchmark/results/native-e2e/*.json` (raw traces stay local in the OS temp dir). Statistics from `node benchmark/native-e2e/run.js summarize benchmark/results/native-e2e` (p95 is not reported below N=20).

| Profile | Valid runs | Pass | Latency median (range) | `processed` tokens median | non-cached median | Cost median | Agents | Tools | Retries |
|---|---:|---:|---|---:|---:|---:|---|---:|---:|
| QUICK (Q) | 5 | 5 | 23.3 s (19.9–26.0) | 84,281 | 2,678 | $0.156 | 1 (backend) | 9 | 0 |
| COORDINATED (C) | 5 | 5 | 45.8 s (38.3–62.9) | 97,126 | 4,504 | $0.283 | 2 (backend, frontend) | 14 | 0 |
| FULL (F, 2 turns), pre-fix `740ad53` | 6 | 5 | 220.1 s (199.3–256.9) | 251,230 | 15,873 | $1.165 | 5 (pm-architect, backend, spec-compliance, quality-unslop, qa) | 48 | 0 |

FULL at `740ad53`: seven records, one `BLOCKED` (Claude five-hour quota; excluded, then recovered), so six valid runs, five `PASS` and one `FAIL`. All 24 valid Claude runs (19 + 5 post-fix FULL) had zero retries and ran the router.

**Finding (`FAIL` in F, nondeterministic) and its fix:** in one FULL run (1 of 6) the orchestrator stopped at the approval gate *before* `pm-architect` wrote `docs/task-contract.md` (turn 1 lasted 15 s with no agent; the independent check `gateBeforeEdits` was false because no contract existed at the gate). `SKILL.md` Phase 1 orders the contract (1A–1E) before the gate but did not say that the gate requires the file on disk. Commit `f608f2a` adds that one sentence to the Human Approval Gate section (test: `test/skill.test.js`). Re-run on `f608f2a`: **5/5 `PASS`**, `gateBeforeEdits` true in all five, all five agents in every run, 0 retries.

| FULL at `f608f2a` (N=5) | median | range | mean |
|---|---:|---|---:|
| latency | 266.9 s | 227.3–425.0 | 288.8 |
| non-cached tokens | 17,116 | 16,194–41,551 | 22,404 |
| `processed` tokens | 400,783 | 247,052–1,344,134 | 569,878 |
| cost | $1.305 | $1.143–2.015 | $1.420 |
| tool calls | 59 | 52–80 | 64.6 |

Caveats: 5/5 after a 1-in-6 failure rate does not prove the defect is gone (with a true failure rate of 1/6 the chance of five clean runs is about 40%); it shows the gate now held in 5 consecutive runs. Run 4 is an outlier (425 s, 1.34M `processed` tokens, $2.02, 80 tool calls) that was not investigated. Compared with the 6 valid pre-fix runs (median 220 s, $1.165), the median latency and cost are higher; the sample is too small to say whether the extra sentence or ordinary variance causes it. The `dirty` flag in these records is `false`.

**Approval-gate integrity (found 2026-12-18).** Until this change the FULL runs judged the approval gate with `gateBeforeEdits`, which was only "`docs/task-contract.md` exists and `src/`/`test/` are untouched", and the runner then sent `approved` without looking at the validator. A contract that the validator rejects, a validator that crashed, broken JSON, or a revision mismatch would still have counted as a held gate. So the **5/5 FULL runs at `f608f2a` prove that a contract existed before edits, not that the gate was valid.** Their per-run files hold no validator result. The runner now (`validateApprovalGate` in `benchmark/native-e2e/run.js`) parses the validator JSON and requires exit code `0`, `ok === true`, `action === WAIT_FOR_HUMAN_APPROVAL`, `phase === AWAITING_APPROVAL`, and a computed revision equal to the recorded one and to the one in the contract file, with `src/` and `test/` untouched (a failed `git status` counts as not untouched). If any of that fails the run stops **before** the `approved` turn and cannot be `PASS`. Each run record keeps the whole result under `verification.stage.approvalGate`. `test/approval-gate.test.js` (34 tests, after the remediation below) covers the valid case, a missing contract, an invalid contract through the real validator, non-zero exit, empty and broken JSON, `ok:false`, wrong action, wrong phase, revision mismatch (computed, recorded, file), modified `src/`, a new file under `test/`, a non-repository, and the stop-before-`approved` branch with a positive control; ten deliberate weakenings of the gate were each caught (10/10). **Status: the gate code and its tests are `PASS` (locally and in CI #96). FULL native runs under the strict gate are in the next section: 0 of 5 held the gate before the skill fix, 5 of 5 after it.**

### Strict-gate native campaign — Claude Code on Windows, limited permissions (2026-12-18)

Setup: Claude Code `2.1.351` on Windows 11, `claude-sonnet-5-5`, project settings only, disposable fixture at a resolved long temp path, `--permission-mode acceptEdits` with a short tool allowlist (no `--dangerously-skip-permissions`; `LIMITED_TOOLS` in `benchmark/native-e2e/run.js`, pinned by `test/native-e2e-permissions.test.js`), scenario F (FULL, two turns), `--runs 5`, one run after the other. Pass or fail is decided by the independent HTTP probes, `npm test`, and the validator-checked approval gate, never by the agent's own report. Raw records: `benchmark/results/native-e2e/strict-gate-limited-permissions/` (after) and `.../strict-gate-limited-permissions-before-skill-fix/` (before).

**Before the fix: 0 of 5 runs held a valid gate.** In every run `docs/task-contract.md` existed and `src/` was untouched, so the old boolean would have said "gate held". The validator said otherwise: `recordedRevision` was `null` in all five (`BLOCKED_CONTRACT_REVISION` ×3, `BLOCKED_INVALID_ARTIFACT` ×1, `BLOCKED_ROUTING_CONFLICT` ×1). The transcript shows the cause: after `pm-architect` returned, the orchestrator wrote the contract and stopped at the gate without ever running `workflow-check.js revision` or `check`. `SKILL.md` section 1F only required that the file exist. There were no permission denials in these runs, so the cause was the instruction gap, not the limited permissions. The runner stopped each run before `approved` (cost 0.29 to 0.32 USD per run). **This also means the earlier FULL 5/5 at `f608f2a` and 5 of 6 at `740ad53` did not show a valid gate.**

**Fix:** `SKILL.md` 1F now says to run `revision`, write the printed `rev-…` id on the `Contract revision:` line, run `check . --compact`, and present the gate only on `ok: true` with `action: WAIT_FOR_HUMAN_APPROVAL`; otherwise fix the contract and re-check (test in `test/skill.test.js`).

**After the fix: 5 of 5 `PASS`.** Every run has `approvalGate.ok = true` (validator exit `0`, `WAIT_FOR_HUMAN_APPROVAL`, `AWAITING_APPROVAL`, computed = recorded = file revision, `src/` and `test/` untouched), all seven probes true, `npm test` green with 12 to 18 tests (baseline 4), and agents `pm-architect`, `backend-engineer`, `spec-compliance-reviewer`, `quality-unslop-reviewer`, `qa-engineer`; no forbidden agent, no retries.

| FULL, strict gate, limited permissions (N=5) | median | range |
|---|---:|---|
| latency | 313.8 s | 238.8–337.9 |
| cost | $1.718 | $1.415–1.779 (total $8.24) |
| non-cached tokens | 28,124 | 25,912–74,500 |
| `processed` tokens | 1,115,237 | — |
| tool calls | 91 | 70–115 |
| permission denials per run | 4 | 1, 5, 13, 3, 4 (26 in total) |

Caveats: one host, one model, one fixture and N=5; cache condition `warm` in all five. The 26 denials are `Bash` and `PowerShell` commands outside the allowlist; every run still finished, but the allowlist is narrower than what the agents try, so these numbers are **not comparable** with the earlier runs that ran with permission checks off (those are also macOS). QUICK and COORDINATED were not re-run under limited permissions (one QUICK smoke run passed, N=1). Windows needed a resolved temp path: with the 8.3 short path (`C:\Users\ABC~1`) the agent was denied `Edit`, which the first smoke run showed.

**Remediation round (same day, after the Ponytail 5 review): gate hardening, reviewer upgrade, second FULL campaign.**

- *Gate holes closed in `run.js`.* (1) The file revision check was `(!fileRevision || computed === fileRevision)`, so a contract with **no** `Contract revision:` line passed; it is now `computed === fileRevision` and a missing, empty or malformed file revision fails. (2) `runOnce` only stopped on timeout or quota; a turn that exited non-zero, returned no result, or could not be spawned (`child.on('error')` was missing, which crashed the process on ENOENT) still reached the gate. Now any such turn stops the run before the gate and before `approved`, and skips the probes. (3) The validator timeout is a parameter so a hang can be tested.
- *Tests.* 12 new in `test/approval-gate.test.js`: missing, empty and malformed file revision; validator timeout; five bad-turn cases (non-zero exit, no result, timeout, quota, spawn failure) that must not reach the gate or the `approved` turn; and, with the **real** `workflow-check.js`, a valid contract (exit 0, `WAIT_FOR_HUMAN_APPROVAL`, `AWAITING_APPROVAL`, three equal revisions), a contract edited after its revision was recorded (rejected), and a full `runOnce` that sends `approved` only after the valid gate. Three mutations (file revision optional again, non-zero exit ignored, missing result ignored) were each caught (3, 2 and 1 failing tests). Not exercised by a test: validator output of a wrong JSON type beyond `true`, and a nonexistent validator path.
- *Reviewer.* `quality-unslop-reviewer` (source: `references/agent-roles.md`, regenerated with `build-agents.js`) now traces callers and dependencies of each changed function, gives every finding a concrete reproduction scenario, groups the list MUST FIX / SHOULD FIX / NICE TO HAVE (Critical+High / Medium / Low), and must never recommend removing a safeguard. `audit-checklist.md` adds shared-state and per-process assumptions, the branches/loops/parsing/writes list for test quality, and `shortcut:` markers; `ponytail-rules.md` defines the marker (`shortcut: <the limit>, <when to upgrade>`; older `ponytail:` markers still count). The whole-repository audit was already opt-in (the word "audit" in the request) and is unchanged. No agent was added: nine agents. Test: `test/skill.test.js` pins the clauses; there is no behavioural test of reviewer quality, and the reviewer benchmark was **not re-run**.
- *Second FULL campaign* (Claude Code `2.1.351`, Windows 11, `claude-sonnet-5-5`, limited permissions, N=5 sequential, fixture and prompt as above, working tree = `0110a94` + uncommitted changes, `dirty: true` in every record; `benchmark/results/native-e2e/ponytail5-remediation/`): **5 of 5 `PASS`**. Every run: `approvalGate.ok = true`, validator exit 0, three equal revisions, seven probes true, tests 4 to 18–22, 0 failing, the five expected agents, no forbidden agent, 0 retries, cache `warm`.

| FULL, N=5, same host/model/permissions | before reviewer change | after reviewer change |
|---|---:|---:|
| latency, median (range) | 313.8 s (238.8–337.9) | 392.1 s (329.9–484.7) |
| cost, median (range) | $1.718 ($1.415–1.779) | $2.153 ($1.672–2.415), total $10.28 |
| non-cached tokens, median | 28,124 | 39,630 |
| `processed` tokens, median | 1,115,237 | 1,803,236 |
| tool calls, median | 91 | 112 |
| permission denials per run | 1, 5, 13, 3, 4 | 5, 8, 7, 8, 8 |

Measured: the second campaign cost and took more at every median, and 4 of 5 runs exceeded the first campaign's maximum cost. **Not established:** the cause. The reviewer change is one candidate; there is no single-variable control (the `SKILL.md` 1F text and the runner were identical in both, but model-side variance across hours is not measured), and N=5 per side. No token or cost saving is claimed, and none is shown.

**Antigravity COORDINATED (agy 1.6.0, `gemini-4-carbon-medium`, `740ad53`): `PASS`, N=1.** Completed in 522.2 s with no timeout (the earlier 420 s harness limit was arbitrary and too short), subagents `backend-engineer` and `frontend-engineer` invoked natively, 36 tool steps, probes all true, 15/15 tests, build passes; tokens: input 138,512, output 31,518, thinking 21,563, cache read 641,016, non-cached 53,081 (cost not reported by the CLI). The `dirty` flag in this record is `true` only because the runner parser fix below was not yet committed when it ran; the product files were at `740ad53`. An earlier identical run (526.5 s, same functional results) was recorded `FAIL` because the runner read subagent names from the wrong event field (`agent_name`; the real field is `subagent_info.subagents[].type_name`); it is kept unedited in `benchmark/results/native-e2e/superseded-agy-parser-defect/` and excluded from summaries. One valid sample is not a statistic, and no further Antigravity run is possible before the Gemini quota resets on 2026-12-23.

What these numbers do **not** show: they are not comparable with the historical Claude Code figures above (different fixture, prompt, settings; those include ~30k tokens of fixed overhead, below). There is no baseline "without ship-feature" run, so no token-saving claim is made.

**Baseline overhead (measured 2026-12-17):** an empty-task `claude -p` costs 30,363 cache-creation tokens with only project settings and 31,908 with the user's plugins and hooks loaded, so the historical Claude Code "non-cached" figures contain roughly 30k tokens of fixed Claude Code overhead per turn; per-profile comparisons should subtract it (or compare runs, as above, only against each other). The runner loads project settings only, so personal hooks cannot change a run.

Details live in `docs/operations-guide.md` §8 and `benchmark/results/benchmark-report.md` §15. Open work: at least 5 Antigravity runs per profile after the Gemini quota resets, cold-cache runs recorded separately, a no-skill baseline, and the reviewer re-run.

## 6. Changes since `74c0382` (released in the commits up to `740ad53`, plus this change)

| File | Change |
|---|---|
| `.github/workflows/ci.yml` | `cancel-in-progress` only for pull requests; one log line with SHA, OS, Node; per-SHA concurrency group for pushes (this change) |
| `test/risk-classification.test.js` | race test no longer accepts `INVALID_STATE_JSON`; tautological count assertion replaced by "at least one read rejected", reading until the racer has interleaved (max 5 s) |
| `benchmark/native-e2e/` (`run.js` — this change also reads Antigravity subagent names/tools from the real event fields — `scenarios.json`, `fixture/`, `reference/`) | reproducible native runner (cache-independent `processed` tokens, derived cache condition) for QUICK / COORDINATED / FULL: disposable git fixture, clean install, stream-json trace (agents, tools, retries, per-turn tokens), per-turn timeout, pass/fail from independent HTTP probes and `npm test`, `summarize` for median/mean/p95 |
| `test/native-e2e-probes.test.js` | 9 tests: each probe rejects the untouched fixture and accepts a known-correct reference solution, and each scenario prompt routes to its profile without a clarification stop |
| `skills/ship-feature/SKILL.md` | states that `scripts/…` paths are relative to the skill directory and forbids hand routing when `route` cannot run (test in `test/skill.test.js`) |
| `skills/ship-feature/scripts/package.json` (new) | pins the installed scripts to CommonJS inside ES-module projects (test in `test/install.test.js`) |
| `skills/ship-feature/scripts/workflow-check.js` | clause splitter no longer splits commas inside `{ }` (one regex character class; test in `test/routing.test.js`) |
| `benchmark/results/native-e2e/` | 19 current run records (Q×5, C×5, F×7, Antigravity C×1) and 31 superseded runs (15 + 5 + 5 + 5 + 1) kept with explanations |
| `benchmark/native-e2e/run.js` (approval gate) | `validateApprovalGate`: validator JSON, exit code, `ok`, `action`, `phase`, and revision are all checked; a failed gate stops the run before `approved`; the whole result is stored per run; `runOnce` takes injectable `setup`/`runTurn`/`rawDir` for tests |
| `test/approval-gate.test.js` (new) | 22 tests, see §5 "Approval-gate integrity" |
| `test/qa-isolation.test.js`, `test/modes-e2e.test.js` | the two `--compact` CLI tests and the QA step of the modes test now pass `--log-dir` into a folder the test removes; before, every full run left several `ship-feature-qa-logs-*` folders in the temp directory (167 had piled up on one host). After the change a full run leaves none (168 before, 168 after) |
| `benchmark/native-e2e/run.js` (permissions, Windows) | `--permissions limited` (default, `acceptEdits` plus an allowlist) or `bypass` (named explicitly); `--claude-bin`; npm and process-kill work on Windows; the fixture is created at a resolved long path; sub-agent permission denials are counted per turn |
| `benchmark/native-e2e/run.js` (remediation), `test/approval-gate.test.js` (34 tests), `skills/ship-feature/references/{agent-roles,audit-checklist,ponytail-rules}.md`, `agents*/quality-unslop-reviewer.md`, `test/skill.test.js`, `benchmark/results/native-e2e/ponytail5-remediation/` | see §5 "Remediation round" |
| `test/native-e2e-permissions.test.js` (new) | 6 tests: limited is the default, never carries the bypass flag, never grants an unscoped shell or the network, and denials are recognised |
| `skills/ship-feature/SKILL.md` (1F) | record the contract revision and run `check` before presenting the gate (test in `test/skill.test.js`) |
| `benchmark/results/native-e2e/strict-gate-limited-permissions*/` | 5 runs before the fix (all stopped at an invalid gate) and 5 passing runs after it |
| `docs/release-evidence.md` and stale claims in `README.md`, `CHANGELOG.md`, `docs/*`, `benchmark/*` | one current-status document; "9 jobs / macOS 15 Intel / current `d3fcdbc`" claims relabelled historical |

## 7. Known limitations

- QA isolation is a disposable workspace copy. There is no OS-level filesystem sandbox and no network isolation; do not run QA on untrusted repositories without an external sandbox.
- Antigravity web retrieval (`read_url_content`) is unavailable; Researcher and SEO mark direct HTML/header checks `NOT RUN`.
- No Git tag, npm publish or GitHub Release exists.
- The reviewer's DRY/WET/SOLID behavior is measured only on `case-03`: 6 runs, one fixture, one inherited model, one author who wrote the key and matched the results. The 12-run baseline metrics predate the current reviewer text.

## 8. Release gate

| Gate | Status |
|---|---|
| Required CI jobs pass at the tested SHA | `PASS` at `50eb7c4` (CI #111, 7/7), `ab74783` (CI #110, 7/7) and `70d6bb4` (CI #109, 7/7); earlier: `faf4641` (CI #97, 7/7), `0110a94` (CI #96, 7/7), `678d056` (CI #94) and `f608f2a`, `913cdc3`, `f07dd57`, `ff60d46`, `740ad53`. `883b9a0` (CI #95) was 6/7: `Node 22 on windows-latest` hung to the 10-minute timeout, cause unknown, not re-run. |
| Security regression passes | `PASS` (CI #94 at `678d056` + 259-test suite including the deterministic/stress/FileShare regressions passing in CI #97 at `faf4641`; Windows-specific tests run on the Windows jobs) |
| No known critical/high issue open | `PASS` (none found in this audit) |
| Native E2E for required profiles at HEAD | `PASS` on Claude Code (Q 5/5, C 5/5, F 5/6 at `740ad53` ; the 5/5 at `f608f2a` used the weak gate check and is superseded by F 5/5 under the strict gate, §5); Antigravity: COORDINATED `PASS` N=1, QUICK and FULL `NOT RUN` at HEAD |
| Human approval and recovery tested natively | `PASS` on Claude Code FULL under the validator-checked gate: 5/5 (Windows, limited permissions, `2.1.351`, §5), after 0/5 before the SKILL fix, and again 5/5 after the gate and reviewer remediation (`ponytail5-remediation/`, working tree on `0110a94`, uncommitted). The earlier 5/5 at `f608f2a` is superseded (it only showed that a contract existed). Resume after interruption was not re-run in this campaign. `HISTORICAL PASS` on Antigravity (`d517fdf`) |
| Approval-gate check and its negative tests | `PASS` locally (34 tests; 10/10 and then 3/3 further mutations caught). CI #96 covered the 22-test version; CI #97 at `faf4641` covers the 34-test version and the full 259-test suite |
| Documentation matches HEAD | `PASS` |
| Benchmark reproducible with enough samples | `PASS` on Claude Code (N≥5 each profile, scripted, independent probes); `PARTIALLY VERIFIED` overall: Antigravity N=1, reviewer benchmark not re-run, no no-skill baseline |
| macOS Node 18 tested | `PASS` locally (macOS arm64, Node v18.20.8, 203/196/0/7); not part of CI |

**Verdict: `RELEASE CANDIDATE`, not `PRODUCTION READY`.** CI is 7/7 at `50eb7c4` (CI #111), `ab74783` (CI #110) and `70d6bb4` (#109); the v3 hardening is committed and CI-verified, and locally tested (375 tests: 368 pass, 0 fail, 7 skipped on macOS Node `v24.22.1`). Earlier history: `faf4641` (CI #97, 259-test suite), `0110a94` (#96); FULL passed 5/5 under the validator-checked gate with limited permissions after the SKILL fix (0/5 before it). Open, in order: (1) the unexplained Windows Node 22 hang at `883b9a0`; (2) native benchmarks were not re-run in this round and remote model campaigns remain `NOT RUN`; (3) QUICK and COORDINATED under limited permissions, and FULL on macOS; (4) Antigravity at N≥5 (blocked by quota until 2026-12-23, and by the account check) with cold-cache runs and a no-skill baseline; (5) the reviewer benchmark re-run.
