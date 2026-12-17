# Ship-Feature Benchmark Suite

Controlled benchmark infrastructure for evaluating **Ship-Feature** against direct coding-agent execution across three canonical software-engineering scenarios:

1. **Greenfield** (`scenarios/greenfield.md`): Bookmark REST API + SSR HTML page with XSS escaping, CSS token reuse, and full test coverage.
2. **Brownfield** (`scenarios/brownfield.md`): Extending an existing 3-layer Node.js task tracker (`src/store.js`, `src/service.js`, `src/server.js`) following `AGENTS.md` conventions while preserving untouched user files (`notes/wip.txt`, `notes/user-draft.txt`).
3. **Bug Fixing** (`scenarios/bug-fixing.md`): Fixing additive discount capping, numeric input validation, and JSON/validation error handling in an invoice calculator.

**Current benchmark status (2026-12-16):** protocol overall **`PARTIAL`** — the separate 12/12-cell Google Antigravity in-session pilot is **`VERIFIED`** (1 run/cell across C0–C3 × greenfield/brownfield/bugfix on `gemini-4-neon-medium`; human-approval wait time `NOT AVAILABLE`), while the standalone pilot-first C0–C3 campaigns for both `claude-code` and `antigravity-cli` are **`BLOCKED`** (0/12 standalone pilot cells launched per runtime; 0/36 target runs per runtime; cells remain `NOT RUN`). Both runtimes returned real HTTP 429 quota errors at historical baseline `d3fcdbc`: Antigravity's real `/ship-feature --mode lean` request returned `RESOURCE_EXHAUSTED` with zero usage (a light Antigravity probe succeeded), and Claude Code returned weekly `usage_limit_reached` (reported reset `2026-12-17 07:00 Asia/Jakarta`). Thirteen historical exploratory attempts are preserved and explicitly marked `counts_toward_protocol_target: false`. Deterministic CLI/context measurements, the historical 12-run Antigravity reviewer evaluation (3 runs/cell) with its offline second-pass adjudication, the historical isolated Phase 1A smoke, current-head validators/CI #58, and the `BLOCKED` current-head native E2E attempt are recorded separately. Evidence: [`results/protocol-status.json`](results/protocol-status.json), [`native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](native-smoke/live-e2e-head-d3fcdbc-20261216/status.json).

## Layout

- `methodology.md`: C0–C3 configurations, legacy terminology mapping, pilot-first 12-cell/36-run protocol, fairness controls, status vocabulary, required per-run fields, CSV contract, formulas, and scale rules.
- `scenarios/`: Exact task specifications and initial fixture definitions (`greenfield.md`, `brownfield.md`, `bug-fixing.md`).
- `evaluation/quality-rubric.md`: Weighted 6-criterion implementation quality rubric (current 0–5 anchors; legacy 0–10 scores preserved and not rescored).
- `results/run-schema.json`: Required-field contract for one normalized per-run JSON record.
- `results/runs/`: One JSON file per **attempted** historical exploratory run (13 files) plus `README.md` explaining each record.
- `results/comparison.csv`: One CSV row per attempted run (13 historical exploratory rows), derived from the normalized run JSON files.
- `native-e2e/`: reproducible native runner (`run.js`), scenarios, disposable fixture and reference solutions for QUICK / COORDINATED / FULL; run records go to `results/native-e2e/`, `node benchmark/native-e2e/run.js summarize <dir>` computes median/mean/p95. No real run has been executed yet (see `docs/release-evidence.md` §5).
- `results/protocol-status.json`: Protocol matrix for the two standalone runtime campaigns (24 cells total, campaigns `BLOCKED`, cells `NOT RUN`), with pilot/target counts, quota blockers, safeguards, time accounting, and evidence references. The separate in-session pilot is recorded in `results/c0-c3-antigravity-pilot.json` (`VERIFIED`, 12/12 cells, 1 run/cell) and is not counted as a standalone campaign.
- `results/baseline-results.json`: Raw historical C0 / legacy B-baseline exploratory records and legacy blind scores, with schema v2 protocol metadata.
- `results/post-improvement-results.json`: Historical deterministic measurements on committed `77d7989`, hardening verification for `44bb97f`/`f5ae049` (133 tests, QA remeasurement), historical 12-run reviewer evaluation and second-pass adjudication metadata, historical baseline `d3fcdbc` verification (CI #58, 157 tests, validators, dataset check, `BLOCKED` native E2E/cross-runtime, in-session pilot `VERIFIED` separately), historical exploratory live attempts, and limitations.
- `results/benchmark-report.md`: Full report covering baseline, historical exploratory results, protocol status, deterministic measurements, confirmed findings, runtime/security/reviewer status, testing/CI, limitations, and evidence index.
- `reviewer-ground-truth/`: Reviewer-evaluation dataset (`cases/` snapshots, `expected-findings.json`, `evaluation-status.json`, `adjudication-second-pass.json`, `dataset-integrity-check.json`, `runs/`, `check-dataset.js`). Dataset, run-record integrity, and adjudication coverage pass (`VERIFIED`); native reviewer evaluation is `PARTIALLY VERIFIED` from twelve historical Antigravity CLI 1.5.31 runs (3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%, zero missed expected findings). The offline second-pass adjudication is `PARTIALLY VERIFIED` (8 false-positive topics / 16 occurrences `valid_additional_finding`; 7 severity IDs / 23 occurrences `retain_expected_severity`; one `levels_apart 2`; ground truth and metrics unchanged). Cross-runtime Claude Code evaluation and current-head re-runs are `BLOCKED` (0 Claude Code / 12 Antigravity runs recorded).
- `native-smoke/`: Native runtime evidence, separate from benchmark cells. `live-e2e-head-d3fcdbc-20261216/` records the current-head `BLOCKED` native E2E attempt/quota evidence plus validators, CI #58, local tests, and dataset integrity. `phase1a-20261216/` remains a separate historical `PARTIALLY VERIFIED` Phase 1A PM/Architect smoke on `8c2dae2` (valid 15-section contract, 8 ACs, one run, main-agent variant); current-head full native E2E is `BLOCKED`, not `NOT RUN`.

## Related reports

- [`../docs/improvement-audit.md`](../docs/improvement-audit.md): Confirmed defect audit (SF-D01–D22), fixes, and regression evidence.
- [`../docs/optimization-report.md`](../docs/optimization-report.md): Deterministic overhead optimizations and measurement boundaries.
- [`../docs/runtime-reliability-report.md`](../docs/runtime-reliability-report.md): Reliability analysis of lifecycle, CLI, context-pack, and QA isolation behavior.
- [`../docs/security-hardening-report.md`](../docs/security-hardening-report.md): Security controls, hardening findings, and explicit non-claims.
- [`../docs/reviewer-evaluation.md`](../docs/reviewer-evaluation.md): Reviewer ground-truth dataset, historical blind scoring, measured `PARTIALLY VERIFIED` native evaluation, offline adjudication, and `BLOCKED` cross-runtime status.

## Honesty and status rules

Every number in `results/` comes directly from executed runs, deterministic CLI measurements, or an explicit status marker. Use the report vocabulary consistently: `VERIFIED`, `PARTIALLY VERIFIED`, `INFERRED`, `NOT RUN`, `NOT AVAILABLE`, `BLOCKED`, `FAILED`. Unavailable or quota-blocked runs are reported with the exact reason and `null` values; no metric is fabricated or estimated as measured, and byte counts are never converted to tokens.
