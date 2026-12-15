# Ship-Feature Benchmark and Improvement Report

**Repository:** `mluthfiich/ship-feature`
**Baseline commit:** `b141525970a90764548beefc05498b8a316011f6`
**Working branch:** `audit/benchmark-optimize` (uncommitted)
**Report date:** 2026-12-15
**Overall status:** **PARTIAL PASS** — deterministic overhead measurements and all repository tests pass; live Phase 5 A/B treatment runs are **BLOCKED/NOT RUN** by provider quotas.

---

## Executive summary

Ship-Feature at `b141525` is a zero-dependency, nine-agent orchestration skill with a mandatory approval gate, two independent reviewers, isolated QA, and fail-closed workflow validation. This audit confirmed and fixed defects in task-graph parsing, API-contract validation, context-pack generation, QA workspace handling, and compact CLI diagnostics. It also added a single-call workflow gate check and compact QA output.

The verified improvements are in orchestration overhead, not in model quality:

- Workflow gate verification: **4 CLI calls / 788 bytes / 115.84 ms median** → **1 call / 405 bytes / 33.23 ms median** (`check . --compact`). That is **−48.60% bytes** and **−71.31% median time** versus the compact 4-call baseline, and **−95.72% bytes** versus the full 4-call baseline.
- Context pack with inherited `Mode: lean`: **15,028 → 14,362 UTF-8 JSON bytes** (**−666 bytes, −4.43%**) without requiring the caller to add `--compact`; explicit `--compact` output is unchanged, and `--no-compact` restores the baseline size exactly.
- QA routine PASS output: **1,183 → 238 bytes** (**−945 bytes, −79.88%**) with `--compact`; FAIL keeps the full 1,187-byte diagnostic object, including stderr and isolation details.
- `SKILL.md` preload grew **15,490 → 15,685 bytes** (**+195 bytes, +1.26%**), a disclosed cost of the new guidance.
- Automated tests: baseline **118** (117 pass, 1 skip); working tree **122** (121 pass, 0 fail, 1 Windows-only skip). Agent generation, both plugin validators, and the local test suite pass.

The live benchmark is incomplete. All six Phase 1 direct-A cells completed or produced a usable artifact; no Phase 1 B-baseline cell completed the full workflow. Phase 5 attempted two B1 Lean cells, both stopped on Antigravity `RESOURCE_EXHAUSTED` (429) during Phase 1A; B2, B3, and all Claude Code Phase 5 cells are `NOT RUN`. Therefore:

- Speed improvement: **NOT AVAILABLE**
- Token reduction: **NOT AVAILABLE**
- Quality difference: **NOT AVAILABLE**
- Rework reduction: **NOT AVAILABLE**

No claim of live A/B superiority is made. The deterministic savings are real and reproducible, but they do not prove better or worse implementation quality.

---

## How to read statuses

| Status | Meaning |
|---|---|
| **MEASURED** | Exact value produced by executed commands, with a recorded sample procedure. |
| **PASS** | Command exited successfully and evidence is recorded. |
| **PARTIAL** | Some artifacts or measurements exist, but the run/workflow did not finish. |
| **BLOCKED** | Execution was prevented by an external condition (quota, timeout). |
| **NOT RUN** | The cell was not launched. |
| **NOT AVAILABLE** | The measurement cannot be obtained from the runs that exist; it is not estimated. |

---

## 1. Initial repository state

### 1.1 Revision and package

- Baseline: `b141525970a90764548beefc05498b8a316011f6` (`Cut SKILL.md preload by 33%, add compact validate CLI, and auto-compact lean context packs`).
- Version: `1.5.1`; Node engine `>=18`; no runtime dependencies in `package.json`.
- Isolated branch created from that commit: `audit/benchmark-optimize`.
- At baseline, `node --test` ran **118 tests: 117 pass, 0 fail, 1 skip** (the Windows-only platform test on macOS). This was re-verified from a `git archive` of `b141525`.

### 1.2 Architecture

Ship-Feature is a skill plus generated native agent profiles; there is no orchestration engine or external service.

| Layer | Files | Responsibility |
|---|---|---|
| Skill instructions | `skills/ship-feature/SKILL.md` | Phase order, gate, safeguards, compact reporting rules. |
| References | `skills/ship-feature/references/*.md` | Agent roles, execution modes, context packs, audit/security/quality checklists. |
| Deterministic helpers | `skills/ship-feature/scripts/workflow-check.js`, `context-pack.js`, `qa-isolate.js` | Contract validation, revision, scheduling, resume, context selection, QA isolation. |
| Native agents | `agents/` (Antigravity), `agents-claude/` (Claude Code) | Nine generated agent profiles; generated from `references/agent-roles.md`. |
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
8. Quality/Unslop/Security Reviewer (`quality-unslop-reviewer`)
9. QA Engineer (`qa-engineer`)

### 1.3 Workflow stages

- **Phase 1:** read-only discovery. PM pass 1 drafts contract/routing; applicable specialists research; PM pass 2 consolidates; the orchestrator writes `docs/task-contract.md`; approval is bound to the contract revision over sections 1–14.
- **Phase 2:** Backend/Frontend implement in owned paths, parallel only when ownership is disjoint and API/DTO is agreed.
- **Phase 3:** both independent reviewers inspect the same review snapshot; findings require evidence and severity.
- **Phase 4:** mandatory QA runs in a disposable copy with a workspace fingerprint before/after.
- **Phase 5:** summary/report. The workflow never commits, pushes, merges, or deploys.

