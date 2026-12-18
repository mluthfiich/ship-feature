# Changelog

All notable changes to `ship-feature` are documented in this file.

> Note: Entries for `1.5.2` describe the baseline release candidate on `main`; `[Unreleased]` entries cover all subsequent hardening committed through `d517fdf` (no Git tag, npm publish, or GitHub Release has been created yet).

## [Unreleased]

### Added
- **Validator-checked approval gate in the FULL benchmark** (`benchmark/native-e2e/run.js`, `test/approval-gate.test.js`): the runner parses the validator JSON and requires exit 0, `ok`, `WAIT_FOR_HUMAN_APPROVAL`, `AWAITING_APPROVAL` and matching revisions before it sends `approved`; a failed gate stops the run and the whole result is stored per run.
- **Limited-permission benchmark runs** (`--permissions limited`, the default, versus `bypass` when named; `--claude-bin`; Windows support) with sub-agent permission denials counted; tests in `test/native-e2e-permissions.test.js`.

### Fixed
- **Benchmark gate accepted a contract with no `Contract revision:` line** (`benchmark/native-e2e/run.js`): the file revision is now mandatory and must equal the computed one. A turn that exits non-zero, returns no result, times out, hits quota, or cannot be spawned now stops the run before the gate and before `approved` (a missing `error` handler on spawn also crashed the campaign on ENOENT). 12 new tests, three with the real validator.
- **`quality-unslop-reviewer`**: traces callers of changed functions, gives each finding a reproduction scenario, groups MUST FIX / SHOULD FIX / NICE TO HAVE, and never advises removing a safeguard; `shortcut: <limit>, <when to upgrade>` marker defined in `ponytail-rules.md` and recognised by the audit checklist. Nine agents unchanged.
- **FULL gate without a recorded revision** (`skills/ship-feature/SKILL.md` 1F): the orchestrator wrote the contract and asked for approval without recording `Contract revision` or running `check`, so the validator rejected the gate (0 of 5 strict-gate runs held it). 1F now requires `revision`, `check`, and `ok: true` with `WAIT_FOR_HUMAN_APPROVAL` before the gate is presented; 5 of 5 runs held it afterwards.
- **Temp folders left by tests**: `ship-feature-qa-logs-*` folders from two test files are no longer left behind.

### Added (continued)
- **Unified Semantic Intent Engine & Automatic Agent Selection** (`skills/ship-feature/scripts/workflow-check.js`): clause-aware `classifyIntent()`, `classifyRisk()`, `classifyAndRoute()` (`route` CLI), `resumeAfterClarification()` (`clarify` CLI), and `planEscalation()` (`escalate` CLI) separating `selectionMode` (`AUTO` default | `MANUAL` via `--agent`/`--agents`), `profile` (`QUICK` | `COORDINATED` | `FULL`), and `mode` (`lean` | `standard` | `full`).
- **Ambiguity Governance Gate & Clarification Recovery**: blocks unresolved ambiguous operations across both `AUTO` and `MANUAL` (including `FULL` and `HIGH`/`CRITICAL` and mixed affirmative+ambiguous prompts) with `requiresClarification: true`, `needsDiscovery: false`, `directOrchestrator: "clarification-required"`, and `selectedAgents: []`, while preserving all non-ambiguous intent buckets, `orderedOperations`, `pendingAgents`, `affectedPaths`, and monotonic `riskFloor` in `recoveryState`. Supports short/full English & Indonesian clarification binding (`workflow-check.js clarify --state / --state-file --cleanup`).
- **Atomic Symlink-Safe Recovery State Files** (`skills/ship-feature/scripts/workflow-check.js`): `--write-state`, `--state-file`, and `--cleanup` with `0o600` private permissions, atomic temp-file writes, single-fd `O_NOFOLLOW`/`ELOOP` reads, `BigInt` 64-bit `(dev, ino)` inode verification, bounded cross-OS rename backoff (`[20, 50, 100]` ms) for Windows `EBUSY`/`EPERM` file locks, unmanaged/legacy file overwrite & cleanup refusal, and structured JSON fail-closed errors.
- **Daily Task Brief & `QUICK` Fast-Path** (`skills/ship-feature/scripts/context-pack.js`, `workflow-check.js`): `buildDailyBrief()` (`brief` CLI) and single-call `route --brief --compact` output for low-overhead `QUICK` and `COORDINATED` execution.
- **Plugin Icon Assets**: added `.claude-plugin/icon.png` and `.antigravity-plugin/plugin.json` `logo` reference (`assets/ship-feature-logo.svg`).
- **Expanded Behavioral & Security Regression Suites** (`test/routing.test.js`, `test/risk-classification.test.js`): grew total automated suite from `157` to **191 tests** (`191/191` on Windows CI; `184` pass / `7` Windows-only skipped on macOS), including a real 150-iteration multi-process symlink-swap race with secret-leak assertions and real Windows `powershell.exe` `FileShare.None`/`FileShare.Read` OS lock tests.

