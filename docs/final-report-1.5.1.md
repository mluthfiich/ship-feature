# ship-feature 1.5.1 — Final Delivery Report

> **Historical report.** This document records the verification of code state `d5ee687` on 2026-12-15 and is preserved as historical evidence. It is **not** the current-state report. Later commits include hardening `44bb97f`/`f5ae049`, the documentation/evidence sync `8c2dae2`, the reviewer/native-smoke/benchmark commit `39311f2`, CI runs #44–#47, subsequent reviewer/benchmark evaluation, and uncommitted Windows QA hardening (SF-D22) in the current working tree. Its quota reset times, runtime versions, and `NOT RUN` claims describe that historical moment and must not be presented as current. See [`README.md`](../README.md), [`docs/improvement-audit.md`](improvement-audit.md), [`docs/reviewer-evaluation.md`](reviewer-evaluation.md), and [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) for current status.

**Repository:** `github.com/mluthfiich/ship-feature`  
**Baseline:** `d7c60bc` (v1.5.0)  
**Verified code HEAD:** `d5ee687` (pushed to `origin/main`)  
**Report date:** 2026-12-15  
**Verification hosts:** macOS, Claude Code 2.1.331, `agy` 1.5.30, Node 24.22.1

Allowed result statuses used below: `PASS`, `FAIL`, `BLOCKED`, `NOT RUN`, `SKIPPED`, `FLAKY`.

This file records the verification of code state `d5ee687`. The commit that adds this report is documentation-only.

---

## 1. Executive summary

**Final classification: `READY WITH LIMITATIONS`.**

The 1.5.1 hardening is implemented, tested, pushed, and verified end to end on Claude Code. All nine agent roles executed in one four-phase run; the sample feature reached `Phase: DONE` with 81/81 tests, a passing build, zero QA defects, and no product-file drift. The nine-agent architecture is unchanged.

Antigravity is verified structurally and for the first two Phase 1 agents (`pm-architect`, `researcher`). The rest of the Antigravity runtime path is **`NOT RUN`** because the account hit its individual quota. No Antigravity failure was observed; the missing evidence is external and documented.

| Area | Result |
|---|---|
| Nine-agent architecture preserved | `PASS` |
| Claude Code four-phase E2E | `PASS` |
| Antigravity Phase 1A–1B | `PASS` |
| Antigravity Phase 1C–1F and Phases 2–4 | `NOT RUN` / `BLOCKED` by quota |
| Automated tests | `PASS` — 67/67 |
| CI matrix | `PASS` — 9/9 jobs |
| QA isolation on Claude Code | `PASS` |
| Security review | `PASS` with one accepted Low limitation (SEC-1) |
| Package and installer validation | `PASS` |
| Merge / tag / release / deploy | **Not performed** |

---

## 2. Baseline findings

Baseline was `d7c60bc` on `main` with a clean tree, version 1.5.0, 49/49 tests, and nine agent files per platform. The audit found these gaps:

| ID | Baseline finding | Priority | Resolution in 1.5.1 |
|---|---|---|---|
| B-1 | Antigravity nine-agent runtime was unverified; tool names were structurally present but not exercised; `read_url_content` is unavailable, so full-page retrieval could not be configured | P0 | `search_web`-only fallback documented and exercised by Researcher; full-page checks marked `NOT RUN` |
| B-2 | Human approval was not bound to a deterministic contract revision | P0 | `workflow-check.js` computes a revision and invalidates approval when sections 1–14 change |
| B-3 | Specialist artifacts were accepted without structural validation or cross-specialist checks | P0 | Artifact validators, required sections, `NOT_APPLICABLE` rules, and consistency checks added |
| B-4 | QA isolation depended on instruction-only "disposable copy" discipline | P0 | `qa-isolate.js` adds copy isolation, symlink-escape blocking, logs, timeout handling, and fingerprints |
| B-5 | Read-only Antigravity agents inherited workspace MCP servers by default; QA had no sandbox policy | P0 | `inheritMcp: false` on read-only agents and QA; QA `commandExecutionPolicy: sandbox` |
| B-6 | Installer could write through a symlinked platform directory | P1 | Symlink escape rejected; regression test added |
| B-7 | README runtime evidence was partly from the six-agent 1.3.0 design; nine-agent Phases 2–4 were not rerun | P1 | Claude Code 1.5.1 Phase 1–4 run repeated and recorded; Antigravity gaps marked honestly |
| B-8 | Resume parsing failed on real bulleted agent rows; stale `NOT_STARTED` rows could remain under `DONE` | P1 | Parser fixed; nine recovery checkpoints tested; reconcile-before-`DONE` rule pinned |
| B-9 | macOS CI used `macos-latest` arm64 and repeatedly hit queue-capacity cancellations | P1 | Pinned to `macos-15-intel` |
| B-10 | SEO validator flagged a negated ranking disclaimer as a ranking promise | P1 | Negation-aware check added; contrast/positive promises still fail |

---

## 3. Final architecture

The nine-agent workflow is preserved. No tenth agent, no new orchestration framework, no database, no MCP server, and no new dependency were added.

**Flow:**

```text
Preflight
→ PM & Architect (pass 1)
→ Researcher / UI/UX / SEO (conditional, Phase 1B–1D)
→ PM & Architect (pass 2, contract revision)
→ Human Approval Gate
→ Backend + Frontend
→ Spec Compliance Reviewer + Quality/Security/Audit Reviewer (parallel)
→ QA Engineer
→ Final Report
```

**Agents:**

| Agent | Role | Write access | Native tool boundary |
|---|---|---|---|
| `pm-architect` | Contract and architecture | No | Claude: `Read, Grep, Glob`; Antigravity: `read_file, send_message` |
| `researcher` | Sourced research | No | Plus `WebSearch, WebFetch` / `search_web` |
| `ui-ux-designer` | UI/UX specification | No | Read-only; no implementation tools |
| `seo-specialist` | SEO specification | No | Plus `WebSearch, WebFetch` / `search_web` |
| `backend-engineer` | Backend implementation | Assigned paths | Read, write, shell |
| `frontend-engineer` | Frontend implementation | Assigned paths | Read, write, shell |
| `spec-compliance-reviewer` | Acceptance-criteria review | No | Read-only |
| `quality-unslop-reviewer` | Quality, security, audit | No | Read-only |
| `qa-engineer` | Independent QA | No source edits | Shell in disposable copy only |

**New deterministic helpers:**

- `skills/ship-feature/scripts/workflow-check.js` — contract revision, artifact validation, cross-specialist consistency, resume decisions.
- `skills/ship-feature/scripts/qa-isolate.js` — fingerprint, disposable copy, symlink-escape blocking, timeout/signal handling, log preservation, guarded cleanup, before/after verification.

**Permission reality:**

| Boundary | Enforcement |
|---|---|
| Read-only agents | Native tool allowlist on Claude Code; `tools` list plus `inheritMcp: false` on Antigravity |
| Web research | Native tools; web content treated as untrusted data |
| Workers | Edit/write/shell plus Phase 2 diff ownership check |
| QA | Disposable copy, symlink blocking, logs, fingerprint; Antigravity sandbox policy where supported |
| OS-level sandbox | **Not claimed** on Claude Code; Antigravity sandbox runtime effect **`NOT RUN`** |

---

## 4. Antigravity compatibility findings

Official documentation was checked on 2026-12-15 at `antigravity.google/docs`, including the plugin, SDK tools, subagent, permissions, and build-plugin pages.