### 1.4 Modes and safeguards

| Mode | Discovery/reporting depth | Preserved safeguards |
|---|---|---|
| Lean | Terse contract/reporting; intended for small, well-scoped work | Approval gate, both reviewers, QA, ownership, evidence bar |
| Standard (default) | Balanced discovery and verification | Same |
| Full | Deepest discovery and verification | Same |

Baseline safeguards included: mandatory human approval bound to the current revision; both reviewers mandatory and independent; QA mandatory and isolated; ownership/path checks; structured errors; artifact hashes; fail-closed resume; no commit/push/deploy instructions. The improvements did not add an agent, mode, dependency, or orchestration framework.

### 1.5 Baseline test and CI coverage

- Local baseline: **118 tests** (117 pass, 1 skip).
- CI workflow: Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24 (9 jobs).
- Latest recorded CI in the repository README: run #36 on `9cc4cc6`, 9/9 jobs passed (109 baseline tests). This is historical CI evidence, not a run of the current uncommitted branch.
- The baseline working tree was clean when the isolated branch was created; current source/test/docs changes are uncommitted, and the benchmark infrastructure is untracked.

### 1.6 Initially suspected bottlenecks and defects

The audit revalidated, rather than assumed, these candidates:

- Duplicate task-graph fields/aliases could silently overwrite earlier values.
- Context packs could omit transitive dependencies or bypass role filtering for a single-task graph.
- Unknown dependencies could be silently ignored.
- API no-body detection could treat any mention of 204/205/304 as a no-body success.
- REST interfaces without an explicit `HTTP` prefix could skip HTTP validation; valid WebSocket/IPC contracts could be mishandled.
- `qa-isolate.js run` could default to `process.cwd()` when the workspace argument was missing.
- Compact CLI output could hide failure diagnostics.
- Lean contract generation was verbose, and gate verification required four serial CLI calls.
- README working-tree test counts were stale.

---

## 2. Initial benchmark

Full raw records: [`baseline-results.json`](baseline-results.json). Method: [`../methodology.md`](../methodology.md). Scenarios: [`../scenarios/`](../scenarios/). Rubric: [`../evaluation/quality-rubric.md`](../evaluation/quality-rubric.md).

### 2.1 Controls

- **A (direct):** coding agent used directly, without Ship-Feature.
- **B-baseline:** unmodified Ship-Feature at `b141525`, Lean or Standard as noted.
- Same task specification per scenario, fresh Git-initialized fixture per run, pinned model/settings, no reused outputs.
- Ship-Feature runs kept the mandatory gate, both reviewers, and QA; approval was supplied explicitly with `lanjut`.
- The benchmark did not modify production code before the baseline runs.

| Runtime | Pinned setting | CLI |
|---|---|---|
| Claude Code | `--model sonnet` (`claude-sonnet-5-5`) | 2.1.331 |
| Antigravity | `--model=gemini-4-carbon-medium` | 1.5.17 |

### 2.2 Direct-A results

| Scenario | Runtime | Status | Wall time | Billed total tokens | Tests | Build | Blind score |
|---|---|---:|---:|---:|---|---:|---:|
| Greenfield | Claude Code | COMPLETED | 61.918 s | 450,002 | 7/7 | PASS | 6.80 |
| Brownfield | Claude Code | COMPLETED | 32.659 s | 296,098 | 9/9 | PASS | 9.35 |
| Bug Fixing | Claude Code | COMPLETED | 26.779 s | 237,157 | 6/6 | PASS | 6.88 |
| Greenfield | Antigravity | PARTIAL_TIMEOUT (implementation complete) | 283.554 s | 80,747 | 16/16 | PASS | 9.70 |
| Brownfield | Antigravity | COMPLETED | 210.581 s | 121,383 | 12/12 | PASS | 9.63 |
| Bug Fixing | Antigravity | COMPLETED | 143.666 s | 49,108 | 7/7 | PASS | 9.55 |

Notes:

- Claude totals use `modelUsage` including subagents; Antigravity totals use the runtime’s `total_tokens = input_tokens + output_tokens`. Cache reads are reported separately and are **not** combined across runtimes.
- Antigravity Greenfield finished implementation/tests but the CLI print timeout interrupted the final summary. The artifact was scored; the run status remains partial.
- Per-phase planning/implementation/review/QA timing and token splits are `NOT AVAILABLE` for direct single-agent sessions because the CLI exposes only session totals.

### 2.3 B-baseline results

