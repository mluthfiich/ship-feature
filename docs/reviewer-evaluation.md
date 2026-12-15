# Ship-Feature Reviewer Evaluation Report

**Repository:** `mluthfiich/ship-feature`
**Baseline:** `main` at `f5ae049046c7cd2e037832545ac0b8def2e9c31b` (hardening commits `44bb97f` and `f5ae049`, pushed to `origin/main`; documentation/evidence sync committed separately)
**Date:** 2026-12-15
**Overall status:** deterministic **ground-truth dataset integrity `VERIFIED`**; **native reviewer evaluation `NOT RUN`** because provider quotas blocked runtime execution. No precision, recall, severity-accuracy, overlap, or attribution values exist; every metric is `null` with status `NOT RUN`.

---

## 1. Purpose and separation of evaluations

Two different evaluations are tracked and must not be conflated:

1. **Implementation quality scoring (rubric):** Scores a completed implementation artifact on six weighted criteria. The current rubric uses a 0–5 scale (weights 25/20/15/15/15/10); historical artifacts were scored on a legacy 0–10 scale and those scores are preserved without rescaling. See [`benchmark/evaluation/quality-rubric.md`](../benchmark/evaluation/quality-rubric.md).
2. **Reviewer finding evaluation (ground truth):** Measures whether the two independent reviewers actually identify known seeded defects in review snapshots — precision, recall, false-positive rate, severity accuracy, missed findings, and overlap between `spec-compliance-reviewer` and `quality-unslop-reviewer`. This report covers that evaluation and its dataset.

The historical blind artifact scores (§5) are **not** reviewer precision/recall measurements.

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

---

## 3. Ground-truth dataset

Location: [`benchmark/reviewer-ground-truth/`](../benchmark/reviewer-ground-truth/)

| File | Content |
|---|---|
| `cases/case-01-security-boundaries/snapshot.md` | Inert Markdown fixture with seeded authorization, command-injection, path-traversal, XSS, logging, and body-limit defects, plus safe patterns (parameterized SQL, `randomUUID`, `textContent`). |
| `cases/case-02-correctness-and-regressions/snapshot.md` | Inert Markdown fixture with seeded discount-compounding/validation, sparse-array, non-finite input, HTTP-status, test-encoding, and scope-violation defects, plus safe patterns. |
| `expected-findings.json` | Dataset metadata, matching protocol, severity levels, case index, 12 expected findings (`RGT-01`–`RGT-12`), 5 known non-findings (`NF-01`–`NF-05`) with files, evidence markers, rationale, and remediation. |
| `evaluation-status.json` | Current evaluation lifecycle: `status: NOT RUN`, empty `runs`, all metrics `NOT RUN`/`null`, dataset integrity `VERIFIED`, blocker details. |
| `check-dataset.js` | Deterministic integrity checker for schema/references/evidence markers only; it does not execute reviewers or compute metrics. |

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

### 3.3 Matching protocol and metrics (defined, not yet computed)

From `expected-findings.json`:

- **Finding match:** a reported finding matches an expected finding when it identifies the same root cause at the same affected file/endpoint; wording may differ. Matches are adjudicated before metric calculation.
- **Severity accuracy:** exact match between reported and expected severity for matched findings; adjacent-level matches reported separately as `within_one_level`.
- **Precision** = matched expected findings / total reported findings.
- **Recall** = matched expected findings / total expected findings.
- **False-positive rate** = (total reported findings − matched expected findings) / total reported findings.
- **Reviewer roles:** run `spec-compliance-reviewer` and `quality-unslop-reviewer` independently on the same snapshot per case; report per-role metrics, overlap, and missed findings.
- **Privacy/leakage control:** reviewers receive only the case snapshot and scenario context; `expected-findings.json` stays hidden from reviewers.

---

## 4. Dataset integrity verification (executed)

Command: `node benchmark/reviewer-ground-truth/check-dataset.js` → log `/private/tmp/sf-postci-reviewer-ground-truth-check.log`.

```json
{
  "ok": true,
  "status": "VERIFIED",
  "dataset_version": "reviewer-ground-truth-v1",
  "cases": 2,
  "expected_findings": 12,
  "known_non_findings": 5,
  "scope": "deterministic dataset integrity only; native reviewer evaluation remains NOT RUN"
}
```

What this verifies:

- JSON schema versions (`1`) and matching dataset version between expected findings and status.
- Status remains `NOT RUN` with an empty `runs` array; all metrics remain `NOT RUN` with `null` values.
- Case IDs unique; snapshot files exist at declared paths.
- Finding IDs unique; each references a valid case and severity; each has non-empty evidence markers that appear verbatim in the corresponding snapshot.
- Known non-finding IDs unique; references valid cases; evidence markers appear in snapshots.
- Each case's declared `expected_finding_ids` matches the findings belonging to that case.

What this does **not** verify: reviewer behavior, finding quality, precision/recall, severity accuracy, adjudication, or dataset statistical power. Those require native runs and remain `NOT RUN`.

