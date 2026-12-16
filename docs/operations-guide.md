# Ship-Feature Operations Guide & Release Checklist

Concise operator reference for installing, running, recovering, and releasing `ship-feature` on **Claude Code** and **Google Antigravity**.

---

## 1. Installation & Upgrade

Zero runtime npm dependencies; requires **Node.js `>=18`**.

```bash
# Install into a project (both platforms, or pass --claude / --antigravity)
npx ship-feature-skill --project /path/to/your-project

# Install globally for your user profile
npx ship-feature-skill --global

# Upgrade an existing installation (overwrites managed files safely)
npx ship-feature-skill --project /path/to/your-project --force
```

Verify agent synchronization in this repository:

```bash
node scripts/build-agents.js --check
```

---

## 2. Invocation & Execution Modes

Invoke the skill inside Claude Code or Google Antigravity:

```text
/ship-feature <feature description>
/ship-feature --mode lean <small bugfix or single-file change>
/ship-feature --mode standard <normal feature>
/ship-feature --mode full <high-risk, public-facing, or cross-cutting feature>
/ship-feature <feature description> docs/prd.md
```

| Mode | When to use | What changes | Mandatory safeguards |
|---|---|---|---|
| `lean` | Small bugfixes, targeted single-module changes | Shorter discovery, compact context packs, tighter reporting | Approval gate, 2 independent reviewers, mandatory isolated QA, ownership checks |
| `standard` (default) | Typical greenfield or brownfield features | Balanced discovery and reporting | Same — never weakened |
| `full` | High-risk, security-sensitive, multi-surface, or public SEO features | Deepest discovery, full specialist checks where applicable | Same — never weakened |

---

## 3. Brownfield Usage (Existing Repositories)

- No PRD is required; you can pass a plain feature description.
- Phase 1A (`pm-architect`) inspects existing architecture, conventions, tests, and affected modules before drafting `docs/task-contract.md`.
- Only relevant specialists run; irrelevant roles are recorded `NOT_APPLICABLE` with an explicit reason.
- Pre-existing unrelated findings discovered during review are recorded as `pre-existing` rather than silently rewriting unrelated code.

---

## 4. Human Approval Gate

- Phase 1 writes `docs/task-contract.md` and stops at **`WAIT_FOR_HUMAN_APPROVAL`**.
- Approval is cryptographically bound to the contract revision (`sha256` of sections 1–14) via `skills/ship-feature/scripts/workflow-check.js`.
- Modifying any material section of the contract invalidates prior approval and requires explicit re-approval before Phase 2 starts.
- No agent message or status update can substitute for explicit human approval.

---

## 5. Failure Handling, Recovery & Resume

Workflow state lives in the `Workflow State` section of `docs/task-contract.md`.

```bash
# Single-call deterministic status check (validate + revision + resume + schedule)
node skills/ship-feature/scripts/workflow-check.js check . --compact

# Inspect next resume action explicitly
node skills/ship-feature/scripts/workflow-check.js resume .
```

- **Interrupted or failed run:** Re-run `/ship-feature` in the same workspace. The orchestrator calls `workflow-check.js resume .` and continues from the last valid checkpoint.
- **Active (`IN_PROGRESS`) worker or QA:** Never relaunched blindly; the scheduler returns `WAIT` or asks the operator before re-running.
- **Stale specialist artifacts:** Detected via `sha256` verification (`RERUN_STALE_ARTIFACT` in Phase 1; `BLOCKED_STALE_ARTIFACT` after approval).
- **Unknown or contradictory state:** Always fails closed with an explicit `BLOCKED_*` code.

---

## 6. Two-Stage Independent Review & Isolated QA

- **Phase 3 (Review):** `spec-compliance-reviewer` and `quality-unslop-reviewer` receive the exact same immutable `docs/review-snapshot.md`, run read-only without seeing each other's output, and apply calibrated severity (`Critical`, `High`, `Medium`, `Low`). Unresolved `Critical` or `High` findings block QA.
- **Phase 4 (QA):** `qa-engineer` runs commands through `skills/ship-feature/scripts/qa-isolate.js` in a disposable workspace copy outside the repository (`.git` and credential files excluded, symlink escapes blocked, allowlisted env, secret redaction, ownership markers, process-tree termination, hardened Windows `cmd.exe` argument encoding, and before/after workspace fingerprints).
- **Phase 5 (Final Report):** Summarizes changes, review results, QA evidence, and known limitations. `ship-feature` never commits, pushes, merges, tags, or deploys.

---

## 7. Uninstallation

Remove the installed skill directory and generated agent files from the target project or global config directory:

- Claude Code: remove `.claude/skills/ship-feature` and the nine `.claude/agents/*.md` files (or uninstall the plugin via Claude Code).
- Antigravity: remove `.agents/skills/ship-feature` and the nine `.agents/agents/*.md` files.

User project files and `docs/task-contract.md` are never deleted automatically.

---

## 8. Known Limitations

- QA isolation is filesystem copy isolation with fingerprint verification, **not** a kernel, VM, container, or network sandbox.
- Antigravity `read_url_content` is deprecated/unavailable; Researcher and SEO rely on `search_web` and mark direct HTML/header checks `NOT RUN`.
- Standalone `claude` and `agy` CLI full nine-agent E2E on the latest hardened tree and the 24-cell C0–C3 comparative benchmark remain **`NOT RUN`** (see [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md)).

---

## 9. Production Release Checklist

Before tagging or publishing a release, verify all items below:

- [ ] `node scripts/build-agents.js --check` exits `0` (`agent files are up to date`).
- [ ] `node benchmark/reviewer-ground-truth/check-dataset.js` exits `0` (`ok: true`).
- [ ] `node --test` passes with `0` failures (`0` skipped on Windows; `1` Windows-only skip on POSIX).
- [ ] GitHub Actions 9-job CI matrix (Ubuntu / Windows / macOS 15 Intel × Node 18 / 22 / 24) passes `9/9` with no `DEP0190` on Windows Node 24.
- [ ] Plugin manifests pass `claude plugin validate .` and `agy plugin validate --strict .` (note: add icon/logo before public marketplace publication).
- [ ] Documentation (`README.md`, `docs/*.md`, `benchmark/results/*`) matches recorded CI and test evidence with no stale `HEAD` claims.
- [ ] Fresh native E2E verification completed on target runtimes (Claude Code and Antigravity) for full production promotion.
