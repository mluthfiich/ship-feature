# Ship-Feature Runtime Reliability Report

**Repository:** `mluthfiich/ship-feature`
**Committed CI baseline:** `main` at `2134af671798c3c9d8deab65ac64d486d218f619` (CI #50, 9/9 jobs; historical milestones: `4405056` Windows QA hardening SF-D22 CI #48, `39311f2` CI #47, `8c2dae2` CI #46, `f5ae049` CI #45)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Date:** 2026-12-16
**Scope:** deterministic workflow state, CLI behavior, context-pack generation, QA isolation lifecycle, and recovery/error handling.
**Overall status:** deterministic behavior **VERIFIED locally on macOS Node 24.22.1 at hardening source `f5ae049` (133 tests) and on Windows Node 22.23.2/Node 24.24.0 at `4405056` (141 tests, 0 skipped)** and in **CI runs #44/#45/#46/#47/#48 (9/9 jobs each; Windows #45 ran 133/133 tests, 0 skipped)**; the Windows QA hardening (SF-D22: DEP0190 removal, hardened `cmd.exe` spawn, safe argument encoding) was committed as `4405056` and runs **141 tests locally on Windows** with **CI #48 VERIFIED (9/9 jobs)**; an isolated native Phase 1A PM/Architect smoke is **`PARTIALLY VERIFIED`** (one Antigravity run, valid 15-section contract); full native runtime E2E on the hardening tree **`NOT RUN`** (Claude Code blocked by a real 429 weekly limit; Antigravity quota available); Windows process-tree execution **`VERIFIED` on Windows CI runs #45/#46 and locally on Windows**.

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
- **Verification:** `timeout terminates the QA child process tree, including a background grandchild` runs on all platforms (timeout 1200 ms on Windows, 400 ms elsewhere); existing timeout and signal interruption tests pass. On Windows CI run #45 (Node 22), the process-tree test passed and the suite reported 133 tests, 133 pass, 0 fail, 0 skipped. The current working tree adds `timeout terminates a .cmd shim process tree, including a background grandchild`, which passed locally on Windows.
- **Status:** POSIX path `VERIFIED` locally and in CI; Windows path `VERIFIED` on Windows CI runs #45/#46 and locally on Windows (`4405056`, both direct-child and `.cmd` shim trees).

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
- **Verification:** `encodeWindowsArg quotes only when needed and escapes percent signs`, `encodeWindowsArg round-trips nasty arguments through cmd.exe verbatim spawn` (18 metacharacter/quote/backslash/percent cases), `resolveWindowsComspec fails closed when no space-free cmd.exe exists`, `runIsolated spawns without shell:true and uses the hardened cmd.exe path for shell commands` (spawn-option interception), `runIsolated passes nasty arguments intact through a spaced .cmd shim` (batch `%*` delivery), and `timeout terminates a .cmd shim process tree, including a background grandchild`. Full suite: 141/141 pass on Windows Node 22.23.2 and Node 24.24.0; no `DEP0190` under Node 24 (reproduced on the HEAD code with `npx node@24`, absent after the change).
- **Status:** `VERIFIED` locally on Windows (`4405056`) and in CI #48 (`49704907651`, 9/9 jobs). Encoder matrix (62 cases) validated before porting.

### Historical reliability fixes preserved from `77d7989` (SF-D01–SF-D14)

The committed target already included fail-closed task-graph parsing, API-protocol classification, context-pack role filtering/transitive dependency closure/fence-safe compaction, QA required workspace, artifact status punctuation tolerance, compact failure diagnostics, and single-call gate `check`. See [`docs/improvement-audit.md`](improvement-audit.md).

---

## 4. Verification evidence

### 4.1 Automated tests

| Check | Result | Log |
|---|---|---|
| `npm test` (hardening source `f5ae049`, macOS Node 24.22.1) | **PASS** — 133 tests, 132 pass, 0 fail, 1 skip (Windows-only platform test on macOS), duration 2329.48925 ms | `/private/tmp/sf-postci-npm-test.log` |
| `npm test` (`39311f2` tree, macOS Node 24.22.1) | **PASS** — 135 tests, 134 pass, 0 fail, 1 skip, duration 2331.435875 ms; adds the reviewer-ground-truth checker regression test | `/private/tmp/sf-final-npm-test.log` |
| `npm test` (`4405056` tree, Windows Node 22.23.2 and Node 24.24.0) | **PASS** — 141 tests, 141 pass, 0 fail, 0 skipped on both Node versions; no DEP0190 under Node 24 | `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log`, `sf-win-node24-test.log` |
| `test/qa-isolation.test.js` (`4405056`) | 31 tests — 31 pass, 0 skip on Windows; macOS/Linux skip the 5 Windows-only tests (not re-run locally) | included in above |
| `node scripts/build-agents.js --check` | **PASS** — agent files up to date | `/private/tmp/sf-postci-agent-check.log` |
| `agy plugin validate --strict .` | **PASS** — icon notice only | `/private/tmp/sf-postci-agy-validate.log` |
| `claude plugin validate .` | **PASS** — icon warning only | `/private/tmp/sf-postci-claude-validate.log` |
| `node benchmark/reviewer-ground-truth/check-dataset.js` | **PASS (`VERIFIED`)** — deterministic dataset/run-record integrity plus metric arithmetic recomputed from four recorded Antigravity runs; reviewer accuracy itself is `PARTIALLY VERIFIED` | `/private/tmp/sf-postci-reviewer-ground-truth-check.log` |

Test delta since `77d7989` (`122` committed tests): **+11 tests at `f5ae049`** — 1 context-pack all-nine-profile test, 1 workflow CLI fail-closed test, and 9 QA tests (ownership marker creation/removal/refusal, process-tree timeout, cleanup refusal `BLOCKED`, fingerprint failure `BLOCKED`, spawn failure `BLOCKED`, log-write failure `BLOCKED`, concurrent unique logs, CLI missing/invalid args). The `39311f2` tree adds 2 reviewer-ground-truth checker tests, for 135 total. The current working tree adds 6 Windows QA hardening tests (encoder basics, fail-closed ComSpec, cmd.exe round-trip, spawn-option interception, spaced `.cmd` shim arguments, `.cmd` shim tree-kill), for 141 total. The existing `--env` test now also asserts stderr redaction.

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
- **12-run reviewer campaign & CI #50 baseline (`2134af6`):** CI run #50, success, 9/9 jobs; Windows Node 24 ran 141/141 tests with 0 skipped and no `DEP0190`. The current working tree on top of `2134af6` passes 144/144 local tests on Windows Node 22.23.2 (adding the 62-case Windows argument corpus and doc consistency checks).
- **Windows process-tree path:** QA process-tree test and Windows-only npm shim test both pass on Windows CI runs #45 and #46 (Node 22: 133 tests, 133 pass, 0 fail, 0 skipped); `taskkill /pid <pid> /T /F` runs before direct `child.kill`. **Also executed locally on Windows at `4405056`** (141/141 pass, including the `.cmd` shim tree-kill test).
- **Linux path:** CI #44/#45/#46/#47/#48 Ubuntu jobs passed (133 tests at `f5ae049`/`8c2dae2`, 1 Windows-only shim skip; #47/#48 runs concluded success, per-job test counts not retrieved); not executed locally.
- **Native Phase 1A smoke (current role prompt):** **`PARTIALLY VERIFIED`** — one Antigravity CLI 1.5.31 / Gemini 4 Neon (High) run on a disposable brownfield fixture returned a 15-section lean contract with 8 ACs and a nine-agent routing plan; `validate task-contract` passed (`a0e0c9c3744f`, zero warnings), exit 0, 92.662735 s, 29,684 total tokens. It used a temporary main-agent variant and did not change tracked fixture files. It does not exercise the orchestrator, approval gate, remaining eight roles, or Phases 2–4. Evidence: [`benchmark/native-smoke/phase1a-20261216/`](../benchmark/native-smoke/phase1a-20261216/status.json).
- **Native runtime E2E on hardening tree:** **`NOT RUN`**. Claude Code is blocked by a real HTTP 429 `usage_limit_reached` weekly limit until `2026-12-17 07:00 Asia/Jakarta`; Antigravity quota is available. Historical native E2E runs predate hardening commits `44bb97f`/`f5ae049`. The twelve Antigravity reviewer runs (3 runs/cell) and the isolated Phase 1A smoke are not full workflow E2E.
- **Native reviewer evaluation:** **`PARTIALLY VERIFIED`** — twelve Antigravity CLI 1.5.31 runs (both reviewer roles × both cases × 3 runs/cell), precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one severity 98.6% (71/72), zero missed expected findings. Covers one runtime/model, main-agent role variants, and reconstructed prompts for runs 02/03. See [`docs/reviewer-evaluation.md`](reviewer-evaluation.md).

---

## 5. Reliability strengths and what is proven

- CLI argument and file failures are deterministic and fail closed with actionable stderr, no stack traces (current tree tests).
- Context-pack profile extraction covers all nine agents and all nine headings (current tree test).
- QA cleanup requires per-copy ownership proof before deletion; unowned prefix directories are left untouched (current tree test).
- QA timeout terminates the process group on POSIX including background grandchildren (current tree test).
- QA finalize returns structured `BLOCKED` on cleanup refusal, fingerprint failure, spawn failure, and log-write failure instead of rejecting/throwing (current tree tests).
- Concurrent QA runs do not overwrite each other's logs; log files are `0600` and exclusive (current tree test).
- Gate/state logic is exercised by a broad deterministic suite (133 tests at `f5ae049`, 135 at `39311f2`, 141 at `4405056` locally on Windows; 122 committed tests previously passed 9/9 CI jobs).
- Windows QA command execution never uses `shell:true`; arguments round-trip through a hardened `cmd.exe` without metacharacter injection or `%VAR%` expansion (SF-D22, tests at `4405056`).
- The reviewer-ground-truth checker recomputes precision, recall, false-positive rate, severity accuracy, overlap, evidence completeness, and actionability from all twelve raw Antigravity runs, and the regression test requires tampered metrics, finding IDs, and severity counts to fail.

---

## 6. Residual reliability risks and explicit limits

| Risk / limit | Status | Detail |
|---|---|---|
| Native runtime orchestration of current tree | `NOT RUN` (full E2E); Phase 1A smoke `PARTIALLY VERIFIED` | No full workflow E2E exists on the hardening commits. One isolated Antigravity PM/Architect run returned a valid contract; the orchestrator, approval gate, other agents, review, and QA were not exercised. Claude Code is blocked by a real 429 weekly limit; Antigravity quota is available. |
| Windows process-tree termination | `VERIFIED` on Windows CI #45/#46 and locally on Windows (`4405056`) | `taskkill /T /F` path passed on Windows CI and in local runs (direct child and `.cmd` shim tree); POSIX process-group behavior verified locally on macOS; Windows shim test is skipped on macOS. |
| Reviewer precision/recall | `PARTIALLY VERIFIED` | Twelve actual Antigravity runs (3 runs/cell): precision 81.8%, recall 100%, exact severity 68.1%, within-one 98.6%, missed 0. One runtime/model, main-agent variants, reconstructed prompts for runs 02/03, one adjudicator. |
| Escaped/new-session descendants | Known limitation | POSIX process-group kill covers the QA group; a descendant that deliberately starts a new session/process group or daemonizes is outside group cleanup. No kernel/cgroup sandbox is claimed. |
| Ownership marker threat model | Known limitation | Markers prevent accidental deletion of unrelated temp-prefix directories and prove copy provenance for normal operation. They are not a hostile same-user security boundary; a same-user process able to read/write the temp directory could create a plausible marker. Marker checks reject symlinks/non-regular/oversized/mismatched records. |
| Filesystem copy isolation | Known limitation | QA works in a disposable copy without `.git`, credential files/directories, with symlink-escape blocking, environment allowlist, secret redaction, logs outside copy, and before/after fingerprints. It is **not** a kernel/network sandbox; external side effects (shared DB, network) are not prevented unless host sandboxing is used. |
| Partial/interrupted recovery | Verified deterministically, native E2E not run | `resume` fails closed on `BLOCKED`/unknown statuses and stale artifacts; hardening-commit native recovery not run. |
| Atomic cleanup failures | Handled as `BLOCKED` | Cleanup failure/fingerprint failure/log-write failure now return structured `BLOCKED`; operator still needs to inspect preserved logs and temporary directories. |
| Temp evidence durability | Known limitation | Raw logs live in `/private/tmp`; repository JSON embeds measurements and paths but temp files are not durable repository artifacts. |

---

## 7. Status summary

| Area | Status | Evidence |
|---|---|---|
| Lifecycle invariants and fail-closed resume | `VERIFIED` (deterministic tests); historical native runs only | `test/workflow.test.js`, `77d7989` committed suite, historical E2E docs |
| CLI input/flag guards (SF-D16, SF-D21) | `VERIFIED` locally | Current 141-test Windows run; 135 at `39311f2`; 133 at `f5ae049` |
| Context-pack all-nine profiles (SF-D15) | `VERIFIED` locally | `test/context-pack.test.js` |
| QA ownership markers (SF-D17) | `VERIFIED` locally | `test/qa-isolation.test.js` |
| QA process-tree termination (SF-D18) | POSIX `VERIFIED` locally; Windows `VERIFIED` in CI #45/#46 and locally on Windows | `test/qa-isolation.test.js` |
| Windows hardened command execution, no `shell:true` (SF-D22) | `VERIFIED` locally on Windows (Node 22 and Node 24) and in CI #48 | `test/qa-isolation.test.js`; CI run #48 (`49704907651`), 9/9 |
| QA structured finalize/spawn/log failures (SF-D19) | `VERIFIED` locally | `test/qa-isolation.test.js` |
| QA unique exclusive logs (SF-D20) | `VERIFIED` locally | `test/qa-isolation.test.js` |
| Committed `4405056` (Windows QA hardening) CI | `VERIFIED` | GitHub Actions run #48 (`49704907651`), 9/9 |
| Committed `39311f2` CI | `VERIFIED` | GitHub Actions run #47 (`49668367716`), 9/9 |
| Reviewer ground-truth dataset/run arithmetic | `VERIFIED` | `check-dataset.js`; regression test |
| Native reviewer precision/recall | `PARTIALLY VERIFIED` | Twelve Antigravity runs (3 runs/cell); one runtime/model |
| Native Phase 1A PM/Architect smoke | `PARTIALLY VERIFIED` | One Antigravity run; valid 15-section contract, 8 ACs; main-agent variant |
| Native runtime E2E on hardening commits | `NOT RUN` | Full orchestrator/approval/implementation/review/QA path not run; Claude Code 429; Antigravity available |
| Kernel/network sandbox | `NOT AVAILABLE` / not claimed | Documented limitation |

---

## 8. Next reliability priorities

1. The Windows QA hardening is committed (`4405056`) and CI-verified (#48, 9/9 jobs), including the Windows-only shim, `taskkill /T /F`, and SF-D22 hardened-spawn paths on the CI matrix.
2. The isolated Phase 1A smoke is recorded; extend it to the orchestrator, approval gate, implementation, two-stage review, and QA in Antigravity while quota is available. Do not claim full native E2E for current edits until observed, and retry Claude Code after `2026-12-17 07:00 Asia/Jakarta`.
3. Run the same reviewer-case cells on Claude Code after its weekly limit resets and add a second adjudicator before treating precision/severity values as cross-runtime calibrated.
4. Keep structured `BLOCKED` fields in future QA changes; add tests whenever a new failure path is introduced.
5. Preserve the explicit non-claim that QA isolation is disposable-copy integrity, not a kernel/network sandbox.

---

## 9. Evidence index

- Current test log: `/private/tmp/sf-postci-npm-test.log` (133 tests at `f5ae049`); `39311f2` tree log `/private/tmp/sf-final-npm-test.log` (135 tests); `4405056` Windows logs `C:\Users\m.ichsanudin\AppData\Local\Temp\sf-win-node22-test.log` and `sf-win-node24-test.log` (141 tests, 0 skipped)
- Current agent check: `/private/tmp/sf-postci-agent-check.log`
- Current validators: `/private/tmp/sf-postci-agy-validate.log`, `/private/tmp/sf-postci-claude-validate.log`
- Reviewer dataset check: `/private/tmp/sf-postci-reviewer-ground-truth-check.log`; raw Antigravity runs: [`benchmark/reviewer-ground-truth/runs/`](../benchmark/reviewer-ground-truth/runs/)
- Native Phase 1A smoke: [`benchmark/native-smoke/phase1a-20261216/`](../benchmark/native-smoke/phase1a-20261216/status.json) (raw run, prompt, contract, validation, fixture)
- Current QA remeasurement: `/private/tmp/sf-current-qa-measurements.json`
- Repository records: [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json), [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md), [`docs/improvement-audit.md`](improvement-audit.md)
- Tests: [`test/workflow.test.js`](../test/workflow.test.js), [`test/context-pack.test.js`](../test/context-pack.test.js), [`test/qa-isolation.test.js`](../test/qa-isolation.test.js)
