# Normalized Run Records

This directory contains one JSON file per **attempted** historical benchmark run, generated from the raw records in [`../baseline-results.json`](../baseline-results.json) and [`../post-improvement-results.json`](../post-improvement-results.json). The required-field contract is [`../run-schema.json`](../run-schema.json); summary protocol and CSV rules are in [`../../methodology.md`](../../methodology.md).

## Contents (13 attempted exploratory runs)

| File | Protocol mapping | Status | Notes |
|---|---|---|---|
| `phase1-A-claude-greenfield.json` | C0 Direct / greenfield | VERIFIED | Historical outside the pilot protocol |
| `phase1-A-claude-brownfield.json` | C0 Direct / brownfield | VERIFIED | Historical outside the pilot protocol |
| `phase1-A-claude-bugfix.json` | C0 Direct / bugfix | VERIFIED | Historical outside the pilot protocol |
| `phase1-A-agy-greenfield.json` | C0 Direct / greenfield | PARTIALLY VERIFIED | Implementation present; CLI summary timeout |
| `phase1-A-agy-brownfield.json` | C0 Direct / brownfield | VERIFIED | Historical outside the pilot protocol |
| `phase1-A-agy-bugfix.json` | C0 Direct / bugfix | VERIFIED | Historical outside the pilot protocol |
| `phase1-B-base-claude-bugfix.json` | LEGACY-B-BASELINE (Lean, not C1–C3) | BLOCKED | Phase 1 only; quota 429 |
| `phase1-B-base-claude-brownfield.json` | LEGACY-B-BASELINE (Lean, not C1–C3) | BLOCKED | Phase 1 only; quota 429 |
| `phase1-B-base-claude-greenfield.json` | LEGACY-B-BASELINE (Standard, not C1–C3) | BLOCKED | Cancelled after >360 s with no JSON telemetry |
| `phase1-B-base-agy-bugfix.json` | LEGACY-B-BASELINE (Lean, not C1–C3) | PARTIALLY VERIFIED | Stopped at Phase 3; legacy 0–10 artifact-only score |
| `phase1-B-base-agy-brownfield.json` | LEGACY-B-BASELINE (Lean, not C1–C3) | BLOCKED | Phase 1 timeout; no contract |
| `phase5-B1-agy-bugfix.json` | C1 Lean / bugfix | BLOCKED | Quota 429 during Phase 1A; not a valid protocol run |
| `phase5-B1-agy-brownfield.json` | C1 Lean / brownfield | BLOCKED | Quota 429 during Phase 1A; not a valid protocol run |

Unlaunched `NOT RUN` cells are recorded in [`../protocol-status.json`](../protocol-status.json), the report matrix, and raw results, not as fabricated CSV rows.

## Rules

- All records are **historical exploratory** (`counts_toward_protocol_target: false`); none satisfies the pilot-first 12-cell, 36-run C0–C3 protocol.
- `configuration` maps historical `A → C0`, `B1 → C1`, `B2 → C2`, `B3 → C3`. The legacy `B-baseline` at `b141525` is explicitly `LEGACY-B-BASELINE`, not a C configuration.
- `status` uses the report vocabulary (`VERIFIED`, `PARTIALLY VERIFIED`, `INFERRED`, `NOT RUN`, `NOT AVAILABLE`, `BLOCKED`, `FAILED`); `raw_status` preserves the original runtime/run label.
- `tokens.total_tokens` is runtime-reported only. Partially captured usage is never treated as a completed treatment total, and tokens are never pooled across runtimes.
- `quality.scale` is `legacy-0-10` for historical scores; no score was rescaled to the current 0–5 rubric.
- `rework.status` is `NOT AVAILABLE` for every historical attempt; no completed review/QA rework count exists.
