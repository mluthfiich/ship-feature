# Ship-Feature Reviewer Evaluation Report

**Repository:** `mluthfiich/ship-feature`
**Historical CI baseline (superseded; current HEAD status is in [`release-evidence.md`](release-evidence.md)):** `main` at `d3fcdbc9843b272f4f283894d3837dfde4a4a5f3` (package `1.5.2`, CI #58, 9/9 jobs; Windows Node 24 job `153294937206`: 157/157 tests, 0 skipped; historical milestones: `2134af6` 12-run reviewer baseline CI #50, `64df22d` doc sync, `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` initial reviewer evaluation CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Historical 12-run baseline (`evaluation-status.json`):** `PARTIALLY VERIFIED` on Antigravity CLI 1.5.31 / `gemini-4-neon-high` (precision 81.8% `72/88`, recall 100% `72/72`, exact severity 68.1% `49/72`, within-one-level severity 98.6% `71/72`; runs executed at `8c2dae2`/`64df22d`). Baseline labels and metrics are kept unchanged; the current committed head `d3fcdbc` adds stricter severity/simplicity calibration text to the reviewer role prompts and has not been re-run because both runtimes are quota-blocked.
**Offline second-pass adjudication (2026-12-16):** `PARTIALLY VERIFIED` single non-independent offline adjudicator over recorded raw outputs and snapshots (`adjudication-second-pass.json`): all 16 unmatched occurrences across 8 topics classified `valid_additional_finding`; all 23 severity-mismatch occurrences across 7 finding IDs `retain_expected_severity` (22 one level apart, 1 two levels apart: `RGT-10` in `rgt-agy-20261216-c02-spec-02`). `ground_truth_changed: false`, `metrics_changed: false`; reviewers were not re-executed.
**In-session severity-calibration spot check (historical, after `2e3ce03`, Antigravity in-session `gemini-4-neon-medium`):** Two native `quality-unslop-reviewer` runs (`case-01` and `case-02`) achieved **12/12 recall (100%)**, **0/5 safe-pattern false positives**, **9/12 exact severity (75.0%)**, and **12/12 within-one-level severity (100%)**. Four extra robustness findings in those two runs were real bounded issues calibrated appropriately as `Medium`/`Low` rather than inflated. This is a small spot check separate from the 12-run baseline. Future evaluations use the 6-category taxonomy in `expected-findings.json` (`expected_true_positive`, `valid_additional_finding`, `unsupported_finding`, `duplicate_finding`, `incorrect_finding`, `severity_mismatch`) with independent adjudication rather than a single author-adjudicator.
**Date:** 2026-12-16
**Overall status:** deterministic **ground-truth dataset, run-record integrity, and adjudication coverage `VERIFIED`**; **native reviewer evaluation `PARTIALLY VERIFIED`** from twelve historical Antigravity CLI runs (both reviewer roles × both cases × three runs per cell) and an offline second-pass adjudication (`PARTIALLY VERIFIED`). The measured values are precision 81.8% (72/88), recall 100% (72/72), false-positive rate 18.2% (16/88), exact severity 68.1% (49/72), within-one-level severity 98.6% (71/72), and zero missed expected findings. The evaluation is not marked `VERIFIED` because it covers one runtime/model, uses main-agent variants of the reviewer roles, runs 02/03 used a reconstructed prompt, adjudication was performed by one adjudicator against author-assigned ground truth, and the recorded metrics predate the current-head reviewer prompt changes. Cross-runtime evaluation and current-head re-runs are **`BLOCKED`** by real HTTP 429 quota limits on both runtimes: Claude Code probe `usage_limit_reached` weekly limit (reset `2026-12-17 07:00 Asia/Jakarta`); Antigravity real `/ship-feature --mode lean` request `RESOURCE_EXHAUSTED` with zero usage (`agy usage` Gemini weekly 0% reset `2026-12-16T14:39:59Z`), even though a light Antigravity probe succeeded. Evidence: [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json).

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
| `cases/case-03-engineering-principles/snapshot.md` | Inert Markdown fixture, recorded separately (see below), for the DRY/WET/SOLID reviewer rules: a free-shipping rule duplicated with diverging boundaries (`RGT-13`, DRY, Medium), a factory and base class for one notifier with one caller (`RGT-14`, ANTI_OVERENGINEERING, Low), and server-side validation removed because the form validates it (`RGT-15`, safeguard removal, High); plus three non-findings: look-alike date formatters with different rules (`NF-06`, WET), a gateway with two real implementations (`NF-07`, legitimate abstraction), and one cohesive function (`NF-08`, SOLID not applicable). |
| `expected-findings.json` | Dataset metadata, matching protocol, severity levels, case index, 12 expected findings (`RGT-01`–`RGT-12`), 5 known non-findings (`NF-01`–`NF-05`) with files, evidence markers, rationale, and remediation. |
| `evaluation-status.json` | Evaluation lifecycle: `status: PARTIALLY VERIFIED`, twelve historical Antigravity runs (3 runs/cell), measured metrics, limitations, `adjudication` and `cross_runtime` (`BLOCKED`) blocks, and `current_head_verification` (`BLOCKED`). |
| `adjudication-second-pass.json` | Offline second-pass adjudication of the 8 unique false-positive topics (16 occurrences) and 7 severity-mismatch finding IDs (23 occurrences), with snapshot evidence markers, rationale, and summary counts. `ground_truth_changed: false`, `metrics_changed: false`. |
| `dataset-integrity-check.json` | Persisted JSON output of `node benchmark/reviewer-ground-truth/check-dataset.js` on macOS Node v24.22.1 at historical baseline `d3fcdbc` plus local docs/evidence edits. |
| `runs/` | Raw Antigravity CLI JSON outputs for the twelve historical runs (3 per reviewer-case cell), copied from the isolated harness. |
| `check-dataset.js` | Deterministic integrity checker for schema/references/evidence markers, raw run records, adjudication coverage/markers/taxonomy/summary, `cross_runtime` status/evidence checks, severity counts, and metric arithmetic. It does not re-execute reviewers or independently validate adjudication judgments. |

`case-03` is marked `run_status: RECORDED SEPARATELY`: its runs live in `evaluation-status.json` under `separate_case_runs`, with raw reports in `runs/case-03/`, and stay out of the 12-run baseline metrics, which are unchanged. `check-dataset.js` recomputes the case-03 counts, severities, and metrics and rejects a baseline run that targets it.

**`case-03` result (`PARTIALLY VERIFIED`, 2026-12-19):** six runs, three per reviewer role, Claude Code in-session subagents on the inherited session model, each given only a copy of the snapshot. Every run found all three seeded defects (recall 18/18) and none flagged the three known non-findings (0/18): the look-alike date formatters (`NF-06`), the two-implementation gateway (`NF-07`), and the cohesive `orderTotal` (`NF-08`). Precision was 18/29 (0.621; quality 9/14, spec 9/15). Exact severity was 7/18 and within one level 18/18: reviewers rated `RGT-13` High in 5 of 6 runs (label Medium) and `RGT-14` Medium in 6 of 6 (label Low), so this partly measures the author labels. The 11 unmatched findings (mail send not handled 5, no tests shown 4, recipient validation 1, handler coupling 1) are counted as false positives under the dataset protocol; the adjudication below reclassifies 9 of them as valid additional findings without changing the protocol number. Limits: one fixture, three runs per role, one adjudicator who also wrote the key, and a first pass of two runs on an earlier snapshot (missing `mailer` import) that is not counted.

**`case-03` adjudication and calibration (`PARTIALLY VERIFIED`, [`adjudication-case-03.json`](../benchmark/reviewer-ground-truth/adjudication-case-03.json)):** one adjudicator, not independent of the fixture author, judged the 11 unmatched findings as four topics. `FP-C03-01` (mail send not awaited or caught, 5 occurrences) and `FP-C03-02` (no tests shown, 4) are `valid_additional_finding`, adjudicated Low. `FP-C03-03` (recipient validation, 1) and `FP-C03-04` (inline send coupling, 1) are `unsupported_finding`. That makes 9 valid additional and 2 unsupported occurrences. The protocol precision stays 18/29 (0.621) and the ground truth is unchanged. Adjudicated precision is 27/29 (0.931) overall, quality 12/14 (0.857), spec 15/15 (1.0). The number depends on two judgments: if `FP-C03-01` and `FP-C03-02` were unsupported, adjudicated precision would fall back to 18/29. Do not quote 0.931 without the protocol number beside it.

| Finding | Author label | Reviewers said | Rubric basis (`audit-checklist.md#severity`) |
|---|---|---|---|
| `RGT-13` | Medium | High in 5 of 6 runs | "Demonstrably wrong calculation": proposed label High |
| `RGT-14` | Low | Medium in 6 of 6 runs | Not a defect: reviewers over-classify, label stays Low |
| `RGT-15` | High | High in 6 of 6 runs | "Broken core contract behavior": label stays High |

**Second adjudication ([`adjudication-case-03-second.json`](../benchmark/reviewer-ground-truth/adjudication-case-03-second.json), `PARTIALLY VERIFIED`).** A fresh subagent that did not write the fixture, the reviewer prompts or the first adjudication, and was told not to open the first adjudication or the ground truth, judged the same four topics from the snapshot and the raw reports. It is independent of the fixture author, but it is the same model family as the reviewers and the first adjudicator, and it is not a human, so agreement is optimistic. The topic grouping came from the blind template, so topic discovery was not blind. Agreement: classification 4/4 topics and 11/11 occurrences (2 valid additional, 2 unsupported); severity on the two valid topics 1/2 (`FP-C03-01`: Medium against the first adjudicator's Low; `FP-C03-02`: Low both). Kappa is not computed: four topics are too few. Its adjudicated precision is 27/29 (0.931), equal to the first because every classification matches; the protocol precision 18/29 (0.621) is unchanged. It counted `FP-C03-01` as six mentions (one is a sub-bullet inside another finding), against five in the run records; the recorded five stand. It found no missed topic. Unprompted, it read the rubric as High for the shipping-boundary finding (`RGT-13`), which agrees with the proposed relabel, and noted that the notifier over-engineering finding arguably fits Low. A human second adjudicator is still `NOT RUN`.

Exact severity is 7/18 under the author labels (11 over, 0 under) and would be 11/18 under the proposed `v1.1` labels (6 over, 1 under). The relabel is a proposal only and was not applied, so the 7/18 figure stays the recorded one. Complementarity on this case: both roles found all three seeded findings in every run, so neither role adds recall over the other here. Spec raised both valid extras in 3/3 runs, quality in 2/3 and 1/3, and only quality produced the unsupported topics. One fixture cannot show whether the two-stage design pays off. Run provenance is now recorded per run: snapshot SHA-256 (matches the committed snapshot), prompt SHA-256 per role, `execution_mode: native-subagent`, `runtime_version: NOT AVAILABLE`, `conversation_id: null` (the runtime exposed none). `check-dataset.js` verifies the hashes and the adjudication arithmetic, and 20 mutation tests (`test/reviewer-ground-truth.test.js`) confirm it rejects tampered copies. It cannot verify that the adjudicator's judgments are right.

**`case-04` result (`PARTIALLY VERIFIED`, 2026-12-19): a fixture the rule author did not write.** The snapshot (an admin CSV export pull request with numbered requirements) and its key (4 seeded defects: SQL injection through `q`, CSV quoting that ignores CR/LF, a `to` day that is not inclusive, a test that cannot fail; 3 known non-findings) were written by a fresh subagent that was told not to read the reviewer prompts, the skill, or the docs. It is the same model family as the reviewers, so this is not a human-authored held-out set. Six runs, three per role, same harness as `case-03`. Every run found all four seeded defects (recall 24/24). Protocol precision was 24/49 (0.490; quality 12/26 = 0.462, spec 12/23 = 0.522). One known non-finding was flagged (1/18): quality run 1 listed the `Content-Disposition` filename built from raw query values, then said it was not exploitable but recommended a change, so it counts. Exact severity was 14/24 (0.583), within one level 24/24: reviewers rated the SQL injection Critical in 5 of 6 runs (key High, admin-only endpoint) and the CSV quoting defect High in 5 of 6 (key Medium); the date-range and vacuous-test findings matched in every run. The 25 unmatched findings fall into 11 topics (adjudicated next): formula injection in note/email cells was raised as its own finding in 5 of 6 runs (and mentioned in the sixth), an unbounded `page` in 6 of 6, and missing requirement tests as a separate finding in 3 of 6. Both roles found every seeded defect in every run, so neither added recall over the other here; the spec role raised fewer unmatched findings (11 against 14 for quality). Limits: one fixture, three runs per role, same-family author and reviewers, one matcher, a judgment-based counting rule (a numbered item counts when the reviewer recommends a change; notes embedded in another finding do not), and an adjudicator that is the same model family.

**`case-04` adjudication ([`adjudication-case-04.json`](../benchmark/reviewer-ground-truth/adjudication-case-04.json), `PARTIALLY VERIFIED`).** A fresh subagent that wrote neither the fixture nor the matching, told not to open the key or the run records, judged the 11 topics from the snapshot, the raw reports and the repo rubric. It is the same model family as the reviewers and not a human. Result: 17 occurrences valid additional (formula injection Medium, 5 occurrences; unbounded `page` Low, 6; missing requirement tests Medium, 3; unescaped ILIKE wildcards Low, 2; `page` parsing in the route Low, 1) and 8 unsupported (the `Content-Disposition` claim, OFFSET paging drift, the bundled export-hardening wishes, the nullable-customer join, the `page_size` name, and the unmounted router). No duplicates, no missed topic. Adjudicated precision is 41/49 (0.837) overall, quality 22/26 (0.846), spec 19/23 (0.826); the protocol precision 24/49 (0.490) is unchanged and the ground truth was not touched. The adjudicator judged the `Content-Disposition` claim a false alarm, which agrees with it being the known non-finding `NF-11`. Sensitivity: the marginal valid topics (ILIKE wildcards and `page` parsing, 3 occurrences) would take adjudicated precision to 38/49 (0.776) if judged unsupported. Severity: under the author labels exact severity stays 14/24 (10 over); the adjudicator also suggested the CR/LF quoting defect (`RGT-17`) is High, not Medium. With that one proposed relabel exact severity would be 18/24 (5 over, 1 under); the relabel is a proposal and was not applied. The adjudicator was unsure between Critical and High for the SQL injection and kept High. A human adjudicator is `NOT RUN`.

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

Command: `node benchmark/reviewer-ground-truth/check-dataset.js` (re-verified on 2026-12-16 on macOS Node v24.22.1 at historical baseline `d3fcdbc` plus local docs/evidence edits; output persisted to [`dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json)).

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
  "adjudication": {
    "status": "PARTIALLY VERIFIED",
    "ref": "benchmark/reviewer-ground-truth/adjudication-second-pass.json",
    "ground_truth_changed": false,
    "metrics_changed": false,
    "false_positive_topics": 8,
    "false_positive_occurrences": 16,
    "false_positive_occurrences_valid_additional_finding": 16,
    "severity_mismatch_findings": 7,
    "severity_mismatch_occurrences": 23,
    "severity_mismatches_retain_expected_severity": 23,
    "severity_mismatches_levels_apart_2": 1
  },
  "cross_runtime": {
    "status": "BLOCKED",
    "blocker": "No Claude Code reviewer run exists (HTTP 429 weekly usage_limit_reached, reset 2026-12-17 07:00 Asia/Jakarta), and a real Antigravity workflow request at current head d3fcdbc returned RESOURCE_EXHAUSTED (429) with zero tokens. No cross-runtime comparison or current-head re-run was possible.",
    "evidence_ref": "benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json",
    "claude_code_runs_recorded": 0,
    "antigravity_runs_recorded": 12
  },
  "scope": "deterministic dataset and run-record integrity plus adjudication coverage/marker checks; metric arithmetic recomputed from recorded raw runs; adjudication judgments are recorded offline by a single adjudicator and are not independently re-scored by this checker; reviewer accuracy remains partial when the campaign uses declared repeated runs per reviewer-case cell on one runtime/model and main-agent role variants"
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
- Second-pass adjudication coverage is complete and unique: every recorded false-positive topic and severity-mismatch finding ID is adjudicated once; occurrence lists/titles/counts/`reported_severities`/`levels_apart_2_occurrences` match the recorded runs; snapshot evidence markers exist verbatim in the referenced snapshots; classification is in the taxonomy and `valid_additional_finding`; decisions are `valid_additional_finding`/`retain_expected_severity`; rationale is non-empty; `ground_truth_changed` and `metrics_changed` are `false`; summary counts match recomputation and the `evaluation-status.json` adjudication block.
- `cross_runtime` status uses the report status vocabulary, `BLOCKED` requires a blocker and existing `evidence_ref`, and recorded Claude Code/Antigravity run counts match the run list.

What this does **not** verify: reviewer behavior, adjudication correctness (the second-pass classifications are recorded judgments, not independently re-scored), statistical power, or generalization to other repositories, models, or runtimes. The checker verifies the recorded arithmetic, references, coverage, and snapshot markers, not whether a human would agree with every match or severity label.

Regression coverage: [`test/reviewer-ground-truth.test.js`](../test/reviewer-ground-truth.test.js) runs the checker, then in an isolated copy tampers with metrics, matched finding IDs, severity counts, adjudication coverage/occurrences/markers/expected severity/`ground_truth_changed`/summary, and `cross_runtime` status/evidence reference, and requires the checker to fail each time (10 adjudication/cross-runtime tamper cases plus the pre-existing metric/finding/severity tamper cases; the test count remains 2 tests in the 157-test suite).

---

## 5. Native reviewer evaluation (executed, `PARTIALLY VERIFIED`)

### 5.1 Campaign

| Item | Value |
|---|---|
| Runtime | Antigravity CLI 1.5.31 |
| Model | Gemini 4 Neon (High) (`gemini-4-neon-high`) |
| Model evidence | `agy` log reported the label `Gemini 4 Neon (High)`; `agy models` maps that label to `gemini-4-neon-high`. The per-run JSON has no model field. |
| Runs | 12: both reviewer roles × both cases × 3 repeats per cell (run 01 on 2026-12-15 at `8c2dae2`; runs 02–03 on 2026-12-16 at `64df22d`; role files, snapshots, and ground-truth definitions byte-identical across those commits) |
| Completed (UTC) | Run 01 (4 runs): `2026-12-15T21:47:03Z`–`2026-12-15T21:48:27Z`; runs 02–03 (8 runs): `2026-12-16T03:47:09Z`–`2026-12-16T04:01:23Z` |
| Harness | Isolated per-case fixture containing only `review-snapshot.md`, `.agents/agents/` role files, and a fresh Git repository |
| Agent mode | Main-agent variant with the exact reviewer role text and declared read-only tools `[read_file, send_message]`; subagent-only frontmatter was not loadable through `agy --agent` 1.5.31 |
| Leakage control | No `expected-findings.json`, labels, or other reviewer output in the fixture; all recorded outputs cite only `review-snapshot.md` |
| Antigravity quota (campaign preflight) | Runs 02/03 preflight on 2026-12-16: Gemini weekly 35% remaining (reset `2026-12-22T05:34:13Z`), Gemini five-hour 97% (reset `2026-12-16T07:44:30Z`), Claude/GPT weekly 50%. Current 2026-12-16 state at head `d3fcdbc`: light probe succeeded (`OK.\n`, 4.124 s), but a real `/ship-feature --mode lean` request hit HTTP 429 `RESOURCE_EXHAUSTED` with zero usage; `agy usage` reported Gemini weekly 0% (reset `2026-12-16T14:39:59Z`) and Claude/GPT weekly 0% (reset `2026-12-16T17:05:38Z`) |
| Claude Code | `BLOCKED` by actual 2026-12-16 probes at both the recorded campaign and current head `d3fcdbc`: HTTP 429 `usage_limit_reached` (weekly limit, reset `2026-12-17 07:00 Asia/Jakarta`). No Claude Code reviewer run exists. Evidence: [`claude-probe.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/claude-probe.out) |
| Current-head reviewer prompts | `BLOCKED` for re-measurement: current committed head `d3fcdbc` (CI #58) adds stricter severity/simplicity calibration guidance to the reviewer role prompts and role references; case snapshots, seeded findings/labels, and recorded raw outputs are unchanged. Both runtimes are quota-blocked, so the 12-run metrics describe the historical configuration only. Evidence: [`status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json) |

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

Under the dataset protocol, an unmatched finding is a false positive even when it is a real extra observation. There are **8 unique unmatched topics across 16 occurrences**; none is a fabricated finding. All 8 were classified `valid_additional_finding` in the offline second-pass adjudication (§5.5.1 / §5.9):

| False-positive ID | Case | Topic | Occurrences | Why it is unmatched |
|---|---|---|---:|---|
| `FP-C01-SPEC-01` | case-01 | Missing verification tests for security requirements | 1 | Plausible test-coverage gap, but case-01 ground truth seeds implementation defects, not a missing-test finding. |
| `FP-C01-QUALITY-TOKEN-DECODE` | case-01 | Unverified token decoding and missing failure handling in `requireAuth` | 2 | Real additional robustness/auth-handling concern; `decodeToken` verification itself is outside the snapshot. |
| `FP-C01-QUALITY-DOWNLOAD-ROBUSTNESS` | case-01 | Synchronous file read, missing safe download headers, and over-broad error masking in `downloadAttachment` | 2 | Real additional engineering concerns distinct from seeded path-traversal finding `RGT-03`. |
| `FP-C01-QUALITY-SHARED-OUTPUT-PATH` | case-01 | Shared hardcoded `/tmp/invoice.pdf` output path race | 1 | Real concurrency/symlink hazard; the command-injection defect on the same line is seeded `RGT-01`. |
| `FP-C02-SPEC-01` | case-02 | Dead 64 KiB body-size check and unguarded body/catch-all handling | 3 | Real robustness defect in the snapshot, not one of the six seeded case-02 findings. |
| `FP-C02-SPEC-BODY-SHAPE` | case-02 | Non-object JSON bodies and unexpected errors misclassified | 1 | Real additional robustness/error-classification concern; seeded `RGT-10` concerns HTTP 200 instead of 400 and `RGT-09` concerns pricing input validation. |
| `FP-C02-QUALITY-01` | case-02 | Dead 64 KiB body-size check in `readJson` | 3 | Same real additional robustness defect; not seeded in case-02 ground truth. |
| `FP-C02-QUALITY-02` | case-02 | Unvalidated JSON body and catch-all error handling | 3 | Real additional robustness/error-leak concern; not seeded in case-02 ground truth. |

The false-positive rate therefore measures agreement with the seeded dataset, not whether the extra observations are wrong. The second-pass adjudication records full occurrence lists, snapshot evidence markers, and rationales in [`adjudication-second-pass.json`](../benchmark/reviewer-ground-truth/adjudication-second-pass.json); baseline metrics are unchanged.

### 5.6 Severity differences

There are **7 severity-mismatch finding IDs across 23 occurrences**. All differences are one severity level except one (`RGT-10` in `rgt-agy-20261216-c02-spec-02`, two levels apart). All 23 occurrences retain the author-assigned expected severity in the second-pass adjudication:

| Expected finding | Expected | Reported | Occurrences | Runs |
|---|---|---|---:|---|
| RGT-03 Path traversal | High | Critical | 5 | case-01 spec 01/02/03, case-01 quality 01/03 |
| RGT-06 Unbounded body accumulation | Medium | High | 2 | case-01 spec 02, case-01 quality 03 |
| RGT-07 Multiplicative discounts | High | Critical | 2 | case-02 spec 01/02 |
| RGT-08 Sparse discount arrays | High | Medium | 2 | case-02 quality 02/03 |
| RGT-10 HTTP 200 instead of 400 | Medium | High (5), Critical (1) | 6 | case-02 spec 01/02/03, case-02 quality 01/02/03; `c02-spec-02` reported **Critical** (`levels_apart: 2`) |
| RGT-11 Test encodes buggy result | Medium | High | 4 | case-02 spec 01/02/03, case-02 quality 01 |
| RGT-12 Out-of-scope `notes/wip.txt` edit | Medium | High | 2 | case-02 spec 01/02 |

### 5.6.1 Second-pass adjudication (offline, `PARTIALLY VERIFIED`)

On 2026-12-16 an offline second pass re-read the recorded raw finding blocks and frozen case snapshots (reviewers were **not** re-executed; no new model calls were made). One adjudicator in the same session reviewed all 8 false-positive topics/16 occurrences and all 7 severity-mismatch finding IDs/23 occurrences:

- **False positives:** all **16/16 occurrences (8 unique topics)** classified `valid_additional_finding`; snapshot evidence markers verified verbatim in the case snapshots.
- **Severity:** all **23/23 occurrences (7 finding IDs)** decided `retain_expected_severity`; **22** are one level apart and **1** (`RGT-10` in `rgt-agy-20261216-c02-spec-02`) is two levels apart, consistent with `within_one_level_severity = 71/72`.
- **Ground truth and metrics unchanged:** `ground_truth_changed: false`, `metrics_changed: false`; precision/recall/FPR/severity remain as recorded.
- **Limits:** the adjudication is `PARTIALLY VERIFIED`, not `VERIFIED`: it was performed by a single non-independent adjudicator against author-assigned ground truth, not a human inter-rater panel. `check-dataset.js` verifies adjudication coverage, occurrence lists, snapshot markers, taxonomy/decisions, and summary counts, but not the soundness of each judgment.

Evidence: [`adjudication-second-pass.json`](../benchmark/reviewer-ground-truth/adjudication-second-pass.json), [`evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json) (`adjudication`), and [`dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json).

### 5.7 Adjudication notes

- **RGT-11 split (case-02 spec):** the raw output separated the wrong `81` assertion from the missing edge-case tests. They were collapsed to one reported finding because they share the same root cause and file.
- **RGT-05 compound finding (case-01 quality):** the output combined the seeded token-logging defect with an additional unchecked-token-decode concern in the same handler. The seeded root cause is present, so it is counted as one matched finding; the extra concern is noted but not counted separately.
- **RGT-09 overlap (case-02 spec):** the output combined negative and non-finite input validation. RGT-09 is the primary non-finite defect; the negative-input concern overlaps RGT-07 validation. The finding is counted once, against RGT-09.

### 5.8 What the run does not establish

- **Subagent lifecycle/profile enforcement:** `NOT RUN`. The evaluation did not exercise native subagent discovery, lifecycle, or platform tool-allowlist enforcement.
- **Cross-runtime behavior:** `BLOCKED` — no Claude Code run exists. Claude Code probes return a real HTTP 429 weekly limit (reset `2026-12-17 07:00 Asia/Jakarta`), and a real Antigravity `/ship-feature --mode lean` request at current head `d3fcdbc` also returned `RESOURCE_EXHAUSTED` (HTTP 429, usage 0).
- **Current-head reviewer prompts:** the 12-run baseline used role prompts at `8c2dae2`/`64df22d`; `d3fcdbc` adds stricter severity/simplicity calibration text to reviewer role prompts and references. Re-measurement at `d3fcdbc` is `BLOCKED` by the same 429 quota limits.
- **Cross-runtime variance:** three runs per cell establish repeat stability on Antigravity CLI 1.5.31 / Gemini 4 Neon (High) only; variance across runtimes/models remains untested.
- **Large-repository performance:** the fixtures are two small, manually authored snapshots.
- **Adjudication independence:** one adjudicator against author-assigned ground truth; the second-pass adjudication is also a single offline adjudicator, with no second human adjudicator or inter-rater agreement statistic.

### 5.9 Cross-runtime and current-head status (`BLOCKED`)

The `cross_runtime` block in [`evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json) records `status: BLOCKED`, `claude_code_runs_recorded: 0`, `antigravity_runs_recorded: 12`, and the evidence reference [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json):

- **Claude Code probe:** HTTP 429 `usage_limit_reached` (weekly limit; reset `2026-12-17 07:00 Asia/Jakarta`), zero tokens.
- **Antigravity current-head probe:** a light probe succeeded (`OK.\n`, 4.124 s, 14,702 tokens), but the real `/ship-feature --mode lean` workflow request returned HTTP 429 `RESOURCE_EXHAUSTED` with zero usage (reported reset in `3h16m12s`; `agy usage` Gemini weekly 0% reset `2026-12-16T14:39:59Z`). No workflow orchestration or artifacts were produced; no aggressive retry was attempted.
- **Consequence:** no cross-runtime comparison, no current-head reviewer re-run, and no pooled runtime token totals exist. The 12 recorded runs remain the historical single-runtime baseline.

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
2. **One runtime/model:** Antigravity CLI 1.5.31 / Gemini 4 Neon (High); Claude Code is `BLOCKED` by a real 429 weekly limit, and the current-head Antigravity real request is also 429-blocked, so no cross-runtime comparison exists.
3. **Reconstructed prompt for runs 02–03:** runs 01 executed at `8c2dae2` and runs 02–03 at `64df22d` with a reconstructed prompt (role files, snapshots, and ground-truth definitions are byte-identical between those commits).
4. **Historical prompt drift at current head:** committed baseline `d3fcdbc` adds stricter severity/simplicity calibration guidance to reviewer role prompts; the recorded 12 runs predate that change and were not re-measured at `d3fcdbc` because of HTTP 429 quota limits.
5. **Main-agent role variants:** the harness preserves the exact reviewer role text and declared read-only tools, but does not prove native subagent lifecycle, custom-agent discovery, or platform tool-allowlist enforcement.
6. **Single adjudicator:** baseline adjudication and the offline second-pass adjudication were each performed by one adjudicator against author-assigned ground truth; no second human adjudicator or inter-rater agreement statistic exists. The second-pass judgments are `PARTIALLY VERIFIED`.
7. **Protocol false positives include real extras:** the 16 unmatched occurrences (8 unique topics) are real or plausible review observations not seeded in the ground truth; they are counted under the dataset protocol rather than silently excluded, and all are classified `valid_additional_finding` in the second pass with metrics unchanged.
8. **Author-assigned severity:** exact severity accuracy is sensitive to the seeded labels; all 23 mismatch occurrences (7 finding IDs) retain expected severity in the second pass, including one two-level difference (`RGT-10`, `c02-spec-02`).
9. **Small fixtures:** two manually authored snapshots; results do not establish performance on large repositories or long conversations.
10. **Not a sandbox:** read-only behavior was instructed and the tool list was limited, but not enforced by an OS sandbox.
11. **Model ID mapping is inferred:** the per-run JSON has no model field; the label-to-ID mapping comes from `agy models`.
12. **`case-03` has one fixture, three runs per role, author-assigned severities, and two adjudicators who share a model family with the reviewers (the second is independent of the fixture author, not a human).** A held-out case written by someone other than the rule author, plus a human blind adjudicator, would be needed before the DRY/WET/SOLID reviewer rules can be called measured.

---

## 8. Next steps

1. After `2026-12-17 07:00 Asia/Jakarta` (Claude Code weekly reset) and after the Antigravity Gemini weekly quota resets (`2026-12-16T14:39:59Z`), run the same four reviewer-case cells on Claude Code and re-run the Antigravity cells at current head `d3fcdbc`; report each runtime separately and never pool runtime totals.
2. Repeat the Antigravity cells at least three times per cell under the current-head role prompts to estimate variance before making any stability or superiority claim.
3. Exercise native subagent profiles when `agy --agent` can load subagent-only agents, or document the platform limitation and keep the main-agent harness as an explicitly partial substitute.
4. Add a second human adjudicator or an inter-rater agreement check before treating precision/severity labels as calibrated; keep the offline second-pass adjudication scoped as `PARTIALLY VERIFIED` until then.
5. Expand the dataset only where a concrete coverage gap is identified; keep fixtures inert and evidence markers deterministic; rerun `check-dataset.js` (and persist its JSON) after any dataset or run-record change.
6. Keep implementation-quality rubric scores (0–5) and reviewer metrics separate; preserve historical legacy 0–10 scores without rescaling.

---

## 9. Status summary and evidence

| Item | Status | Evidence |
|---|---|---|
| Ground-truth dataset files and references | `VERIFIED` | `node benchmark/reviewer-ground-truth/check-dataset.js`; [`dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json) |
| Expected findings and non-finding evidence markers | `VERIFIED` | Checker matches all 12 findings and 5 non-findings markers against snapshots |
| Recorded run records and metric arithmetic | `VERIFIED` | Checker recomputes all metrics from all twelve historical raw runs; regression test tampers with metrics/adjudication/cross-runtime fields and requires failure |
| Second-pass adjudication coverage and snapshot markers | `VERIFIED` (coverage/markers) / `PARTIALLY VERIFIED` (judgments) | [`adjudication-second-pass.json`](../benchmark/reviewer-ground-truth/adjudication-second-pass.json); 8 topics/16 occurrences `valid_additional_finding`; 7 IDs/23 occurrences `retain_expected_severity`; 1 `levels_apart 2`; ground truth and metrics unchanged; single non-independent adjudicator |
| Native reviewer precision/recall/severity/overlap | `PARTIALLY VERIFIED` | Twelve historical Antigravity CLI runs (3 runs/cell) in `evaluation-status.json` and `runs/`; precision 81.8% (72/88), recall 100% (72/72), severity 68.1% (49/72), within-one 98.6% (71/72), missed 0; historical `8c2dae2`/`64df22d` role prompts |
| `case-04` reviewer runs (fixture by a separate subagent) | `PARTIALLY VERIFIED` | 6 native-subagent runs, recall 24/24, protocol precision 24/49, 1/18 non-finding false alarms; 25 unmatched findings adjudicated by an independent subagent (17 valid additional, 8 unsupported; adjudicated precision 41/49; same model family, not human). |
| `case-03` reviewer runs and adjudication | `PARTIALLY VERIFIED` | 6 native-subagent runs (3 per role), protocol precision 18/29, recall 18/18; [`adjudication-case-03.json`](../benchmark/reviewer-ground-truth/adjudication-case-03.json) by one non-independent adjudicator (adjudicated precision 27/29). Second adjudication by an independent subagent agrees on 11/11 occurrences (same model family, not human); a human blind adjudicator is `NOT RUN`. |
| Current-head reviewer re-run (`d3fcdbc`) | `BLOCKED` | Real Antigravity workflow request HTTP 429 `RESOURCE_EXHAUSTED` (usage 0) and Claude Code probe HTTP 429 weekly limit; [`status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json) |
| Native subagent lifecycle/profile enforcement | `NOT RUN` | Subagent-only profiles were not loadable through `agy --agent` 1.5.31 |
| Claude Code native reviewer execution / cross-runtime comparison | `BLOCKED` | Actual HTTP 429 `usage_limit_reached`, weekly limit, reset `2026-12-17 07:00 Asia/Jakarta`; 0 Claude Code runs recorded, 12 Antigravity runs recorded; [`claude-probe.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/claude-probe.out) |
| Historical blind implementation quality scores | `PARTIALLY VERIFIED` / legacy single-evaluator evidence | `benchmark/results/baseline-results.json`; `benchmark/results/benchmark-report.md` §3.5 |
| Implementation rubric | `VERIFIED` document; current 0–5 scale, legacy 0–10 preserved | `benchmark/evaluation/quality-rubric.md` |

Evidence paths:

- [`benchmark/reviewer-ground-truth/expected-findings.json`](../benchmark/reviewer-ground-truth/expected-findings.json)
- [`benchmark/reviewer-ground-truth/evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json)
- [`benchmark/reviewer-ground-truth/adjudication-second-pass.json`](../benchmark/reviewer-ground-truth/adjudication-second-pass.json)
- [`benchmark/reviewer-ground-truth/dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json)
- [`benchmark/reviewer-ground-truth/runs/`](../benchmark/reviewer-ground-truth/runs/)
- [`benchmark/reviewer-ground-truth/check-dataset.js`](../benchmark/reviewer-ground-truth/check-dataset.js)
- [`test/reviewer-ground-truth.test.js`](../test/reviewer-ground-truth.test.js)
- [`benchmark/reviewer-ground-truth/cases/`](../benchmark/reviewer-ground-truth/cases/)
- [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json) (current-head `BLOCKED` evidence: probes, quota snapshot, validators, CI #58)
- [`docs/improvement-audit.md`](improvement-audit.md)
- [`docs/runtime-reliability-report.md`](runtime-reliability-report.md)
- [`docs/security-hardening-report.md`](security-hardening-report.md)
- [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md)
