# Ship-Feature Benchmark and Improvement Report

**Repository:** `mluthfiich/ship-feature`
**Committed CI baseline:** `main` at `2134af671798c3c9d8deab65ac64d486d218f619` (CI #50, 9/9 jobs, Windows Node 24: 141/141, 0 skipped, no DEP0190; historical milestones: `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` initial 4-run reviewer evaluation CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Historical committed target:** `77d798972cefd6ca2ea2eb67d06cd9fecbd627d2`
**Report date:** 2026-12-16
**Overall status:** **PARTIAL PASS** — deterministic local tests and hardening CI pass (commits `44bb97f`/`f5ae049`; CI runs #44/#45, 9/9 jobs each; Windows CI #45 ran 133/133 tests with 0 skipped; documentation/evidence `8c2dae2` passed CI #46, 9/9; `39311f2` passed CI #47 `49668367716`, 9/9; Windows QA hardening `4405056` passed CI #48 `49704907651`, 9/9, after 141/141 local Windows tests with no DEP0190 under Node 24); the pilot-first C0–C3 live benchmark campaign is **`NOT RUN`**; native E2E on the hardening commits is **`NOT RUN`** (Claude Code blocked by a real 429 weekly limit; Antigravity quota available); native reviewer evaluation is **`PARTIALLY VERIFIED`** from twelve Antigravity runs (3 runs/cell); an isolated native Phase 1A PM smoke is **`PARTIALLY VERIFIED`** (one run, valid 15-section contract).

---

## How to read statuses

| Status | Meaning |
|---|---|
| **`VERIFIED`** | Executed and confirmed by direct evidence (command output, test result, telemetry, artifact). |
| **`PARTIALLY VERIFIED`** | Some evidence exists, but the run/workflow did not finish; partial telemetry or artifact only. |
| **`INFERRED`** | Reasoned from indirect evidence; never used in place of a measured value. |
| **`NOT RUN`** | The cell, command, or evaluation was not launched. |
| **`NOT AVAILABLE`** | The value cannot be obtained from existing runs; left `null`, never zero or estimated. |
| **`BLOCKED`** | Execution was prevented by an external condition (quota, timeout, missing prerequisite). |
| **`FAILED`** | An executed check or run completed with a failure outcome. |

Workflow lifecycle states remain `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`, `BLOCKED`, `NOT_APPLICABLE`, `FAILED`, `INTERRUPTED`; mapping to report statuses is defined in [`../methodology.md`](../methodology.md) §5.

---

## Executive summary

Ship-Feature is a zero-dependency, nine-agent orchestration skill with a mandatory human approval gate, two independent reviewers, mandatory isolated QA, and fail-closed workflow validation. This audit covers the following phases:

1. **Committed phase (`b141525` → `77d7989`):** confirmed and fixed SF-D01–SF-D14 (task-graph parsing, API-contract classification, context-pack filtering/dependencies, QA workspace requirement, compact diagnostics) and added deterministic optimizations O1–O5. At `77d7989` the repository had **122 tests** and CI run #43 (`49578083414`) passed **9/9 jobs** on Ubuntu, Windows, and macOS 15 Intel with Node 18, 22, and 24.
2. **Committed hardening (`44bb97f`/`f5ae049` on top of `77d7989`):** confirmed and fixed SF-D15–SF-D21 (context-pack heading for the quality reviewer, workflow-check CLI fail-closed guards, QA ownership markers, QA process-tree termination, structured QA `BLOCKED` finalization/spawn/log paths, collision-resistant exclusive QA logs, QA CLI input/file guards). The hardening tree has **133 tests: 132 pass, 0 fail, 1 skipped** locally on macOS Node 24.22.1; Windows CI run #45 ran **133/133 tests with 0 skipped**, including the QA process-tree test. CI runs #44 (`49587526720` on `44bb97f`) and #45 (`49587908435` on `f5ae049`) each passed **9/9 jobs**. The documentation/evidence commit `8c2dae2` passed CI #46 (`49652614449`, 9/9 jobs).
3. **Reviewer evaluation/native smoke/instrumentation (`39311f2`):** four recorded Antigravity reviewer runs, the Phase 1A native smoke evidence, checker regression tests, and benchmark run-schema instrumentation, committed and passed CI #47 (`49668367716`, 9/9 jobs, created `2026-12-15T22:55:35Z`). The `39311f2` tree has **135 tests: 134 pass, 0 fail, 1 Windows-only skip** locally on macOS Node 24.22.1.
4. **Windows QA hardening (`4405056`, historical milestone, on top of `39311f2`):** SF-D22 (no `shell:true`, hardened `cmd.exe` spawn, safe argument encoding) with **6 new tests**; **141 tests: 141 pass, 0 fail, 0 skipped** locally on Windows Node 22.23.2 and Node 24.24.0 (no DEP0190 under Node 24); CI #48 passed **9/9 jobs**.
5. **12-run reviewer campaign (`2134af6`, latest committed CI baseline) & current working tree:** expanded Antigravity reviewer ground-truth evaluation to 12 runs (3/cell) and passed CI #50 (**9/9 jobs**, Windows Node 24: **141/141**, 0 skipped, no DEP0190). The current uncommitted working tree on top of `2134af6` adds the 62-case reproducible Windows argument corpus, reviewer severity calibration, doc consistency validation, and `docs/operations-guide.md` (**144/144 local tests passing on Windows Node 22.23.2**).

What is verified today:

- **Deterministic workflow gate (historical `77d7989`):** 4 separate compact CLI calls, **788 stdout bytes / 115.84 ms median** → 1 `check . --compact` call, **405 bytes / 33.23 ms median**. That is **−48.60% bytes** and **−71.31% median time** vs the compact 4-call baseline, and **−95.72% bytes** vs the full 4-call baseline.
- **Context pack inherited Lean (historical `77d7989`):** **15,028 → 14,362 UTF-8 JSON bytes** (**−666 bytes, −4.43%**) without needing an explicit `--compact` flag; explicit `--compact` output is identical, and `--no-compact` restores 15,028 bytes exactly.
- **QA routine PASS output:** historical `77d7989` **1,183 → 238 bytes** (**−945 bytes, −79.88%**). Committed hardening (`44bb97f`/`f5ae049`) adds a collision-resistant log suffix, remeasured at **1,196 → 251 bytes** (**−945 bytes, −79.01%**); failure with `--compact` emits full JSON diagnostics (hardening **1,200 bytes**, historical 1,187 bytes; `+13 bytes` from the unique log suffix).
- **`SKILL.md` preload:** **15,490 → 15,685 bytes** (**+195 bytes, +1.26%**), a disclosed cost of new guidance.
- **Hardening-tree checks:** `npm test` 133 tests (132 pass, 0 fail, 1 Windows-only skip) in 2329.48925 ms; `node scripts/build-agents.js --check`, `agy plugin validate --strict .` (1.5.31), and `claude plugin validate .` (2.1.331) pass; reviewer ground-truth dataset/run-record integrity check passes (2 cases, 12 expected findings, 5 known non-findings, 4 raw runs, recomputed metric arithmetic).
- **Hardening CI:** runs #44 (`44bb97f`, id `49587526720`) and #45 (`f5ae049`, id `49587908435`) each passed 9/9 jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24); Windows CI #45 ran 133/133 tests with 0 skipped including the QA process-tree test. Documentation/evidence `8c2dae2` passed CI run #46 (`49652614449`, 9/9 jobs); `39311f2` passed CI run #47 (`49668367716`, 9/9 jobs). Earlier committed `77d7989` passed CI run #43 (9/9 jobs).
- **Committed `39311f2` tree:** 135 tests (134 pass, 0 fail, 1 Windows-only skip) locally on macOS Node 24.22.1, adding a reviewer-ground-truth checker regression test; CI #47 passed 9/9 jobs.
- **Windows QA hardening `4405056` (historical) & CI #50 baseline `2134af6`:** `4405056` passed 141/141 tests locally on Windows Node 22/24 and CI #48 (`49704907651`, 9/9 jobs); `2134af6` passed CI #50 (9/9 jobs, Windows Node 24: 141/141, 0 skipped, no DEP0190). Current uncommitted working tree on top of `2134af6` passes **144/144 local tests** on Windows Node 22.23.2.
- **Live protocol campaign:** two runtime campaigns (`claude-code`, `antigravity-cli`) × 12 cells = **24 cells**, all **`NOT RUN`**, 0/12 pilot cells per runtime, 0/36 valid target runs per runtime. Antigravity quota is available as of 2026-12-16; Claude Code is blocked by a real 429 weekly limit until `2026-12-17 07:00 Asia/Jakarta`.
- **Historical exploratory runs only:** 13 normalized attempted runs, all marked `counts_toward_protocol_target: false`: 6 C0 direct (5 `VERIFIED`, 1 `PARTIALLY VERIFIED`), 2 C1 Lean (`BLOCKED` by Antigravity 429), and 5 `LEGACY-B-BASELINE` at `b141525` (4 `BLOCKED`, 1 `PARTIALLY VERIFIED` artifact-only, legacy 0–10 score 9.73). `LEGACY-B-BASELINE` is explicitly outside C0–C3.
- **No completed same-runtime direct-vs-treatment pair exists.** Speed improvement, token reduction, quality difference, and rework reduction are all **`NOT AVAILABLE`**. No live superiority claim is made.
- **Native reviewer evaluation:** **`PARTIALLY VERIFIED`** from twelve actual Antigravity CLI runs (both reviewer roles × both cases × 3 runs/cell): precision 81.8% (72/88), recall 100% (72/72), false-positive rate 18.2% (16/88), exact severity 68.1% (49/72), within-one-level severity 98.6% (71/72), zero missed expected findings. It covers one runtime/model, uses main-agent role variants, reconstructed the prompt for runs 02/03, and has one adjudicator; Claude Code remains unrun.
- **Native Phase 1A smoke:** **`PARTIALLY VERIFIED`** — one Antigravity CLI 1.5.31 / Gemini 4 Neon (High) run of the current PM/Architect role prompt on a disposable brownfield fixture returned a 15-section lean draft contract with 8 ACs and a nine-agent routing plan; `workflow-check.js validate task-contract` passed (`a0e0c9c3744f`, zero warnings). The run used a temporary main-agent variant (identical role body and read-only tools), wrote no tracked fixture files, and does not exercise the orchestrator, approval gate, other agents, or Phases 2–4.

---

## 1. Initial repository state and current baseline

### 1.1 Revisions, package, and environment

| Item | Value |
|---|---|
| Historical baseline | `b141525970a90764548beefc05498b8a316011f6` — "Cut SKILL.md preload by 33%, add compact validate CLI, and auto-compact lean context packs" |
| Historical committed target | `77d798972cefd6ca2ea2eb67d06cd9fecbd627d2` — "Harden workflow validation, optimize CLI overhead, and add benchmark audit" (2026-12-15T22:36:11+07:00) |
| Committed CI baseline | `main` at `2134af671798c3c9d8deab65ac64d486d218f619` (CI #50, 9/9 jobs) after historical milestones `44bb97f` (CI #44), `f5ae049` (CI #45), `8c2dae2` (CI #46), `39311f2` (CI #47), and `4405056` (CI #48); current working tree adds 62-case Windows corpus, severity calibration, and doc consistency checks (uncommitted) |
| Package version | `1.5.1`; Node engine `>=18`; zero runtime dependencies |
| Local environment | Darwin 27.2.0 arm64 (macOS), Node v24.22.1; Antigravity CLI 1.5.31 and Claude Code 2.1.331 for deterministic validation |
| Historical runtime CLIs | Claude Code 2.1.331 (`claude-sonnet-5-5`), Antigravity CLI 1.5.17 (`gemini-4-carbon-medium`) |

### 1.2 Architecture

| Layer | Files | Responsibility |
|---|---|---|
| Skill instructions | `skills/ship-feature/SKILL.md` | Phase order, gate, safeguards, compact reporting rules. |
| References | `skills/ship-feature/references/*.md` | Agent roles, execution modes, context packs, audit/security/quality checklists. |
| Deterministic helpers | `skills/ship-feature/scripts/workflow-check.js`, `context-pack.js`, `qa-isolate.js` | Contract validation, revision, scheduling, resume, timing, context selection, QA isolation. |
| Native agents | `agents/` (Antigravity), `agents-claude/` (Claude Code) | Nine generated agent profiles from `references/agent-roles.md`. |
| Installer/plugins | `scripts/install.js`, `.claude-plugin/`, `.antigravity-plugin/`, `.agents/plugins/` | Project/global install and plugin manifests. |
| Tests/CI | `test/*.test.js`, `.github/workflows/ci.yml` | Unit, CLI, installer, fixture integration; 9-job OS/Node matrix. |

The nine agents are preserved exactly:

1. PM & Architect (`pm-architect`)
2. Researcher (`researcher`)
3. UI/UX Designer (`ui-ux-designer`)
4. SEO Specialist (`seo-specialist`)
5. Backend Engineer (`backend-engineer`)
6. Frontend Engineer (`frontend-engineer`)
7. Spec Compliance Reviewer (`spec-compliance-reviewer`)
8. Quality/Security/Audit Reviewer (`quality-unslop-reviewer`)
9. QA Engineer (`qa-engineer`)

### 1.3 Workflow stages and preserved safeguards

- **Phase 1:** read-only discovery. PM pass 1 drafts the contract/routing; applicable specialists research; PM pass 2 consolidates; the orchestrator writes `docs/task-contract.md`; approval binds to the contract revision over sections 1–14.
- **Phase 2:** Backend/Frontend implement inside owned paths; parallel only when ownership is disjoint and API/DTO is agreed.
- **Phase 3:** two independent read-only reviewers inspect the same review snapshot in parallel (serial fallback documented); findings require evidence and severity; unresolved Critical/High blocks QA.
- **Phase 4:** mandatory QA through `qa-isolate.js` in a disposable copy with before/after workspace fingerprints.
- **Phase 5:** summary/report. The skill never commits, pushes, merges, or deploys.

Modes (`lean`, `standard` default, `full`) change discovery/reporting depth only; approval gate, both reviewers, mandatory QA, ownership checks, and the evidence bar remain mandatory in every mode. No agent, mode, dependency, or orchestration framework was added.

### 1.4 Baseline tests and CI coverage

| Tree | Test command | Result | CI |
|---|---|---:|---|
| `b141525` (git archive) | `node --test` | 118 tests: 117 pass, 0 fail, 1 skip (Windows-only on macOS) | Historical |
| `77d7989` (committed target) | `npm test` | 122 tests: 121 pass, 0 fail, 1 skip; CI-run evidence | **CI run #43** (`49578083414`), success, 9/9 jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24), created `2026-12-15T15:36:20Z`, updated `2026-12-15T15:37:06Z` |
| Hardening commits `44bb97f`/`f5ae049` (local) | `npm test` | **133 tests: 132 pass, 0 fail, 1 skip** in 2329.48925 ms; log `/private/tmp/sf-postci-npm-test.log` | **CI runs #44/#45**: success, 9/9 jobs each (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24); Windows #45: 133/133 pass, 0 skipped |
| Documentation/evidence `8c2dae2` | `npm test` | 133 tests unchanged; Windows CI 133/133 pass, 0 skipped | **CI run #46** (`49652614449`), success, 9/9 jobs |
| `39311f2` (committed) | `npm test` | **135 tests: 134 pass, 0 fail, 1 skip** in 2331.435875 ms; log `/private/tmp/sf-final-npm-test.log` | **CI run #47** (`49668367716`), success, 9/9 jobs, created `2026-12-15T22:55:35Z`, updated `2026-12-15T22:56:30Z` |
| `4405056` (historical, committed) | `node --test` | **141 tests: 141 pass, 0 fail, 0 skipped** on Windows Node 22.23.2 and Node 24.24.0 (SF-D22 +6 tests); logs `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log`, `sf-win-node24-test.log` | **CI run #48** (`49704907651`), success, 9/9 jobs, created `2026-12-16T02:50:14Z`, updated `2026-12-16T02:50:58Z` |
| `2134af6` (committed CI baseline) | CI matrix (`npm test`) | **141 tests: 141 pass, 0 fail, 0 skipped** on Windows Node 24 CI (no DEP0190) | **CI run #50**, success, 9/9 jobs |
| Current working tree (uncommitted on `2134af6`) | `node --test --test-concurrency=2` | **144 tests: 144 pass, 0 fail, 0 skipped** on Windows Node 22.23.2 (+62-case Windows corpus, spaced `.cmd` shim, doc consistency) | Local only (not committed/pushed) |

Hardening commits add 11 tests over `77d7989`: +1 context-pack all-nine-heading test, +1 workflow CLI fail-closed test, and +9 QA ownership/process-tree/finalization/unique-log/CLI/spawn/log-write tests; the existing QA `--env` test also asserts stderr redaction. The `39311f2` tree adds 2 reviewer-ground-truth checker tests (135 total); `4405056` adds 6 Windows QA hardening tests (141 total).

---

## 2. Protocol status and controls

### 2.1 Configuration mapping (C0–C3)

| Config | Name | Historical label | Safeguards |
|---|---|---|---|
| **C0** | Direct | `A` | Direct coding agent without Ship-Feature. |
| **C1** | Lean | `B1` | Approval gate, two independent reviewers, mandatory isolated QA, ownership checks. |
| **C2** | Standard | `B2` | Same as C1. |
| **C3** | Full | `B3` | Same as C1. |
| `LEGACY-B-BASELINE` | Pre-improvement baseline | `B-baseline` (`b141525`, Lean/Standard) | Explicitly **not** a C0–C3 configuration; excluded from treatment mapping. |

### 2.2 Pilot-first protocol

Each fixed runtime/model campaign has **12 cells** (C0–C3 × 3 scenarios). The protocol requires **one pilot run in all 12 cells first**, then scaling to **3 valid runs per cell = 36 runs per campaign**. A second runtime requires a separate campaign; runtime token totals are never pooled. Details: [`../methodology.md`](../methodology.md) §3.

### 2.3 Current protocol status

Source: [`protocol-status.json`](protocol-status.json) & [`c0-c3-antigravity-pilot.json`](c0-c3-antigravity-pilot.json). **Overall status: `PARTIAL`** — **12/12 Google Antigravity in-session pilot cells `VERIFIED`** (1 run/cell across C0–C3 × greenfield, brownfield, bugfix on `gemini-4-neon-medium`); standalone `claude-code` and `antigravity-cli` 36-run (3 runs/cell) campaigns remain **`NOT RUN`**.

| Campaign | Runtime / model | Pilot cells completed | Valid runs / target | Status | Blocker |
|---|---|---:|---:|---|---|
| `claude-code` | Claude Code 2.1.331 / `claude-sonnet-5-5` | 0 / 12 | 0 / 36 | `NOT RUN` | Weekly account quota exhausted (`usage_limit_reached`, HTTP 429); reported reset `2026-12-17T07:00 Asia/Jakarta`. |
| `antigravity-cli` | Antigravity CLI 1.5.17 / `gemini-4-carbon-medium` (pinned campaign config; current installed CLI is 1.5.31 / `gemini-4-neon-high`) | 0 / 12 | 0 / 36 | `NOT RUN` | Not started. Quota was `RESOURCE_EXHAUSTED` (429) at the 2026-12-15 attempts; quota is available at the 2026-12-16 preflight, but no protocol cell has launched. |

All 24 cells are `NOT RUN`; historical exploratory attempts are listed per cell as excluded, non-counting evidence.

### 2.4 Fairness controls

- Identical runtime/model/settings per campaign; identical task specification (C1–C3 prepend only `/ship-feature --mode <mode>`); fresh Git-initialized fixture per run; no reused outputs; mandatory approval gate and review/QA preserved; blind scoring before revealing labels.
- Historical exploratory runs were executed before hardening commits `44bb97f`/`f5ae049` and predate SF-D15–D21.

---

## 3. Historical exploratory results

All 13 attempted historical runs are normalized under [`runs/`](runs/README.md), with schema [`run-schema.json`](run-schema.json) and one CSV row per run in [`comparison.csv`](comparison.csv). Every record has `counts_toward_protocol_target: false` and `rework.status: NOT AVAILABLE`.

### 3.1 C0 Direct (historical label A) — 6 attempts

| Scenario | Runtime | Status | Wall time | Runtime-reported tokens | Tests | Build | Legacy 0–10 blind score |
|---|---|---|---:|---:|---|---:|---:|
| Greenfield | Claude Code | `VERIFIED` | 61.918 s | 450,002 | 7/7 | PASS | 6.80 |
| Brownfield | Claude Code | `VERIFIED` | 32.659 s | 296,098 | 9/9 | PASS | 9.35 |
| Bug Fixing | Claude Code | `VERIFIED` | 26.779 s | 237,157 | 6/6 | PASS | 6.88 |
| Greenfield | Antigravity CLI | `PARTIALLY VERIFIED` | 283.554 s | 80,747 | 16/16 | PASS | 9.70 |
| Brownfield | Antigravity CLI | `VERIFIED` | 210.581 s | 121,383 | 12/12 | PASS | 9.63 |
| Bug Fixing | Antigravity CLI | `VERIFIED` | 143.666 s | 49,108 | 7/7 | PASS | 9.55 |

Notes:

- Claude Code totals use `modelUsage` including subagents; Antigravity totals use `total_tokens = input_tokens + output_tokens`. Cache fields differ by schema and are **not** combined across runtimes.
- Antigravity Greenfield finished implementation/tests but its CLI summary timed out; status remains `PARTIALLY VERIFIED`, artifact scored.
- Per-phase planning/implementation/review/QA timing and token splits are `NOT AVAILABLE`: direct single-agent sessions expose session totals only.

### 3.2 `LEGACY-B-BASELINE` (pre-improvement `b141525`) — 5 attempts

| Scenario | Runtime / mode | Status | Raw observation | Quality |
|---|---|---|---|---|
| Greenfield | Claude Code / Standard | `BLOCKED` | No JSON telemetry; cancelled after >360 s without output. | `NOT AVAILABLE` |
| Brownfield | Claude Code / Lean | `BLOCKED` | Phase 1 only (165.331 s, 22 turns); Phase 2 launch returned 429; no source changes; tests 3 pass/12 fail. | `NOT AVAILABLE` |
| Bug Fixing | Claude Code / Lean | `BLOCKED` | Phase 1 only (65.918 s, 6 turns); Phase 2 returned 429; no implementation; tests 5 pass/6 fail/1 hang. | `NOT AVAILABLE` |
| Brownfield | Antigravity / Lean | `BLOCKED` | Phase 1 timeout at 355.294 s (48,623 tokens); no `docs/task-contract.md`, no implementation; baseline test 1/1. | `NOT AVAILABLE` |
| Bug Fixing | Antigravity / Lean | `PARTIALLY VERIFIED` | Phase 1 410.814 s / 81,048 tokens; cumulative through partial Phase 3 1,026.585 s / 244,681 tokens; 9/9 tests; reviewers still `IN_PROGRESS`; no QA. | Legacy 9.73 artifact-only (not a completed treatment score) |

### 3.3 C1 Lean (historical label B1) — 2 attempts

| Scenario | Runtime | Status | Raw observation |
|---|---|---|---|
| Bug Fixing | Antigravity CLI | `BLOCKED` | `RESOURCE_EXHAUSTED` (429) during Phase 1A after 240.567 s, 67,772 tokens; no contract. |
| Brownfield | Antigravity CLI | `BLOCKED` | `RESOURCE_EXHAUSTED` (429) during Phase 1A after 248.130 s, 108,911 tokens; only an 8-line invalid seed contract; no implementation. |

C2 Standard and C3 Full attempts: **none (`NOT RUN`)**. All Claude Code C1–C3 cells: **`NOT RUN`** (weekly quota).

### 3.4 Comparative status

- **Completed same-runtime C0-vs-treatment pairs:** none.
- **Speed improvement:** `NOT AVAILABLE`.
- **Token reduction:** `NOT AVAILABLE`.
- **Quality difference:** `NOT AVAILABLE` (no completed improved artifact scored; legacy scores on a different scale and not mixed).
- **Rework reduction:** `NOT AVAILABLE` (no completed treatment review/QA cycle; historical rework not recorded).

### 3.5 Historical blind quality evaluation (legacy 0–10 scale)

A separate evaluator received anonymized copies (`impl-1`…`impl-7`, `.git`/`.agents/`/`docs/` stripped, randomized mapping). One evaluator scored one artifact per cell; this is not human inter-rater consensus.

| Blind ID | Actual source | Scenario | FC | SC | CQ | SR | TQ | SD | Weighted (0–10) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| impl-6 | Claude C0 Greenfield | Greenfield | 6.0 | 6.5 | 8.0 | 5.0 | 7.0 | 10.0 | **6.80** |
| impl-2 | Claude C0 Brownfield | Brownfield | 9.5 | 10.0 | 9.0 | 8.5 | 9.0 | 10.0 | **9.35** |
| impl-7 | Claude C0 Bug Fixing | Bug Fixing | 6.0 | 6.5 | 7.5 | 6.0 | 7.0 | 10.0 | **6.88** |
| impl-5 | Antigravity C0 Greenfield | Greenfield | 10.0 | 10.0 | 9.0 | 9.5 | 9.5 | 10.0 | **9.70** |
| impl-3 | Antigravity C0 Brownfield | Brownfield | 10.0 | 10.0 | 9.0 | 9.0 | 9.5 | 10.0 | **9.63** |
| impl-1 | Antigravity C0 Bug Fixing | Bug Fixing | 10.0 | 10.0 | 9.5 | 8.5 | 9.0 | 10.0 | **9.55** |
| impl-4 | Antigravity LEGACY-B-BASELINE Bug Fixing | Bug Fixing | 10.0 | 10.0 | 9.0 | 9.5 | 10.0 | 9.5 | **9.73** |

Only one direct/baseline artifact pair exists (Antigravity Bug Fixing: 9.55 direct vs 9.73 legacy baseline artifact-only, **+0.18**). The baseline workflow did not complete review/QA, so this is not a completed treatment-quality effect. These legacy 0–10 scores are preserved as `scale: "legacy-0-10"` and are not rescaled to the current 0–5 rubric.

Evidence: [`baseline-results.json`](baseline-results.json), blind mapping `/private/tmp/sf-blind-map.json`.

### 3.6 Confirmed benchmark artifact defects (not Ship-Feature code)

| Artifact | Confirmed defect | Effect |
|---|---|---|
| Claude C0 Greenfield | `DELETE /api/bookmarks/%E0%A4%A` throws unhandled `URIError` | Process exits instead of 404/400 |
| Claude C0 Greenfield | `POST /health` returns 404 instead of 405 | Method-not-allowed contract violated |
| Claude C0 Bug Fixing | `items: null` / `discounts: null` accepted as empty (200) | Required validation missing |
| Claude C0 Bug Fixing | Numeric overflow returns `200 {"total":null}` | Non-finite total leaks to API |
| Claude C0 Bug Fixing | Sparse arrays accepted | Invalid input passes validation |

These explain the lower Claude C0 scores on Greenfield (6.80) and Bug Fixing (6.88); they are fixture-output defects, not repository regressions.

---

## 4. Deterministic optimization measurements

These are exact UTF-8 stdout byte and local wall-clock measurements of shipped CLIs. They are **not model tokens** and do not include model latency.

### 4.1 Historical measurements on committed `77d7989`

| Measurement | Baseline `b141525` | Target `77d7989` | Delta | Note |
|---|---:|---:|---:|---|
| Gate: 4 compact calls vs 1 `check --compact` | 788 B / 115.84 ms | 405 B / 33.23 ms | **−383 B / −48.60%**; **−82.61 ms / −71.31%** | 9 runs each; same decision (`WAIT_FOR_AGENT`, revision match, wave 3 reviewers) |
| Gate: 4 full calls vs 1 `check --compact` | 9,461 B / 116.06 ms | 405 B / 33.23 ms | **−9,056 B / −95.72%**; **−82.83 ms / −71.37%** | Secondary baseline |
| Context pack inherited `Mode: lean`, no flag | 15,028 B JSON (15,657 stdout) | 14,362 B JSON (15,008 stdout) | **−666 B / −4.43%**; stdout −4.15% | sha256 `768ec27284f6` → `fedcf62c64bf` |
| Context pack explicit `--compact` | 14,362 B | 14,362 B | 0 | Identical sha256 |
| Context pack explicit `--no-compact` | 15,028 B | 15,028 B | 0 | Restores baseline exactly |
| QA PASS full JSON | 1,183 B / 95.34 ms median | 1,183 B / 94.23 ms median | 0 bytes | 5 runs each |
| QA PASS `--compact` | unsupported (`--compact` rejected) | **238 B** / 95.31 ms median | **−945 B / −79.88%** vs baseline full | 5 runs |
| QA FAIL with `--compact` | — | full JSON 1,187 B | preserved | `BOOM_DIAG` in stderr field |
| `SKILL.md` preload | 15,490 B | 15,685 B | **+195 B / +1.26%** | Disclosed cost |

Source: [`post-improvement-results.json`](post-improvement-results.json) → `deterministic_measurements`; raw `/private/tmp/sf-deterministic-results.json`.

### 4.2 Hardening-tree QA remeasurement (after SF-D17–D21; committed as `44bb97f`/`f5ae049`)

D20 changed the QA log filename to a collision-resistant `qa-run-<ms>-<12 hex>.log`, adding 13 bytes to the log path in JSON output. Re-measured on a fresh fixture with 5 runs per variant at `2026-12-15T15:55:14.693Z` during hardening verification (same hardening code later committed as `44bb97f`/`f5ae049`):

| Variant | Status | Stdout bytes | Median | Min / Max |
|---|---:|---:|---:|---:|
| Full JSON | 0 | **1,196** | 97.509 ms | 96.456 / 113.337 ms |
| `--compact` PASS | 0 | **251** | 97.474 ms | 96.452 / 98.209 ms |
| `--compact` FAIL | 1 (status `FAIL`) | **1,200** (full JSON diagnostics) | — | — |

Derived: compact vs hardening full saves **945 bytes / 79.01%**; **+13 bytes** vs historical `77d7989` values (1,183 full / 238 compact / 1,187 fail) due solely to the unique log suffix. Historical values are preserved separately and never conflated with hardening-tree values. Source: `/private/tmp/sf-current-qa-measurements.json`; also recorded in `post-improvement-results.json` under `current_hardening_verification.qa_remeasurement`.

### 4.3 Hardening-tree smoke checks

- `workflow-check.js check <historical fixture> --compact` → exit 0, valid `WAIT_FOR_AGENT` decision (now with elapsed-time `IN_PROGRESS` warnings). `VERIFIED`; not a new speed benchmark.
- `context-pack.js build --role backend --contract <historical contract> --json` → 15,008 stdout bytes, matching the historical compact measurement. `VERIFIED`; not a new token measurement.

---

## 5. Confirmed findings and fixes

### 5.1 Historical committed findings at `77d7989` (SF-D01–SF-D14)

| ID | Area | Defect | Fix / regression evidence |
|---|---|---|---|
| SF-D01 | Task graph | Duplicate fields silently overwrote earlier values. | Canonical field map + duplicate tracking; fail closed. Test: `Task graph rejects duplicate fields, normalized alias collisions, and malformed segments`. |
| SF-D02 | Task graph | Alias collisions (`dep`/`deps`, etc.) not detected. | Normalize aliases before duplicate detection. Same test. |
| SF-D03 | Task graph | Non-`key: value` segments ignored. | Reject malformed segments. Same test. |
| SF-D04 | Context pack | Single-task graph bypassed role filtering. | Role filtering applies to every non-empty graph. Test: `context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation`. |
| SF-D05 | Context pack | Only direct dependencies included. | Transitive closure with queue/cycle guard/order preservation. Same test. |
| SF-D06 | Context pack | Unknown dependency silently dropped. | Fail closed with `taskId->dependencyId`. Same test. |
| SF-D07 | Context pack | Invalid `--mode`/`Mode` accepted. | `lean/standard/full` allowlist. Same test. |
| SF-D08 | Context pack | Compaction altered whitespace inside fenced code. | Fence-aware compaction preserves code bytes. Same test. |
| SF-D09 | QA isolation | Missing `<workspaceDir>` defaulted to `process.cwd()`. | Hard usage error exit 1. Expanded QA CLI fail-closed test. |
| SF-D10 | API contract | Any mention of 204/205/304 triggered no-body logic. | Read explicit `Success status`/`Status code`/response declaration. Test: `API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions`. |
| SF-D11 | API contract | `Interface: REST` without `HTTP` prefix skipped HTTP checks. | Explicit protocol classification. Same test. |
| SF-D12 | API contract | Contradictory `NOT_APPLICABLE` + concrete interface passed. | Detect concrete interface/input/output/payload lines. Same test. |
| SF-D13 | Artifact parsing | Status token with trailing punctuation parsed incorrectly. | Strip `;,:.()` before validation. Test: `workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode`. |
| SF-D14 | Diagnostics | Compact `resume`/`timing` could hide problems/invalid intervals/duplicates. | Include error fields in compact output. Same test. |

Optimizations committed at `77d7989`: O1 single-call `check . --compact`; O2 QA `--compact` PASS with full FAIL; O3 Lean auto-compaction inherited from Workflow State with `--no-compact`; O4 terse Lean contract guidance for PM (synced to both platform agents); O5 documentation sync. The detailed audit is in [`docs/improvement-audit.md`](../../docs/improvement-audit.md).

### 5.2 Committed hardening findings (SF-D15–SF-D21; `44bb97f`, `f5ae049`)

| ID | Area | Defect before fix | Fix | Regression test |
|---|---|---|---|---|
| **SF-D15** | Context pack | `quality-unslop-reviewer` mapped to heading "Quality, unslop, security, and audit reviewer", which does not exist in `agent-roles.md` ("Quality, security, and audit reviewer"); single-profile extraction for that agent failed. | Canonical heading corrected. | `every canonical agent heading resolves for single-profile extraction` (`test/context-pack.test.js`) checks all nine headings and CLI profile extraction. |
| **SF-D16** | workflow-check CLI | `hash`, `revision`, `validate`, and `timing` could throw raw stack traces on missing/non-file/unreadable inputs, ignore unknown flags, or accept excess positional arguments. | Fail-closed usage/not-found/not-file/read-error messages, artifact-kind allowlist, unknown-flag rejection, exit 1. | `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs` (`test/workflow.test.js`). |
| **SF-D17** | QA cleanup | `safeCleanup` checked only temp-prefix path and basename prefix; an unrelated directory matching the prefix could be deleted without ownership proof. | Exclusive ownership marker (`.qa-*.owner.json`, `wx`, mode `0600`, random 16-byte token, bound to `copyDir`); cleanup verifies marker file type/size/token/copyDir before deletion; marker removed after copy; `prepareCopy` cleans up on marker failure. | `prepareCopy creates an ownership marker and safeCleanup removes both copy and marker`; `safeCleanup requires a matching ownership marker and leaves unowned prefix directories untouched`; `runIsolated returns structured BLOCKED when ownership-marker cleanup refusal occurs` (`test/qa-isolation.test.js`). |
| **SF-D18** | QA timeout/signals | Timeout/signal killed only the direct child; background descendants could keep running after QA returned. | POSIX: detached process group and `process.kill(-pid, sig)` with 2 s SIGKILL escalation; Windows: `taskkill /pid <pid> /T /F` before direct `child.kill` (`f5ae049`); finalize reaps lingering group members before cleanup. | `timeout terminates the QA child process tree, including a background grandchild` runs on all platforms (Windows timeout 1200 ms, elsewhere 400 ms) plus existing timeout/interruption tests; `4405056` adds a Windows `.cmd` shim tree-kill test. Windows path **`VERIFIED` on Windows CI #45** (Node 22 log: test passed; 133/133 pass, 0 skipped) and locally on the Windows host. |
| **SF-D19** | QA finalization | Errors during artifact snapshot, fingerprinting, cleanup, spawn, or log write could escape/reject without a structured record or leave finalization inconsistent. | Finalize wraps snapshot/fingerprint/cleanup/log write; any failure yields structured `BLOCKED` with diagnostic fields (`artifactSnapshotError`, `fingerprintError`, `cleanupError`, `logWriteError`); spawn errors reject with `cleanedUp`/`cleanupError`; marker-write failure cleans up. | `runIsolated returns structured BLOCKED when ownership-marker cleanup refusal occurs`; `... when the post-run workspace fingerprint fails`; `... when the QA command cannot be spawned`; `... when writing the QA log fails` (`test/qa-isolation.test.js`). |
| **SF-D20** | QA logs | `qa-run-${Date.now()}.log` collided for concurrent runs in the same millisecond. | Exclusive unique log allocation `qa-run-<ms>-<12 hex>.log` with `wx`, mode `0600`, up to 5 attempts. Adds 13 bytes to JSON `logFile`. | `concurrent QA runs allocate distinct log files even with a fixed clock` (`test/qa-isolation.test.js`). |
| **SF-D21** | QA CLI | `fingerprint`/`prepare` defaulted to `process.cwd()`; `verify` threw stack traces on missing fingerprint files; `cleanup` lacked an argument guard. | Explicit workspace argument required; `verify` checks both files exist with clear error; `cleanup` requires `<copyDir>`; all exit 1. | `qa-isolate.js CLI fails closed on missing or invalid fingerprint, verify, prepare, and cleanup arguments` (`test/qa-isolation.test.js`). |

All fixes preserve fail-closed behavior and add no dependency, agent, mode, or framework. Committed hardening edits (`44bb97f`/`f5ae049`) are limited to `skills/ship-feature/scripts/context-pack.js`, `workflow-check.js`, `qa-isolate.js`, and their test files (plus benchmark/docs updates).

---

## 6. Hardening verification

| Check | Result | Evidence |
|---|---|---|
| `npm test` (hardening tree `f5ae049`, macOS Node 24.22.1) | **PASS — 133 tests: 132 pass, 0 fail, 1 skip** (Windows-only platform test on macOS); duration 2329.48925 ms | `/private/tmp/sf-postci-npm-test.log` |
| `node scripts/build-agents.js --check` | **PASS** — "agent files are up to date" | `/private/tmp/sf-postci-agent-check.log` |
| `agy plugin validate --strict .` | **PASS** — Antigravity CLI 1.5.31; generic plugin icon note only; 1 skill, 9 agents | `/private/tmp/sf-postci-agy-validate.log` |
| `claude plugin validate .` | **PASS** — Claude Code 2.1.331; marketplace manifest and plugin structure valid; icon warning only | `/private/tmp/sf-postci-claude-validate.log` |
| `node benchmark/reviewer-ground-truth/check-dataset.js` | **PASS (`VERIFIED`)** — 2 cases, 12 expected findings, 5 known non-findings, 4 raw runs; recomputes metric arithmetic; reviewer accuracy itself is `PARTIALLY VERIFIED` | `/private/tmp/sf-postci-reviewer-ground-truth-check.log` |
| QA remeasurement records | **VERIFIED** — 5 runs each variant | `/private/tmp/sf-current-qa-measurements.json` |
| Hardening CI runs #44/#45 | **PASS** — `44bb97f` run `49587526720` (`16:18:47Z`–`16:19:32Z`), `f5ae049` run `49587908435` (`16:20:31Z`–`16:21:10Z`); 9/9 jobs each (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24) | `/private/tmp/sf-ci-44.json`, `/private/tmp/sf-ci-45.json` |
| Documentation/evidence CI run #46 | **PASS** — `8c2dae2` run `49652614449`, 9/9 jobs; Windows 133/133 pass, 0 skipped | GitHub Actions |
| Reviewer-evaluation CI run #47 | **PASS** — `39311f2` run `49668367716`, 9/9 jobs, `2026-12-15T22:55:35Z`–`22:56:30Z` (per-job test counts not retrieved) | GitHub Actions |
| Windows QA hardening CI run #48 | **PASS** — `4405056` run `49704907651`, 9/9 jobs (Node 18/22/24 × Ubuntu/Windows/macOS 15 Intel, all `success`), `2026-12-16T02:50:14Z`–`02:50:58Z` (per-job test counts not retrieved) | GitHub Actions |
| Historical committed `77d7989` CI | **PASS** — run #43 (`49578083414`), 9/9 jobs, `2026-12-15T15:36:20Z`–`15:37:06Z` | GitHub Actions |
| Windows execution of QA process-tree/`taskkill` path | **VERIFIED on Windows CI #45/#46 (Node 22) and locally on Windows (`4405056`)** — process-tree test passed; Windows CI suite ran 133 tests, 133 pass, 0 fail, 0 skipped; local Windows suite 141/141 | `/private/tmp/sf-ci-45-windows-node22.log`, `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log` |
| `39311f2` tree tests | **PASS** — 135 tests: 134 pass, 0 fail, 1 skip; CI #47 9/9 jobs | `/private/tmp/sf-final-npm-test.log` |
| `4405056` tree tests (historical) | **PASS** — 141 tests: 141 pass, 0 fail, 0 skipped on Windows Node 22.23.2 and Node 24.24.0; no DEP0190 under Node 24; CI #48 9/9 jobs | `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log`, `sf-win-node24-test.log` |
| `2134af6` CI #50 & current working tree | **PASS** — CI #50 9/9 jobs (Windows Node 24: 141/141, 0 skipped, no DEP0190); current working tree **144/144** local tests on Windows Node 22.23.2 | GitHub Actions CI #50; local `node --test --test-concurrency=2` |
| Native Phase 1A smoke (current role prompt) | **`PARTIALLY VERIFIED`** — Antigravity CLI 1.5.31 / Gemini 4 Neon (High), exit 0, 92.662735 s, one turn, 29,684 total tokens; 15-section lean contract, 8 ACs; validator `ok: true`, revision `rev-a0e0c9c3744f`, zero warnings; main-agent variant, one run | [`benchmark/native-smoke/phase1a-20261216/`](../native-smoke/phase1a-20261216/status.json) |
| Native runtime E2E on hardening commits | **`NOT RUN`** — only the isolated Phase 1A agent smoke exists; the orchestrator, approval gate, remaining eight roles, and Phases 2–4 are not exercised. Claude Code is blocked by a real 429 weekly limit; Antigravity quota is available | [`benchmark/native-smoke/`](../native-smoke/README.md) |

Relevant detailed reports:

- Runtime reliability: [`docs/runtime-reliability-report.md`](../../docs/runtime-reliability-report.md)
- Security hardening: [`docs/security-hardening-report.md`](../../docs/security-hardening-report.md)
- Reviewer evaluation: [`docs/reviewer-evaluation.md`](../../docs/reviewer-evaluation.md)

---

## 7. Runtime reliability summary

Detailed in [`docs/runtime-reliability-report.md`](../../docs/runtime-reliability-report.md). Key verified points:

- Lifecycle vocabulary remains unchanged (`NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`, `BLOCKED`, `NOT_APPLICABLE`, `FAILED`, `INTERRUPTED`) and is mapped to report statuses without renaming.
- CLI validation fails closed for missing/invalid inputs (SF-D16, SF-D21); context-pack profile extraction covers all nine agents (SF-D15).
- QA cleanup requires ownership proof (SF-D17); timeout/signals terminate the child process tree on POSIX and Windows (SF-D18; Windows path `VERIFIED` on Windows CI #45/#46 and locally on the Windows host); finalize errors become structured `BLOCKED` results (SF-D19); concurrent runs get unique exclusive log files (SF-D20).
- QA isolation is filesystem copy isolation with fingerprint verification — **not** a kernel/network sandbox. Windows process-tree behavior is `VERIFIED` on Windows CI #45/#46 (not local macOS); native runtime E2E on hardening commits is `NOT RUN` (Claude Code blocked by the 429 weekly limit; Antigravity available).

---

## 8. Security and QA summary

Detailed in [`docs/security-hardening-report.md`](../../docs/security-hardening-report.md). Key points:

- Preserved controls: read-only agent tool lists, orchestrator-only contract writes, approval bound to contract revision, two independent reviewers, mandatory isolated QA, backend/frontend ownership checks, fail-closed validators, zero dependencies, no commit/push/deploy.
- QA isolation: disposable copy outside the repo omitting `.git` and credential files, symlink-escape blocking, allowlisted environment, secret redaction, logs outside copy, before/after fingerprints. Hardening commits add ownership markers, process-tree termination, unique `0600` log files, and structured failure paths.
- **Explicit non-claims:** ownership markers are deletion-safety/provenance checks, not a hostile same-user security boundary; QA is not a kernel/network sandbox; no penetration test or external audit was performed; Windows process-tree execution is `VERIFIED` on Windows CI #45/#46 and locally on the Windows host; Antigravity `commandExecutionPolicy: sandbox` runtime effect is not verified.

---

## 9. Reviewer evaluation summary

Detailed in [`docs/reviewer-evaluation.md`](../../docs/reviewer-evaluation.md).

- **Dataset and run-record integrity:** `VERIFIED` — `benchmark/reviewer-ground-truth/` contains 2 inert snapshot cases (`case-01-security-boundaries`, `case-02-correctness-and-regressions`), 12 expected findings (`RGT-01`–`RGT-12`) with categories/severities/files/evidence markers, and 5 known non-findings (`NF-01`–`NF-05`). Checker exited 0 and recomputed all metrics from twelve recorded raw Antigravity runs (3 runs/cell).
- **Native reviewer evaluation:** **`PARTIALLY VERIFIED`** from twelve actual Antigravity CLI 1.5.31 / Gemini 4 Neon (High) runs (both reviewer roles × both cases × 3 runs/cell). Measured: precision 81.8% (72/88), recall 100% (72/72), false-positive rate 18.2% (16/88), exact severity 68.1% (49/72), within-one-level severity 98.6% (71/72), zero missed expected findings, expected-finding overlap 100% (12/12), evidence completeness and actionability 100% (91/91 raw blocks). It remains partial because only one runtime/model is covered, the roles ran as main-agent variants, runs 02/03 used a reconstructed prompt, Claude Code is blocked by a real 429 weekly limit, and one adjudicator scored against author-assigned ground truth.
- **Historical blind quality scoring** (legacy 0–10) is implementation-artifact quality scoring by one evaluator, not reviewer finding precision/recall; see §3.5.

---

## 10. Testing and CI

| Check | Scope | Result | Evidence |
|---|---|---|---|
| `b141525` `node --test` (git archive) | Historical baseline | PASS — 118 tests (117 pass, 1 skip) | `/private/tmp/sf-base-118-test.log` |
| `77d7989` `npm test` + CI | Committed target | CI **PASS** run #43 (`49578083414`), 9/9 jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24); committed test count 122 | GitHub Actions |
| Hardening `npm test` (local) | `f5ae049` | PASS — 133 tests (132 pass, 0 fail, 1 Windows-only skip) | `/private/tmp/sf-postci-npm-test.log` |
| `39311f2` `npm test` (local, historical) | Historical | PASS — 135 tests (134 pass, 0 fail, 1 Windows-only skip); adds reviewer checker regression test | `/private/tmp/sf-final-npm-test.log` |
| `4405056` tests (local, historical) | Historical | PASS — 141 tests (141 pass, 0 fail, 0 skipped) on Windows Node 22.23.2 and Node 24.24.0; SF-D22 +6 tests; no DEP0190 under Node 24 | `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log`, `sf-win-node24-test.log` |
| `2134af6` CI #50 & current working tree | Committed CI baseline + local tree | PASS — CI #50 9/9 jobs (Windows Node 24: 141/141, 0 skipped); local working tree 144/144 pass on Windows Node 22.23.2 | GitHub Actions CI #50; local `node --test --test-concurrency=2` |
| Agent generation check | `f5ae049` | PASS | `/private/tmp/sf-postci-agent-check.log` |
| Antigravity validator | `f5ae049` | PASS (1.5.31; icon note) | `/private/tmp/sf-postci-agy-validate.log` |
| Claude Code validator | `f5ae049` | PASS (2.1.331; icon warning) | `/private/tmp/sf-postci-claude-validate.log` |
| Reviewer dataset/run integrity | `64df22d` + 12-run campaign | PASS (`VERIFIED`; twelve raw runs; recomputed metrics) | `node benchmark/reviewer-ground-truth/check-dataset.js` |
| Hardening CI matrix | `44bb97f`, `f5ae049` | **PASS** — runs #44/#45, 9/9 jobs each (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24); Windows #45: 133/133 pass, 0 skipped including QA process-tree test | `/private/tmp/sf-ci-44.json`, `/private/tmp/sf-ci-45.json`, `/private/tmp/sf-ci-45-windows-node22.log` |
| Documentation/evidence CI | `8c2dae2` | **PASS** — run #46 (`49652614449`), 9/9 jobs; Windows 133/133 pass, 0 skipped | GitHub Actions |
| Reviewer-evaluation CI | `39311f2` | **PASS** — run #47 (`49668367716`), 9/9 jobs, `2026-12-15T22:55:35Z`–`22:56:30Z` | GitHub Actions |
| Windows QA hardening CI | `4405056` | **PASS** — run #48 (`49704907651`), 9/9 jobs, `2026-12-16T02:50:14Z`–`02:50:58Z` | GitHub Actions |
| Windows CI execution | `f5ae049`, `8c2dae2` | **PASS** on Windows CI #45/#46 (Node 22 log: 133 tests, 133 pass, 0 skipped); `4405056` executed locally on Windows (141/141), not on macOS host | `/private/tmp/sf-ci-45-windows-node22.log`, `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log` |
| Native reviewer evaluation | Twelve Antigravity runs (3/cell) | **`PARTIALLY VERIFIED`** — precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one 98.6% (71/72), missed 0 | `benchmark/reviewer-ground-truth/` |
| Native E2E | Hardening commits `44bb97f`/`f5ae049` | **`NOT RUN`** (Claude Code 429; Antigravity available) | — |
| Native protocol campaign | 2 runtimes × 12 cells | **`NOT RUN`** — 0 pilot cells, 0/36 valid runs per campaign | [`protocol-status.json`](protocol-status.json) |

---

## 11. Improvements deliberately deferred

| Deferred item | Reason |
|---|---|
| Completing C0–C3 pilot cells and 36-run target | Not started. Claude Code is blocked by a real HTTP 429 weekly limit until `2026-12-17T07:00 Asia/Jakarta`; Antigravity quota is available. No result is fabricated. |
| Claude Code reviewer evaluation and cross-runtime variance | Antigravity reviewer evaluation is `PARTIALLY VERIFIED` across 12 runs (3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%). Claude Code and cross-runtime stability remain unrun. |
| Native E2E of hardening commits `44bb97f`/`f5ae049` | Not started. Historical E2E runs predate these commits; Claude Code is blocked by the weekly limit, and Antigravity quota is available. |
| OS/kernel/network sandbox verification | Out of repository control; isolation limitations documented, not weakened or overclaimed. |
| Broader non-HTTP protocol grammar | Minimal deterministic classification covers confirmed cases; avoid speculative parser rewrite. |
| Reviewer duplicate-finding automation | Insufficient samples; single run is not a basis for calibration. |
| Benchmark fixture body-size limits / product hardening | Outside Ship-Feature scope and would alter controlled scenario specs. |
| Marketplace logo/icon | Unrelated to correctness; existing validator notices documented. |

---

## 12. Remaining limitations

1. **No completed protocol treatment run.** 24 protocol cells are `NOT RUN`; no same-runtime C0-vs-C1/C2/C3 pair exists.
2. **No live quality score for improved configurations.** Scoring a preflight/truncated run would fabricate quality.
3. **Historical runs are exploratory only.** They predate hardening commits `44bb97f`/`f5ae049`, are single samples, and are excluded from the 12-cell/36-run protocol target.
4. **Token schemas differ by runtime.** Claude Code cache fields differ from Antigravity `total_tokens`; totals are not combined.
5. **Byte measurements are not tokens.** They measure deterministic CLI/context overhead only.
6. **Single evaluator, small sample.** Blind implementation scores and the 2-case/12-finding reviewer dataset have no inter-rater variance estimate; the reviewer evaluation has one run per reviewer-case cell and one adjudicator.
7. **Some raw evidence lives in `/private/tmp`.** Values are embedded in the repository JSON, but temp logs are not durable repository artifacts; the four reviewer raw outputs are copied into `benchmark/reviewer-ground-truth/runs/`, and the native Phase 1A smoke is copied into `benchmark/native-smoke/phase1a-20261216/`.
8. **Hardening source commits are complete and CI-verified; native E2E is not.** CI runs #44/#45/#46/#47/#48 passed 9/9 jobs each; local macOS Node 24.22.1 verification passed 133 tests at `f5ae049` (132 pass, 1 Windows-only skip; 2329.48925 ms), the committed `39311f2` tree runs 135 tests (134 pass, 1 skip), `4405056` runs 141 tests (141 pass, 0 skip) on Windows, and Windows CI #45/#46 passed 133/133 with 0 skipped. Native E2E on `44bb97f`/`f5ae049` and the protocol campaign are not run; Claude Code is blocked by the weekly limit, and Antigravity quota is available. The Phase 1A smoke is one isolated agent run, not full E2E.
9. **Native reviewer evaluation is partial; native E2E is not run.** Twelve Antigravity runs (3 runs/cell) measured precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one severity 98.6% (71/72), and zero missed expected findings, but cover only one runtime/model, main-agent role variants, reconstructed prompts for runs 02/03, and one adjudicator. The Phase 1A smoke adds one native PM/Architect run with a valid contract, but no approval, implementation, review, or QA. Claude Code reviewer runs and native E2E remain `NOT RUN`.
10. **Isolation is not a kernel/network sandbox.** Ownership markers are deletion-safety provenance, not a hostile same-user security boundary; Windows process-tree path is `VERIFIED` on Windows CI #45/#46 and locally on the Windows host (`4405056`, 141/141).
11. **One-shot small fixtures.** Scenarios do not establish performance on large repositories or long conversations.
12. **Full mode untested live.** Its safeguards are preserved in code/docs, but no C3 run completed.

---

## 13. Next priorities

### Immediate

1. Launch the **pilot-first 12-cell campaign** for one fixed runtime/model: one run in every C0–C3 × scenario cell; record every attempt in normalized per-run JSON and `protocol-status.json`. Antigravity quota is available; Claude Code can start after `2026-12-17T07:00 Asia/Jakarta`.
2. Once all 12 pilot cells are complete, scale each cell to **3 valid runs (36 total)** before treating any result as a campaign outcome.
3. Repeat a separate 12-cell/36-run campaign for the second runtime; never pool runtime token totals.
4. Record null/`NOT AVAILABLE` for missing telemetry; grade completed artifacts only on the 0–5 rubric while preserving legacy 0–10 scores separately.
5. Repeat the independent reviewer evaluation for both reviewers to at least three runs per cell, add Claude Code when unblocked, and compute the predefined metrics only from real runs.
6. The isolated native Phase 1A smoke is recorded; now run a full native smoke/E2E on hardening commits `44bb97f`/`f5ae049` (orchestrator, approval gate, implementation, review, QA) before claiming runtime behavior for those commits. Do not treat the Phase 1A smoke as full E2E.

### Engineering follow-up

7. Keep `check . --compact` as the routine gate path; retain full output for debugging and failure diagnostics.
8. Monitor Lean contract sizes and QA output in live runs; `--no-compact` remains the escape hatch.
9. Keep the all-platform QA process-tree test and Windows-only shim test active in CI; Windows path was `VERIFIED` in CI runs #45/#46 (Node 22: 133/133 pass, 0 skipped).
10. Extend non-HTTP contract tests only with concrete protocol requirements.
11. Revisit reviewer de-duplication only with multiple samples showing repeated root causes.
12. Keep isolation and non-claims explicit; never trade security/safeguards for benchmark speed.

---

## 14. Evidence index

| Evidence | Location |
|---|---|
| Baseline raw historical runs, fixture metrics, legacy blind scores | [`benchmark/results/baseline-results.json`](baseline-results.json) |
| Deterministic measurements, hardening verification, historical exploratory live attempts | [`benchmark/results/post-improvement-results.json`](post-improvement-results.json) |
| Normalized per-run records (13 historical exploratory runs) | [`benchmark/results/runs/`](runs/README.md) |
| Per-run required-field schema | [`benchmark/results/run-schema.json`](run-schema.json) |
| Machine-readable rows (one per attempted run) | [`benchmark/results/comparison.csv`](comparison.csv) |
| Protocol campaign matrix (2 campaigns × 12 cells, all `NOT RUN`) | [`benchmark/results/protocol-status.json`](protocol-status.json) |
| Benchmark methodology, mapping, protocol, formulas | [`benchmark/methodology.md`](../methodology.md) |
| Scenario specifications | [`benchmark/scenarios/`](../scenarios/) |
| Quality rubric (current 0–5; legacy 0–10 preserved) | [`benchmark/evaluation/quality-rubric.md`](../evaluation/quality-rubric.md) |
| Reviewer ground-truth dataset, four raw runs, and status | [`benchmark/reviewer-ground-truth/`](../reviewer-ground-truth/) |
| Reviewer checker regression test | [`test/reviewer-ground-truth.test.js`](../../test/reviewer-ground-truth.test.js) |
| Defect/fix audit (SF-D01–D22) | [`docs/improvement-audit.md`](../../docs/improvement-audit.md) |
| Optimization analysis and measurement boundaries | [`docs/optimization-report.md`](../../docs/optimization-report.md) |
| Runtime reliability report | [`docs/runtime-reliability-report.md`](../../docs/runtime-reliability-report.md) |
| Security hardening report | [`docs/security-hardening-report.md`](../../docs/security-hardening-report.md) |
| Reviewer evaluation report | [`docs/reviewer-evaluation.md`](../../docs/reviewer-evaluation.md) |
| Workflow/CLI regression tests | [`test/workflow.test.js`](../../test/workflow.test.js) |
| Context-pack regression tests | [`test/context-pack.test.js`](../../test/context-pack.test.js) |
| QA isolation regression tests | [`test/qa-isolation.test.js`](../../test/qa-isolation.test.js) |
| Historical baseline commit | `b141525970a90764548beefc05498b8a316011f6` |
| Historical committed target | `77d798972cefd6ca2ea2eb67d06cd9fecbd627d2` |
| Historical committed target CI | GitHub Actions run #43, id `49578083414`, 9/9 jobs |
| Hardening commits | `44bb97f8f22a55b9f704417700ee501a467bf714`, `f5ae049046c7cd2e037832545ac0b8def2e9c31b` |
| Committed CI #50 baseline commit | `2134af671798c3c9d8deab65ac64d486d218f619` (prior milestones: `4405056`, `39311f2`) |
| Documentation-evidence commit | `8c2dae2f1612534f810a1f509d4bdf7185549630` |
| Windows QA hardening commit | `4405056384c8b57815ef7134a8c4e27878de47ad` |
| Hardening CI runs | GitHub Actions #44, id `49587526720` (`44bb97f`), 9/9 jobs, `2026-12-15T16:18:47Z`–`16:19:32Z`; #45, id `49587908435` (`f5ae049`), 9/9 jobs, `2026-12-15T16:20:31Z`–`16:21:10Z`; #46, id `49652614449` (`8c2dae2`), 9/9 jobs; #47, id `49668367716` (`39311f2`), 9/9 jobs, `2026-12-15T22:55:35Z`–`22:56:30Z`; #48, id `49704907651` (`4405056`), 9/9 jobs, `2026-12-16T02:50:14Z`–`02:50:58Z` |
| Hardening CI evidence logs | `/private/tmp/sf-ci-44.json`, `/private/tmp/sf-ci-45.json`, `/private/tmp/sf-ci-44-windows-node22.log`, `/private/tmp/sf-ci-45-windows-node22.log` |
| Hardening test log | `/private/tmp/sf-postci-npm-test.log` |
| `39311f2` tree test log | `/private/tmp/sf-final-npm-test.log` (135 tests) |
| `4405056` tree test logs (Windows) | `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log`, `sf-win-node24-test.log` (141 tests each) |
| Hardening validator logs | `/private/tmp/sf-postci-agent-check.log`, `/private/tmp/sf-postci-agy-validate.log`, `/private/tmp/sf-postci-claude-validate.log` |
| Reviewer dataset integrity log | `/private/tmp/sf-postci-reviewer-ground-truth-check.log` |
| Native Phase 1A smoke (raw run, prompt, contract, validation, fixture) | [`benchmark/native-smoke/phase1a-20261216/`](../native-smoke/phase1a-20261216/status.json) |
| Hardening QA remeasurement | `/private/tmp/sf-current-qa-measurements.json` |
| Historical deterministic source | `/private/tmp/sf-deterministic-results.json` |
| Historical baseline test log | `/private/tmp/sf-base-118-test.log` |
| Blind anonymization map | `/private/tmp/sf-blind-map.json` |
| Historical quota-blocked C1 attempts | `/private/tmp/sf-agy-B-opt-bugfix-p1.json`, `/private/tmp/sf-agy-B-opt-brownfield-p1.json` |
