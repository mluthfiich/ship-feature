# Ponytail Rules: Code Simplicity & Anti-Overengineering

Applies to every agent in every phase and every mode (lean, standard, full). Goal: the simplest code that fully solves the actual problem, with no over-engineering, unnecessary abstractions, redundant dependencies, or avoidable complexity. Simplicity decides how you build; it never lowers what you must build (see Non-Negotiable Safeguards).

Working loop: **Understand → Reuse → Simplify → Implement → Verify.**

## Necessity First (YAGNI)

Before writing anything, answer these from the code and the approved contract:

1. Does this feature or component need to exist for an acceptance criterion?
2. Does the codebase already solve it?
3. Can an existing function or component be modified instead?
4. Is the abstraction needed today, or is it future-proofing?
5. Does it solve the actual requirement or an imagined one?
6. Is the configuration option or extension point used by a caller today?
7. Does the change widen scope past what the contract approved?

Build nothing the approved contract does not require: no feature, abstraction, dependency, architecture change, or extra acceptance criterion without a concrete need. Every significant addition names its basis: a requirement, a technical constraint, or evidence in the codebase.

## Reuse Before Rebuilding

- Search for existing functions, utilities, hooks, components, services, repositories, types, and patterns, in the changed module and its neighbours, and follow the project's conventions.
- Reuse validated dependencies and native platform capabilities.
- Never add a replacement for an implementation that is already sufficient, and never duplicate logic that exists.
- Reuse only what fits: confirm the candidate's semantics and contract match your need. Forced reuse is a defect too: one utility stretched over different business needs, a shared component grown special-case flags, or modules merged to save files. Prefer the right reuse, not the most reuse.

## Simplest Correct Implementation

Pick the first option that preserves correctness, maintainability, security, and every acceptance criterion:

1. No code, when the requirement does not need it.
2. An existing implementation or utility.
3. The standard library.
4. A native platform capability.
5. An already-installed dependency.
6. A small direct implementation.
7. A new abstraction or dependency, only with a concrete requirement that justifies it.

Optimize for minimum unnecessary complexity, not minimum line count.

## Anti-Overengineering

Reject, unless a concrete requirement today justifies it:

- A factory, interface, or registry with one implementation and no real boundary.
- Extra service, manager, provider, or adapter layers.
- A generic framework for one use case; configuration that never changes; speculative extensibility.
- A wrapper that adds no behavior; duplicate utilities or business logic.
- A dependency added to save a few lines.
- State, hooks, effects, or component hierarchy the behavior does not need.
- Defensive code that repeats a guarantee the caller or type system already gives (trust-boundary validation is not this; see Safeguards).
- Architecture changes unrelated to the feature.

A pattern that solves a real problem is fine. Do not call an abstraction over-engineering only because it adds a few lines, and do not call legitimate complexity slop because a simpler-looking version exists.

## Readability Over Cleverness

Prefer straightforward control flow, clear names, small focused functions, explicit logic when easier to read, and existing conventions. Avoid nested ternaries, cryptic one-liners, deep callback nesting, needless indirection, and over-compressed code. Fewer lines are not automatically simpler.

KISS signals to fix: a function that does several unrelated jobs; nested conditionals a reader must trace; indirection or a wrapper that hides rather than removes work; an option nobody sets; error handling repeated where one handler at the boundary does the job. Short is not simple: choose readability, correctness, and maintainability over line count.

## DRY and WET

Duplicated knowledge and duplicated implementation are different things.

- **DRY applies to knowledge**: one business rule, validation rule, constant, or contract shape has one source of truth, meaning one place that defines it. Two copies of the definition that must change together are a defect; reference the one source.
- **DRY does not remove enforcement**: a rule is defined once, but each trust boundary still runs its own check. Frontend validation never replaces backend validation, and the backend check is never dropped because a form already makes it. The checks may share the definition (a schema, a constant, a contract) and still be separate implementations.
- **WET applies to implementation**: code that only looks alike may stay duplicated. Two copies may stay separate. A third copy is a prompt to evaluate reuse, not an order to abstract.

Merge or extract only when all five hold: same business rule; related lifecycle and reasons to change; same contract and needs; the shared version is simpler, with no flags or branches per caller and no new cross-module dependency; a change to one cannot break the other. A shared invariant alone is not enough. If any fails, or coupling or complexity would grow, keep the copies.

Keep intentional duplication when the modules differ in business need or lifecycle and are expected to evolve apart, when one shared helper would need extra parameters and conditionals, or when sharing would add a cross-domain dependency or let a local change leak. Record the reason only when the decision is material. WET never excuses copying a rule that needs one source of truth.

## SOLID as a Design Lens

SOLID is a way to evaluate a design, never a mandate to add interfaces, factories, services, repositories, or layers. Raise a point only when it explains a real problem in the code under review; otherwise mark it NOT APPLICABLE.

- **S, single responsibility**: does the module or function change for one coherent reason? Split only when the split removes a real tangle (unrelated concerns, unrelated changes forced together), not to make small functions.
- **O, open/closed**: add an extension point only for a variation that already exists or a change pattern already seen. No plugin system, strategy registry, or hook for a hypothetical.
- **L, Liskov substitution**: a subtype or implementation must honor the parent contract: no stronger preconditions, no broken postconditions or invariants. NOT APPLICABLE where nothing is substitutable.
- **I, interface segregation**: flag a consumer forced to depend on methods it never uses when that causes real coupling. Do not pre-split interfaces.
- **D, dependency inversion**: keep business logic off infrastructure details where isolation, testing, or swapping is actually needed. An interface between two classes with one implementation and no boundary is not inversion.

