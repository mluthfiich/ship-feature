# Ship-Feature Optimization Report

**Baseline commit:** `b141525970a90764548beefc05498b8a316011f6`
**Working branch:** `audit/benchmark-optimize` (uncommitted)
**Date:** 2026-12-15
**Scope:** deterministic orchestration/context overhead and diagnostics; no weakening of approval, review, QA, ownership, or security safeguards.

This report explains what was optimized, how it was measured, what the measurements do and do not prove, and what remains blocked. The full live benchmark status is in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md); raw deterministic values are in [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json).

---

## 1. Optimization rules used

1. Prefer deterministic scripts over extra model calls.
2. Reduce repeated CLI work and repeated document transmission.
3. Keep full diagnostics on failure.
4. Never remove mandatory acceptance criteria, ownership, security constraints, or dependencies during compaction.
5. Do not add an agent, mode, framework, or dependency.
6. Do not claim token savings from byte counts.
7. Do not declare a quality/speed win without a completed paired run.

---

## 2. Bottlenecks found

### 2.1 Gate verification required four serial CLI calls

The orchestrator had to run `validate`, `revision`, `resume`, and `schedule` separately. Each call re-read state and produced its own output. The combined output was the largest routine orchestration cost measured in this audit.

### 2.2 Lean context packs required an explicit flag

`context-pack.js` auto-compacted only when `--mode lean` was passed. A run that inherited `Mode: lean` from Workflow State did not compact unless the caller remembered `--compact`, so the intended Lean behavior was inconsistent.

### 2.3 Single-task context graphs skipped role filtering and transitive prerequisites

A one-task graph returned the whole section body, bypassing role filtering. Multi-level dependencies were not followed. A worker could receive unrelated tasks or miss prerequisites.

### 2.4 Unknown dependencies were silent

A typo in a Task graph dependency caused the prerequisite to disappear from the context pack without an error.

### 2.5 Routine QA output was verbose; failures needed full detail

A successful QA run printed a full JSON structure including environment/isolation metadata. The baseline had no compact option. A naive compact implementation would have risked hiding failure diagnostics, so the design keeps full output on FAIL.

### 2.6 Lean contracts were verbose

The baseline Antigravity B-baseline Bug Fixing run produced an **18,286-byte** Lean contract and took **410.8 s** for Phase 1; Brownfield timed out at 420 s before writing a contract. This is evidence of Lean contract verbosity, but not a clean isolate: model/runtime latency, agent count, and task complexity also contribute.

### 2.7 Stale documentation counts

README working-tree statements still cited 83/118 tests and older CLI behavior. This does not affect runtime, but it misleads operators and reviewers.

### 2.8 Compact error output could hide diagnostics

Compact `resume` and `timing` omitted fields needed to understand failures. Optimizing output must not make debugging harder.

---

## 3. Changes and expected effect

