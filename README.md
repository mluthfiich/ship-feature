# ship-feature

The `/ship-feature` skill for Claude Code and Antigravity (VS Code). One command orchestrates a feature from PRD to verification: PM/Architect, Backend, Frontend, two reviewers (spec compliance, plus code and security review in one pass), then QA, with a human approval gate before any implementation.

![ship-feature workflow: Plan, Approve, Build, Review, Verify, Report](assets/ship-feature-flow.svg)

## Install

Pick one method. Do not combine several methods for the same project.

### Claude Code (plugin)

```text
/plugin marketplace add mluthfiich/ship-feature
/plugin install ship-feature@ship-feature
```

Claude Code plugin commands are usually namespaced (`/ship-feature:ship-feature`). Whether plain `/ship-feature` also works has not been tested. If you want the plain `/ship-feature` command, use `npx` below.

### Antigravity (plugin)

```bash
agy plugin install https://github.com/mluthfiich/ship-feature
```

This is an `agy` CLI command. Whether a plugin installed through the CLI also shows up in Antigravity for VS Code has not been tested.

### npx (any platform, no plugin)

From the root of your project:

```bash
npx github:mluthfiich/ship-feature
```

This copies the skill to `.claude/skills/ship-feature/` (Claude Code) and `.agents/skills/ship-feature/` (Antigravity).

| Option | Effect |
|---|---|
| `--global` | install to `~/.claude/skills` and `~/.agents/skills`, for all projects |
| `--claude` | Claude Code only |
| `--antigravity` | Antigravity only |
| `--force` | overwrite an existing install (without it, an existing folder is skipped) |

After installing, start a new session in Claude Code, or run `Developer: Reload Window` in VS Code, then type `/ship-feature`.

Do not install globally and per project for the same project; two copies with the same name can shadow each other.

## Use

```text
/ship-feature [feature-prompt] [@path-to-prd.md]
```

The flow: analysis and `docs/task-contract.md`, stop and wait for you to reply `lanjut` (Indonesian for "continue"), Backend and Frontend implementation with TDD, spec review and a combined code and security review, then QA and a final report. Workflow state is kept in `docs/task-contract.md` so it can resume after a context change. The skill never commits, pushes, or deploys.

The approval word is `lanjut` (Indonesian for "continue"); an equally clear approval such as "continue" or "approved" also works. The skill's instructions are in English, except the frontmatter `description`, which stays in Indonesian, verbatim from the original spec.

## Requirements and limitations

- Node.js 18 or newer for the installer.
- The skill needs a platform that can spawn sub-agents. If none is available, the skill stops and asks your permission for a serial fallback; it does not pretend to run in parallel.
- Tested in Claude Code: discovery, invocation, approval gate, resume, review, remediation, and QA.
- Antigravity: tested only through the `agy` CLI in headless mode (`agy --print`), not in the VS Code panel. Observed: the skill is discovered, `/ship-feature` expands, the preflight runs, and the orchestrator calls `invoke_subagent`. Not observed: the orchestrator waiting for the sub-agent. In two headless runs (model `gemini-4-hydrogen-low`) the run ended right after the spawn, so `docs/task-contract.md` was never written and the approval gate was not reached. Whether the cause is the model or headless mode is unknown. Use the VS Code panel or an interactive session, and check that the contract file exists before you approve anything.
- Antigravity headless mode soft-denies shell commands that have no allow rule. On Windows (PowerShell) a `command(...)` rule must match the whole line, so use `command(regex:...)` in `permissions.allow`.
- Parallel execution has not been shown to overlap; the only thing observed is two agents launched in one batch.

## Uninstall

Delete the `ship-feature` folder from `.claude/skills/` and `.agents/skills/`.

## License

MIT