| Tool / field | Official documentation | Runtime evidence | Result |
|---|---|---|---|
| `read_file` | Documented | Used by PM and Researcher | `PASS` |
| `search_web` | Documented | Used by Researcher | `PASS` |
| `send_message` | Documented | Used by PM and Researcher | `PASS` |
| `edit_file` | Documented | Not exercised | `PASS` structurally |
| `write_file` | Documented | Not exercised | `PASS` structurally |
| `run_command` | Documented | Not exercised | `PASS` structurally |
| `commandExecutionPolicy` | Documented | QA sandbox effect not observed | `PASS` structurally / runtime `NOT RUN` |
| `inheritMcp` | Documented | Runtime effect not observed | `PASS` structurally / runtime `NOT RUN` |
| `read_url_content` | Deprecated / unavailable | Not configured | `NOT RUN` |

Researcher and SEO use `search_web` only on Antigravity. They are instructed to use official-domain queries, label search-summary evidence, and mark checks requiring full-page HTML, headers, canonical tags, or JSON-LD inspection as `NOT RUN`.

**Antigravity runtime:**

| Step | Result | Evidence |
|---|---|---|
| Phase 1A — `pm-architect` pass 1 | `PASS` | 15-section draft contract returned natively |
| Phase 1B — `researcher` | `PASS` | 12-section report, official URLs, validator passed |
| Phase 1C — `ui-ux-designer` | `BLOCKED` | Account quota reached; artifact left `IN_PROGRESS` |
| Phase 1D — `seo-specialist` | `NOT RUN` | Dependent on the blocked phase |
| Phase 1E — `pm-architect` pass 2 | `NOT RUN` | Dependent on 1C/1D |
| Phase 1F — approval gate | `NOT RUN` | Dependent on 1E |
| Phases 2–4 | `NOT RUN` | Quota |
| Resume state recovery | `PASS` | Reinstall then resume returned `RUN_UI_UX` |
| Resume agent execution | `BLOCKED` | Quota still exhausted |
| Combined three-specialist E2E | `NOT RUN` | Only Researcher completed |

Quota reset windows recorded: **2026-12-16T14:39:59Z** for Gemini and **2026-12-16T17:05:38Z** for Claude/GPT.

---

## 5. Claude Code runtime findings

The four-phase run used the public product-page scenario and completed.

| Phase | Result | Evidence |
|---|---|---|
| Phase 1 — PM, specialists, PM pass 2 | `PASS` | All four artifacts validated; only `docs/` changed; stopped at `WAIT_FOR_HUMAN_APPROVAL` |
| Human approval | `PASS` | User approved `rev-5a23d337287b`; OQ1 default = no `SITE_NOINDEX`; OQ2–OQ10 defaults |
| Phase 2 — Backend + Frontend | `PASS` | Backend T1+T4 / T5+T6; Frontend T2+T3; ownership check passed |
| Phase 3 — dual review | `PASS` | Reviewers ran in parallel on one snapshot; 0 Critical/High/Medium |
| Phase 4 — QA | `PASS` | Disposable copy; 0 defects; 81/81 tests; build passed |
| Workflow state | `PASS` | `Phase: DONE`; `workflow-check.js resume .` returned `REPORT_DONE` |

**Phase 1 detail:**

- `pm-architect` pass 1: 155s, 10 tool uses.
- `researcher`: 138s, 27 tool uses.
- `ui-ux-designer`: revision 1 failed validation on HTML tag literals; revision 2 passed.
- `seo-specialist`: 157s, 10 tool uses; validated after the orchestrator reworded a disclaimer.
- `pm-architect` pass 2 wrote `rev-5a23d337287b`.
- Artifact digests: research `ea660385506c`, UI/UX `4e628e9e1df5`, SEO `148e287563fe`, contract `9901d9f94dc1`.
- Researcher and UI/UX overlapped from 18:32:51Z to 18:35:01Z.
- No `Bash`, `Write`, or `Edit` call appears in any read-only agent transcript.

**Phase 2 detail:**

- Backend and Frontend overlapped from 20:42:53Z to 20:58:13Z.
- 81/81 tests and the build passed after the review-fix round.
- Diff ownership check passed.

**Phase 3 detail:**

