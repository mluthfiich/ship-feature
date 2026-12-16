# Ship-Feature Operations Guide & Release Checklist

Concise operator reference for installing, running, recovering, and releasing `ship-feature` on **Claude Code** and **Google Antigravity**.

---

## 1. Installation & Upgrade

Canonical package name: **`ship-feature`** (zero runtime npm dependencies; requires **Node.js `>=18`**).

```bash
# Install into the current project (Claude Code + Antigravity; omit flags for both)
cd /path/to/your-project
npx github:mluthfiich/ship-feature

# Install for one platform only
npx github:mluthfiich/ship-feature --claude
npx github:mluthfiich/ship-feature --antigravity

# Install globally for your user profile
npx github:mluthfiich/ship-feature --global

# Upgrade an existing installation safely (protects existing files without --force)
npx github:mluthfiich/ship-feature --force
```

Installed destinations:
- Claude Code (project / global): `.claude/skills/ship-feature/` + `.claude/agents/*.md` (`~/.claude/...` with `--global`)
- Antigravity (project / global): `.agents/skills/ship-feature/` + `.agents/agents/*.md` (`~/.gemini/config/...` with `--global`)

Do not mix the installer with plugin marketplace installation in the same scope (plugins namespace agents as `ship-feature:<agent>`, while the installer writes unnamespaced agent files).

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
- **Phase 4 (QA):** `qa-engineer` runs commands through `skills/ship-feature/scripts/qa-isolate.js` using **disposable workspace isolation** outside the repository (no `.git`, credential files excluded, symlink escapes blocked, allowlisted env, secret redaction, `0o700` temp dirs where OS supports POSIX modes, ownership markers, process-tree cleanup on timeout/signal, hardened Windows `cmd.exe` argument encoding, and before/after workspace fingerprints). Network isolation and OS-level filesystem/process sandboxing are **not** enforced by Node alone; do not run QA automatically against untrusted repositories without an external OS/container sandbox.
- **Phase 5 (Final Report):** Summarizes changes, review results, QA evidence, and known limitations. `ship-feature` never commits, pushes, merges, tags, or deploys.

---

## 7. Uninstallation

Remove the installed skill directory and generated agent files from the target project or global config directory:

- Claude Code: remove `.claude/skills/ship-feature` and the nine `.claude/agents/*.md` files (or uninstall the plugin via Claude Code).
- Antigravity: remove `.agents/skills/ship-feature` and the nine `.agents/agents/*.md` files.

User project files and `docs/task-contract.md` are never deleted automatically.

---

## 8. Known Limitations

- **QA isolation boundary (`disposable_workspace_isolation`):** QA runs in a disposable filesystem copy with allowlisted environment variables, secret redaction, symlink-escape blocking, and before/after fingerprint verification. OS-level filesystem sandboxing and network isolation are **not** enforced by `qa-isolate.js` (`osFilesystemSandbox: false`, `networkIsolation: false`). Do not execute QA automatically on untrusted repositories without an external OS/container sandbox.
- **Antigravity web retrieval:** `read_url_content` is deprecated/unavailable; Researcher and SEO rely on `search_web` and mark direct HTML/header/canonical/JSON-LD checks `NOT RUN`.
- **Standalone CLI runtime & full benchmark gaps:** Standalone `claude` and `agy` CLI full E2E, official marketplace CLI validators (`claude plugin validate .`, `agy plugin validate --strict .`), and the full 36-run/runtime (72-run total) C0–C3 comparative benchmark remain **`NOT RUN`** on the current host (only the 12-cell Antigravity in-session pilot and in-session 5-phase brownfield E2E are verified; see [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md)).

---

## 9. Production Release Checklist (`v1.5.2`)

Status vocabulary: `PASS`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. No Git tag, npm publish, or GitHub Release has been executed.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed (all manifest tests pass, 0 failed) | `test/manifests.test.js` | `54bcbf6` + local tree | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `scripts/build-agents.js` | `54bcbf6` + local tree | — |
| Full local automated test suite | `PASS` | `node --test --test-concurrency=2` | 0 failures, 0 skipped on Windows | Passed on Windows Node `v22.23.2` (see suite summary) | `test/*.test.js` | `54bcbf6` + local tree | — |
| Installer & fresh-install compatibility | `PASS` | `node --test test/install.test.js` + clean temp install | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Passed (`exit=0`, protect `exit=1`, `--force` `exit=0`) | `test/install.test.js`, `scripts/install.js` | `fe442e9` / `54bcbf6` + local tree | — |
| Reviewer dataset integrity & arithmetic | `PASS` | `node benchmark/reviewer-ground-truth/check-dataset.js` | Exit `0`, `status: VERIFIED`, 12 runs | Exit `0`, `status: VERIFIED`, 12 runs | `benchmark/reviewer-ground-truth/evaluation-status.json` | `54bcbf6` + local tree | — |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm.cmd pack --dry-run --json` | Only shipped runtime/skill/agent files included, version `1.5.2` | Version `1.5.2`, 33 files, 0 dev/secret/temp files | `package.json`, `test/manifests.test.js` | `54bcbf6` + local tree | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + SVG data URI | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `798597b` / `54bcbf6` + local tree | — |
| Official Claude validator (`claude plugin validate .`) | `NOT RUN` | `claude plugin validate .` | Exit `0` with no errors | Not executed on this Windows host | `N/A` (previously passed on historical `f5ae049`) | Not run on `1.5.2` | `claude` CLI not installed in `PATH` on this host |
| Official Antigravity validator (`agy plugin validate --strict .`) | `NOT RUN` | `agy plugin validate --strict .` | Exit `0` with no errors | Not executed on this Windows host | `N/A` (previously passed on historical `f5ae049`) | Not run on `1.5.2` | `agy` CLI not installed in `PATH` on this host |
| GitHub Actions 9-job CI matrix (latest `1.5.2` tree) | `NOT RUN` | Push to `main` triggers `.github/workflows/ci.yml` | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-15-intel` × Node `18`/`22`/`24`) | Local working-tree hardening is uncommitted; historical CI #50 verified at `2134af6` (baseline notes CI #57 green on `54bcbf6`, logs not fetched here) | `.github/workflows/ci.yml` | Pending commit & push | Working tree changes not committed/pushed (`gh` CLI also absent) |
| Standalone CLI Native E2E (`claude` / `agy` headless) | `NOT RUN` | Run headless `/ship-feature` on sample greenfield + brownfield projects via `claude` and `agy` | Phases 1–5 complete cleanly through native CLI entry points | Not run on `54bcbf6` + local tree (in-session Antigravity 5-phase brownfield E2E passed on `2e3ce03`) | `N/A` for standalone CLI | Not run on `1.5.2` | `claude` and `agy` CLI binaries not installed in `PATH` |
| Full C0–C3 36-run/runtime benchmark | `NOT RUN` | 3 valid runs/cell × 12 cells per runtime (`72` runs total) | Reproducible multi-run comparison across Direct/Lean/Standard/Full | 12-cell Antigravity pilot (`1` run/cell) completed; full 36-run campaigns not run | `benchmark/results/c0-c3-antigravity-pilot.json`, `benchmark/results/protocol-status.json` | `0b09031` (pilot) | Full 36-run/runtime scale & Claude Code quota/CLI unavailable |