| Change | Mechanism | Expected effect | Safeguard |
|---|---|---|---|
| `workflow-check.js check . --compact` | Validate + revision + resume + schedule in one process | Fewer calls, less repeated state/output | Same decision/action payload; full mode available |
| Lean auto-compaction | Inherit `Mode: lean` from Workflow State | Consistent smaller packs without a flag | `--no-compact` override; sections 1/13/ACs preserved |
| Transitive dependency closure | Queue over role tasks with cycle guard | Complete prerequisites, no duplicate context | Unknown dep fails closed |
| Single-task role filtering | Remove early return; apply role owner filter | No unrelated tasks in packs | Omitted-task count retained |
| Fence-aware compaction | Track ```/~~~ fences | Code bytes preserved | Only whitespace outside fences normalized |
| QA `--compact` | Concise PASS JSON | Less routine output | FAIL always full JSON with logs/stderr |
| Required QA workspace | Remove `process.cwd()` fallback | QA cannot silently target the wrong tree | Existing isolation unchanged |
| Explicit API status/protocol classification | Read status/protocol declarations, not prose | Fewer false positives/negatives | Multi-endpoint/auth/error checks retained |
| Terse Lean PM guidance | One role instruction | Shorter contract prose in Lean | Required fields/ACs/paths/dependencies kept |
| README/doc sync | Current verified counts and commands | Accurate operator expectations | Historical claims scoped to their commits |

---

## 4. Deterministic measurements

### 4.1 Method

- **Workflow gate:** 9 runs per variant on the same workspace/contract state. Compared four separate calls (`validate --compact`, `revision`, `resume --compact`, `schedule --compact`) with one `check . --compact`. Recorded stdout bytes and wall-clock milliseconds. Also measured four full (non-compact) calls as a secondary baseline.
- **Context pack:** Same contract and role. Compared baseline inherited-Lean with no flag against improved inherited-Lean with no flag; also compared explicit `--compact` before/after and improved `--no-compact`. Recorded UTF-8 JSON stdout bytes, `uncompactedBytes`, `bytesSaved`, and sha256.
- **QA isolation:** 5 runs each. Compared baseline full JSON with improved full and improved `--compact`. Failure path was run separately with `console.error("BOOM_DIAG"); process.exit(2)` to verify full diagnostics.
- **Preload:** Direct byte count of `skills/ship-feature/SKILL.md`.
- All measurements are local, deterministic, and command-based. They do not include model latency or model tokens.

### 4.2 Workflow gate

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

### 4.3 Context pack

| Variant | Baseline JSON | Improved JSON | Delta |
|---|---:|---:|---:|
| Inherited `Mode: lean`, no flag | 15,028 B | 14,362 B | **−666 B / −4.43%** |
| Explicit `--compact` | 14,362 B | 14,362 B | 0 / identical sha256 |
| Explicit `--no-compact` | 15,028 B | 15,028 B | 0 / restored |

The inheritance change removes the need for a flag; the compaction algorithm itself is unchanged for explicit `--compact` on this contract. The tested contract is a single sample; savings will vary by contract content.

### 4.4 QA isolation

| Variant | Runs | Stdout bytes | Median |
|---|---:|---:|---:|
| Baseline full JSON | 5 | 1,183 | 95.34 ms |
| Improved full JSON | 5 | 1,183 | 94.23 ms |
| Improved `--compact` PASS | 5 | **238** | 95.31 ms |

Derived: **−945 B / −79.88%** on routine PASS output.

Failure behavior:

- With `--compact`, a failing command still prints the full JSON object.
- Observed size: **1,187 bytes**; `status: FAIL`, `exitCode: 2`, stderr `BOOM_DIAG\n`, log path, isolation details, fingerprint match, and cleanup status all present.
- This is intentional: compact output is a success-path convenience, not a diagnostic truncation.

### 4.5 Preload cost

| File | Baseline | Improved | Delta |
|---|---:|---:|---:|
| `skills/ship-feature/SKILL.md` | 15,490 B | 15,685 B | **+195 B / +1.26%** |

This is a cost. The extra text documents the single-call check, Lean auto-compaction, and compact QA behavior.

### 4.6 Test/validation result

| Check | Result |
|---|---|
| Baseline commit tests | 118 tests: 117 pass, 1 skip |
| Current working-tree tests | 122 tests: 121 pass, 0 fail, 1 skip |
| Agent generation sync | PASS |
| Antigravity plugin validator | PASS |
| Claude Code plugin validator | PASS |
| CI for this branch | **NOT RUN** (uncommitted) |

---

## 5. What the measurements prove — and do not prove

### Proven

- The new gate path produces the same decision with fewer calls, fewer routine bytes, and lower local CLI latency on the measured workspace.
- Lean inheritance removes a flag dependency and produces the same compact output as explicit `--compact` on the tested contract.
- QA PASS output is substantially smaller; QA FAIL retains full diagnostics.
- Fenced code and mandatory context are preserved by the compaction tests.
- All local tests and plugin validators pass.

### Not proven

- **Token savings.** Byte counts are not model tokens. Token usage depends on tokenizer, runtime prompt framing, cache hits, subagent context, and conversation length. No byte-to-token conversion is used.
- **End-to-end speedup.** The 71% figure is CLI time for four gate calls vs one, not feature delivery time.
- **Quality improvement.** No improved implementation was completed or scored; the blind quality comparison is baseline-only plus one partial artifact.
- **Generalization.** The deterministic measurement used one workspace/contract; different contracts may save more or less.
- **Cross-platform/CI behavior.** The new code was exercised locally on macOS Node 24.22.1 only.

### Live Phase 5 blocker

- Two B1 Lean attempts on Antigravity ended with `RESOURCE_EXHAUSTED` 429 during Phase 1A:
  - Bug Fixing: 240.567 s, 67,772 tokens, no contract.
  - Brownfield: 248.130 s, 108,911 tokens, only an 8-line invalid seed contract.
- B1 Greenfield, all B2 Standard, all B3 Full, and all Claude Code Phase 5 cells were not launched.
- Claude Code weekly quota resets 2026-12-17 07:00 Asia/Jakarta; Antigravity reported a reset roughly 4h20m after 2026-12-15 ~21:43 Asia/Jakarta.
- No completed treatment cell means speed/token/quality/rework formulas are `NOT AVAILABLE`.

---

## 6. Why certain optimizations were not made

| Rejected change | Reason |
|---|---|
| Drop mandatory reviewers/QA in Lean | Violates the task and the product’s safeguards; token savings would be illegitimate. |
| Convert bytes to “estimated tokens” | Would fabricate metrics the runtime did not provide. |
| Add a DAG/orchestration framework | Unnecessary dependency/complexity; existing scripts are deterministic and adequate. |
| Truncate QA output on failure | Hides diagnostics; explicitly prohibited by the task. |
| Remove sections/ACs during compaction | Would risk quality and violate the safety contract. |
| Add an execution mode or agent | Not allowed; no evidence a new role would improve outcomes. |
| Auto-retry quota failures silently | Would consume quota and obscure the blocker; runs were stopped and recorded. |
| Reuse baseline implementation outputs for treatment | Would invalidate the benchmark. |

---

## 7. Recommendations

### Before any superiority claim

1. Complete Phase 5 B1 Lean for all three scenarios under one runtime.
2. Add B2 Standard and B3 Full where quota permits; keep prompts/fixtures/permissions identical.
3. Record runtime token fields and per-phase timing; keep `NOT AVAILABLE` where the runtime does not expose them.
4. Blind-score only completed artifacts; disclose evaluator/sample limitations.
5. Run the 9-job CI matrix after authorized commit/push.

### Engineering follow-up

1. Keep `check . --compact` as the routine gate path; use full output when debugging.
2. Monitor Lean contract sizes in live runs; `--no-compact` is the safety escape hatch.
3. Keep QA `--compact` limited to PASS and preserve full FAIL output.
4. Revisit non-HTTP/protocol and reviewer-dedup work only with concrete requirements and samples.
5. Do not trade security/isolation for smaller output or faster runs.

---

## 8. Reproduction and evidence

Primary commands (run from the repository root):

```bash
npm test
node scripts/build-agents.js --check
agy plugin validate --strict .
claude plugin validate .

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

- [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json) — gate/context/QA/preload measurements and blocked Phase 5 cells.
- [`benchmark/results/baseline-results.json`](../benchmark/results/baseline-results.json) — Phase 1 raw A/B-baseline records.
- [`benchmark/results/comparison.csv`](../benchmark/results/comparison.csv) — machine-readable before/after rows.
- [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) — all 15 required report sections.
- [`docs/improvement-audit.md`](improvement-audit.md) — defect/fix audit and test evidence.
- `/private/tmp/sf-deterministic-results.json` — source measurement file.
- `/private/tmp/sf-final-npm-test-now.log` — current `npm test` log.
- `/private/tmp/sf-agy-B-opt-bugfix-p1.json`, `/private/tmp/sf-agy-B-opt-brownfield-p1.json` — quota-blocked B1 attempts.

---

## 9. Conclusion

The optimization work is measurable and conservative: fewer gate calls, consistent Lean compaction, stricter fail-closed validation, and smaller routine QA output, with full failure diagnostics retained. It does not establish a live performance, token, or quality win. The next valid milestone is a completed Phase 5 run when quotas reset; until then, the correct result is “deterministic improvement measured, live treatment effect unavailable.”
