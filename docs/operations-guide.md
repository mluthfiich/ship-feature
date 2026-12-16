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

## 2. Invocation, Profiles, & Execution Modes

Invoke the skill inside Claude Code or Google Antigravity (`AUTO` agent selection is the default; `--agent` / `--agents` overrides manually without bypassing risk safeguards):

```text
/ship-feature <feature description>
/ship-feature --mode lean <small bugfix or single-file change>
/ship-feature --agent backend-engineer <localized backend fix>
/ship-feature --agents backend-engineer,frontend-engineer <multi-domain feature>
/ship-feature --mode full <high-risk, public-facing, or cross-cutting feature>
/ship-feature <feature description> @docs/prd.md
```

Three independent dimensions govern execution:
- **Agent selection (`AUTO` default | `MANUAL`)**: `node skills/ship-feature/scripts/workflow-check.js route --brief --compact -- <arguments>` computes semantic `intentState`, `requiresClarification`, routing, and daily briefs in one call. Any unresolved ambiguous operation sets `requiresClarification: true` and `selectedAgents: []` for **both `AUTO` and `MANUAL`** (including `FULL` and `HIGH`/`CRITICAL`, and even when mixed with affirmative implementation clauses — preserving `pendingAgents` and `preservedOperations` without downgrading risk). Clarification resumes normal routing after re-classification and never substitutes for explicit human approval. `route --paths <a,b> --initial-risk <initialRisk>` reassesses risk monotonically after discovery.
- **Workflow profile (`QUICK` | `COORDINATED` | `FULL`)**: `QUICK` (localized `LOW`/`MEDIUM` tasks using a Daily Task Brief and targeted tests + `git diff`), `COORDINATED` (multi-domain `LOW`/`MEDIUM` with explicit paths and testable acceptance criteria), `FULL` (complex/PRD/`HIGH`/`CRITICAL` with 15-section contract, PM, two independent reviewers, isolated QA, and revision-bound approval).
- **Execution depth (`lean` | `standard` default | `full`)**: adjusts discovery and reporting depth without lowering risk or bypassing safeguards (`--mode full` requests `FULL` profile).

