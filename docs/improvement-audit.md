# Ship-Feature Improvement Audit

**Repository:** `mluthfiich/ship-feature`
**Current baseline:** `main` at `77d798972cefd6ca2ea2eb67d06cd9fecbd627d2` + uncommitted current hardening (SF-D15–D21, benchmark records, documentation)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Date:** 2026-12-15

This document records the technical audit across two phases: the historical committed phase `b141525` → `77d7989` (SF-D01–SF-D14, O1–O5) and the current uncommitted hardening on top of `77d7989` (SF-D15–SF-D21). It states what was inspected, which defects were confirmed by code/tests, what changed, what was deliberately left alone, and how the changes were validated.

Benchmark measurements, protocol status, and quota limitations are in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md). Runtime, security, and reviewer analyses are in [`docs/runtime-reliability-report.md`](runtime-reliability-report.md), [`docs/security-hardening-report.md`](security-hardening-report.md), and [`docs/reviewer-evaluation.md`](reviewer-evaluation.md).

---

## 1. Scope and method

### 1.1 Phase history and verified baselines

| Phase | Base → target | Changes | Tests | CI |
|---|---|---|---|---:|
| Historical baseline archive | `b141525970a90764548beefc05498b8a316011f6` | Clean archive used to verify baseline | 118 tests: 117 pass, 0 fail, 1 skip (Windows-only on macOS) | Private repo history |
| Historical committed phase | `b141525` → `77d7989` | SF-D01–SF-D14, O1–O5, benchmark suite, docs | 122 tests at `77d7989`: 121 pass, 0 fail, 1 skip | **CI run #43** (`49578083414`) on `77d7989`: success, 9/9 jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24), created `2026-12-15T15:36:20Z`, updated `2026-12-15T15:37:06Z` |
| Current uncommitted hardening | `77d7989` working tree (`main`) | SF-D15–SF-D21, benchmark normalization/ground-truth, docs | **133 tests: 132 pass, 0 fail, 1 skip** locally on macOS Node 24.22.1; duration 2328.403792 ms; log `/private/tmp/sf-current-npm-test.log` | **`NOT RUN`** (uncommitted) |

- All current source/test/benchmark/doc changes remain uncommitted on `main`. Nothing was pushed, merged, released, or deployed.
- The current verifier only ran locally on macOS Node 24.22.1; committed CI evidence belongs to `77d7989`, not to the uncommitted tree.
- Historical baseline runs were captured before production code edits; current uncommitted edits are limited to three scripts and their tests (plus benchmark/docs).

### 1.2 Inspection surface

Audited:

- `skills/ship-feature/SKILL.md`
- `skills/ship-feature/references/*.md` (agent roles, execution modes, context pack, audit/security/unslop checklists)
- `skills/ship-feature/scripts/workflow-check.js`
- `skills/ship-feature/scripts/context-pack.js`
- `skills/ship-feature/scripts/qa-isolate.js`
- `scripts/build-agents.js` and generated `agents/` / `agents-claude/` profiles
- `scripts/install.js` and plugin manifests
- `test/*.test.js`
- `README.md`, `package.json`, `.github/workflows/ci.yml`
- `benchmark/` records and reviewer ground-truth fixtures

### 1.3 Evidence standard

- A finding was called **confirmed** only after reproducing it in code and adding or identifying an automated test.
- Benchmark implementation defects in disposable fixtures are listed separately from Ship-Feature defects.
- Unverified ideas are under “Deferred; not implemented” rather than presented as fixes.
- All current-tree test/CLI claims in this document were executed after the final current source edits except where explicitly marked `NOT RUN`/`BLOCKED`.
- Benchmark/report statuses use the vocabulary `VERIFIED`, `PARTIALLY VERIFIED`, `INFERRED`, `NOT RUN`, `NOT AVAILABLE`, `BLOCKED`, `FAILED`. Workflow lifecycle statuses (`NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`, `BLOCKED`, `NOT_APPLICABLE`, `FAILED`, `INTERRUPTED`) remain unchanged.

---

## 2. Baseline architecture and safeguards (preserved)

