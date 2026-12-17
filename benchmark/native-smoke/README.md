# Native runtime smoke evidence

This directory records native runtime smoke attempts and current-head native E2E attempts, separate from the reviewer ground-truth evaluation and the benchmark protocol. A smoke record is not a benchmark cell and does not count toward the pilot-first 12-cell / 36-run target.

**Status at `d3fcdbc` (2026-12-16, historical; later native E2E at `d517fdf` is in `docs/operations-guide.md` §8, current HEAD status in `docs/release-evidence.md`):** full native E2E at committed baseline `d3fcdbc` was **`BLOCKED`** by real HTTP 429 quota limits on both runtimes (Antigravity real `/ship-feature --mode lean` request: `RESOURCE_EXHAUSTED`, usage 0; Claude Code probe: weekly `usage_limit_reached`). The historical isolated Phase 1A PM/Architect smoke on `8c2dae2` remains **`PARTIALLY VERIFIED`** and is kept separate.

## `live-e2e-head-d3fcdbc-20261216/`

**Status: `BLOCKED`.** A current-head native E2E attempt and deterministic checks on committed baseline `d3fcdbc` (package `1.5.2`) were recorded in this directory. The real workflow attempt did not reach orchestration.

| Field | Value |
|---|---|
| Source head | `d3fcdbc9843b272f4f283894d3837dfde4a4a5f3` |
| Scope | Current-head standalone native E2E attempt (`/ship-feature --mode lean`), runtime preflight/quota evidence, official validators, CI #58, local tests, and dataset integrity |
| Runtime / model | Antigravity CLI **1.5.32** (auto-updated from 1.5.31, which the 12 historical reviewer runs used) and Claude Code 2.1.331 probes |
| Fixture | Disposable git-initialized Node.js HTTP notes fixture; installed via `node scripts/install.js --antigravity --force` (only `.agents/` installed; no contract or source changes) |
| Antigravity light probe | `SUCCESS` — response `OK.\n`, 4.124199 s, 14,702 total tokens (input 14,673; output 29; thinking 26) |
| Antigravity real E2E request | `BLOCKED` — HTTP 429 `RESOURCE_EXHAUSTED`, retryable true, 0 s, 1 turn, usage 0 (`input`/`output`/`thinking`/`cache_read` all 0). "Individual quota reached… Resets in 3h16m12s." No aggressive retry attempted |
| Antigravity quota snapshot | Gemini weekly 0% (reset `2026-12-16T14:39:59Z`); Gemini five-hour disabled; Claude/GPT weekly 0% (reset `2026-12-16T17:05:38Z`); Claude/GPT five-hour disabled |
| Claude Code probe | `BLOCKED` — HTTP 429 `usage_limit_reached` (weekly limit), reported reset `2026-12-17 07:00 Asia/Jakarta`; zero tokens |
| Orchestration outcome | No contract, approval gate, implementation, review, QA, or workflow artifact was produced |
| Official validators | `claude plugin validate .` 2.1.331 exit 0 `Validation passed with warnings` (marketplace `plugins[0].logo` unknown field ignored at load time; `ICON_MISSING` square PNG/JPEG icon); `agy plugin validate --strict .` 1.5.32 exit 0 passed (generic icon notice; 1 skill, 9 agents) |
| Deterministic checks | Local macOS Node v24.22.1 `npm test`: **157 tests, 151 pass, 0 fail, 6 Windows-only skipped**, duration `2480.559208` ms; `node scripts/build-agents.js --check`: exit 0 (`agent files are up to date`); CI #58 (`49760798894`): success, 9/9 jobs, Windows Node 24 job `153294937206`: **157 tests, 157 pass, 0 fail, 0 skipped** |
| Dataset integrity | `check-dataset.js` exit 0, `status: VERIFIED`, 12 historical Antigravity runs, adjudication coverage `PARTIALLY VERIFIED`, cross-runtime `BLOCKED` (0 Claude Code / 12 Antigravity) |

**What this proves:** the current committed baseline's deterministic suite/validators pass, CI #58 passed 9/9 jobs, a light Antigravity probe works, and both runtimes reject real workflow requests with real HTTP 429 quota errors at this time. It also captures the exact blocker without fabricated results.

**What this does not prove:** native E2E behavior at `d3fcdbc`. No orchestration, approval gate, implementation, reviewers, QA, or current-head native artifacts exist. It does not exercise platform tool-allowlist enforcement or `inheritMcp: false` at runtime, and it does not replace or re-score the historical reviewer evaluation or the historical Phase 1A smoke.

