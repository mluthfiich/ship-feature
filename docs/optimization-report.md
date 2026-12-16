# Ship-Feature Optimization Report

**Committed CI baseline:** `main` at `2134af671798c3c9d8deab65ac64d486d218f619` (CI #50, 9/9 jobs; historical milestones: `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Date:** 2026-12-16
**Scope:** deterministic orchestration/context overhead and diagnostics; no weakening of approval, review, QA, ownership, or security safeguards.

This report explains what was optimized, how it was measured, what the measurements do and do not prove, and what remains blocked. Historical deterministic measurements were captured on committed `77d7989`; the hardening tree (`44bb97f`/`f5ae049`) retains those optimizations and adds QA hardening (including a 13-byte log-suffix cost). Subsequent commits (`8c2dae2` CI #46, `39311f2` CI #47, `4405056` CI #48, and `2134af6` CI #50) each passed 9/9 CI jobs without regressing those deterministic measurements. The full benchmark status is in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md); raw values are in [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json).

---

## 1. Optimization rules used

1. Prefer deterministic scripts over extra model calls.
2. Reduce repeated CLI work and repeated document transmission.
3. Keep full diagnostics on failure.
4. Never remove mandatory acceptance criteria, ownership, security constraints, or dependencies during compaction.
5. Do not add an agent, mode, framework, or dependency.
6. Do not claim token savings from byte counts.
7. Do not declare a quality/speed win without a completed paired run under the defined protocol.

---

## 2. Bottlenecks found

### 2.1 Gate verification required four serial CLI calls

The orchestrator had to run `validate`, `revision`, `resume`, and `schedule` separately. Each call re-read state and produced its own output. The combined output was the largest routine orchestration cost measured in this audit.

### 2.2 Lean context packs required an explicit flag

`context-pack.js` auto-compacted only when `--mode lean` was passed. A run that inherited `Mode: lean` from Workflow State did not compact unless the caller remembered `--compact`, so intended Lean behavior was inconsistent.

### 2.3 Single-task context graphs skipped role filtering and transitive prerequisites

A one-task graph returned the whole section body, bypassing role filtering. Multi-level dependencies were not followed. A worker could receive unrelated tasks or miss prerequisites.

### 2.4 Unknown dependencies were silent

A typo in a Task graph dependency caused the prerequisite to disappear from the context pack without an error.

### 2.5 Routine QA output was verbose; failures needed full detail

A successful QA run printed a full JSON structure including environment/isolation metadata. The baseline had no compact option. A naive compact implementation would have risked hiding failure diagnostics, so the design keeps full output on FAIL.

### 2.6 Lean contracts were verbose

The historical Antigravity B-baseline Bug Fixing run produced an **18,286-byte** Lean contract and took **410.8 s** for Phase 1; Brownfield timed out at 420 s before writing a contract. This is evidence of Lean contract verbosity, but not a clean isolate: model/runtime latency, agent count, and task complexity also contribute.

### 2.7 Stale documentation counts

Earlier README working-tree statements cited outdated test counts (83/118) and older CLI behavior. Current docs now separate historical baselines (`b141525` 118 tests; `77d7989` 122 tests, CI #43) from the committed hardening tree (`44bb97f`/`f5ae049`: 133 tests locally on macOS with 1 Windows-only skip, CI runs #44/#45 9/9 jobs each, Windows CI #45 133/133 with 0 skipped), the `39311f2` tree (135 tests, CI #47 9/9 jobs), and `4405056` (141 tests locally on Windows, CI #48 9/9 jobs).

### 2.8 Compact error output could hide diagnostics

Compact `resume` and `timing` omitted fields needed to understand failures. Optimizing output must not make debugging harder.

### 2.9 Runtime reliability gaps discovered in the hardening commits

After the historical optimization phase, further inspection found context-pack profile heading mismatch, workflow-check CLI stack-trace/argument gaps, QA cleanup lacking ownership proof, surviving QA descendant processes on timeout, unstructured finalize failures, same-millisecond QA log collisions, and QA CLI missing guards (SF-D15–D21). These were fixed without adding overhead beyond a 13-byte unique log suffix.

---

## 3. Changes and expected effect

| Change | Mechanism | Expected effect | Safeguard |
|---|---|---|---|
| `workflow-check.js check . --compact` (O1, historical `77d7989`) | Validate + revision + resume + schedule in one process | Fewer calls, less repeated state/output | Same decision/action payload; full mode available |
| Lean auto-compaction (O3) | Inherit `Mode: lean` from Workflow State | Consistent smaller packs without a flag | `--no-compact` override; sections 1/13/ACs preserved |
| Transitive dependency closure | Queue over role tasks with cycle guard | Complete prerequisites, no duplicate context | Unknown dep fails closed |
| Single-task role filtering | Remove early return; apply role owner filter | No unrelated tasks in packs | Omitted-task count retained |
| Fence-aware compaction | Track ```/~~~ fences | Code bytes preserved | Only whitespace outside fences normalized |
| QA `--compact` (O2) | Concise PASS JSON | Less routine output | FAIL always full JSON with logs/stderr |
| Required QA workspace | Remove `process.cwd()` fallback | QA cannot silently target wrong tree | Existing isolation unchanged |
| Explicit API status/protocol classification | Read status/protocol declarations, not prose | Fewer false positives/negatives | Multi-endpoint/auth/error checks retained |
| Terse Lean PM guidance (O4) | One role instruction | Shorter contract prose in Lean | Required fields/ACs/paths/dependencies kept |
| README/doc sync (O5) | Current verified counts/commands/limits | Accurate operator expectations | Historical claims scoped to commits/runs |
| Current hardening SF-D15–D21 | Canonical heading, CLI guards, ownership markers, process-tree kill, structured `BLOCKED`, unique logs | Safer, more deterministic tooling | No safeguard removed; +13 B QA log path |

---

## 4. Deterministic measurements

### 4.1 Method

- **Workflow gate:** 9 runs per variant on the same workspace/contract state at `77d7989`. Compared four separate calls (`validate --compact`, `revision`, `resume --compact`, `schedule --compact`) with one `check . --compact`. Recorded stdout bytes and wall-clock milliseconds. Also measured four full (non-compact) calls as a secondary baseline.
- **Context pack:** Same contract and role at `77d7989`. Compared baseline inherited-Lean with no flag against improved inherited-Lean with no flag; also explicit `--compact` before/after and improved `--no-compact`. Recorded UTF-8 JSON stdout bytes, `uncompactedBytes`, `bytesSaved`, and sha256.
- **QA isolation:** Historical `77d7989`: 5 runs each, baseline full JSON vs improved full and improved `--compact`, plus failure path (`console.error("BOOM_DIAG"); process.exit(2)`). Hardening-tree remeasurement after SF-D17–D21 (same code later committed as `44bb97f`/`f5ae049`): fresh fixture, 5 runs each for full/compact plus failure path; recorded in `/private/tmp/sf-current-qa-measurements.json`.
- **Preload:** Direct byte count of `skills/ship-feature/SKILL.md` (15,685 B at `77d7989` and unchanged on the hardening tree).
- All measurements are local, deterministic, and command-based. They do not include model latency or model tokens.

### 4.2 Workflow gate (historical measurements at `77d7989`)

| Variant | Calls | Runs | Stdout bytes | Median | Min | Max |
|---|---:|---:|---:|---:|---:|---:|
| Baseline compact | 4 | 9 | 788 | 115.84 ms | 114.03 ms | 118.46 ms |
| Baseline full | 4 | 9 | 9,461 | 116.06 ms | 114.20 ms | 132.15 ms |
| Improved `check --compact` | 1 | 9 | 405 | **33.23 ms** | 32.44 ms | 35.239 ms |

Derived:

- Bytes vs compact 4 calls: **−383 B / −48.60%**.
- Bytes vs full 4 calls: **−9,056 B / −95.72%**.
- Median time vs compact 4 calls: **−82.61 ms / −71.31%**.
- Median time vs full 4 calls: **−82.83 ms / −71.37%**.
- Call count: **4 → 1**.

The improved sample carries the same gate decision: `ok:true`, matching computed/recorded revision, `action:WAIT_FOR_AGENT`, `decision:WAIT`, wave `3_REVIEWERS`, waiting for both reviewers.

### 4.3 Context pack (historical measurements at `77d7989`)

| Variant | Baseline JSON | Improved JSON | Delta |
|---|---:|---:|---:|
| Inherited `Mode: lean`, no flag | 15,028 B | 14,362 B | **−666 B / −4.43%** |
| Explicit `--compact` | 14,362 B | 14,362 B | 0 / identical sha256 |
| Explicit `--no-compact` | 15,028 B | 15,028 B | 0 / restored |

The inheritance change removes the need for a flag; the compaction algorithm itself is unchanged for explicit `--compact` on this contract. The tested contract is a single sample; savings vary by contract content. Hardening-tree smoke on the historical contract emitted the same 15,008 stdout bytes (no new token measurement).

### 4.4 QA isolation

#### Historical measurements at `77d7989`

| Variant | Runs | Stdout bytes | Median |
|---|---:|---:|---:|
| Baseline full JSON | 5 | 1,183 | 95.34 ms |
| Improved full JSON | 5 | 1,183 | 94.23 ms |
| Improved `--compact` PASS | 5 | **238** | 95.31 ms |

Derived: **−945 B / −79.88%** on routine PASS output. Failure with `--compact` emitted full JSON diagnostics: **1,187 bytes**, `status: FAIL`, `exitCode: 2`, stderr `BOOM_DIAG\n`, log path, isolation details, fingerprint match, and cleanup status.

#### Hardening-tree remeasurement (after SF-D17–D21; committed as `44bb97f`/`f5ae049`)

Measured `2026-12-15T15:55:14.693Z` on a fresh fixture, 5 runs per variant (`/private/tmp/sf-current-qa-measurements.json`), during hardening verification on the code later committed:

| Variant | Exit | Stdout bytes | Median | Min / Max |
|---|---:|---:|---:|---:|
| Full JSON | 0 | **1,196** | 97.509 ms | 96.456 / 113.337 ms |
| `--compact` PASS | 0 | **251** | 97.474 ms | 96.452 / 98.209 ms |
| `--compact` FAIL | 1 (`FAIL`) | **1,200** (full JSON) | — | — |

Derived:

- Compact vs current full: **945 bytes saved / 79.01%**.
- **+13 bytes** vs historical `77d7989` values (1,183 / 238 / 1,187), caused by the collision-resistant log filename suffix `-<12 hex>` (SF-D20). Historical and current values are recorded separately and never conflated.
- FAIL retains complete JSON diagnostics including stdout/stderr, isolation details, fingerprint match, and cleanup status.

### 4.5 Preload cost

| File | Baseline `b141525` | Target `77d7989` | Current tree |
|---|---:|---:|---:|
| `skills/ship-feature/SKILL.md` | 15,490 B | 15,685 B | 15,685 B (**+195 B / +1.26%** vs baseline) |

This is a disclosed cost: the extra text documents the single-call check, Lean auto-compaction, and compact QA behavior. Hardening commits `44bb97f`/`f5ae049` did not modify `SKILL.md`.

### 4.6 Test/validation result

| Check | Result |
|---|---|
| Baseline `b141525` tests | 118 tests: 117 pass, 0 fail, 1 skip |
| Committed target `77d7989` tests | 122 tests: 121 pass, 0 fail, 1 skip |
| Committed `77d7989` CI | **PASS** — run #43 (`49578083414`), 9/9 jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24) |
| Hardening commits `44bb97f`/`f5ae049` tests | Local macOS Node 24.22.1: **133 tests: 132 pass, 0 fail, 1 skip** (Windows-only shim); duration 2329.48925 ms; log `/private/tmp/sf-postci-npm-test.log`. Windows CI #45: **133/133 pass, 0 fail, 0 skipped** including process-tree test |
| Hardening CI | **PASS** — runs #44 (`44bb97f`, `49587526720`) and #45 (`f5ae049`, `49587908435`), 9/9 jobs each (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24) |
| Documentation/evidence `8c2dae2` | **PASS** — CI #46 (`49652614449`), 9/9 jobs; Windows 133/133 pass, 0 skipped |
| `39311f2` (committed) tests | Local macOS Node 24.22.1: **135 tests: 134 pass, 0 fail, 1 skip**; duration 2331.435875 ms; log `/private/tmp/sf-final-npm-test.log` |
| `39311f2` CI | **PASS** — CI #47 (`49668367716`), 9/9 jobs, created `2026-12-15T22:55:35Z` |
| `4405056` tests (historical) | Local Windows Node 22.23.2 and Node 24.24.0: **141 tests: 141 pass, 0 fail, 0 skipped** (SF-D22 Windows QA hardening +6 tests); CI **PASS** — run #48 (`49704907651`), 9/9 jobs, created `2026-12-16T02:50:14Z` |
| `2134af6` CI #50 & current working tree | CI #50 **PASS** (9/9 jobs; Windows Node 24: 141/141, 0 skipped, no DEP0190); current working tree **144/144 pass** locally on Windows Node 22.23.2 |
| Agent generation sync | PASS (hardening source tree `f5ae049`) `/private/tmp/sf-postci-agent-check.log` |
| Antigravity plugin validator | PASS (hardening source tree; 1.5.31; icon note) `/private/tmp/sf-postci-agy-validate.log` |
| Claude Code plugin validator | PASS (hardening source tree; 2.1.331; icon warning) `/private/tmp/sf-postci-claude-validate.log` |
| Reviewer ground-truth dataset check | PASS (`VERIFIED`; 2 cases, 12 findings, 5 non-findings; twelve raw Antigravity runs recomputed via `node benchmark/reviewer-ground-truth/check-dataset.js`) |

---

## 5. What the measurements prove — and do not prove

### Proven

- The new gate path produces the same decision with fewer calls, fewer routine bytes, and lower local CLI latency on the measured workspace (`77d7989`).
- Lean inheritance removes a flag dependency and produces the same compact output as explicit `--compact` on the tested contract.
- QA PASS output is substantially smaller; QA FAIL retains full diagnostics; current-tree unique log naming adds 13 bytes on both success and failure.
- Fenced code and mandatory context are preserved by compaction tests.
- Current local tests, validators, and dataset integrity check pass.

### Not proven

- **Token savings.** Byte counts are not model tokens. Token usage depends on tokenizer, runtime prompt framing, cache hits, subagent context, and conversation length. No byte-to-token conversion is used.
- **End-to-end speedup.** The 71% figure is CLI time for four gate calls vs one, not feature delivery time.
- **Quality improvement.** No improved implementation was completed or scored on the current rubric; historical blind scores are legacy 0–10 and baseline-only plus one partial artifact.
- **Generalization.** Deterministic measurements used one workspace/contract; different contracts may save more or less.
- **Cross-platform/CI behavior.** The committed `4405056` tree passed CI #48 (9/9 jobs; `39311f2` passed CI #47 and `8c2dae2` CI #46 before it); the Windows QA hardening edits were exercised locally on Windows (Node 22.23.2 and Node 24.24.0, 141/141) before commit; macOS/Linux were not re-run for those edits.
- **Reviewer accuracy.** The native reviewer evaluation is `PARTIALLY VERIFIED` from twelve Antigravity runs (3 runs/cell): precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one severity 98.6% (71/72), zero missed expected findings. It covers one runtime/model with main-agent role variants and reconstructed prompts for runs 02/03; no Claude Code run or cross-runtime variance exists.
- **Native runtime coverage.** One isolated Antigravity Phase 1A PM/Architect smoke is `PARTIALLY VERIFIED`: it returned a validator-accepted 15-section contract with 8 ACs in 92.662735 s using 29,684 total tokens, without changing tracked fixture files. It is one run, uses a main-agent variant, and does not cover the orchestrator, approval gate, implementation, review, or QA; it is not a speed or token-efficiency measurement.

### Live protocol blocker

- The pilot-first C0–C3 protocol requires 12 pilot cells per runtime campaign, then 3 valid runs per cell (36 total). Both runtime campaigns (`claude-code`, `antigravity-cli`) are **`NOT RUN`**: 0/12 pilot cells, 0/36 valid runs, 24 cells total. See [`benchmark/results/protocol-status.json`](../benchmark/results/protocol-status.json).
- Antigravity quota is available as of 2026-12-16; the campaign has not been started. Claude Code is blocked by a real HTTP 429 `usage_limit_reached` weekly limit until `2026-12-17T07:00 Asia/Jakarta`.
- Historical exploratory attempts only: two C1 Lean Antigravity attempts were `BLOCKED` by `RESOURCE_EXHAUSTED` 429 during Phase 1A (Bug Fixing 240.567 s / 67,772 tokens; Brownfield 248.130 s / 108,911 tokens, only an invalid 8-line seed contract).
- All 13 historical exploratory attempts are marked `counts_toward_protocol_target: false`; `LEGACY-B-BASELINE` at `b141525` is excluded from C0–C3.
- No completed same-runtime paired run exists, so speed/token/quality/rework formulas are `NOT AVAILABLE`.

---

## 6. Why certain optimizations were not made

| Rejected change | Reason |
|---|---|
| Drop mandatory reviewers/QA in Lean | Violates the task and product safeguards; token savings would be illegitimate. |
| Convert bytes to “estimated tokens” | Would fabricate metrics the runtime did not provide. |
| Add a DAG/orchestration framework | Unnecessary dependency/complexity; existing scripts are deterministic and adequate. |
| Truncate QA output on failure | Hides diagnostics; explicitly prohibited by the task. |
| Remove sections/ACs during compaction | Would risk quality and violate the safety contract. |
| Add an execution mode or agent | Not allowed; no evidence a new role would improve outcomes. |
| Auto-retry quota failures silently | Would consume quota and obscure the blocker; runs were stopped and recorded. |
| Reuse baseline implementation outputs for treatment | Would invalidate the benchmark. |
| Pool tokens across runtimes | Runtime schemas differ (Claude Code cache fields vs Antigravity `input+output`); cross-runtime totals are incomparable. |
| Rescale legacy 0–10 quality scores to 0–5 | Would silently alter recorded evidence; legacy scores are preserved with scale label. |

---

## 7. Recommendations

### Before any superiority claim (protocol order)

1. Launch the **pilot-first 12-cell campaign** for one fixed runtime/model: one run in every C0–C3 × greenfield/brownfield/bugfix cell.
2. Only after all 12 pilot cells are complete, scale each cell to **3 valid runs** (36 runs per campaign).
3. Repeat a separate 12-cell/36-run campaign for the second runtime; never pool runtime token totals.
4. Record runtime token fields and per-phase timing; leave `NOT AVAILABLE` where the runtime does not expose splits; record every attempt as normalized per-run JSON and in `protocol-status.json`.
5. Blind-score only completed artifacts on the current 0–5 rubric; keep legacy 0–10 scores separate.
6. Run independent reviewer evaluation on ground-truth snapshots and repeat each reviewer-case cell to at least three runs; report metrics only from real runs and keep runtime totals separate.
7. Run the 9-job CI matrix after authorized commit/push.

### Engineering follow-up

1. Keep `check . --compact` as the routine gate path; use full output for debugging.
2. Monitor Lean contract sizes in live runs; `--no-compact` remains the safety escape hatch.
3. Keep QA `--compact` limited to PASS and preserve full FAIL output.
4. Verify the Windows QA `taskkill` process-tree path on Windows/CI.
5. Revisit non-HTTP/protocol and reviewer-dedup work only with concrete requirements and samples.
6. Do not trade security/isolation for smaller output or faster runs.

---

## 8. Reproduction and evidence

Primary commands (run from repository root):

```bash
npm test
node scripts/build-agents.js --check
agy plugin validate --strict .
claude plugin validate .
node benchmark/reviewer-ground-truth/check-dataset.js

# Deterministic gate check on a workspace with docs/task-contract.md
node skills/ship-feature/scripts/workflow-check.js check <workspaceDir> --compact

# Context pack (Lean inherited, JSON metrics)
node skills/ship-feature/scripts/context-pack.js build \
  --role backend --contract <workspaceDir>/docs/task-contract.md --json

# QA isolation, compact PASS
node skills/ship-feature/scripts/qa-isolate.js run <workspaceDir> --compact -- \
  node -e 'console.log("QA_OK")'
```

Evidence:

- [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json) — historical `77d7989` deterministic measurements, current-tree hardening verification (133 tests, QA remeasurement, validators, smoke checks), historical exploratory live attempts, limitations.
- [`benchmark/results/baseline-results.json`](../benchmark/results/baseline-results.json) — historical exploratory raw records with schema v2 protocol metadata.
- [`benchmark/results/runs/`](../benchmark/results/runs/README.md) — 13 normalized per-run JSON files.
- [`benchmark/results/run-schema.json`](../benchmark/results/run-schema.json) — required-field contract.
- [`benchmark/results/comparison.csv`](../benchmark/results/comparison.csv) — one row per attempted run.
- [`benchmark/results/protocol-status.json`](../benchmark/results/protocol-status.json) — 2 campaigns × 12 cells, all `NOT RUN`.
- [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) — comprehensive report and evidence index.
- [`benchmark/methodology.md`](../benchmark/methodology.md) — C0–C3 mapping, pilot-first protocol, formulas, status vocabulary.
- [`benchmark/evaluation/quality-rubric.md`](../benchmark/evaluation/quality-rubric.md) — 0–5 rubric and legacy preservation.
- [`benchmark/reviewer-ground-truth/`](../benchmark/reviewer-ground-truth/) — ground-truth dataset, four raw Antigravity runs, and `PARTIALLY VERIFIED` reviewer evaluation.
- [`docs/improvement-audit.md`](improvement-audit.md) — defect/fix audit SF-D01–D22 and test evidence.
- [`docs/runtime-reliability-report.md`](runtime-reliability-report.md) — reliability analysis and platform boundaries.
- [`docs/security-hardening-report.md`](security-hardening-report.md) — security controls, hardening, non-claims.
- [`docs/reviewer-evaluation.md`](reviewer-evaluation.md) — reviewer evaluation design, dataset check, measured metrics, limitations.
- `/private/tmp/sf-postci-npm-test.log` — hardening 133-test log; `/private/tmp/sf-final-npm-test.log` — `39311f2` 135-test log; `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log` and `sf-win-node24-test.log` — `4405056` 141-test logs (Windows Node 22/Node 24).
- `/private/tmp/sf-postci-agent-check.log`, `/private/tmp/sf-postci-agy-validate.log`, `/private/tmp/sf-postci-claude-validate.log` — current validator logs.
- `/private/tmp/sf-current-qa-measurements.json` — current QA remeasurement source.
- `/private/tmp/sf-postci-reviewer-ground-truth-check.log` — dataset/run-record integrity output.
- `/private/tmp/sf-deterministic-results.json` — historical deterministic source.
- `/private/tmp/sf-agy-B-opt-bugfix-p1.json`, `/private/tmp/sf-agy-B-opt-brownfield-p1.json` — historical quota-blocked C1 attempts.

---

## 9. Conclusion

The optimization work is measurable and conservative: fewer gate calls, consistent Lean compaction, stricter fail-closed validation, safer QA cleanup/process handling, and smaller routine QA output with full failure diagnostics retained. It does not establish a live performance, token, quality, or reviewer-accuracy superiority. Historical exploratory runs are excluded from the pilot-first 12-cell/36-run protocol, and both runtime campaigns are `NOT RUN`; Antigravity quota is available, while Claude Code is blocked by the weekly limit until `2026-12-17T07:00 Asia/Jakarta`. The correct status is: **deterministic engineering improvements measured and verified locally; native reviewer evaluation `PARTIALLY VERIFIED` (twelve Antigravity runs, 3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%); one Phase 1A smoke `PARTIALLY VERIFIED` (valid 15-section contract, one run, no full E2E); live protocol treatment effect `NOT AVAILABLE`; committed through `4405056` with CI #44/#45/#46/#47/#48 all passed 9/9 (Windows QA hardening locally 141/141 on Windows, CI #48).**
