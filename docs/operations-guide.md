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
- **Native runtime and standalone benchmark status:** Committed baseline on `main` is **`4ccc6ea`** (`v1.5.2`), which passed GitHub Actions CI #81 (`50000530416`, **9/9** jobs) and had **189/189** Windows tests. With the local Windows hardening & multi-process concurrency tests on top of `4ccc6ea` (`BigInt` 64-bit NTFS `ino`/`dev` race verify, `openSync ENOENT` swap/dangling-symlink recheck, `validateWritableStateTarget` `STATE_FILE_READ_ERROR`/`RACE_ERROR` propagation, and `[20, 50, 100]` ms rename lock backoff), `node --test --test-concurrency=2` passes on Windows (**191 tests: 191 passed, 0 failed, 0 skipped** — including `22/22` in `test/risk-classification.test.js` with a real 150-iteration multi-process symlink-swap race and real separate-process `powershell.exe` `FileShare.None` / `FileShare.Read` locks), `node scripts/build-agents.js --check` passes (`agent files are up to date`), and `node benchmark/reviewer-ground-truth/check-dataset.js` returns `VERIFIED`. Standalone `agy plugin validate --strict .` (`0` warnings/notes) and `claude plugin validate .` (intentional cross-tool `marketplace.json` `logo` warning only) last ran on macOS `17d88dd` and are `NOT RUN` on this Windows host (`agy`/`claude` binaries absent).
  - **Antigravity in-session Native E2E, Current-HEAD Reviewer Benchmark, & Repeated Token/Latency Benchmark (`4ccc6ea` + local patch, `Gemini 4 Hydrogen (High)`):**
    - **Full Multi-Agent Brownfield Native E2E (`05a7279e`..`fc87e9f5`, `rev-6ab06875a907`):** `PASS` on a fresh `install.js --antigravity --force` brownfield ledger project (`HIGH`/`FULL`): `pm-architect` Pass 1 (`05a7279e`, `35,472` non-cached tokens) -> `BLOCKED` before human approval -> explicit `approved` gate (`RUN_PHASE_2_WORKERS`) -> `context-pack.js` (`sha256: df900101c769`, `3,623 B`) -> `backend-engineer` (`de9737c7`, TDD Red 1/6 -> Green 6/6, `46,715` tokens) -> **parallel** `spec-compliance-reviewer` (`38385b32`, `33,340` tokens) + `quality-unslop-reviewer` (`d4d81bb7`, `35,873` tokens, overlap `11:07:55Z–11:08:14Z`, both `FINDINGS: none`) -> `qa-engineer` (`fc87e9f5` via `qa-isolate.js --compact`: `PASS`, `6/6`, `1,170 ms`, `fingerprintMatch: true`, `cleanedUp: true`, `40,621` tokens) -> `REPORT_DONE` (`192,021` total non-cached subagent tokens, `461,377` cached).
    - **Current-HEAD Reviewer Benchmark Re-run (12 isolated Antigravity subagent runs: 2 roles × 2 cases × 3 repeats, `Gemini 4 Hydrogen (High)`):** Precision **88.9%** (`72/81` vs historical `81.8%`), Recall **100.0%** (`72/72`), Exact Severity **84.7%** (`61/72` vs historical `68.1%`, Case-01 `36/36 = 100%`), Within-One-Level Severity **100.0%** (`72/72` vs historical `98.6%`), and **`0`** false alarms on `known_non_findings` (`NF-01..NF-05`); all `9/9` non-seeded findings are valid additional snapshot defects (missing tests, dead `64 KiB` size check, unguarded `body`). Single author snapshot adjudication (`PARTIALLY VERIFIED`; historical `evaluation-status.json` dataset unchanged).
    - **Repeated Token & Latency Benchmark:**
      - Deterministic CLI `N = 10` (`"Update README to add a payment endpoint"`): Arm A (`--state JSON`) = `3,142 B` stdout, mean `523.19 ms`, median `517.68 ms` (`453.54–606.62 ms`) vs Arm B (`--write-state`/`--state-file`/`--cleanup`) = `2,724 B` stdout (**−13.3%**), mean `602.88 ms`, median `543.52 ms` (`497.66–931.46 ms`, `+25.84 ms` median atomic/inode overhead across 4 spawns).
      - Identical-prompt multi-turn agent benchmark (`N = 3` runs/arm, `Gemini 4 Hydrogen (High)`): Arm A (`b64a7122`, `4f53f5c9`, `2a967b20`) hit Windows PowerShell 5.1 quote-stripping failures on inline `--state` JSON in **3/3** runs (needing extra retry turns), generating `6,822.3` mean / `6,222` median `outputTokens` (`5,964–8,281`) and `52,650.3` mean / `60,213` median non-cached `totalTokens` (`35,179–62,559`, `9–10` turns). Arm B (`2f15ea5c`, `a56cae2f`, `fe1a0a2e`) succeeded with **0/3** quote errors and **−41.7% mean / −38.5% median `outputTokens`** (`3,980.7` mean / `3,829` median, `3,291–4,822`), while non-cached `totalTokens` averaged `59,001.0` / median `51,643` (`37,239–88,121`, **−14.2% median** / **+12.1% mean**) because one Arm B cache-miss outlier (`fe1a0a2e`: `84,292` `inputTokens`) outweighed the small (`418 B`) stdout reduction. Output-byte compaction alone does not guarantee lower non-cached total tokens across stochastic prompt-cache variations.
  - **Historical macOS standalone CLI E2E (`17d88dd`, `agy` `1.5.32` / `claude` CLI):** Antigravity `agy` multi-turn clarification `PASS` (`18.17s` -> `DOCUMENTATION`/`QUICK`/`LOW`) and fast-path benchmarks `PASS` (`BENCH_RO` `−51.2%`, `BENCH_DOC` `−33.6%` non-cached tokens); Claude Code `claude` CLI multi-turn clarification (`11.67s` -> `11.20s`), read-only (`19.34s`), and Full `HIGH`/`FULL` Human Approval Gate (`73.08s` -> Phases 2–5 `PASS`). Current-HEAD standalone `claude` and `agy` CLI E2E remain `NOT RUN` on this Windows host because those binaries are absent.
  - Historical `a80fbd6` and `d3fcdbc` / `8c2dae2` benchmarks remain preserved in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md).