## Root-Cause Fixing

For a bug: trace the affected execution path, its callers and shared dependencies, find the underlying cause, fix it at the narrowest correct location, then verify the callers and the regression cases. Do not patch symptom after symptom when one root-cause fix is enough.

## Systematic Debugging

For any bug, failing test, or unexpected behavior:

1. Reproduce it with the smallest reliable reproduction and record what you observed.
2. Write the failing regression test first and confirm it fails because of the defect, not because of setup or a typo (RED).
3. Prove the root cause by tracing the affected execution path, its callers, and shared dependencies; state the hypothesis and the evidence for it before editing.
4. Fix at the narrowest root-cause location; do not patch symptoms or add speculative fallbacks.
5. Re-run the reproduction and the regression test (GREEN), then the affected checks.

If three attempted fixes do not resolve the cause, stop, report what you tried and what the evidence shows, and ask the orchestrator for direction instead of trying a fourth speculative patch. Keep the reproduction and regression test; never delete a failing test to make the suite green.

## Test-First (TDD)

For every behavior change, use the RED → GREEN → REFACTOR loop:

- RED: write one focused test that fails because the behavior is missing or wrong; run it and keep the actual failure summary. Do not pipe the run through a filter that can hide a failure (`| grep`, `| head`): a RED nobody can see is not evidence.
- GREEN: write the minimum production code that passes; never edit the test expectation to fit an implementation bug.
- REFACTOR: keep the test green while removing duplication and improving names; rerun the affected tests.

Record `TDD RED: <command> -> fail` and `TDD GREEN: <command> -> pass` (or the equivalent) in the report. Docs-only, configuration-only, generated-file, or purely structural changes with no runnable behavior test state the reason instead of inventing a RED step. Never claim test-first without command evidence.

## Dependency Discipline

Before adding a dependency, state why existing code, the standard library, or native capability is insufficient; what concrete functionality it provides; and its maintenance, compatibility, and security implications. No dependency just to save a few lines.

## Non-Negotiable Safeguards

Simplicity is never a reason to drop: input validation at trust boundaries; authentication or authorization; security controls; error handling that prevents data loss; database integrity and transactions; required concurrency protection; accessibility; logging needed to diagnose production failures; backward compatibility the contract requires; required tests and acceptance criteria. Never remove validation, error handling, tests, or security to shrink code. Reject a simplification that causes a measurable performance, reliability, or security regression.

## Implementer Report (non-trivial changes)

Add one compact `DECISIONS` entry: existing code or utilities reused; new functions, modules, abstractions, or dependencies and why; duplication kept or removed and why; a SOLID consideration only when the design change is material; complexity deliberately avoided; commands actually run and their results; unresolved limits. Skip it for trivial edits. Leave a runnable test or verification for every non-trivial change.

## Shortcut Markers

A deliberate shortcut with a known limit gets one code comment: `shortcut: <the limit>, <when to upgrade>` (for example `shortcut: one global lock, move to a per-account lock when contention is measured`). Use it only for a real shortcut, never for every simple decision. Older `ponytail:` markers still count. A reviewer does not flag a marked shortcut unless its upgrade trigger already holds or its limit is unsafe today. A marker without an upgrade trigger is flagged `no-trigger`; a marker with no limit or no text is malformed and reported as a defect, not accepted debt.

## Contract-First Boundary

- `docs/task-contract.md` is the source of truth for the feature's scope.
- Never change a DTO structure, endpoint, schema, validation rule, or error code without updating the contract.
- A contract change is proposed, explained, approved by the user, then distributed to all agents. The contract is updated before implementation continues.
- Backend and Frontend do not make their own contract assumptions. If the contract is unclear, stop and ask.

## Strict Layer Separation

| Layer | Allowed | Not allowed |
|---|---|---|
| Controller / Endpoint | HTTP parsing, transport validation, auth context, response mapping | Business workflows, complex DB queries |
| Service / Use-Case | Business rules, orchestration, domain decisions | HTTP request/response, query details |
| Repository / Data Access | Queries and persistence | HTTP responses, business/presentation logic |

Follow the layer names the project already uses. Do not impose a new architecture.

## Explicit Error Handling

- Error responses are structured and predictable; keep the project's convention when it is sound.
- Validation and business errors map to the right 4xx status, not 500. 500 is only for unexpected server failures.
- No empty catch, no swallowed exceptions.
- Never leak stack traces, secrets, or internal details to the client.

## Atomic Small Diffs

- Make the smallest change that is still complete, limited to the feature.
- No unrelated refactors, no mass formatting.
- No speculative abstractions: interfaces, factories, managers, providers, registries, adapters, event buses, generic CRUD, "for later" configuration only when there is a real need today.
- Reuse existing utilities/components before creating new ones.
- A new dependency only with a measurable need and a written justification.
- Preserve existing user changes.

## Verification

- Never claim a test/build/lint passed without the command and its actual result.
- Rerun an affected check after your last relevant edit; earlier output is stale, not evidence.
- Label each check so it can be read without context: PASS (ran and passed), FAIL (ran and failed), BLOCKED (cannot run in this environment), NOT RUN (not attempted), NOT APPLICABLE (does not apply here; say why), or PARTIALLY VERIFIED (some checks ran and some did not; name which and why).
- Never change a test so it always passes, or delete an assertion to hide a bug.
- A flaky or failing test is reported and analyzed, not ignored.
