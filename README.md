# ship-feature

The `/ship-feature` skill for Claude Code and Antigravity (VS Code). One command orchestrates a feature from PRD to verification with nine specialist sub-agents: PM & Architect, Researcher, UI/UX Designer, SEO Specialist, Backend, Frontend, two reviewers, and QA, with one consolidated approval gate before implementation.

![ship-feature workflow: Plan, Approve, Build, Review, Verify, Report](assets/ship-feature-flow.svg)

## Install

Use one method per project. A plugin install and the installer both provide the skill and the agents; having both gives you duplicates.

### Claude Code (plugin)

```text
/plugin marketplace add mluthfiich/ship-feature
/plugin install ship-feature@ship-feature
```

Plugin commands are namespaced: `/ship-feature:ship-feature`, and the agents appear as `ship-feature:backend-engineer` and so on. If you want the plain `/ship-feature` command, use the installer below.

### Claude Code and Antigravity (installer, no plugin)

From the root of your project:

```bash
npx github:mluthfiich/ship-feature
```

With no options it installs for both platforms, into the current project. For all projects, add `--global`.

| Option | Effect |
|---|---|
| `--claude` | Claude Code only |
| `--antigravity` | Antigravity only |
| `--claude --antigravity` | both, the same as no option |
| `--global` | install into your user folders instead of the project |
| `--force` | replace an existing installation |
| `-h`, `--help` | show help |

| Platform | Scope | Skill | Agents |
|---|---|---|---|
| Claude Code | project | `.claude/skills/ship-feature/` | `.claude/agents/` |
| Claude Code | global | `~/.claude/skills/ship-feature/` | `~/.claude/agents/` |
| Antigravity | project | `.agents/skills/ship-feature/` | `.agents/agents/` |
| Antigravity | global | `~/.gemini/config/skills/ship-feature/` | `~/.gemini/config/agents/` |

Behavior you can rely on:

- An existing installation is never overwritten without `--force`. If any file of a platform already exists (including an agent file you wrote yourself), that platform is skipped as a whole and the exit code is 1.
- Each platform is installed all or nothing. The new files are copied first, an existing installation is moved aside, and it is restored if anything fails. Only the exact destinations above are touched.
- The Antigravity global install goes to `~/.gemini/config/` only. It does not also write `~/.agents/skills/`, because Antigravity reads both and the same skill in two places would be a duplicate.
- Exit code 0 means every requested platform was installed.

Upgrading from an earlier release (1.3.0 or 1.5.0): the installer skips a platform whose files already exist, so run it again with `--force`. It replaces the shipped files; it does not touch files that are not part of the package.

After installing, start a new Claude Code session, or run `Developer: Reload Window` in VS Code, then type `/ship-feature`.

### Antigravity CLI (plugin)

```bash
agy plugin install https://github.com/mluthfiich/ship-feature
```

This is an `agy` command. Whether a plugin installed through the CLI also shows up in the Antigravity panel in VS Code has not been tested.

## Use

```text
/ship-feature [--mode lean|standard|full] [feature-prompt] [@path-to-prd.md]
```

Execution modes (`lean`, `standard` default, and `full`) adjust discovery, research, reporting, and verification depth without changing the human approval gate, the two independent reviewers, mandatory QA, ownership checks, or the evidence bar. Preflight loads `skills/ship-feature/references/*.md` just-in-time rather than reading every reference file up front, Phase 1A passes a compact **PM Discovery Brief** built from normalized `workflow-check.js mode` output (never raw `$ARGUMENTS`), post-draft delegations use role-scoped context packs from `scripts/context-pack.js` (Lean auto-compacts, including when inherited from Workflow State; override with `--no-compact`), and routine gate checks use one `workflow-check.js check . --compact` call. Token usage is reported as `Token usage: NOT AVAILABLE FROM RUNTIME` unless the runtime supplies real counts; no token savings are fabricated. See `skills/ship-feature/references/execution-modes.md` and `skills/ship-feature/references/context-pack.md`.

The skill never commits, pushes, merges, or deploys. Its instructions and frontmatter `description` are in English; a test pins the description to the nine-agent scope.

### The nine agents

| Agent | Phase | Tools | Responsibility |
|---|---|---|---|
| `pm-architect` | 1A and 1E | read only, no shell | Pass 1: analyze the request and PRD, draft the contract, and say which specialists apply. Pass 2: consolidate the specialist findings into the final contract (15 sections; section 15 is the workflow state the orchestrator keeps). The orchestrator writes the file. Never implements. |
| `researcher` | 1B, when current facts matter | read only, web search; fetch where supported | Sourced research on current facts, standards, third-party APIs, and dependency choices: 12 sections, every source with URL, type, date, and why it matters. The orchestrator writes `docs/research-report.md`. On Antigravity only `search_web` exists; full-page checks are marked `NOT RUN`. Marks `RESEARCH: NOT_APPLICABLE` when nothing needs it. |
| `ui-ux-designer` | 1C, when a screen, route, component, or interaction changes | read only, no shell | Inspect the existing UI and design system; return a 14-section spec with journeys, states, accessibility, microcopy, and `AC-UX-n`. Plain-text wireframes only, no HTML or CSS. The orchestrator writes `docs/ui-ux-spec.md`. `UI/UX: NOT_APPLICABLE` otherwise. |
| `seo-specialist` | 1D, for public indexable pages only | read only, web search; fetch where supported | A 14-section spec with metadata, indexability, structured data, internal links, performance, and `AC-SEO-n`, each rule tied to the official page it comes from. Never for private, authenticated, or API-only pages; promises no ranking. The orchestrator writes `docs/seo-spec.md`. `SEO: NOT_APPLICABLE` otherwise. |
| `backend-engineer` | 2 | edit, write, shell | Test-first implementation in the Backend paths of the contract, layer separation, structured errors. |
| `frontend-engineer` | 2 | edit, write, shell | Implementation in the Frontend paths of the contract, in the existing design system, all UI states, accessibility. |
| `spec-compliance-reviewer` | 3 | read only, no shell | Traces each requirement to code and test; finds missing, wrong, and extra behavior. |
| `quality-unslop-reviewer` | 3 | read only, no shell | Code quality (Ponytail, Unslop), security, and audit, in one pass with one findings list. |
| `qa-engineer` | 4 | shell, no edit or write tool | Independent verification against the acceptance criteria with real commands, in a disposable copy. Reports defects; never fixes them. |