- **CI matrix status:** GitHub Actions 9-job matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `18`/`22`/`24`) passed **9/9** on **`4ccc6ea`** (CI #81, run [`50000530416`](https://github.com/mluthfiich/ship-feature/actions/runs/50000530416)) and runs automatically on every push to `main`.
- **Reviewer evaluation scope:** the 12-run historical baseline in `evaluation-status.json` (`PARTIALLY VERIFIED`, `8c2dae2`/`64df22d`, Antigravity CLI 1.5.31 / `Gemini 4 Neon (High)`) remains untouched and `VERIFIED` for integrity; current-HEAD 12-run Antigravity evaluation (`4ccc6ea` + local patch, `Gemini 4 Hydrogen (High)`) above validates current calibrated prompts under the same single-adjudicator snapshot protocol (`PARTIALLY VERIFIED`; `claude` CLI `NOT RUN`).

---

## 9. Production Release Checklist (`v1.5.2`)

Status vocabulary: `PASS`, `PASS WITH WARNINGS`, `PARTIALLY VERIFIED`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. `BLOCKED` means an external condition (HTTP 429 quota) prevented execution; `NOT RUN` is reserved for checks never attempted. No Git tag, npm publish, or GitHub Release has been executed.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run / Blocked |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed in full automated test suite (0 failed) | `test/manifests.test.js` | `4ccc6ea` + local race/lock & doc patch | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `scripts/build-agents.js` | `4ccc6ea` + local race/lock & doc patch | — |
| Full local automated test suite | `PASS` | `node --test --test-concurrency=2` | 0 failures across all unit & integration suites | Verified on Windows: **191 tests, 191 passed, 0 failed, 0 skipped** (`22/22` in `test/risk-classification.test.js` incl. real multi-process Windows symlink-swap race & `FileShare` OS locks) | `npm test` | `4ccc6ea` + local race/lock & doc patch | — |
| Installer & fresh-install compatibility | `PASS` | `test/install.test.js` + clean temp install | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Passed in `npm test` and verified via clean temp install (`181.91 ms`, `.agents/skills/ship-feature` + 9 agents) | `test/install.test.js`, `scripts/install.js` | `4ccc6ea` + local race/lock & doc patch | — |
| Reviewer dataset integrity & current-HEAD benchmark | `PASS` (`VERIFIED` dataset / `PARTIALLY VERIFIED` runs) | `node benchmark/reviewer-ground-truth/check-dataset.js` + 12 current-HEAD runs | Exit `0`, `status: VERIFIED`, plus current-HEAD precision/recall/severity measured | Dataset `VERIFIED` (12 historical runs); current-HEAD 12-run re-run (`Gemini 4 Hydrogen High`): **88.9% precision (`72/81`), 100% recall (`72/72`), 84.7% exact severity (`61/72`), 100% within-1-level, 0 NF false alarms** | `benchmark/reviewer-ground-truth/dataset-integrity-check.json`, transcripts `dfc66ec3`..`5d4f03dc` | `d3fcdbc` (dataset) / `4ccc6ea` (re-run) | Single adjudicator & one runtime family (`claude` CLI `NOT RUN`) |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm pack --dry-run` (via `test/manifests.test.js`) | Only shipped runtime/skill/agent files included, version `1.5.2` | Passed in `test/manifests.test.js` (`ship-feature@1.5.2`) | `package.json`, `test/manifests.test.js` | `4ccc6ea` + local race/lock & doc patch | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + SVG data URI | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `4ccc6ea` + local race/lock & doc patch | — |
| Official Claude validator (`claude plugin validate .`) | `PASS WITH WARNINGS` (`17d88dd` macOS) / `NOT RUN` (Windows host) | `claude plugin validate .` | Exit `0` with no errors | macOS `17d88dd`: Exit `0` (only cross-tool `marketplace.json` `logo` warning); Windows host: `NOT RUN` (`claude` CLI absent) | `.claude-plugin/plugin.json`, `.claude-plugin/icon.png` | `17d88dd` (macOS) | `claude` CLI binary absent on Windows host |
| Official Antigravity validator (`agy plugin validate --strict .`) | `PASS` (`17d88dd` macOS) / `NOT RUN` (Windows host) | `agy plugin validate --strict .` | Exit `0` with no errors | macOS `17d88dd`: Exit `0`, 0 warnings (`1` skill, `9` agents); Windows host: `NOT RUN` (`agy` CLI absent) | `.antigravity-plugin/plugin.json` | `17d88dd` (macOS) | `agy` CLI binary absent on Windows host |
| GitHub Actions 9-job CI matrix (`4ccc6ea`) | `PASS` (`4ccc6ea`) / `PENDING` (local race/lock edits) | GitHub Actions push to `main` (`.github/workflows/ci.yml`) | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-latest` × Node `18`/`22`/`24`) | CI run [`50000530416`](https://github.com/mluthfiich/ship-feature/actions/runs/50000530416) (#81) on `4ccc6ea`: **9/9 `success`** (`ubuntu`/`windows`/`macos` × Node `18`/`22`/`24`) | GitHub Actions `50000530416` | `4ccc6ea` | Local race/lock & doc edits in working tree |
| Antigravity Full Native E2E (`05a7279e`..`fc87e9f5`) & Repeated Benchmark | `PASS` (in-session `Gemini 4 Hydrogen (High)`) | Full 5-agent brownfield lifecycle + `N = 10` CLI latency + `N = 3`/arm token telemetry | PM -> approval gate -> context-pack -> TDD worker -> parallel reviewers -> `qa-isolate.js` -> `REPORT_DONE` + repeated stats | Full E2E `PASS` (`192,021` non-cached tokens, parallel reviewer overlap, `qa-isolate.js` `6/6` `fingerprintMatch: true`); `N=10` CLI stdout `−13.3%`, median `+25.84 ms`; `N=3` agent `outputTokens` `−41.7%` mean / `−38.5%` median (`0/3` vs `3/3` PowerShell errors), `totalTokens` median `−14.2%` / mean `+12.1%` (cache variance) | `skills/ship-feature/scripts/workflow-check.js`, transcripts `05a7279e`..`fc87e9f5`, `b64a7122`..`fe1a0a2e` | `4ccc6ea` + local race/lock & doc patch | Standalone `agy` CLI `NOT RUN` on Windows host |
| Claude Code CLI Native Multi-Turn E2E (`claude`) | `PASS` (`17d88dd` macOS) / `NOT RUN` (Windows host re-check) | Isolated temp fixtures via `scripts/install.js --claude --force` + `claude -p` / `--resume` | Multi-turn clarification, read-only, and `HIGH`/`FULL` human approval gate -> Phases 2–5 complete | macOS `17d88dd`: Clarification `PASS` (`11.67s` -> `11.20s`), Read-only `PASS` (`19.34s`), Full `HIGH` Approval Gate `PASS` (`73.08s`); Windows host cross-runtime re-check `NOT RUN` | `claude -p --output-format json` | `17d88dd` (macOS) | `claude` CLI binary absent on Windows host |
