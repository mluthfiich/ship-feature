# Ship-Feature Runtime Reliability Report

**Repository:** `mluthfiich/ship-feature`
**Committed CI baseline:** `main` at `d3fcdbc9843b272f4f283894d3837dfde4a4a5f3` (package `1.5.2`, CI #58, 9/9 jobs; Windows Node 24 job `153294937206`: 157/157 tests, 0 skipped; historical milestones: `2134af6` CI #50, `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Date:** 2026-12-16
**Scope:** deterministic workflow state, CLI behavior, context-pack generation, QA isolation lifecycle, and recovery/error handling.
**Overall status:** deterministic behavior **VERIFIED at current committed baseline `d3fcdbc` in CI #58 (`49760798894`, 9/9 jobs; Windows Node 24: 157/157 tests, 0 skipped) and locally on macOS Node v24.22.1 (157 tests: 151 pass, 0 fail, 6 Windows-only skipped; duration 2480.559208 ms)**; official validators at `d3fcdbc`: `claude plugin validate .` 2.1.331 exit 0 `Validation passed with warnings` (marketplace `logo` unknown field; `ICON_MISSING` square PNG/JPEG icon), `agy plugin validate --strict .` 1.5.32 exit 0 passed (generic icon notice; 1 skill, 9 agents). Historical verification: `f5ae049` (133 tests, CI #45), `39311f2` (135 tests, CI #47), `4405056` (SF-D22 Windows QA hardening; 141 tests locally on Windows, 0 skipped, no `DEP0190` under Node 24, CI #48), `2134af6` (141 tests, CI #50). The historical isolated Phase 1A PM/Architect smoke on `8c2dae2` is **`PARTIALLY VERIFIED`** (one Antigravity CLI 1.5.31 run, valid 15-section contract); full native runtime E2E at current head `d3fcdbc` is **`BLOCKED`** by real HTTP 429 quota limits on both runtimes (Antigravity real `/ship-feature --mode lean` request `RESOURCE_EXHAUSTED`, usage 0; light Antigravity probe succeeded; Claude Code weekly `usage_limit_reached`, reported reset `2026-12-17 07:00 Asia/Jakarta`); Windows process-tree execution **`VERIFIED` on Windows CI runs #45/#46/#48/#50/#58 and locally on Windows**.

---

## 1. Lifecycle status contract

Ship-Feature keeps its existing seven lifecycle statuses. They are **not renamed**. Report documents translate them as follows:

| Lifecycle status | Meaning in workflow state | Report status interpretation |
|---|---|---|
| `NOT_STARTED` | Agent/step has not begun. | `NOT RUN` |
| `IN_PROGRESS` | Agent/step launched but no verified completion. | `PARTIALLY VERIFIED` (work outstanding) |
| `COMPLETED` | Agent/step finished and its artifact/evidence validates. | `VERIFIED` only after validation; otherwise `PARTIALLY VERIFIED` |
| `BLOCKED` | A prerequisite, gate, validation, or external condition prevents progress. | `BLOCKED` |
| `NOT_APPLICABLE` | Step does not apply, with a recorded reason. Reviewers and QA can never be `NOT_APPLICABLE`. | Excluded with documented reason; not a runtime verdict |
| `FAILED` | Step ran and failed. | `FAILED` |
| `INTERRUPTED` | Step was interrupted before completion. | `PARTIALLY VERIFIED` (interrupted; recovery required) |

`INFERRED` and `NOT AVAILABLE` are reporting vocabulary only, never lifecycle states.

### 1.1 Preserved state invariants

- A file or artifact that does not exist is never treated as `COMPLETED`.
- Approval binds to the contract revision over sections 1–14; an approval without the current revision token is never valid; a contract change invalidates prior approval.
- `workflow-check.js resume` fails closed on unknown agent status, `BLOCKED`, or `FAILED` agents, missing/malformed artifacts, stale artifact hashes, duplicate/inconsistent state, and `BLOCKED_STALE_DONE` when `Phase: DONE` is recorded but required agents/artifacts/approval/consistency are invalid.
- `workflow-check.js schedule`/`timing` enforce dependency ordering, ownership conflicts, phase gates, ISO-8601 timezone validity, and overlap rules.
- Reviews and QA are mandatory; neither can be skipped via `NOT_APPLICABLE`.
- The skill never commits, pushes, merges, or deploys.

---

## 2. Runtime surfaces

| Surface | Files | Reliability role |
|---|---|---|
| Workflow gate/state CLI | `skills/ship-feature/scripts/workflow-check.js` | Parse/validate contract, compute revision, resume decisions, schedule waves, timing, single-call `check`. |
| Context-pack CLI | `skills/ship-feature/scripts/context-pack.js` | Role-scoped delegation briefs, profile extraction, Lean inherited compaction, transitive dependencies. |
| QA isolation CLI | `skills/ship-feature/scripts/qa-isolate.js` | Disposable copy, allowlisted environment, redaction, command execution, timeout/process cleanup, fingerprints, logs. |
| Native orchestration | Platform runtimes (Claude Code / Antigravity) | Launches sub-agents and manages concurrency; not implemented in this repository. |
| Installer/manifests | `scripts/install.js`, plugin manifests | Atomic project/global installation; unchanged by current hardening. |

---

## 3. Confirmed reliability findings fixed in committed hardening (SF-D15–SF-D21; `44bb97f`, `f5ae049`) and in `4405056` (SF-D22)

Detailed before/after evidence and test names are also in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) §5.2 and [`docs/improvement-audit.md`](improvement-audit.md).