- Spec reviewer: 0 Critical/High/Medium, 5 Low.
- Quality/security/audit reviewer: 0 Critical/High/Medium, 9 Low.
- After deduplication there were 10 unique Low findings; 9 were closed, SEC-1 was accepted by the user.
- Six mutants were killed after the fix round (each produced 80/81, one failure).
- The fix round was verified by tests and mutants, not re-reviewed by a reviewer agent.

**Phase 4 detail:**

- QA ran 173s with 21 tool uses in a disposable copy.
- 0 defects; 81/81 tests; build passed; roughly 60 contract/UX/SEO acceptance criteria exercised over real HTTP.
- The process exited 1 only because the 5-hour account limit was reached after `Phase: DONE`; no final report was printed by that process. A subsequent resume returned `REPORT_DONE`.

---

## 6. Researcher validation

| Platform | Result | Evidence |
|---|---|---|
| Claude Code | `PASS` | 12-section report, 16 findings, source URLs and dates; 36 `WebFetch` and 8 `WebSearch` calls; no shell/write |
| Antigravity | `PASS` for search-based research | 12-section, 208-line report; `search_web` and `send_message`; official URLs; explicit `NOT RUN` limits; validator passed with digest `2a98a4ddf4cf` |
| Antigravity full-page retrieval | `NOT RUN` | `read_url_content` unavailable; no separate fetch tool configured |

The Researcher distinguished verified facts from assumptions, reported unavailable sources, and did not execute web content. No fabricated source was found.

---

## 7. UI/UX validation

| Check | Result | Evidence |
|---|---|---|
| Specification completeness | `PASS` | 14 sections, responsive layout, states, accessibility, contrast ratios |
| Read-only boundary | `PASS` | 8 `Read` + 2 `Glob`; no shell/write; no HTML/CSS implementation |
| Validator behavior | `PASS` | Revision 1 rejected for literal HTML tags; revision 2 passed |
| Antigravity runtime | `BLOCKED` | `ui-ux-designer` left `IN_PROGRESS` at quota |

The UI/UX agent inspected existing UI conventions, produced text wireframes and a specification, and left implementation to Frontend.

---

## 8. SEO validation

| Check | Result | Evidence |
|---|---|---|
| Specification completeness | `PASS` | 14 sections, 25 SEO acceptance criteria |
| Official-source research | `PASS` | 8 `WebFetch` calls against current official documentation |
| Fabrication guard | `PASS` | No invented search volume, difficulty, traffic, rankings, or competitor metrics |
| Ranking-claim language | `PASS` | Validator now ignores negated disclaimers but still rejects positive promises |
| Cross-specialist consistency | `PASS` | 17 heuristic flags reviewed; all were false positives |
| Antigravity runtime | `NOT RUN` | Phase 1D did not start |

The SEO spec passed after the orchestrator reworded a disclaimer line; the underlying validator bug was fixed in `630deb3` and pinned by tests.

---

## 9. Combined specialist E2E results

| Scenario | Result | Notes |
|---|---|---|
| Claude Code: all three specialists in one Phase 1 | `PASS` with partial overlap | Researcher and UI/UX overlapped; SEO ran after the UI/UX spec was valid; PM pass 2 consolidated all three |
| Claude Code: all three launched in one overlapping batch | `NOT RUN` | Not exercised as a single batch |
| Antigravity: all three specialists | `NOT RUN` | Only Researcher completed; UI/UX blocked; SEO not started |
| Cross-specialist consistency check | `PASS` | Manual review after heuristic flags; no route, data, or ownership conflict |
| AC-07 combined integration | `NOT RUN` | The required all-three combined E2E is still missing |

The Claude run demonstrates that the three specialists can feed one contract, but it is not presented as the missing combined-batch test.

---

## 10. QA isolation results

`qa-isolate.js` provides:

- Disposable copy without `.git`.
- Symlink-escape blocking; in-workspace symlinks remain confined.
- Preserved logs outside the copy.
- Timeout and signal handling.
- Guarded cleanup that refuses paths outside the QA temp prefix.
- Before/after workspace fingerprint with product-file hashing, git branch/HEAD/status, and symlink inspection.
- Fingerprint comparison that excludes the orchestrator's `docs/` bookkeeping.

**Claude Code QA run:**

- Result: `PASS`.
- 0 defects.
- 81/81 tests passed.
- Build passed.
- Roughly 60 acceptance criteria exercised over real HTTP.
- Copy cleaned up.
- Logs preserved in `/private/tmp/qa-logs-v151/`: `npm-test.log`, `npm-build.log`, `e2e.log`, `e2e2.log`, `cfg.log`, `esc.log`, `server.log`.
- Before/after fingerprints had 16 entries; only `docs/task-contract.md` differed, because the orchestrator rewrote it after the "before" snapshot. Git branch, HEAD, and status were identical; no escaping symlinks; no product drift.

**Fingerprint incident and fix:**

- At run time, `verify` exited 1 because the pre-fix script did not exclude `docs/`.
- Entry-by-entry comparison showed no product-file change.
- Commit `f79dba5` excludes orchestrator `docs/` from fingerprints and comparison, with regression tests.
- `verify` on the same two JSON files now exits 0.

**Limitation:** this is filesystem copy isolation plus verification, not a kernel/OS sandbox. Antigravity's `commandExecutionPolicy: sandbox` runtime effect is `NOT RUN`.

---

## 11. Workflow resume results

| Scenario | Result | Evidence |
|---|---|---|
| Claude Code: fresh session at the gate | `PASS` | Read `Phase: AWAITING_APPROVAL`; `resume .` returned `WAIT_FOR_HUMAN_APPROVAL` without re-running Phase 1 |
| Claude Code: interrupted after PM pass 1 | `PASS` | Resume returned `RUN_RESEARCHER`, skipping the completed PM step |
| Claude Code: completed workflow | `PASS` | `resume .` returned `REPORT_DONE` |
| Antigravity: state recovery | `PASS` | Reinstall with `--force`; resume returned `RUN_UI_UX` |
| Antigravity: resume execution | `BLOCKED` | Quota prevented the agent from running |
| Unit coverage | `PASS` | Nine recovery checkpoints, approval invalidation, bulleted rows, pipe-separated artifacts |
| Runtime coverage of every `INTERRUPTED` path | `NOT RUN` | Unit-tested, not all exercised in a live run |

Resume did not duplicate completed work in the observed runs.

---

## 12. Security audit

**Review result:** `PASS` with one accepted Low limitation.

| Finding group | Result | Detail |
|---|---|---|
| Critical / High / Medium | `PASS` — none | Both reviewers reported zero |
| Spec findings F-1…F-5 | `PASS` — closed | Escaping, boundary, tautology, dead code, stylesheet coverage |
| Quality/security/audit AUD-1…AUD-4 | `PASS` — closed | Falsy base URL, response error path, availability prototype keys, dead HEAD ternary |
| Test findings TST-1…TST-3 | `PASS` — closed | Boundary and order assertions strengthened |
| Unslop UNS-1 | `PASS` — closed | Comments no longer cite contract IDs unavailable to the code |
| SEC-1 | Accepted Low | CSP lacks `frame-ancestors` and `base-uri`; value fixed by contract A25; accepted by the user on 2026-12-15 as a documented limitation |

**Boundaries:**

- External research content is untrusted data. Research agents have no shell or write tool and did not execute fetched content.
- Read-only agents have no shell/write in their native allowlists; Claude transcripts confirm no such calls.
- Antigravity read-only agents and QA set `inheritMcp: false`.
- QA is isolated by copy, symlink blocking, and fingerprinting, not by a claimed OS sandbox.
- The installer rejects writes through symlinked platform directories.
- No secrets were sent to external services.

---

## 13. Metadata and documentation changes