The role text lives in one file, `skills/ship-feature/references/agent-roles.md`. The agent files for each platform are generated from it (`npm run build:agents`) and a test fails if they drift. UI/UX is a read-only design handoff; Frontend owns implementation and must follow `docs/ui-ux-spec.md` when the feature includes UI changes.

### How each boundary is enforced

A shell can write files, so an agent with a shell is not read-only no matter which edit tools it lacks. The agents are split by what can actually be enforced:

| Boundary | Enforced by | What it does not cover |
|---|---|---|
| PM & Architect, Researcher, UI/UX Designer, SEO Specialist, and both reviewers cannot change files or run commands | **The tool list.** Claude Code: `Read, Grep, Glob`; Researcher and SEO add `WebSearch, WebFetch`. Antigravity: `read_file, send_message` plus `inheritMcp: false`; Researcher and SEO add `search_web`. Tests fail if a shell or write tool appears, or if any other agent gets a web tool. | Whether the platform honors the list and the MCP opt-out at runtime is checked in the run log. The 1.5.1 E2E run was cut off by quota, and an earlier 1.5.0 probe did show inherited MCP tools, which is why 1.5.1 sets `inheritMcp: false`. Web pages are data, not instructions; the profiles say so, and that is an instruction, not a block. |
| The task contract is written only by the orchestrator | PM returns text; the orchestrator writes the file and checks that `git status` shows nothing else changed. | Without Git, the check is a file listing. |
| Backend and Frontend stay in their paths | **Instruction plus a check.** The orchestrator compares the changed files, each worker's report, and the allowed paths. A violation sets the task to `BLOCKED` and goes back to the owner; nothing is reset or deleted. | In a parallel batch, a change inside the other worker's paths cannot be attributed from the diff alone. |
| Both reviewers see the same input and stay independent | The orchestrator writes `docs/review-snapshot.md` once; neither reviewer sees the other's output; neither can write. | A reviewer cannot run tests; it asks for a command and the orchestrator runs it. |
| QA does not change the workspace | **Instruction plus a check.** QA executes through `scripts/qa-isolate.js` in a disposable copy outside the repository; the orchestrator fingerprints the workspace before and after. The copy omits `.git` (directory, worktree file, and nested repositories), sensitive credential files and directories (`.env*` except documented examples, `.ssh`, `.npmrc` with credentials, and similar), and the child process gets an allowlisted environment instead of the parent's full environment. Secret-looking values are redacted from captured output and logs. Each copy carries an exclusive ownership marker required before cleanup, timeout/signal terminates the child process tree (POSIX process group; Windows `taskkill /T /F`), log files are unique/exclusive with mode `0600`, and finalization failures return structured `BLOCKED` results. Antigravity additionally sets `inheritMcp: false` and `commandExecutionPolicy: sandbox` where supported. | Not a technical block on an unsandboxed host. The fingerprint cannot see anything outside the repository, such as a shared database, and the sandbox policy's runtime effect was not verified end to end. Ownership markers are deletion-safety/provenance checks, not a hostile same-user security boundary; the Windows process-tree path is not locally verified. The environment allowlist may hide variables QA needs; opt in one variable at a time with `--env NAME`. There is no network isolation unless the host sandbox provides it. |

Without a tool list or sandbox that the platform enforces, nothing here stops a determined agent; the checks make a violation visible, not impossible.

### The phases and the approval gate

1. **Phase 1, read-only discovery (dependency-aware waves).** The orchestrator runs waves via `scripts/workflow-check.js schedule .` and writes each result to `docs/`:
   - **1A** `pm-architect` analyzes the PM Discovery Brief, drafts the contract, and returns the nine-agent routing plan.
   - **Wave 1 (parallel when both apply):** **1B** `researcher` (when current external facts matter) and **1C** `ui-ux-designer` (when screens/components/accessibility change) launch in one batch before waiting.
   - **Wave 2:** **1D** `seo-specialist` runs once UI/UX is ready (for public indexable pages only), using research only when relevant and never waiting on `NOT_APPLICABLE` steps.
   - **1E** `pm-architect` pass 2 consolidates everything into `docs/task-contract.md`. Skipped when 1B to 1D are all `NOT_APPLICABLE`.
   - **1F** the single human approval gate. The summary lists each specialist file and every `NOT_APPLICABLE` decision with its reason.
