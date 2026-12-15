# Ship-Feature Improvement Audit

**Repository:** `mluthfiich/ship-feature`
**Baseline commit:** `b141525970a90764548beefc05498b8a316011f6`
**Branch:** `audit/benchmark-optimize` (uncommitted)
**Date:** 2026-12-15

This document records the Phase 0–3 technical audit: what was inspected, which defects were confirmed by code/tests, what changed, what was deliberately left alone, and how the changes were validated. Benchmark measurements and the Phase 5 quota limitations are in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md).

---

## 1. Scope and method

### 1.1 Initial baseline verification

- Verified `b141525` from a clean `git archive`:
  - `node --test`: **118 tests, 117 pass, 0 fail, 1 skipped** (Windows-only platform test on macOS).
  - `node scripts/build-agents.js --check`: PASS.
  - No benchmark infrastructure existed at baseline; the benchmark suite under `benchmark/` was created for this task.
- Created isolated branch `audit/benchmark-optimize` from `b141525` before making changes.
- Ran Phase 1 baseline A/B executions before production code edits; Phase 1 results are embedded in [`benchmark/results/baseline-results.json`](../benchmark/results/baseline-results.json).
- All changes remain uncommitted. Nothing was pushed, merged, released, or deployed.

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

### 1.3 Evidence standard

- A finding was called **confirmed** only after reproducing it in code and adding or identifying an automated test.
- Benchmark implementation defects in disposable fixtures are listed separately from Ship-Feature defects.
- Unverified ideas are under “Deferred; not implemented” rather than being presented as fixes.
- All test/CLI claims in this document were executed after the final source edits except where explicitly marked `NOT RUN`.

---

## 2. Baseline architecture and safeguards (preserved)

| Concern | Baseline behavior | Audit decision |
|---|---|---|
| Agents | Exactly nine roles, generated from one canonical `agent-roles.md` | Preserve all nine; no agents added/merged |
| Orchestration | Skill phases with deterministic CLI helpers; no DAG framework | Preserve; no framework added |
| Approval | Human approval gate bound to contract revision | Preserve unchanged |
| Reviewers | Two independent read-only reviewers on one snapshot | Preserve both; do not weaken |
| QA | Mandatory isolated disposable-copy run with before/after fingerprint | Preserve; strengthen workspace requirement |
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

The audit found no compelling evidence to add, remove, or merge a role. The only agent text change is terse-contract guidance for `pm-architect`, applied in the canonical role source and regenerated in both platform agent files. No tool permission, ownership rule, or review boundary changed.

### 2.2 Review quality audit

- Reviewer independence is preserved: both read the same `docs/review-snapshot.md`; neither writes code or sees the other's output.
- Distinct responsibilities remain: spec tracing/extra behavior vs quality/security/audit.
- Evidence/severity rules remain in the role text and checklists.
- Did not add reviewer de-duplication automation: one benchmark sample is too small to tune it safely, and imposing it risks suppressing independent findings.

---

## 3. Confirmed Ship-Feature defects and fixes

Defect IDs match the report (`SF-D01`–`SF-D14`).

### 3.1 Task graph validation (`workflow-check.js`)

**Before**

- Parsed task fields with `fields[kv[1].toLowerCase()] = kv[2].trim()`, so repeated fields silently overwrote earlier values.
- Alias keys (`dep`/`deps`, `path`/`paths`, `ac`/`acs`, `check`/`completion`) were treated as separate fields; `fields.deps || fields.dep` etc. masked collisions.
- Non-`key: value` segments were ignored rather than rejected.

**Confirmed impact:** ambiguous task definitions could reach implementation: a task could advertise two different `deps`, `paths`, `ac`, or `check` values and the parser would silently choose one order-dependent value.

**After**

- Added a canonical alias map and `seenFieldSources` duplicate tracker.
- Rejects duplicates with an explicit message, including alias collisions such as `dep` + `deps`.
- Rejects malformed segments.
- Keeps task ID canonicalization and existing scheduling/ownership validation untouched.

**Regression test:** `Task graph rejects duplicate fields, normalized alias collisions, and malformed segments`
(`test/workflow.test.js`).

**Severity:** High.

---

### 3.2 Context pack drops prerequisites / bypasses role filtering (`context-pack.js`)

**Before**