| Scenario | Runtime / mode | Status | Raw observations | Quality |
|---|---|---|---:|---|
| Greenfield | Claude Code / Standard | BLOCKED_CANCELLED_QUOTA | No JSON telemetry; cancelled after >360 s | NOT AVAILABLE |
| Brownfield | Claude Code / Lean | INCOMPLETE_BLOCKED_QUOTA | Phase 1 only: 165.331 s, 22 turns; Phase 2 launch returned 429; no source changes; tests 3 pass/12 fail | NOT SCORED |
| Bug Fixing | Claude Code / Lean | INCOMPLETE_BLOCKED_QUOTA | Phase 1 only: 65.918 s, 6 turns; Phase 2 returned 429; no source implementation; tests 5 pass/6 fail/1 hang (12 total, timeout exit 124) | NOT SCORED |
| Greenfield | Antigravity / Standard | NOT RUN | Not launched; quota prioritization | NOT AVAILABLE |
| Brownfield | Antigravity / Lean | BLOCKED_TIMEOUT_PHASE_1 | 355.294 s, 48,623 tokens; no `docs/task-contract.md`, no implementation; baseline test 1/1 | NOT AVAILABLE |
| Bug Fixing | Antigravity / Lean | INCOMPLETE_STOPPED_AT_PHASE_3 | Phase 1: 410.814 s / 81,048 tokens; p2 cumulative 1,026.585 s / 244,681 tokens (incremental 615.770 s / 163,633); 9/9 tests; reviewers still `IN_PROGRESS`; no QA | 9.73 artifact-only |

**No scenario has a completed A and B-baseline pair under the same runtime.** Speed, token, quality, and rework treatment deltas are therefore `NOT AVAILABLE`, not zero and not estimated.

### 2.4 Blind quality evaluation

The scorer was a separate subagent that received anonymized copies (`impl-1`…`impl-7`) with `.git`, `.agents/`, and `docs/` stripped and a randomized mapping. It did not know the configuration labels. One evaluator scored one artifact per cell; this is not human inter-rater consensus.

| Blind ID | Actual source | Scenario | FC | SC | CQ | SR | TQ | SD | Weighted |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| impl-6 | Claude A Greenfield | Greenfield | 6.0 | 6.5 | 8.0 | 5.0 | 7.0 | 10.0 | **6.80** |
| impl-2 | Claude A Brownfield | Brownfield | 9.5 | 10.0 | 9.0 | 8.5 | 9.0 | 10.0 | **9.35** |
| impl-7 | Claude A Bug Fixing | Bug Fixing | 6.0 | 6.5 | 7.5 | 6.0 | 7.0 | 10.0 | **6.88** |
| impl-5 | Antigravity A Greenfield | Greenfield | 10.0 | 10.0 | 9.0 | 9.5 | 9.5 | 10.0 | **9.70** |
| impl-3 | Antigravity A Brownfield | Brownfield | 10.0 | 10.0 | 9.0 | 9.0 | 9.5 | 10.0 | **9.63** |
| impl-1 | Antigravity A Bug Fixing | Bug Fixing | 10.0 | 10.0 | 9.5 | 8.5 | 9.0 | 10.0 | **9.55** |
| impl-4 | Antigravity B-baseline Bug Fixing | Bug Fixing | 10.0 | 10.0 | 9.0 | 9.5 | 10.0 | 9.5 | **9.73** |

The only A/B-baseline artifact pair is Antigravity Bug Fixing: 9.55 (A) vs 9.73 (B-baseline), **+0.18 points, artifact-only**. The B-baseline workflow did not complete review or QA, so this is not a completed treatment-quality effect. Other B-baseline cells produced no scoreable implementation.

Evidence: raw scores and notes in [`baseline-results.json`](baseline-results.json); anonymization map in `/private/tmp/sf-blind-map.json`.

---

## 3. Detailed technical audit

The audit combined source inspection, targeted reproductions, and regression tests. It covered orchestration/state, the nine-agent boundaries, context/token efficiency, task graphs, API contracts, QA isolation, review quality, and documentation.

### 3.1 Confirmed findings by area

| Area | Finding | Severity | Status |
|---|---|---:|---|
| Task graph | Duplicate fields (`deps`, `paths`, `ac`, `check`) silently overwrote earlier values. | High | Fixed |
| Task graph | Alias collisions (`dep`/`deps`, `path`/`paths`, `ac`/`acs`, `check`/`completion`) were not detected. | High | Fixed |
| Task graph | Malformed task segments were ignored instead of failing closed. | Medium | Fixed |
| Context pack | Single-task Task graphs bypassed role filtering, so a frontend pack could include a backend-only task. | High | Fixed |
| Context pack | Only direct dependencies were kept; multi-level prerequisites were omitted. | High | Fixed |
| Context pack | Unknown dependencies were silently ignored. | High | Fixed |
| Context pack | Invalid `--mode` / contract `Mode` values were accepted. | Medium | Fixed |
| Context pack | Whitespace compaction could alter blank lines/trailing spaces inside fenced code. | Medium | Fixed |
| API contract | Any mention of 204/205/304 in an endpoint description could trigger no-body logic, even when the success status was 200 and a response DTO existed. | High | Fixed |
| API contract | `Interface: REST` without an `HTTP` prefix skipped HTTP method/route validation. | High | Fixed |
| API contract | Valid WebSocket/IPC contracts could be treated as HTTP; contradictory `NOT_APPLICABLE` + concrete interface could pass. | High | Fixed |
| QA isolation | `qa-isolate.js run` defaulted to `process.cwd()` when `<workspaceDir>` was omitted. | High | Fixed |
| Diagnostics | Compact `resume`/`timing` could omit problems, invalid intervals, or duplicate-agent diagnostics. | Medium | Fixed |
| Artifact parsing | A status token with trailing punctuation (e.g. `NOT_APPLICABLE;`) was parsed incorrectly. | Medium | Fixed |
| Performance | Gate verification required four serial CLI calls; Lean context packs required an explicit compact flag; QA PASS output was verbose. | Medium | Optimized |
| Documentation | README working-tree test counts and current CLI descriptions were stale. | Low | Fixed |