| Mode | When to use | What changes | Risk & Safeguards |
|---|---|---|---|
| `lean` | Small bugfixes, targeted single-module changes | Shorter discovery, compact context packs, tighter reporting | Never lowers risk; `HIGH`/`CRITICAL` and `FULL` retain full safeguards |
| `standard` (default) | Typical greenfield or brownfield features | Balanced discovery and reporting | Same — never weakened |
| `full` | High-risk, security-sensitive, multi-surface, or public SEO features | Deepest discovery, full specialist checks where applicable | Requests `FULL` profile with full 9-agent governance |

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
- **Native runtime and standalone benchmark gaps:** On `main` (`v1.5.2` P0 ambiguity-governance & clause-audit hardening), `npm test` passes locally (`182` tests: `176` pass, `0` fail, `6` Windows-only skipped on macOS Node `v24.22.1`), `node scripts/build-agents.js --check` passes, `agy plugin validate --strict .` passes with **0 warnings/notes**, and `claude plugin validate .` passes plugin directory checks cleanly (only the intentional cross-tool `marketplace.json` `logo` warning remains). Antigravity (`agy` `1.5.32`, `gemini-4-carbon-medium`) native E2E verified: mixed ambiguous + implementation (`Update README to add a payment endpoint and modify refund calculation.` -> `PASS`, `30.01s`, `23,907` non-cached tokens, `0` agents, `0` edits, preserved `modify refund calculation`), manual + ambiguous (`--agent backend-engineer Update README to add a payment endpoint.` -> `PASS`, `33.72s`, `23,243` non-cached tokens, `0` agents, `0` edits), read-only (`Check JWT claims.` -> `PASS`, `44.45s` / `28,682` non-cached vs `103.82s` / `67,923` pre-fast-path), ambiguous-only (`PASS`, `20.76s`, `22,971` tokens), and pure-doc (`PASS`, `76.45s`, `43,823` tokens, only `README.md`), while multi-turn interactive `FULL` approval (`Check JWT claims and improve the validation logic.`) is `PARTIALLY VERIFIED` (unmodified `src/auth/jwt.js` after >270s in headless `agy -p`, cancelled because headless single-turn execution lacks interactive human approval). Standalone `claude` CLI E2E remains `BLOCKED` by weekly account quota (`usage_limit_reached`, resets `2026-12-17 07:00 Asia/Jakarta`). Historical `a80fbd6` and `d3fcdbc` / `8c2dae2` benchmarks remain preserved in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md).
- **CI matrix status:** GitHub Actions 9-job matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `18`/`22`/`24`) passed **9/9** on `2b0da5f` (run [`49879884200`](https://github.com/mluthfiich/ship-feature/actions/runs/49879884200)) and runs automatically on every push to `main`.
- **Reviewer evaluation scope:** the 12-run reviewer baseline (`PARTIALLY VERIFIED`) is historical (`8c2dae2`/`64df22d`, Antigravity CLI 1.5.31 / `gemini-4-neon-high`); current-head reviewer prompts add stricter severity/simplicity calibration and have not been re-run because of the 429 limits. Offline second-pass adjudication is a single non-independent adjudicator over recorded outputs with ground truth and metrics unchanged.

---

## 9. Production Release Checklist (`v1.5.2`)

Status vocabulary: `PASS`, `PASS WITH WARNINGS`, `PARTIALLY VERIFIED`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. `BLOCKED` means an external condition (HTTP 429 quota) prevented execution; `NOT RUN` is reserved for checks never attempted. No Git tag, npm publish, or GitHub Release has been executed.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run / Blocked |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed in full automated test suite (0 failed) | `test/manifests.test.js` | `35fe418` + local hardening | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `scripts/build-agents.js` | `35fe418` + local hardening | — |
| Full local automated test suite | `PASS` | `npm test` | 0 failures; local macOS has 6 Windows-only skips | **182 tests: 176 passed, 0 failed, 6 Windows-only skipped** on macOS Node `v24.22.1` | `npm test` | `2b0da5f` + local P0 hardening | — |
| Installer & fresh-install compatibility | `PASS` | `test/install.test.js` + clean temp install | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Passed in `npm test` and verified via clean temp installs in `/tmp/` | `test/install.test.js`, `scripts/install.js` | `35fe418` + local hardening | — |
| Reviewer dataset integrity, arithmetic & second-pass adjudication coverage | `PASS` (`VERIFIED`) | `node benchmark/reviewer-ground-truth/check-dataset.js` | Exit `0`, `status: VERIFIED`, 12 runs, adjudication and cross-runtime blocks validated | Exit `0`; `status: VERIFIED`; 12 historical runs | `benchmark/reviewer-ground-truth/dataset-integrity-check.json` | `d3fcdbc` (historical dataset) | — |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm pack --dry-run` (via `test/manifests.test.js`) | Only shipped runtime/skill/agent files included, version `1.5.2` | Passed in `test/manifests.test.js` (`ship-feature@1.5.2`) | `package.json`, `test/manifests.test.js` | `35fe418` + local hardening | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + SVG data URI | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `35fe418` + local hardening | — |
| Official Claude validator (`claude plugin validate .`) | `PASS WITH WARNINGS` | `claude plugin validate .` | Exit `0` with no errors | Exit `0`; plugin directory checks clean (`ICON_MISSING` resolved via `.claude-plugin/icon.png`); only cross-tool `marketplace.json` `logo` warning remains | `.claude-plugin/plugin.json`, `.claude-plugin/icon.png` | `35fe418` + local hardening | — |
| Official Antigravity validator (`agy plugin validate --strict .`) | `PASS` | `agy plugin validate --strict .` | Exit `0` with no errors | Exit `0`, strict validation passed with 0 notes/warnings (`logo: assets/ship-feature-logo.svg`); 1 skill, 9 agents | `.antigravity-plugin/plugin.json` | `35fe418` + local hardening | — |
| GitHub Actions 9-job CI matrix (`2b0da5f`) | `PASS` (committed HEAD) / `NOT RUN` (local P0 edits) | GitHub Actions push to `main` (`.github/workflows/ci.yml`) | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-latest` × Node `18`/`22`/`24`) | CI run [`49879884200`](https://github.com/mluthfiich/ship-feature/actions/runs/49879884200) on `2b0da5f`: **9/9 `success`** (`ubuntu` 18s/13s/12s, `windows` 37s/41s/43s, `macos` 27s/24s/18s) | GitHub Actions `49879884200` | `2b0da5f` (local P0 edits uncommitted) | Local P0-A/P0-B edits not yet pushed |
| Antigravity Native E2E (`agy` `1.5.32`, `gemini-4-carbon-medium`) | `PASS` (P0-A mixed / P0-B manual / read-only / ambiguous / pure-doc) / `PARTIALLY VERIFIED` (`FULL`) | Isolated temp fixtures via `scripts/install.js --antigravity --force` + `agy -p` | P0-A mixed, P0-B manual, read-only, ambiguous, pure-doc, and `HIGH`/`FULL` gate behave accurately | P0-A mixed `PASS` (`30.01s`, `23,907` tokens, `0` agents, `0` edits); P0-B manual `PASS` (`33.72s`, `23,243` tokens, `0` agents, `0` edits); Read-only `PASS` (`44.45s`, `28,682` tokens); Pure-doc `PASS` (`76.45s`, `43,823` tokens); Mixed `HIGH`/`FULL` kept `src/auth/jwt.js` untouched (>270s, cancelled) | `agy --output-format json` | `2b0da5f` + local P0 hardening | Headless single-turn `agy -p` cannot complete interactive `FULL` human approval |
| Claude Code CLI Native E2E (`claude`) | `BLOCKED` | `claude -p` | Phases complete through native CLI | HTTP 429 weekly `usage_limit_reached` (`duration_api_ms: 0`, resets `2026-12-17 07:00 Asia/Jakarta`) | `claude -p --output-format json` | `2b0da5f` + local P0 hardening | External weekly account quota exhausted |
