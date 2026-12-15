# Benchmark Methodology

## 1. Controlled Configurations

| Config | Description | Workflow Safeguards |
|---|---|---|
| **A — Baseline** | Coding agent executed directly without Ship-Feature plugin/skill/profiles | Standard direct coding & testing |
| **B — Current Ship-Feature (`b141525`)** | Unmodified Ship-Feature at baseline commit `b141525970a90764548beefc05498b8a316011f6` | Full mandatory gate, 2 independent reviewers, QA isolation |
| **B1 — Improved Ship-Feature (Lean)** | Post-audit Ship-Feature with `--mode lean` | Same mandatory gate, 2 reviewers, QA isolation |
| **B2 — Improved Ship-Feature (Standard)** | Post-audit Ship-Feature with `--mode standard` | Same mandatory gate, 2 reviewers, QA isolation |
| **B3 — Improved Ship-Feature (Full)** | Post-audit Ship-Feature with `--mode full` | Same mandatory gate, 2 reviewers, QA isolation |

## 2. Fairness Controls

- **Identical model & settings per paired comparison**:
  - **Antigravity CLI (`agy` 1.5.17)**: pinned `--model=gemini-4-carbon-medium --dangerously-skip-permissions --output-format=json` for paired A vs B-baseline vs B-improved comparisons.
  - **Claude Code (`claude` 2.1.331)**: pinned `--model sonnet` (`claude-sonnet-5-5`) with `--permission-mode bypassPermissions --output-format json`. (Note: Claude Code reached its weekly account quota during Phase 1 Configuration B Phase 2; all collected Phase 1 runs are reported verbatim and unrun cells are marked `NOT RUN — Claude Code weekly account quota exhausted`.)
- **Identical initial repository snapshots**: Each run receives a freshly generated Git-initialized fixture directory with zero shared state and zero reused outputs.
- **Identical task specification**: The exact task prompt string is identical between Configuration A and Configuration B (Configuration B prepends only `/ship-feature --mode <mode>`).
- **No silent safeguard bypass**: Approval gate (`AWAITING_APPROVAL` -> explicit `lanjut`), both independent reviewers, and isolated QA execution remain mandatory in every Ship-Feature mode.

## 3. Telemetry Collected

- **Runtime**: Wall-clock seconds/ms from CLI JSON telemetry (`duration_seconds` / `duration_ms`), plus per-agent ISO-8601 intervals from `workflow-check.js timing` where recorded.
- **Token Usage**: Exact runtime-reported `input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`, `cache_creation_input_tokens`, and `total_tokens` from `--output-format=json`. Where a platform does not report per-phase subagent token splits, sub-phase breakdowns are marked `NOT AVAILABLE`.
- **Quality & Scope**: Automated `npm test` pass/fail counts, `npm run build` exit status, `git diff --stat`, untouched user-file integrity (`notes/wip.txt`, `notes/user-draft.txt`), and independent rubric scoring (`evaluation/quality-rubric.md`).

## 4. Formulas

- **Speed improvement (%)**: `((Baseline time - Treatment time) / Baseline time) * 100` (negative values indicate slower wall-clock execution).
- **Token reduction (%)**: `((Baseline tokens - Treatment tokens) / Baseline tokens) * 100` (negative values indicate higher token usage).
- **Quality difference**: `Treatment weighted score - Baseline weighted score` (on a 0–10 scale).
- **Rework reduction (%)**: `((Baseline rework - Treatment rework) / Baseline rework) * 100` (`NOT AVAILABLE` when Baseline rework is `0`).

## 5. Execution status and unavailable measurements

- Phase 1 direct-A runs completed or produced scoreable artifacts across the recorded cells. Phase 1 B-baseline runs were incomplete: Claude Code hit its weekly quota during Phase 2; Antigravity Brownfield timed out before a contract; Antigravity Bug Fixing stopped after launching the reviewers without review or QA completion; Antigravity Greenfield was not run.
- Phase 5 treatment cells are blocked: Antigravity returned `RESOURCE_EXHAUSTED` (429) during two B1 Lean Phase 1A attempts, and the remaining B1/B2/B3 cells were not launched. Claude Code Phase 5 cells were not launched because its weekly quota was exhausted.
- No completed same-runtime A vs treatment pair exists, so the four formulas above are reported as `NOT AVAILABLE`, never estimated.
- Deterministic CLI/context measurements (`workflow-check.js`, `context-pack.js`, `qa-isolate.js`, `SKILL.md` preload bytes) are reported separately as exact UTF-8 output bytes and wall-clock milliseconds. They are **not** model tokens and are never converted into token counts.
- Token schemas differ: Claude Code exposes cache-read/cache-creation fields, while Antigravity reports `total_tokens = input_tokens + output_tokens` with cache reads separate. Totals are not combined across runtimes.
