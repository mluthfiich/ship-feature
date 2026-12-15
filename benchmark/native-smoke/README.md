# Native runtime smoke evidence

This directory records native runtime smoke attempts on the current source, separate from the reviewer ground-truth evaluation and the benchmark protocol. A smoke record is not a benchmark cell and does not count toward the pilot-first 12-cell / 36-run target.

## `phase1a-20261216/`

**Status: `PARTIALLY VERIFIED`.** One native Antigravity CLI 1.5.31 run of the current `pm-architect` role prompt completed Phase 1A on a disposable brownfield fixture and returned a valid 15-section lean draft contract.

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

**What this proves:** the current PM/Architect role prompt can execute natively, inspect the fixture read-only, and return a contract that the repository validator accepts. It also confirms the fixture baseline tests pass before the run.

**What this does not prove:** orchestrator behavior, the approval gate, the remaining eight roles, native subagent lifecycle/profile enforcement, Phases 2–4, Claude Code behavior, repeat-run stability, or any speed/token/quality superiority. A full native workflow E2E remains `NOT RUN`.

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
