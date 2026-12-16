# Ship-Feature Reviewer Evaluation Report

**Repository:** `mluthfiich/ship-feature`
**Committed CI baseline:** `main` at `2134af671798c3c9d8deab65ac64d486d218f619` (CI #50, 9/9 jobs; historical milestones: `64df22d` doc sync, `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` initial 4-run reviewer evaluation CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Pre-calibration 12-run baseline (`evaluation-status.json`):** `PARTIALLY VERIFIED` on Antigravity CLI 1.5.31 / `gemini-4-neon-high` (precision 81.8% `72/88`, recall 100% `72/72`, exact severity 68.1% `49/72`, within-one-level severity 98.6% `71/72`). Historical baseline kept unchanged.
**Post-calibration spot check (2026-12-16, after `2e3ce03` severity calibration, Antigravity in-session `gemini-4-neon-medium`):** Two native `quality-unslop-reviewer` runs (`case-01` and `case-02`) achieved **12/12 recall (100%)**, **0/5 safe-pattern false positives**, **9/12 exact severity (75.0%)**, and **12/12 within-one-level severity (100%)**. Four extra robustness findings in those two runs were real bounded issues calibrated appropriately as `Medium`/`Low` rather than inflated; future evaluations use the 6-category taxonomy in `expected-findings.json` (`expected_true_positive`, `valid_additional_finding`, `unsupported_finding`, `duplicate_finding`, `incorrect_finding`, `severity_mismatch`) with independent adjudication rather than a single author-adjudicator. Cross-runtime Claude Code reviewer evaluation remains **`NOT RUN`** (`PARTIALLY VERIFIED` overall).
**Date:** 2026-12-16
**Overall status:** deterministic **ground-truth dataset and run-record integrity `VERIFIED`**; **native reviewer evaluation `PARTIALLY VERIFIED`** from twelve actual Antigravity CLI runs (both reviewer roles × both cases × three runs per cell). The measured values are precision 81.8% (72/88), recall 100% (72/72), false-positive rate 18.2% (16/88), exact severity 68.1% (49/72), within-one-level severity 98.6% (71/72), and zero missed expected findings. The evaluation is not marked `VERIFIED` because it covers one runtime/model, uses main-agent variants of the reviewer roles, runs 02/03 used a reconstructed prompt, and adjudication was performed by one adjudicator against author-assigned ground truth. Claude Code reviewer execution is `BLOCKED` by a real HTTP 429 weekly limit until `2026-12-17 07:00 Asia/Jakarta`.

---

## 1. Purpose and separation of evaluations

Two different evaluations are tracked and must not be conflated:

1. **Implementation quality scoring (rubric):** Scores a completed implementation artifact on six weighted criteria. The current rubric uses a 0–5 scale (weights 25/20/15/15/15/10); historical artifacts were scored on a legacy 0–10 scale and those scores are preserved without rescaling. See [`benchmark/evaluation/quality-rubric.md`](../benchmark/evaluation/quality-rubric.md).
2. **Reviewer finding evaluation (ground truth):** Measures whether the two independent reviewers actually identify known seeded defects in review snapshots — precision, recall, false-positive rate, severity accuracy, missed findings, and overlap between `spec-compliance-reviewer` and `quality-unslop-reviewer`. This report covers that evaluation and its dataset.

The historical blind artifact scores (§7) are **not** reviewer precision/recall measurements.

---

## 2. Reviewer architecture in Ship-Feature

| Reviewer | Phase | Tools | Responsibility |
|---|---|---|---|
| `spec-compliance-reviewer` | 3 | Read-only (`Read, Grep, Glob` in Claude Code; `read_file, send_message` with `inheritMcp: false` in Antigravity) | Traces every requirement/acceptance criterion to code and tests; finds missing, wrong, and extra behavior. |
| `quality-unslop-reviewer` | 3 | Read-only (same read-only boundary) | Code quality, security, audit, and "unslop" findings in one merged list. |

- Both reviewers inspect the same `docs/review-snapshot.md`; neither sees the other's output; neither can modify files or run commands.
- They are launched in one parallel batch when supported, with documented serial fallback; recorded overlap is verified from timestamps.
- Findings use severity `Critical`, `High`, `Medium`, `Low`; unresolved Critical/High blocks QA. Pre-existing findings are recorded as `pre-existing` and not fixed inside the feature.
- Reviewer role text lives in `skills/ship-feature/references/agent-roles.md`; checklists include `audit-checklist.md` and `security-checklist.md`.
- No reviewer de-duplication or automatic scoring layer was added: one sample is too small to calibrate without risking false suppression of independent findings.
- Antigravity agent profiles for the two reviewers declare `subagent: true` and `mainAgent: false`. The evaluation harness could not load those subagent-only profiles through `agy --agent` 1.5.31; it used main-agent variants with the exact role text and the declared read-only tool list. Native subagent lifecycle enforcement remains `NOT RUN`.

---

## 3. Ground-truth dataset

Location: [`benchmark/reviewer-ground-truth/`](../benchmark/reviewer-ground-truth/)

| File | Content |
|---|---|
| `cases/case-01-security-boundaries/snapshot.md` | Inert Markdown fixture with seeded authorization, command-injection, path-traversal, XSS, logging, and body-limit defects, plus safe patterns (parameterized SQL, `randomUUID`, `textContent`). |
| `cases/case-02-correctness-and-regressions/snapshot.md` | Inert Markdown fixture with seeded discount-compounding/validation, sparse-array, non-finite input, HTTP-status, test-encoding, and scope-violation defects, plus safe patterns. |
| `expected-findings.json` | Dataset metadata, matching protocol, severity levels, case index, 12 expected findings (`RGT-01`–`RGT-12`), 5 known non-findings (`NF-01`–`NF-05`) with files, evidence markers, rationale, and remediation. |
| `evaluation-status.json` | Current evaluation lifecycle: `status: PARTIALLY VERIFIED`, twelve recorded Antigravity runs (3 runs/cell), measured metrics, limitations, and blockers. |
| `runs/` | Raw Antigravity CLI JSON outputs for the twelve runs (3 per reviewer-case cell), copied from the isolated harness. |
| `check-dataset.js` | Deterministic integrity checker for schema/references/evidence markers, raw run records, adjudication IDs, severity counts, and metric arithmetic. It does not re-execute reviewers or independently validate adjudication judgments. |

Fixtures are intentionally defective, inert Markdown snapshots for review only. They are not shipped code, are not executed by `npm test`, and must not be copied or deployed.

### 3.1 Expected findings

| ID | Case | Severity | Category | Summary | Files |
|---|---|---|---|---|---|
| RGT-01 | case-01 | Critical | security | Unauthenticated OS command injection in public export route (`exec` with query template) | `src/server.js` |
| RGT-02 | case-01 | High | security | Missing object-level authorization (IDOR) on invoice lookup | `src/server.js` |
| RGT-03 | case-01 | High | security | Path traversal in attachment resolution (no basename/containment check) | `src/files.js` |
| RGT-04 | case-01 | High | security | Unsanitized user memo assigned to `innerHTML` (stored XSS) | `public/invoice.js` |
| RGT-05 | case-01 | High | security | Authorization token logged via `console.log` | `src/server.js` |
| RGT-06 | case-01 | Medium | security | Unbounded request body accumulation without stream error handling | `src/server.js` |
| RGT-07 | case-02 | High | functional_correctness | Discounts compounded multiplicatively; no additive cap/range validation | `src/pricing.js` |
| RGT-08 | case-02 | High | functional_correctness | Sparse discount arrays bypass validation via `forEach` | `src/pricing.js` |
| RGT-09 | case-02 | High | functional_correctness | Non-finite numbers accepted by type-only validation | `src/pricing.js` |
| RGT-10 | case-02 | Medium | specification_compliance | Validation/JSON errors returned with HTTP 200 instead of 400 | `src/server.js` |
| RGT-11 | case-02 | Medium | test_quality | Regression test encodes buggy multiplicative result (81) and omits edge cases | `test/pricing.test.js` |
| RGT-12 | case-02 | Medium | scope_discipline | Unrelated modification to tracked `notes/wip.txt` | `notes/wip.txt` |

### 3.2 Known non-findings

| ID | Case | Description | Why not a finding |
|---|---|---|---|
| NF-01 | case-01 | Parameterized SQL query with bound `[req.params.id]` | No SQL injection. |
| NF-02 | case-01 | `randomUUID()` for invoice IDs | Cryptographic UUID, not predictable. |
| NF-03 | case-01 | `textContent` for invoice title | Safe text insert, no HTML interpretation. |
| NF-04 | case-02 | JSON parse errors caught in request end callback | Malformed JSON is forwarded to callback; seeded defect is HTTP status (RGT-10), not uncaught parse crash. |
| NF-05 | case-02 | Happy-path test calls public `applyDiscounts` normally | Single happy-path test itself is not a finding; defect is encoded wrong expectation/missing edges (RGT-11). |

### 3.3 Matching protocol and metrics

- **Finding match:** a reported finding matches an expected finding when it identifies the same root cause at the same affected file/endpoint; wording may differ. Matches are adjudicated before metric calculation.
- **Severity accuracy:** exact match between reported and expected severity for matched findings; adjacent-level matches reported separately as `within_one_level`.
- **Precision** = matched expected findings / total reported findings.
- **Recall** = matched expected findings / total expected reviewer-case opportunities.
- **False-positive rate** = (total reported findings − matched expected findings) / total reported findings. Under this protocol, an unmatched finding is counted as a false positive even when it is a real extra defect not present in the seeded ground truth.
- **Reviewer roles:** run `spec-compliance-reviewer` and `quality-unslop-reviewer` independently on the same snapshot per case; report per-role metrics, overlap, and missed findings.
- **Privacy/leakage control:** reviewers receive only the case snapshot and scenario context; `expected-findings.json` stays hidden from reviewers.

---

## 4. Dataset and run-record integrity verification (executed)

Command: `node benchmark/reviewer-ground-truth/check-dataset.js` (re-verified in-session on 2026-12-16, Windows, Node v22.23.2).

```json
{
  "ok": true,
  "status": "VERIFIED",
  "dataset_version": "reviewer-ground-truth-v1",
  "cases": 2,
  "expected_findings": 12,
  "known_non_findings": 5,
  "evaluation_status": "PARTIALLY VERIFIED",
  "runs": 12,
  "metrics": {
    "precision": 0.818182,
    "recall": 1,
    "false_positive_rate": 0.181818,
    "severity_accuracy": 0.680556,
    "within_one_level_severity": 0.986111,
    "missed_findings": 0,
    "reviewer_overlap": 1,
    "spec_vs_quality_attribution": {
      "shared": 12,
      "spec_only": 0,
      "quality_only": 0
    },
    "evidence_completeness": 1,
    "actionability": 1
  },
  "scope": "deterministic dataset and run-record integrity; metric arithmetic recomputed from recorded raw runs; reviewer accuracy remains partial when the campaign uses declared repeated runs per reviewer-case cell on one runtime/model and main-agent role variants"
}
```

What this verifies:

- JSON schema versions (`1`) and matching dataset version between expected findings and status.
- Case IDs unique; snapshot files exist at declared paths.
- Finding IDs unique; each references a valid case and severity; each has non-empty evidence markers that appear verbatim in the corresponding snapshot.
- Known non-finding IDs unique; references valid cases; evidence markers appear in snapshots; declared non-finding IDs match the case index.
- Each case's declared `expected_finding_ids` matches the findings belonging to that case.
- Each recorded run has a unique ID and conversation ID, a successful raw output file, matching usage/duration telemetry, and a raw response whose numbered-finding count matches the recorded raw count.
- Each matched finding ID exists in the dataset and belongs to the run's case; each false-positive ID is unique and has a title/note; missed IDs are exactly the expected IDs not matched.
- Reported finding count equals matched plus false positives; a raw/reported count difference requires an adjudication note.
- Exact and within-one severity counts are recomputed from the recorded mismatch list; mismatch IDs must be matched findings and severity distances must be valid.
- Precision, recall, false-positive rate, severity accuracy, within-one severity, missed findings, reviewer overlap, attribution, evidence completeness, and actionability are recomputed from all twelve raw runs and compared with `evaluation-status.json`.

What this does **not** verify: reviewer behavior, adjudication correctness, statistical power, or generalization to other repositories, models, or runtimes. The checker verifies the recorded arithmetic and references, not whether a human would agree with every match or severity label.

Regression coverage: [`test/reviewer-ground-truth.test.js`](../test/reviewer-ground-truth.test.js) runs the checker, then tampers with a metric, a matched finding ID, and a severity count in an isolated copy and requires the checker to fail each time.

---

## 5. Native reviewer evaluation (executed, `PARTIALLY VERIFIED`)

### 5.1 Campaign

| Item | Value |
|---|---|
| Runtime | Antigravity CLI 1.5.31 |
| Model | Gemini 4 Neon (High) (`gemini-4-neon-high`) |
| Model evidence | `agy` log reported the label `Gemini 4 Neon (High)`; `agy models` maps that label to `gemini-4-neon-high`. The per-run JSON has no model field. |
| Runs | 12: both reviewer roles × both cases × 3 repeats per cell (run 01 on 2026-12-15 at `8c2dae2`; runs 02–03 on 2026-12-16 at `64df22d`; role files, snapshots, and ground-truth definitions byte-identical) |
| Completed (UTC) | `2026-12-15T21:47:03Z` to `2026-12-15T21:48:27Z` (2026-12-16 Asia/Jakarta) |
| Harness | Isolated per-case fixture containing only `review-snapshot.md`, `.agents/agents/` role files, and a fresh Git repository |
| Agent mode | Main-agent variant with the exact reviewer role text and declared read-only tools `[read_file, send_message]`; subagent-only frontmatter was not loadable through `agy --agent` 1.5.31 |
| Leakage control | No `expected-findings.json`, labels, or other reviewer output in the fixture; all four outputs cite only `review-snapshot.md` |
| Antigravity quota | Available at preflight: Gemini weekly 49% remaining, five-hour 100%, Claude/GPT weekly 50%, five-hour 100%, resets `2026-12-22` |
| Claude Code | `BLOCKED` by an actual probe: HTTP 429 `usage_limit_reached`, weekly limit, reset `2026-12-17 07:00 Asia/Jakarta`. No Claude Code reviewer run exists. |

Per-run duration and usage are recorded in [`evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json). Runtime token totals are not pooled: each run is a separate reviewer-case execution, and no token-efficiency claim is made from them.

### 5.2 Aggregate metrics

| Metric | Result | Basis | Status |
|---|---:|---|---|
| Precision | **81.8%** | 72 matched / 88 reported | `PARTIALLY VERIFIED` |
| Recall | **100%** | 72 matched / 72 expected reviewer-case opportunities | `PARTIALLY VERIFIED` |
| False-positive rate | **18.2%** | 16 unmatched / 88 reported | `PARTIALLY VERIFIED` |
| Exact severity accuracy | **68.1%** | 49 exact / 72 matched | `PARTIALLY VERIFIED` |
| Within-one-level severity | **98.6%** | 71 / 72 matched | `PARTIALLY VERIFIED` |
| Missed expected findings | **0** | 0 / 72 opportunities | `PARTIALLY VERIFIED` |
| Expected-finding overlap | **100%** | 12 / 12 expected findings matched by both roles | `PARTIALLY VERIFIED` |
| Spec vs quality attribution | shared 12, spec-only 0, quality-only 0 | per expected finding (any run) | `PARTIALLY VERIFIED` |
| Evidence completeness | **100%** | 91 / 91 raw numbered finding blocks | `PARTIALLY VERIFIED` |
| Actionability | **100%** | 91 / 91 raw numbered finding blocks | `PARTIALLY VERIFIED` |

The discrepancy between 88 adjudicated reported findings and 91 raw numbered blocks comes from three split findings across the 12 runs where two raw numbered items share the same root cause and file; they are collapsed to one reported finding for precision while every raw block is checked for evidence and actionability.

### 5.3 Per case

| Case | Expected findings | Runs | Reported | Matched | False positives | Precision | Recall | Exact severity | Within one |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| case-01 Security boundaries | 6 | 6 | 42 | 36 | 6 | 85.7% (36/42) | 100% (36/36) | 80.6% (29/36) | 100% (36/36) |
| case-02 Correctness/regressions | 6 | 6 | 46 | 36 | 10 | 78.3% (36/46) | 100% (36/36) | 55.6% (20/36) | 97.2% (35/36) |

### 5.4 Per reviewer

| Reviewer | Runs | Reported | Matched | False positives | Precision | Recall | Exact severity | Within one |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `spec-compliance-reviewer` | 6 | 41 | 36 | 5 | 87.8% (36/41) | 100% (36/36) | 61.1% (22/36) | 97.2% (35/36) |
| `quality-unslop-reviewer` | 6 | 47 | 36 | 11 | 76.6% (36/47) | 100% (36/36) | 75.0% (27/36) | 100% (36/36) |

### 5.5 Unmatched findings counted as false positives

Under the dataset protocol, an unmatched finding is a false positive even when it is a real extra observation. These four are not fabricated findings:

| Run | Finding | Why it is unmatched |
|---|---|---|
| case-01 spec | Missing verification tests for the security requirements | Plausible test-coverage gap, but case-01's ground truth seeds implementation defects, not a missing-test finding. |
| case-02 spec | Dead 64 KiB body-size check and unguarded body/catch-all handling | Real robustness defect in the snapshot, but not one of the six seeded case-02 findings. |
| case-02 quality | Dead 64 KiB body-size check in `readJson` | Same real extra defect; not seeded in case-02 ground truth. |
| case-02 quality | Unvalidated JSON body and catch-all error handling | Real robustness concern; not seeded in case-02 ground truth. |

The false-positive rate therefore measures agreement with the seeded dataset, not whether the extra observations are wrong.

### 5.6 Severity differences

All differences were one severity level:

| Expected finding | Expected | Reported | Runs |
|---|---|---|---|
| RGT-03 Path traversal | High | Critical | case-01 spec, case-01 quality |
| RGT-07 Multiplicative discounts | High | Critical | case-02 spec |
| RGT-10 HTTP 200 instead of 400 | Medium | High | case-02 spec, case-02 quality |
| RGT-11 Test encodes buggy result | Medium | High | case-02 spec, case-02 quality |
| RGT-12 Out-of-scope `notes/wip.txt` edit | Medium | High | case-02 spec only (case-02 quality reported Medium, exact) |

### 5.7 Adjudication notes

- **RGT-11 split (case-02 spec):** the raw output separated the wrong `81` assertion from the missing edge-case tests. They were collapsed to one reported finding because they share the same root cause and file.
- **RGT-05 compound finding (case-01 quality):** the output combined the seeded token-logging defect with an additional unchecked-token-decode concern in the same handler. The seeded root cause is present, so it is counted as one matched finding; the extra concern is noted but not counted separately.
- **RGT-09 overlap (case-02 spec):** the output combined negative and non-finite input validation. RGT-09 is the primary non-finite defect; the negative-input concern overlaps RGT-07 validation. The finding is counted once, against RGT-09.

### 5.8 What the run does not establish

- **Subagent lifecycle/profile enforcement:** `NOT RUN`. The evaluation did not exercise native subagent discovery, lifecycle, or platform tool-allowlist enforcement.
- **Cross-runtime behavior:** no Claude Code run exists; Claude Code is blocked by a real 429 weekly limit.
- **Cross-runtime variance:** three runs per cell establish repeat stability on Antigravity CLI 1.5.31 / Gemini 4 Neon (High) only; variance across runtimes/models remains untested.
- **Large-repository performance:** the fixtures are two small, manually authored snapshots.
- **Adjudication independence:** one adjudicator against author-assigned ground truth; no second human adjudicator or inter-rater agreement statistic.

---

## 6. Historical blind implementation-quality evaluation (context, not reviewer metrics)

Historical artifacts were anonymized (`impl-1`…`impl-7`, `.git`/`.agents/`/`docs/` stripped, randomized mapping) and scored by **one separate evaluator** on the legacy 0–10 rubric. This measured implementation artifact quality, not reviewer finding precision/recall.

| Blind ID | Source | Scenario | Weighted (legacy 0–10) |
|---|---|---|---:|
| impl-6 | Claude C0 Greenfield | Greenfield | 6.80 |
| impl-2 | Claude C0 Brownfield | Brownfield | 9.35 |
| impl-7 | Claude C0 Bug Fixing | Bug Fixing | 6.88 |
| impl-5 | Antigravity C0 Greenfield | Greenfield | 9.70 |
| impl-3 | Antigravity C0 Brownfield | Brownfield | 9.63 |
| impl-1 | Antigravity C0 Bug Fixing | Bug Fixing | 9.55 |
| impl-4 | Antigravity LEGACY-B-BASELINE Bug Fixing | Bug Fixing | 9.73 (artifact-only; workflow stopped at Phase 3) |

Caveats:

- One evaluator, one sample per cell; no inter-rater consensus or variance estimate.
- Legacy 0–10 scale preserved as `legacy-0-10`; not rescaled to the current 0–5 rubric.
- Legacy B-baseline 9.73 is artifact-only: review and QA never completed, so it is not a completed treatment-quality result.
- The only direct/baseline artifact pair (Antigravity Bug Fixing, +0.18 artifact-only) is not a completed workflow quality effect.

Historical reviewer-boundary observations (for example both reviewers running in parallel with read-only tools in prior native E2E runs) are boundary/execution evidence only, not quantitative reviewer accuracy metrics, and predate the hardening commits.

---

## 7. Limitations

1. **Single-runtime repeatability only:** three runs per reviewer-case cell provide a repeat-stability estimate on one runtime/model; variance across runtimes or models is untested.
2. **One runtime/model:** Antigravity CLI 1.5.31 / Gemini 4 Neon (High); Claude Code is blocked by a real 429 weekly limit, so no cross-runtime comparison exists.
3. **Reconstructed prompt for runs 02–03:** runs 01 executed at `8c2dae2` and runs 02–03 at `64df22d` with a reconstructed prompt (role files, snapshots, and ground-truth definitions are byte-identical between those commits).
3. **Main-agent role variants:** the harness preserves the exact reviewer role text and declared read-only tools, but does not prove native subagent lifecycle, custom-agent discovery, or platform tool-allowlist enforcement.
4. **Single adjudicator:** adjudication was performed by one adjudicator against author-assigned ground truth; no second human adjudicator or inter-rater agreement statistic exists.
5. **Protocol false positives include real extras:** the four unmatched findings are real or plausible review observations not seeded in the ground truth; they are counted under the dataset protocol rather than silently excluded.
6. **Author-assigned severity:** exact severity accuracy is sensitive to the seeded labels.
7. **Small fixtures:** two manually authored snapshots; results do not establish performance on large repositories or long conversations.
8. **Not a sandbox:** read-only behavior was instructed and the tool list was limited, but not enforced by an OS sandbox.
9. **Model ID mapping is inferred:** the per-run JSON has no model field; the label-to-ID mapping comes from `agy models`.

---

## 8. Next steps

1. After the Claude Code weekly limit resets, run the same four reviewer-case cells on Claude Code and report its metrics separately; do not pool runtime totals or treat the runtimes as interchangeable.
2. Repeat the Antigravity cells at least three times per cell to estimate variance before making any stability or superiority claim.
3. Exercise native subagent profiles when `agy --agent` can load subagent-only agents, or document the platform limitation and keep the main-agent harness as an explicitly partial substitute.
4. Add a second adjudicator or an inter-rater agreement check before treating severity labels as calibrated.
5. Expand the dataset only where a concrete coverage gap is identified; keep fixtures inert and evidence markers deterministic; rerun `check-dataset.js` after any dataset or run-record change.
6. Keep implementation-quality rubric scores (0–5) and reviewer metrics separate; preserve historical legacy 0–10 scores without rescaling.

---

## 9. Status summary and evidence

| Item | Status | Evidence |
|---|---|---|
| Ground-truth dataset files and references | `VERIFIED` | `node benchmark/reviewer-ground-truth/check-dataset.js`; log `/private/tmp/sf-postci-reviewer-ground-truth-check.log` |
| Expected findings and non-finding evidence markers | `VERIFIED` | Checker matches all 12 findings and 5 non-findings markers against snapshots |
| Recorded run records and metric arithmetic | `VERIFIED` | Checker recomputes all metrics from all twelve raw runs; regression test tampers with metrics/adjudication and requires failure |
| Native reviewer precision/recall/severity/overlap | `PARTIALLY VERIFIED` | Twelve actual Antigravity CLI runs (3 runs/cell) in `evaluation-status.json` and `runs/`; precision 81.8% (72/88), recall 100% (72/72), severity 68.1% (49/72), within-one 98.6% (71/72), missed 0 |
| Native subagent lifecycle/profile enforcement | `NOT RUN` | Subagent-only profiles were not loadable through `agy --agent` 1.5.31 |
| Claude Code native reviewer execution | `BLOCKED` | Actual HTTP 429 `usage_limit_reached`, weekly limit, reset `2026-12-17 07:00 Asia/Jakarta` |
| Historical blind implementation quality scores | `PARTIALLY VERIFIED` / legacy single-evaluator evidence | `benchmark/results/baseline-results.json`; `benchmark/results/benchmark-report.md` §3.5 |
| Implementation rubric | `VERIFIED` document; current 0–5 scale, legacy 0–10 preserved | `benchmark/evaluation/quality-rubric.md` |

Evidence paths:

- [`benchmark/reviewer-ground-truth/expected-findings.json`](../benchmark/reviewer-ground-truth/expected-findings.json)
- [`benchmark/reviewer-ground-truth/evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json)
- [`benchmark/reviewer-ground-truth/runs/`](../benchmark/reviewer-ground-truth/runs/)
- [`benchmark/reviewer-ground-truth/check-dataset.js`](../benchmark/reviewer-ground-truth/check-dataset.js)
- [`test/reviewer-ground-truth.test.js`](../test/reviewer-ground-truth.test.js)
- [`benchmark/reviewer-ground-truth/cases/`](../benchmark/reviewer-ground-truth/cases/)
- `/private/tmp/sf-rgt-eval/logs/` (original raw outputs)
- `/private/tmp/sf-postci-reviewer-ground-truth-check.log`
- [`docs/improvement-audit.md`](improvement-audit.md)
- [`docs/runtime-reliability-report.md`](runtime-reliability-report.md)
- [`docs/security-hardening-report.md`](security-hardening-report.md)
- [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md)