2. You reply `lanjut` (Indonesian for "continue"); `continue`, `proceed`, and `approved` also work. A message from an agent or an automatic notification is never approval. If you refuse or ask for changes, nothing starts, the state is kept, and the revision goes to the PM and the specialist it touches. A contract change after approval needs a new approval.
3. **Phase 2: Backend and Frontend** implement inside their own paths using contract-first parallel execution in one batch when supported, ownership is disjoint, API/DTO is agreed, shared files have one owner, and neither worker needs the other's output; if the host lacks concurrency, the orchestrator falls back to serial execution automatically (`Parallel: NO` + reason, with no extra approval prompt). A required spec that is missing makes the phase `BLOCKED`. The orchestrator then checks the changed files against the paths.
4. **Phase 3: two-stage review**: spec compliance (including `AC-UX-n` and `AC-SEO-n`), and quality plus security plus audit, launched together in one parallel batch on the same snapshot (automatic serial fallback with `Parallel: NO` if unsupported). Findings are Critical, High, Medium, or Low. An unresolved Critical or High finding sets the workflow to `BLOCKED`; QA does not start.
5. **Phase 4: QA** verifies in a disposable copy against every acceptance criterion, `AC-UX-n` and `AC-SEO-n` included. The orchestrator fingerprints the workspace before and after.
6. **Phase 5: final report** with the commands and their real output, each agent's state, the research sources, and the UX and SEO results.

Every state in the Workflow State is one of `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`, `BLOCKED`, `NOT_APPLICABLE`, `FAILED`, `INTERRUPTED`. A file that does not exist is never `COMPLETED`. The contract carries a `Contract revision` token over sections 1 to 14; an approval binds to that exact revision and is invalidated when the contract changes. An `Approval: approved` line without the current revision token is never valid. `workflow-check.js resume` fails closed on an unknown agent status, a `BLOCKED` agent, or a `FAILED` agent, and reports `BLOCKED_STALE_DONE` when `Phase: DONE` is recorded while required agents, artifacts, approval binding, or consistency checks are invalid.

### Audit

The audit is built into the same review pass, so there is no separate command. It looks for bugs, failure under real load (unbounded queries, N+1, missing timeouts, leaks), risky code without tests, slow paths, and code that can be deleted, merged, or split. Each finding is ranked and explained in plain language: what breaks, when, and for whom.

- **Scope.** By default the audit covers the blast radius of the change: the changed files, what calls or depends on them, and the tests around them. It covers the whole repository only when your request or PRD asks for an audit of the repo, for example `/ship-feature audit the repo and add X`. The report states which scope was used.
- **What blocks.** A Critical or High finding caused or made worse by the change is fixed before QA. A finding that was already there is recorded as `pre-existing`, is not fixed inside the feature, and is listed in the final report. For a Critical one you are asked whether to open a separate task.
- **Read-only.** The reviewer has no shell and no write tool, so the audit cannot change a file, run an exploit or load test, or install a tool. The checklist is `skills/ship-feature/references/audit-checklist.md`.

### Resume

State is kept in `docs/task-contract.md` (the `Workflow State` section: phase, mode, contract revision, approval, routing plan, one line per agent with its id and status, artifacts with `sha256` hashes, tasks, findings, evidence, and token usage). Running `/ship-feature` again in the same project reads it, runs `node scripts/workflow-check.js resume .`, and continues from the recorded phase. A phase left `IN_PROGRESS` or `INTERRUPTED` is checked first: if its agent finished and its output is complete, the workflow continues; if the agent is gone or produced nothing, the state becomes `BLOCKED` and you are asked. An approval recorded for an older contract revision does not authorize Phase 2. Resume re-validates completed specialist artifacts, their `sha256` hashes (returning `BLOCKED_MISSING_ARTIFACT`, `BLOCKED_MISSING_ARTIFACT_HASH`, `RERUN_STALE_ARTIFACT` in Phase 1, or `BLOCKED_STALE_ARTIFACT` after approval), the contract sections, the recorded revision, and cross-specialist consistency before the gate; malformed, duplicate, or inconsistent artifacts return a `BLOCKED_*` action instead of advancing. Historical contracts without `Mode:`, `Routing:`, or `Artifacts:` blocks keep legacy applicability rules while still failing closed on missing files, invalid formats, and revision drift. Reviewers and QA cannot be marked `NOT_APPLICABLE`.

### Inspect agent execution

- The `Agents:` line in the contract lists every agent, its returned id or reference, start and end time, and status.
- Antigravity CLI: the `/agents` panel shows each sub-agent as running, done, error, or killed; Enter opens its detail view.
- Claude Code: `claude plugin details ship-feature` lists the plugin's agents. Background agents report back with a completion notification.
- Parallel execution is claimed only when the recorded start and end times of two agents overlap. Otherwise the report says "overlap not verified".

## Verification status