### 3.2 Confirmed benchmark defects (outside Ship-Feature)

These are implementation defects observed in direct-A artifacts. They are quality evidence for the benchmark and were **not** fixed in the Ship-Feature repository, because they belong to disposable fixture outputs.

| Artifact | Confirmed defect | Effect |
|---|---|---|
| Claude A Greenfield | `DELETE /api/bookmarks/%E0%A4%A` throws an unhandled `URIError` | Process exits instead of returning 404/400 |
| Claude A Greenfield | `POST /health` returns 404 instead of 405 | Method-not-allowed contract violated |
| Claude A Bug Fixing | `items: null` / `discounts: null` accepted as empty (200) | Required validation missing |
| Claude A Bug Fixing | Numeric overflow returns `200 {"total":null}` | Non-finite total leaks to the API |
| Claude A Bug Fixing | Sparse arrays accepted | Invalid input passes validation |

These findings explain the lower Claude direct-A scores on Greenfield (6.80) and Bug Fixing (6.88); they are not regressions introduced by Ship-Feature.

### 3.3 Deferred audit items

- Full semantic validation of every non-HTTP protocol (WebSocket close codes, IPC payload schemas, gRPC status mapping) remains bounded to the documented contract fields.
- Reviewer duplicate-finding analytics and severity calibration need more than one sample; no scoring change was made from a single run.
- OS/network sandbox enforcement cannot be proven by this repository’s disposable-copy isolation alone; the limitation is documented and was not weakened.
- The API parser is deterministic and rule-based; a full grammar/parser rewrite was deliberately avoided.

---

## 4. Confirmed defects

| ID | Defect | Evidence before fix | Fix | Regression test |
|---|---|---|---|---|
| SF-D01 | Duplicate task fields overwrite silently | Old parser stored `fields[key]` without duplicate checks | Canonical field map + duplicate detection; fail closed | `Task graph rejects duplicate fields, normalized alias collisions, and malformed segments` |
| SF-D02 | Alias collisions not normalized | `dep` and `deps` could both survive in different branches | Normalize aliases before duplicate detection | Same test |
| SF-D03 | Malformed task segment ignored | Non-`key: value` segments were skipped | Emit a validation problem | Same test |
| SF-D04 | Single-task graph bypassed role filter | `if (taskRows.length <= 1) return sectionBody` | Role filtering applies to every non-empty graph | `context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation` |
| SF-D05 | Transitive dependencies omitted | Only direct deps were added to `keepIds` | Queue-based closure with cycle guard and order preservation | Same test |
| SF-D06 | Unknown dependency ignored | Missing dep IDs were silently skipped | Return `ok:false` with `taskId->dependencyId` | Same test |
| SF-D07 | Invalid mode accepted | No allowlist check | `lean/standard/full` allowlist for flag and inherited state | Same test |
| SF-D08 | Fenced code altered by compaction | Whitespace normalizer ran on every line | Fence-aware compactor; code bytes preserved | Same test |
| SF-D09 | QA defaulted to cwd | `workspaceDir || process.cwd()` | Missing workspace is a hard error with usage | Expanded `qa-isolate.js run fails closed on unknown flags, missing flag values, invalid workspace, ...` test |
| SF-D10 | 204 mention false positive | Regex matched any 204/205/304 mention | Inspect explicit `Success status`/`Status code`/response line only | `API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions` |
| SF-D11 | REST without HTTP prefix skipped validation | `looksHttp` required `^http` or method line | Classify REST/HTTP explicitly; non-HTTP protocols validated separately | Same test |
| SF-D12 | Contradictory N/A + concrete interface passed | N/A check only saw `Method:`/`Route:`/DTO lines | Detect concrete `Interface:`/Input/Output/Payload lines | Same test |
| SF-D13 | Artifact status punctuation broke parsing | `split(/\s+/)[0]` kept trailing `;` | Strip `;,:.()` from the status token | `workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode` |
| SF-D14 | Compact timing/resume hid diagnostics | Compact objects omitted `problems`/`invalidIntervals`/`duplicateAgents` | Include error fields in compact output | Same test |

All fixes preserve fail-closed behavior and add no dependency.

---

## 5. Improvements implemented

### 5.1 Code and workflow changes