| Item | Result | Detail |
|---|---|---|
| Version consistency | `PASS` | `package.json`, Claude plugin, Claude marketplace, Antigravity plugin all 1.5.1 |
| Agent count | `PASS` | Nine canonical agents on both platforms |
| Six-agent metadata | `PASS` | No stale six-agent metadata; historical 1.3.0 evidence is explicitly labeled |
| README | `PASS` | Verification table, 67 tests, CI evidence, Claude E2E, Antigravity partial status, known limitations |
| Skill and role profiles | `PASS` | Native allowlists, `inheritMcp: false`, QA sandbox policy, untrusted-content rules, `search_web` fallback |
| Generated files | `PASS` | `node scripts/build-agents.js --check` reports up to date |
| Acceptance-criteria traceability | `PASS` | Contract revision `rev-5a23d337287b`; artifact validators and cross-specialist checks |

`SKILL.md` is 159 lines; the canonical role profile is 183 lines. The skill still describes one gate and four phases.

---

## 14. Test results

| Command / check | Result | Detail |
|---|---|---|
| `npm test` | `PASS` | 67 tests, 67 pass, 0 fail |
| `node scripts/build-agents.js --check` | `PASS` | Generated agent files up to date |
| `claude plugin validate .` | `PASS` | 9 agents + skill; only warning is the missing icon |
| `agy plugin validate --strict .` | `PASS` | 9 agents; only note is the missing logo |
| `npm pack --dry-run` | `PASS` | 30 files |
| Fresh temp install | `PASS` | 9 Claude agents, 9 Antigravity agents, both skills |
| Sample app test suite | `PASS` | 81/81 |
| Sample app build | `PASS` | `node -c` on server, products, views, app |
| QA isolation suite | `PASS` | Success, failure, timeout, signal, symlink escape, spaces/Windows paths, tampering, cleanup, docs exclusion |

Regression coverage includes: nine-agent count, generator consistency, Claude frontmatter, Antigravity frontmatter, Researcher/SEO permissions, UI/UX restrictions, installer agent count, metadata accuracy, conditional specialist execution, cross-specialist consistency, approval invalidation, resume, QA isolation, symlink handling, failure recovery, and existing six-agent behavior.

---

## 15. CI matrix results

| Run | Commit | Result | Jobs |
|---|---|---|---|
| `49410905492` | `d5ee687` (HEAD) | `PASS` | 9/9 success |
| `49392624758` | `f79dba5` | `PASS` | 9/9 success |

Matrix: Ubuntu, Windows, and macOS 15 Intel × Node 18, 22, 24.

The macOS jobs were moved from `macos-latest` arm64 to `macos-15-intel` in `a674d25` after repeated arm64 capacity cancellations hit the 15-minute queue limit.

---

## 16. Performance and complexity improvements

| Area | Result | Detail |
|---|---|---|
| Dependencies | `PASS` | No new dependency |
| Agent count | `PASS` | Still nine; no tenth role |
| Runtime overhead | `PASS` | Deterministic checks are local Node scripts; no service or database |
| Parallelism | `PASS` | Claude Code workers and reviewers overlapped; Antigravity parallelism `NOT RUN` |
| Skill size | `PASS` | `SKILL.md` reduced from 174 to 159 lines |
| Code size | Trade-off | 35 files, +1847/−180 versus baseline; most growth is validation, isolation, and tests |
| Complexity | Trade-off | Two zero-dependency helpers replace ad hoc manual checks; they add code but reduce ambiguous orchestration |

No speculative abstraction, duplicate source of truth, or unnecessary infrastructure was added.

---

## 17. Files changed

`git diff --shortstat d7c60bc..d5ee687`:

```text
35 files changed, 1847 insertions(+), 180 deletions(-)
```