---

## 5. Native reviewer evaluation status

| Metric | Status | Value | Blocker |
|---|---|---|---|
| Precision | `NOT RUN` | `null` | Provider quotas |
| Recall | `NOT RUN` | `null` | Provider quotas |
| False-positive rate | `NOT RUN` | `null` | Provider quotas |
| Severity accuracy | `NOT RUN` | `null` | Provider quotas |
| Within-one-level severity | `NOT RUN` | `null` | Provider quotas |
| Missed findings | `NOT RUN` | `null` | Provider quotas |
| Reviewer overlap | `NOT RUN` | `null` | Provider quotas |
| Spec vs quality attribution | `NOT RUN` | `null` | Provider quotas |

**Blockers:**

- Antigravity CLI 1.5.17: `RESOURCE_EXHAUSTED` (429) individual quota reached during historical benchmark attempts.
- Claude Code 2.1.331: weekly account quota exhausted; reported reset `2026-12-17T07:00 Asia/Jakarta`.
- No native runtime execution has been performed on hardening commits `44bb97f`/`f5ae049`; historical E2E runs predate them.

`runs` is empty in `evaluation-status.json`; no fabricated reviewer findings or scores are present.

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

Historical reviewer-boundary observations (for example both reviewers running in parallel with read-only tools in prior native E2E runs) are boundary/execution evidence only, not quantitative reviewer accuracy metrics, and predate current uncommitted changes.

---

## 7. Limitations

1. **No native reviewer evaluation has run.** Any precision/recall/severity claim would be fabricated; all metrics are `NOT RUN`/`null`.
2. **Small dataset:** 2 cases, 12 expected findings, 5 known non-findings; manually authored fixtures, not statistically powered.
3. **Hidden-ground-truth adherence is procedural:** the protocol requires hiding `expected-findings.json` from reviewers, but no native harness run has enforced or verified this yet.
4. **Severity labeling is author-assigned:** expected severities are seeded judgments; no second adjudicator has validated them.
5. **No multi-run variance:** no repeated reviewer runs or model/runtime comparison exist.
6. **Current-tree behavior unobserved natively:** quota blockers prevented any native current-tree reviewer execution.
7. **Reviewer independence is architecture-level + historical observation:** deterministic tests pin mandatory read-only roles and non-skippable reviews, but runtime enforcement on current tree is not observed.

---

## 8. Next steps (when quotas allow)

1. Run both reviewers independently on `case-01` and `case-02` snapshots for one fixed runtime/model, with `expected-findings.json` hidden; capture each reviewer's findings list and evidence.
2. Adjudicate matches and false positives using the documented protocol; compute per-role precision, recall, false-positive rate, exact/within-one severity accuracy, missed findings, overlap, and attribution; record only real results in `evaluation-status.json` and `runs`.
3. Repeat across both runtimes in separate campaigns and across multiple runs to estimate variance; do not pool runtime metrics.
4. Expand cases only if concrete coverage gaps are identified; keep fixtures inert and evidence markers deterministic; run `check-dataset.js` after any dataset change.
5. Keep implementation-quality rubric scores (0–5) and reviewer metrics separate; preserve historical legacy 0–10 scores without rescaling.

---

## 9. Status summary and evidence

| Item | Status | Evidence |
|---|---|---|
| Ground-truth dataset files and references | `VERIFIED` | `node benchmark/reviewer-ground-truth/check-dataset.js`; log `/private/tmp/sf-postci-reviewer-ground-truth-check.log` |
| Expected findings evidence markers | `VERIFIED` | Checker matches all 12 findings and 5 non-findings markers against snapshots |
| Native reviewer precision/recall/severity/overlap | `NOT RUN` | `expected-findings.json`/`evaluation-status.json` metrics `null`, runs empty |
| Historical blind implementation quality scores | `PARTIALLY VERIFIED` / legacy single-evaluator evidence | `benchmark/results/baseline-results.json`; `benchmark/results/benchmark-report.md` §3.5 |
| Current-tree native reviewer execution | `BLOCKED` (quota) | `evaluation-status.json` blockers |
| Implementation rubric | `VERIFIED` document; current 0–5 scale, legacy 0–10 preserved | `benchmark/evaluation/quality-rubric.md` |

Evidence paths:

- [`benchmark/reviewer-ground-truth/expected-findings.json`](../benchmark/reviewer-ground-truth/expected-findings.json)
- [`benchmark/reviewer-ground-truth/evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json)
- [`benchmark/reviewer-ground-truth/check-dataset.js`](../benchmark/reviewer-ground-truth/check-dataset.js)
- [`benchmark/reviewer-ground-truth/cases/`](../benchmark/reviewer-ground-truth/cases/)
- `/private/tmp/sf-postci-reviewer-ground-truth-check.log`
- [`docs/improvement-audit.md`](improvement-audit.md)
- [`docs/runtime-reliability-report.md`](runtime-reliability-report.md)
- [`docs/security-hardening-report.md`](security-hardening-report.md)
- [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md)