- `filterTaskGraphForRole` returned `sectionBody` immediately when `taskRows.length <= 1`, so a single-task graph bypassed role filtering.
- Only direct dependencies of the role's tasks were added (`for (const d of row.deps) keepIds.add(d)`); multi-level prerequisites were omitted.
- Unknown dependency IDs were silently dropped.
- `--mode`/contract `Mode` values were not validated.
- `compactWhitespace` normalized trailing spaces and repeated blank lines everywhere, including inside fenced code blocks.

**Confirmed impact:**

- A frontend context pack could receive a backend-only single task.
- A task that depended transitively on a prerequisite could be handed to an agent without all required tasks.
- A typo in a dependency silently removed a prerequisite.
- Typo modes changed behavior without an error.
- Code fences could be reformatted.

**After**

- Every non-empty Task graph is role-filtered.
- Transitive closure is computed with a queue, cycle guard, deterministic original order preservation, and `seenUnknown` diagnostics.
- Unknown dependencies fail closed with `taskId->dependencyId`.
- `mode` and inherited contract `Mode` must be `lean`, `standard`, or `full`.
- Fence-aware compaction preserves code fences byte-for-byte; whitespace outside fences is still compacted.
- `Mode: lean` inherited from Workflow State auto-enables compact output even without `--mode` or `--compact`; explicit `--no-compact` restores full output.

**Regression test:** `context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation`
(`test/context-pack.test.js`).

**Severity:** High for transitive/unknown/single-task defects; Medium for mode/fence defects.

---

### 3.3 API contract validation (`workflow-check.js`)

**Before**

- No-body detection searched the entire endpoint block for any mention of `204`, `205`, or `304`, so a valid `Success status: 200 OK` endpoint that merely mentioned `204` in notes could be treated as contradictory.
- `looksHttp` required an `HTTP` prefix or a `Method:` line; `Interface: REST` alone skipped HTTP method/route checks.
- `API status: NOT_APPLICABLE` detection did not recognize concrete `Interface:` lines for all non-HTTP protocols, and non-HTTP validation was overly coupled to HTTP assumptions.

**Confirmed impact:**

- False-positive rejection of valid HTTP contracts.
- False-negative acceptance of REST contracts missing HTTP route/method declarations.
- Ambiguous handling of valid WebSocket/IPC contracts and contradictory `NOT_APPLICABLE` declarations.

**After**

- No-body status is read from explicit `Success status`/`Status code`/response declaration, not arbitrary prose.
- Explicit protocol classification: HTTP/REST-style interfaces get HTTP validation; valid non-HTTP interfaces (WebSocket, IPC, etc.) follow non-HTTP field validation; concrete interface lines contradict `NOT_APPLICABLE`.
- Existing multi-endpoint, scheme, authentication, error, and path-parameter checks remain.

**Regression test:** `API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions`
(`test/workflow.test.js`).

**Severity:** High.

---

### 3.4 QA workspace fail-closed (`qa-isolate.js`)

**Before**

```js
const resolvedWorkspace = workspaceDir || process.cwd();
```

When `<workspaceDir>` was omitted, QA silently ran against the caller's current directory, contrary to the explicit-workspace requirement.

**After**

- Missing `<workspaceDir>` exits 1 with a usage error.
- Explicit workspace existence/directory validation remains.
- Disposable-copy isolation, `.git`/credential exclusion, symlink-escape blocking, environment allowlist, redaction, timeout, fingerprint, and cleanup behavior are unchanged.
- Added `--compact` for routine PASS output: concise JSON with status, exit code, duration, log path, artifact count, fingerprint match, and cleanup status.
- FAIL always prints the full JSON diagnostics (including stdout/stderr, isolation details, and log path), even with `--compact`.

**Regression coverage:** expanded `qa-isolate.js run fails closed on unknown flags, missing flag values, invalid workspace, ...` test (`test/qa-isolation.test.js`) with missing-workspace, compact PASS, and compact FAIL/full-diagnostics assertions.

**Severity:** High.

---

### 3.5 Artifact status parsing and compact diagnostics (`workflow-check.js`)

**Before**

- Artifact status extraction used the first whitespace-separated token without stripping punctuation; a row like `research-report NOT_APPLICABLE; (backend bugfix)` produced the wrong status token.
- `resume --compact` omitted `problems`; `timing --compact` only printed an `errors` field and could hide `invalidIntervals`/`duplicateAgents` diagnostics.

