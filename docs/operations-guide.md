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
- **Native runtime and standalone benchmark gaps:** Official validators have been executed at current committed baseline `d3fcdbc` (`claude plugin validate .` 2.1.331 passed with warnings; `agy plugin validate --strict .` 1.5.32 passed). Full native E2E at `d3fcdbc`, cross-runtime reviewer evaluation, and the standalone 36-run/runtime (72-run total) C0–C3 campaigns are **`BLOCKED`** by real HTTP 429 quota limits on both runtimes (Antigravity real `/ship-feature --mode lean` request: `RESOURCE_EXHAUSTED`, usage 0; Claude Code: weekly `usage_limit_reached`). A separate 12/12-cell Antigravity in-session pilot (1 run/cell, `gemini-4-neon-medium`) is `VERIFIED` without human-approval-wait timing (`NOT AVAILABLE`), and the historical isolated Phase 1A smoke on `8c2dae2` remains `PARTIALLY VERIFIED`; neither is full E2E or a standalone protocol campaign. See [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) and [`benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`](../benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json).
- **Reviewer evaluation scope:** the 12-run reviewer baseline (`PARTIALLY VERIFIED`) is historical (`8c2dae2`/`64df22d`, Antigravity CLI 1.5.31 / `gemini-4-neon-high`); current-head reviewer prompts add stricter severity/simplicity calibration and have not been re-run because of the 429 limits. Offline second-pass adjudication is a single non-independent adjudicator over recorded outputs with ground truth and metrics unchanged.

---

## 9. Production Release Checklist (`v1.5.2`)