### Changed
- **CI** (`.github/workflows/ci.yml`): matrix reduced from 9 to 7 jobs (macOS runs Node 22 only; macOS arm64 runner capacity left all three macOS jobs unscheduled for 15 min on `385be2a`), `concurrency` with `cancel-in-progress` for pull requests only, 10-minute job timeout, and a log line with SHA/OS/Node. macOS Node 18/24 are not covered by CI.
- **FULL approval gate** (`skills/ship-feature/SKILL.md`): the gate is reached only after the contract `docs/task-contract.md` exists on disk (one native FULL run in six had asked for approval before `pm-architect` wrote it). Re-run: 5/5 `PASS`.
- **CI concurrency**: the group is per commit SHA for pushes (`ci-<sha>`) and per ref for pull requests, so a newer push no longer cancels the pending run of the previous `main` commit (run `50100038268` was cancelled that way).
- **Native benchmark** (`benchmark/native-e2e/`): first real campaign recorded: Claude Code `claude-sonnet-5-5` QUICK 5/5, COORDINATED 5/5, FULL 5 of 6 valid runs (one gate-order failure, one quota-blocked run excluded); Antigravity COORDINATED 1/1 (N=1). Runner now parses Antigravity `subagent_info` and tool steps (the first Antigravity record was archived: parser defect, not a product failure). Evidence in `docs/release-evidence.md` §5.
- **Race test** (`test/risk-classification.test.js`): the multi-process symlink-swap test no longer accepts `INVALID_STATE_JSON` (atomic rename never produces a torn read) and asserts that the race rejected at least one read.
- **Fixed:** `SKILL.md` did not say that `scripts/workflow-check.js` is relative to the skill directory, so in installed projects `route` failed and the orchestrator routed by hand (a FULL-risk JWT change ran as QUICK with no approval gate). It now states the location and forbids hand routing. The clause splitter no longer splits commas inside `{ }`. Installed scripts now carry `scripts/package.json` (`commonjs`) so they run in projects with `"type": "module"` (before, `require is not defined`). Found by the first native benchmark runs; evidence in `benchmark/results/native-e2e/pre-fix-*/`.
- **Benchmark runner** (`benchmark/native-e2e/`): scenarios Q/C/F with a disposable fixture, reference solutions and independent HTTP probes; `test/native-e2e-probes.test.js` (+6 tests, suite 197) proves the probes reject the untouched fixture and accept the reference solution.
- **Docs:** added `docs/release-evidence.md` as the single source for current HEAD status; claims of a 9-job matrix, macOS 15 Intel, and `d3fcdbc` as the current baseline are relabelled historical.
- Hardened `classifyRisk()` and `classifyAndRoute()` to prevent `--risk` and `--profile` downgrades, avoid UI-styling and read-only/documentation false positives, enforce all four `FULL` mandatory agents (`pm-architect`, `spec-compliance-reviewer`, `quality-unslop-reviewer`, `qa-engineer`) on `HIGH`/`CRITICAL` tasks, integrate `--paths` / `--initial-risk` post-discovery reassessment, and keep escalation strictly monotonic.
- Synchronized `skills/ship-feature/references/agent-roles.md`, `skills/ship-feature/SKILL.md`, and all 18 regenerated native agent files (`agents/` and `agents-claude/`) for `AUTO`/`QUICK`/`COORDINATED`/`FULL` execution.
- Synchronized `docs/operations-guide.md` and `benchmark/results/benchmark-report.md` (§15) to `d517fdf` with CI run `50041733489` (9/9), official `agy`/`claude` plugin validation, and cross-runtime standalone native E2E & profile-scaling benchmarks on Claude Code `2.1.331` and Antigravity `1.5.32`.

## [1.5.2] - Unreleased (Release Candidate on `main`)