| ID | Change | Files | Safeguard impact |
|---|---|---|---|
| SF-D01–D03 | Strict Task-graph field/alias/malformed-segment validation | `workflow-check.js` | Rejects ambiguous graphs earlier; no bypass |
| SF-D04–D08 | Context-pack role filter, transitive closure, unknown-dep failure, mode validation, fence-safe compaction, Lean inheritance, `--no-compact` | `context-pack.js`, `context-pack.md` | Keeps every prerequisite and code block; no mandatory section elided |
| SF-D09 | Explicit workspace required for QA | `qa-isolate.js` | QA cannot silently run against the wrong tree |
| SF-D10–D12 | Explicit API success-status and protocol classification | `workflow-check.js` | Valid REST/non-HTTP contracts pass; contradictions fail |
| SF-D13–D14 | Punctuation-tolerant artifact parsing; full diagnostics in compact error output | `workflow-check.js` | Parsing is more tolerant, failures remain visible |
| O1 | Single-call `workflow-check.js check . --compact` (validate + revision + resume + schedule) | `workflow-check.js`, `SKILL.md` | Same gate decision; fewer serial calls |
| O2 | `qa-isolate.js run --compact` for PASS, full JSON on FAIL | `qa-isolate.js`, `SKILL.md` | Diagnostics are never shortened on failure |
| O3 | Lean auto-compaction inherited from Workflow State | `context-pack.js`, `context-pack.md` | `--no-compact` escape hatch; no section/AC loss |
| O4 | Terse Lean contract guidance for PM | `agent-roles.md`, generated `pm-architect.md` (both platforms) | Nine agents, gate, reviewers, QA unchanged |
| O5 | Documentation sync for new commands and verified counts | `README.md`, `SKILL.md`, reference docs | Claims match executed evidence |

### 5.2 Before/after table

