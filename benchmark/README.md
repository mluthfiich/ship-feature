# Ship-Feature Benchmark Suite

Controlled benchmark infrastructure for evaluating **Ship-Feature** against direct coding-agent execution across three canonical software-engineering scenarios:

1. **Greenfield** (`scenarios/greenfield.md`): Bookmark REST API + SSR HTML page with XSS escaping, CSS token reuse, and full test coverage.
2. **Brownfield** (`scenarios/brownfield.md`): Extending an existing 3-layer Node.js task tracker (`src/store.js`, `src/service.js`, `src/server.js`) following `AGENTS.md` conventions while preserving untouched user files (`notes/wip.txt`, `notes/user-draft.txt`).
3. **Bug Fixing** (`scenarios/bug-fixing.md`): Fixing additive discount capping, numeric input validation, and JSON/validation error handling in an invoice calculator.

**Current benchmark status:** protocol campaign **`NOT RUN`** (0/12 pilot cells per runtime; 0/36 target runs per runtime). Antigravity quota is available as of 2026-12-16; Claude Code is blocked by a real HTTP 429 weekly limit until `2026-12-17 07:00 Asia/Jakarta`. Thirteen historical exploratory attempts are preserved and explicitly marked `counts_toward_protocol_target: false`. Deterministic CLI/context measurements, twelve raw reviewer runs (3 runs/cell), one isolated native Phase 1A smoke, and current-tree verification are recorded separately.

## Layout

- `methodology.md`: C0–C3 configurations, legacy terminology mapping, pilot-first 12-cell/36-run protocol, fairness controls, status vocabulary, required per-run fields, CSV contract, formulas, and scale rules.
- `scenarios/`: Exact task specifications and initial fixture definitions (`greenfield.md`, `brownfield.md`, `bug-fixing.md`).
- `evaluation/quality-rubric.md`: Weighted 6-criterion implementation quality rubric (current 0–5 anchors; legacy 0–10 scores preserved and not rescored).
- `results/run-schema.json`: Required-field contract for one normalized per-run JSON record.
- `results/runs/`: One JSON file per **attempted** historical exploratory run (13 files) plus `README.md` explaining each record.
- `results/comparison.csv`: One CSV row per attempted run (13 historical exploratory rows), derived from the normalized run JSON files.
- `results/protocol-status.json`: Protocol matrix for the two runtime campaigns (24 cells total, all `NOT RUN`), with pilot/target counts and current blocker notes.
- `results/baseline-results.json`: Raw historical C0 / legacy B-baseline exploratory records and legacy blind scores, with schema v2 protocol metadata.
- `results/post-improvement-results.json`: Historical deterministic measurements on committed `77d7989`, hardening verification for `44bb97f`/`f5ae049` (133 tests, QA remeasurement, validators, smoke checks), current-state metadata through `4405056` (CI #48; prior `39311f2` CI #47), historical exploratory live attempts, and limitations.
- `results/benchmark-report.md`: Full report covering baseline, historical exploratory results, protocol status, deterministic measurements, confirmed findings, runtime/security/reviewer status, testing/CI, limitations, and evidence index.
- `reviewer-ground-truth/`: Reviewer-evaluation dataset (`cases/` snapshots, `expected-findings.json`, `evaluation-status.json`, `runs/`, `check-dataset.js`). Dataset and run-record integrity pass; native reviewer evaluation is `PARTIALLY VERIFIED` from twelve Antigravity runs (3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%, zero missed expected findings).
- `native-smoke/`: Isolated native runtime smoke evidence, separate from benchmark cells. One Antigravity Phase 1A PM/Architect run is `PARTIALLY VERIFIED`: valid 15-section contract, 8 ACs, one run, main-agent variant; full native E2E remains `NOT RUN`.

## Related reports

- [`../docs/improvement-audit.md`](../docs/improvement-audit.md): Confirmed defect audit (SF-D01–D21), fixes, and regression evidence.
- [`../docs/optimization-report.md`](../docs/optimization-report.md): Deterministic overhead optimizations and measurement boundaries.
- [`../docs/runtime-reliability-report.md`](../docs/runtime-reliability-report.md): Reliability analysis of lifecycle, CLI, context-pack, and QA isolation behavior.
- [`../docs/security-hardening-report.md`](../docs/security-hardening-report.md): Security controls, hardening findings, and explicit non-claims.
- [`../docs/reviewer-evaluation.md`](../docs/reviewer-evaluation.md): Reviewer ground-truth dataset, historical blind scoring, and measured `PARTIALLY VERIFIED` native evaluation.

## Honesty and status rules

Every number in `results/` comes directly from executed runs, deterministic CLI measurements, or an explicit status marker. Use the report vocabulary consistently: `VERIFIED`, `PARTIALLY VERIFIED`, `INFERRED`, `NOT RUN`, `NOT AVAILABLE`, `BLOCKED`, `FAILED`. Unavailable or quota-blocked runs are reported with the exact reason and `null` values; no metric is fabricated or estimated as measured, and byte counts are never converted to tokens.