### Added
- **Per-agent token telemetry** (`skills/ship-feature/scripts/workflow-check.js`): `parseTokenTelemetry()`, `extractTranscriptTelemetry()`, and `workflow-check.js telemetry <contract|transcript> [--compact]` to record `input`, `output`, `cached`, and `total` tokens without fabricating unavailable counts.
- **Adaptive context packing & artifact reuse** (`skills/ship-feature/scripts/context-pack.js`): `--task` dependency/AC pre-filtering, `--workspace` SHA-256 verified specialist artifact reuse (`REUSED` vs `STALE`), canonical agent role aliases, option deduplication, default per-role byte budgets, and `--cache-dir` revision-keyed cache reuse.
- **Code Simplicity discipline** (`skills/ship-feature/references/ponytail-rules.md` & `test/simplicity.test.js`): upgraded Ponytail rules (`Understand -> Reuse -> Simplify -> Implement -> Verify`), YAGNI, reuse-first, 7-step simplicity ladder, root-cause fixing, dependency discipline, and non-negotiable security/test safeguards across PM & Architect, Backend, Frontend, and Quality Reviewer.
- **Reproducible 62-case Windows QA argument corpus** (`test/fixtures/windows-arg-corpus.json` & `test/qa-isolation.test.js`): deterministic round-trip and sentinel-injection regression suite through hardened `cmd.exe` and spaced `.cmd` shims, plus `0o700` temp copy/log directory permissions and explicit `enforcedBoundaries` metadata (`disposable_workspace_isolation`) in `qa-isolate.js`.
- **Operations guide & release checklist** (`docs/operations-guide.md`) and marketplace logo asset (`assets/ship-feature-logo.svg` + valid base64 data URIs in `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json`).
- **Evidence records:** 12-run Antigravity reviewer evaluation dataset (`benchmark/reviewer-ground-truth/`) with 6-category finding classification taxonomy, offline second-pass adjudication (`adjudication-second-pass.json`, `PARTIALLY VERIFIED`; ground truth and metrics unchanged), in-session Antigravity native 5-phase brownfield E2E (`rev-c9e38741b39f`), and 12-cell Antigravity C0–C3 in-session pilot telemetry (`benchmark/results/c0-c3-antigravity-pilot.json`, `VERIFIED` separately at 1 run/cell).
- **Current-head evidence (`d3fcdbc`):** deterministic CI #58 (9/9 jobs; Windows Node 24: 157/157 tests, 0 skipped), local macOS Node v24.22.1 tests (157 tests: 151 pass, 0 fail, 6 Windows-only skipped), official `claude plugin validate .` 2.1.331 (passed with warnings) and `agy plugin validate --strict .` 1.5.32 (passed), plus the `BLOCKED` current-head native E2E/quota evidence in `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/`.

### Changed
- Aligned version `1.5.2` across `package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `.antigravity-plugin/plugin.json`.
- Hardened `workflow-check.js` native LLM Markdown parsing (`- **Field:**` bold colons, backtick inline path lists, and `## 15. Workflow State` revision slicing).
- Calibrated reviewer severity rules in `security-checklist.md`, `audit-checklist.md`, and `agent-roles.md`, and clarified specialist role capabilities and QA disposable-workspace boundaries.

### Fixed
- Repaired truncated JSON and corrupted SVG logo data URIs in `.claude-plugin/marketplace.json` / `.agents/plugins/marketplace.json`, restored README heading, corrected stale `HEAD` / 4-run reviewer references, and corrected `npx ship-feature-skill` typo to `npx github:mluthfiich/ship-feature` in `docs/operations-guide.md`.
- Strengthened reviewer ground-truth validation (`check-dataset.js`, `test/reviewer-ground-truth.test.js`): second-pass adjudication coverage/marker checks and `cross_runtime` status/evidence checks, with tamper-rejection tests; total suite remains 157 tests.
- Documentation and benchmark status sync: current baseline `d3fcdbc` / CI #58, `BLOCKED` current-head native E2E and standalone campaigns (HTTP 429 on both runtimes), `PARTIALLY VERIFIED` reviewer evaluation with second-pass adjudication, and the separate `VERIFIED` 12-cell in-session pilot.

## [1.5.1] - 2026-12-15
- Bound human approval deterministically to `sha256` contract revision (`workflow-check.js`).
- Added specialist artifact structural + hash validation, two-way Agent <-> Artifact consistency, strict API readiness & canonical ownership enforcement, and Windows `cmd.exe` QA hardening (`SF-D01`–`SF-D22`).
- Set `inheritMcp: false` on read-only Antigravity agents and `qa-engineer`, plus `commandExecutionPolicy: sandbox` on `qa-engineer`.

## [1.5.0] - 2026-12-14
- Expanded workflow from six agents to nine specialized agents (`researcher`, `ui-ux-designer`, `seo-specialist` added) with parallel Phase 1 waves and `NOT_APPLICABLE` routing guards.

## [1.3.0] - 2026-12-12
- Six-agent workflow with isolated QA disposable copy (`qa-isolate.js`) and installer symlink protection (`scripts/install.js`).