| Metric | Baseline `b141525` | Current working tree | Delta | Evidence |
|---|---:|---:|---:|---|
| Gate verification calls | 4 separate CLI calls | 1 `check . --compact` | **−3 calls** | [`post-improvement-results.json`](post-improvement-results.json#/deterministic_measurements/workflow_gate) |
| Gate stdout bytes (compact calls) | 788 B | 405 B | **−383 B (−48.60%)** | same |
| Gate median latency | 115.84 ms | 33.23 ms | **−82.61 ms (−71.31%)** | same |
| Gate stdout bytes (full calls) | 9,461 B | 405 B | **−9,056 B (−95.72%)** | same |
| Inherited-Lean context pack JSON | 15,028 B | 14,362 B | **−666 B (−4.43%)** | [`post-improvement-results.json`](post-improvement-results.json#/deterministic_measurements/context_pack) |
| Explicit `--compact` context pack | 14,362 B | 14,362 B | 0 (identical sha256) | same |
| `--no-compact` context pack | 15,028 B | 15,028 B | 0 (restored) | same |
| QA PASS stdout | 1,183 B | 238 B | **−945 B (−79.88%)** | [`post-improvement-results.json`](post-improvement-results.json#/deterministic_measurements/qa_isolate) |
| QA FAIL diagnostics | Full JSON | 1,187 B full JSON | preserved | same |
| `SKILL.md` preload | 15,490 B | 15,685 B | **+195 B (+1.26%)** | same |
| Tests | 118 (117 pass/1 skip) | 122 (121 pass/1 skip) | **+4 tests** | [`baseline-results.json`](baseline-results.json#/baseline_repository_check), [`post-improvement-results.json`](post-improvement-results.json#/working_tree_verification) |
| Agent sync | PASS | PASS | unchanged | `node scripts/build-agents.js --check` |
| Plugin validators | PASS/PASS | PASS/PASS | unchanged | `agy plugin validate --strict .`; `claude plugin validate .` |

These are deterministic CLI/UTF-8 byte measurements. They are **not** model tokens, and no byte-to-token conversion is used.

### 5.3 Safeguards preserved

The changes do not add agents, modes, dependencies, or a new orchestration layer. The following remain mandatory in every mode:

- Approval gate bound to the contract revision.
- Both independent reviewers.
- Mandatory isolated QA.
- Backend/Frontend ownership checks.
- Full diagnostics on failures.
- Zero runtime dependencies.
- No commit/push/merge/deploy behavior.

---

## 6. Improvements deliberately deferred

| Deferred item | Reason |
|---|---|
| Completed B1/B2/B3 live benchmark | Provider quotas; no completed treatment cell. Cannot be replaced by static reasoning. |
| Full-mode live evaluation | Same quota blocker; no evidence yet. |
| CI run for the current branch | Changes are uncommitted; CI has not been triggered. Historical CI is not proof for this tree. |
| Native end-to-end run of the improved lean path | Antigravity quota exhausted; reattempt requires a reset. |
| OS/kernel/network sandbox verification | The repository documents disposable-copy isolation, not a kernel sandbox; no unsupported claim was added. |
| Broader non-HTTP protocol semantics | Current rules validate documented fields; a full protocol-specific grammar is out of scope for this minimal fix. |
| Automated reviewer deduplication/scoring | One sample is insufficient to calibrate; would risk false confidence. |
| Benchmark fixture body-size limits | Product-fixture hardening, not Ship-Feature behavior; would change the controlled scenario. |
| Marketplace logo/icon | Unrelated to correctness; existing validator notice remains documented. |

---

## 7. Files changed

All changes are uncommitted on `audit/benchmark-optimize`.

### 7.1 Modified tracked files

| File | Change |
|---|---|
| `skills/ship-feature/scripts/workflow-check.js` | Task-graph validation, API classification/no-body detection, artifact parsing, compact diagnostics, `check` command. |
| `skills/ship-feature/scripts/context-pack.js` | Transitive dependencies, role filtering, unknown-dep failure, mode validation, Lean inheritance, `--no-compact`, fence-aware compaction. |
| `skills/ship-feature/scripts/qa-isolate.js` | Required workspace, `--compact` PASS output, full FAIL diagnostics. |
| `skills/ship-feature/SKILL.md` | Single-call gate, Lean auto-compaction, compact QA guidance. |
| `skills/ship-feature/references/agent-roles.md` | Terse Lean contract guidance. |
| `skills/ship-feature/references/context-pack.md` | Documented new context-pack behavior. |
| `agents/pm-architect.md` | Generated sync with agent roles. |
| `agents-claude/pm-architect.md` | Generated sync with agent roles. |
| `test/workflow.test.js` | Three new regression tests. |
| `test/context-pack.test.js` | One new regression test. |
| `test/qa-isolation.test.js` | Expanded fail-closed/compact regression assertions. |
| `README.md` | Verified test counts, current CLI behavior, evidence distinctions. |

### 7.2 Added benchmark/audit files

- `benchmark/README.md`
- `benchmark/methodology.md`
- `benchmark/scenarios/greenfield.md`
- `benchmark/scenarios/brownfield.md`
- `benchmark/scenarios/bug-fixing.md`
- `benchmark/evaluation/quality-rubric.md`
- `benchmark/results/baseline-results.json`
- `benchmark/results/post-improvement-results.json`
- `benchmark/results/comparison.csv`
- `benchmark/results/benchmark-report.md`
- `docs/improvement-audit.md`
- `docs/optimization-report.md`

`package.json` and dependency manifests are unchanged; no lockfile was added.

---

## 8. Regression tests added

Baseline had 118 tests; the working tree has **122 tests: 121 pass, 0 fail, 1 skipped**.

| Test | File | Covers |
|---|---|---|
| `Task graph rejects duplicate fields, normalized alias collisions, and malformed segments` | `test/workflow.test.js` | SF-D01–D03 |
| `API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions` | `test/workflow.test.js` | SF-D10–D12 |
| `workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode` | `test/workflow.test.js` | SF-D13–D14, O1 |
| `context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation` | `test/context-pack.test.js` | SF-D04–D08, O3 |
| `qa-isolate.js run fails closed on unknown flags, missing flag values, invalid workspace, ...` (expanded) | `test/qa-isolation.test.js` | SF-D09, O2 |

Exact command and result:

```text
npm test
tests 122 | pass 121 | fail 0 | skipped 1 | duration_ms 1202.981583
node scripts/build-agents.js --check  -> agent files are up to date
agy plugin validate --strict .         -> Validation passed
claude plugin validate .               -> Validation passed
```

The skip is the Windows-only platform test on macOS.

---

## 9. CI results

| Check | Result | Evidence |
|---|---|---|
| Baseline commit tests (`git archive b141525`) | PASS — 118 tests, 117 pass, 1 skip | `/private/tmp/sf-base-118-test.log` |
| Current working-tree tests | PASS — 122 tests, 121 pass, 1 skip | `/private/tmp/sf-final-npm-test-now.log` |
| Agent generation consistency | PASS | `node scripts/build-agents.js --check` |
| Antigravity plugin validation | PASS | `/private/tmp/sf-final-agy-validate-now.log` |
| Claude Code plugin validation | PASS | `/private/tmp/sf-final-claude-validate-now.log` |
| CI matrix for this branch | **NOT RUN** | Uncommitted changes; no push/CI trigger |
| Last recorded CI evidence | 9/9 jobs on `9cc4cc6`, run #36 (109 baseline tests) | Repository README historical row |

The current tree was exercised only on macOS Node 24.22.1. No claim is made that Node 18/22 or Windows/Linux CI passed for the new changes.

---

## 10. Post-improvement benchmark

Raw records: [`post-improvement-results.json`](post-improvement-results.json). Machine-readable rows: [`comparison.csv`](comparison.csv).

### 10.1 Live Phase 5 matrix

| Configuration | Runtime | Scenario | Status | Raw observation |
|---|---|---|---:|---|
| B1 Lean | Antigravity | Bug Fixing | **BLOCKED_QUOTA_429** | 240.567 s, 67,772 tokens; preflight/PM delegation only; no contract |
| B1 Lean | Antigravity | Brownfield | **BLOCKED_QUOTA_429** | 248.130 s, 108,911 tokens; 8-line invalid seed contract; no implementation |
| B1 Lean | Antigravity | Greenfield | **NOT RUN** | Not launched after quota exhaustion |
| B2 Standard | Antigravity | All three | **NOT RUN** | Not launched |
| B3 Full | Antigravity | All three | **NOT RUN** | Not launched |
| B1/B2/B3 | Claude Code | All three each | **NOT RUN** | Weekly quota exhausted; resets 2026-12-17 07:00 Asia/Jakarta |

- Attempted treatment cells: **2**.
- Completed treatment cells: **0**.
- Not-run treatment cells: **16**.
- Both B1 attempts hit `RESOURCE_EXHAUSTED (429)` during Phase 1A; the quota reset was reported as ~4h20m from 2026-12-15 ~21:43 Asia/Jakarta.
- The Brownfield artifact check confirmed no implementation: `docs/task-contract.md` was 8 lines with only section 15/Workflow State, and `workflow-check.js validate` failed on all 14 missing section headers.

### 10.2 Deterministic post-improvement evidence

The executed, reproducible measurements are in §5.2 and in the JSON. They show lower CLI/context overhead. They do **not** substitute for a completed model run.

<a id="comparisons-and-formulas"></a>

### 10.3 What cannot be computed

| Formula | Result | Reason |
|---|---:|---|
| Speed improvement | **NOT AVAILABLE** | No completed same-runtime A/B treatment pair. |
| Token reduction | **NOT AVAILABLE** | No completed treatment token total; byte counts are not tokens. |
| Quality difference | **NOT AVAILABLE** | No completed improved implementation artifact was blind-scored. |
| Rework reduction | **NOT AVAILABLE** | No completed treatment review/QA cycle. |

---

## 11. Token efficiency comparison

### 11.1 Deterministic overhead (exact bytes)

| Measurement | Baseline | Improved | Delta | Note |
|---|---:|---:|---:|---|
| Gate stdout, compact 4 calls vs 1 check | 788 B | 405 B | −383 B / −48.60% | 9 runs; status 0 |
| Gate stdout, full 4 calls vs 1 check | 9,461 B | 405 B | −9,056 B / −95.72% | Full baseline comparison |
| Gate median latency | 115.84 ms | 33.23 ms | −82.61 ms / −71.31% | 9 runs |
| Inherited-Lean pack JSON | 15,028 B | 14,362 B | −666 B / −4.43% | No explicit flag required |
| Explicit `--compact` pack | 14,362 B | 14,362 B | 0 | Identical sha256 |
| `--no-compact` pack | 15,028 B | 15,028 B | 0 | Bytes restored |
| QA PASS output | 1,183 B | 238 B | −945 B / −79.88% | Compact only on PASS |
| QA FAIL output | full JSON | 1,187 B full JSON | preserved | `BOOM_DIAG` present |
| `SKILL.md` preload | 15,490 B | 15,685 B | +195 B / +1.26% | Disclosed cost |

**No token estimate is derived from these bytes.** Input-token usage depends on tokenizer, runtime framing, cache behavior, and conversation history; none of that is exposed by these CLI invocations.

### 11.2 Runtime token observations (not a treatment comparison)

| Run | Runtime | Token total | Comparable? |
|---|---|---:|---|
| Direct A Greenfield | Claude Code | 450,002 | Reference only |
| Direct A Brownfield | Claude Code | 296,098 | Reference only |
| Direct A Bug Fixing | Claude Code | 237,157 | Reference only |
| Direct A Greenfield | Antigravity | 80,747 | Reference only |
| Direct A Brownfield | Antigravity | 121,383 | Reference only |
| Direct A Bug Fixing | Antigravity | 49,108 | Reference only |
| B1 Lean Bug Fixing (partial) | Antigravity | 67,772 | **No** — preflight only, no contract/implementation |
| B1 Lean Brownfield (partial) | Antigravity | 108,911 | **No** — seed contract only |

Claude Code totals include cache-read and cache-creation fields in its schema; Antigravity reports `total_tokens = input + output` and cache reads separately. The two are not combined or compared. Resumed Antigravity telemetry is cumulative; the JSON labels incremental p2−p1 values explicitly.

---

## 12. Runtime comparison

| Scenario | Runtime | Direct A wall time | B-baseline | B1 improved | Status |
|---|---|---:|---|---:|---|
| Greenfield | Claude Code | 61.918 s | cancelled, no telemetry | NOT RUN | No pair |
| Brownfield | Claude Code | 32.659 s | Phase 1 only, 165.331 s | NOT RUN | No pair |
| Bug Fixing | Claude Code | 26.779 s | Phase 1 only, 65.918 s | NOT RUN | No pair |
| Greenfield | Antigravity | 283.554 s (partial summary) | NOT RUN | NOT RUN | No pair |
| Brownfield | Antigravity | 210.581 s | timeout, 355.294 s | 248.130 s (blocked before contract) | No pair |
| Bug Fixing | Antigravity | 143.666 s | partial through Phase 3, 1,026.585 s cumulative | 240.567 s (blocked before contract) | No pair |

The only executed latency improvement is the deterministic gate path: **115.84 → 33.23 ms median** for four compact calls versus one `check --compact` call. This is CLI overhead, not end-to-end feature delivery time. End-to-end speed improvement is `NOT AVAILABLE`.

---

## 13. Quality comparison

### 13.1 Blind rubric results

| Source | Scenario | Weighted score | Notes |
|---|---|---:|---|
| Claude A | Greenfield | 6.80 | Unhandled `URIError`; wrong 405; XSS not exercised |
| Claude A | Brownfield | 9.35 | All specified paths; duplicate query params first-value; integration-only tests |
| Claude A | Bug Fixing | 6.88 | Null/overflow/sparse inputs accepted; tests miss edges |
| Antigravity A | Greenfield | 9.70 | Complete API+SSR; XSS/protocol handling; 16/16; summary timeout |
| Antigravity A | Brownfield | 9.63 | 12/12; duplicate priority rejected; no body cap |
| Antigravity A | Bug Fixing | 9.55 | 7/7; thorough edge cases; unbounded string body |
| Antigravity B-baseline | Bug Fixing | 9.73 | Artifact-only; 9/9; workflow stopped at Phase 3 |

- Only one A vs B-baseline artifact pair exists: **+0.18** for B-baseline Bug Fixing. It is **not** a completed workflow quality effect.
- No B1/B2/B3 implementation was completed, so improved-configuration quality is **NOT AVAILABLE**.
- The 9.73 B-baseline artifact score must not be read as a final treatment score: review findings and QA were never recorded, and workflow completion is a mandatory part of Ship-Feature’s quality definition.
- The evaluation is one blind evaluator, one sample per cell. It is evidence, not statistical proof or human consensus.

### 13.2 Quality safeguards

Both reviewers and mandatory QA remain in the workflow definitions. No change removed approval, review, ownership, or isolation. The deterministic tests exercise fail-closed behavior; the missing live evidence is exactly the review/QA completion data that quotas prevented.

---

## 14. Remaining limitations

1. **No completed treatment run.** Quotas blocked every B1/B2/B3 cell; no same-runtime A/B pair exists.
2. **No live quality score for improvements.** Scoring a preflight or truncated artifact would fabricate a result.
3. **Token schemas differ by runtime.** Cross-runtime totals are not comparable; cache fields are not normalized.
4. **Byte measurements are not tokens.** They measure deterministic CLI/context overhead only.
5. **Single evaluator, single sample.** Blind scores have no inter-rater variance estimate.
6. **Some raw evidence lives in `/private/tmp`.** The JSON results embed the values and source paths; the temp files are not durable repository artifacts.
7. **Uncommitted branch, no CI.** Local macOS Node 24.22.1 checks pass; the 9-job matrix was not run for these changes.
8. **No native E2E of the improved Lean path.** Antigravity quota reset is required; historical native runs do not prove the new code path.
9. **Isolation is not a kernel sandbox.** Disposable-copy integrity, allowlisted environment, symlink blocking, and fingerprints are real; OS/network isolation is not claimed.
10. **One-shot benchmark fixtures.** Small controlled scenarios do not establish performance on large repositories or long conversations.
11. **Full mode untested live.** Its safeguards are preserved in code/docs, but no Full-mode run was completed.

---

## 15. Final recommendations

### Immediate (when quotas reset)

1. Rerun Phase 5 with a fixed protocol: same fixtures, same prompts, pinned `gemini-4-carbon-medium` and `claude-sonnet-5-5`, same permissions.
2. Complete at least B1 Lean for all three scenarios under one runtime before comparing; add B2 Standard and B3 Full where quota allows.
3. Capture per-phase timing and token fields from runtime telemetry; leave splits `NOT AVAILABLE` when the runtime does not expose them.
4. Blind-score only completed implementation artifacts; keep the mapping hidden until scores are recorded.
5. Run the 9-job CI matrix after the branch is committed/pushed, with explicit authorization.

### Engineering follow-up

6. Keep the `check . --compact` path as the default gate verification; retain full output on failure and for debugging.
7. Keep Lean auto-compaction, but watch contract size and PM behavior in live runs; `--no-compact` remains the escape hatch.
8. Extend non-HTTP contract tests only with concrete protocol requirements, not a speculative parser rewrite.
9. Revisit reviewer deduplication only with multiple samples and evidence of repeated root causes.
10. Keep the isolation limitation explicit; do not trade security for benchmark speed.

### Bottom line

The working tree is faster and stricter in deterministic, testable ways, and all local repository checks pass. The live claim that Ship-Feature is faster, cheaper, or higher-quality than direct execution is **not established** by the available evidence. Complete the blocked Phase 5 cells before making that claim.

---

## Evidence index

| Evidence | Location |
|---|---|
| Baseline raw runs, fixture metrics, rubric scores | [`benchmark/results/baseline-results.json`](baseline-results.json) |
| Post-improvement deterministic measurements, partial B1 runs, blocked cells | [`benchmark/results/post-improvement-results.json`](post-improvement-results.json) |
| Machine-readable comparison rows | [`benchmark/results/comparison.csv`](comparison.csv) |
| Benchmark design and formulas | [`benchmark/methodology.md`](../methodology.md) |
| Scenario specifications | [`benchmark/scenarios/`](../scenarios/) |
| Quality rubric and weights | [`benchmark/evaluation/quality-rubric.md`](../evaluation/quality-rubric.md) |
| Confirmed defect/fix audit | [`docs/improvement-audit.md`](../../docs/improvement-audit.md) |
| Optimization analysis | [`docs/optimization-report.md`](../../docs/optimization-report.md) |
| Task-graph/API/compact regression tests | [`test/workflow.test.js`](../../test/workflow.test.js) |
| Context-pack regression tests | [`test/context-pack.test.js`](../../test/context-pack.test.js) |
| QA isolation regression tests | [`test/qa-isolation.test.js`](../../test/qa-isolation.test.js) |
| Baseline commit | `b141525970a90764548beefc05498b8a316011f6` |
| Baseline test log | `/private/tmp/sf-base-118-test.log` |
| Current test log | `/private/tmp/sf-final-npm-test-now.log` |
| Plugin validation logs | `/private/tmp/sf-final-agy-validate-now.log`, `/private/tmp/sf-final-claude-validate-now.log` |
| Blind anonymization map | `/private/tmp/sf-blind-map.json` |
| Deterministic measurement source | `/private/tmp/sf-deterministic-results.json` |
| B1 quota attempts | `/private/tmp/sf-agy-B-opt-bugfix-p1.json`, `/private/tmp/sf-agy-B-opt-brownfield-p1.json` |
