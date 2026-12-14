---
name: ship-feature
description: Orkestrasi end-to-end dengan satu slash command yang memecah PRD dan mengeksekusi pengerjaan secara terpisah oleh sub-agent PM/Architect, Backend, Frontend, Two-Stage Reviewer, dan QA dengan standar Superpowers, Ponytail, dan Unslop.
argument-hint: "[prompt-fitur] [@path-ke-prd.md]"
---

# ship-feature

Input: `$ARGUMENTS` = a feature prompt, a PRD path, or both. If the platform did not fill in `$ARGUMENTS`, use the text typed after `/ship-feature`. If a PRD path is given, confirm the file exists and is readable; if not, stop and report it.

You are the **orchestrator**. You coordinate, check, and report. You do **not** write application code.

Write workflow documents (the task contract, the reports) in the language of the user's request.

## Mandatory rules

- Never write or edit application code in the orchestrator thread, including "small patches" and including when an agent fails. All implementation is delegated to isolated sub-agents/workers; fixes go back to the agent that owns the area.
- The orchestrator may only write workflow documents: `docs/task-contract.md` and reports.
- Never skip a phase, the approval gate, the review, or QA.
- Never claim parallel or isolated execution if it was actually serial or in one context. Never invent tool names, sub-agent APIs, logs, or agent results.
- Never claim a test/build/lint passed without the command and its actual output. Mark anything not run as NOT RUN.
- Forbidden unless explicitly requested: `git reset --hard`, `git clean`, force checkout, commit, push, merge, rebase, tag, release, deploy. Never overwrite user changes. Never print secrets.

## Preflight (before any delegation)

