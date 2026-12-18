# Audit checklist

The third lens of the `quality-unslop-reviewer`, next to code quality and security. It runs in the same pass and the findings go in the same list, with category `audit`. Read-only.

## Scope

- Default: the blast radius of the change. That is the changed files, everything that calls or depends on them (search for usages), and the tests around them.
- The whole repository only when the user asked for an audit of the repo (the word "audit" in the request or the PRD). Say which scope you used. For a whole-repository audit, map the README, entry points, configuration, and deployment files first; state the expected load the project documents and the parts you did not read.
- Never run exploits or load tests, never change a file, and do not install a tool without the user's approval. A command the project already supports, such as its own test or audit command, may be run.
- For a requested whole-repository audit, have the orchestrator run `node scripts/workflow-check.js debt . --compact` and use its marker ledger; it scans comment markers in tracked or unignored files (`shortcut:` and older `ponytail:`), flagging missing triggers and malformed markers.

## What to look for

- **Bugs**: wrong logic, null, empty, and error paths that are not handled, off-by-one, races, swallowed errors, wrong status codes.
- **Failure under real load**: state shared between requests or processes, and in-memory locks, caches, or counters that only work with one instance; races on shared state; queries or lists with no limit or pagination, N+1 queries, work in a loop that could be batched, calls without a timeout, retries without backoff, caches or collections that only grow, leaked handles, connections, or listeners, blocking calls in a request path, retried operations that are not idempotent.
- **Risky code without tests**: conditional branches, loops, parsing, money, security logic, data writes, state transitions, error handling, and boundary values, with no test, or with a test that cannot fail. For each, ask what mutation would survive the tests that exist; one test that catches a real defect beats many that only touch the code. Do not ask for coverage for its own sake.
- **Slow paths**: the same expensive work repeated, a filtered or sorted query with no matching index (judge it from the query shape), large payloads, awaits in sequence that could run together.
- **Dependencies**: unused, duplicated, unmaintained, or added without a concrete requirement; package-manager audit results when the project's tooling already supports one (license and vulnerability details stay under `references/security-checklist.md`).
- **Architecture complexity and technical debt**: layers, adapters, configuration, or indirection with no requirement today; circular dependencies between modules; a module doing unrelated jobs; business rules in the wrong layer; duplicated concepts. Report with concrete maintenance or failure evidence, not taste.
- **Delete, merge, or split**: dead code, unused exports and dependencies, duplicated logic, a function or file that does several jobs. Only with evidence: verify a candidate is unused by searching the whole tree, including tests, fixtures, scripts, configuration, and dynamic references, and say what you searched.
- **Shortcut markers**: a `shortcut: <limit>, <upgrade trigger>` comment (see `references/ponytail-rules.md`) is intentional debt, not a finding, unless its trigger already holds or the limit is unsafe now. In a repository audit the user asked for, list every marker as a debt row: file and location, the shortcut, its limit, its trigger. Mark missing triggers `no-trigger`; a marker with no limit or no text is `malformed` and reported as a defect, not accepted debt. Do not invent debt and do not mark an ordinary simple choice as debt.
- **Security**: report it under `references/security-checklist.md`, not a second time here.

## Report each finding

All fields are required: ID; severity; rank (1 is fix first); file and location; what breaks, when, and for whom, in one or two plain sentences without jargon; the evidence you saw (code, or the query shape); the suggested fix; the responsible agent (Backend or Frontend).

- Do not invent numbers. Judge load against what the project says it expects; when it says nothing, write "with many rows" instead of a request rate you did not measure.
- Every finding carries a concrete reproduction scenario: the input or state, and the wrong result it produces. If you cannot state one, it is not a finding.
- Say what you could not check.
- Do not pad the list. A clean audit is a valid result, and a finding without evidence is noise.

## Severity

Calibrate every audit finding by **impact, likelihood/trigger preconditions, and affected scope**—never inflate routine robustness or style issues into Critical or High:

- **Critical**: data loss, data corruption, or an outage reachable under normal production use with no unusual preconditions.
- **High**: demonstrably wrong business/calculation results, broken core contract behavior, or a failure triggered reliably under normal growth/inputs.
- **Medium**: real but bounded defect (wrong HTTP status on edge error, incomplete test coverage, fragile/slow path, or out-of-scope file edit) that does not corrupt data or cause an outage today.
- **Low**: cleanup, readability, or minor defense-in-depth candidates.

## What happens to a finding

- Caused or made worse by this change (in the diff, or newly reachable because of it): Critical and High are fixed before QA, like any other finding.
- Already there and not touched by this change: record it in the contract as `pre-existing`, do not fix it inside this feature, and list it in the final report. For a Critical one, say so prominently and ask the user whether to open a separate task.
