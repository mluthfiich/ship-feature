# ship-feature

The `/ship-feature` skill for Claude Code and Antigravity (VS Code). One command orchestrates a feature from PRD to verification with six specialist sub-agents: PM & Architect, Backend, Frontend, two reviewers (spec compliance, plus code and security review in one pass), and QA, with a human approval gate before any implementation.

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

After installing, start a new Claude Code session, or run `Developer: Reload Window` in VS Code, then type `/ship-feature`.

### Antigravity CLI (plugin)

```bash
agy plugin install https://github.com/mluthfiich/ship-feature
```

This is an `agy` command. Whether a plugin installed through the CLI also shows up in the Antigravity panel in VS Code has not been tested.

## Use

```text
/ship-feature [feature-prompt] [@path-to-prd.md]
```

The skill never commits, pushes, merges, or deploys. Its instructions are in English, except the frontmatter `description`, which stays in Indonesian, verbatim from the original spec.

### The six agents

| Agent | Phase | Can edit files | Responsibility |
|---|---|---|---|
| `pm-architect` | 1 | only `docs/task-contract.md` | Analyze the request and PRD; write the task contract: scope, API contract, ownership, atomic tasks, acceptance criteria. Never implements. |
| `backend-engineer` | 2 | Backend paths in the contract | Test-first implementation, layer separation, structured errors. |
| `frontend-engineer` | 2 | Frontend paths in the contract | Implementation in the existing design system, all UI states, accessibility. |
| `spec-compliance-reviewer` | 3 | no (read-only) | Traces each requirement to code and test; finds missing, wrong, and extra behavior. |
| `quality-unslop-reviewer` | 3 | no (read-only) | Code quality (Ponytail, Unslop), security, and audit, in one pass with one findings list. |
| `qa-engineer` | 4 | no (read-only) | Independent verification against the acceptance criteria with real commands. Reports defects; never fixes them. |

The role text lives in one file, `skills/ship-feature/references/agent-roles.md`. The agent files for each platform are generated from it (`npm run build:agents`) and a test fails if they drift. Tool limits are set per platform: reviewers and QA have no edit or write tool.

### The four phases and the approval gate

1. **PM & Architect** writes `docs/task-contract.md`, then the workflow stops at the **approval gate**. Nothing is implemented yet.
2. You reply `lanjut` (Indonesian for "continue"); `continue`, `proceed`, and `approved` also work. A message from an agent or an automatic notification is never approval. If you ask for changes, the contract is revised and you are asked again.
3. **Backend and Frontend** implement in parallel where the platform supports it, each inside its own paths.
4. **Two-stage review**: spec compliance, and quality plus security plus audit. Critical and Major findings are fixed and re-reviewed before QA.
5. **QA** verifies and the orchestrator writes the final report with the commands and their real output.

### Audit

The audit is built into the same review pass, so there is no separate command. It looks for bugs, failure under real load (unbounded queries, N+1, missing timeouts, leaks), risky code without tests, slow paths, and code that can be deleted, merged, or split. Each finding is ranked and explained in plain language: what breaks, when, and for whom.

- **Scope.** By default the audit covers the blast radius of the change: the changed files, what calls or depends on them, and the tests around them. It covers the whole repository only when your request or PRD asks for an audit of the repo, for example `/ship-feature audit the repo and add X`. The report states which scope was used.
- **What blocks.** A Critical or Major finding caused or made worse by the change is fixed before QA. A finding that was already there is recorded as `pre-existing`, is not fixed inside the feature, and is listed in the final report. For a Critical one you are asked whether to open a separate task.
- **Read-only.** The audit never changes a file, runs an exploit or load test, or installs a tool. The checklist is `skills/ship-feature/references/audit-checklist.md`.

### Resume

State is kept in `docs/task-contract.md` (the `Workflow State` section: phase, approval, one line per agent with its id and status, tasks, findings, evidence). Running `/ship-feature` again in the same project reads it and continues from the recorded phase. A phase that was left running is checked first: if its agent finished and its output is complete, the workflow continues; if the agent is gone or produced nothing, the state becomes `BLOCKED` and you are asked.

