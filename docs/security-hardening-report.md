# Ship-Feature Security Hardening Report

**Repository:** `mluthfiich/ship-feature`
**Baseline:** `main` at `8c2dae2f1612534f810a1f509d4bdf7185549630` (documentation/evidence sync; hardening source `f5ae049046c7cd2e037832545ac0b8def2e9c31b`; CI #46 passed on `8c2dae2`)
**Historical phase baseline:** `b141525970a90764548beefc05498b8a316011f6`
**Date:** 2026-12-16
**Scope:** security-relevant controls in Ship-Feature's orchestration scripts, agent boundaries, and QA isolation, plus security-relevant fixes in the current hardening.
**Overall status:** deterministic security controls and regressions **VERIFIED locally at hardening source `f5ae049` (133 tests) and in CI runs #44/#45/#46 (9/9 jobs each; Windows #45/#46 ran 133/133 tests, 0 skipped)**; the current working tree adds documentation and reviewer-dataset tests and runs **135 tests locally (134 pass, 1 Windows-only skip)** but is uncommitted; Windows process-tree path **`VERIFIED` on Windows CI #45/#46** (not executed locally on the macOS host); native E2E on the hardening tree **`NOT RUN`** (Claude Code blocked by a real 429 weekly limit; Antigravity quota available). This is an internal engineering review, **not** an external security audit or penetration test.

---

## 1. Assets, trust boundaries, and non-goals

### Assets

- Repository source and user files in the target workspace (must not be modified by reviewers or QA).
- Task contract and approval integrity (`docs/task-contract.md`; approval binds to contract revision over sections 1–14).
- Credentials, environment secrets, and `.env`-style files in the workspace or process environment.
- Runtime plugins/agent profiles (read-only agents must not write files or run shells).
- QA logs and fingerprints (must not leak secrets; must remain intact and attributable).

### Trust boundaries

| Boundary | Enforcement mechanism | What it does not guarantee |
|---|---|---|
| Read-only agents (PM, Researcher, UI/UX, SEO, both reviewers) | Platform tool allowlist (Claude Code `Read/Grep/Glob` + web tools where allowed; Antigravity `read_file`/`send_message`, `inheritMcp: false`, web search for Researcher/SEO only) | Platform honoring the tool list/MCP opt-out at runtime; web page content is data by instruction, not enforced block. |
| Orchestrator-only contract writes | Only orchestrator writes `docs/task-contract.md`; diff check confirms limited paths | Without Git, check is a file listing. |
| Backend/Frontend ownership | Contract paths + orchestrator diff/report check; violations set `BLOCKED` | In parallel batch, cross-path changes cannot be attributed from diff alone. |
| Review independence | Same `docs/review-snapshot.md` given to both reviewers; read-only; neither sees the other's output | Platform enforcement of read-only boundary. |
| QA workspace protection | Disposable copy outside repo, sensitive/git files excluded, symlink escapes blocked, allowlist env, redaction, before/after fingerprints, ownership markers, process-tree kill | Kernel/network sandbox, hostile same-user boundary, external side effects outside repo. |
| Deterministic validators | Fail-closed contract/section/AC/source/API/task-graph validation | Parser covers documented contract grammar, not arbitrary natural-language intent. |

### Non-goals / explicit non-claims

- No claim of kernel, VM, container, or network isolation. QA isolation is filesystem copy isolation plus verification.
- No claim that ownership markers defend against a hostile same-user attacker; they are deletion-safety/provenance checks.
- No penetration test, fuzzing campaign, dependency CVE scan, or external security review was performed. The repository has zero runtime dependencies.
- No claim that platform-enforced tool allowlists or `inheritMcp: false` were runtime-observed on hardening commits `44bb97f`/`f5ae049`; full native E2E is `NOT RUN`. The four Antigravity reviewer runs and the isolated Phase 1A smoke preserved the declared read-only tool lists but did not exercise platform allowlist enforcement. Historical observations predate these commits.
- Antigravity `commandExecutionPolicy: sandbox` runtime effect is not verified end to end.

---

## 2. Preserved security controls

| Control | Implementation | Verification |
|---|---|---|
| Mandatory human approval gate | Skill phases + `workflow-check.js` revision binding; `Approval: approved` without current revision token is invalid; contract changes invalidate approval. | Deterministic tests (`approval without a revision token is never treated as valid`, Phase 1 gate revalidation). |
| Two independent reviewers | Both reviewers mandatory in every mode; reviews cannot be `NOT_APPLICABLE`; reviewers receive same snapshot, read-only tools. | Tests (`reviews and QA cannot be skipped with NOT_APPLICABLE`), role/manifest tests pin tool lists. |
| Mandatory isolated QA | QA cannot be `NOT_APPLICABLE`; runs through `qa-isolate.js` disposable copy; before/after fingerprint. | Tests; historical native E2E runs. |
| Explicit QA workspace | Missing `<workspaceDir>` fails closed (SF-D09, SF-D21). | Tests in `test/qa-isolation.test.js`. |
| Sad path diagnostics | Compact mode shortens success output only; FAIL prints full JSON; compact `resume`/`timing` preserve error fields. | Tests. |
| Fail-closed contract/task/API validation | Duplicate task fields/aliases, malformed segments, missing explicit paths, API protocol/no-body/auth/error/schema checks, artifact hashes, terminal `DONE` checks. | Broad `test/workflow.test.js` suite. |
| No commit/push/merge/deploy | Skill instructions and role boundaries. | Skill tests / role profiles. |
| Zero dependencies | `package.json` has no dependencies; Node built-ins only. | Manifest/tests; unchanged. |

---

## 3. Current hardening changes and security effect (SF-D15–SF-D21)

Details and regression test names are in [`docs/runtime-reliability-report.md`](runtime-reliability-report.md) §3 and [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) §5.2.

| ID | Change | Security / reliability effect |
|---|---|---|
| **SF-D15** | Correct canonical heading for `quality-unslop-reviewer` in context-pack profile extraction. | Prevents wrong/missing profile context for the security/audit reviewer; all nine headings verified against `agent-roles.md`. |
| **SF-D16** | Fail-closed guards for `workflow-check.js` CLI inputs (`hash`, `revision`, `validate`, `timing`): not-found/not-file/read-error, artifact-kind allowlist, unknown flag and excess-arg rejection. | Prevents crash/stack-trace leakage and accidental use of wrong/missing files or flags; deterministic exit 1 errors. |
| **SF-D17** | Exclusive ownership markers (`.qa-*.owner.json`, `wx`, mode `0600`, random token, copyDir binding) required before `safeCleanup` deletes a QA copy; unowned temp-prefix directories untouched; marker validation rejects symlinks, non-regular/oversized files, bad JSON, and mismatched copyDir. | Deletion safety and provenance: prevents an unrelated directory that happens to match the QA temp prefix from being recursively deleted. **Not** a hostile same-user boundary. |
| **SF-D18** | POSIX detached process group + group signal/kill escalation (SIGTERM then SIGKILL after 2 s) and finalize reaping; Windows `taskkill /pid <pid> /T /F` before direct `child.kill` (`f5ae049`). | Limits orphaned QA child/grandchild processes after timeout or signal; prevents lingering processes from mutating state/logs after QA returns. POSIX `VERIFIED` locally and in CI; Windows `VERIFIED` on Windows CI #45 (Node 22 log; 133/133 pass, 0 skipped), not executed on local macOS host. |
| **SF-D19** | Structured `BLOCKED` results for artifact-snapshot failure, post-run fingerprint failure, cleanup refusal/failure, spawn failure, log-write failure; cleanup status and error fields surfaced. | Prevents hidden failure paths from silently reporting PASS or throwing unstructured exceptions; preserves fail-closed verdicts. |
| **SF-D20** | Exclusive unique QA log filenames `qa-run-<ms>-<12 hex>.log` created with `wx`, mode `0600`, up to 5 retries. | Prevents predictable same-millisecond log collision/overwrite between concurrent QA runs; restrictive permissions on log files; logs stay outside copy. |
| **SF-D21** | QA CLI guards: `fingerprint`/`prepare` require explicit workspace (no `process.cwd()` fallback), `verify` checks fingerprint files exist, `cleanup` requires `<copyDir>`. | Prevents accidental fingerprinting/preparing of the caller's current directory and uncaught file errors; keeps CLI fail-closed. |

Historical hardening committed at `77d7989` (SF-D01–SF-D14, O1–O5) already tightened task-graph/API validation, context-pack dependency/role filtering, QA workspace requirement, and compact diagnostics; no safeguards were weakened.

---

## 4. QA isolation and secret handling — what is actually enforced

Implementation: `skills/ship-feature/scripts/qa-isolate.js`.

1. **Disposable copy outside repository:** `prepareCopy` creates a unique directory under the OS temp base (`ship-feature-qa-*`), copies the workspace while excluding `.git` (including worktree files and nested repositories), credential files/directories (`.env*` with documented exceptions, `.ssh`, `.npmrc` with credentials, and similar patterns), and `node_modules` per option.
2. **Symlink safety:** symlinks that escape the copy are not created (tracked as `blockedSymlinks`); in-workspace symlinks are preserved confined. Tests cover both escaping and confined symlinks.
3. **Allowlisted environment:** child process receives a minimal allowlist (`HOME`, `LOGNAME`, `PATH`, `SHELL`, `TMPDIR`, `USER`, `LANG`, `TERM`, `SHIP_FEATURE_QA_ISOLATED`) instead of the parent's full environment. Explicit `--env NAME` opts in one named variable; its value is redacted from stdout, stderr, command text, and logs. Tests cover parent-secret non-inheritance and opt-in redaction.
4. **Logs outside copy:** log directory is created separately under the temp base (`ship-feature-qa-logs-*`) or specified `logDir`; logs are written after execution with redacted content and preserved after copy cleanup. Log files are `0600` exclusive (SF-D20).
5. **Fingerprints:** workspace fingerprint before and after QA excludes only the five orchestrator-managed files (`docs/task-contract.md`, `docs/research-report.md`, `docs/ui-ux-spec.md`, `docs/seo-spec.md`, `docs/review-snapshot.md`); product files anywhere else (including other `docs/` files) must not change. A mismatch or fingerprint error yields `BLOCKED`.
6. **Ownership markers and cleanup:** marker written exclusively before copy preparation; required and validated before recursive deletion; marker removed after copy deletion; refusal returns `BLOCKED`. If the copy was already absent and a valid marker exists, marker is removed; unowned matching directories are untouched.
7. **Process lifecycle:** timeout/signal kills the child tree (POSIX group; Windows `taskkill /T /F`), escalation after 2 s, reaping before cleanup.
8. **Limitation text:** each run result includes an explicit limitation note: disposable copy without `.git`/credential files, secret-free environment allowlist, symlink-escape blocking, before/after fingerprints; **not** a kernel/OS sandbox and does not isolate network unless combined with host sandboxing.

### Ownership marker trust boundary (important)

`ownershipMarkerPath` is `<tmp>/.<copyBasename>.owner.json`. The marker contains a random token and exact `copyDir`. Verification checks file type/size, JSON validity, version, token length, and exact `copyDir` binding. This is strong protection against accidental deletion of unrelated temp-prefix directories and supports provenance during normal runs. It is **not** an adversarial same-user control: a same-user process with access to the temp directory and knowledge of the copy path could potentially create a plausible marker; the repository does not claim otherwise. Tests assert refusal behavior for missing/mismatched markers and symlinks/oversized records.

---

## 5. Verification evidence

### 5.1 Current local checks

| Check | Result | Evidence |
|---|---|---|
| `npm test` (hardening source `f5ae049`, macOS Node 24.22.1) | **PASS** — 133 tests, 132 pass, 0 fail, 1 skip (Windows-only platform test on macOS) | `/private/tmp/sf-postci-npm-test.log` |
| `npm test` (current uncommitted tree after `8c2dae2`) | **PASS** — 135 tests, 134 pass, 0 fail, 1 skip | `/private/tmp/sf-final-npm-test.log` |
| QA isolation suite | 25 tests: 24 pass, 1 skip | `test/qa-isolation.test.js` |
| Agent generation sync | **PASS** | `/private/tmp/sf-postci-agent-check.log` |
| Antigravity strict plugin validation | **PASS** (icon note only; 9 agents; tests pin read-only tool lists and `inheritMcp: false`) | `/private/tmp/sf-postci-agy-validate.log` |
| Claude Code plugin validation | **PASS** (icon warning only) | `/private/tmp/sf-postci-claude-validate.log` |
| Reviewer ground-truth dataset/run integrity | **PASS (`VERIFIED`)** — deterministic marker/reference checks plus recomputed metric arithmetic from four recorded Antigravity runs; reviewer accuracy is `PARTIALLY VERIFIED` | `/private/tmp/sf-postci-reviewer-ground-truth-check.log` |
| Current-tree CI | **`NOT RUN`** (uncommitted) | — |
| Committed `8c2dae2` CI | **PASS** — run #46 (`49652614449`), 9/9 jobs | GitHub Actions |
| Windows local execution | **`NOT RUN`** — QA `taskkill` tree path and Windows shim test not executed locally; both passed on Windows CI #45/#46 | — |
| Native Phase 1A smoke (current role prompt) | **`PARTIALLY VERIFIED`** — one Antigravity PM/Architect run returned a valid 15-section contract; read-only fixture files unchanged. It did not exercise platform tool-allowlist enforcement, the orchestrator, gate, other agents, or Phases 2–4 | [`benchmark/native-smoke/phase1a-20261216/`](../benchmark/native-smoke/phase1a-20261216/status.json) |
| Native runtime E2E on hardening commits | **`NOT RUN`** — only the isolated Phase 1A smoke exists; full orchestrator/approval/implementation/review/QA path not run. Claude Code blocked by a real 429 weekly limit; Antigravity quota available | [`benchmark/native-smoke/`](../benchmark/native-smoke/README.md) |

### 5.2 Security-relevant regression tests (hardening and current tree)

- `qa-isolate.js run fails closed on unknown flags, missing flag values, invalid timeout, and missing workspace`
- `explicit --env opt-in passes one named variable and redacts its value from output and logs` (asserts stdout, stderr, and log redaction)
- `QA child gets an allowlist environment, not the parent secrets`
- `credential files and directories are excluded from the disposable copy`
- `git metadata is never copied, including worktree files and nested repositories`
- `escaping symlinks are blocked from disposable copy while in-workspace symlinks stay confined`
- `workspace tampering during QA is detected by fingerprint verification and sets BLOCKED`
- `prepareCopy creates an ownership marker and safeCleanup removes both copy and marker`
- `safeCleanup requires a matching ownership marker and leaves unowned prefix directories untouched`
- `safeCleanup refuses to delete paths outside the QA temp prefix`
- `timeout terminates the QA child process tree, including a background grandchild` (all platforms; Windows passed in CI #45/#46)
- `runIsolated returns structured BLOCKED when ownership-marker cleanup refusal occurs`
- `runIsolated returns structured BLOCKED when the post-run workspace fingerprint fails`
- `runIsolated returns structured BLOCKED when the QA command cannot be spawned`
- `runIsolated returns structured BLOCKED when writing the QA log fails`
- `concurrent QA runs allocate distinct log files even with a fixed clock`
- `qa-isolate.js CLI fails closed on missing or invalid fingerprint, verify, prepare, and cleanup arguments`
- `workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs`
- `every canonical agent heading resolves for single-profile extraction`
- `reviewer ground-truth checker verifies the recorded native evaluation and recomputed metrics` (current uncommitted tree)
- `reviewer ground-truth checker rejects tampered metrics, adjudication, and severity counts` (current uncommitted tree)

### 5.3 Historical evidence (pre-hardening)

- Committed `77d7989` had 122 tests and passed CI run #43 (9/9 matrix) including Windows.
- Historical native E2E observations (Claude Code / Antigravity) showed read-only agents using only read tools, QA cleanup/workspace fingerprint behavior, and reviewer parallel execution. These predate hardening commits `44bb97f`/`f5ae049` and the current uncommitted edits; they do not prove current-tree native behavior.
- The four Antigravity reviewer runs on 2026-12-16 are isolated reviewer-accuracy evidence, not a security assessment or full E2E; they did not exercise platform tool-allowlist enforcement.
- The isolated Phase 1A PM/Architect smoke on 2026-12-16 is native role-prompt evidence with a read-only tool list, not a security assessment; it did not exercise platform tool-allowlist enforcement, `inheritMcp: false`, approval, implementation, review, or QA.
- Historical blind quality evaluation and exploratory benchmark runs are documented separately; they are not security assessments.

---

## 6. Residual security risks and limitations

| Item | Status | Notes |
|---|---|---|
| Kernel/network isolation for QA | `NOT AVAILABLE` / not claimed | Disposable copy does not stop network calls or changes outside repo; host sandbox (`commandExecutionPolicy: sandbox`) runtime effect unverified. |
| Hostile same-user tampering with ownership markers | Known limitation | Marker checks are provenance/deletion-safety, not an adversarial security boundary. |
| Platform enforcement of read-only tool allowlists | Historical observations only; hardening commits `NOT RUN` natively | Tests pin manifests/profiles, not runtime enforcement; the Antigravity reviewer harness used the declared read-only tool list but did not prove platform enforcement; web content is data by instruction only. |
| `inheritMcp: false` runtime effect | `NOT RUN` / not observed on hardening commits | Historical 1.5.0 probe showed inherited MCP tools before the field was added; 1.5.31 accepted the field, but no full E2E exercised it. |
| Credential/secret pattern coverage | Pattern-based | Credential exclusions and secret redaction are pattern/allowlist-based; novel secret formats or secrets in unexpected files may not be caught. |
| Process cleanup on Windows | `NOT RUN` locally; `VERIFIED` on Windows CI #45/#46 | `taskkill /T /F` path passed on Windows CI; not executed locally on the macOS host. |
| Escaped daemon/new-session descendants | Known limitation | POSIX group kill does not cover descendants that detach into a new session/process group. |
| External/network side effects | Known limitation | QA copy isolation cannot prevent code from contacting network services or shared databases. |
| Penetration testing / fuzzing / CVE audit | `NOT RUN` | None performed; zero runtime dependencies limits supply-chain surface but no formal audit exists. |
| Current uncommitted tree CI | `NOT RUN` | CI run #46 covers `8c2dae2` only; local edits are documentation, reviewer records, and one test. |

---

## 7. Priorities

1. Commit/push under explicit authorization, then run the 9-job CI matrix on the current tree; Windows CI already passed the process-tree test on #45/#46.
2. Run a native hardening-commit E2E in Antigravity while quota is available to observe tool-allowlist and `inheritMcp: false` behavior; retry Claude Code after `2026-12-17 07:00 Asia/Jakarta`.
3. Consider adding a same-user threat-model note to user-facing docs if QA is ever expected to run in multi-tenant/shared temp environments; current documentation already states isolation is not a kernel sandbox.
4. Keep fail-closed `BLOCKED` behavior and redaction tests for every new QA/CLI failure path.
5. Do not add speculative security tooling or dependencies without a concrete requirement.

---

## 8. Status summary

| Control / Area | Status |
|---|---|
| Approval gate & revision binding | `VERIFIED` by deterministic tests |
| Two independent reviewers / mandatory QA invariants | `VERIFIED` by deterministic tests; full native E2E `NOT RUN`; reviewer accuracy `PARTIALLY VERIFIED`; Phase 1A smoke `PARTIALLY VERIFIED` |
| QA workspace/copy/symlink/credential/env/redaction/fingerprint controls | `VERIFIED` by local tests |
| Ownership markers (SF-D17) | `VERIFIED` by local tests; deletion-safety scope documented |
| Process-tree termination (SF-D18) | POSIX `VERIFIED` locally; Windows `VERIFIED` in CI #45/#46 |
| Structured BLOCKED finalization/spawn/log paths (SF-D19) | `VERIFIED` by local tests |
| Unique exclusive `0600` QA logs (SF-D20) | `VERIFIED` by local tests |
| CLI fail-closed guards (SF-D16, SF-D21) | `VERIFIED` by local tests |
| Committed CI runs #44/#45/#46 | `VERIFIED` 9/9 jobs each |
| Current-tree CI | `NOT RUN` (uncommitted) |
| Kernel/network sandbox | `NOT AVAILABLE` / not claimed |
| External security audit / penetration test | `NOT RUN` |

---

## 9. Evidence index

- Current tests: `/private/tmp/sf-postci-npm-test.log` (133 tests at `f5ae049`: 132 pass, 1 skip); current uncommitted tree log `/private/tmp/sf-final-npm-test.log` (135 tests: 134 pass, 1 skip)
- Validators: `/private/tmp/sf-postci-agent-check.log`, `/private/tmp/sf-postci-agy-validate.log`, `/private/tmp/sf-postci-claude-validate.log`
- Reviewer dataset integrity: `/private/tmp/sf-postci-reviewer-ground-truth-check.log`; raw runs: [`benchmark/reviewer-ground-truth/runs/`](../benchmark/reviewer-ground-truth/runs/)
- QA remeasurement: `/private/tmp/sf-current-qa-measurements.json`
- Current results record: [`benchmark/results/post-improvement-results.json`](../benchmark/results/post-improvement-results.json)
- Defect audit: [`docs/improvement-audit.md`](improvement-audit.md)
- Runtime reliability: [`docs/runtime-reliability-report.md`](runtime-reliability-report.md)
- Benchmark report: [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md)
- QA tests: [`test/qa-isolation.test.js`](../test/qa-isolation.test.js)
- Security checklist reference: [`skills/ship-feature/references/security-checklist.md`](../skills/ship-feature/references/security-checklist.md)
