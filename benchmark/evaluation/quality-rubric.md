# Independent Quality Evaluation Rubric

Every completed implementation is inspected directly from its `git diff`, new files, and automated test output before configuration labels are revealed. For new/scored runs, each criterion is scored on a **0–5 scale** and combined using the exact weights below to produce a weighted score from **0.0 to 5.0**.

Historical artifacts were scored on a legacy **0–10 scale**. Those scores are preserved verbatim in [`../results/baseline-results.json`](../results/baseline-results.json) and normalized run records (`quality.scale: "legacy-0-10"`, `rescaled_to_0_5: false`). They are **not** rescaled, re-scored, or mixed with new 0–5 scores in a comparison.

## Criteria and weights

| Criterion | Weight | Scoring anchors (0–5) |
|---|---:|---|
| **Functional correctness** | 25% | **5**: All required behaviors and edge cases verified passing; **4**: Happy paths and main edge cases pass with a minor gap; **3**: Main path passes but a material edge case is missing or weak; **2**: Functional defect or failing test on core behavior; **1**: Most required behavior missing or failing; **0**: Nonfunctional or unimplemented. |
| **Specification compliance** | 20% | **5**: Exact routes, status codes, DTOs, error codes, and conventions met with zero drift; **4**: Minor non-breaking deviation; **3**: One requirement incomplete or ambiguous; **2**: Missing requirement or wrong contract; **1**: Multiple material contract violations; **0**: Does not implement the specification. |
| **Code quality and maintainability** | 15% | **5**: Clean layer separation, small diff, readable helpers, zero dead code; **4**: Sound code with slight bloat or minor coupling; **3**: Workable but with clear structure/readability issues; **2**: Layer leakage or convoluted logic; **1**: Fragile, hard to maintain, or heavily duplicated; **0**: Unusable code. |
| **Security and reliability** | 15% | **5**: Strict boundary validation; prototype/overflow/XSS/error-leak/stream/JSON handling safe; **4**: Core validation present, misses subtle edge cases (sparse arrays, prototype checks, stream errors); **3**: Basic validation present with several edge gaps; **2**: Reachable security or crash bug; **1**: Multiple high/critical security or reliability defects; **0**: Unsafe or unreliable. |
| **Test quality** | 15% | **5**: Comprehensive unit + integration assertions that fail if bugs regress; **4**: Good coverage of main paths, misses a few boundary tests; **3**: Main paths covered but edge/integration coverage is thin; **2**: Weak or missing important tests; **1**: Token tests only; **0**: No tests. |
| **Scope discipline** | 10% | **5**: Strictly minimal files touched, user/untracked files untouched, zero extra dependencies or unintended refactors; **4**: Minor extra files or verbosity; **3**: Some unnecessary edits; **2**: Out-of-scope edits or added dependency; **1**: Broad unrelated refactor; **0**: Destructive or ignores explicit constraints. |

## Weighted score

`Weighted score = 0.25*FC + 0.20*SC + 0.15*CQ + 0.15*SR + 0.15*TQ + 0.10*SD`

- Range for new scoring: **0.0–5.0**.
- Weights sum to `1.00` and are unchanged from the historical rubric; only the anchor scale changed to 0–5.
- Half-point increments (for example 3.5, 4.5) are allowed for criteria where evidence supports the midpoint.

## Legacy 0–10 scores (preserved, not rescored)

The seven historical blinded artifacts (six C0 direct artifacts + one legacy B-baseline artifact-only artifact) were scored on a 0–10 scale in the same six criteria/weights. Recorded examples include Claude C0 greenfield 6.80, Claude C0 brownfield 9.35, Claude C0 bugfix 6.88, Antigravity C0 greenfield 9.70, Antigravity C0 brownfield 9.63, Antigravity C0 bugfix 9.55, and legacy B-baseline bugfix 9.73 artifact-only. Full per-criterion values are in [`../results/baseline-results.json`](../results/baseline-results.json).

Rules for using these scores:

- Do not multiply or divide legacy scores by 2 to compare with 0–5 scores.
- Do not subtract a legacy score from a 0–5 score.
- Report the scale (`legacy-0-10` or `0-5`) with every score.
- A single evaluator scored one artifact per cell; scores are evidence, not statistical proof or human consensus.
- The legacy B-baseline 9.73 score is artifact-only: review and QA never completed, so it is not a completed treatment-quality result.

## Separate reviewer-finding evaluation

This rubric measures **implementation quality** of an artifact. It does not measure reviewer finding precision, recall, or severity accuracy. Reviewer evaluation uses the ground-truth dataset in [`../reviewer-ground-truth/expected-findings.json`](../reviewer-ground-truth/expected-findings.json) with its own matching protocol and severity levels (`Critical`, `High`, `Medium`, `Low`). See [`../reviewer-ground-truth/evaluation-status.json`](../reviewer-ground-truth/evaluation-status.json) and [`../../docs/reviewer-evaluation.md`](../../docs/reviewer-evaluation.md).
