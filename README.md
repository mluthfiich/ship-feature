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

### The nine agents

| Agent | Phase | Tools | Responsibility |
|---|---|---|---|
| `pm-architect` | 1 | read only, no shell | Analyze the request and PRD; return the task contract (sections 1 to 14): scope, API contract, ownership, atomic tasks, acceptance criteria. The orchestrator writes the file. Never implements. |
| `researcher` | 1A, when research is material | read-only with web search | Investigate repo context, current facts, alternatives, documentation, compatibility, and risks. The orchestrator writes `docs/research-brief.md`. |
| `ui-ux-designer` | 1B, when UI is in scope | read only, no shell | Inspect existing UI and design system; return user journeys, screen hierarchy, interactions, states, accessibility, microcopy, and UI acceptance criteria. The orchestrator writes `docs/ui-ux-spec.md`. |
| `seo-specialist` | 1C, for public indexable pages | read-only with web search | Evaluate search intent, metadata, indexability, structured data, internal links, and performance. The orchestrator writes `docs/seo-spec.md`. |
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
| PM & Architect, Researcher, UI/UX Designer, SEO Specialist, and both reviewers cannot change files or run commands | **The tool list.** Claude Code: `Read, Grep, Glob`. Antigravity: `read_file, send_message`. Tests fail if a shell or write tool appears. | Whether the platform honors the list at runtime is checked in the run log, see the status table. |
| The task contract is written only by the orchestrator | PM returns text; the orchestrator writes the file and checks that `git status` shows nothing else changed. | Without Git, the check is a file listing. |
| Backend and Frontend stay in their paths | **Instruction plus a check.** The orchestrator compares the changed files, each worker's report, and the allowed paths. A violation sets the task to `BLOCKED` and goes back to the owner; nothing is reset or deleted. | In a parallel batch, a change inside the other worker's paths cannot be attributed from the diff alone. |
| Both reviewers see the same input and stay independent | The orchestrator writes `docs/review-snapshot.md` once; neither reviewer sees the other's output; neither can write. | A reviewer cannot run tests; it asks for a command and the orchestrator runs it. |
| QA does not change the workspace | **Instruction plus a check.** QA works in a disposable copy outside the repository; the orchestrator fingerprints the workspace before and after. | Not a technical block. The fingerprint cannot see anything outside the repository, such as a shared database. |

Without a tool list or sandbox that the platform enforces, nothing here stops a determined agent; the checks make a violation visible, not impossible.

### The four phases and the approval gate

1. **PM & Architect** returns the draft contract and identifies which discovery specialists apply.
   **Before one approval gate:** `researcher` produces a sourced brief when external/domain/technical research is material; `ui-ux-designer` produces a UI/UX spec when UI changes; `seo-specialist` produces an SEO spec for public indexable pages. The orchestrator gathers required deliverables into `docs/research-brief.md`, `docs/ui-ux-spec.md`, and `docs/seo-spec.md`. All are approved together. Backend and Frontend wait for approval.
2. You reply `lanjut` (Indonesian for "continue"); `continue`, `proceed`, and `approved` also work. A message from an agent or an automatic notification is never approval. If you ask for changes, the contract is revised and you are asked again.
3. **Backend and Frontend** implement in parallel where the platform supports it, each inside its own paths. The orchestrator then checks the changed files against the paths.
4. **Two-stage review**: spec compliance, and quality plus security plus audit, both on the same snapshot of the diff. Critical and Major findings are fixed and re-reviewed by the reviewer that raised them before QA.
5. **QA** verifies in a disposable copy; the orchestrator fingerprints the workspace before and after, and writes the final report with the commands and their real output.

### Audit

The audit is built into the same review pass, so there is no separate command. It looks for bugs, failure under real load (unbounded queries, N+1, missing timeouts, leaks), risky code without tests, slow paths, and code that can be deleted, merged, or split. Each finding is ranked and explained in plain language: what breaks, when, and for whom.