| Concern | Behavior | Audit decision |
|---|---|---|
| Agents | Exactly nine roles, generated from one canonical `agent-roles.md` | Preserve all nine; no agents added/merged |
| Orchestration | Skill phases with deterministic CLI helpers; no DAG framework | Preserve; no framework added |
| Approval | Human approval gate bound to contract revision | Preserve unchanged |
| Reviewers | Two independent read-only reviewers on one snapshot | Preserve both; do not weaken |
| QA | Mandatory isolated disposable-copy run with before/after fingerprint | Preserve; strengthen workspace requirement, ownership proof, process-tree termination |
| Ownership | Backend/Frontend path ownership checked by orchestrator | Preserve |
| Modes | Lean, Standard, Full adjust depth, not mandatory safeguards | Preserve all three; no new mode |
| Dependencies | Zero runtime dependencies | No dependency added |
| Git behavior | Skill never commits/pushes/merges/deploys | No commit/push performed |

### 2.1 Nine-agent responsibilities

1. **PM & Architect** — read-only; drafts/consolidates the 15-section contract and routing plan.
2. **Researcher** — read-only; sourced research when current facts matter.
3. **UI/UX Designer** — read-only; design handoff/spec when UI changes.
4. **SEO Specialist** — read-only; public/indexable page requirements only.
5. **Backend Engineer** — implements backend paths test-first.
6. **Frontend Engineer** — implements frontend paths in the design system.
7. **Spec Compliance Reviewer** — traces requirements to code/tests; read-only.
8. **Quality/Unslop/Security Reviewer** — code quality, security, audit; read-only.
9. **QA Engineer** — independent verification in an isolated copy; does not fix.

The audit found no compelling evidence to add, remove, or merge a role. The only agent text change in the historical phase was terse-contract guidance for `pm-architect`, applied in the canonical role source and regenerated in both platform agent files. No tool permission, ownership rule, or review boundary changed.

### 2.2 Review quality audit

- Reviewer independence is preserved: both read the same `docs/review-snapshot.md`; neither writes code or sees the other's output.
- Distinct responsibilities remain: spec tracing/extra behavior vs quality/security/audit.
- Evidence/severity rules remain in the role text and checklists.
- Did not add reviewer de-duplication automation: one benchmark sample is too small to tune it safely, and imposing it risks suppressing independent findings.
- Reviewer ground-truth dataset was created for future quantitative evaluation; dataset integrity is verified, native evaluation is `NOT RUN` (`docs/reviewer-evaluation.md`).

---

## 3. Historical committed findings and fixes (SF-D01–SF-D14, in `77d7989`)

Defect IDs match the benchmark report. These fixes were committed at `77d7989` and are historical relative to the current uncommitted tree.

### 3.1 Task graph validation (`workflow-check.js`)

- **Before:** fields assigned by `fields[kv[1].toLowerCase()] = kv[2].trim()`, so repeated fields silently overwrote earlier values; aliases (`dep`/`deps`, `path`/`paths`, `ac`/`acs`, `check`/`completion`) were separate keys; malformed non-`key: value` segments were ignored.
- **Impact:** ambiguous task definitions could reach implementation with order-dependent `deps`, `paths`, `ac`, or `check`.
- **After:** canonical alias map and `seenFieldSources` duplicate tracker; duplicate/alias collisions and malformed segments rejected explicitly.
- **Regression test:** `Task graph rejects duplicate fields, normalized alias collisions, and malformed segments` (`test/workflow.test.js`).
- **Severity:** High (SF-D01, SF-D02), Medium (SF-D03).

### 3.2 Context pack prerequisites and role filtering (`context-pack.js`)

- **Before:** `filterTaskGraphForRole` returned early for `taskRows.length <= 1`, bypassing role filtering; only direct dependencies were added; unknown dependency IDs were dropped silently; `--mode`/contract `Mode` not validated; `compactWhitespace` normalized inside code fences.
- **Impact:** frontend packs could receive a backend-only single task; transitive prerequisites could be omitted; dependency typos silently removed prerequisites; invalid modes accepted; fenced code reformatted.
- **After:** every non-empty graph role-filtered; queue-based transitive closure with cycle guard/order preservation and `seenUnknown` diagnostics; unknown dependencies fail closed with `taskId->dependencyId`; mode allowlist (`lean`, `standard`, `full`); fence-aware compaction; inherited `Mode: lean` auto-enables compact output with explicit `--no-compact` override.
- **Regression test:** `context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation` (`test/context-pack.test.js`).
- **Severity:** High for transitive/unknown/single-task; Medium for mode/fence (SF-D04–SF-D08).

