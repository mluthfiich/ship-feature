# Execution modes

`/ship-feature` has three modes: `lean`, `standard` (default), and `full`. A mode changes how much discovery, research, reporting, and verification depth the run uses. It never changes the approval gate, the two independent reviewers, mandatory QA, the evidence bar, ownership rules, or fail-closed behavior.

## Parsing and recording

- Parse `$ARGUMENTS` once with `node scripts/workflow-check.js mode -- <arguments>` before anything else. That parser returns structured `mode`, `modeSource`, `featurePrompt`, and `prdPath`, removes the mode flag, accepts one `@path-to-prd.md` (including quoted paths with spaces), rejects duplicate or invalid modes, defaults to `standard`, and prints usage on error. On an error, show the usage and stop; do not guess a mode. Never pass raw `$ARGUMENTS` to any agent after parsing.
- Accept `--mode lean|standard|full` before the prompt as well as `--mode=lean`. The mode flag never becomes part of the feature prompt.
- Record `Mode: <mode>` in Workflow State before Phase 1 starts. A mode change is a workflow change: record it with the reason and tell the user. Do not silently lower the mode after approval; re-open the gate if routing or verification depth would shrink.
- The mode does not alter the contract revision. Material changes to sections 1 to 14 invalidate approval exactly as they do in every mode.

## What each mode changes

| Area | `lean` | `standard` | `full` |
|---|---|---|---|
| Discovery | Repository, PRD, project instructions, targeted docs. No broad scans. | Repository, PRD, conventions, direct dependencies, targeted official sources. | Deeper discovery across affected flows, compatibility, migration, and alternatives. |
| Research | Only when material uncertainty remains after repository evidence. Targeted questions and official sources. | When the feature depends on current facts, third-party APIs, standards, or a material architecture choice. Alternatives when relevant. | Same triggers as standard, with broader source comparison and explicit trade-off validation. |
| UI/UX and SEO | Compact specs for the affected surface only; still no invented components, tokens, metrics, or rankings. | Full applicable specs with states, accessibility, edge cases, and evidence. | Full applicable specs plus deeper responsive, accessibility, rendering, and measurement review. |
| Contract | Smallest complete contract; one-line justifications. | Normal contract depth; risks, assumptions, and open questions stated. | Same normal contract plus expanded edge cases and decision rationale. |
| Review snapshot | Changed files, diff, commands, contract, applicable specs. | Same plus direct dependencies and prior worker evidence. | Same plus explicit compatibility and blast-radius context. |
| QA | Targeted checks that cover the ACs, then affected regression checks, then the configured build/type-check/lint. Full suite once before reporting unless the configured command is the verification. | Same order; affected suites; full suite once before reporting. | Same order; full suite; broader regression and edge-case checks. |
| Reporting | Compact reports; short final report. | Compact role reports; normal final report. | Compact role reports; normal final report with fuller evidence. |

## Rules that never change

- Mandatory agents stay mandatory in every mode: `pm-architect`, `spec-compliance-reviewer`, `quality-unslop-reviewer`, and `qa-engineer`. Review and QA cannot be marked `NOT_APPLICABLE`.
- Every non-trivial claim needs evidence: a file and line, a command with real output, or a validated artifact. Missing checks are `NOT RUN`.
- The mode never justifies skipping a security fix, an acceptance criterion, an independent review, or the human approval gate.
- Lean means narrower scope, not weaker proof. If a lean run discovers material risk, raise the depth, tell the user, and record why.
- Full mode deepens discovery, risk/compatibility analysis, review, and regression/edge-case verification; it does **not** automatically trigger an unrelated whole-repository audit unless the user or PRD explicitly asks for one.
- Legacy compatibility: historical contracts that have no `Mode:`, `Routing:`, or `Artifacts:` block default to `standard` mode and keep legacy applicability rules while still failing closed on missing files, invalid formats, and revision drift. Any contract with `Mode:`, `Routing:`, or `Artifacts:` requires valid `sha256:<short>` hashes on every `COMPLETED` specialist artifact.
- Dependency-aware earliest-safe-start scheduling: declare explicit specialist/task dependencies in contract section 12 (`Specialist dependencies:` for Phase 1 specialists and `Task graph:` for implementation tasks) and explicit API readiness in section 7 (`API status: AGREED | PARTIAL | UNRESOLVED | NOT_APPLICABLE`) so they bind to the contract revision. All cross-worker dependency edges and all ancestor/descendant path-overlap conflicts are preserved and checked against the entire active Phase 2 set (both `IN_PROGRESS` and ready workers). Scheduling operates at agent level while validating every declared task edge. Never relaunch an `IN_PROGRESS` agent, and never automatically retry `FAILED`, `BLOCKED`, or `INTERRUPTED` work—require explicit recovery assessment (unrelated independent work may proceed under failure isolation only where independence is proven, and phase gates never advance while required work is unresolved). Use `scripts/workflow-check.js schedule . --explain` for concise plan diagnostics. When the host lacks stable concurrency, fall back to serial execution automatically (`Parallel: NO` + reason) without asking for an extra human approval round-trip. Never claim parallelism without dependency-permitted overlapping ISO-8601 timezone-aware timestamps verified via `scripts/workflow-check.js timing` (`longestAgent`, `activeUnionMs`, `allowedParallelPairs`, `unexpectedOverlaps`).
- Token awareness is honesty, not estimation: record mode, agents run vs `NOT_APPLICABLE`, context-pack roles/sections, reused artifacts and hashes, discovery scope, whether a full-repo scan was needed, actual timing from `scripts/workflow-check.js timing` (or `NOT AVAILABLE`), and `Token usage: NOT AVAILABLE FROM RUNTIME` unless the runtime supplies real counts. Never invent token savings, speed percentages, or benchmark claims.