### Inspect agent execution

- The `Agents:` line in the contract lists every agent, its returned id or reference, start and end time, and status.
- Antigravity CLI: the `/agents` panel shows each sub-agent as running, done, error, or killed; Enter opens its detail view.
- Claude Code: `claude plugin details ship-feature` lists the plugin's agents. Background agents report back with a completion notification.
- Parallel execution is claimed only when the recorded start and end times of two agents overlap. Otherwise the report says "overlap not verified".

## Verification status

Last checked against Claude Code 2.1.346 and `agy` 1.5.30 on Windows.

| Area | Status |
|---|---|
| Installer (flags, destinations, protection, rollback), manifests, skill and agent structure | **Verified** by the automated tests (`npm test`) |
| Claude Code plugin manifest | **Verified** with `claude plugin validate .` (passes; sees the skill and six agents) |
| Antigravity plugin manifest | **Verified** with `agy plugin validate --strict .` (passes; sees the skill and six agents) |
| Claude Code: skill, approval gate, resume, review, QA | **Verified** in an earlier end-to-end run on a sample feature, before the agents were made native |
| Claude Code: the six native agents invoked by the skill | **Not tested** |
| Antigravity CLI headless: skill discovery and `/ship-feature` | **Verified** |
| Antigravity CLI headless, Phases 1 and 2: `pm-architect` and `backend-engineer` invoked by name, the orchestrator waited, the 15-section contract was written, the run stopped at the gate, and after approval the implementation passed the orchestrator's own `npm test` | **Verified once**, on one sample feature with `gemini-4-hydrogen-medium` |
| Antigravity CLI headless, Phase 3: both reviewers launched in one batch and recorded as `running` | **Partially verified**: the run ended before they reported, so reviewer completion is not shown |
| Antigravity CLI headless: Phase 4 (QA), resuming a phase left `running`, the final report | **Not run** |
| Antigravity panel in VS Code | **Not tested** |
| Parallel execution actually overlapping | **Not verified** |
| Tests on Ubuntu, Windows, and macOS with Node 18, 22, and 24 | **Verified** in GitHub Actions: 9 of 9 jobs passed on the first run, and again on the commit that added the audit (`1bf09d2`) |
| Audit in the review pass (checklist, reviewer profile, skill wording) | **Partially verified**: structure and wording by the tests; behavior checked once by a reviewer on a sample with planted flaws (7 of 7 found); not run end to end on either platform |
| Marketplace publication | **Not ready**: no logo or icon (`agy` and `claude plugin validate` both warn) |

## Known limitations

- Native agent discovery by Antigravity at runtime is documented but not confirmed: `agy agents` lists only agents from installed plugins, not workspace agents.
- Antigravity runs sub-agents asynchronously. With one sub-agent at a time (Phases 1 and 2) a headless run waited for the result and continued. With two reviewers launched together, the run ended before they reported, and their conversations showed no work. The skill records them as `running` in the contract and does not claim the phase finished. Run `/ship-feature` again to resume, and check that `docs/task-contract.md` is complete before you approve anything. Why the run ended is not known: it may be headless mode, the number of parallel agents, or the model.
- Antigravity headless mode soft-denies shell commands that have no allow rule. On Windows (PowerShell) a `command(...)` rule must match the whole line, so use `command(regex:...)` in `permissions.allow`.
- The Antigravity marketplace file `.agents/plugins/marketplace.json` follows the format of other plugins; its format is not documented by Antigravity.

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
- Installer: delete the `ship-feature` folder from the `skills/` folder of each destination in the table above, and the six agent files `pm-architect.md`, `backend-engineer.md`, `frontend-engineer.md`, `spec-compliance-reviewer.md`, `quality-unslop-reviewer.md`, and `qa-engineer.md` from its `agents/` folder. Keep any agent file you wrote yourself.

## Development

```bash
npm test                 # installer, manifests, skill and agent structure
npm run build:agents     # regenerate agents/ and agents-claude/ from agent-roles.md
```

CI runs the tests on Ubuntu, Windows, and macOS with Node 18, 22, and 24, on pushes to `main` and on pull requests.

## License

MIT