### SF-D15 — Context-pack profile heading mismatch (Medium)

- **Failure:** `AGENT_HEADINGS['quality-unslop-reviewer']` was `"Quality, unslop, security, and audit reviewer"`, but `agent-roles.md` uses `"Quality, security, and audit reviewer"`. Single-profile extraction for that reviewer failed; its role context pack could not be built via the profile path.
- **Fix:** Corrected canonical heading in `context-pack.js`.
- **Verification:** `every canonical agent heading resolves for single-profile extraction` checks all nine headings against `agent-roles.md` and runs `profile --agent quality-unslop-reviewer --json` (exit 0, `ok: true`).
- **Status:** `VERIFIED` by local tests.

### SF-D16 — workflow-check CLI unprotected inputs/flags (Medium)

- **Failure:** `hash`, `revision`, `validate`, and `timing` could throw raw stack traces (`ENOENT`, `EISDIR`, JSON/parse errors) on missing, non-file, or unreadable inputs; unknown flags and extra positional arguments were not consistently rejected.
- **Fix:** `readCliTextFile` centralizes usage/not-found/not-file/read-error handling with exit 1; `validate` enforces artifact-kind allowlist (`research-report`, `ui-ux-spec`, `seo-spec`, `task-contract`), rejects unknown options and extra positional args; `timing` rejects unknown options and extra args; `revision` rejects extra args. Messages are clear and contain no stack traces.
- **Verification:** `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs` covers 11 invalid invocations and a valid revision call.
- **Status:** `VERIFIED` by local tests.

### SF-D17 — QA cleanup lacked ownership proof (High)

