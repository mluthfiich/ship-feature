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
- **Agent selection (`AUTO` default | `MANUAL`)**: `node skills/ship-feature/scripts/workflow-check.js route --brief --compact -- <arguments>` computes semantic `intentState`, `requiresClarification`, `directOrchestrator`, routing, and daily briefs in one call. Any unresolved ambiguous operation sets `requiresClarification: true`, `needsDiscovery: false`, `directOrchestrator: "clarification-required"`, and `selectedAgents: []` for **both `AUTO` and `MANUAL`** (including `FULL` and `HIGH`/`CRITICAL`, and even when mixed with affirmative implementation clauses — preserving all 6 non-ambiguous intent buckets, `orderedOperations`, `pendingAgents`, `mode`, `prdPath`, `affectedPaths`, and `riskFloor` inside `recoveryState` without downgrading risk). Clear implementation with an unknown target module separately uses `needsDiscovery: true` and `directOrchestrator: "targeted-discovery-or-clarify"`. Once the user clarifies, run `node skills/ship-feature/scripts/workflow-check.js clarify --state '<recoveryState JSON>' --brief --compact -- <clarification>` (or `--state-file <path>`) to bind short/full replies to `unresolvedOperations` while preserving operation order and deduplicating repeated clauses (clarification never substitutes for explicit human approval). `route --paths <a,b> --initial-risk <initialRisk>` reassesses risk monotonically after discovery.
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
- **Native runtime and standalone benchmark status:** On `main` (`v1.5.2` P1/P2 clarification-binding, `clarify` CLI, and order/dedup recovery hardening), `npm test` passes locally (`184` tests: `178` pass, `0` fail, `6` Windows-only skipped on macOS Node `v24.22.1`), `node scripts/build-agents.js --check` passes, `agy plugin validate --strict .` passes with **0 warnings/notes**, and `claude plugin validate .` passes plugin directory checks cleanly (only the intentional cross-tool `marketplace.json` `logo` warning remains).
  - **Antigravity (`agy` `1.5.32`, `gemini-4-carbon-medium`) native E2E & latest benchmark (`17d88dd`):** Multi-turn interactive clarification (`--resume`) `PASS` (`T1`: `18.17s` / `21,999` tokens, `0` edits -> `T2`: resolved via `resumeAfterClarification` to `DOCUMENTATION` / `QUICK` / `LOW`, only `README.md`); fresh latest-version benchmark `PASS` (`BENCH_RO` `Check JWT claims.`: `48.39s` / `33,151` non-cached / `71,502` cache reads, `−51.2%` vs pre-fast-path `67,923`; `BENCH_AMBIG`: `30.11s` / `27,315` non-cached; `BENCH_DOC`: `75.43s` / `37,628` non-cached / `95,133` cache reads, `−33.6%` vs pre-fast-path `56,681`, only `README.md`). Interactive multi-turn `FULL` approval in Antigravity remains `NOT RUN` (verified end-to-end on Claude Code below).
  - **Claude Code (`claude` CLI) native multi-turn E2E (`17d88dd`):** `PASS` across all tested flows — Multi-turn clarification (`T1`: `11.67s`, `0` edits -> `T2` `--resume`: `11.20s`, `0` code edits), Read-only (`19.34s`, `0` edits), and **Full Multi-Turn `HIGH`/`FULL` Human Approval Gate** (`--mode lean Fix JWT claim validation...`: `T1` `73.08s` wrote `docs/task-contract.md`, `0` edits to `src/`, stopped awaiting `approved` -> `T2` `--resume` `"approved"` completed Phases 2–5, modified only `src/auth/jwt.js` `+2/-2` and `test/jwt.test.js`, `npm test` `PASS`).
  - Historical `a80fbd6` and `d3fcdbc` / `8c2dae2` benchmarks remain preserved in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md).
