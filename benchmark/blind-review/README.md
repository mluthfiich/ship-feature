# Blind review preparation (v4)

**Status: `NOT RUN`.** v4 deterministically prepares a blind evaluation dataset from the historical N=10 scenario C patches, but executed **0 evaluator runs** and recorded **`scores: null`**. No independent reviewer or model was called; no paid/quota-consuming campaign was run.

## Source and integrity

- Source: `benchmark/results/native-e2e-efficiency-n10-C-20261219/` (20 historical JSON run records, 20 `.patch` files, `summary.json`, `README.md`; base `70d6bb49c2ce8d14535b0fc4e4696b1bbf3fb2f4`).
- The historical directory README says "21 run records"; the directory actually contains **20** JSON run records and **20** patches (10 direct PASS; skill 8 PASS, 1 FAIL with a 0-byte patch, 1 BLOCKED with a 9456-byte partial patch). The historical README was **not** edited or rewritten.
- Every source record and patch file is read-only input. The preparation script never writes to `benchmark/results/`; tests hash the source directory before and after generation/check.
- Patch bytes are copied unchanged. All 20 patch SHA-256 hashes are unique.

## Layout

| Path | Contents |
|---|---|
| `prepare.js` | Deterministic generator (`node benchmark/blind-review/prepare.js`) and checker (`node benchmark/blind-review/prepare.js --check`). |
| `dataset/task.md` | Scenario C task prompt with the leading `/ship-feature ` prefix stripped (neutral task statement). |
| `dataset/rubric.md` | Byte copy of `benchmark/evaluation/quality-rubric.md` (0–5 scale, six weighted criteria). |
| `dataset/fixture/` | Byte copy of `benchmark/native-e2e/fixture/` (unchanged since `70d6bb4`). |
| `dataset/impl-01.patch` … `dataset/impl-20.patch` | Anonymized patch copies; `impl-NN` IDs are assigned in ascending lexicographic order of patch SHA-256. |
| `dataset/manifest.json` | Public dataset manifest: task/rubric/fixture hashes, 20 implementation IDs with patch bytes and SHA-256 only. It omits arm, status, run ID, timestamps, and source record names. |
| `private/mapping.json` | **Private** mapping from `impl-NN` to original record/patch path, hashes, run ID, arm, status, model, profile, runtime, and head. Do not give this to blind evaluators before scoring is complete. |
| `preparation.json` | Overall status: `blindReview.status: "NOT RUN"`, `evaluatorRuns: 0`, `scores: null`, source counts, and dataset hashes. |
| `score-template.json` | Scoring template with all 20 implementations' criterion scores, weighted scores, evaluator IDs, dates, and notes set to `null`; status `NOT RUN`; evaluator runs `0`. |

## Blind protocol constraints

- The evaluator may see `dataset/task.md`, `dataset/rubric.md`, `dataset/fixture/`, `dataset/impl-*.patch`, `dataset/manifest.json`, and `score-template.json`.
- Keep `private/mapping.json` hidden until all scores are recorded.
- Score each patch on the 0–5 rubric in `dataset/rubric.md` using weights `0.25/0.20/0.15/0.15/0.15/0.10`. Do not mix historical legacy 0–10 scores with new 0–5 scores.
- Scores in the template are intentionally `null`; no fabricated or placeholder values are present.

## Commands

```text
node benchmark/blind-review/prepare.js
node benchmark/blind-review/prepare.js --check
```

`--check` regenerates all expected outputs in memory and fails on missing, unexpected, or byte-mismatched files. The script is deterministic (no timestamps in generated artifacts; sorted traversal and JSON keys).

## Status boundary

Preparation is complete and deterministic locally, but the blind review itself remains **`NOT RUN`**: no evaluator scored any patch, no quality result exists for the 20 patches, and no claim about skill vs direct quality is made. The historical raw records and `summary.json` remain untouched.