Status vocabulary: `PASS`, `PASS WITH WARNINGS`, `PARTIALLY VERIFIED`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. `BLOCKED` means an external condition (HTTP 429 quota) prevented execution; `NOT RUN` is reserved for checks never attempted. No Git tag, npm publish, or GitHub Release has been executed. Local documentation/evidence sync edits are uncommitted.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run / Blocked |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed as part of the 157-test suite (0 failed) | `test/manifests.test.js`; `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/local-macos-npm-test.out` | `d3fcdbc` | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/agent-check.out` | `d3fcdbc` | — |
| Full local automated test suite | `PASS` | `npm test` | 0 failures; local macOS has 6 Windows-only skips | **157 tests: 151 pass, 0 fail, 6 skipped** on macOS Node v24.22.1 (`duration_ms 2480.559208`); CI #58 Windows Node 24 ran **157/157, 0 skipped** | `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/local-macos-npm-test.out`; `ci-run-58.json` | `d3fcdbc` | — |
| Installer & fresh-install compatibility | `PASS` | `test/install.test.js` + clean temp install | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Included in 157-test suite; historical clean-directory fresh-install check passed (`exit=0`, overwrite protection `exit=1` without `--force`, `--force` `exit=0`) | `test/install.test.js`, `scripts/install.js` | `d3fcdbc` (historical clean-install check on earlier commit) | — |
| Reviewer dataset integrity, arithmetic & second-pass adjudication coverage | `PASS` (`VERIFIED`) | `node benchmark/reviewer-ground-truth/check-dataset.js` | Exit `0`, `status: VERIFIED`, 12 runs, adjudication and cross-runtime blocks validated | Exit `0`; `status: VERIFIED`; 12 runs; evaluation & adjudication `PARTIALLY VERIFIED`; cross-runtime `BLOCKED` (0 Claude / 12 Antigravity); 8 FP topics / 16 occurrences `valid_additional_finding`; 7 severity IDs / 23 occurrences `retain_expected_severity`; 1 `levels_apart 2` | `benchmark/reviewer-ground-truth/dataset-integrity-check.json` | `d3fcdbc` + local docs/evidence edits | — |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm pack --dry-run --json --ignore-scripts` (invoked by `test/manifests.test.js`) | Only shipped runtime/skill/agent files included, version `1.5.2` | Version `1.5.2`; only allowed installer/skill/agent/manifest files present | `package.json`, `test/manifests.test.js` | `d3fcdbc` | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + SVG data URI | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `d3fcdbc` | — |
| Official Claude validator (`claude plugin validate .`) | `PASS WITH WARNINGS` | `claude plugin validate .` (Claude Code 2.1.331) | Exit `0` with no errors | Exit `0`, `Validation passed with warnings`: marketplace `plugins[0].logo` is an unknown field (ignored at load time) and `.claude-plugin/plugin.json` has no square PNG/JPEG icon (`ICON_MISSING`); 1 skill, 9 agents | `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/claude-plugin-validate.out` | `d3fcdbc` + local docs/evidence edits | — |
| Official Antigravity validator (`agy plugin validate --strict .`) | `PASS` | `agy plugin validate --strict .` (Antigravity CLI 1.5.32) | Exit `0` with no errors | Exit `0`, strict validation passed; generic plugin icon notice only; 1 skill, 9 agents. Note: the 12 recorded reviewer runs used CLI 1.5.31 before auto-update to 1.5.32 | `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/antigravity-plugin-validate.out` | `d3fcdbc` + local docs/evidence edits | — |
| GitHub Actions 9-job CI matrix (current committed baseline `d3fcdbc`) | `PASS` | GitHub Actions push to `main` (`.github/workflows/ci.yml`) | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-15-intel` × Node `18`/`22`/`24`) | **CI run #58** (`49760798894`): success, 9/9 jobs, created `2026-12-16T09:10:02Z`, updated `09:10:51Z`; Windows Node 24 job `153294937206`: 157 tests, 157 pass, 0 fail, 0 skipped | `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/ci-run-58.json` | `d3fcdbc` | — |
| Historical isolated native Phase 1A smoke (`8c2dae2`) | `PARTIALLY VERIFIED` | Isolated Antigravity PM/Architect role prompt on disposable fixture | Valid 15-section contract with 8 ACs | Antigravity CLI 1.5.31 / `gemini-4-neon-high`; exit 0; 92.662735 s; 29,684 tokens; validator ok, revision `rev-a0e0c9c3744f`; one main-agent-variant run, no orchestrator/approval/other roles/Phases 2–4 | `benchmark/native-smoke/phase1a-20261216/status.json` | `8c2dae2` (historical) | Not full E2E; kept separate from current head |
| Standalone CLI Native E2E (`claude` / `agy` headless) at current head | `BLOCKED` | Run `/ship-feature --mode lean` on disposable fixture via installed runtime | Phases 1–5 complete through native CLI entry point | Real Antigravity request failed with HTTP 429 `RESOURCE_EXHAUSTED` (usage 0, resets in 3h16m12s; Gemini weekly 0% reset `2026-12-16T14:39:59Z`); Claude Code probe returned HTTP 429 `usage_limit_reached` weekly (reset `2026-12-17 07:00 Asia/Jakarta`); light Antigravity probe succeeded (`OK.\n`, 4.124 s, 14,702 tokens); no orchestration/artifacts | `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json`, `agy-e2e.json`, `agy-e2e.err`, `claude-probe.out`, `agy-probe.out`, `agy-usage.txt` | `d3fcdbc` | HTTP 429 quota exhaustion on both runtimes; no aggressive retry |
| Full C0–C3 36-run/runtime standalone benchmark | `BLOCKED` (campaigns `BLOCKED`; cells `NOT RUN`) | 3 valid runs/cell × 12 cells per runtime (`72` runs total) | Reproducible multi-run comparison across Direct/Lean/Standard/Full with separate time accounting | Both `claude-code` and `antigravity-cli` campaigns `BLOCKED` (0/12 pilot cells launched); separate 12/12-cell Antigravity in-session pilot (1 run/cell, `gemini-4-neon-medium`) is `VERIFIED`; human approval wait time in pilot `NOT AVAILABLE` | `benchmark/results/protocol-status.json`, `benchmark/results/c0-c3-antigravity-pilot.json`, `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json` | `d3fcdbc` | HTTP 429 on both runtimes; no standalone campaign runner; approval wait timing not captured |
| Cross-runtime reviewer evaluation & current-head reviewer re-run | `BLOCKED` | Same reviewer-case cells on Claude Code plus current-head Antigravity re-run | Separate per-runtime metrics; no pooled token totals | No Claude Code runs; Antigravity real requests also 429-blocked. Historical 12-run baseline remains `PARTIALLY VERIFIED` (3 runs/cell, Antigravity 1.5.31 / `gemini-4-neon-high`); adjudication `PARTIALLY VERIFIED` with ground truth/metrics unchanged | `benchmark/reviewer-ground-truth/evaluation-status.json`, `adjudication-second-pass.json`, `benchmark/native-smoke/live-e2e-head-d3fcdbc-20261216/status.json` | `d3fcdbc` current attempt; runs historical `8c2dae2`/`64df22d` | HTTP 429 on both runtimes; current-head role prompt drift not re-measured |