**After**

- Status tokens strip trailing `;,:.()` before validation.
- Compact `resume` includes `problems` when non-empty.
- Compact `timing` includes `status` plus `invalidIntervals`/`duplicateAgents` when non-empty.
- Failure diagnostics are never shortened away.

**Regression test:** `workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode`
(`test/workflow.test.js`).

**Severity:** Medium.

---

## 4. Performance/token-efficiency optimizations

These were implemented as deterministic overhead reductions without weakening safeguards.

### O1 — Single-call gate check (`workflow-check.js check`)

Previously the orchestrator needed four serial CLI invocations (`validate`, `revision`, `resume`, `schedule`). `check <workspaceDir> [--compact]` runs the same logic in one process and returns a combined decision payload.

Measured (9 runs each):

- 4 compact calls: 788 stdout bytes, 115.84 ms median.
- 4 full calls: 9,461 stdout bytes, 116.06 ms median.
- 1 `check . --compact`: 405 stdout bytes, 33.23 ms median.
- Reductions: **−48.60% bytes / −71.31% time** vs compact 4-call baseline; **−95.72% bytes** vs full 4-call baseline.

### O2 — Compact QA PASS output

- PASS bytes: 1,183 → 238 (−79.88%).
- FAIL remains full diagnostics: observed 1,187 bytes with stderr `BOOM_DIAG`.
- Baseline rejected `--compact` as an unknown option; the new flag is documented in help.

### O3 — Lean auto-compaction from Workflow State

- Inherited `Mode: lean` without flags: JSON 15,028 → 14,362 bytes (−666 B, −4.43%).
- Explicit `--compact`: identical 14,362 bytes and sha256 before/after.
- Explicit `--no-compact`: baseline 15,028 bytes restored exactly.
- Compaction still preserves sections 1, 13, acceptance criteria, safety constraints, and dependencies.

### O4 — Terse Lean contract guidance

Added a single instruction to the PM role: in Lean mode keep sections terse with one-line `NOT_APPLICABLE` reasons and concise bullets while preserving required API fields, ownership paths, dependencies, and testable ACs. Synced generated `pm-architect` agents for both platforms. This targets contract verbosity observed in the baseline runs (e.g. Antigravity B-baseline Bug Fixing produced an 18,286-byte Lean contract and took 410.8 s for Phase 1), but no live post-change contract-size distribution is available yet.

### O5 — Documentation sync

- Documented new commands/behavior in `SKILL.md`, `references/context-pack.md`, and `README.md`.
- Updated stale working-tree test counts (83/118 → 122 verified current tree), while keeping historical CI/Windows claims scoped to their original commits/runs.
- Added benchmark methodology, scenarios, rubric, results, and honest blocked-run disclosures.

### Cost disclosure

`SKILL.md` preload increased **15,490 → 15,685 bytes (+195 B, +1.26%)** for the new command and Lean guidance. This is recorded as a cost; it is not hidden or netted against unmeasured tokens.

---

## 5. Benchmark quality defects (not Ship-Feature code)

The blind evaluation exposed real defects in direct-A fixture implementations. They were not fixed in this repository because they are benchmark artifacts, not shipped source.

| Artifact | Defect | Evidence |
|---|---|---|
| Claude A Greenfield | `DELETE /api/bookmarks/%E0%A4%A` throws unhandled `URIError`; `POST /health` returns 404 instead of 405 | Blind scorer verified; score 6.80 |
| Claude A Bug Fixing | `items: null`/`discounts: null` accepted (200); overflow returns `{"total":null}`; sparse arrays accepted | Blind scorer verified; score 6.88 |
| Claude B-baseline Bug Fixing (partial) | Incomplete workflow: stopped after launching reviewers; no review findings or QA; fixture tests 5 pass/6 fail/1 hang for Claude partial, 9/9 for Antigravity partial | Baseline JSON; score 9.73 artifact-only |

These are reported in the benchmark report as quality evidence and caveats, not counted as repository regressions.

---

## 6. Deferred items (not implemented)