- **CI matrix status:** GitHub Actions 9-job matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `18`/`22`/`24`) passed **9/9** on `17d88dd` (run [`49939351012`](https://github.com/mluthfiich/ship-feature/actions/runs/49939351012)) and runs automatically on every push to `main`.
- **Reviewer evaluation scope:** the 12-run reviewer baseline (`PARTIALLY VERIFIED`) is historical (`8c2dae2`/`64df22d`, Antigravity CLI 1.5.31 / `gemini-4-neon-high`); current-head reviewer prompts add stricter severity/simplicity calibration and have not been re-run because of the 429 limits. Offline second-pass adjudication is a single non-independent adjudicator over recorded outputs with ground truth and metrics unchanged.

---

## 9. Production Release Checklist (`v1.5.2`)

Status vocabulary: `PASS`, `PASS WITH WARNINGS`, `PARTIALLY VERIFIED`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. `BLOCKED` means an external condition (HTTP 429 quota) prevented execution; `NOT RUN` is reserved for checks never attempted. No Git tag, npm publish, or GitHub Release has been executed.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run / Blocked |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed in full automated test suite (0 failed) | `test/manifests.test.js` | `1804436` + local single-fd/durability patch | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `scripts/build-agents.js` | `1804436` + local single-fd/durability patch | — |
| Full local automated test suite | `PASS` | `node --test --test-concurrency=2` | 0 failures across all unit & integration suites | Verified on Windows: **189 tests, 189 passed, 0 failed, 0 skipped** (macOS `401a39e`: 178 passed, 6 Windows-only skipped) | `npm test` | `1804436` + local single-fd/durability patch | — |
| Installer & fresh-install compatibility | `PASS` | `test/install.test.js` + clean temp install | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Passed in `npm test` and verified via clean temp install (`01bfd129`: `SKILL.md` + 9 agents) | `test/install.test.js`, `scripts/install.js` | `1804436` + local single-fd/durability patch | — |
| Reviewer dataset integrity, arithmetic & second-pass adjudication coverage | `PASS` (`VERIFIED`) | `node benchmark/reviewer-ground-truth/check-dataset.js` | Exit `0`, `status: VERIFIED`, 12 runs, adjudication and cross-runtime blocks validated | Exit `0`; `status: VERIFIED`; 12 historical runs | `benchmark/reviewer-ground-truth/dataset-integrity-check.json` | `d3fcdbc` (historical dataset) | — |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm pack --dry-run` (via `test/manifests.test.js`) | Only shipped runtime/skill/agent files included, version `1.5.2` | Passed in `test/manifests.test.js` (`ship-feature@1.5.2`) | `package.json`, `test/manifests.test.js` | `1804436` + local single-fd/durability patch | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + SVG data URI | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `1804436` + local single-fd/durability patch | — |
| Official Claude validator (`claude plugin validate .`) | `PASS WITH WARNINGS` (`17d88dd` macOS) / `NOT RUN` (Windows host) | `claude plugin validate .` | Exit `0` with no errors | macOS `17d88dd`: Exit `0` (only cross-tool `marketplace.json` `logo` warning); Windows host: `NOT RUN` (`claude` CLI absent) | `.claude-plugin/plugin.json`, `.claude-plugin/icon.png` | `17d88dd` (macOS) | `claude` CLI binary absent on Windows host |
| Official Antigravity validator (`agy plugin validate --strict .`) | `PASS` (`17d88dd` macOS) / `NOT RUN` (Windows host) | `agy plugin validate --strict .` | Exit `0` with no errors | macOS `17d88dd`: Exit `0`, 0 warnings (`1` skill, `9` agents); Windows host: `NOT RUN` (`agy` CLI absent) | `.antigravity-plugin/plugin.json` | `17d88dd` (macOS) | `agy` CLI binary absent on Windows host |
| GitHub Actions 9-job CI matrix (`1804436`) | `PASS` (`1804436`) / `PENDING` (local single-fd/durability edits) | GitHub Actions push to `main` (`.github/workflows/ci.yml`) | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-latest` × Node `18`/`22`/`24`) | CI run [`49991862932`](https://github.com/mluthfiich/ship-feature/actions/runs/49991862932) (#79) on `1804436`: **9/9 `success`** (`ubuntu`/`windows`/`macos` × Node `18`/`22`/`24`) | GitHub Actions `49991862932` | `1804436` | Local single-fd/durability edits uncommitted |
| Antigravity Native E2E (`01bfd129`) & Identical-Turn Token Benchmark (`8bc68fcb` vs `586144eb`) | `PASS` (in-session `gemini-4-neon-medium`) | Hardened lifecycle E2E (`01bfd129`) + strictly identical 3-turn Arm A (`8bc68fcb`) vs Arm B (`586144eb`) | Single-fd `readStateFileSafely`, `INVALID_STATE_FILE` on dir, FULL gate, `qa-isolate.js`, `REPORT_DONE` + identical-turn benchmark | E2E `01bfd129`: all 4 stages `PASS`; Identical-turn (`3` turns each): Arm B stdout `2,860` B vs Arm A `3,554` B (`-19.5%`), total tokens `37,216` vs `36,316` (`+2.5%` reasoning variance; `-11.1%` saving in `27183da6` vs `f5141da3` comes from saving 1 manual I/O turn) | `skills/ship-feature/scripts/workflow-check.js`, transcripts `01bfd129`, `8bc68fcb`, `586144eb` | `1804436` + local single-fd/durability patch | Standalone `agy` CLI `NOT RUN` on Windows host |
| Claude Code CLI Native Multi-Turn E2E (`claude`) | `PASS` (`17d88dd` macOS) / `NOT RUN` (Windows host re-check) | Isolated temp fixtures via `scripts/install.js --claude --force` + `claude -p` / `--resume` | Multi-turn clarification, read-only, and `HIGH`/`FULL` human approval gate -> Phases 2–5 complete | macOS `17d88dd`: Clarification `PASS` (`11.67s` -> `11.20s`), Read-only `PASS` (`19.34s`), Full `HIGH` Approval Gate `PASS` (`73.08s`); Windows host cross-runtime re-check `NOT RUN` | `claude -p --output-format json` | `17d88dd` (macOS) | `claude` CLI binary absent on Windows host |