- **Failure:** `safeCleanup` verified only that the target was inside the temp base and its basename started with the QA copy prefix. A pre-existing, unrelated directory matching that prefix could be deleted without proof that this QA process created it.
- **Fix:** `prepareCopy` creates an exclusive ownership marker at `<tmp>/.<copyBasename>.owner.json` (`flag: 'wx'`, mode `0600`) containing version, random 16-byte token, `copyDir`, pid, and creation time. `safeCleanup` calls `verifyOwnershipMarker` and refuses cleanup unless the marker is a small regular file (not symlink), valid JSON, version 1, token length >= 16, and `copyDir` matches the target exactly. Marker is removed after successful copy removal; if marker exists for an already-removed copy it is cleaned only when valid. `prepareCopy` removes the copy if marker creation fails.
- **Verification:** tests cover marker creation/removal, refusal on missing/mismatched marker leaving unowned prefix directory untouched, and structured `BLOCKED` on cleanup refusal during `runIsolated`.
- **Status:** `VERIFIED` locally and in CI (#44/#45). This is deletion-safety/provenance, **not** a hostile same-user security boundary (see §6).

### SF-D18 — QA timeout/signal did not terminate descendants (High)

- **Failure:** timeout or `SIGINT`/`SIGTERM` killed only the direct child process. A background grandchild could continue after QA returned and cleanup ran.
- **Fix:** On POSIX, the child is spawned with `detached: true` to create a process group; `killTree` sends the signal to `-child.pid` with fallback to direct child, escalating to `SIGKILL` after 2 seconds via `killTimer`. During finalize, lingering group members are reaped with `SIGKILL`. On Windows, `killTree` invokes `taskkill /pid <pid> /T /F` before direct `child.kill` so descendants are killed before the parent disappears.
- **Verification:** `timeout terminates the QA child process tree, including a background grandchild` runs on all platforms (timeout 1200 ms on Windows, 400 ms elsewhere); existing timeout and signal interruption tests pass. On Windows CI run #45 (Node 22), the process-tree test passed and the suite reported 133 tests, 133 pass, 0 fail, 0 skipped. `timeout terminates a .cmd shim process tree, including a background grandchild` passed locally on Windows at `4405056`, and the full suite passed 157/157 on Windows Node 24 in CI #58 (`d3fcdbc`).
- **Status:** POSIX path `VERIFIED` locally and in CI; Windows path `VERIFIED` on Windows CI runs #45/#46/#48/#50/#58 and locally on Windows (`4405056`, both direct-child and `.cmd` shim trees).

### SF-D19 — QA finalization and failure paths could escape unstructured (High)

- **Failure:** artifact snapshot, fingerprint computation, cleanup, spawn, marker write, or log write errors during `runIsolated` could throw out of `finalize` or reject without consistent cleanup/diagnostics; a failure in one path could mask cleanup results.
- **Fix:** `finalize` wraps artifact snapshot, fingerprint, cleanup, and log write; failures are recorded in `artifactSnapshotError`, `fingerprintError`, `cleanupError`, or `logWriteError`, and result in status `BLOCKED` with `cleanedUp` and isolation details preserved. `prepareCopy`/log-allocation/spawn failures reject with `cleanedUp`/`cleanupError`. Safe cleanup is idempotent for already-removed copies.
- **Verification:** four dedicated tests cover cleanup refusal, post-run fingerprint failure, spawn failure, and log-write failure returning structured `BLOCKED` results; existing success/failure/timeout tests remain green.
- **Status:** `VERIFIED` by local tests.

### SF-D20 — QA log filename collision in same millisecond (Medium)

- **Failure:** `qa-run-${Date.now()}.log` could collide for concurrent QA runs started in the same millisecond, causing one run to overwrite another's log.
- **Fix:** `allocateLogFile` uses `qa-run-<ms>-<12 random hex>.log` opened exclusively with `wx` and mode `0600`, retrying up to 5 times on `EEXIST`.
- **Verification:** `concurrent QA runs allocate distinct log files even with a fixed clock`; log write errors become structured `BLOCKED` (SF-D19).
- **Status:** `VERIFIED` by local tests. Adds 13 bytes to JSON `logFile` path compared with historical `77d7989` measurements.

### SF-D21 — QA CLI missing argument/file guards (Medium)

- **Failure:** `fingerprint` and `prepare` defaulted to `process.cwd()` when the workspace argument was omitted; `verify` threw a stack trace when either fingerprint JSON file was missing; `cleanup` did not check for a missing `<copyDir>`.
- **Fix:** explicit workspace required for `fingerprint` and `prepare`; `verify` verifies both paths exist with clear error; `cleanup` requires `<copyDir>`; all return exit 1 with usage/error text.
- **Verification:** `qa-isolate.js CLI fails closed on missing or invalid fingerprint, verify, prepare, and cleanup arguments`.
- **Status:** `VERIFIED` by local tests.

### SF-D22 — Windows QA command execution used `shell:true` and naive quoting (High; committed at `4405056`)

- **Failure:** `runIsolated` spawned shell-required commands (`.cmd`/`.bat`, `npm`-style PATH shims) with node's `shell: true`, which concatenates arguments without escaping: it triggers `DEP0190` on Node ≥ 24, re-parses the joined command line (argument-boundary injection, metacharacter interpretation, `%VAR%` expansion), and relied on a quoting helper that corrupted embedded quotes and backslashes.
- **Fix:** explicit space-free `ComSpec /d /s /V:OFF /c "<command line>"` spawn with `windowsVerbatimArguments: true` and `shell: false`; every argument and the command itself are encoded by `encodeWindowsArg` (quote/backslash doubling, `""` for embedded quotes, `^%` outside quotes for literal percent signs); `resolveWindowsComspec` fails closed when no space-free `cmd.exe` exists instead of falling back to `shell:true`; on POSIX and for direct exe spawns `shell` stays `false`.
- **Verification:** `encodeWindowsArg quotes only when needed and escapes percent signs`, `encodeWindowsArg round-trips nasty arguments through cmd.exe verbatim spawn` (18 metacharacter/quote/backslash/percent cases), `resolveWindowsComspec fails closed when no space-free cmd.exe exists`, `runIsolated spawns without shell:true and uses the hardened cmd.exe path for shell commands` (spawn-option interception), `runIsolated passes nasty arguments intact through a spaced .cmd shim` (batch `%*` delivery), and `timeout terminates a .cmd shim process tree, including a background grandchild`. Full suite: 141/141 pass on Windows Node 22.23.2 and Node 24.24.0 at historical `4405056`; no `DEP0190` under Node 24 (reproduced on the pre-fix code with `npx node@24`, absent after the change). Current baseline `d3fcdbc` CI #58 Windows Node 24 job ran 157/157 tests, 0 skipped.
- **Status:** `VERIFIED` locally on Windows (`4405056`), in CI #48 (`49704907651`, 9/9 jobs), and on current baseline `d3fcdbc` via CI #58 (`49760798894`, 9/9 jobs). Encoder matrix (62 cases) validated before porting and pinned in `test/fixtures/windows-arg-corpus.json` (committed in `d3fcdbc`).

### Historical reliability fixes preserved from `77d7989` (SF-D01–SF-D14)

The committed target already included fail-closed task-graph parsing, API-protocol classification, context-pack role filtering/transitive dependency closure/fence-safe compaction, QA required workspace, artifact status punctuation tolerance, compact failure diagnostics, and single-call gate `check`. See [`docs/improvement-audit.md`](improvement-audit.md).

---

## 4. Verification evidence

### 4.1 Automated tests

| Check | Result | Log |
|---|---|---|
| `npm test` (current committed baseline `d3fcdbc` + local docs/evidence edits, macOS Node v24.22.1) | **PASS** — 157 tests, 151 pass, 0 fail, 6 skipped (Windows-only platform tests on macOS); duration 2480.559208 ms | [`local-macos-npm-test.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/local-macos-npm-test.out) |
| CI #58 (`d3fcdbc`, Windows Node 24 job `153294937206`) | **PASS** — 157 tests, 157 pass, 0 fail, 0 skipped | [`ci-run-58.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/ci-run-58.json) |
| `test/qa-isolation.test.js` (current tree) | 34 tests (including boundary disclosure test and Windows-only `.cmd` shim/tree-kill tests); all 157 tests passed on Windows Node 24 in CI #58, 0 skipped; local macOS skips the Windows-only tests (6 skipped across the suite) | `test/qa-isolation.test.js`, `local-macos-npm-test.out`, `ci-run-58.json` |
| `node scripts/build-agents.js --check` (current baseline) | **PASS** — `agent files are up to date`, exit 0 | [`agent-check.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/agent-check.out) |
| `agy plugin validate --strict .` (current baseline) | **PASS** — Antigravity CLI 1.5.32, exit 0 (generic icon notice only; 1 skill, 9 agents) | [`antigravity-plugin-validate.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/antigravity-plugin-validate.out) |
| `claude plugin validate .` (current baseline) | **PASS WITH WARNINGS** — Claude Code 2.1.331, exit 0 `Validation passed with warnings` (marketplace `logo` unknown field; `ICON_MISSING` square PNG/JPEG icon) | [`claude-plugin-validate.out`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/claude-plugin-validate.out) |
| `node benchmark/reviewer-ground-truth/check-dataset.js` (current baseline + local edits) | **PASS (`VERIFIED`)** — deterministic dataset/run-record integrity plus metric arithmetic recomputed from 12 historical Antigravity runs; adjudication coverage and `cross_runtime` blocker validated; reviewer accuracy and adjudication judgments remain `PARTIALLY VERIFIED` | [`dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json) |
| Historical hardening checks (`f5ae049`, `39311f2`, `4405056`) | **PASS** — `f5ae049`: 133 tests (132 pass, 1 skip, duration 2329.48925 ms); `39311f2`: 135 tests (134 pass, 1 skip, duration 2331.435875 ms); `4405056` Windows Node 22.23.2 / Node 24.24.0: 141/141, 0 skipped, no DEP0190 under Node 24 | Preserved historical temp logs (`/private/tmp/sf-postci-npm-test.log`, `/private/tmp/sf-final-npm-test.log`, Windows `sf-win-node22-test.log`/`sf-win-node24-test.log`) |

Test delta since `77d7989` (`122` committed tests): **+11 tests at `f5ae049`** — 1 context-pack all-nine-profile test, 1 workflow CLI fail-closed test, and 9 QA tests (ownership marker creation/removal/refusal, process-tree timeout, cleanup refusal `BLOCKED`, fingerprint failure `BLOCKED`, spawn failure `BLOCKED`, log-write failure `BLOCKED`, concurrent unique logs, CLI missing/invalid args). Historical `39311f2` adds 2 reviewer-ground-truth checker tests (135 total); `4405056` adds 6 Windows QA hardening tests (141 total); subsequent committed work through `d3fcdbc` brings the suite to **157 tests across 9 test files** (including the reproducible 62-case Windows argument corpus, spaced `.cmd` shim safeguards, QA boundary disclosure, manifest/logo/install regression checks, and extended adjudication/cross-runtime tamper-rejection tests). The existing `--env` test also asserts stderr redaction.

### 4.2 Smoke checks

- `workflow-check.js check /private/tmp/sf-agy-B-base-bugfix --compact` on the historical fixture exited 0 with a valid `WAIT_FOR_AGENT` decision, revision match, `PHASE_3`/`lean`, valid approval, waiting for both reviewers, plus elapsed-time `IN_PROGRESS` warnings. (`VERIFIED`, not a speed benchmark.)
- `context-pack.js build --role backend --contract /private/tmp/sf-agy-B-base-bugfix/docs/task-contract.md --json` emitted 15,008 stdout bytes on the current tree, matching the historical compact measurement. (`VERIFIED`, not a token measurement.)

### 4.3 QA remeasurement on current tree

Fresh fixture, 5 runs per variant, measured `2026-12-15T15:55:14.693Z` (source `/private/tmp/sf-current-qa-measurements.json`):

| Variant | Exit | Stdout bytes | Median time |
|---|---:|---:|---:|
| Full JSON | 0 | 1,196 | 97.509 ms |
| `--compact` PASS | 0 | 251 | 97.474 ms |
| `--compact` FAIL | 1 (`FAIL`) | 1,200 (full JSON diagnostics) | — |

Historical `77d7989` values remain 1,183 / 238 / 1,187 bytes; the +13 bytes is the unique log suffix from SF-D20. Current compact saves 945 bytes / 79.01% vs current full on PASS.

### 4.4 CI and platform scope

- **Committed `77d7989`:** GitHub Actions run #43, id `49578083414`, success, 9/9 jobs (Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24), created `2026-12-15T15:36:20Z`, updated `2026-12-15T15:37:06Z`.
- **Hardening commits `44bb97f` and `f5ae049`:** CI runs #44 (`49587526720` on `44bb97f`) and #45 (`49587908435` on `f5ae049`) each succeeded 9/9 jobs (Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24), created `2026-12-15T16:18:47Z` and `2026-12-15T16:20:31Z`. On `f5ae049`, Windows CI ran 133/133 tests with 0 skipped including the QA process-tree test (Node 22 log `/private/tmp/sf-ci-45-windows-node22.log`); macOS/Linux retain the Windows-only shim skip. Local macOS Darwin 27.2.0 arm64, Node v24.22.1: 133 tests (132 pass, 1 Windows-only skip).
- **Documentation/evidence commit `8c2dae2`:** CI run #46 (id `49652614449`), success, 9/9 jobs; the Windows job passed 133/133 tests with 0 skipped.
- **Reviewer-evaluation/native-smoke/instrumentation commit `39311f2`:** CI run #47 (id `49668367716`), success, 9/9 jobs (Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24), created `2026-12-15T22:55:35Z`, updated `2026-12-15T22:56:30Z`.
- **Windows QA hardening commit `4405056` (historical milestone):** CI run #48 (id `49704907651`), success, 9/9 jobs (Ubuntu, Windows, macOS 15 Intel × Node 18, 22, 24), created `2026-12-16T02:50:14Z`, updated `2026-12-16T02:50:58Z`.
- **Historical 12-run reviewer campaign & CI #50 baseline (`2134af6`):** CI run #50 (`49719501519`), success, 9/9 jobs; Windows Node 24 ran 141/141 tests with 0 skipped and no `DEP0190`.
- **Current committed baseline `d3fcdbc` (package `1.5.2`):** CI run #58 (`49760798894`), success, 9/9 jobs, created `2026-12-16T09:10:02Z`, updated `2026-12-16T09:10:51Z`; Windows Node 24 job `153294937206`: 157 tests, 157 pass, 0 fail, 0 skipped. Local macOS Node v24.22.1: 157 tests, 151 pass, 0 fail, 6 skipped (Windows-only platform tests), duration 2480.559208 ms. Official validators executed at `d3fcdbc`: `claude plugin validate .` 2.1.331 exit 0 `Validation passed with warnings`; `agy plugin validate --strict .` 1.5.32 exit 0 passed (1 skill, 9 agents); `agent-check` exit 0.
- **Windows process-tree path:** QA process-tree test and Windows-only npm shim test both pass on Windows CI runs #45 and #46 (Node 22: 133 tests, 133 pass, 0 fail, 0 skipped); `taskkill /pid <pid> /T /F` runs before direct `child.kill`. Also executed locally on Windows at historical `4405056` (141/141 pass, including the `.cmd` shim tree-kill test), and current baseline CI #58 Windows Node 24 passed 157/157 tests, 0 skipped.
- **Linux path:** CI #44/#45/#46/#47/#48/#50/#58 Ubuntu jobs passed (133 tests at `f5ae049`/`8c2dae2`, 1 Windows-only shim skip; #47/#48/#50 runs concluded success, per-job test counts not retrieved; #58 concluded success 9/9 jobs); not executed locally.
- **Historical isolated Phase 1A smoke (`8c2dae2`):** **`PARTIALLY VERIFIED`** — one Antigravity CLI 1.5.31 / Gemini 4 Neon (High) run on a disposable brownfield fixture returned a 15-section lean contract with 8 ACs and a nine-agent routing plan; `validate task-contract` passed (`a0e0c9c3744f`, zero warnings), exit 0, 92.662735 s, 29,684 total tokens. It used a temporary main-agent variant and did not change tracked fixture files. It does not exercise the orchestrator, approval gate, remaining eight roles, or Phases 2–4, and predates `d3fcdbc`. Evidence: [`benchmark/native-smoke/phase1a-20261216/`](../benchmark/native-smoke/phase1a-20261216/status.json).
- **Native runtime E2E at current head `d3fcdbc`:** **`BLOCKED`** — real Antigravity `/ship-feature --mode lean` request returned HTTP 429 `RESOURCE_EXHAUSTED`, usage 0, reset reported in 3h16m12s; `agy usage` Gemini weekly 0% reset `2026-12-16T14:39:59Z`, Claude/GPT weekly 0% reset `2026-12-16T17:05:38Z`; Claude Code probe returned HTTP 429 `usage_limit_reached` weekly, reported reset `2026-12-17 07:00 Asia/Jakarta`; light Antigravity probe succeeded (`OK.\n`, 4.124199 s, 14,702 total tokens: input 14,673; output 29; thinking 26); no orchestration, approval, implementation, review, or QA artifacts produced. Evidence: [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json).
- **Native reviewer evaluation (historical):** **`PARTIALLY VERIFIED`** — twelve Antigravity CLI 1.5.31 runs on `8c2dae2`/`64df22d` (both reviewer roles × both cases × 3 runs/cell), precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one severity 98.6% (71/72), zero missed expected findings. Covers one runtime/model, main-agent role variants, and reconstructed prompts for runs 02/03. Offline second-pass adjudication (single non-independent adjudicator; `ground_truth_changed: false`, `metrics_changed: false`) is `PARTIALLY VERIFIED`: 8 false-positive topics / 16 occurrences `valid_additional_finding`; 7 severity IDs / 23 occurrences `retain_expected_severity`; one `levels_apart 2` (`RGT-10` in `rgt-agy-20261216-c02-spec-02`). Cross-runtime evaluation and current-head re-runs are **`BLOCKED`** (0 Claude Code / 12 Antigravity runs); current head `d3fcdbc` adds stricter severity/simplicity calibration text to reviewer-related role prompts. See [`docs/reviewer-evaluation.md`](reviewer-evaluation.md).

---

## 5. Reliability strengths and what is proven

- CLI argument and file failures are deterministic and fail closed with actionable stderr, no stack traces (current tree tests).
- Context-pack profile extraction covers all nine agents and all nine headings (current tree test).
- QA cleanup requires per-copy ownership proof before deletion; unowned prefix directories are left untouched (current tree test).
- QA timeout terminates the process group on POSIX including background grandchildren (current tree test).
- QA finalize returns structured `BLOCKED` on cleanup refusal, fingerprint failure, spawn failure, and log-write failure instead of rejecting/throwing (current tree tests).
- Concurrent QA runs do not overwrite each other's logs; log files are `0600` and exclusive (current tree test).
- Gate/state logic is exercised by a broad deterministic suite (**157 tests across 9 files at current committed baseline `d3fcdbc`**, 157/157 on Windows Node 24 in CI #58, 151 pass / 6 Windows-only skipped locally on macOS Node v24.22.1; historical: 133 at `f5ae049`, 135 at `39311f2`, 141 at `4405056` locally on Windows, 122 at `77d7989`).
- Windows QA command execution never uses `shell:true`; arguments round-trip through a hardened `cmd.exe` without metacharacter injection or `%VAR%` expansion (SF-D22, tests at `4405056`; 62-case corpus pinned in `d3fcdbc`).
- The reviewer-ground-truth checker recomputes precision, recall, false-positive rate, severity accuracy, overlap, evidence completeness, and actionability from all twelve historical raw Antigravity runs, and validates second-pass adjudication coverage/classification/markers plus the `cross_runtime` `BLOCKED` status; the regression test requires tampered metrics, finding IDs, severity counts, adjudication fields, markers, and cross-runtime counts to fail.

---

## 6. Residual reliability risks and explicit limits

| Risk / limit | Status | Detail |
|---|---|---|
| Native runtime orchestration at current head `d3fcdbc` | **`BLOCKED`** (full E2E); historical Phase 1A smoke `PARTIALLY VERIFIED` | Real Antigravity `/ship-feature --mode lean` request returned HTTP 429 `RESOURCE_EXHAUSTED` (usage 0); light probe succeeded; Claude Code returned HTTP 429 weekly `usage_limit_reached`. No orchestration, approval gate, implementation, review, or QA artifacts exist at current head. Historical Phase 1A smoke on `8c2dae2` covers only one PM/Architect role. |
| Windows process-tree termination | `VERIFIED` on Windows CI #45/#46/#48/#50/#58 and locally on Windows (`4405056`) | `taskkill /T /F` path passed on Windows CI and in local runs (direct child and `.cmd` shim tree); CI #58 Windows Node 24 ran 157/157 tests, 0 skipped; POSIX process-group behavior verified locally on macOS; Windows-only tests are skipped on macOS (6 skips locally) and `taskkill` path not executed on the macOS host. |
| Reviewer precision/recall | `PARTIALLY VERIFIED` (historical) | Twelve actual Antigravity CLI 1.5.31 runs on `8c2dae2`/`64df22d` (3 runs/cell): precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%, missed 0. One runtime/model, main-agent variants, reconstructed prompts for runs 02/03, one adjudicator. Offline second-pass adjudication also `PARTIALLY VERIFIED` (single non-independent adjudicator; metrics and ground truth unchanged). Current-head prompts and Claude Code cross-runtime cells `BLOCKED` by HTTP 429. |
| Escaped/new-session descendants | Known limitation | POSIX process-group kill covers the QA group; a descendant that deliberately starts a new session/process group or daemonizes is outside group cleanup. No kernel/cgroup sandbox is claimed. |
| Ownership marker threat model | Known limitation | Markers prevent accidental deletion of unrelated temp-prefix directories and prove copy provenance for normal operation. They are not a hostile same-user security boundary; a same-user process able to read/write the temp directory could create a plausible marker. Marker checks reject symlinks/non-regular/oversized/mismatched records. |
| Filesystem copy isolation | Known limitation | QA works in a disposable copy without `.git`, credential files/directories, with symlink-escape blocking, environment allowlist, secret redaction, logs outside copy, and before/after fingerprints. It is **not** a kernel/network sandbox; external side effects (shared DB, network) are not prevented unless host sandboxing is used. |
| Partial/interrupted recovery | Verified deterministically, native recovery blocked | `resume` fails closed on `BLOCKED`/unknown statuses and stale artifacts; current-head native recovery is unexercised because the real workflow attempt was HTTP 429 `BLOCKED` before orchestration. |
| Atomic cleanup failures | Handled as `BLOCKED` | Cleanup failure/fingerprint failure/log-write failure now return structured `BLOCKED`; operator still needs to inspect preserved logs and temporary directories. |
| Temp evidence durability | Known limitation partially addressed | Current-head evidence (status, probes, quota, validators, CI #58, local test log, agent check) is stored durably under [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json); historical temp logs remain in `/private/tmp`/Windows temp and are not durable repository artifacts. Historical deterministic measurements remain reproducible from committed scripts, though exact old temp outputs are retained only where copied into repo records. |

---

## 7. Status summary

| Area | Status | Evidence |
|---|---|---|
| Lifecycle invariants and fail-closed resume | `VERIFIED` (deterministic tests); native current-head E2E `BLOCKED` | `test/workflow.test.js` (157-test suite in CI #58), historical E2E docs |
| CLI input/flag guards (SF-D16, SF-D21) | `VERIFIED` locally and in CI #58 | 157 tests (Windows Node 24 CI #58: 157/157, 0 skipped; local macOS: 151 pass, 6 Windows-only skipped); historical 141/135/133 runs |
| Context-pack all-nine profiles (SF-D15) | `VERIFIED` locally and in CI #58 | `test/context-pack.test.js` (8 tests) |
| QA ownership markers (SF-D17) | `VERIFIED` locally and in CI #58 | `test/qa-isolation.test.js` (34 tests) |
| QA process-tree termination (SF-D18) | POSIX `VERIFIED` locally and in CI; Windows `VERIFIED` in CI #45/#46/#48/#50/#58 and locally on Windows (`4405056`) | `test/qa-isolation.test.js` |
| Windows hardened command execution, no `shell:true` (SF-D22) | `VERIFIED` locally on Windows at `4405056` (Node 22 and Node 24), in CI #48, and on current baseline via CI #58 | `test/qa-isolation.test.js`; CI #48 (`49704907651`, 9/9); CI #58 (`49760798894`, 9/9; Windows Node 24: 157/157, 0 skipped) |
| QA structured finalize/spawn/log failures (SF-D19) | `VERIFIED` locally and in CI #58 | `test/qa-isolation.test.js` |
| QA unique exclusive logs (SF-D20) | `VERIFIED` locally and in CI #58 | `test/qa-isolation.test.js` |
| Current committed baseline `d3fcdbc` (package 1.5.2) | **`VERIFIED`** deterministic; current-head native E2E `BLOCKED` | CI #58 (`49760798894`), 9/9 jobs, Windows Node 24: 157/157, 0 skipped; local macOS Node v24.22.1 157 tests (151 pass, 0 fail, 6 skipped, duration 2480.559208 ms); `agent-check` exit 0; validators exit 0; [`live-e2e-head-d3fcdbc-20261216/`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json) |
| Historical committed CI: `4405056` / `39311f2` / `2134af6` / `8c2dae2` / `44bb97f` / `f5ae049` / `77d7989` | `VERIFIED` | CI #48 (`49704907651`) / #47 (`49668367716`) / #50 (`49719501519`) / #46 (`49652614449`) / #44 (`49587526720`) / #45 (`49587908435`) / #43 (`49578083414`), 9/9 jobs each |
| Reviewer ground-truth dataset/run arithmetic + adjudication/cross-runtime validation | `VERIFIED` | [`check-dataset.js`](../benchmark/reviewer-ground-truth/check-dataset.js), [`dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json); regression test |
| Native reviewer precision/recall | `PARTIALLY VERIFIED` (historical) | Twelve Antigravity CLI 1.5.31 runs (3 runs/cell); one runtime/model; offline second-pass adjudication `PARTIALLY VERIFIED`; cross-runtime `BLOCKED` (0 Claude Code / 12 Antigravity) |
| Historical Phase 1A PM/Architect smoke (`8c2dae2`) | `PARTIALLY VERIFIED` | One Antigravity CLI 1.5.31 run; valid 15-section contract, 8 ACs; main-agent variant; predates `d3fcdbc` |
| Native runtime E2E at current head `d3fcdbc` | **`BLOCKED`** | Real HTTP 429 quota limits on both runtimes (Antigravity `RESOURCE_EXHAUSTED`, usage 0; Claude Code weekly `usage_limit_reached`); light Antigravity probe succeeded; no orchestration artifacts |
| Kernel/network sandbox | `NOT AVAILABLE` / not claimed | Documented limitation |

---

## 8. Next reliability priorities

1. Current committed baseline `d3fcdbc` is deterministic-verified via CI #58 (9/9 jobs; Windows Node 24: 157/157, 0 skipped) and local macOS tests/validators. Keep CI #58 verification separate from historical `4405056` / CI #48.
2. Re-attempt current-head native E2E in Antigravity once quota resets (reported Gemini weekly reset `2026-12-16T14:39:59Z`; Claude/GPT weekly reset `2026-12-16T17:05:38Z`) and Claude Code after its reported weekly reset (`2026-12-17 07:00 Asia/Jakarta`). Do not claim current-head native E2E until the orchestrator, approval gate, implementation, two-stage review, and QA run; the current status is `BLOCKED`, not `NOT RUN`.
3. Run the same reviewer-case cells on Claude Code and on current-head reviewer prompts after quota resets; add a second adjudicator before treating precision/severity values as cross-runtime calibrated. Current cross-runtime evaluation is `BLOCKED` (0 Claude Code / 12 Antigravity historical runs).
4. Build a standalone pilot-first campaign runner (12 pilot cells → 36 runs per runtime) with human-approval wait accounted separately from active execution; the separate Antigravity in-session pilot (12/12 cells, 1 run/cell) is `VERIFIED` separately but is not a standalone 3-run/cell campaign, and standalone campaigns are `BLOCKED`.
5. Keep structured `BLOCKED` fields in future QA changes; add tests whenever a new failure path is introduced.
6. Preserve the explicit non-claim that QA isolation is disposable-copy integrity, not a kernel/network sandbox.

---

## 9. Evidence index

- Current durable evidence: [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json) — `status.json`, `ci-run-58.json`, `local-macos-npm-test.out` (157 tests: 151 pass, 0 fail, 6 skipped; duration 2480.559208 ms), `agent-check.out`, `claude-plugin-validate.out`, `antigravity-plugin-validate.out`, `claude-probe.out`, `agy-probe.out`, `agy-probe-prompt.txt`, `agy-usage.txt`, `agy-e2e.json`, `agy-e2e.err`, `prompt.txt`, `fixture-package.json`, `install.log`
- Current dataset/adjudication integrity: [`benchmark/reviewer-ground-truth/dataset-integrity-check.json`](../benchmark/reviewer-ground-truth/dataset-integrity-check.json), [`adjudication-second-pass.json`](../benchmark/reviewer-ground-truth/adjudication-second-pass.json), [`evaluation-status.json`](../benchmark/reviewer-ground-truth/evaluation-status.json); raw Antigravity runs: [`benchmark/reviewer-ground-truth/runs/`](../benchmark/reviewer-ground-truth/runs/)
- Historical Phase 1A smoke (`8c2dae2`): [`benchmark/native-smoke/phase1a-20261216/`](../benchmark/native-smoke/phase1a-20261216/status.json) (raw run, prompt, contract, validation, fixture)
- Historical hardening logs (preserved temp paths): `/private/tmp/sf-postci-npm-test.log` (133 tests at `f5ae049`); `/private/tmp/sf-final-npm-test.log` (135 tests at `39311f2`); Windows logs `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log`, `sf-win-node24-test.log` (141 tests, 0 skipped at `4405056`); `/private/tmp/sf-postci-agent-check.log`, `/private/tmp/sf-postci-agy-validate.log`, `/private/tmp/sf-postci-claude-validate.log`; `/private/tmp/sf-postci-reviewer-ground-truth-check.log`
- Historical QA remeasurement: `/private/tmp/sf-current-qa-measurements.json`
- Repository records: [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json), [`benchmark/results/protocol-status.json`](../benchmark/results/protocol-status.json), [`benchmark/results/c0-c3-antigravity-pilot.json`](../benchmark/results/c0-c3-antigravity-pilot.json), [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md), [`docs/improvement-audit.md`](improvement-audit.md), [`docs/reviewer-evaluation.md`](reviewer-evaluation.md)
- Tests: [`test/workflow.test.js`](../test/workflow.test.js), [`test/context-pack.test.js`](../test/context-pack.test.js), [`test/qa-isolation.test.js`](../test/qa-isolation.test.js), [`test/reviewer-ground-truth.test.js`](../test/reviewer-ground-truth.test.js), [`test/manifests.test.js`](../test/manifests.test.js)
