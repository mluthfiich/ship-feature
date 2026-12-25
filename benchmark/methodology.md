# Benchmark Methodology

This document defines the benchmark protocol, configuration mapping, status vocabulary, per-run record contract, and formulas for evaluating **Ship-Feature** against direct coding-agent execution across three scenarios.

The benchmark currently contains **historical exploratory attempts only**. For the pilot-first standalone C0–C3 protocol, the cells are **`NOT RUN`** and both runtime campaigns are **`BLOCKED`**: 0/12 standalone pilot cells have launched, blocked by real HTTP 429 quota limits on both runtimes (Antigravity's real `/ship-feature --mode lean` request at current head `d3fcdbc` returned `RESOURCE_EXHAUSTED` with zero usage; Claude Code returned weekly `usage_limit_reached`, reported reset `2026-12-17 07:00 Asia/Jakarta`) and by the absence of a standalone campaign runner. A separate 12/12-cell Antigravity in-session pilot is `VERIFIED` at 1 run/cell (`gemini-4-neon-medium`, human-approval wait `NOT AVAILABLE`) and is not counted as a standalone campaign. Deterministic CLI/context measurements, the historical 12-run Antigravity reviewer evaluation with its offline second-pass adjudication, and the historical isolated Phase 1A smoke are reported separately from live protocol runs. historical baseline `d3fcdbc` passed CI #58 (9/9 jobs, Windows Node 24: 157/157 tests, 0 skipped) with official validators executed (`claude plugin validate .` passed with warnings; `agy plugin validate --strict .` 1.5.32 passed).

---

## 1. Honesty and evidence rules

- Every number comes from an executed run, an executed deterministic measurement, or an explicit `null`/`NOT AVAILABLE`/`NOT RUN` marker.
- No metric is estimated, interpolated, or fabricated.
- A quota-stopped, timed-out, or interrupted run is **not** a completed treatment run and is never counted toward the protocol target.
- Byte counts are UTF-8 output sizes, **not** model tokens. No byte-to-token conversion is used.
- Runtime token totals are reported in each runtime's own schema and are **never pooled across runtimes**.
- Historical blind quality scores on the legacy 0–10 scale are preserved verbatim and are **not** rescaled or re-scored to the current 0–5 rubric.
- Reviewer finding metrics (precision, recall, severity accuracy) are tracked separately from implementation quality scoring; see [`reviewer-ground-truth/evaluation-status.json`](reviewer-ground-truth/evaluation-status.json).

---

## 2. Controlled configurations (C0–C3)

| Config | Name | Description | Mandatory safeguards |
|---|---|---|---|
| **C0** | Direct | Coding agent executed directly without the Ship-Feature plugin, skill, or agent profiles. | Standard direct coding and testing only. |
| **C1** | Lean | Ship-Feature with `--mode lean`. | Approval gate, two independent reviewers, mandatory isolated QA, ownership checks, fail-closed validation. |
| **C2** | Standard | Ship-Feature with `--mode standard` (default). | Same as C1. |
| **C3** | Full | Ship-Feature with `--mode full`. | Same as C1. |

Modes adjust discovery, research, reporting, and verification depth only. They never remove the approval gate, either reviewer, QA, ownership checks, or the evidence bar.

### 2.1 Legacy terminology mapping

Historical records and older prose used `A`, `B1`, `B2`, `B3`, and `B-baseline`. Normalized run records map them as follows:

| Historical label | Normalized configuration | Notes |
|---|---|---|
| `A` | **C0** | Direct coding agent. |
| `B1` | **C1** | Post-audit Ship-Feature Lean. |
| `B2` | **C2** | Post-audit Ship-Feature Standard. |
| `B3` | **C3** | Post-audit Ship-Feature Full. |
| `B-baseline` (`b141525`) | **LEGACY-B-BASELINE** | Pre-improvement Ship-Feature at `b141525970a90764548beefc05498b8a316011f6`. Explicitly **not** a C0–C3 configuration and excluded from treatment mapping. |

Each normalized run keeps `legacy_configuration` (for example `B1 Lean` or `B-baseline (Lean)`) and `legacy_mode` for traceability. Historical `LEGACY-B-BASELINE` attempts are excluded from C1–C3 treatment comparisons.

---

## 3. Protocol: pilot-first 12 cells, then 36 runs per runtime campaign

A **runtime campaign** fixes one runtime, CLI version, model, and permission configuration.

1. **Cells.** Each campaign has **12 cells** = 4 configurations (C0, C1, C2, C3) × 3 scenarios (greenfield, brownfield, bugfix).
2. **Pilot first.** Run **one pilot attempt in all 12 cells** before scaling any cell. A pilot cell is complete only when the attempt finishes with recorded telemetry and a verified artifact/run outcome.
3. **Scale to target.** After the 12-cell pilot, scale each cell to **3 valid completed runs**, for **36 valid runs per campaign** (12 cells × 3).
4. **Separate runtime campaigns.** Repeat the 12-cell pilot and 36-run target separately for each runtime/model campaign. Token totals, wall time, and quality deltas are never pooled across runtimes.
5. **Validity.** A run counts toward the pilot or target only if it was attempted under the protocol with a pinned runtime/model, fresh fixture, identical task prompt, recorded telemetry, and a verified completion/blocker outcome. `BLOCKED`, `FAILED`, `NOT RUN`, or partial attempts do not count toward the 36-run target.
6. **Status tracking.** Cell and campaign status lives in [`results/protocol-status.json`](results/protocol-status.json). Currently there are two standalone campaigns (`claude-code`, `antigravity-cli`), 24 cells total, all cells `NOT RUN` and both campaigns `BLOCKED`, with 0/12 standalone pilots and 0/36 valid target runs per campaign. The separate in-session Antigravity pilot is recorded in [`results/c0-c3-antigravity-pilot.json`](results/c0-c3-antigravity-pilot.json) (`VERIFIED` separately, 12/12 cells, 1 run/cell, `gemini-4-neon-medium`) and does not count toward the standalone campaign target.

The three scenarios are defined in [`scenarios/greenfield.md`](scenarios/greenfield.md), [`scenarios/brownfield.md`](scenarios/brownfield.md), and [`scenarios/bug-fixing.md`](scenarios/bug-fixing.md).

---

## 4. Fairness controls

- **Identical runtime/model per campaign:** all configurations in one campaign use the same runtime CLI version, model identifier, permission mode, and output format.
- **Identical early-session context:** same repository snapshot and instructions, identical task specification string. C1–C3 prepend only `/ship-feature --mode <mode>`.
- **Fresh fixture per run:** each attempt receives a freshly generated Git-initialized fixture with zero shared state and zero reused outputs.
- **No safeguard bypass:** Ship-Feature runs keep the human approval gate (`AWAITING_APPROVAL` → explicit `lanjut`/`continue`), both independent reviewers, mandatory isolated QA, and ownership checks in every mode.
- **No production edits during baseline capture:** historical C0 and legacy baseline fixtures were generated before production code edits.
- **Blind scoring:** implementation artifacts are anonymized (stripped of `.git`, `.agents/`, `docs/`, and labels) before scoring; the label mapping is hidden until scores are recorded.
- **Historical pinned runtimes (exploratory):**
  - **Claude Code 2.1.331**: `--model sonnet` (`claude-sonnet-5-5`), `--permission-mode bypassPermissions --output-format json`.
  - **Antigravity CLI 1.5.17**: `--model=gemini-4-carbon-medium --dangerously-skip-permissions --output-format=json`.

Historical runs predate the committed hardening (SF-D15–D21; `44bb97f`/`f5ae049`) and do not constitute a protocol campaign.

---

## 5. Status vocabulary and lifecycle mapping

### 5.1 Report status vocabulary

| Status | Meaning |
|---|---|
| `VERIFIED` | Executed and confirmed by direct evidence (command output, test result, telemetry, or artifact). |
| `PARTIALLY VERIFIED` | Some evidence exists, but the attempt or workflow did not finish; partial telemetry/artifact only. |
| `INFERRED` | A conclusion reasoned from indirect evidence; never used in place of a measured value. |
| `NOT RUN` | The cell, command, or evaluation was not launched. |
| `NOT AVAILABLE` | The value cannot be obtained from existing runs; it is left `null`, never zero or estimated. |
| `BLOCKED` | Execution was prevented by an external condition (quota, timeout, missing prerequisite). |
| `FAILED` | An executed check or run completed with a failure outcome. |

### 5.2 Workflow lifecycle statuses (unchanged)

Ship-Feature's own lifecycle vocabulary remains exactly: `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`, `BLOCKED`, `NOT_APPLICABLE`, `FAILED`, `INTERRUPTED`. It is mapped into report language without renaming the lifecycle states:

| Lifecycle status | Report interpretation |
|---|---|
| `NOT_STARTED` | `NOT RUN` |
| `IN_PROGRESS` | `PARTIALLY VERIFIED` (work outstanding) |
| `COMPLETED` | `VERIFIED` only when the required evidence validates; otherwise `PARTIALLY VERIFIED` |
| `BLOCKED` | `BLOCKED` |
| `NOT_APPLICABLE` | Excluded from evaluation with a documented reason; not a runtime verdict. Reviewers and QA cannot be `NOT_APPLICABLE`. |
| `FAILED` | `FAILED` |
| `INTERRUPTED` | `PARTIALLY VERIFIED` (interrupted; recovery required) |

`INFERRED` and `NOT AVAILABLE` are reporting-only statuses, never lifecycle states.

---

## 6. Per-run records and CSV contract

### 6.1 Per-run JSON

Every attempted benchmark run has one normalized JSON file at `benchmark/results/runs/<run_id>.json`. The required-field contract is [`results/run-schema.json`](results/run-schema.json). Required top-level fields on every record (values may be `null` or a status token when unavailable):

- Identity and mapping: `schema_version`, `protocol_version`, `run_id`, `configuration`, `legacy_configuration`, `legacy_mode`, `scenario`, `runtime`, `runtime_version`, `model`, `model_id`
- Outcome: `status`, `raw_status`, `attempted`, `workflow_applicable`, `workflow_completed`, `phases_completed`, `phases_not_completed`, `blocker`, `notes`
- Telemetry: `duration_seconds`, `duration_scope`, `timing`, `tokens` (with nested `status`, `runtime_schema`, `total_tokens`, `runtime_reported`, `comparable_across_runtimes: false`, `note`)
- Quality/scope: `tests`, `build`, `quality` (including `scale`, `weighted_score`, `artifact_only`, `rescaled_to_0_5: false`, `note`), `rework`, `scope`
- Traceability: `evidence` (source results file, JSON pointer, telemetry files, raw record id)

`protocol_cell` and `counts_toward_protocol_target` are also recorded; every historical exploratory record has `counts_toward_protocol_target: false`. See [`results/runs/README.md`](results/runs/README.md) for the current 13 exploratory records.

### 6.2 CSV rules

- [`results/comparison.csv`](results/comparison.csv) contains **one row per attempted benchmark run** (currently 13 historical exploratory runs), generated from the normalized per-run JSON files.
- Unlaunched `NOT RUN` cells are recorded in [`results/protocol-status.json`](results/protocol-status.json), the report matrix, and raw results — never as fabricated CSV rows.
- Missing values are written as `NOT AVAILABLE`; failure/blocker detail stays in the corresponding JSON record.

Raw historical source files [`results/baseline-results.json`](results/baseline-results.json) and [`results/post-improvement-results.json`](results/post-improvement-results.json) are preserved with their original measurements and updated metadata (`schema_version: 2`) describing protocol mapping and status scope.

---

## 7. Telemetry and formulas

### 7.1 Telemetry collected

- **Runtime wall time:** from CLI JSON telemetry (`duration_seconds` / `duration_ms`), plus per-agent ISO-8601 intervals from `workflow-check.js timing` where recorded. If the runtime does not expose per-phase splits, `duration_scope` states the partial scope and splits are `NOT AVAILABLE`.
- **Time accounting:** wall clock, active execution, planning, implementation, review, QA, human approval waiting, provider waiting, retry, and blocked time are recorded as separate fields under `time_accounting`; they are never inferred from one another. See §7.2.
- **Tokens:** runtime-reported fields only. Claude Code exposes input/output/cache-read/cache-creation usage including subagents, where `input_tokens` excludes cache reads and creation. Antigravity reports `total_tokens = input_tokens + output_tokens` plus cache-read and thinking counts; whether its input includes cache reads, and whether thinking is inside output, is **`UNVERIFIED`** (one native record has cache-read 641016 above input 138512, which an "included" reading cannot explain). See §7.5. Partial or quota-stopped usage is retained as raw telemetry but is never treated as a completed treatment total.
- **Quality and scope:** `npm test` pass/fail counts, build status, `git diff --stat`, untouched user-file checks, and rubric scoring (current 0–5 scale for new runs; legacy 0–10 scores preserved for historical runs).
- **Rework:** review/QA-driven rework loops or defect cycles for completed runs. Historical exploratory records have no completed review/QA cycle, so `rework.status` is `NOT AVAILABLE` with `value: null`.
- **Deterministic overhead:** exact UTF-8 stdout bytes and wall-clock milliseconds for shipped CLIs (`workflow-check.js`, `context-pack.js`, `qa-isolate.js`) and file sizes such as `SKILL.md`. These measure deterministic orchestration/context overhead only — not model tokens or end-to-end feature time.

### 7.2 Time accounting

Every attempted run may record an optional `time_accounting` object. Fields are independent measurements, not a decomposition inferred from the total. When the runtime exposes only total duration, `wall_clock_seconds` may be populated and every sub-field is `NOT AVAILABLE`; `wall_clock_seconds` must never be presented as active execution time.

| Field | Definition |
|---|---|
| `wall_clock_seconds` | Elapsed time from launch to terminal outcome, including all waits. This is the envelope. |
| `active_execution_seconds` | Time an agent/model is actively executing, as reported by runtime telemetry or agent intervals. Never estimated as wall clock minus waits. |
| `planning_seconds` | Phase 1 planning, research, and contract work, excluding provider waiting and retries. |
| `implementation_seconds` | Phase 2 implementation work, excluding review-driven rework, provider waiting, and retries. |
| `review_seconds` | Phase 3 reviewer execution, including both reviewers; excludes adjudication/rework and provider waiting. |
| `qa_seconds` | Phase 4 isolated QA execution, including the test command; excludes provider waiting and retries. |
| `human_approval_wait_seconds` | Time from an approval request until the human responds, including waiting through non-working hours. |
| `provider_wait_seconds` | Time spent waiting for provider capacity, rate limits, or quota availability, including explicit 429 backoff. |
| `retry_seconds` | Time spent re-executing the same phase/run after a transient or provider failure. Rework after a review finding is not a retry; record it as review-driven impl/review time or under `rework`. |
| `blocked_seconds` | Time during which no work could proceed because of a recorded blocker other than provider waiting. |
| `unattributed_seconds` | Wall-clock remainder not assigned to the fields above, reported rather than silently redistributed. |

Accounting rules:

1. **Non-overlap:** phase fields must not double-count the same second. Provider waiting and retry time are carved out of the phase in which they occurred.
2. **Envelope check:** when all fields are available, `wall_clock_seconds` should equal the sum of the non-overlapping fields plus `unattributed_seconds` within measurement tolerance; a mismatch is recorded, not hidden.
3. **No inference:** a missing split stays `null` with status `NOT AVAILABLE`; byte counts, token counts, or wall clock are not converted into phase durations.
4. **Human wait is not agent time:** approval waiting is reported separately and never counted as planning, implementation, review, or QA.
5. **Blocked runs:** a quota-stopped or interrupted run still records its measured wall clock and any real splits, but it is not a completed treatment run.

### 7.3 Formulas

- **Speed improvement (%)** = `((C0 duration - treatment duration) / C0 duration) * 100`. Negative means slower.
- **Token reduction (%)** = `((C0 tokens - treatment tokens) / C0 tokens) * 100`, computed only within the same runtime campaign and token schema.
- **Quality difference** = `treatment weighted score - C0 weighted score` on the same rubric scale (never subtract across 0–10 legacy and 0–5 current scales).
- **Rework reduction (%)** = `((C0 rework - treatment rework) / C0 rework) * 100`; `NOT AVAILABLE` when C0 rework is `0` or missing.

A formula is evaluated only when completed same-runtime paired runs exist (`workflow_completed: true`, full telemetry, verified artifact/QA/review completion). Otherwise its result is **`NOT AVAILABLE`**. No completed same-runtime direct-vs-treatment pair exists today.

### 7.4 Separating deterministic measurements from runtime results

Deterministic CLI measurements are exact and reproducible locally, but they do not substitute for a live model run. They are never combined with runtime token totals or used to claim end-to-end speed or quality effects.

### 7.5 Token field definitions and provenance

| Field | Meaning | Claude Code | Antigravity | Missing value |
|---|---|---|---|---|
| `input` | runtime-reported input tokens | integer | integer | `null` |
| `output` | runtime-reported output tokens | integer | integer | `null` |
| `cacheRead` / `cacheCreation` | cache tokens as reported | integer | `cacheRead` only | `null` |
| `thinking` | reported thinking tokens, never added to another field | not reported | integer | `null` |
| `nonCached` | `input + output + cacheCreation` | computed only if all parts are present | `null`, semantics `UNVERIFIED` | `null` |
| `processed` | `nonCached + cacheRead` | computed only if all parts are present | `null`, semantics `UNVERIFIED` | `null` |
| `runtimeEstimatedCostUsd` (v3; historical `costUsd` on old records) | CLI client-side runtime estimate, never a provider invoice; `providerInvoiceCostUsd` is always `null` | `result.total_cost_usd` reconciled with `sum(modelUsage[].costUSD)` within `1e-6 USD` | not reported (`NONE`/`UNVERIFIED`) | `null`, never `0` |

- A missing value stays `null`. It is never converted to `0`, and a total with a missing part is `null`, not a partial sum.
- Claude Code token fields come from the result event's `modelUsage` aggregate summed across every model (including small auxiliary calls) when present, falling back to the result's `usage` object otherwise. `modelUsage` reconciles with `total_cost_usd`, while `usage` on a result event covers only that event's own calls and its cache-creation field counts only the 1h bucket, so it undercounts runs with subagents. A runner version before this fix read the last result event's `usage`; the token fields of the three efficiency campaigns (pilot Q, C N=3, C N=10) were re-derived from their retained raw result streams with the fixed function and their summaries regenerated, without changing status, duration, cost, verification or patch fields. Warm-up token fields predate the fix and stay as recorded (excluded from totals).
- `workflow-check.js` token telemetry from agent reports is `provenance: agent-declared`, `verified: false`. A declared total that differs from input + output is a warning. Transcript extraction is `provenance: runtime-transcript`; its total is calculated from input + output, duplicate events are counted once, invalid numbers are reported and not summed, and an aggregate record mixed with per-turn records is rejected as overlapping. Cache semantics are `UNKNOWN` in both paths.
- Aggregation completeness: declared rows and transcript extraction report `completeness` (`COMPLETE`, `PARTIAL`, `NONE`) and `totalsComplete`. A total is `COMPLETE` only when every agent or turn reported input and output and nothing was rejected; otherwise the sum is a lower bound and must not be quoted as a total. Transcript events are identified by session, agent, type and id, a session scope can be given to exclude other sessions, and records without an id are counted in `unidentifiedRecords` because a repeated line cannot be told from a second turn.
- **Whole-tree accounting contract (v3, native Claude Code records):** each new record carries a top-level `accounting` object (each turn its own) plus `acceptance`. Observed blocks (`mainAgentUsage`, `subagentUsage`, `unallocatedUsage`) carry per-field `fieldProvenance` and only observed input/cache fields: `outputTokens`, `nonCached` and `processed` are always `null` because `assistant.message.usage.output_tokens` is a placeholder at `message_start`; `wholeTreeUsage` retains derived totals only when all four input/output/cache fields are complete. Whole-tree tokens are never formed by adding assistant events to the aggregate; assistant events are deduplicated by session + parent + message id comparing observed input/cache only (ignoring the output placeholder), with duplicate counts in `dedupe.assistantOutputPlaceholders`; identical `result` snapshots are collapsed. `agentAllocationStatus` is never `COMPLETE`: unallocated residual is derived only with an explicit `basis`, and absence of subagent events is never claimed as zero. `accountingStatus` `COMPLETE` requires whole-tree usage `COMPLETE`, cost `RECONCILED`, session identity `COMPLETE`, schema `VALID`, snapshot verification `VERIFIED`, and no untagged events; one incomplete snapshot stays `PARTIAL` valid fields, malformed snapshots/fields are `INVALID`, and failed cumulative snapshot verification is `UNKNOWN` with withheld totals/cost.
- **Cost contract (v3):** `accounting.cost` carries `runtimeEstimatedCostUsd`, `providerInvoiceCostUsd: null` (always null: no invoice), `runtimeEstimateConsistency` (`RECONCILED`/`MISMATCH`/`PARTIAL`/`NONE`/`INVALID`), `runtimeEstimateBasis`, `runtimeEstimateSource`, `costScope`, `currency`, and `reasons`. `result.total_cost_usd` and `sum(result.modelUsage[].costUSD)` must agree within `1e-6 USD` for `RECONCILED`; disagreement yields `MISMATCH` and withholds `runtimeEstimatedCostUsd` (accounting stays `PARTIAL`); malformed, negative or non-finite values yield `INVALID`; a single valid source or incomplete per-model costs yields `PARTIAL`; absent/withheld cost yields `NONE`. `perModelUsage` retains raw `costUSD`. New record totals/turns use `runtimeEstimatedCostUsd` and `providerInvoiceCostUsd: null` (no legacy `costUsd`), and `tokens()`/`tokensFromAccounting()` return these names with a v2 fallback. Claude Code documents `total_cost_usd`/`modelUsage[].costUSD` as client-side estimates that can differ from the actual bill; they are never presented as provider invoices.
- **Snapshot and cumulative resume verification:** distinct cumulative `result` snapshots are verified in order (`resultSnapshotVerification`: `status`, `snapshotCount`, `completeFields`, `sameSession`, `noDisappearingModels`, `monotonicTokens`, `monotonicCost`, `usedSnapshot`, `reasons`): same verified session, complete valid token/cost fields (including per-model `costUSD` and `total_cost_usd`), monotonic non-decreasing per-model and total tokens/cost, new models allowed, no disappearing model, no zero reset or scope change. The latest verified snapshot is used; otherwise whole-tree usage/cost stay withheld (`UNKNOWN`/`null`, `perModelUsage: null`, `usedSnapshot: false`). `dedupe` reports `conflictingResultSnapshots` (0 for verified cumulative snapshots) and `snapshotVerificationStatus`. Multi-turn/resumed records expose `verifyCumulativeResume(list, resumed)` as `resumeVerification` (`status`, `resumed`, `turnCount`, `minimumTurns: 2`, `aggregationAllowed`, `checks`, `failedChecks`, `reasons`): it checks the resumed signal, at least two valid turns, per-turn accounting/whole-tree/session/schema/cost completeness, same session, monotonic whole-tree tokens/cost, per-model sums matching the whole-tree aggregate and cost within `1e-6 USD`, no disappearing model, per-model monotonic tokens/cost, and combined observed input/cache within the final aggregate. A verified cumulative aggregate uses the final snapshot and v3-shaped per-turn incremental deltas (`incrementalTurnAccountings`); an unverified aggregate keeps its null shape with `resumeVerification`. Historical v2 accounting fields remain readable through normalization without rewriting raw records.
- **Acceptance policy (v3):** `benchmark/native-e2e/scenarios.json` declares per-scenario `acceptance` (`requiredChecks`, `reviewRequired`, `qaRequired`, `profileRules`, `basis`); v3 output fields are `policy`, `scenarioPass`, `scenarioAccepted`, `requiredChecks`, `reviewAccepted`, `reviewStatus`, `reviewRequired`, `qaAccepted`, `qaStatus`, `qaRequired`, `fullyAcceptedTask`, `fullyAcceptedTaskStatus` (`ACCEPTED`/`NOT_ACCEPTED`/`NOT_EVALUATED`), `policyValid`, `policyReasons`, `profileRules`, `basis`; legacy `acceptedTask`/`reviewPass`/`qaPass` are omitted on v3 output. Policy validation requires a recognized profile, non-empty unique string `requiredChecks`, boolean `reviewRequired`/`qaRequired`, and consistent optional `profileRules`: `FULL` requires `pm-architect`, `backend-engineer`, `spec-compliance-reviewer`, `quality-unslop-reviewer`, `qa-engineer`, an approval gate (`approvalAfterTurn` + `gateBeforeEdits`), and review/QA required; `COORDINATED` requires backend/frontend expectations and review/QA false; `QUICK` requires review/QA false. Independent reviewer/QA verdicts are always `null` with `NOT_EVALUATED`; `FULL` therefore reports `fullyAcceptedTask: false` / `NOT_EVALUATED` when the scenario is accepted, while `QUICK`/`COORDINATED` report `fullyAcceptedTask === scenarioAccepted`. Every scenario `basis` states that independent reviewer and QA verdicts are not evaluated by this harness (`NOT_EVALUATED`).
- **Summary cost scopes and compatibility (v3):** summary rows expose `totalAttemptsRuntimeEstimatedCostUsd` (all attempts; includes PASS/FAIL/BLOCKED/ERROR/TIMEOUT with known cost and is `null` if any attempt cost is unknown), `runtimeEstimatedCostPerScenarioAcceptedTaskUsd`, `runtimeEstimatedCostPerFullyAcceptedTaskUsd`, `runtimeEstimatedCostPerScenarioPassUsd`, and `runtimeEstimatedCostBasis`; legacy `costPerAcceptedTaskUsd`/`totalAttemptsCostUsd` are not emitted. `perPass` covers finished runs (PASS+FAIL only; BLOCKED/ERROR/TIMEOUT excluded from its numerator) divided by scenario passes and reports `finishedRuns` plus an explicit `basis`. `costCoverage` reports attempts/known/unknown/allKnown/knownCostSumUsd and `byStatus` for PASS/FAIL/BLOCKED/ERROR/TIMEOUT; `costSourceCounts` counts `accountingV3`/`accountingV2`/`legacy`/`total`. `summarize` accepts v3, v2 (`accounting.cost.providerReportedCost`, historical `acceptedTask` mapping with FULL `NOT_EVALUATED`) and legacy records (`totals.runtimeEstimatedCostUsd` preferred over `totals.costUsd`; status-aware legacy acceptance basis `treated as automated scenario pass` vs `not treated as a scenario pass`), without rewriting sources. Acceptance summary reports `scenarioPass`, `scenarioAccepted`, `fullyAcceptedTask`, `fullyAcceptedTaskStatuses`, `reviewAccepted`/`reviewEvaluated`, `qaAccepted`/`qaEvaluated`, and `basis`. Observed medians force `outputTokens`/`nonCached`/`processed` to `null` for main/subagent/unallocated blocks; `wholeTreeUsage` keeps output/derived fields and `perModel` keeps raw `costUSD`. Row cost median (`runtimeEstimatedCostUsd.median`) covers finished runs with known cost. Rework, review and QA overhead are not recorded per phase in native runs, so no overhead split exists. Direct-vs-skill comparisons exist on Claude Code only: `run.js --arm direct` sends the same scenario prompt without the skill. [`results/native-e2e-efficiency-pilot-20261219/`](results/native-e2e-efficiency-pilot-20261219/README.md) is the Q (QUICK) pilot, 3 PASS runs per arm, cache uncontrolled, descriptive only. [`results/native-e2e-efficiency-c-20261219/`](results/native-e2e-efficiency-c-20261219/README.md) adds `--warm` (a warm-up turn in the same directory before the measured turns, which controls the system-prompt and tool prefix only), final-result quality columns (acceptance probes, build, new tests, source diff against a reference) and 3 PASS runs per arm on C (COORDINATED): skill cost 2.6 to 3.0 times direct per pair, 11 to 26 new tests against 4 to 5, with all probes and builds passing in both arms. [`results/native-e2e-efficiency-n10-C-20261219/`](results/native-e2e-efficiency-n10-C-20261219/README.md) repeats C at 10 attempts per arm: direct 10/10 PASS; skill 8 PASS, 1 FAIL (a compound command was denied by limited permissions and the agent's self-paraphrased route prompt was flagged `AMBIGUOUS`, so it asked instead of editing; one PASS run hit the same path and recovered by rerunning the exact wording) and 1 BLOCKED (5-hour quota mid-run), leaving 8 both-PASS pairs. Across those pairs skill cost 2.50 to 3.06 times direct (median 2.67), latency 1.67 to 7.31 times (median 2.53), processed tokens 2.40 to 4.61 times; skill PASS runs wrote 12 to 23 new tests (direct 4 to 13) and passed all probes and builds. All of these are descriptive on one scenario, one model, one runtime, limited permissions and a dirty tree; they claim no saving and say nothing about quality beyond the harness checks, and review/QA/rework overhead remains unmeasured. The direct arm is limited to Claude Code scenarios without an approval turn (Q, C). A native run whose host failed before the model ran (non-zero exit, no usage, startup error such as Windows error 1455 on stderr) is recorded as `ERROR`: it is neither `PASS` nor `FAIL`, is left out of pass counts and per-pass cost, and is counted in the summary's `error` column. Records made before this status existed are not rewritten.
- **v4 context-pack hardening (local cache benchmark `PASS`; blind-review preparation `NOT RUN`):** `context-pack.js` cache schema 4 at that commit (5 since V5.9; `context-pack-v4`, generator digest, normalized input digest, full Markdown digest, miss reasons `CACHE_NOT_FOUND`/`INVALID_JSON`/`SCHEMA_MISMATCH`/`GENERATOR_MISMATCH`/`INPUT_MISMATCH`/`MARKDOWN_HASH_MISMATCH`/`ARTIFACT_STALE`/`CACHE_READ_ERROR`, unique temp + `rename` atomic writes, best-effort writes; stale artifacts skip persistence with `SKIPPED_ARTIFACT_STALE`). Reusable artifacts accept only kinds `research-report`, `ui-ux-spec`, `seo-spec` declared in `Artifacts:` (inline/multiple/bullets), resolve `docs/<kind>.md`, reject empty/traversal/separator/absolute/drive/UNC/control declarations, require lexical + realpath containment (internal symlinks allowed when realpath stays inside), mark omitted workspace `UNVERIFIED` (never reused), fail closed on malformed/duplicate/unsupported/security violations, and require `sha256:<6-64 hex>` for `COMPLETED`. Task graph validation fails closed with `TASK_GRAPH_INVALID` on malformed rows/segments/fields/owners/paths/ACs/deps, duplicates, unknown owners/dependencies, cycles with path, empty header, unknown requested task, or missing section 12 with `--task`; it runs whenever section 12 has task rows/header regardless of `--task`/compact, retains legacy section 12 without task rows, and ignores `Specialist dependencies:` blocks. Output adds `cacheEnabled`, `cacheHit`, `cacheMissReason`, `cacheSchemaVersion`, `generatorVersion`, `generatorDigest`, `inputDigest`, `markdownDigest`, `cacheWriteStatus`, `artifactStatus`, `artifacts`, `invalidArtifacts`, `unverifiedArtifacts`, `artifactDiagnostics`, and `adaptive.reusedArtifacts`/`staleArtifacts`. No context-cache token saving is claimed; the local benchmark measures wall-clock ms only.
- **v4 evidence-backed acceptance and cost provenance (local tests `PASS`; CI tracked in `docs/release-evidence.md`):** `run.js` validates structured `schemaVersion: 1` reviewer/QA evidence bound to task, contract revision/hash, candidate commit/patch, and artifact hashes; two mandatory reviewer roles (`spec-compliance-reviewer`, `quality-unslop-reviewer`), independent unique reviewer/run/session IDs, validated findings/dispositions, QA environment/isolation/commands/requiredChecks/testSummary/verdict. Absent = `NOT_EVALUATED`, explicit failure = `NOT_ACCEPTED`, stale binding = `STALE`, inconsistent/malformed = `INVALID`, external blocker = `BLOCKED`; FULL `fullyAcceptedTask` is `ACCEPTED` only when the scenario is accepted and mandatory clean review + QA evidence both PASS (historical records stay `NOT_EVALUATED`). Summary adds `costProvenance` (source wording, per-model `provider`/`costBasis`/`canonicalModel` counts, `UNKNOWN` counts, `modelsWithUnknown*`, `byModel`, `providerInvoiceAvailable: false`) and corrects historical v2 wording: `providerReportedCost` is a historical CLI runtime estimate from `result.total_cost_usd`, never a provider invoice (invoices `NOT AVAILABLE`). Any `provider`/`costBasis`/`canonicalModel` difference across result snapshots or resume snapshots (including `null` vs value) marks verification `INVALID`/`UNVERIFIED` and withholds totals (`null`).
- `results/local-cache-v4-20261220/`: local deterministic context-pack cache benchmark (`PASS` locally on macOS Node `v24.22.1`; 5 role scenarios × 25 iterations, warm median ms 0.171–0.254 vs uncached 0.151–0.250; both fail-closed probes `INVALID_JSON` and `ARTIFACT_STALE` PASS; 0 model calls, model tokens measured `false`, remote runs `NOT RUN`, no token-saving claim). See [`results/local-cache-v4-20261220/README.md`](results/local-cache-v4-20261220/README.md).
- **Historical N=10 cost-scope reconciliation (read-only):** the 20 N=10 raw records and `summary.json` remain historical v2 files and were not rewritten. From their unrounded `accounting.cost.providerReportedCost` (equal to `turns[0].tokens.costUsd` in every record), direct 10 attempts cost $1.2625579 (`summary.json` $1.2626; $0.1263 per pass); skill 10 attempts cost $3.1338644 (`summary.json` $3.1339), including PASS $2.7477631, FAIL $0.1051671 and BLOCKED $0.2809342. All-attempt cost per pass is therefore $3.1338644 / 8 = $0.3917, while finished PASS+FAIL cost per pass (`perPass`) is $2.8529302 / 8 = $0.3566. Both scopes are reported separately; v2 `providerReportedCost` is a historical CLI runtime estimate from `result.total_cost_usd`, never a provider invoice (provider invoice `NOT AVAILABLE`); no remote benchmark was re-run.
- Cache state is not fully controlled in any native campaign: the Q pilot has no warm-up, and `--warm` in the C campaigns controls only the system-prompt and tool prefix. Records carry `cache.experiment` (`warm` or `uncontrolled`) and the summary groups these states separately (warm groups are keyed with `cache:warm`). `cache.readShareOfProcessed` is an observation, and the earlier inferred warm/cold label was removed.
- The native E2E summary (`results/native-e2e/summary.json`, `schema_version: 2`) is grouped by runtime, model, scenario, source commit and cache state, with a dirty-tree flag. The earlier pooled summary is preserved as `summary-pooled-legacy.json` and is not used for claims. A comparison across two campaigns is an uncontrolled observation (different skill revisions, N=5, no quality delta), not evidence of a token saving or regression.

### 7.6 Evidence index (seven benchmark families)

| Family | Location | What it supports | Status |
|---|---|---|---|
| Local context-pack cache benchmark (v4) | `benchmark/local-cache/`, `results/local-cache-v4-20261220/` | deterministic cache miss/hit behavior, integrity probes (`INVALID_JSON`, `ARTIFACT_STALE`), artifact verification, local wall-clock medians; 0 model calls / 0 tokens measured | `PASS` locally (macOS Node `v24.22.1`; machine-specific timing); no token, model-cost, or quality claim; remote runs `NOT RUN` |
| Local cache benchmark (v5.5) | `benchmark/local-cache/`, `results/cache-execution-v55-20261220/` | multi-fixture (small/typical/large), schema v2, paired AB/BA experiments, p95/MAD, CLI wall-clock, signed-delta math, per-pair %, source identity, verdict `KEEP_OPT_IN`; fixture fixes (contract task names/ACs, artifact hashes, `FIXTURE_SCENARIOS` map, `generateReadme` per-fixture probes) | `PASS` locally (macOS Node `v24.22.1`; `NO_MATERIAL_DIFFERENCE`, machine-specific timing); no token or quality claim |
| Local cache benchmark (v5.6) | `benchmark/local-cache/`, `results/cache-execution-v56-20261220/` | same schema v2 harness as v5.5 plus opt-in profiling (`SHIP_FEATURE_PROFILE=1`, structured stderr JSON, stdout unchanged, no secrets/paths), working-tree dirty during measurement (`DIRTY_WORKTREE_RUN`), in-process vs CLI verdicts | `PASS` locally (macOS Node `v24.22.1`; in-process `NO_MATERIAL_DIFFERENCE`, CLI `REGRESSED` warm slower than uncached due to file-I/O overhead, overall `INCONCLUSIVE` per corrected aggregation; committed at `81e8666`); machine-specific timing; no token or quality claim |
| Local cache benchmark (v5.7) | `benchmark/local-cache/`, `results/cache-execution-v57-20261220/` | corrected verdict aggregation (all-INCONCLUSIVE never → NO_MATERIAL_DIFFERENCE), CLI workload equivalence with in-process (same `--workspace`, `--task`, `--ac`, `--compact`, `--max-bytes`, `--mode`), paired-statistics pair-mapping fix, strict CLI output validation (JSON parse, cacheHit===true, cacheWriteStatus, digest equality), per-fixture `cliMeasurements`, source provenance (HEAD, dirty state, runner SHA, generator SHA, fixture manifest SHA), generator digest skipped when cache disabled, profiling fast path when disabled | `PASS` locally (macOS Node `v24.22.1`; in-process `NO_MATERIAL_DIFFERENCE`, CLI `REGRESSED` warm ~14.5% slower than uncached across all fixtures, overall `INCONCLUSIVE`; DIRTY_WORKTREE_RUN during measurement); machine-specific timing; no token or quality claim; cache decision: DEPRECATE_AS_PERFORMANCE_OPTIMIZATION. Cause of the CLI regression and the ratio label are corrected in `docs/release-evidence.md` §8a |
| Local cache benchmark (v5.9) | `benchmark/local-cache/`, `results/cache-execution-v59-20261225/` | schema v3, cache schema 5, isolated comparator A/B, 900 CLI pairs over 3 fixtures x 5 roles, handoff bytes | `PASS` locally (one macOS arm64 host, Node 24): `NO_MATERIAL_DIFFERENCE` for all 15 roles; handoff bytes are not tokens; no saving claimed |
| Blind-review preparation (v4) | `benchmark/blind-review/` (`prepare.js`, `dataset/`, `private/mapping.json`, `preparation.json`, `score-template.json`) | deterministic anonymized dataset from all 20 historical N=10 C patches, private mapping, null score template, `--check` integrity; historical raw files untouched | **`NOT RUN`** (0 evaluator runs; `scores: null`; preparation check `PASS` locally; no quality claim) |
| Native E2E (Claude Code, `claude -p`, N=5 per cell; plus skill-vs-direct comparisons: Q pilot 3 per arm and C N=3 and N=10 per arm) | `results/native-e2e/`, `results/native-e2e-efficiency-pilot-20261219/`, `results/native-e2e-efficiency-c-20261219/`, `results/native-e2e-efficiency-n10-C-20261219/` | per-campaign pass/fail, latency, tokens, v3 cost scopes (`runtimeEstimatedCost*`, `perPass`, `costCoverage`, `costSourceCounts`, `runtimeEstimatedCostBasis`), acceptance policy; whole-tree accounting with per-field provenance, snapshot/resume verification (`N=10` historically v2, read through compatibility) | `PARTIALLY VERIFIED`: single runtime, limited permissions, dirty tree, warm prefix only (pilot uncontrolled), pilot/C legacy accounting, C N=10 raw v2 records and summary unchanged (finished `perPass` $0.3566 vs all-attempt $0.3917 per pass), reviewer/QA verdicts `NOT_EVALUATED`, agy accounting `UNVERIFIED`, remote reruns `NOT RUN` |
| TDD methodology (RED-first, fresh GREEN) | `results/native-e2e/summary.json` methodology columns | whether tests were seen failing first | per campaign; `5ec27ac` and `3e44529` are different rule revisions and must not be pooled |
| Standalone C0–C3 protocol | `results/protocol-status.json` | nothing yet | `BLOCKED`, 0/12 pilot cells (HTTP 429), cells `NOT RUN` |
| Deterministic tests and byte measurements | `test/`, `results/post-improvement-results.json` | contract and tooling behavior, bytes (not tokens) | `VERIFIED` for the commit named |
| Reviewer ground truth | `reviewer-ground-truth/` | reviewer precision, recall, severity on three small fixtures | `PARTIALLY VERIFIED`; adjudication single-adjudicator; see [`docs/reviewer-evaluation.md`](../docs/reviewer-evaluation.md) |

No token or cost saving is claimed anywhere in these families: no controlled before/after pair exists.

### 7.7 Handoff ROI experiment: inline pack, pack file, contract path — `NOT RUN`

What a handoff method saves end to end is not measured. The V5.9 record counts bytes on the orchestrator's output channel, which is neither tokens nor cost, and no recorded run built a pack. This experiment needs paid runs and the user's explicit approval; nothing starts it automatically.

- **Arms:** (A) contract path, no pack, which is today's default; (B) pack inline; (C) pack file through `--out-dir`. Without A, a win of C over B says nothing about the default workflow.
- **Held constant:** commit, scenario, contract text, runtime and version, model, permissions, machine. The task needs at least two parallel workers and a long contract, since packs are only meant for that case; the current scenario F is too small.
- **Order:** seeded and interleaved, one run of each arm per block, so cache warmth and service load do not follow one arm.
- **Repeats:** at least 5 per arm before comparing, all attempts reported, failed and blocked ones included. Report medians and spread; a difference inside the spread is `INCONCLUSIVE`.
- **Recorded per run:** end-to-end time without user wait; orchestrator and per-agent tokens (input, output, cache read, cache write); the CLI cost estimate, last cumulative turn only; `contextPacks` from `timing --runtime` (builds, inline, failed, output bytes, build time, identical rebuilds, unread, shared and repeatedly read files, and everything unknown or unverified); retries; PASS or FAIL of the scenario probes, review and QA.
- **Validity:** a run counts only if its arm was really used (`contextPacks` shows it with `status: AVAILABLE`; an unknown build or unverified read proves nothing) and the approval gate, both reviewers, security review and isolated QA all ran. A cheaper arm that fails more often has not saved anything.
- **Runtimes:** never pooled. On Antigravity only run duration and run totals can be compared (see the matrix in [`docs/operations-guide.md`](../docs/operations-guide.md)).

---

## 8. Quality rubric scale

- **Current rubric:** 0–5 anchored criteria with weights 25/20/15/15/15/10; see [`evaluation/quality-rubric.md`](evaluation/quality-rubric.md).
- **Historical scores:** legacy 0–10 scores from the seven historical blinded artifacts are preserved with `quality.scale: "legacy-0-10"` and `rescaled_to_0_5: false`. They are not silently converted to the new scale and are not re-scored.
- **Independent reviewer evaluation:** the ground-truth dataset under `benchmark/reviewer-ground-truth/` evaluates reviewer finding precision/recall/severity separately. Dataset, run-record integrity, and adjudication coverage are deterministic and `VERIFIED`; the historical native evaluation is `PARTIALLY VERIFIED` from twelve Antigravity CLI 1.5.31 runs (both reviewer roles × both cases × 3 runs/cell, `gemini-4-neon-high`: precision 81.8% `72/88`, recall 100% `72/72`, false-positive rate 18.2% `16/88`, exact severity 68.1% `49/72`, within-one severity 98.6% `71/72`, zero missed expected findings; one runtime/model, main-agent role variants, reconstructed prompts for runs 02/03, one adjudicator). The offline second-pass adjudication is `PARTIALLY VERIFIED` by one non-independent adjudicator over recorded outputs and snapshots: all 8 unique unmatched topics / 16 occurrences classified `valid_additional_finding`; all 7 severity-mismatch finding IDs / 23 occurrences retain expected severity (one `RGT-10` occurrence is two levels apart); `ground_truth_changed: false`, `metrics_changed: false`; reviewers were not re-executed.
- **Cross-runtime and current-head reviewer status:** `BLOCKED` — no Claude Code reviewer run exists (HTTP 429 weekly `usage_limit_reached`), and current-head Antigravity real requests also returned HTTP 429 `RESOURCE_EXHAUSTED` (usage 0), so current-head reviewer prompts (which add stricter severity/simplicity calibration) have not been re-measured. No pooled cross-runtime totals exist.
- **Native Phase 1A smoke (historical):** `benchmark/native-smoke/phase1a-20261216/` records one isolated Antigravity CLI 1.5.31 PM/Architect run at historical source head `8c2dae2` that returned a validator-accepted 15-section lean contract (8 ACs) on a disposable fixture. It is `PARTIALLY VERIFIED` and is **not** a protocol cell, not a benchmark run, and not full workflow E2E; it has one run, one runtime/model, a main-agent variant, and it predates historical baseline `d3fcdbc`. Current-head full native E2E is `BLOCKED` by HTTP 429 on both runtimes; historical in-session full E2E and the 12-cell in-session pilot predate `d3fcdbc` and are reported separately.

---

## 9. Current protocol status and historical exploratory evidence

### 9.1 Protocol campaign status

| Campaign | Runtime / model | Pilot cells completed | Valid runs / target | Status | Blocker |
|---|---|---:|---:|---|---|
| `claude-code` | Claude Code 2.1.331 / `claude-sonnet-5-5` | 0 / 12 | 0 / 36 | `BLOCKED` (cells `NOT RUN`) | Weekly account quota exhausted (HTTP 429 `usage_limit_reached`); reported reset `2026-12-17T07:00 Asia/Jakarta`. No standalone pilot cell launched. |
| `antigravity-cli` | Antigravity CLI 1.5.17 / `gemini-4-carbon-medium` (pinned historical campaign config; current installed CLI is 1.5.32; recorded reviewer runs used 1.5.31 / `gemini-4-neon-high`) | 0 / 12 | 0 / 36 | `BLOCKED` (cells `NOT RUN`) | Real `/ship-feature --mode lean` workflow request at current head `d3fcdbc` returned `RESOURCE_EXHAUSTED` (HTTP 429) with zero usage (reported reset 3h16m12s; `agy usage` Gemini weekly 0%, reset `2026-12-16T14:39:59Z`; Claude/GPT weekly 0%, reset `2026-12-16T17:05:38Z`). A light Antigravity probe succeeded (`OK.\n`, 4.124 s, 14,702 tokens), but no standalone protocol cell has launched; no standalone campaign runner exists. |

The separate Antigravity in-session pilot (`results/c0-c3-antigravity-pilot.json`) is `VERIFIED` separately at 12/12 cells (1 run/cell, `gemini-4-neon-medium`; human-approval wait `NOT AVAILABLE`). It is not counted as a standalone campaign and provides no 3-run/cell variance estimate.

### 9.2 Historical exploratory attempts (do not count toward protocol target)

All 13 normalized historical attempts have `counts_toward_protocol_target: false`:

| Group | Attempts | Statuses |
|---|---:|---|
| C0 Direct (`A`) | 6 | 5 `VERIFIED` + 1 `PARTIALLY VERIFIED` (Antigravity greenfield summary timeout after implementation). |
| C1 Lean (`B1`) | 2 | Both Antigravity attempts `BLOCKED` by 429 during Phase 1A; no contract/implementation. |
| C2 Standard (`B2`) | 0 | `NOT RUN`. |
| C3 Full (`B3`) | 0 | `NOT RUN`. |
| `LEGACY-B-BASELINE` (`b141525`) | 5 | 4 `BLOCKED` (Claude Code quota/Phase 1 only or cancellation; Antigravity brownfield Phase 1 timeout) + 1 `PARTIALLY VERIFIED` (Antigravity bugfix stopped at Phase 3 with legacy 0–10 artifact-only score 9.73). |

No legacy baseline completed review and QA, so none is a completed treatment result. Because no completed same-runtime C0-vs-C1/C2/C3 pair exists, speed, token, quality, and rework deltas are all **`NOT AVAILABLE`**.

Historical exploratory records live in [`results/runs/`](results/runs/README.md) and [`results/comparison.csv`](results/comparison.csv). Historical deterministic measurements and current-tree verification are in [`results/post-improvement-results.json`](results/post-improvement-results.json) and [`results/benchmark-report.md`](results/benchmark-report.md).

The native efficiency campaigns (Q pilot, C N=3, C N=10) and the single F run are separate from these protocol cells; their raw records remain read-only historical files, read through the v3 compatibility paths (§7.5–§7.6). No remote model benchmark or reviewer campaign was re-run for this hardening pass (`NOT RUN`: quota/cost budget); historical statuses and protocol counts are unchanged.

---

## 10. Limitations

- The standalone protocol campaigns have zero valid runs (0/12 pilot cells launched; campaigns `BLOCKED`, cells `NOT RUN`); no treatment superiority claim is supported. The separate in-session Antigravity pilot (12/12 cells, 1 run/cell, `gemini-4-neon-medium`) is `VERIFIED` separately and is not a standalone 3-run/cell campaign; its human-approval wait time is `NOT AVAILABLE`.
- Historical attempts are exploratory single samples; the blind quality evaluation used one evaluator on one sample per cell.
- Runtime token schemas differ and are never pooled across runtimes.
- Byte measurements are not tokens and do not measure model latency.
- Historical baseline `d3fcdbc` (package `1.5.2`; current HEAD status: [`docs/release-evidence.md`](../docs/release-evidence.md)) passed CI #58 (`49760798894`, 9/9 jobs; Windows Node 24 job `153294937206`: 157 tests, 157 pass, 0 fail, 0 skipped) and local macOS Node v24.22.1 verification (157 tests: 151 pass, 0 fail, 6 Windows-only skipped; duration 2480.559208 ms); official validators passed (`claude plugin validate .` 2.1.331 with warnings; `agy plugin validate --strict .` 1.5.32 passed). Historical milestones: `44bb97f`/`f5ae049` passed CI #44/#45 (9/9 jobs each; Windows #45: 133/133, 0 skipped; local macOS 133 tests: 132 pass, 1 skip); `8c2dae2` passed CI #46 (9/9); `39311f2` passed CI #47 (9/9; local macOS 135 tests: 134 pass, 1 skip); `4405056` (SF-D22 historical) passed CI #48 (9/9) and ran 141/141 locally on Windows (Node 22/24, 0 skipped, no DEP0190); `2134af6` passed CI #50 (`49719501519`, 9/9; Windows Node 24: 141/141, 0 skipped). Native full E2E at that commit and cross-runtime reviewer evaluation were `BLOCKED` by real HTTP 429 quota limits on both runtimes (evidence: `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`); the isolated Phase 1A smoke on `8c2dae2` remains historical `PARTIALLY VERIFIED`.
- QA isolation is disposable-copy integrity and verification, not a kernel/network sandbox.