### 3.3 API contract validation (`workflow-check.js`)

- **Before:** no-body detection searched entire endpoint block for `204`/`205`/`304`; `looksHttp` required `HTTP` prefix or `Method:` line; `API status: NOT_APPLICABLE` did not recognize concrete `Interface:` lines for all protocols; non-HTTP validation overly coupled to HTTP assumptions.
- **Impact:** false rejection/acceptance of valid or incomplete contracts and ambiguous non-HTTP/`NOT_APPLICABLE` handling.
- **After:** no-body status read only from explicit success/status/response declaration; explicit HTTP/REST vs non-HTTP protocol classification; concrete interface lines contradict `NOT_APPLICABLE`; existing multi-endpoint/scheme/auth/error/path-param checks retained.
- **Regression test:** `API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions` (`test/workflow.test.js`).
- **Severity:** High (SF-D10–SF-D12).

### 3.4 QA workspace fail-closed (`qa-isolate.js`)

- **Before:** `const resolvedWorkspace = workspaceDir || process.cwd();` silently used caller's current directory when `<workspaceDir>` omitted.
- **After:** missing workspace exits 1 with usage error; explicit workspace existence/directory validation; disposable-copy isolation, exclusions, symlink blocking, allowlist, redaction, timeout, fingerprint, cleanup preserved; `--compact` added for routine PASS while FAIL prints full JSON diagnostics.
- **Severity:** High (SF-D09).

### 3.5 Artifact status parsing and compact diagnostics (`workflow-check.js`)

- **Before:** artifact status used first whitespace token without stripping punctuation (`research-report NOT_APPLICABLE; (backend bugfix)` misparsed); `resume --compact` omitted `problems`; `timing --compact` omitted `invalidIntervals`/`duplicateAgents`.
- **After:** status tokens strip trailing `;,:.()`; compact `resume` includes `problems` when non-empty; compact `timing` includes `status` plus `invalidIntervals`/`duplicateAgents`; failure diagnostics never shortened away.
- **Regression test:** `workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode` (`test/workflow.test.js`).
- **Severity:** Medium (SF-D13, SF-D14).

---

## 4. Current uncommitted hardening findings and fixes (SF-D15–SF-D21)

Existing regression tests and detailed evidence are in `test/context-pack.test.js`, `test/workflow.test.js`, and `test/qa-isolation.test.js`. Current-tree suite: 133 tests (132 pass, 0 fail, 1 Windows-only skip).

### SF-D15 — Context-pack heading mismatch for quality reviewer (Medium)

- **Before:** `AGENT_HEADINGS['quality-unslop-reviewer']` was `"Quality, unslop, security, and audit reviewer"` while `agent-roles.md` heading is `"Quality, security, and audit reviewer"`; single-profile extraction failed for that agent.
- **After:** canonical heading corrected in `skills/ship-feature/scripts/context-pack.js`.
- **Regression test:** `every canonical agent heading resolves for single-profile extraction` — checks all nine `AGENT_HEADINGS` keys against `agent-roles.md` and runs `profile --agent quality-unslop-reviewer --json` (exit 0, `ok: true`, heading matches).
- **Status:** `VERIFIED` locally.

### SF-D16 — workflow-check CLI unguarded inputs/flags (Medium)

- **Before:** `hash`, `revision`, `validate`, `timing` could throw raw stack traces on missing/non-file/unreadable inputs; unknown flags/excess positional args not consistently rejected.
- **After:** `readCliTextFile` centralizes file checks with usage/not-found/not-file/read-error exit 1; `validate` enforces artifact-kind allowlist and rejects unknown options/excess args; `timing` rejects unknown options/excess args; `revision` rejects excess args. No stack traces.
- **Regression test:** `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs` — 11 invalid invocations asserted exit 1 + clear stderr + no stack trace; valid revision asserted exit 0.
- **Status:** `VERIFIED` locally.

### SF-D17 — QA cleanup lacked ownership proof (High)

