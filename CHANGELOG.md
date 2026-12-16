# Changelog

All notable changes to `ship-feature` are documented in this file.

> Note: Entries for `1.5.2` describe the current release candidate on `main` (`54bcbf6` plus current local hardening in the working tree; no Git tag, npm publish, or GitHub Release has been created yet).

## [1.5.2] - Unreleased (Release Candidate on `main`)

### Added
- **Per-agent token telemetry** (`skills/ship-feature/scripts/workflow-check.js`): `parseTokenTelemetry()`, `extractTranscriptTelemetry()`, and `workflow-check.js telemetry <contract|transcript> [--compact]` to record `input`, `output`, `cached`, and `total` tokens without fabricating unavailable counts.
- **Adaptive context packing & artifact reuse** (`skills/ship-feature/scripts/context-pack.js`): `--task` dependency/AC pre-filtering, `--workspace` SHA-256 verified specialist artifact reuse (`REUSED` vs `STALE`), canonical agent role aliases, option deduplication, default per-role byte budgets, and `--cache-dir` revision-keyed cache reuse.
- **Code Simplicity discipline** (`skills/ship-feature/references/ponytail-rules.md` & `test/simplicity.test.js`): upgraded Ponytail rules (`Understand -> Reuse -> Simplify -> Implement -> Verify`), YAGNI, reuse-first, 7-step simplicity ladder, root-cause fixing, dependency discipline, and non-negotiable security/test safeguards across PM & Architect, Backend, Frontend, and Quality Reviewer.
- **Reproducible 62-case Windows QA argument corpus** (`test/fixtures/windows-arg-corpus.json` & `test/qa-isolation.test.js`): deterministic round-trip and sentinel-injection regression suite through hardened `cmd.exe` and spaced `.cmd` shims, plus `0o700` temp copy/log directory permissions and explicit `enforcedBoundaries` metadata (`disposable_workspace_isolation`) in `qa-isolate.js`.
- **Operations guide & release checklist** (`docs/operations-guide.md`) and marketplace logo asset (`assets/ship-feature-logo.svg` + valid base64 data URIs in `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json`).
- **Evidence records:** 12-run Antigravity reviewer evaluation dataset (`benchmark/reviewer-ground-truth/`) with 6-category finding classification taxonomy, in-session Antigravity native 5-phase brownfield E2E (`rev-c9e38741b39f`), and 12-cell Antigravity C0–C3 pilot telemetry (`benchmark/results/c0-c3-antigravity-pilot.json`).

### Changed
- Aligned version `1.5.2` across `package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `.antigravity-plugin/plugin.json`.
- Hardened `workflow-check.js` native LLM Markdown parsing (`- **Field:**` bold colons, backtick inline path lists, and `## 15. Workflow State` revision slicing).
- Calibrated reviewer severity rules in `security-checklist.md`, `audit-checklist.md`, and `agent-roles.md`, and clarified specialist role capabilities and QA disposable-workspace boundaries.

### Fixed
- Repaired truncated JSON and corrupted SVG logo data URIs in `.claude-plugin/marketplace.json` / `.agents/plugins/marketplace.json`, restored README heading, corrected stale `HEAD` / 4-run reviewer references, and corrected `npx ship-feature-skill` typo to `npx github:mluthfiich/ship-feature` in `docs/operations-guide.md`.

## [1.5.1] - 2026-12-15
- Bound human approval deterministically to `sha256` contract revision (`workflow-check.js`).
- Added specialist artifact structural + hash validation, two-way Agent <-> Artifact consistency, strict API readiness & canonical ownership enforcement, and Windows `cmd.exe` QA hardening (`SF-D01`–`SF-D22`).
- Set `inheritMcp: false` on read-only Antigravity agents and `qa-engineer`, plus `commandExecutionPolicy: sandbox` on `qa-engineer`.

## [1.5.0] - 2026-12-14
- Expanded workflow from six agents to nine specialized agents (`researcher`, `ui-ux-designer`, `seo-specialist` added) with parallel Phase 1 waves and `NOT_APPLICABLE` routing guards.

## [1.3.0] - 2026-12-12
- Six-agent workflow with isolated QA disposable copy (`qa-isolate.js`) and installer symlink protection (`scripts/install.js`).