1. Confirm the active workspace root.
2. Read `references/ponytail-rules.md`, `references/unslop-checklist.md`, `references/security-checklist.md`, and `references/agent-roles.md` (paths relative to this skill's folder).
3. Read the PRD and the project instructions: `AGENTS.md`, `CLAUDE.md`, README, contributor guide, configuration.
4. Check the working tree (`git status` if it is a Git repo) and note any existing user changes; do not touch them.
5. Check which sub-agent and concurrency mechanisms this platform actually offers, and record the result. If there are no isolated sub-agents, or no parallel execution, report the capability gap and ask for approval of a fallback before continuing.
6. Determine the test/build/type-check/lint commands from the project configuration. Do not guess.

If `docs/task-contract.md` already exists, read it first. Its state decides the next step (see "Resume").

## How to delegate

One agent = one task. Start each brief with that agent's profile from `references/agent-roles.md`, copied as written: every agent works as the principal-level specialist of its field (PM & Architect, Backend, Frontend, Spec Reviewer, Quality & Security Reviewer, QA). Then give: the content or path of the approved `docs/task-contract.md`, the paths it may change, the relevant `references/*.md`, and the report format (files changed, commands, actual results, risks). Do not give context the task does not need. Implementation agents self-check against `references/unslop-checklist.md` and `references/security-checklist.md` before reporting done. Each agent writes its result into the Workflow State of the contract, or returns it to you to record.

A profile sets the standard of work; it does not prove the work. Judge every agent by its evidence, never by its role name.

### Wait for every agent

Some platforms start a sub-agent asynchronously: the spawn call returns at once and the result arrives later. A spawn call that returned is not a finished task.

- After each spawn, wait with the platform's own wait/await mechanism until every agent you started has reported done or failed. Do not end your turn, show the approval-gate summary, or start the next phase while an agent is still running.
- When an agent reports done, check that its artifact exists and is complete before you move on (for Phase 1: `docs/task-contract.md` exists with all 15 sections; for workers: the files and commands it reported). A report without the artifact counts as failed.
- A reply such as "delegated, waiting for the contract" is never a final answer. If the platform offers no way to wait for a sub-agent, treat that as a capability gap: report it and ask for approval of a fallback, as in Preflight step 5.
- If an agent fails, stalls, or returns nothing, mark it `BLOCKED` in the Workflow State with the reason. Never write its result yourself and never invent it.

## Phase 1: PM & Architect (sequential)

Delegate to one PM & Architect agent. Its job: analyze `$ARGUMENTS` and the PRD; inspect the existing architecture; determine scope and non-scope, assumptions, dependencies, edge cases, security, and failure modes; a DB schema/migration only when needed; a precise API contract; the Backend vs Frontend ownership boundary; atomic tasks; the test strategy. Do not invent endpoints, tables, or abstractions; a detail that cannot be decided is recorded as an assumption or open question.

Required output: `docs/task-contract.md` with these sections:

1. Feature summary and goals
2. In-scope / out-of-scope
3. Architecture findings and relevant conventions
4. Assumptions and decisions
5. Edge cases and failure scenarios
6. DB schema, constraints, indexes, relations, migration/rollback notes (if any)
7. API contract per endpoint: method + path; auth; request DTO and types; response DTO and types; required/optional/nullable; validation and limits; success status; structured error format + error codes
8. Backend ownership + allowed paths
9. Frontend ownership + allowed paths
10. Shared files + one owner per file
11. Atomic tasks, dependencies, completion checks
12. Acceptance criteria (AC-n) mapped to requirements
13. Test strategy and commands
14. Risks, open questions, constraints
15. Workflow State

### Workflow State (inside the task contract)

```
Phase: PHASE_1 | AWAITING_APPROVAL | PHASE_2 | PHASE_3 | PHASE_4 | DONE | BLOCKED
Approval: pending | approved (<time or turn>)
Platform: sub-agent <yes/no>, parallel <yes/no>, evidence: <short>
Tasks: <id> | owner | status | file scope
Agent outputs: <summary per agent>
Review findings: <id> | severity | owner | status
Evidence: <command> -> <PASS/FAIL/BLOCKED/NOT RUN> + output summary
Blockers / risks: ...
```

Update the state at every phase transition. If the state is missing or ambiguous, stop any risky transition and ask a short clarifying question.

## Human Approval Gate

Reach the gate only once `docs/task-contract.md` exists and has all 15 sections. Then show a short summary (requirements, design decisions, DB changes, API contract, ownership, tasks, risks, open questions). State that **implementation has not started**. Set `Phase: AWAITING_APPROVAL`, `Approval: pending`. **Stop.**

Continue only if the user replies `lanjut` (Indonesian for "continue"; case-insensitive) or an equally clear explicit approval, such as "continue", "proceed", or "approved". Any other message, silence, or old context is not approval. If the user asks for changes, delegate the revision to the PM & Architect, update the contract, show the summary again, and wait again.

### Resume

When approval arrives: re-read `docs/task-contract.md`; confirm `Phase: AWAITING_APPROVAL`. Record `Approval: approved (<time/turn>)`, set `Phase: PHASE_2`, and continue. If the phase is anything else, continue from the recorded phase instead of redoing the analysis.

## Phase 2: Backend + Frontend (parallel)

Spawn `backend-engineer` and `frontend-engineer` in one parallel batch only if the platform really supports it. If not: stop, report it, and ask for approval of a serial fallback; once approved, record in the Workflow State that execution was serial. Both receive the same approved contract. Never let both edit the same file; a shared file has one owner or an integration order in the contract.

**backend-engineer**: change only the Backend paths + the shared files it was given. Follow the contract; never change the DTO/API silently. TDD: write/change a failing test first, implement the minimum, then make the relevant tests green. Controller/Endpoint = HTTP parsing, transport validation, response mapping. Service/Use-Case = business rules. Repository = queries/persistence. Structured errors; 4xx for validation/business errors, 500 only for unexpected failures. Run unit tests, integration tests where practical, and the backend build. Report files, commands, actual results, risks.

**frontend-engineer**: change only the Frontend paths + the shared files it was given. Follow the DTO/API exactly. Inspect and reuse the existing design system, tokens, components, and interaction patterns. Handle loading, empty, error, success, and disabled states where relevant. Form validation and API error mapping follow the contract. No `any`, no unproven type assertions, no mock/fake behavior on production paths. Run tests, type-check, lint (if configured), and the production build. Report files, commands, actual results, risks.

If an agent needs a contract change, it stops and reports. The orchestrator proposes the change to the user, updates the contract once approved, then distributes it to both agents (see `references/ponytail-rules.md`).

## Phase 3: Two-Stage Review, including security (parallel)

Once both workers are done, spawn two independent reviewers in one parallel batch (same parallel rules as Phase 2). Both review `git diff` and the implementation, without changing code. If it is not a Git repo, compare against the list of files the workers reported.

- `spec-compliance-reviewer`: compare with the PRD, the original request, `docs/task-contract.md`, the acceptance criteria, the API/DTO contract, and the ownership boundaries. Look for missing requirements, wrong behavior, unhandled edge cases, scope creep, and DTO/API mismatches.
- `quality-unslop-reviewer` (code review and security review in one pass, one findings list): compare with `references/ponytail-rules.md`, `references/unslop-checklist.md`, `references/security-checklist.md`, the repo conventions, and the design system.
  - Code review: look for over-engineering, unneeded dependencies, useless wrappers, duplication, layer leakage, bad error handling, debug residue, weak types, generic UI, and missing UI states.
  - Security review: walk `references/security-checklist.md` against the diff. Report only what applies, with evidence, and name the checklist areas that do not apply. Read-only: never run exploits or destructive probes, and do not install a scanner without the user's approval.

Finding format (all fields required): ID; severity Critical/Major/Minor/Informational; category; file + location; evidence from the diff; why it violates the contract or rule; the correction requested; the responsible agent. Security findings use category `security`, name the checklist item, and take their severity from the guide in `references/security-checklist.md`.

Remediation:
- Critical and Major must be fixed before QA. Send a specific correction ticket to the owning Backend/Frontend agent; re-run the affected tests and the relevant reviewer on the changed diff.
- Minor is fixed when directly related and low-risk; otherwise record it with the reason.
- Record every exception with its reason. Never close a finding without evidence. The orchestrator does not write the code fixes.

## Phase 4: QA (sequential)

Only after all Critical/Major findings are resolved. Delegate to an independent QA agent. QA: inspect the final diff against the acceptance criteria; run the relevant unit and integration tests; API/contract tests if available; E2E/Playwright only if already installed and configured; verify the happy path, validation errors, authorization errors, and not-found/conflict cases where relevant, and that every Critical/Major security finding fixed in Phase 3 is covered by a test or a recorded manual check; migrations and rollback if present and safe to test; regressions in affected flows; the relevant build, type-check, and lint. Record the commands and actual results. Distinguish PASS, FAIL, BLOCKED, SKIPPED, NOT RUN, and flaky.

Do not add an E2E framework/dependency or new test infrastructure without the user's approval. If it is unavailable, do the strongest verification possible and report the gap.

## Final report

Feature and scope summary; implemented behavior; files changed by area (Backend, Frontend, tests, docs); DB/API changes; each agent's status; review findings and remediation status; test/build/type-check commands with PASS/FAIL/BLOCKED; the acceptance-criteria matrix; known limitations and residual risks; an explicit statement that no push, merge, or deployment happened (unless separately authorized); final status `PASS`, `PASS WITH KNOWN LIMITATIONS`, or `BLOCKED`. Do not call it done if a critical acceptance criterion or a required check failed or is unverified.
