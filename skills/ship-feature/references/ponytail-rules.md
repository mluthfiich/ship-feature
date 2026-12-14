# Ponytail Rules

Applies to every agent in every phase.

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
- Never change a test so it always passes, or delete an assertion to hide a bug.
- A flaky or failing test is reported and analyzed, not ignored.