### Files

- `status.json` — machine-readable status, attempt, runtime preflight/quota, validators, and historical-evidence reference.
- `ci-run-58.json` — GitHub Actions CI run #58 metadata (head `d3fcdbc`, 9/9 jobs success).
- `local-macos-npm-test.out` — local macOS Node v24.22.1 `npm test` log (157 tests: 151 pass, 6 Windows-only skipped; exit 0).
- `agent-check.out` — `node scripts/build-agents.js --check` output (exit 0).
- `claude-plugin-validate.out`, `antigravity-plugin-validate.out` — official validator outputs.
- `claude-probe.out`, `agy-probe.out`, `agy-probe-prompt.txt`, `agy-usage.txt` — runtime probes and quota snapshot.
- `agy-e2e.json`, `agy-e2e.err`, `prompt.txt`, `fixture-package.json`, `install.log` — blocked real workflow attempt and fixture/install metadata.

## `phase1a-20261216/` (historical, pre-`d3fcdbc`)

**Historical status: `PARTIALLY VERIFIED`.** One native Antigravity CLI 1.5.31 run of the `pm-architect` role prompt at historical head `8c2dae2` completed Phase 1A on a disposable brownfield fixture and returned a valid 15-section lean draft contract. This evidence predates historical baseline `d3fcdbc` and is retained separately; it is not current-head full E2E.

| Field | Value |
|---|---|
| Source head | `8c2dae2f1612534f810a1f509d4bdf7185549630` |
| Agent source | `agents/pm-architect.md` (sha256 `df6191ab...`) |
| Runtime / model | Antigravity CLI 1.5.31 / Gemini 4 Neon (High), `gemini-4-neon-high` |
| Profile | Temporary main-agent variant `rgt-pm-architect`; identical role body and `[read_file, send_message]` tools. Subagent-only profiles were not loadable through `agy --agent`. |
| Fixture | Disposable bookmark API: Node.js 20+ ESM, `node:http`, in-memory store, zero dependencies, 2 baseline tests |
| Method | Lean mode; PM Discovery Brief with the feature request; one non-interactive `agy -p` turn with structured JSON output |
| Result | Exit 0, CLI `SUCCESS`, 92.662735 s, one turn, 29,684 total tokens (input 15,956; output 13,728; thinking 8,552; cache read 8,338) |
| Contract | 15 sections, 9-agent routing plan, 8 ACs; `workflow-check.js validate task-contract` returned `ok: true`, sha256 `a0e0c9c3744f`, revision `rev-a0e0c9c3744f`, zero warnings |
| Writes | No tracked fixture `src/` or `test/` file changed; the runner extracted and wrote `docs/task-contract.md` |

**What this proves:** the historical PM/Architect role prompt at `8c2dae2` could execute natively, inspect the fixture read-only, and return a contract that the repository validator accepts. It also confirms the fixture baseline tests passed before the run.

**What this does not prove:** orchestrator behavior, the approval gate, the remaining eight roles, native subagent lifecycle/profile enforcement, Phases 2–4, Claude Code behavior, repeat-run stability, or any speed/token/quality superiority. Current-head full native workflow E2E at `d3fcdbc` is **`BLOCKED`** by HTTP 429 limits on both runtimes — see `live-e2e-head-d3fcdbc-20261216/`. Historical in-session full E2E and the 12-cell in-session pilot also predate `d3fcdbc` and are reported separately.

### Files

- `run.json` — raw structured CLI output.
- `prompt.txt` — exact PM Discovery Brief.
- `contract.md` — contract extracted from the returned response.
- `validation.txt` — fixture baseline tests plus validator/revision output.
- `status.json` — machine-readable record and limitations.
- `fixture/` — inert copy of the fixture baseline used for the run. Its test is stored as `test/bookmarks.test.js.txt` so the repository-root `node --test` does not discover and run it; rename it back to `.js` when reproducing.

### Reproduction outline

1. Copy `fixture/` to a disposable directory, rename `test/bookmarks.test.js.txt` back to `test/bookmarks.test.js`, and initialize Git.
2. Create a temporary main-agent variant with the body of `agents/pm-architect.md` and tools `[read_file, send_message]`.
3. Run `agy --agent <variant> --model gemini-4-neon-high --output-format json --print-timeout 300s -p "$(cat prompt.txt)"` from the fixture.
4. Extract the contract from the response, then run `node skills/ship-feature/scripts/workflow-check.js validate task-contract <contract> --compact`.
5. Remove the temporary agent variant.
