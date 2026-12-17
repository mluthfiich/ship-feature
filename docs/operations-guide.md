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
- **Native runtime and standalone benchmark status:** On `main` (`v1.5.2`, base `6493a0a` + Windows symlink-race & file-lock patch), `node --test --test-concurrency=2` passes locally on Windows (**189 tests: 189 passed, 0 failed, 0 skipped**, `69.7s`), `node scripts/build-agents.js --check` passes (`agent files are up to date`), and `node benchmark/reviewer-ground-truth/check-dataset.js` returns `VERIFIED`. Standalone `agy plugin validate --strict .` (`0` warnings/notes) and `claude plugin validate .` (only the intentional cross-tool `marketplace.json` `logo` warning) last passed on macOS `17d88dd` and are `NOT RUN` on this Windows host (`agy`/`claude` binaries absent).
  - **Antigravity in-session Timed Native E2E & Identical-Turn Benchmark (`6493a0a` + local patch, `gemini-4-neon-medium`):**
    - Timed Native E2E (`6355481d`): `PASS` in **5,964.06 ms** total wall-clock — Stage 1 Fresh Install (`1,077.58 ms`), Stage 2 Multi-Turn Clarify `--write-state`/`--cleanup` (`1,097.96 ms`, `HIGH`/`FULL`, state auto-deleted), Stage 3 FULL Approval Gate + `qa-isolate.js` (`1,859.94 ms`, `fingerprintMatch: true`) + `REPORT_DONE` (`3,522.10 ms`), Stage 4 Cleanup (`122.87 ms`).
    - Identical-turn benchmark (`3` turns each, same model/prompt/context): Arm A old manual state (`d9387291`) emitted `3,558 B` stdout in `665.72 ms` CLI sum (`811.46 ms` wall; `9,400` non-cached / `85,368` cached tokens) vs Arm B atomic `--write-state` + `--cleanup` (`4a6c7d97`) emitting `2,860 B` stdout (**−19.6%**) in `845.14 ms` CLI sum (`1,007.76 ms` wall; `+179.42 ms` CLI overhead for atomic write, `fsync`, `(dev, ino)` verification, and cleanup; `10,407` non-cached / `86,537` cached tokens, `+10.7%` single-run reasoning variance at equal turn count; saving 1 manual I/O turn in `27183da6` vs `f5141da3` yielded `−11.1%` total tokens).
  - **Historical macOS standalone CLI E2E (`17d88dd`, `agy` `1.5.32` / `claude` CLI):** Antigravity `agy` multi-turn clarification `PASS` (`18.17s` -> `DOCUMENTATION`/`QUICK`/`LOW`) and fast-path benchmarks `PASS` (`BENCH_RO` `−51.2%`, `BENCH_DOC` `−33.6%` non-cached tokens); Claude Code `claude` CLI multi-turn clarification (`11.67s` -> `11.20s`), read-only (`19.34s`), and Full `HIGH`/`FULL` Human Approval Gate (`73.08s` -> Phases 2–5 `PASS`). Current-HEAD standalone `claude` and `agy` CLI E2E remain `NOT RUN` on this Windows host because those binaries are absent.
  - Historical `a80fbd6` and `d3fcdbc` / `8c2dae2` benchmarks remain preserved in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md).