| Item | Reason |
|---|---|
| Completed Phase 5 live runs | Antigravity 429 quota; Claude Code weekly quota. No fabricating results. |
| Full-mode live validation | Same quota blocker. |
| CI matrix on this branch | Changes uncommitted/unpushed; no CI trigger. |
| Native E2E of improved Lean path | Quota blocked; historical native runs predate these changes. |
| Kernel/network sandbox proof | Out of repository control; existing isolation limitations documented, not weakened. |
| Full protocol-specific grammar for every non-HTTP contract | Minimal deterministic classification was enough for confirmed cases; avoid heavyweight parser rewrite. |
| Reviewer duplicate-finding automation | Insufficient samples; preserve independence and evidence requirements. |
| Runtime token/normalization layer | Provider schemas differ; do not invent cross-runtime token comparisons. |
| Fixture body-size limits / product hardening | Outside Ship-Feature scope and would alter benchmark task specs. |
| Marketplace logo | Unrelated to correctness; existing warning documented. |

---

## 7. Files changed

### 7.1 Modified tracked files

- `skills/ship-feature/scripts/workflow-check.js`
- `skills/ship-feature/scripts/context-pack.js`
- `skills/ship-feature/scripts/qa-isolate.js`
- `skills/ship-feature/SKILL.md`
- `skills/ship-feature/references/agent-roles.md`
- `skills/ship-feature/references/context-pack.md`
- `agents/pm-architect.md`
- `agents-claude/pm-architect.md`
- `test/workflow.test.js`
- `test/context-pack.test.js`
- `test/qa-isolation.test.js`
- `README.md`

### 7.2 Added files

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

No dependency or package manifest changed.

---

## 8. Regression tests and validation evidence

### 8.1 Automated tests

| Suite | Baseline `b141525` | Current tree |
|---|---:|---:|
| Tests | 118 | **122** |
| Pass | 117 | **121** |
| Fail | 0 | **0** |
| Skipped | 1 (Windows-only on macOS) | **1** (same) |

New tests (4) plus expanded QA assertions:

1. `Task graph rejects duplicate fields, normalized alias collisions, and malformed segments` — `test/workflow.test.js`
2. `API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions` — `test/workflow.test.js`
3. `workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode` — `test/workflow.test.js`
4. `context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation` — `test/context-pack.test.js`
5. Expanded `qa-isolate.js run fails closed on unknown flags, missing flag values, invalid workspace, ...` — `test/qa-isolation.test.js`

### 8.2 Commands and results

```text
node --test (git archive of b141525)
  tests 118 | pass 117 | fail 0 | skipped 1       exit 0

npm test (current working tree)
  tests 122 | pass 121 | fail 0 | skipped 1       exit 0
  duration_ms 1202.981583

node scripts/build-agents.js --check              exit 0  ("agent files are up to date")
agy plugin validate --strict .                     exit 0  ("Validation passed")
claude plugin validate .                           exit 0  ("Validation passed")
```

Logs: `/private/tmp/sf-base-118-test.log`, `/private/tmp/sf-final-npm-test-now.log`, `/private/tmp/sf-final-agy-validate-now.log`, `/private/tmp/sf-final-claude-validate-now.log`.

### 8.3 CI status

- CI for this uncommitted branch: **NOT RUN**.
- Historical CI in repo README: run #36 on `9cc4cc6`, 9/9 jobs (109 baseline tests). This is not evidence for the new working tree.
- Local execution: macOS Darwin 27.2.0 arm64, Node v24.22.1 only.

---

## 9. Residual risks

1. Live Phase 5 evidence is incomplete; no conclusion about final quality/speed/token superiority is warranted yet.
2. Compact outputs are bytes, not tokens; live token savings remain unmeasured.
3. Lean contract terseness is guidance, not a hard length limiter; monitor in live runs.
4. API contract validation remains a deterministic rule parser; exotic protocols may need explicit fields/follow-up.
5. QA isolation is not a kernel/network sandbox; documented limitation remains.
6. The branch is uncommitted; CI has not validated Node 18/22 or Windows/Linux on the new code.

## 10. Audit conclusion

Confirmed high-priority defects were fixed with regression tests, mandatory safeguards are intact, generated agents are synchronized, and all local repository tests and plugin validations pass. The deterministic optimizations are measured and reproducible. The honest completion boundary is Phase 5: live post-improvement runs remain blocked by provider quotas and must be completed before declaring the improved implementation superior.