- **Before:** `safeCleanup` validated only temp-prefix containment and basename prefix, so an unrelated directory matching the prefix could be recursively deleted.
- **After:** `prepareCopy` writes an exclusive ownership marker at `<tmp>/.<basename>.owner.json` (`wx`, `0600`, random 16-byte token, `copyDir`, pid, timestamp). `safeCleanup` verifies marker via `lstat` (regular file, size <= 4096, not symlink), valid JSON, version 1, token length >= 16, and exact `copyDir` match before removing the copy; refuses otherwise. Marker removed after copy deletion; valid orphaned marker cleaned when copy absent; marker write failure cleans up newly created copy.
- **Regression tests:** `prepareCopy creates an ownership marker and safeCleanup removes both copy and marker`; `safeCleanup requires a matching ownership marker and leaves unowned prefix directories untouched`; `runIsolated returns structured BLOCKED when ownership-marker cleanup refusal occurs`.
- **Limit:** deletion-safety/provenance check, not a hostile same-user security boundary.
- **Status:** `VERIFIED` locally.

### SF-D18 — QA timeout/signal left descendants (High)

- **Before:** timeout/signal killed only direct child; background grandchildren could survive.
- **After:** POSIX spawns detached process group; `killTree` signals `-child.pid` with fallback to direct child; 2 s SIGKILL escalation; finalize reaps lingering group members before cleanup. Windows path uses `child.kill` + `taskkill /pid <pid> /T /F`.
- **Regression test:** `timeout terminates the QA child process tree, including a background grandchild` (skipped on win32) plus existing timeout/interruption tests.
- **Status:** POSIX `VERIFIED`; Windows path code-reviewed, `NOT RUN` locally.

### SF-D19 — QA finalization/spawn/log failure paths (High)

- **Before:** errors during artifact snapshot, fingerprint, cleanup, spawn, marker write, or log write could throw out of `finalize` or reject without consistent diagnostics.
- **After:** `finalize` wraps artifact snapshot, fingerprint, cleanup, and log write; failures populate `artifactSnapshotError`/`fingerprintError`/`cleanupError`/`logWriteError` and produce structured `BLOCKED` with `cleanedUp`/isolation fields; prepare/log-allocation/spawn failures reject with cleanup status; marker-write failure cleans up.
- **Regression tests:** structured `BLOCKED` for ownership-marker cleanup refusal, post-run workspace fingerprint failure, spawn failure, and log-write failure.
- **Status:** `VERIFIED` locally.

### SF-D20 — QA log collision in same millisecond (Medium)

- **Before:** `qa-run-${Date.now()}.log` collided for concurrent same-ms runs.
- **After:** `allocateLogFile` uses exclusive `qa-run-<ms>-<12 hex>.log` with `wx`, mode `0600`, up to 5 attempts. Adds 13 bytes to `logFile` path in JSON output.
- **Regression test:** `concurrent QA runs allocate distinct log files even with a fixed clock`.
- **Status:** `VERIFIED` locally.

### SF-D21 — QA CLI missing input/file guards (Medium)

- **Before:** `fingerprint`/`prepare` defaulted to `process.cwd()`; `verify` threw stack trace on missing fingerprint files; `cleanup` lacked argument guard.
- **After:** explicit workspace required for `fingerprint`/`prepare`; `verify` checks both files exist with clear error; `cleanup` requires `<copyDir>`; exit 1 on errors.
- **Regression test:** `qa-isolate.js CLI fails closed on missing or invalid fingerprint, verify, prepare, and cleanup arguments`.
- **Status:** `VERIFIED` locally.

---

## 5. Performance/token-efficiency optimizations

These were implemented as deterministic overhead reductions without weakening safeguards. O1–O4 deterministic measurements were recorded on committed `77d7989`; current tree retains them and adds the D20 log-suffix byte cost for QA output.

### O1 — Single-call gate check (`workflow-check.js check`)

Replaces four serial CLI invocations (`validate`, `revision`, `resume`, `schedule`) with one process returning a combined decision payload. Measured on `77d7989`, 9 runs each:

- 4 compact calls: 788 stdout bytes, 115.84 ms median.
- 4 full calls: 9,461 stdout bytes, 116.06 ms median.
- 1 `check . --compact`: 405 stdout bytes, 33.23 ms median.
- Reductions: **−48.60% bytes / −71.31% time** vs compact 4-call baseline; **−95.72% bytes** vs full 4-call baseline.

### O2 — Compact QA PASS output