- **CI matrix status:** GitHub Actions 9-job matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `18`/`22`/`24`) passed **9/9** on `6493a0a` (CI #80, run [`49998317617`](https://github.com/mluthfiich/ship-feature/actions/runs/49998317617)) and runs automatically on every push to `main`.
- **Reviewer evaluation scope:** the 12-run reviewer baseline (`PARTIALLY VERIFIED`) is historical (`8c2dae2`/`64df22d`, Antigravity CLI 1.5.31 / `gemini-4-neon-high`); current-head reviewer prompts add stricter severity/simplicity calibration and have not been re-run because of the 429 limits. Offline second-pass adjudication is a single non-independent adjudicator over recorded outputs with ground truth and metrics unchanged.

---

## 9. Production Release Checklist (`v1.5.2`)

Status vocabulary: `PASS`, `PASS WITH WARNINGS`, `PARTIALLY VERIFIED`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. `BLOCKED` means an external condition (HTTP 429 quota) prevented execution; `NOT RUN` is reserved for checks never attempted. No Git tag, npm publish, or GitHub Release has been executed.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run / Blocked |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed in full automated test suite (0 failed) | `test/manifests.test.js` | `6493a0a` + local Windows symlink-race/file-lock patch | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `scripts/build-agents.js` | `6493a0a` + local Windows symlink-race/file-lock patch | — |
| Full local automated test suite | `PASS` | `node --test --test-concurrency=2` | 0 failures across all unit & integration suites | Verified on Windows: **189 tests, 189 passed, 0 failed, 0 skipped** (`69.7s`; includes `20/20` in `test/risk-classification.test.js` with real NTFS file-locking & symlink-race tests) | `npm test` | `6493a0a` + local Windows symlink-race/file-lock patch | — |
| Installer & fresh-install compatibility | `PASS` | `test/install.test.js` + clean temp install | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Passed in `npm test` and verified via clean temp install (`6355481d`: `SKILL.md` + 9 agents in `1,077.58 ms`) | `test/install.test.js`, `scripts/install.js` | `6493a0a` + local Windows symlink-race/file-lock patch | — |
| Reviewer dataset integrity, arithmetic & second-pass adjudication coverage | `PASS` (`VERIFIED`) | `node benchmark/reviewer-ground-truth/check-dataset.js` | Exit `0`, `status: VERIFIED`, 12 runs, adjudication and cross-runtime blocks validated | Exit `0`; `status: VERIFIED`; 12 historical runs | `benchmark/reviewer-ground-truth/dataset-integrity-check.json` | `d3fcdbc` (historical dataset) | — |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm pack --dry-run` (via `test/manifests.test.js`) | Only shipped runtime/skill/agent files included, version `1.5.2` | Passed in `test/manifests.test.js` (`ship-feature@1.5.2`) | `package.json`, `test/manifests.test.js` | `6493a0a` + local Windows symlink-race/file-lock patch | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + SVG data URI | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `6493a0a` + local Windows symlink-race/file-lock patch | — |
| Official Claude validator (`claude plugin validate .`) | `PASS WITH WARNINGS` (`17d88dd` macOS) / `NOT RUN` (Windows host) | `claude plugin validate .` | Exit `0` with no errors | macOS `17d88dd`: Exit `0` (only cross-tool `marketplace.json` `logo` warning); Windows host: `NOT RUN` (`claude` CLI absent) | `.claude-plugin/plugin.json`, `.claude-plugin/icon.png` | `17d88dd` (macOS) | `claude` CLI binary absent on Windows host |
| Official Antigravity validator (`agy plugin validate --strict .`) | `PASS` (`17d88dd` macOS) / `NOT RUN` (Windows host) | `agy plugin validate --strict .` | Exit `0` with no errors | macOS `17d88dd`: Exit `0`, 0 warnings (`1` skill, `9` agents); Windows host: `NOT RUN` (`agy` CLI absent) | `.antigravity-plugin/plugin.json` | `17d88dd` (macOS) | `agy` CLI binary absent on Windows host |
| GitHub Actions 9-job CI matrix (`6493a0a`) | `PASS` (`6493a0a`) / `PENDING` (local Windows symlink-race/file-lock edits) | GitHub Actions push to `main` (`.github/workflows/ci.yml`) | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-latest` × Node `18`/`22`/`24`) | CI run [`49998317617`](https://github.com/mluthfiich/ship-feature/actions/runs/49998317617) (#80) on `6493a0a`: **9/9 `success`** (`ubuntu`/`windows`/`macos` × Node `18`/`22`/`24`) | GitHub Actions `49998317617` | `6493a0a` | Local Windows symlink-race/file-lock edits pending push |
| Antigravity Timed Native E2E (`6355481d`) & Identical-Turn Benchmark (`d9387291` vs `4a6c7d97`) | `PASS` (in-session `gemini-4-neon-medium`) | Timed lifecycle E2E (`6355481d`) + identical 3-turn Arm A (`d9387291`) vs Arm B (`4a6c7d97`) | Full install -> multi-turn clarify (`--write-state`/`--cleanup`) -> FULL gate -> `qa-isolate.js` -> `REPORT_DONE` + identical-turn token & latency measurement | E2E `6355481d`: `PASS` in `5,964.06 ms` wall (install `1,077.58 ms`, clarify `1,097.96 ms`, FULL+QA `3,522.10 ms` incl. `qa-isolate.js` `1,859.94 ms`, cleanup `122.87 ms`); Identical-turn (`3` turns): Arm B stdout `2,860 B` vs `3,558 B` (`-19.6%`), CLI sum `845.14 ms` vs `665.72 ms` (`+179.42 ms` atomic+fsync+inode overhead), tokens `10,407` vs `9,400` non-cached (`+10.7%` single-run reasoning variance) | `skills/ship-feature/scripts/workflow-check.js`, transcripts `6355481d`, `d9387291`, `4a6c7d97` | `6493a0a` + local Windows symlink-race/file-lock patch | Standalone `agy` CLI `NOT RUN` on Windows host |
| Claude Code CLI Native Multi-Turn E2E (`claude`) | `PASS` (`17d88dd` macOS) / `NOT RUN` (Windows host re-check) | Isolated temp fixtures via `scripts/install.js --claude --force` + `claude -p` / `--resume` | Multi-turn clarification, read-only, and `HIGH`/`FULL` human approval gate -> Phases 2–5 complete | macOS `17d88dd`: Clarification `PASS` (`11.67s` -> `11.20s`), Read-only `PASS` (`19.34s`), Full `HIGH` Approval Gate `PASS` (`73.08s`); Windows host cross-runtime re-check `NOT RUN` | `claude -p --output-format json` | `17d88dd` (macOS) | `claude` CLI binary absent on Windows host |