- **Scope.** By default the audit covers the blast radius of the change: the changed files, what calls or depends on them, and the tests around them. It covers the whole repository only when your request or PRD asks for an audit of the repo, for example `/ship-feature audit the repo and add X`. The report states which scope was used.
- **What blocks.** A Critical or Major finding caused or made worse by the change is fixed before QA. A finding that was already there is recorded as `pre-existing`, is not fixed inside the feature, and is listed in the final report. For a Critical one you are asked whether to open a separate task.
- **Read-only.** The reviewer has no shell and no write tool, so the audit cannot change a file, run an exploit or load test, or install a tool. The checklist is `skills/ship-feature/references/audit-checklist.md`.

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
| Installer (flags, destinations, protection, rollback), manifests, skill and agent structure | **v1.3.0 baseline verified** by automated tests; v1.4.0 with UI/UX agent awaits the new PR CI run |
| Claude Code plugin manifest | **v1.3.0 verified** with `claude plugin validate .`; the v1.4.0 manifest including `ui-ux-designer` still needs revalidation |
| Antigravity plugin manifest | **v1.3.0 verified** with `agy plugin validate --strict .`; the v1.4.0 manifest including `ui-ux-designer` still needs revalidation |
| Claude Code, headless `claude -p` with the plugin loaded by `--plugin-dir`, one sample feature (backend and frontend) | **Verified once**, all four phases: `/ship-feature:ship-feature` ran; `ship-feature:pm-architect` returned the contract and the orchestrator wrote it (15 sections, only `docs/` changed); gate; approval; both workers; ownership check passed; both reviewers on one snapshot; Minor findings fixed and re-reviewed; QA in a disposable copy; final report `PASS WITH KNOWN LIMITATIONS` |
| Claude Code: resume | **Verified once**: QA was cut off by a usage limit; `/ship-feature` read the state, set `BLOCKED`, took the fingerprint (unchanged), and asked before re-running QA; the re-run passed |
| Claude Code: PM and both reviewers cannot use a shell or write | **Verified** by a probe: each agent listed only `Read, Grep, Glob`, and the probe file was not created. The agents made no attempt (0 tool calls), so this shows what they were given, not that a call was refused |
| Claude Code: QA left the workspace unchanged | **Verified once**: the content hashes of the changed files were identical before and after QA, both times |
| UI/UX native agent invocation | **Not tested yet**; structural checks are included in v1.5.0 CI |
| Researcher/SEO native agent invocation | **Not tested yet**; read-only web-tool access is structurally tested, runtime is pending |
| Claude Code interactive panel in VS Code | **Not tested** (headless only) |
| Antigravity CLI headless, Phase 1 with the read-only PM | **Verified once**: `pm-architect` used only `read_file` (8 times) and `send_message` (once), per its own transcript; the contract has 15 sections; only `docs/` changed; the run stopped at the gate |
| Antigravity CLI headless, Phase 2 | **Partially verified**: both workers were launched in one batch and began reading within one second of each other, then stalled; the session ended with `Verification Required`. Neither worker finished |
| Antigravity: Phases 3 and 4, resume, final report, the VS Code panel | **Not run**: after that error the CLI refused the account (`Eligibility check failed ... Verify your account`), which only the account owner can clear |
| Parallel execution actually overlapping | **Claude Code: observed** (worker events interleave in the log and their reported intervals intersect). **Antigravity: not verified** (started together, neither finished) |
| Tests on Ubuntu, Windows, and macOS with Node 18, 22, and 24 | **Verified** on the latest run for `f07f39f`: 9 of 9 jobs passed with `actions/checkout@v7` and `actions/setup-node@v7` |
| Audit in the review pass (checklist, reviewer profile, skill wording) | **Verified once** end to end on Claude Code: the reviewer reported a pre-existing Major finding (an uncaught `new URL` on a path starting with `//`), which the orchestrator confirmed with a command and recorded as `pre-existing`; not run on Antigravity |
| Local installation (installer, plugin manifests) | **v1.3.0 baseline ready**; v1.4.0 package and manifests need a fresh validation run |
| Public marketplace publication | **Not ready**: no logo or icon (`agy plugin validate --strict` and `claude plugin validate` both warn); Antigravity's marketplace file format is undocumented. Add a logo only when you decide to publish |

## Known limitations

- Native agent discovery by Antigravity at runtime is documented, and the run log shows `pm-architect` and both workers started by name; `agy agents` still does not list workspace agents.
- Antigravity runs sub-agents asynchronously. A single sub-agent (Phase 1) returned its result and the workflow continued. With two sub-agents launched together (Phase 2 now, the two reviewers before), they started but did not finish and the session ended; the cause is unknown (headless mode, parallel agents, the account, or the model). The skill records them as `running`, does not claim the phase finished, and tells you to run `/ship-feature` again.
- The read-only agents on Antigravity have only `read_file` and `send_message`. The documentation does not say whether `read_file` lists a directory, so the orchestrator gives them the file tree and the paths to read. Their tool use was checked in one transcript (the PM), not by an attempted write.
- Because the PM and the reviewers return text instead of writing files, a result that is lost before the orchestrator reads it cannot be recovered from disk. On resume the orchestrator may run them again (they change nothing); it does not re-run workers or QA without asking.
- A worker's changes inside the other worker's paths cannot be attributed from the diff in a parallel batch; the workers' reports are the check. QA isolation is an instruction plus a before/after check, not a technical block (see "How each boundary is enforced").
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
- Installer: delete the `ship-feature` folder from the `skills/` folder of each destination in the table above, and the nine agent files `pm-architect.md`, `researcher.md`, `backend-engineer.md`, `frontend-engineer.md`, `ui-ux-designer.md`, `seo-specialist.md`, `spec-compliance-reviewer.md`, `quality-unslop-reviewer.md`, and `qa-engineer.md` from its `agents/` folder. Keep any agent file you wrote yourself.

## Development

```bash
npm test                 # installer, manifests, skill and agent structure
npm run build:agents     # regenerate agents/ and agents-claude/ from agent-roles.md
```

CI runs the tests on Ubuntu, Windows, and macOS with Node 18, 22, and 24, on pushes to `main` and on pull requests.

## License

MIT