- Historical `77d7989` PASS bytes: 1,183 → 238 (−79.88%); FAIL remains full diagnostics: 1,187 bytes with `BOOM_DIAG` in stderr field.
- Current uncommitted tree remeasurement (after SF-D17–D21, fresh fixture, 5 runs/variant, `2026-12-15T15:55:14.693Z`):
  - Full JSON: 1,196 bytes, median 97.509 ms.
  - `--compact` PASS: 251 bytes, median 97.474 ms (saves 945 bytes / 79.01% vs current full).
  - `--compact` FAIL: exit 1, status `FAIL`, 1,200 bytes full JSON diagnostics.
  - **+13 bytes** vs historical values (1,183/238/1,187) due solely to the collision-resistant log suffix (SF-D20).
- Source: `/private/tmp/sf-current-qa-measurements.json`.

### O3 — Lean auto-compaction from Workflow State

- Inherited `Mode: lean` without flags: JSON 15,028 → 14,362 bytes (−666 B, −4.43%).
- Explicit `--compact`: identical 14,362 bytes and sha256 before/after.
- Explicit `--no-compact`: baseline 15,028 bytes restored exactly.
- Compaction preserves sections 1, 13, acceptance criteria, safety constraints, and dependencies (tested, including fenced code preservation).

### O4 — Terse Lean contract guidance

Added a single PM role instruction: in Lean mode keep sections terse with one-line `NOT_APPLICABLE` reasons and concise bullets while preserving required API fields, ownership paths, dependencies, and testable ACs. Synced generated `pm-architect` agents for both platforms. Target observed baseline verbosity (e.g., 18,286-byte Lean contract in Antigravity B-baseline Bug Fixing, 410.8 s Phase 1) but no live post-change contract-size distribution exists yet.

### O5 — Documentation sync

- Documented commands/behavior in `SKILL.md`, `references/context-pack.md`, `README.md`.
- Updated current-tree test counts and verification evidence (historical 122 at `77d7989` → current 133 locally); historical CI/Windows claims scoped to their commits/runs.
- Added/updated benchmark methodology (C0–C3, pilot-first protocol), scenarios, 0–5 rubric with legacy preservation, normalized per-run records/schema/CSV, protocol status matrix, reviewer ground truth, and runtime/security/reviewer reports.

### Cost disclosure and measurement boundary

- `SKILL.md` preload: **15,490 → 15,685 bytes (+195 B, +1.26%)** for new commands and Lean guidance (unchanged on current tree).
- All byte values are exact UTF-8 output sizes, **not tokens**. No byte-to-token conversion is claimed.

---

## 6. Benchmark quality defects (historical fixture outputs, not Ship-Feature code)

The blind evaluation exposed defects in historical direct C0 fixture implementations. They were not fixed in this repository because they are benchmark artifacts, not shipped source.

| Artifact | Defect | Evidence |
|---|---|---|
| Claude C0 Greenfield | `DELETE /api/bookmarks/%E0%A4%A` throws unhandled `URIError`; `POST /health` returns 404 instead of 405 | Blind scorer verified; legacy score 6.80 |
| Claude C0 Bug Fixing | `items: null`/`discounts: null` accepted (200); overflow returns `{"total":null}`; sparse arrays accepted | Blind scorer verified; legacy score 6.88 |
| Antigravity `LEGACY-B-BASELINE` Bug Fixing (partial) | Incomplete workflow: stopped after launching reviewers; no review findings or QA; 9/9 tests | Artifact-only legacy score 9.73; not a completed treatment score |

These are reported as benchmark quality evidence and caveats, not repository regressions. All historical exploratory attempts are marked `counts_toward_protocol_target: false`; the pilot-first 12-cell/36-run protocol is `NOT RUN` for both runtime campaigns.

---

## 7. Deferred items (not implemented)

