# Ship-Feature Benchmark Suite

Controlled, reproducible A/B benchmark infrastructure for evaluating **Ship-Feature** against direct coding-agent execution across three canonical software-engineering scenarios:

1. **Greenfield** (`scenarios/greenfield.md`): Bookmark REST API + SSR HTML page with XSS escaping, CSS token reuse, and full test coverage.
2. **Brownfield** (`scenarios/brownfield.md`): Extending an existing 3-layer Node.js task tracker (`src/store.js`, `src/service.js`, `src/server.js`) following `AGENTS.md` conventions while preserving untouched user files (`notes/wip.txt`, `notes/user-draft.txt`).
3. **Bug Fixing** (`scenarios/bug-fixing.md`): Fixing additive discount capping, numeric input validation, and JSON/validation error handling in an invoice calculator.

## Layout

- `methodology.md`: Controls, fairness rules, telemetry collection, and formula definitions.
- `scenarios/`: Exact task specifications and initial fixture definitions.
- `evaluation/quality-rubric.md`: Weighted 6-criterion independent quality evaluation rubric.
- `results/baseline-results.json`: Raw measured telemetry before improvements (commit `b141525970a90764548beefc05498b8a316011f6`).
- `results/post-improvement-results.json`: Raw measured telemetry after verified fixes and optimizations.
- `results/comparison.csv`: Machine-readable before/after comparison table.
- `results/benchmark-report.md`: Full comparative analysis, rubric scores, and explicit `NOT AVAILABLE` / `NOT RUN` disclosures.

## Honesty Rule

Every number in `results/` comes directly from executed runs or deterministic CLI measurements. Unavailable or quota-blocked runs are marked `NOT AVAILABLE` or `NOT RUN` with the exact reason; no metric is fabricated or estimated as a measured result.