Last checked on 2026-12-16. Historical milestones are preserved below with their commit SHAs and CI run IDs rather than hardcoding a moving `HEAD` pointer. The latest committed CI baseline is `2134af671798c3c9d8deab65ac64d486d218f619` (CI run #50, 9/9 matrix jobs passing across Ubuntu, Windows, and macOS 15 Intel × Node 18/22/24; Windows Node 24 ran 141/141 tests with 0 skipped and no `DEP0190`, and includes the 12-run Antigravity reviewer ground-truth campaign). Earlier milestones: `44bb97f` (CI #44, `49587526720`, 9/9), `f5ae049` (CI #45, `49587908435`, 9/9, 133/133 Windows), `8c2dae2` (CI #46, `49652614449`, 9/9), `39311f2` (CI #47, `49668367716`, 9/9, 135 tests), and `4405056` (Windows QA hardening SF-D22, CI #48, `49704907651`, 9/9, 141/141 Windows). On top of `2134af6`, the current working tree adds the reproducible 62-case Windows argument corpus (`test/fixtures/windows-arg-corpus.json`), reviewer severity calibration, documentation consistency validation, and [`docs/operations-guide.md`](docs/operations-guide.md) (**144/144 local tests passing on Windows Node 22.23.2, 0 failed, 0 skipped**). See [`benchmark/results/benchmark-report.md`](benchmark/results/benchmark-report.md).

| Area | Status |
|---|---|
| Installer (flags, destinations, protection, rollback), manifests, skill and agent structure, `workflow-check.js`, `context-pack.js`, `qa-isolate.js`, and isolated mode/brownfield fixture integration (`modes-e2e.test.js`) | **Verified on the hardening source commit `f5ae049` (in `main` at `8c2dae2`)**: locally on macOS (Node 24.22.1), `npm test` ran 133 automated tests (132 passed, 0 failed, 1 skipped Windows-only test); `node scripts/build-agents.js --check`, `agy plugin validate --strict .` (1.5.31), and `claude plugin validate .` (2.1.331) all pass. These are deterministic unit, CLI, and isolated fixture integration tests—separate from live native LLM runtime E2E. CI runs #44 (`44bb97f`, id `49587526720`) and #45 (`f5ae049`, id `49587908435`) each passed 9/9 matrix jobs (Ubuntu/Windows/macOS 15 Intel × Node 18/22/24). On `f5ae049`, the Windows jobs ran 133/133 tests with 0 skipped including the QA process-tree test; macOS/Linux jobs ran 133 tests with the Windows-only shim test skipped. No merge, release, publish, or deploy was performed |
| Historical correctness & fail-closed hardening (`b5aa965`): single canonical Task ID normalization (`T1`/`t1` collision fail-closed across `Task graph:`, `Tasks:`, `schedule`, and `resume`), mandatory explicit `paths:` or justified `paths: none \| reason:` per task, strict `API status: NOT_APPLICABLE` explicit `Reason:` + interface contradiction checks, strict per-endpoint HTTP isolation across `###` headings / repeated `Method:` / shorthand `METHOD /path` (only global `Authentication:` inherited), path-parameter checks, strict response DTO vs consistent `204` no-body semantics, blank-line/inline/Markdown-safe canonical ownership across Sections 8–12, conservative Windows/macOS/Linux path case policy, lifecycle handle/stale `IN_PROGRESS` warnings, active-worker conflict detection, multi-edge dependencies, failure isolation, unified `schedule`↔`resume`, `context-pack.js --json`, and dependency/phase-aware `computeTiming()` | **Verified locally by automated tests (118 passed, 0 failed, 0 skipped on Windows)** and **verified end-to-end (Phases 1–4) natively inside Google Antigravity** on a disposable Lean Mode sample project: native `pm-architect` generated a 15-section contract validated by `workflow-check.js` → `WAIT_FOR_HUMAN_APPROVAL` → approved revision → `context-pack.js` (9,556 bytes) → native `backend-engineer` TDD Red (1/7) → Green (7/7) → native `spec-compliance-reviewer` & `quality-unslop-reviewer` in one verified parallel batch (`09:26:10Z–09:26:34Z` / `09:26:43Z`, both PASS, 0 Critical/High/Medium) → native `qa-engineer` via `qa-isolate.js` (7/7 passed, before/after fingerprint match `true`) → `workflow-check.js resume` returned `REPORT_DONE` and `timing` verified `allowedParallelPairs: [["spec-compliance-reviewer","quality-unslop-reviewer"]]`, `unexpectedOverlaps: []`. This historical native run predates the hardening commits `44bb97f`/`f5ae049`; native E2E on the hardening commits remains **`NOT RUN`** (Claude Code is blocked by a real 429 weekly limit; Antigravity quota is available) |
| Historical 1.5.1 hardening (`8533364`): exact orchestrator-doc fingerprint exclusion, `.git`-file exclusion, sensitive-file filtering, environment allowlist and redaction, strict artifact/section/AC/source validation, fail-closed resume and terminal `DONE` validation, Windows `.cmd` shims in QA | **Verified historically on `8533364`**: 83 of 83 automated tests, 9-of-9 CI matrix, and a full Claude Code runtime run (row below); Antigravity Phase 1 passed and Phases 2 to 4 were blocked by quota |
| Claude Code plugin manifest | **Verified on the hardening source tree (`f5ae049`)** with `claude plugin validate .` on 2.1.331 (passed; the only warning is the missing icon) |
| Antigravity plugin manifest and agent frontmatter | **Verified on the hardening source tree (`f5ae049`)** with `agy plugin validate --strict .` on 1.5.31 (passed; 9 agents; the only note is the missing logo). Tests pin `inheritMcp: false` on every read-only agent and on QA, and QA's `commandExecutionPolicy: sandbox`; the runtime effect of `inheritMcp: false` was **not observed** because the full Antigravity run stopped on quota |
| Historical Claude Code headless full run (pre-hardening, 2026-12-15) | **Verified end to end** on Windows (Node 22.23.2, Claude Code 2.1.331) with a backend-only sample; this run predates `77d7989` and hardening commits `44bb97f`/`f5ae049`: Phase 1 wrote a valid contract and stopped at the gate; `lanjut` approved the same revision; Backend implemented `GET /health` and tests; both reviewers ran in parallel with 0 Critical/High/Medium and 4 Low findings (2 closed, 2 pre-existing accepted); QA ran `npm test` through `qa-isolate.js` in a disposable copy, passed 8/8, and the before/after fingerprint matched; `workflow-check.js resume` returned `REPORT_DONE`; only `server.js` (+5) and `test/server.test.js` (+44) changed. An earlier run exposed that `npm` on Windows resolves to a `.cmd` shim that `spawn` could not start; that was fixed and the final run passes through the shim. This is historical evidence, not current-tree verification |
| Claude Code, headless `claude -p`, full four-phase run, one sample feature (backend and frontend) | **Verified on the historical 1.5.1 commit** on macOS (Claude Code 2.1.331). Phase 1 ran `pm-architect` pass 1, `researcher`, `ui-ux-designer`, `seo-specialist`, and `pm-architect` pass 2 natively; the four artifacts passed `workflow-check`; only `docs/` changed; the run stopped at `WAIT_FOR_HUMAN_APPROVAL`. After user approval, Backend ran T1+T4 then T5+T6 and Frontend ran T2+T3; the ownership check passed; 81 of 81 tests and the build passed. Both reviewers ran in parallel on one snapshot with 0 Critical/High/Medium findings (5 and 9 Low); all Low findings were closed except SEC-1, accepted by the user. QA ran in a disposable copy with 0 defects and `Phase: DONE` was written; the process hit the 5-hour limit before printing the final report. An earlier six-agent 1.3.0 run also passed end to end |
| Claude Code: resume (1.5.1 and 1.3.0) | **Verified on 1.5.1**: a fresh `/ship-feature` read `Phase: AWAITING_APPROVAL` and `workflow-check.js resume .` returned `WAIT_FOR_HUMAN_APPROVAL` without re-running Phase 1. On 1.3.0, QA was cut off by a usage limit; `/ship-feature` set `BLOCKED`, took the fingerprint, and asked before re-running QA; the re-run passed. Recovery from `IN_PROGRESS` and `INTERRUPTED`, and the 1.5.1 `INTERRUPTED` rules, are unit-tested, not runtime-tested |
| Claude Code: PM, specialists, and both reviewers cannot use a shell or write (1.3.0 probe, 1.5.1 transcripts) | **Verified on 1.5.1 by transcripts**: PM pass 1 and pass 2 used `Read`/`Glob`; researcher used `Read`/`Glob`/`WebFetch`/`WebSearch`; UI/UX used `Read`/`Glob`; SEO used `Read`/`Glob`/`WebFetch`; both reviewers used `Read` only. No `Bash`, `Write`, or `Edit` call appears in any read-only agent. The 1.3.0 probe had shown the allowlist; this shows actual use |
| Claude Code: QA left the workspace unchanged (1.3.0 and 1.5.1) | **Verified on 1.3.0**: the content hashes of the changed files were identical before and after QA, both times. **Verified on 1.5.1**: the before/after fingerprints differed only in `docs/task-contract.md`, which the orchestrator itself rewrote; no product file changed |
| Claude Code, nine-agent Phase 1, API-only feature (1.5.0) | **Verified once on 1.5.0**: only `pm-architect` ran; the Workflow State shows researcher, UI/UX, and SEO as `NOT_APPLICABLE` with reasons and PM pass 2 as `NOT_APPLICABLE`; only `docs/` changed; the run stopped at the gate |
| Claude Code, nine-agent Phase 1, public page feature (1.5.0) | **Verified once on 1.5.0**: `pm-architect`, `ui-ux-designer`, `seo-specialist` (nine fetches of search-engine documentation), then `pm-architect` pass 2; the orchestrator wrote the contract (15 sections), `docs/ui-ux-spec.md` (14), and `docs/seo-spec.md` (14); research was `NOT_APPLICABLE`; the sub-agents used only `Read`, `Glob`, `Grep`, `WebFetch`; only `docs/` changed; the run stopped at the gate. That run showed an SEO spec without source URLs and a UI/UX spec with an HTML snippet; both rules were tightened afterwards and are pinned by tests; the 1.5.1 Phase 1 run exercised them again (the UI/UX spec failed revision 1 on HTML tag literals and passed revision 2) |
| Claude Code, nine-agent Phase 1, backend feature that depends on current third-party docs (Stripe webhook signatures, 1.5.0) | **Verified once on 1.5.0**: `pm-architect`, then `researcher` (eight `WebFetch` calls to the vendor documentation and its reference library; it also read the repo and the draft contract, nothing else), then `pm-architect` pass 2; `docs/research-report.md` has 12 sections and 8 source URLs and states its own evidence limits; the contract has 15 sections; UI/UX and SEO were `NOT_APPLICABLE` with reasons; only `docs/` changed; the run stopped at the gate. The WebSearch tool was available but not used |
| Claude Code, nine-agent Phases 2 to 4 on the public page feature, from approval to final report (1.5.0) | **Verified once on 1.5.0**: Backend then Frontend in series (the PM found that each side's tests read the other's files); both followed the UI/UX and SEO specs; the ownership check passed before and after fixes; the two reviewers ran in parallel on one snapshot with no Critical or High finding, and every Medium and Low finding was fixed and re-reviewed; QA ran in a disposable copy and the before and after fingerprints of 11 files were identical; 58 of 58 tests passed; final status `PASS WITH KNOWN LIMITATIONS`. The run showed a stale Workflow State at the end (old rows left `NOT_STARTED` and `IN_PROGRESS` under `Phase: DONE`); the reconcile-before-`DONE` rule was added afterwards and is checked by a test; the 1.5.1 run above repeated Phases 2 to 4 end to end |
| Claude Code headless, nine-agent Phase 1 (1.5.1) | **Verified**: the first attempt hit the 5-hour quota after `pm-architect` pass 1; a resume completed the phase. `researcher` and `ui-ux-designer` overlapped (18:32:51–18:35:01Z), `seo-specialist` ran after the UI/UX spec was valid, and `pm-architect` pass 2 wrote `rev-5a23d337287b`. The UI/UX spec failed the validator on HTML tag literals in revision 1 and passed in revision 2; the SEO spec passed after the validator stopped treating a negated disclaimer as a ranking promise. Only `docs/` changed; the run stopped at the gate |
| Refusal at the gate, resume after a contract change, a Critical or High finding that blocks, all three specialists in one overlapping batch | **Not run** |
| Claude Code interactive panel in VS Code | **Not tested** (headless only) |
| Antigravity CLI headless, Phase 1 with the read-only PM (six-agent 1.3.0) | **Verified once**: `pm-architect` used only `read_file` (8 times) and `send_message` (once), per its own transcript; the contract has 15 sections; only `docs/` changed; the run stopped at the gate |
| Antigravity CLI headless, Phase 2 (six-agent 1.3.0) | **Partially verified**: both workers were launched in one batch and began reading within one second of each other, then stalled; the session ended with `Verification Required`. Neither worker finished |
| Historical Antigravity CLI headless, Phase 1 (pre-hardening, 2026-12-15) | **Verified once** on Windows with `agy` 1.5.30 (downloaded release binary); predates `77d7989` and hardening commits `44bb97f`/`f5ae049`: `pm-architect` pass 1 returned a contract natively, all three specialists and pass 2 were `NOT_APPLICABLE` with reasons, the orchestrator wrote `docs/task-contract.md`, `workflow-check.js validate` passed, and `resume` returned `WAIT_FOR_HUMAN_APPROVAL`. The sample baseline already contained the demo endpoint, so this verified orchestration and the gate, not implementation. A clean rerun immediately hit `RESOURCE_EXHAUSTED` (individual quota; reset in about 36 hours), so Antigravity Phases 2 to 4 remain **NOT RUN** |
| Native Antigravity Phase 1A smoke on the current role prompt (2026-12-16) | **Partially verified**: one Antigravity CLI 1.5.31 / Gemini 4 Neon (High) run of the current PM/Architect role prompt on a disposable bookmark fixture returned a 15-section lean contract with 8 acceptance criteria and a nine-agent routing plan; `workflow-check.js validate task-contract` passed (`rev-a0e0c9c3744f`, zero warnings). Exit 0, 92.662735 s, one turn, 29,684 total tokens. The run used a temporary main-agent variant with the identical role body and read-only tools, changed no tracked fixture file, and did not exercise the orchestrator, approval gate, remaining eight roles, or Phases 2–4; full native E2E remains **NOT RUN**. Evidence: [`benchmark/native-smoke/phase1a-20261216/`](benchmark/native-smoke/phase1a-20261216/status.json) |
| Antigravity CLI headless, nine-agent Phase 1 (1.5.1) | **Partially verified**: `pm-architect` pass 1 returned a 15-section contract natively; `researcher` then ran natively with `search_web` and `send_message` and returned a 12-section report (208 lines, official URLs, explicit `NOT RUN` limits); `node skills/ship-feature/scripts/workflow-check.js validate research-report docs/research-report.md` passed (sha256 `2a98a4ddf4cf`). UI/UX was left `IN_PROGRESS` when the account hit `Individual quota reached`. The workspace was reinstalled from 1.5.1 with `--force`; a resume then returned `RUN_UI_UX`, confirming state recovery, but the quota still blocked the agent. Steps 1C to 1F, Phases 2 to 4, the final report, and the VS Code panel are **NOT RUN** |
| Antigravity tool availability (1.5.1) | **Verified**: `agy` 1.5.30 logs `Tool "read_url_content" is deprecated and has no effect`, and a live probe returned `TOOL_UNAVAILABLE`. The 1.5.1 agents do not configure it; Researcher and SEO use `search_web` only and must mark full-page checks `NOT RUN` |
| Parallel execution actually overlapping | **Claude Code: observed on 1.3.0, 1.5.0, and 1.5.1** (Phase 1 researcher and UI/UX overlapped 18:32:51–18:35:01Z; Phase 2 workers overlapped 20:42:53–20:58:13Z; reviewers overlapped 20:49:52–20:53:16Z). **Antigravity: not verified** (six-agent workers started together, neither finished; nine-agent Phases 2 to 4 not run) |
| Tests on Ubuntu, Windows, and macOS 15 (Intel) with Node 18, 22, and 24 | **Verified through CI #50 (`2134af6`, 9/9 jobs, Windows Node 24: 141/141 passed, 0 skipped, no `DEP0190`)**: earlier verified 9/9 matrix runs include #44 (`44bb97f`, `49587526720`), #45 (`f5ae049`, `49587908435`, Windows 133/133), #46 (`8c2dae2`, `49652614449`), #47 (`39311f2`, `49668367716`), and #48 (`4405056`, `49704907651`). Locally on Windows (Node 22.23.2), the current working tree on top of `2134af6` passes **144/144 tests (0 failed, 0 skipped)** including the 62-case Windows argument corpus (`test/fixtures/windows-arg-corpus.json`) and spaced `.cmd` shim test |
| Audit in the review pass (checklist, reviewer profile, skill wording) | **Verified once** end to end on Claude Code (1.3.0 run; the finding was then rated Major, now High): the reviewer reported a pre-existing finding (an uncaught `new URL` on a path starting with `//`), which the orchestrator confirmed with a command and recorded as `pre-existing`; not run on Antigravity |
| Local installation (installer, plugin manifests) | **Ready**: 141/141 tests pass in CI #50 (`2134af6`, 9/9 matrix jobs), and 144/144 tests pass locally on Windows Node 22.23.2 on the current working tree; `node scripts/build-agents.js --check` passes; both plugin validators passed on the hardening source (`f5ae049`, manifests unchanged); the installer was exercised for Antigravity in a temporary sample and for both platforms in this workspace |
| Public marketplace publication | **Not ready**: no logo or icon (`agy plugin validate --strict` and `claude plugin validate` both warn); Antigravity's marketplace file format is undocumented. Add a logo only when you decide to publish |

## Known limitations

- Native agent discovery by Antigravity at runtime is documented, and run logs show `pm-architect` and `researcher` (1.5.1) and both workers (1.3.0) started by name; `agy agents` still does not list workspace agents.
- Antigravity runs sub-agents asynchronously. A single sub-agent returned its result and the workflow continued (PM, and separately Researcher, in 1.5.1). With two sub-agents launched together (Phase 2 on 1.3.0, the two reviewers before that), they started but did not finish and the session ended; the cause is unknown (headless mode, parallel agents, the account, or the model). The skill records them as `IN_PROGRESS` or `INTERRUPTED`, does not claim the phase finished, and tells you to run `/ship-feature` again. The 1.5.1 run stopped on quota before any parallel phase, so nine-agent parallelism is untested.
- The read-only agents on Antigravity have only `read_file` and `send_message`, plus `search_web` for Researcher and SEO. From 1.5.1 they also set `inheritMcp: false` so the user's MCP servers are not inherited; an earlier 1.5.0 probe showed `call_mcp_tool`, `list_resources`, `read_resource`, and `manage_task` despite the tool allowlist. `agy` 1.5.30 accepts the field, but its runtime effect was not observed because the E2E run hit the quota. The documentation does not say whether `read_file` lists a directory, so the orchestrator gives them the file tree and the paths to read. Their tool use was checked in transcripts (PM and Researcher), not by an attempted write.
- Antigravity 1.5.30 has no usable full-page fetch: `read_url_content` is logged as deprecated and has no effect, and a live probe returned `TOOL_UNAVAILABLE`. Researcher and SEO therefore work from `search_web` grounded summaries; findings that need direct page HTML, header, canonical, or JSON-LD inspection are marked `NOT RUN`.
- Because the PM and the reviewers return text instead of writing files, a result that is lost before the orchestrator reads it cannot be recovered from disk. On resume the orchestrator may run them again (they change nothing); it does not re-run workers or QA without asking.
- A worker's changes inside the other worker's paths cannot be attributed from the diff in a parallel batch; the workers' reports are the check. QA isolation uses `scripts/qa-isolate.js`: a disposable copy without `.git` metadata, with credential files excluded, symlink escapes blocked, an allowlisted environment, redacted secret values in logs, logs preserved outside the copy, and a before/after fingerprint. Each copy has an exclusive ownership marker checked before cleanup (deletion-safety/provenance, not a hostile same-user boundary), timeout/signal terminates the child process tree (POSIX process group verified locally; Windows `taskkill /T /F` path verified on Windows CI #45/#46 and locally on Windows for the current working tree, including a `.cmd` shim tree), on Windows commands run through an explicit hardened `cmd.exe` (`/d /s /V:OFF`, verbatim arguments, no `shell:true`, fail-closed space-free ComSpec) with metacharacter-safe argument encoding, log files are unique/exclusive with mode `0600`, and finalization failures return structured `BLOCKED` results. The fingerprint and comparison exclude only the five orchestrator-managed files (`docs/task-contract.md`, `docs/research-report.md`, `docs/ui-ux-spec.md`, `docs/seo-spec.md`, `docs/review-snapshot.md`); other files under `docs/` are product files and drift is reported. That is still not a kernel sandbox, and the runtime enforcement of Antigravity's `commandExecutionPolicy: sandbox` was not verified end to end.
- The 1.5.1 E2E run used the pre-fix `qa-isolate.js`; its `verify` exited 1 because the orchestrator had rewritten `docs/task-contract.md` after the before-fingerprint. The fix (`f79dba5`) excluded all of `docs/`; the current code narrows that exclusion to the exact five orchestrator files so product documentation changes are still detected. `verify` on the same two JSON files still exits 0 because those changes were in `docs/task-contract.md`.
- The 1.5.1 hardening (contract revision binding, `workflow-check.js`, `qa-isolate.js`, `inheritMcp: false`, QA sandbox policy, updated role text) was verified on its commit by 67 automated tests, both manifest validators, and a completed Claude Code Phase 1 to 4 run. Subsequent hardening milestones (`f5ae049` CI #45, `8c2dae2` CI #46, `39311f2` CI #47, `4405056` CI #48, and `2134af6` CI #50) each passed 9/9 matrix jobs; CI #50 ran 141/141 tests on Windows Node 24 with no `DEP0190`, and the current working tree on top of `2134af6` passes 144/144 local tests on Windows Node 22.23.2 (adding the 62-case Windows argument corpus and doc consistency checks). Historical runs on earlier commits include a full Claude Code Phase 1 to 5 run on Windows and an Antigravity Phase 1 run. Standalone native CLI E2E on the latest hardened tree remains **`NOT RUN`**, and the C0–C3 comparative benchmark protocol remains 24 cells **`NOT RUN`** (Claude Code blocked by a real 429 weekly limit until `2026-12-17 07:00 Asia/Jakarta`). See [`docs/operations-guide.md`](docs/operations-guide.md) for operational usage and release readiness criteria.
- Antigravity headless mode soft-denies shell commands that have no allow rule. On Windows (PowerShell) a `command(...)` rule must match the whole line, so use `command(regex:...)` in `permissions.allow`.
- The Antigravity marketplace file `.agents/plugins/marketplace.json` follows the format of other plugins; its format is not documented by Antigravity.

- Researcher and SEO read the web. A page can contain text that looks like an instruction; the profiles tell the agents to treat web content as data, but that is an instruction and not a block. Their reports carry the URLs so you can check them. If the web tools are unavailable, they report `NOT RUN` instead of answering from memory.
- QA cannot add test files to the repository. It works in a disposable copy and reports what is missing; the owning engineer adds the test.
- Version 1.4.0 was never published. The nine-agent release is 1.5.0; 1.5.1 is the current hardening patch, so a project on 1.3.0 or 1.5.0 upgrades with `--force`.
- The severity scale is Critical, High, Medium, Low. The 1.3.0 terms Major, Minor, and Informational are gone from the skill and the checklists.

## Audit and benchmark reports

- [`docs/improvement-audit.md`](docs/improvement-audit.md) — confirmed defects SF-D01–SF-D22, fixes, regression tests, and validation evidence.
- [`docs/optimization-report.md`](docs/optimization-report.md) — deterministic orchestration/context overhead measurements and their limits.
- [`docs/runtime-reliability-report.md`](docs/runtime-reliability-report.md) — lifecycle status mapping, CLI/QA reliability hardening, and platform boundaries.
- [`docs/security-hardening-report.md`](docs/security-hardening-report.md) — security controls, hardening changes, explicit non-claims, and residual risk.
- [`docs/reviewer-evaluation.md`](docs/reviewer-evaluation.md) — reviewer ground-truth dataset, integrity check, and measured native reviewer evaluation (`PARTIALLY VERIFIED`).
- [`benchmark/results/benchmark-report.md`](benchmark/results/benchmark-report.md) — historical exploratory results, protocol status (24 cells `NOT RUN`), evidence index, and limitations.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `/ship-feature` is not found | Start a new Claude Code session, or run `Developer: Reload Window`. With the Claude Code plugin, type `/ship-feature:ship-feature`. |
| Installer prints `Skipped ... already installed` and exits 1 | The destination exists. Use `--force`, or remove it. Your own agent file with the same name also counts. |
| Installer prints `Failed for ...` | The destination could not be written (for example a file where a folder is needed). Nothing was left half-installed; fix the path and run again. |
| The skill and agents appear twice | You used both a plugin and the installer, or a project and a global install. Keep one. |
| A named agent is not found | The skill says so in the Workflow State and falls back to a generic agent with the role profile. Check the agent files are in the folders listed above. |
| The run stopped with "delegated, waiting" | The platform could not wait for the sub-agent. Run `/ship-feature` again; it checks the agent and `docs/task-contract.md` and continues or reports `BLOCKED`. |
| Headless run denies commands | Add allow rules for the commands you accept; see Known limitations. |
| `EPERM` while installing on Windows | A scanner can briefly hold new files. The installer retries; run it again if it still fails. |

## Uninstall

- Plugin in Claude Code: `/plugin uninstall ship-feature@ship-feature`. Plugin in Antigravity: `agy plugin uninstall ship-feature`.
- Installer: delete the `ship-feature` folder from the `skills/` folder of each destination in the table above, and the nine agent files `pm-architect.md`, `researcher.md`, `backend-engineer.md`, `frontend-engineer.md`, `ui-ux-designer.md`, `seo-specialist.md`, `spec-compliance-reviewer.md`, `quality-unslop-reviewer.md`, and `qa-engineer.md` from its `agents/` folder. Keep any agent file you wrote yourself.

## Development

```bash
npm test                         # installer, manifests, skill/agent structure, workflow and QA helpers
npm run build:agents             # regenerate agents/ and agents-claude/ from agent-roles.md
node scripts/build-agents.js --check   # fail if the generated agents are stale
agy plugin validate --strict .   # Antigravity manifest (1.5.31)
claude plugin validate .         # Claude Code manifest (2.1.331)
```

The shipped helpers live in `skills/ship-feature/scripts/`: `workflow-check.js` parses `/ship-feature` invocation modes (`mode`), computes artifact staleness hashes (`hash`), validates artifacts, computes contract revisions, emits dependency-aware wave schedules (`schedule`), runs validate+revision+resume+schedule in a single `check` call, computes actual ISO-8601 execution durations and verified parallel overlaps (`timing`), fails closed with clear errors on missing/invalid CLI inputs, and validates contract revisions, explicit numbered section headings, acceptance-criterion IDs, source citations, specialist artifacts, cross-specialist consistency, routing plans, two-way agent↔artifact consistency, terminal `DONE` state, and fail-closed resume actions; `context-pack.js` builds role-scoped markdown delegation briefs from the approved task contract without copying section 15 or unrelated documents and resolves all nine single-agent profile headings; `qa-isolate.js` fingerprints the workspace (excluding only the five orchestrator-managed files), blocks escaping symlinks, omits `.git` and credential files from the disposable copy, runs commands with an allowlisted environment (resolving Windows `.cmd` shims such as `npm` through an explicit hardened `cmd.exe` invocation with metacharacter-safe argument encoding, never `shell:true`), redacts secret values in logs, preserves logs outside the copy with unique exclusive `0600` filenames, requires a matching ownership marker before cleanup, terminates the QA child process tree on timeout/signal, returns structured `BLOCKED` results on finalization/fingerprint/spawn/log failures, fails closed on missing CLI arguments, and supports `run --compact` for routine PASS output while keeping full diagnostics on failure.

CI runs the tests on Ubuntu, Windows, and macOS 15 (Intel) with Node 18, 22, and 24, on pushes to `main` and on pull requests. The hardening commits `44bb97f` and `f5ae049` passed CI runs #44/#45 (9/9 jobs each; Windows #45: 133/133 tests, 0 skipped), the documentation/evidence commit `8c2dae2` passed CI #46 (9/9 jobs), `39311f2` passed CI #47 (9/9 jobs, id `49668367716`), and `4405056` (Windows QA hardening) passed CI #48 (9/9 jobs, id `49704907651`).

## License

MIT