| Item | Reason |
|---|---|
| Pilot-first C0–C3 live protocol campaign (12 pilot cells → 36 runs per runtime campaign) | Antigravity `RESOURCE_EXHAUSTED` 429; Claude Code weekly quota exhausted (reported reset `2026-12-17T07:00 Asia/Jakarta`). No fabricated results. |
| Native reviewer precision/recall/severity evaluation | Quota-blocked; only dataset integrity verified. |
| Native E2E of current uncommitted hardening | Quota blocked; historical native runs predate current edits. |
| CI matrix on current uncommitted tree | Changes uncommitted/unpushed; no CI trigger. Committed `77d7989` CI #43 passed 9/9 jobs. |
| Windows local verification of new QA process-tree/`taskkill` path | Local environment is macOS Node 24.22.1; Windows-only shim test skipped; path code-reviewed only. |
| Kernel/network sandbox proof | Out of repository control; existing isolation limitations documented, not weakened or overclaimed. |
| Full protocol-specific grammar for every non-HTTP contract | Minimal deterministic classification covers confirmed cases; avoid heavyweight parser rewrite. |
| Reviewer duplicate-finding automation | Insufficient samples; preserve independence and evidence requirements. |
| Runtime token normalization across providers | Schemas differ; do not invent cross-runtime token comparisons. |
| Fixture body-size limits / product hardening | Outside Ship-Feature scope; would alter controlled benchmark task specs. |
| Marketplace logo/icon | Unrelated to correctness; existing validator warnings documented. |

---

## 8. Files changed

### 8.1 Committed in `77d7989` relative to `b141525`

- `README.md`
- `agents/pm-architect.md`, `agents-claude/pm-architect.md`
- `skills/ship-feature/SKILL.md`
- `skills/ship-feature/references/agent-roles.md`, `skills/ship-feature/references/context-pack.md`
- `skills/ship-feature/scripts/workflow-check.js`, `context-pack.js`, `qa-isolate.js`
- `test/workflow.test.js`, `test/context-pack.test.js`, `test/qa-isolation.test.js`
- `benchmark/README.md`, `benchmark/methodology.md`, `benchmark/scenarios/*.md`, `benchmark/evaluation/quality-rubric.md`, `benchmark/results/{baseline-results.json,post-improvement-results.json,comparison.csv,benchmark-report.md}`
- `docs/improvement-audit.md`, `docs/optimization-report.md`

### 8.2 Current uncommitted changes (on top of `77d7989`)

Modified tracked source/test files:

- `skills/ship-feature/scripts/context-pack.js` (SF-D15)
- `skills/ship-feature/scripts/workflow-check.js` (SF-D16)
- `skills/ship-feature/scripts/qa-isolate.js` (SF-D17–D21)
- `test/context-pack.test.js` (+1 test)
- `test/workflow.test.js` (+1 test)
- `test/qa-isolation.test.js` (+9 tests, extended existing `--env` assertion)

Modified tracked benchmark/docs files:

- `benchmark/results/baseline-results.json`, `benchmark/results/post-improvement-results.json` (schema v2 metadata, current verification, historical raw values preserved)
- `benchmark/results/comparison.csv` (one row per attempted run; 13 historical exploratory rows)
- `benchmark/methodology.md`, `benchmark/evaluation/quality-rubric.md`, `benchmark/README.md`, `benchmark/results/benchmark-report.md`
- `README.md`, `docs/improvement-audit.md`, `docs/optimization-report.md`

New untracked benchmark/docs artifacts:

- `benchmark/results/run-schema.json`
- `benchmark/results/protocol-status.json`
- `benchmark/results/runs/` (README + 13 per-run JSON files)
- `benchmark/reviewer-ground-truth/` (`cases/case-01-security-boundaries/snapshot.md`, `cases/case-02-correctness-and-regressions/snapshot.md`, `expected-findings.json`, `evaluation-status.json`, `check-dataset.js`)
- `docs/runtime-reliability-report.md`, `docs/security-hardening-report.md`, `docs/reviewer-evaluation.md`

`package.json` and dependency manifests are unchanged; no dependency or lockfile was added.

---

## 9. Regression tests and validation evidence

### 9.1 Automated tests

| Tree | Tests | Pass | Fail | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| `b141525` archive | 118 | 117 | 0 | 1 | Windows-only platform test on macOS |
| `77d7989` committed | 122 | 121 | 0 | 1 | +4 historical tests and expanded QA test; CI #43 9/9 jobs |
| Current uncommitted | **133** | **132** | **0** | **1** | +11 tests since `77d7989`; local macOS Node 24.22.1 |

Current additions (11 tests):

