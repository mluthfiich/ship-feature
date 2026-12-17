# Ship-Feature Improvement Audit

**Repository:** `mluthfiich/ship-feature`
**Historical CI baseline (superseded; current HEAD status is in [`release-evidence.md`](release-evidence.md)):** `main` at `d3fcdbc9843b272f4f283894d3837dfde4a4a5f3` (package `1.5.2`, CI #58, 9/9 jobs; Windows Node 24 job `153294937206`: 157/157 tests, 0 skipped; historical milestones: `2134af6` CI #50, `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Date:** 2026-12-16

This document records the technical audit across phases: the historical committed phase `b141525` → `77d7989` (SF-D01–SF-D14, O1–O5), the committed hardening `44bb97f`/`f5ae049` on top of `77d7989` (SF-D15–SF-D21), the Windows QA hardening committed as `4405056` (SF-D22), and the historical baseline `d3fcdbc` (package `1.5.2`, CI #58; release/docs/installer/QA boundaries, reviewer prompt calibration, and 157-test suite). It states what was inspected, which defects were confirmed by code/tests, what changed, what was deliberately left alone, and how the changes were validated.

Benchmark measurements, protocol status, and quota limitations are in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md). Runtime, security, and reviewer analyses are in [`docs/runtime-reliability-report.md`](runtime-reliability-report.md), [`docs/security-hardening-report.md`](security-hardening-report.md), and [`docs/reviewer-evaluation.md`](reviewer-evaluation.md).

---

## 1. Scope and method

### 1.1 Phase history and verified baselines

| Phase | Base → target | Changes | Tests | CI |
|---|---|---|---|---:|
| Historical baseline archive | `b141525970a90764548beefc05498b8a316011f6` | Clean archive used to verify baseline | 118 tests: 117 pass, 0 fail, 1 skip (Windows-only on macOS) | Private repo history |
| Historical committed phase | `b141525` → `77d7989` | SF-D01–SF-D14, O1–O5, benchmark suite, docs | 122 tests at `77d7989`: 121 pass, 0 fail, 1 skip | **CI run #43** (`49578083414`) on `77d7989`: success, 9/9 jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24), created `2026-12-15T15:36:20Z`, updated `2026-12-15T15:37:06Z` |
| Committed hardening | `77d7989` → `44bb97f` → `f5ae049` | SF-D15–SF-D21, benchmark normalization/ground-truth, docs | **133 tests: 132 pass, 0 fail, 1 skip** locally on macOS Node 24.22.1; duration 2329.48925 ms; log `/private/tmp/sf-postci-npm-test.log`; Windows CI #45 ran 133/133 with 0 skipped | **CI runs #44** (`49587526720` on `44bb97f`) and **#45** (`49587908435` on `f5ae049`): success, 9/9 jobs each (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24), created `2026-12-15T16:18:47Z` / `2026-12-15T16:20:31Z` |
| Documentation/evidence sync | `f5ae049` → `8c2dae2` (`main`) | Current-state docs, benchmark evidence, reviewer ground truth | 133 tests unchanged at `8c2dae2`; Windows CI #46 ran 133/133 with 0 skipped | **CI run #46** (`49652614449`) on `8c2dae2`: success, 9/9 jobs |
| Reviewer evaluation, native smoke, instrumentation | `8c2dae2` → `39311f2` (`main`) | Reviewer evaluation records, checker/regression tests, native Phase 1A smoke evidence, benchmark run schema | **135 tests: 134 pass, 0 fail, 1 skip** locally on macOS Node 24.22.1 (duration 2331.435875 ms, log `/private/tmp/sf-final-npm-test.log`); per-job counts for CI #47 not retrieved | **CI run #47** (`49668367716`) on `39311f2`: success, 9/9 jobs, created `2026-12-15T22:55:35Z`, updated `2026-12-15T22:56:30Z` |
| Windows QA hardening (SF-D22) | `39311f2` → `4405056` (`main`, historical) | `qa-isolate.js` hardened `cmd.exe` spawn/argument encoding, `test/qa-isolation.test.js` +6 tests | **141 tests: 141 pass, 0 fail, 0 skipped** locally on Windows Node 22.23.2 and Node 24.24.0; no DEP0190 under Node 24 | **CI run #48** (`49704907651`) on `4405056`: success, 9/9 jobs, created `2026-12-16T02:50:14Z`, updated `2026-12-16T02:50:58Z` |
| 12-run reviewer campaign & CI #50 baseline (historical) | `4405056` → `2134af6` (`main`, historical milestone) | 12 Antigravity reviewer runs (3/cell), dataset checker, doc sync | **141 tests: 141 pass, 0 fail, 0 skipped** on Windows Node 24 CI #50 (no DEP0190) | **CI run #50** (`49719501519`) on `2134af6`: success, 9/9 jobs |
| Current committed baseline | `2134af6` → `d3fcdbc` (`main`, package `1.5.2`) | Release docs/CHANGELOG, installer/manifest tests, QA isolation boundary disclosure, agent-role severity/simplicity calibration, 62-case Windows argument corpus, documentation consistency checks | **157 tests: 157 pass, 0 fail, 0 skipped** on Windows Node 24 CI #58 (job `153294937206`); local macOS Node v24.22.1: 157 tests, 151 pass, 0 fail, 6 Windows-only skipped, duration 2480.559208 ms | **CI run #58** (`49760798894`) on `d3fcdbc`: success, 9/9 jobs, created `2026-12-16T09:10:02Z`, updated `2026-12-16T09:10:51Z` |
| Current working tree (uncommitted on `d3fcdbc`) | `d3fcdbc` → local tree | Docs/evidence sync, offline adjudication record, extended checker/regression tests, current-head evidence directory; no source code changes | Same 157-test suite passes locally on macOS Node v24.22.1 (151 pass, 6 skipped; duration 2480.559208 ms); re-run after final docs edits | Local only (not committed/pushed) |

- Hardening commits `44bb97f`/`f5ae049`, documentation/evidence commit `8c2dae2`, reviewer-evaluation commit `39311f2`, Windows QA hardening commit `4405056`, reviewer-campaign commit `2134af6`, and historical baseline `d3fcdbc` are on `origin/main`; CI runs #44/#45/#46/#47/#48/#50/#58 passed 9/9 jobs each. No merge, release, publish, or deploy was performed.
- Local verification ran on macOS Node 24.22.1 (133/135-test historical runs; 157-test current baseline: 151 pass, 0 fail, 6 Windows-only skipped, duration 2480.559208 ms) and on Windows Node 22.23.2/Node 24.24.0 (141-test run at `4405056`); CI #58 ran Windows Node 24 with 157/157 tests, 0 skipped. CI runs #44/#45/#46/#47/#48/#50/#58 exercised Node 18/22/24 on Ubuntu, Windows, and macOS 15 Intel. Windows CI #45/#46 ran 133/133 tests with 0 skipped; CI #48/#50 concluded success; CI #58 Windows Node 24 ran 157/157 with 0 skipped.
- Historical baseline runs were captured before production code edits; committed hardening edits are limited to three scripts and their tests (plus benchmark/docs), with `f5ae049` adjusting the Windows `taskkill` ordering and enabling the process-tree test on Windows. historical baseline `d3fcdbc` adds docs/release notes, installer/manifest/QA boundary tests/checks, and reviewer severity/simplicity calibration text; current-head native E2E and cross-runtime reviewer evaluation are `BLOCKED` by real HTTP 429 quota limits on both runtimes.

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
- All historical hardening-tree test/CLI claims in this document were executed after the final hardening source edits (`f5ae049`) except where explicitly marked `NOT RUN`/`BLOCKED`. Historical-tree claims cover `39311f2` (CI #47), Windows QA hardening `4405056` (locally on Windows, CI #48), and `2134af6` (CI #50). Current baseline claims cover committed `d3fcdbc` (package `1.5.2`; CI #58, Windows Node 24 157/157, 0 skipped; local macOS Node v24.22.1 157 tests: 151 pass, 0 fail, 6 skipped, duration 2480.559208 ms; validators and dataset/adjudication integrity check) plus explicitly labeled uncommitted working-tree docs/evidence/test edits. Current-head native E2E, cross-runtime reviewer evaluation, and standalone benchmark campaigns are `BLOCKED` (not `NOT RUN`) due to real HTTP 429 quota limits on both runtimes and absence of a standalone campaign runner.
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
| Git behavior | Skill never commits/pushes/merges/deploys | No merge, release, publish, or deploy performed; hardening commits, documentation/evidence `8c2dae2`, `39311f2`, Windows QA hardening `4405056`, `2134af6`, and historical baseline `d3fcdbc` were pushed to `origin/main` under explicit authorization; current docs/evidence edits remain uncommitted |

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
- Reviewer ground-truth dataset, run-record integrity, adjudication coverage, and `cross_runtime` status validation are verified (`VERIFIED`); the historical native reviewer evaluation is `PARTIALLY VERIFIED` from twelve Antigravity CLI 1.5.31 runs on `8c2dae2`/`64df22d` (3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one severity 98.6%, zero missed expected findings). It remains partial because it covers one runtime/model, uses main-agent variants, reconstructed the prompt for runs 02/03, and uses one adjudicator. The offline second-pass adjudication is also `PARTIALLY VERIFIED` (one non-independent adjudicator over recorded outputs and snapshots: 8 false-positive topics / 16 occurrences `valid_additional_finding`; 7 severity IDs / 23 occurrences `retain_expected_severity`; one `levels_apart 2`; `ground_truth_changed: false`, `metrics_changed: false`). Cross-runtime Claude Code runs and current-head re-runs are `BLOCKED` (0 Claude Code / 12 Antigravity runs; current head `d3fcdbc` adds stricter severity/simplicity calibration text to reviewer-related role prompts). See `docs/reviewer-evaluation.md`.
- A historical isolated native Phase 1A PM/Architect smoke on `8c2dae2` is `PARTIALLY VERIFIED`: one Antigravity CLI 1.5.31 run returned a validator-accepted 15-section lean contract with 8 ACs on a disposable fixture, without changing tracked fixture files. It does not exercise the orchestrator, gate, remaining eight roles, or Phases 2–4, and predates `d3fcdbc`. Current-head full native E2E at `d3fcdbc` is `BLOCKED` by real HTTP 429 quota limits on both runtimes (Antigravity real `/ship-feature --mode lean` request `RESOURCE_EXHAUSTED`, usage 0; light probe succeeded; Claude Code weekly `usage_limit_reached`). See `benchmark/native-smoke/`.

---

## 3. Historical committed findings and fixes (SF-D01–SF-D14, in `77d7989`)

Defect IDs match the benchmark report. These fixes were committed at `77d7989` and are historical relative to the committed hardening (`44bb97f`/`f5ae049`).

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

## 4. Committed hardening findings and fixes (SF-D15–SF-D21; `44bb97f`, `f5ae049`) and Windows QA hardening (SF-D22; historical `4405056`)

Existing regression tests and detailed evidence are in `test/context-pack.test.js`, `test/workflow.test.js`, and `test/qa-isolation.test.js`. Historical hardening suite: 133 tests (132 pass, 0 fail, 1 Windows-only skip locally on macOS; 133/133 pass with 0 skipped on Windows CI run #45). historical baseline `d3fcdbc` runs **157 tests** (CI #58 Windows Node 24: 157/157, 0 skipped; local macOS Node v24.22.1: 157 tests, 151 pass, 0 fail, 6 Windows-only skipped, duration 2480.559208 ms).

### SF-D15 — Context-pack heading mismatch for quality reviewer (Medium)

- **Before:** `AGENT_HEADINGS['quality-unslop-reviewer']` was `"Quality, unslop, security, and audit reviewer"` while `agent-roles.md` heading is `"Quality, security, and audit reviewer"`; single-profile extraction failed for that agent.
- **After:** canonical heading corrected in `skills/ship-feature/scripts/context-pack.js`.
- **Regression test:** `every canonical agent heading resolves for single-profile extraction` — checks all nine `AGENT_HEADINGS` keys against `agent-roles.md` and runs `profile --agent quality-unslop-reviewer --json` (exit 0, `ok: true`, heading matches).
- **Status:** `VERIFIED` locally and in CI (#44/#45).

### SF-D16 — workflow-check CLI unguarded inputs/flags (Medium)

- **Before:** `hash`, `revision`, `validate`, `timing` could throw raw stack traces on missing/non-file/unreadable inputs; unknown flags/excess positional args not consistently rejected.
- **After:** `readCliTextFile` centralizes file checks with usage/not-found/not-file/read-error exit 1; `validate` enforces artifact-kind allowlist and rejects unknown options/excess args; `timing` rejects unknown options/excess args; `revision` rejects excess args. No stack traces.
- **Regression test:** `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs` — 11 invalid invocations asserted exit 1 + clear stderr + no stack trace; valid revision asserted exit 0.
- **Status:** `VERIFIED` locally and in CI (#44/#45).

### SF-D17 — QA cleanup lacked ownership proof (High)

- **Before:** `safeCleanup` validated only temp-prefix containment and basename prefix, so an unrelated directory matching the prefix could be recursively deleted.
- **After:** `prepareCopy` writes an exclusive ownership marker at `<tmp>/.<basename>.owner.json` (`wx`, `0600`, random 16-byte token, `copyDir`, pid, timestamp). `safeCleanup` verifies marker via `lstat` (regular file, size <= 4096, not symlink), valid JSON, version 1, token length >= 16, and exact `copyDir` match before removing the copy; refuses otherwise. Marker removed after copy deletion; valid orphaned marker cleaned when copy absent; marker write failure cleans up newly created copy.
- **Regression tests:** `prepareCopy creates an ownership marker and safeCleanup removes both copy and marker`; `safeCleanup requires a matching ownership marker and leaves unowned prefix directories untouched`; `runIsolated returns structured BLOCKED when ownership-marker cleanup refusal occurs`.
- **Limit:** deletion-safety/provenance check, not a hostile same-user security boundary.
- **Status:** `VERIFIED` locally and in CI (#44/#45).

### SF-D18 — QA timeout/signal left descendants (High)

- **Before:** timeout/signal killed only direct child; background grandchildren could survive.
- **After:** POSIX spawns detached process group; `killTree` signals `-child.pid` with fallback to direct child; 2 s SIGKILL escalation; finalize reaps lingering group members before cleanup. Windows path invokes `taskkill /pid <pid> /T /F` before direct `child.kill` (`f5ae049`) so descendants are killed before the parent disappears.
- **Regression test:** `timeout terminates the QA child process tree, including a background grandchild` runs on all platforms (timeout 1200 ms on Windows, 400 ms elsewhere; in `f5ae049`) plus existing timeout/interruption tests.
- **Status:** POSIX `VERIFIED` locally and in CI; Windows path `VERIFIED` on Windows CI runs #45/#46 (Node 22 log: test passed; 133 tests, 133 pass, 0 skipped) and locally on Windows at `4405056` (direct-child and `.cmd` shim tree-kill tests, 141/141).

### SF-D19 — QA finalization/spawn/log failure paths (High)

- **Before:** errors during artifact snapshot, fingerprint, cleanup, spawn, marker write, or log write could throw out of `finalize` or reject without consistent diagnostics.
- **After:** `finalize` wraps artifact snapshot, fingerprint, cleanup, and log write; failures populate `artifactSnapshotError`/`fingerprintError`/`cleanupError`/`logWriteError` and produce structured `BLOCKED` with `cleanedUp`/isolation fields; prepare/log-allocation/spawn failures reject with cleanup status; marker-write failure cleans up.
- **Regression tests:** structured `BLOCKED` for ownership-marker cleanup refusal, post-run workspace fingerprint failure, spawn failure, and log-write failure.
- **Status:** `VERIFIED` locally and in CI (#44/#45).

### SF-D20 — QA log collision in same millisecond (Medium)

- **Before:** `qa-run-${Date.now()}.log` collided for concurrent same-ms runs.
- **After:** `allocateLogFile` uses exclusive `qa-run-<ms>-<12 hex>.log` with `wx`, mode `0600`, up to 5 attempts. Adds 13 bytes to `logFile` path in JSON output.
- **Regression test:** `concurrent QA runs allocate distinct log files even with a fixed clock`.
- **Status:** `VERIFIED` locally and in CI (#44/#45).

### SF-D21 — QA CLI missing input/file guards (Medium)

- **Before:** `fingerprint`/`prepare` defaulted to `process.cwd()`; `verify` threw stack trace on missing fingerprint files; `cleanup` lacked argument guard.
- **After:** explicit workspace required for `fingerprint`/`prepare`; `verify` checks both files exist with clear error; `cleanup` requires `<copyDir>`; exit 1 on errors.
- **Regression test:** `qa-isolate.js CLI fails closed on missing or invalid fingerprint, verify, prepare, and cleanup arguments`.
- **Status:** `VERIFIED` locally and in CI (#44/#45).

### SF-D22 — Windows QA command execution used `shell:true` and naive quoting (High; historical commit `4405056`)

- **Before:** `runIsolated` spawned shell-required commands with node `shell: true` (triggers `DEP0190` on Node ≥ 24; joins arguments without escaping so the command line is re-parsed — metacharacter interpretation, `%VAR%` expansion, argument-boundary injection) and quoted arguments with a helper that corrupted embedded quotes/backslashes. `opts.shell` was never used by any caller.
- **After:** explicit space-free `ComSpec /d /s /V:OFF /c "<command line>"` with `windowsVerbatimArguments: true`, `shell: false`; `encodeWindowsArg` encodes every argument and the command (quote/backslash doubling, `""` embedded quotes, `^%` outside quotes); `resolveWindowsComspec` fails closed when no space-free `cmd.exe` exists; POSIX/direct exe spawns keep `shell: false` (POSIX retains `opts.shell` semantics). The encoder was validated against a 62-case matrix (metacharacters, quotes, backslashes, percent signs, JSON payloads, spaced `.cmd` batch `%*` round-trip) before porting; the corpus is pinned in `test/fixtures/windows-arg-corpus.json` (committed in `d3fcdbc`).
- **Regression tests:** `encodeWindowsArg quotes only when needed and escapes percent signs`, `encodeWindowsArg round-trips nasty arguments through cmd.exe verbatim spawn`, `resolveWindowsComspec fails closed when no space-free cmd.exe exists`, `runIsolated spawns without shell:true and uses the hardened cmd.exe path for shell commands`, `runIsolated passes nasty arguments intact through a spaced .cmd shim`, `timeout terminates a .cmd shim process tree, including a background grandchild`, plus the reproducible 62-case corpus and direct `.exe`/sentinel-injection tests (all in `test/qa-isolation.test.js`, current 34 tests).
- **Status:** `VERIFIED` locally on Windows at `4405056` (Node 22.23.2 and Node 24.24.0; 141/141 pass; no DEP0190 under Node 24, reproduced on pre-fix code and absent after the change), in CI #48 (`49704907651`, 9/9 jobs), and on historical baseline `d3fcdbc` via CI #58 (`49760798894`, 9/9 jobs; Windows Node 24: 157/157, 0 skipped).

---

## 5. Performance/token-efficiency optimizations

These were implemented as deterministic overhead reductions without weakening safeguards. O1–O4 deterministic measurements were recorded on committed `77d7989`; hardening commits `44bb97f`/`f5ae049` retain them and add the D20 log-suffix byte cost for QA output.

### O1 — Single-call gate check (`workflow-check.js check`)

Replaces four serial CLI invocations (`validate`, `revision`, `resume`, `schedule`) with one process returning a combined decision payload. Measured on `77d7989`, 9 runs each:

- 4 compact calls: 788 stdout bytes, 115.84 ms median.
- 4 full calls: 9,461 stdout bytes, 116.06 ms median.
- 1 `check . --compact`: 405 stdout bytes, 33.23 ms median.
- Reductions: **−48.60% bytes / −71.31% time** vs compact 4-call baseline; **−95.72% bytes** vs full 4-call baseline.

### O2 — Compact QA PASS output

- Historical `77d7989` PASS bytes: 1,183 → 238 (−79.88%); FAIL remains full diagnostics: 1,187 bytes with `BOOM_DIAG` in stderr field.
- Hardening-tree remeasurement (after SF-D17–D21, fresh fixture, 5 runs/variant, `2026-12-15T15:55:14.693Z`; same hardening code later committed as `44bb97f`/`f5ae049`):
  - Full JSON: 1,196 bytes, median 97.509 ms.
  - `--compact` PASS: 251 bytes, median 97.474 ms (saves 945 bytes / 79.01% vs hardening full).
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
- Updated test counts and verification evidence (historical 122 at `77d7989` → hardening 133 locally on macOS with 1 Windows-only skip; CI #44/#45 passed 9/9 jobs each and Windows CI #45 ran 133/133 with 0 skipped); historical CI/Windows claims scoped to their commits/runs.
- Added/updated benchmark methodology (C0–C3, pilot-first protocol), scenarios, 0–5 rubric with legacy preservation, normalized per-run records/schema/CSV, protocol status matrix, reviewer ground truth, and runtime/security/reviewer reports.

### Cost disclosure and measurement boundary

- `SKILL.md` preload: **15,490 → 15,685 bytes (+195 B, +1.26%)** for new commands and Lean guidance (unchanged on the hardening tree).
- All byte values are exact UTF-8 output sizes, **not tokens**. No byte-to-token conversion is claimed.

---

## 6. Benchmark quality defects (historical fixture outputs, not Ship-Feature code)

The blind evaluation exposed defects in historical direct C0 fixture implementations. They were not fixed in this repository because they are benchmark artifacts, not shipped source.

| Artifact | Defect | Evidence |
|---|---|---|
| Claude C0 Greenfield | `DELETE /api/bookmarks/%E0%A4%A` throws unhandled `URIError`; `POST /health` returns 404 instead of 405 | Blind scorer verified; legacy score 6.80 |
| Claude C0 Bug Fixing | `items: null`/`discounts: null` accepted (200); overflow returns `{"total":null}`; sparse arrays accepted | Blind scorer verified; legacy score 6.88 |
| Antigravity `LEGACY-B-BASELINE` Bug Fixing (partial) | Incomplete workflow: stopped after launching reviewers; no review findings or QA; 9/9 tests | Artifact-only legacy score 9.73; not a completed treatment score |

These are reported as benchmark quality evidence and caveats, not repository regressions. All 13 historical exploratory attempts are marked `counts_toward_protocol_target: false`; the pilot-first standalone 12-cell/36-run protocol is **`BLOCKED`** for both runtime campaigns (all 24 cells `NOT RUN`, 0/12 standalone pilot cells, 0/36 target runs) by real HTTP 429 quota limits on both runtimes and the absence of a standalone campaign runner. A separate 12/12-cell Antigravity in-session pilot (`gemini-4-neon-medium`, 1 run/cell, human-approval wait `NOT AVAILABLE`) is `VERIFIED` separately in [`benchmark/results/c0-c3-antigravity-pilot.json`](../benchmark/results/c0-c3-antigravity-pilot.json) and is not a standalone campaign.

---

## 7. Deferred items (not implemented)

| Item | Reason |
|---|---|
| Pilot-first standalone C0–C3 live protocol campaigns (12 pilot cells → 36 runs per runtime campaign) | **`BLOCKED`** (cells `NOT RUN`, 0/12 standalone pilot cells, 0/36 target runs). Real HTTP 429 quota limits on both runtimes (Antigravity real workflow request `RESOURCE_EXHAUSTED` with zero usage; Claude Code weekly `usage_limit_reached`, reported reset `2026-12-17 07:00 Asia/Jakarta`) and no standalone campaign runner exists. A separate 12/12-cell Antigravity in-session pilot (1 run/cell) is `VERIFIED` separately; no fabricated standalone results. |
| Claude Code native reviewer evaluation and cross-runtime variance | Historical Antigravity reviewer evaluation is recorded as `PARTIALLY VERIFIED` (12 runs, 3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%) with offline second-pass adjudication `PARTIALLY VERIFIED` (single non-independent adjudicator; metrics/ground truth unchanged). Cross-runtime evaluation is `BLOCKED` (0 Claude Code / 12 Antigravity runs); no cross-runtime claim exists. Current-head reviewer prompts (stricter severity/simplicity calibration in `d3fcdbc`) have not been re-measured. |
| Native E2E at current head `d3fcdbc` | **`BLOCKED`** — Antigravity real `/ship-feature --mode lean` request returned HTTP 429 `RESOURCE_EXHAUSTED` (usage 0; light probe succeeded `OK.\n`, 4.124 s, 14,702 tokens); Claude Code probe returned HTTP 429 weekly `usage_limit_reached`. No current-head orchestration, approval gate, remaining eight roles, or Phases 2–4 evidence exists; historical isolated Phase 1A PM/Architect smoke on `8c2dae2` is `PARTIALLY VERIFIED`. |
| Kernel/network sandbox proof | Out of repository control; existing isolation limitations documented, not weakened or overclaimed. |
| Full protocol-specific grammar for every non-HTTP contract | Minimal deterministic classification covers confirmed cases; avoid heavyweight parser rewrite. |
| Reviewer duplicate-finding automation | Insufficient samples; preserve independence and evidence requirements. |
| Runtime token normalization across providers | Schemas differ; do not invent cross-runtime token comparisons. |
| Fixture body-size limits / product hardening | Outside Ship-Feature scope; would alter controlled benchmark task specs. |
| Marketplace logo/icon | Unrelated to correctness; existing validator warnings documented (Claude `ICON_MISSING` square PNG/JPEG icon; unknown `logo` field ignored; Antigravity generic icon notice). |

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

### 8.2 Committed hardening changes (`44bb97f`, `f5ae049`; on top of `77d7989`)

Modified tracked source/test files:

- `skills/ship-feature/scripts/context-pack.js` (SF-D15)
- `skills/ship-feature/scripts/workflow-check.js` (SF-D16)
- `skills/ship-feature/scripts/qa-isolate.js` (SF-D17–D21; `f5ae049` adjusts Windows `taskkill` ordering)
- `test/context-pack.test.js` (+1 test)
- `test/workflow.test.js` (+1 test)
- `test/qa-isolation.test.js` (+9 tests, extended existing `--env` assertion; all-platform process-tree test enabled in `f5ae049`)

Committed in `44bb97f` (benchmark/docs records included in the hardening commit):

- `README.md`
- `benchmark/README.md`, `benchmark/methodology.md`, `benchmark/evaluation/quality-rubric.md`
- `benchmark/results/baseline-results.json`, `benchmark/results/post-improvement-results.json` (schema v2 metadata, hardening verification, historical raw values preserved)
- `benchmark/results/comparison.csv` (one row per attempted run; 13 historical exploratory rows)
- `benchmark/results/benchmark-report.md`
- `benchmark/results/protocol-status.json`, `benchmark/results/run-schema.json`, `benchmark/results/runs/` (README + 13 per-run JSON files)
- `benchmark/reviewer-ground-truth/` (`cases/case-01-security-boundaries/snapshot.md`, `cases/case-02-correctness-and-regressions/snapshot.md`, `expected-findings.json`, `evaluation-status.json`, `check-dataset.js`)
- `docs/improvement-audit.md`, `docs/optimization-report.md`, `docs/runtime-reliability-report.md`, `docs/security-hardening-report.md`, `docs/reviewer-evaluation.md`

A separate documentation/evidence sync after `f5ae049` was committed as `8c2dae2` and passed CI #46; it updates the hardening CI #44/#45 and Windows CI verification evidence in these records and docs. The reviewer-evaluation/native-smoke/instrumentation work was then committed as `39311f2` and passed CI #47. `package.json` and dependency manifests are unchanged; no dependency or lockfile was added.

### 8.3 Windows QA hardening commit `4405056` (on top of `39311f2`, historical milestone)

Modified tracked files (SF-D22):

- `skills/ship-feature/scripts/qa-isolate.js` (hardened `cmd.exe` spawn, `encodeWindowsArg`, `resolveWindowsComspec`, exports)
- `test/qa-isolation.test.js` (+6 tests)

Plus documentation/evidence sync files (README, `docs/*`, `benchmark/*`) updated in the same commit. `package.json` and dependency manifests remain unchanged; no dependency or lockfile was added. CI run #48 (`49704907651`) passed 9/9 jobs.

### 8.4 historical baseline `d3fcdbc` (package `1.5.2`, on top of `2134af6`)

Files changed in `d3fcdbc` (20 files):

- `CHANGELOG.md` (new, documents `1.5.2`) and `README.md` release/installer guidance
- `docs/operations-guide.md` and `docs/reviewer-evaluation.md`
- `skills/ship-feature/references/agent-roles.md`, regenerated `agents/*.md` and `agents-claude/*.md` for backend-engineer, pm-architect, qa-engineer, quality-unslop-reviewer, researcher (stricter severity/simplicity calibration text)
- `skills/ship-feature/scripts/qa-isolate.js` (honest `disposable_workspace_isolation` boundary disclosure; no new sandbox claim)
- `benchmark/reviewer-ground-truth/expected-findings.json` (+11 lines of review calibration/finding notes; seeded finding IDs, labels, and raw run outputs unchanged)
- `test/install.test.js`, `test/manifests.test.js`, `test/qa-isolation.test.js` (installer file coverage, CHANGELOG version, package-name/source indicators, logo SVG/base64 checks, QA boundary disclosure test; suite reaches 157 tests)

`package.json` version remains `1.5.2`; dependency manifests unchanged. CI run #58 (`49760798894`) passed 9/9 jobs (Windows Node 24 job `153294937206`: 157/157, 0 skipped).

### 8.5 Current working tree (uncommitted on `d3fcdbc`)

Docs/evidence/test changes only; no product script or agent-prompt changes:

- Modified: `README.md`, `CHANGELOG.md` (version heading remains `## [1.5.2]`), `benchmark/README.md`, `benchmark/methodology.md`, `benchmark/native-smoke/README.md`, `benchmark/results/c0-c3-antigravity-pilot.json`, `benchmark/results/post-improvement-results.json`, `benchmark/results/protocol-status.json`, `benchmark/reviewer-ground-truth/check-dataset.js`, `benchmark/reviewer-ground-truth/evaluation-status.json`, `docs/improvement-audit.md`, `docs/operations-guide.md`, `docs/optimization-report.md`, `docs/reviewer-evaluation.md`, `docs/runtime-reliability-report.md`, `docs/security-hardening-report.md`, `test/reviewer-ground-truth.test.js`
- Untracked: `benchmark/reviewer-ground-truth/adjudication-second-pass.json`, `benchmark/reviewer-ground-truth/dataset-integrity-check.json`, `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/` (15 durable evidence files)

The checker and regression test validate second-pass adjudication coverage/classification/markers and `cross_runtime` `BLOCKED` status; no ground-truth metrics were changed. These working-tree edits are not committed or pushed.

---

## 9. Regression tests and validation evidence

### 9.1 Automated tests

| Tree | Tests | Pass | Fail | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| `b141525` archive | 118 | 117 | 0 | 1 | Windows-only platform test on macOS |
| `77d7989` committed | 122 | 121 | 0 | 1 | +4 historical tests and expanded QA test; CI #43 9/9 jobs |
| Hardening `44bb97f`/`f5ae049` | **133** | **132** | **0** | **1** | +11 tests since `77d7989`; local macOS Node 24.22.1; CI #44/#45 9/9 jobs; Windows CI #45 133/133 pass, 0 skipped |
| Documentation/evidence `8c2dae2` | **133** | **132** | **0** | **1** | No test change; CI #46 9/9 jobs; Windows CI #46 133/133 pass, 0 skipped |
| `39311f2` (historical) | **135** | **134** | **0** | **1** | +2 reviewer-ground-truth checker tests; local macOS Node 24.22.1; CI #47 9/9 jobs (`49668367716`) |
| Windows QA hardening `4405056` (historical) | **141** | **141** | **0** | **0** | +6 Windows QA hardening tests (SF-D22); local Windows Node 22.23.2 and Node 24.24.0; CI #48 9/9 jobs (`49704907651`) |
| 12-run reviewer campaign `2134af6` (historical) | **141** | **141** | **0** | **0** | 12 Antigravity reviewer runs (3/cell); CI #50 9/9 jobs (`49719501519`; Windows Node 24: 141/141, 0 skipped, no DEP0190) |
| historical baseline `d3fcdbc` (package `1.5.2`) | **157** | **151** | **0** | **6** | Local macOS Node v24.22.1: 6 Windows-only platform skips, duration 2480.559208 ms; test files: context-pack 8, install 18, manifests 11, modes-e2e 5, qa-isolation 34, reviewer-ground-truth 2, simplicity 8, skill 23, workflow 46. **CI #58** (`49760798894`) Windows Node 24 job `153294937206`: **157/157 pass, 0 skipped**, 9/9 jobs overall |
| Current working tree (uncommitted docs/evidence/test edits on `d3fcdbc`) | **157** | **151** | **0** | **6** | Same suite; extension of reviewer-ground-truth assertions/tamper rejections keeps test count at 157; re-verified after final edits (log [`local-macos-npm-test.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/local-macos-npm-test.out)) |

Current additions at hardening `f5ae049` (11 tests):

1. `every canonical agent heading resolves for single-profile extraction` — `test/context-pack.test.js` (SF-D15)
2. `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs` — `test/workflow.test.js` (SF-D16)
3–11. QA tests — `test/qa-isolation.test.js` (SF-D17–D21): marker creation/removal, marker required/unowned untouched, process-tree timeout (all platforms; Windows verified in CI #45), cleanup-refusal `BLOCKED`, fingerprint-failure `BLOCKED`, spawn-failure `BLOCKED`, log-write-failure `BLOCKED`, concurrent unique log allocation, CLI missing/invalid guards. Existing `--env` test extended to assert stderr redaction.

Hardening suite breakdown (historical `f5ae049`): `qa-isolation.test.js` 25 tests (24 pass, 1 skip locally on macOS; 25/25 pass on Windows CI #45); total 133 across 7 test files. Historical baseline `d3fcdbc` has 157 tests across 9 files, with `qa-isolation.test.js` at 34 tests and two additional test files (`modes-e2e.test.js`, `simplicity.test.js`, plus expanded manifest/install checks).

Additions at `39311f2` (2 tests, previously the uncommitted tree):

1. `reviewer ground-truth checker verifies the recorded native evaluation and recomputed metrics` — `test/reviewer-ground-truth.test.js`
2. `reviewer ground-truth checker rejects tampered metrics, adjudication, and severity counts` — `test/reviewer-ground-truth.test.js`

Windows QA hardening additions at `4405056` (6 tests, SF-D22):

1. `encodeWindowsArg quotes only when needed and escapes percent signs` — `test/qa-isolation.test.js`
2. `encodeWindowsArg round-trips nasty arguments through cmd.exe verbatim spawn` — `test/qa-isolation.test.js` (Windows only)
3. `resolveWindowsComspec fails closed when no space-free cmd.exe exists` — `test/qa-isolation.test.js` (Windows only)
4. `runIsolated spawns without shell:true and uses the hardened cmd.exe path for shell commands` — `test/qa-isolation.test.js`
5. `runIsolated passes nasty arguments intact through a spaced .cmd shim` — `test/qa-isolation.test.js` (Windows only)
6. `timeout terminates a .cmd shim process tree, including a background grandchild` — `test/qa-isolation.test.js` (Windows only)

Additional coverage present at historical baseline `d3fcdbc` / local working tree (suite total 157):

- Reproducible 62-case Windows argument corpus (`test/fixtures/windows-arg-corpus.json`), spaced `.cmd` shim direct `.exe` sentinel-injection test, and QA `disposable_workspace_isolation` boundary disclosure (`test/qa-isolation.test.js`, 34 tests total; Windows-only tests skipped on macOS, all passing on Windows Node 24 in CI #58).
- Documentation/evidence consistency, CHANGELOG version, package-name guard, and logo SVG/base64 checks (`test/manifests.test.js`, 11 tests); installer file coverage (`test/install.test.js`, 18 tests).
- Extended reviewer-ground-truth checker/test assertions for second-pass adjudication coverage/markers/taxonomy and `cross_runtime` `BLOCKED` counts/evidence, with 10 tamper-rejection checks inside the existing 2 tests (`test/reviewer-ground-truth.test.js`, 2 tests).

### 9.2 Commands and results (historical hardening tree `f5ae049`)

```text
npm test
  tests 133 | pass 132 | fail 0 | skipped 1   exit 0
  duration_ms 2329.48925
  log: /private/tmp/sf-postci-npm-test.log
  (1 skip = Windows-only npm shim test on macOS; Windows CI #45: 133/133 pass, 0 skipped)

node scripts/build-agents.js --check              exit 0  ("agent files are up to date")
  log: /private/tmp/sf-postci-agent-check.log
agy plugin validate --strict .                     exit 0  (Antigravity CLI 1.5.31; "Validation passed"; icon note only)
  log: /private/tmp/sf-postci-agy-validate.log
claude plugin validate .                           exit 0  (Claude Code 2.1.331; "Validation passed"; icon warning only)
  log: /private/tmp/sf-postci-claude-validate.log
node benchmark/reviewer-ground-truth/check-dataset.js  exit 0  (status VERIFIED; 2 cases, 12 expected findings, 5 known non-findings)
  log: /private/tmp/sf-postci-reviewer-ground-truth-check.log
```

`39311f2` tree (then uncommitted, macOS Node 24.22.1):

```text
npm test
  tests 135 | pass 134 | fail 0 | skipped 1   exit 0
  duration_ms 2331.435875
  log: /private/tmp/sf-final-npm-test.log
  (adds the reviewer-ground-truth checker regression test; committed as 39311f2, CI #47)

node benchmark/reviewer-ground-truth/check-dataset.js  exit 0
  status VERIFIED, evaluation_status PARTIALLY VERIFIED
  runs 12 | precision 0.818182 | recall 1 | severity_accuracy 0.680556 | within_one_level_severity 0.986111
```

Historical `4405056` tree (Windows Node 22.23.2 and Node 24.24.0):

```text
node --test
  tests 141 | pass 141 | fail 0 | skipped 0   exit 0   (both Node versions)
  (SF-D22 Windows QA hardening + docs sync; no DEP0190 under Node 24)
  logs: C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log, sf-win-node24-test.log

node scripts/build-agents.js --check              exit 0  ("agent files are up to date")
```

historical baseline `d3fcdbc` + local docs/evidence edits (macOS Node v24.22.1):

```text
npm test
  tests 157 | pass 151 | fail 0 | skipped 6   exit 0
  duration_ms 2480.559208
  (6 skips = Windows-only platform tests on macOS; CI #58 Windows Node 24: 157/157 pass, 0 skipped)
  log: benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/local-macos-npm-test.out

node scripts/build-agents.js --check              exit 0  ("agent files are up to date")
  log: benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/agent-check.out
agy plugin validate --strict .                     exit 0  (Antigravity CLI 1.5.32; passed; generic icon notice; 1 skill, 9 agents)
  log: benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/antigravity-plugin-validate.out
claude plugin validate .                           exit 0  (Claude Code 2.1.331; "Validation passed with warnings"; unknown marketplace logo field; ICON_MISSING)
  log: benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/claude-plugin-validate.out
node benchmark/reviewer-ground-truth/check-dataset.js  exit 0
  status VERIFIED, evaluation_status PARTIALLY VERIFIED
  runs 12 | adjudication PARTIALLY VERIFIED (8 FP topics / 16 occurrences valid_additional_finding; 7 severity IDs / 23 occurrences retain_expected_severity; levels_apart 2 = 1)
  cross_runtime BLOCKED (0 Claude Code / 12 Antigravity)
  log: benchmark/reviewer-ground-truth/dataset-integrity-check.json
```

CI evidence (GitHub Actions, 9/9 jobs each; Ubuntu/Windows/macOS 15 Intel × Node 18/22/24):

- Run #44, id `49587526720`, head `44bb97f8f22a55b9f704417700ee501a467bf714`, conclusion `success`, created `2026-12-15T16:18:47Z`, updated `2026-12-15T16:19:32Z`; `/private/tmp/sf-ci-44.json`, `/private/tmp/sf-ci-44-windows-node22.log`.
- Run #45, id `49587908435`, head `f5ae049046c7cd2e037832545ac0b8def2e9c31b`, conclusion `success`, created `2026-12-15T16:20:31Z`, updated `2026-12-15T16:21:10Z`; `/private/tmp/sf-ci-45.json`, `/private/tmp/sf-ci-45-windows-node22.log` (Windows Node 22: 133 tests, 133 pass, 0 fail, 0 skipped; process-tree test passed).
- Run #46, id `49652614449`, head `8c2dae2f1612534f810a1f509d4bdf7185549630`, conclusion `success`, 9/9 jobs; Windows Node 22: 133 tests, 133 pass, 0 fail, 0 skipped.
- Run #47, id `49668367716`, head `39311f29bd132ef95c3d0ef0b5ae45a837837c4f`, conclusion `success`, 9/9 jobs, created `2026-12-15T22:55:35Z`, updated `2026-12-15T22:56:30Z` (per-job test counts not retrieved; job conclusions all `success`).
- Run #48, id `49704907651`, head `4405056384c8b57815ef7134a8c4e27878de47ad`, conclusion `success`, 9/9 jobs (Node 18/22/24 × Ubuntu/Windows/macOS 15 Intel, all `success`), created `2026-12-16T02:50:14Z`, updated `2026-12-16T02:50:58Z` (per-job test counts not retrieved).
- Run #50, id `49719501519`, head `2134af671798c3c9d8deab65ac64d486d218f619`, conclusion `success`, 9/9 jobs; Windows Node 24: 141 tests, 141 pass, 0 fail, 0 skipped, no `DEP0190`.
- Run #58, id `49760798894`, head `d3fcdbc9843b272f4f283894d3837dfde4a4a5f3`, conclusion `success`, 9/9 jobs, created `2026-12-16T09:10:02Z`, updated `2026-12-16T09:10:51Z`; Windows Node 24 job `153294937206`: 157 tests, 157 pass, 0 fail, 0 skipped; metadata [`ci-run-58.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/ci-run-58.json).

Historical logs: `/private/tmp/sf-base-118-test.log`, `/private/tmp/sf-final-npm-test-now.log`.

### 9.3 CI status

- historical baseline `d3fcdbc` (package `1.5.2`): **CI run #58** (`49760798894`), conclusion `success`, 9/9 jobs, created `2026-12-16T09:10:02Z`, updated `2026-12-16T09:10:51Z`; Windows Node 24 job `153294937206`: 157 tests, 157 pass, 0 fail, 0 skipped. Current uncommitted docs/evidence/test edits were verified locally on macOS Node v24.22.1 (157 tests, 151 pass, 0 fail, 6 skipped, duration 2480.559208 ms); no new CI run exists for uncommitted edits.
- Hardening commits `44bb97f`/`f5ae049`: **CI runs #44** (`49587526720` on `44bb97f`) and **#45** (`49587908435` on `f5ae049`), both conclusion `success`, 9/9 jobs each (Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24), created `2026-12-15T16:18:47Z` / `2026-12-15T16:20:31Z`, updated `2026-12-15T16:19:32Z` / `2026-12-15T16:21:10Z`. Windows CI #45 ran 133/133 tests with 0 skipped including the QA process-tree test; macOS/Linux jobs retain the 1 Windows-only shim skip.
- Documentation/evidence `8c2dae2`: **CI run #46** (`49652614449`), conclusion `success`, 9/9 jobs; Windows CI #46 ran 133/133 tests with 0 skipped.
- Reviewer evaluation/native smoke/instrumentation `39311f2`: **CI run #47** (`49668367716`), conclusion `success`, 9/9 jobs, created `2026-12-15T22:55:35Z`, updated `2026-12-15T22:56:30Z`.
- Windows QA hardening `4405056` (historical milestone): **CI run #48** (`49704907651`), conclusion `success`, 9/9 jobs, created `2026-12-16T02:50:14Z`, updated `2026-12-16T02:50:58Z`.
- 12-run reviewer campaign & doc sync `2134af6` (historical milestone): **CI run #50** (`49719501519`), conclusion `success`, 9/9 jobs; Windows Node 24 ran 141/141 tests with 0 skipped and no `DEP0190`.
- Historical committed `77d7989`: **CI run #43**, id `49578083414`, conclusion `success`, 9/9 jobs, created `2026-12-15T15:36:20Z`, updated `2026-12-15T15:37:06Z`.
- Local execution: macOS Darwin 27.2.0 arm64, Node v24.22.1 (133/135-test historical runs; 157-test current baseline run with 6 Windows-only skips, duration 2480.559208 ms); Windows, Node v22.23.2 and v24.24.0 (141-test run at historical `4405056`). Current Windows evidence comes from CI #58 (157/157, 0 skipped). No native current-head E2E run exists: **`BLOCKED`** by real HTTP 429 quota limits on both runtimes (evidence [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json)).

---

## 10. Residual risks

1. **No standalone live protocol evidence:** both standalone 36-run campaigns are `BLOCKED` and all 24 protocol cells are `NOT RUN` (0/12 standalone pilot cells, 0/36 target runs per runtime); no standalone campaign runner exists; no completed same-runtime direct-vs-treatment pair; speed/token/quality/rework deltas `NOT AVAILABLE`. A separate Antigravity in-session pilot (12/12 cells, 1 run/cell, `gemini-4-neon-medium`; human-approval wait `NOT AVAILABLE`) is `VERIFIED` separately and provides no 3-run/cell variance estimate.
2. **Historical exploratory data only:** single samples, pre-hardening, legacy 0–10 scores; not a protocol campaign. All 13 exploratory attempts are excluded from the standalone target.
3. **Reviewer evaluation is partial and historical; current-head/current-runtime E2E is blocked:** twelve Antigravity CLI 1.5.31 runs on `8c2dae2`/`64df22d` (3 runs/cell) give precision 81.8%, recall 100%, exact severity 68.1%, within-one severity 98.6%, and zero missed expected findings, but cover only one runtime/model, main-agent variants, reconstructed prompts for runs 02/03, and one adjudicator. Offline second-pass adjudication (single non-independent adjudicator; `ground_truth_changed: false`, `metrics_changed: false`) is `PARTIALLY VERIFIED` (8 FP topics / 16 occurrences `valid_additional_finding`; 7 severity IDs / 23 occurrences `retain_expected_severity`; one `levels_apart 2`). historical baseline `d3fcdbc` adds stricter severity/simplicity calibration text to reviewer-related role prompts, so metrics have not been re-measured at current head. Cross-runtime evaluation (0 Claude Code / 12 Antigravity) and current-head full native E2E are **`BLOCKED`** by real HTTP 429 quota limits on both runtimes (Antigravity real `/ship-feature --mode lean` request `RESOURCE_EXHAUSTED`, usage 0; light probe succeeded; Claude Code weekly `usage_limit_reached`, reported reset `2026-12-17 07:00 Asia/Jakarta`). The historical isolated Phase 1A PM/Architect smoke on `8c2dae2` returned a valid contract but does not exercise the orchestrator, gate, implementation, review, or QA.
4. **Compact outputs are bytes, not tokens:** live token savings remain unmeasured.
5. **Lean contract terseness is guidance:** not a hard length limiter; monitor in live runs.
6. **API contract validation is deterministic/rule-based:** exotic protocols may need explicit fields/follow-up.
7. **QA isolation is not a kernel/network sandbox:** ownership markers are deletion-safety/provenance, not a hostile same-user boundary; POSIX process-tree is verified locally and in CI, and Windows path is `VERIFIED` on Windows CI #45/#46/#48/#50/#58 and locally at historical `4405056` (including a `.cmd` shim tree). Current `d3fcdbc` discloses `disposable_workspace_isolation` boundaries (`osFilesystemSandbox: false`, `networkIsolation: false`).
8. **Current-head deterministic verification vs native gap:** historical baseline `d3fcdbc` passed CI #58 (9/9 jobs; Windows Node 24: 157/157, 0 skipped) and local macOS Node v24.22.1 (157 tests: 151 pass, 0 fail, 6 Windows-only skipped; duration 2480.559208 ms), with official validators and dataset/adjudication integrity passing. Historical CI runs #44/#45/#46/#47/#48/#50 also passed 9/9 jobs each. However, current-head full native E2E, cross-runtime reviewer evaluation, and standalone benchmark campaigns are `BLOCKED`. No runtime enforcement claims are made for current head.
9. **Native runtime enforcement of read-only tools/MCP opt-out:** historical observations only; the historical Antigravity reviewer evaluation preserved the role text and read-only tool list but did not exercise platform tool-allowlist enforcement; current-head attempt returned HTTP 429 before orchestration. `inheritMcp: false` is validated in manifests/profiles but not runtime-observed.

---

## 11. Audit conclusion

The historical committed phase fixed SF-D01–SF-D14 with regression tests and deterministic optimizations, verified at `77d7989` by 122 tests and CI run #43 (9/9 jobs). Committed hardening `44bb97f`/`f5ae049` fixes SF-D15–SF-D21 across context-pack profile extraction, workflow-check CLI guards, and QA ownership/process-tree/finalization/log/CLI behavior, verified locally by 133 tests (132 pass, 0 fail, 1 Windows-only skip), by validators and dataset integrity checks, and by CI runs #44/#45 (9/9 jobs each; Windows CI #45 ran 133/133 tests with 0 skipped). The documentation/evidence commit `8c2dae2` passed CI #46 (9/9 jobs), the reviewer-evaluation/native-smoke commit `39311f2` passed CI #47 (9/9 jobs) with 135 tests run locally on macOS (134 pass, 1 Windows-only skip), the Windows QA hardening commit `4405056` (SF-D22) passed CI #48 (9/9 jobs, `49704907651`) with 141/141 Windows tests, and the 12-run reviewer campaign baseline `2134af6` passed CI #50 (`49719501519`, 9/9 jobs; Windows Node 24: 141/141, 0 skipped, no DEP0190). historical baseline `d3fcdbc` (package `1.5.2`) passed **CI #58** (`49760798894`, 9/9 jobs, created `2026-12-16T09:10:02Z`, updated `2026-12-16T09:10:51Z`; Windows Node 24 job `153294937206`: **157 tests, 157 pass, 0 fail, 0 skipped**) and local macOS Node v24.22.1 (**157 tests: 151 pass, 0 fail, 6 Windows-only skipped; duration 2480.559208 ms**), with `agent-check` exit 0, `claude plugin validate .` 2.1.331 exit 0 with documented warnings, `agy plugin validate --strict .` 1.5.32 exit 0 passed, and dataset/adjudication integrity `VERIFIED` (12 historical runs; adjudication coverage `PARTIALLY VERIFIED`; cross-runtime `BLOCKED` 0 Claude Code / 12 Antigravity). The uncommitted working tree on top of `d3fcdbc` is docs/evidence/test synchronization only and passes the same 157-test suite locally.

Mandatory safeguards (nine agents, three modes, single approval gate, two independent reviewers, mandatory QA, ownership checks, zero dependencies) remain intact. The honest completion boundary is empirical: the standalone pilot-first C0–C3 live benchmark campaigns and full native E2E at current head `d3fcdbc` are **`BLOCKED`** by real HTTP 429 quota limits on both runtimes (cells remain `NOT RUN`, 0/12 standalone pilots, 0/36 target runs; no standalone campaign runner exists); a separate Antigravity in-session pilot (12/12 cells, 1 run/cell, `gemini-4-neon-medium`; human-approval wait `NOT AVAILABLE`) is `VERIFIED` separately and is not counted as a standalone campaign. Historical native reviewer evaluation is `PARTIALLY VERIFIED` from twelve actual Antigravity CLI 1.5.31 runs on `8c2dae2`/`64df22d` (3 runs/cell; precision 81.8%, recall 100%, exact severity 68.1%, within-one severity 98.6%, zero missed expected findings), with offline second-pass adjudication `PARTIALLY VERIFIED` (single non-independent adjudicator; metrics and ground truth unchanged); it covers one runtime/model, main-agent role variants, reconstructed prompts for runs 02/03, and predates `d3fcdbc`'s stricter reviewer calibration text. Cross-runtime evaluation is `BLOCKED` (0 Claude Code runs). A historical isolated Phase 1A PM/Architect smoke on `8c2dae2` returned a validator-accepted 15-section contract, but it covers only the first agent and no approval, implementation, review, or QA. No claim of live speed, token, quality, or reviewer-accuracy superiority is supported yet.