| Group | Files |
|---|---|
| Manifests and version | `.antigravity-plugin/plugin.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `package.json` |
| CI | `.github/workflows/ci.yml` |
| Documentation | `README.md` |
| Agent files | 9 under `agents/`, 9 under `agents-claude/` |
| Canonical skill and roles | `skills/ship-feature/SKILL.md`, `skills/ship-feature/references/agent-roles.md` |
| Deterministic helpers | `skills/ship-feature/scripts/workflow-check.js`, `skills/ship-feature/scripts/qa-isolate.js` |
| Generator and installer | `scripts/build-agents.js`, `scripts/install.js` |
| Tests | `test/install.test.js`, `test/manifests.test.js`, `test/qa-isolation.test.js`, `test/skill.test.js`, `test/workflow.test.js` |

**Commits pushed:** `df2cb00`, `aa7a2a3`, `630deb3`, `173f859`, `a674d25`, `e129831`, `f79dba5`, `d5ee687`.

**No merge, tag, release, or deployment was performed.**

---

## 18. Remaining issues

| ID | Issue | Severity | Status |
|---|---|---|---|
| R-1 | Antigravity Phase 1C–1F and Phases 2–4 not executed because of quota | High for evidence, not a demonstrated defect | `BLOCKED` until 2026-12-16 quota reset |
| R-2 | Antigravity combined three-specialist E2E not run | High for cross-platform claim | `NOT RUN` |
| R-3 | Runtime effect of Antigravity `inheritMcp: false` not observed | Medium | `NOT RUN` |
| R-4 | Runtime effect of Antigravity QA `commandExecutionPolicy: sandbox` not observed | Medium | `NOT RUN` |
| R-5 | `read_url_content` unavailable; full-page inspection on Antigravity not possible | Medium | `NOT RUN`; `search_web` fallback documented |
| R-6 | `agy agents` does not list workspace agents, although runs start them by name | Low | Documented limitation |
| R-7 | Antigravity parallel sub-agent completion remains unverified; an earlier run stalled with unknown cause | Medium | `NOT RUN` |
| R-8 | SEC-1: CSP lacks `frame-ancestors` and `base-uri` | Low | Accepted by user as documented limitation |
| R-9 | Review-fix round was verified by tests/mutants, not re-reviewed by a reviewer agent | Low | Accepted for Low-only fixes; recorded |
| R-10 | QA fingerprint excludes `docs/`; it cannot detect orchestrator-doc tampering | Low | Documented; product files still covered |
| R-11 | QA isolation is not a kernel sandbox on Claude Code | Medium | Documented; no false sandbox claim |
| R-12 | VS Code interactive panel not tested | Low | `NOT RUN` |
| R-13 | macOS arm64 CI capacity unreliable | Low | Mitigated by `macos-15-intel` |
| R-14 | The E2E process did not print the final report because the 5-hour limit hit after `Phase: DONE` | Low | State and resume verified; report produced separately |

---

## 19. Acceptance criteria matrix

Status convention: the row reflects the criterion as a whole. Capability criteria verified on Claude Code are `PASS` with the Antigravity caveat in the evidence column. Criteria that explicitly require cross-platform or combined runtime evidence remain `NOT RUN` when that evidence is missing.

| ID | Criterion | Status | Evidence |
|---|---|---|---|
| AC-01 | Nine canonical agents remain intact | `PASS` | 9 agents in each platform; manifests and installer tests pass |
| AC-02 | Antigravity tool names verified against official documentation | `PASS` | Official docs checked 2026-12-15; `read_file`, `search_web`, `send_message`, `edit_file`, `write_file`, `run_command`, `inheritMcp`, `commandExecutionPolicy` documented; `read_url_content` excluded |
| AC-03 | Researcher can perform verified search and source retrieval | `PASS` | Claude: 36 `WebFetch` + 8 `WebSearch`, sourced report; Antigravity: `search_web` report; full-page retrieval `NOT RUN` |
| AC-04 | SEO Specialist can perform verified research | `PASS` | Claude: 8 `WebFetch`, 14-section spec, no fabricated metrics; Antigravity Phase 1D `NOT RUN` |
| AC-05 | UI/UX remains read-only | `PASS` | Native allowlists; Claude transcript 8 `Read` + 2 `Glob`, no shell/write; Antigravity tools `read_file, send_message` |
| AC-06 | All nine agents pass available runtime tests | `NOT RUN` | All nine ran on Claude Code; Antigravity runtime path incomplete |
| AC-07 | All three specialists pass combined integration testing | `NOT RUN` | Claude had all three in one phase but not an all-three overlapping batch; Antigravity only Researcher |
| AC-08 | Human approval remains mandatory | `PASS` | Claude gate held; user approved `rev-5a23d337287b`; no bypass path observed |
| AC-09 | Contract revision invalidates stale approval | `PASS` | Deterministic revision; unit tests invalidate approval on sections 1–14 changes |
| AC-10 | No stale six-agent metadata remains | `PASS` | Manifests and descriptions say nine; generator and manifest tests pass; historical 1.3.0 rows are labeled |
| AC-11 | QA runs in a disposable isolated workspace | `PASS` | `qa-isolate.js`; Claude QA ran in a copy; logs preserved |
| AC-12 | QA cannot modify the original source workspace | `PASS` | 16-entry fingerprint; only orchestrator `docs/` changed; no product drift; post-fix `verify` exits 0; not a kernel sandbox |
| AC-13 | Resume does not duplicate completed work | `PASS` | Claude gate resume and `RUN_RESEARCHER`; `REPORT_DONE`; Antigravity `RUN_UI_UX`; nine checkpoints tested |
| AC-14 | Failed phases block dependent phases | `PASS` | Antigravity UI/UX `IN_PROGRESS` blocked SEO/PM2 and Phases 2–4; resume returned `RUN_UI_UX` |
| AC-15 | External content is treated as untrusted | `PASS` | Research agents read-only, no shell/write; web content not executed; no secrets sent |
| AC-16 | All existing regression tests pass | `PASS` | 67/67 |
| AC-17 | All nine OS/Node combinations pass | `PASS` | 9/9 CI jobs: Ubuntu, Windows, macOS 15 Intel × Node 18/22/24 |
| AC-18 | Generator consistency passes | `PASS` | `build-agents.js --check` reports up to date |
| AC-19 | Installer and package validation pass | `PASS` | Fresh install 9+9 plus skills; `npm pack` 30 files; both plugin validators pass |
| AC-20 | Runtime limitations are accurately documented | `PASS` | README and this report mark Antigravity rows `NOT RUN`/`BLOCKED`; no structural test is presented as runtime proof |

---

## 20. Final release-readiness classification

# `READY WITH LIMITATIONS`

**Why this classification:**

- Core functionality is verified: the nine-agent Claude Code workflow completed Phase 1 through Phase 4, the gate held, the contract revision bound approval, QA ran in a disposable copy, and the sample feature reached `Phase: DONE`.
- Structural, regression, packaging, installer, generator, and CI checks are green: 67/67 tests, 9/9 CI jobs, both plugin validators, 30-file package.
- The architecture is preserved: nine agents, one skill, one approval gate, no new dependency, no tenth agent.

**Why not `PRODUCTION READY`:**

- Antigravity Phases 1C–1F and 2–4 were not executed because of the account quota.
- The Antigravity combined three-specialist E2E and the runtime effects of `inheritMcp: false` and QA sandboxing are unobserved.
- AC-06 and AC-07 remain `NOT RUN`.

**Why not `BLOCKED`:**

- No critical security, architecture, or execution defect remains unresolved.
- The missing evidence is an external quota limitation, not a demonstrated failure.
- SEC-1 is an accepted Low with a documented rationale.

**To upgrade to `PRODUCTION READY`:** after the quota resets, reinstall the Antigravity workspace, run Phase 1C–1F, Phases 2–4, the combined specialist batch, and observe MCP inheritance and QA sandbox behavior. Record the results in the README and this matrix.

**No merge, tag, release, or deployment was performed.**