1. `every canonical agent heading resolves for single-profile extraction` — `test/context-pack.test.js` (SF-D15)
2. `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs` — `test/workflow.test.js` (SF-D16)
3–11. QA tests — `test/qa-isolation.test.js` (SF-D17–D21): marker creation/removal, marker required/unowned untouched, process-tree timeout (POSIX), cleanup-refusal `BLOCKED`, fingerprint-failure `BLOCKED`, spawn-failure `BLOCKED`, log-write-failure `BLOCKED`, concurrent unique log allocation, CLI missing/invalid guards. Existing `--env` test extended to assert stderr redaction.

Current suite breakdown: `qa-isolation.test.js` 25 tests (24 pass, 1 skip); total 133 across 7 test files.

### 9.2 Commands and results (current tree)

```text
npm test
  tests 133 | pass 132 | fail 0 | skipped 1   exit 0
  duration_ms 2328.403792
  log: /private/tmp/sf-current-npm-test.log
  (1 skip = Windows-only platform test on macOS)

node scripts/build-agents.js --check              exit 0  ("agent files are up to date")
  log: /private/tmp/sf-current-agent-check.log
agy plugin validate --strict .                     exit 0  ("Validation passed"; icon note only)
  log: /private/tmp/sf-current-agy-validate.log
claude plugin validate .                           exit 0  ("Validation passed"; icon warning only)
  log: /private/tmp/sf-current-claude-validate.log
node benchmark/reviewer-ground-truth/check-dataset.js  exit 0  (status VERIFIED; 2 cases, 12 expected findings, 5 known non-findings)
  log: /private/tmp/sf-reviewer-ground-truth-check.log
```

Historical logs: `/private/tmp/sf-base-118-test.log`, `/private/tmp/sf-final-npm-test-now.log`.

### 9.3 CI status

- Committed `77d7989`: **CI run #43**, id `49578083414`, conclusion `success`, 9/9 jobs (Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24), created `2026-12-15T15:36:20Z`, updated `2026-12-15T15:37:06Z`.
- Current uncommitted tree: **`NOT RUN`**. Last recorded matrix belongs to `77d7989`, not the current working tree.
- Local execution: macOS Darwin 27.2.0 arm64, Node v24.22.1 only.

---

## 10. Residual risks

1. **No live protocol evidence:** 24 protocol cells `NOT RUN`; no completed same-runtime direct-vs-treatment pair; speed/token/quality/rework deltas `NOT AVAILABLE`.
2. **Historical exploratory data only:** single samples, pre-current-hardening, legacy 0–10 scores; not a protocol campaign.
3. **Native evaluation blocked:** reviewer precision/recall and current-tree native E2E `NOT RUN` due quota.
4. **Compact outputs are bytes, not tokens:** live token savings remain unmeasured.
5. **Lean contract terseness is guidance:** not a hard length limiter; monitor in live runs.
6. **API contract validation is deterministic/rule-based:** exotic protocols may need explicit fields/follow-up.
7. **QA isolation is not a kernel/network sandbox:** ownership markers are deletion-safety/provenance, not a hostile same-user boundary; POSIX process-tree verified, Windows path not locally run.
8. **Uncommitted tree / CI gap:** local macOS Node 24.22.1 checks pass; CI has not validated Node 18/22, Windows, or Linux on the current edits.
9. **Native runtime enforcement of read-only tools/MCP opt-out:** historical observations only; current-tree runtime behavior not observed.

---

## 11. Audit conclusion

The historical committed phase fixed SF-D01–SF-D14 with regression tests and deterministic optimizations, verified at `77d7989` by 122 tests and CI run #43 (9/9 jobs). The current uncommitted hardening fixes SF-D15–SF-D21 across context-pack profile extraction, workflow-check CLI guards, and QA ownership/process-tree/finalization/log/CLI behavior, verified locally by 133 tests (132 pass, 0 fail, 1 Windows-only skip) plus validators and dataset integrity checks.

Mandatory safeguards (nine agents, three modes, single approval gate, two independent reviewers, mandatory QA, ownership checks, zero dependencies) remain intact. The honest completion boundary is empirical: the pilot-first C0–C3 live protocol campaign, native reviewer evaluation, and current-tree native E2E remain `NOT RUN`/`BLOCKED` by provider quotas, and current-tree CI is `NOT RUN`. No claim of live speed, token, quality, or reviewer-accuracy superiority is supported yet.
