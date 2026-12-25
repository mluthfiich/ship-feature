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

# Save pm-architect's contract word for word and seed Workflow State (Claude Code)
node skills/ship-feature/scripts/workflow-check.js contract . --from-agent <agent id> --risk HIGH --mode standard

# Record a step (rows edited in place, times and hashes stamped) and print the same check result
node skills/ship-feature/scripts/workflow-check.js state . --agent "backend-engineer | COMPLETED" --task "T1 | COMPLETED" --evidence "npm test -> PASS 12/12"

# Inspect next resume action explicitly
node skills/ship-feature/scripts/workflow-check.js resume .
```

- **Interrupted or failed run:** Re-run `/ship-feature` in the same workspace. The orchestrator calls `workflow-check.js resume .` and continues from the last valid checkpoint.
- **Active (`IN_PROGRESS`) worker or QA:** Never relaunched blindly; the scheduler returns `WAIT` or asks the operator before re-running.
- **Stale specialist artifacts:** Detected via `sha256` verification (`RERUN_STALE_ARTIFACT` in Phase 1; `BLOCKED_STALE_ARTIFACT` after approval).
- **Unknown or contradictory state:** Always fails closed with an explicit `BLOCKED_*` code.

---

## 6. Two-Stage Independent Review & Isolated QA

- **Phase 3 (Review):** `spec-compliance-reviewer` and `quality-unslop-reviewer` receive the exact same immutable `docs/review-snapshot.md` (written from git by `workflow-check.js snapshot`; sensitive, binary, and oversized files are withheld and named), run read-only without seeing each other's output, and apply calibrated severity (`Critical`, `High`, `Medium`, `Low`). Unresolved `Critical` or `High` findings block QA.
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
- **Native runtime and standalone benchmark status:** The native E2E and benchmark evidence below was recorded at **`d517fdf`** (`v1.5.2`), which passed GitHub Actions CI (`50041733489`, **9/9** jobs under the 9-job matrix of that time; the matrix has since been reduced to 7 jobs). Current HEAD status: [`release-evidence.md`](release-evidence.md). Local verification on macOS Node `v24.22.1` passes **191 tests (`184` passed, `0` failed, `7` Windows-only skipped; Windows CI runs `191/191`)** — including `test/risk-classification.test.js` (`22` tests covering real 150-iteration multi-process symlink-swap race, `BigInt` 64-bit inode checks, atomic writes, `--cleanup` unmanaged refusal, secret-leak assertions, and Windows `powershell.exe` `FileShare.None`/`FileShare.Read` OS locks) and `test/qa-isolation.test.js` (`34` tests). `node scripts/build-agents.js --check` passes (`agent files are up to date`), `node benchmark/reviewer-ground-truth/check-dataset.js` returns `VERIFIED`, `agy plugin validate --strict .` (`1.5.32`) passes with `0` warnings (`1` skill, `9` agents), and `claude plugin validate .` (`2.1.331`) passes with `1` benign cross-tool warning (`marketplace.json` `plugins[0].logo` ignored at load time).
  - **Current-HEAD (`d517fdf`) Standalone Cross-Runtime Native E2E & Profile-Scaling Benchmark (clean `scripts/install.js --force` per run, `29–32 ms`):**
    - **Claude Code CLI `2.1.331` (`claude-sonnet-5-5`) — 5/5 scenarios `PASS`:**
      - `Q1` (`QUICK` Read-Only): `PASS` (`14.50 s`, `0` agents, `0` edits, `44,132` non-cached model tokens [`8` in + `1,151` out + `42,973` cache creation; `163,862` cache read], `$0.20`).
      - `Q2` (`QUICK` Localized Bugfix): `PASS` (`50.56 s`, `1` agent `backend-engineer`, `2/2` tests PASS, `67,685` non-cached [`30` in + `6,122` out + `61,533` cache creation; `435,435` cache read], `$0.33`) — **−80.7% non-cached tokens** and **−86.5% latency** vs `F1` (`FULL`).
      - `C1` (`AMBIGUOUS` Gate): `PASS` (`14.64 s`, `0` agents, `0` edits, `45,002` non-cached, `$0.20`) — halted cleanly on trailing `, with tests in test/app.test.js`.
      - `C2` (`COORDINATED` Backend + Frontend): `PASS` (`84.85 s`, `2` agents `backend-engineer` + `frontend-engineer`, `13/13` tests PASS, `80,038` non-cached [`42` in + `11,025` out + `68,971` cache creation; `674,516` cache read], `$0.43`) — **−77.2% non-cached tokens** and **−77.4% latency** vs `F1` (`FULL`).
      - `F1` (`FULL` `HIGH`-risk 2-Turn Approval Gate): `PASS` (`375.79 s` total: Turn 1 `132.44 s` `pm-architect` -> `rev-52541351d6fb` `AWAITING_APPROVAL` with `0` edits to `src/`/`test/`, `100,613` non-cached; Turn 2 `--resume` `"approved"` `243.36 s` -> `backend-engineer`, `spec-compliance-reviewer`, `quality-unslop-reviewer`, `qa-engineer` via `qa-isolate.js` -> `11/11` tests PASS -> `REPORT_DONE`, `250,497` non-cached; `5` agents total, `351,110` non-cached, `$2.31`).
    - **Antigravity CLI `1.5.32` (`gemini-4-carbon-medium`) — 4 `PASS` / 1 `PARTIALLY VERIFIED` (harness `420 s` timeout):**
      - `Q1` (`QUICK` Read-Only): `PASS` (`27.41 s`, `0` agents, `0` edits, `23,816` orchestrator-turn total [`21,751` in + `2,065` out; `16,443` cache read]).
      - `Q2` (`QUICK` Localized Bugfix): `PASS` (`175.90 s`, `1` agent `backend-engineer` `e87f4ae5`, `2/2` tests PASS, `48,099` total [`42,552` in + `5,547` out; `174,854` cache read]).
      - `C1` (`AMBIGUOUS` Gate): `PASS` (`44.42 s`, `0` agents, `0` edits, `26,054` total [`22,474` in + `3,580` out; `16,477` cache read]).
      - `C2` (`COORDINATED` Backend + Frontend): `PARTIALLY VERIFIED` (`420.13 s` runner timeout before JSON emit, tokens `NOT AVAILABLE`; all 3 files `src/api/items.js`, `src/ui/items-view.js`, `test/app.test.js` implemented with `9/9` tests PASS and zero formal `docs/task-contract.md` created).
      - `F1` (`FULL` `HIGH`-risk 3-Turn incl. Interrupt/Resume Recovery): Turn 1 `PASS` (`296.61 s`, `pm-architect` `d3155165`, `rev-02069c1bc6b1`, `0` edits to `src/`/`test/`, `73,188` total); Turn 2 `PARTIALLY VERIFIED` (completed `backend-engineer` `d3bf9e8c` `5/5` tests PASS + **parallel** `spec-compliance-reviewer` `6986b878` & `quality-unslop-reviewer` `8f9a61bc` overlapping `13:25:22Z–13:26:15Z`, hit `420 s` runner timeout at `PHASE_4`, tokens `NOT AVAILABLE`); Turn 3 Resume `PASS` (`266.35 s`, resumed from `PHASE_4` checkpoint with `0` duplicate reruns -> `qa-engineer` `ffd94476` via `qa-isolate.js` `5/5` tests + `76` black-box assertions + `fingerprintMatch: true` -> `REPORT_DONE`, `71,401` total).
    - Full telemetry tables are recorded in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md) §15 (token schemas are never pooled across runtimes).
  - **Prior In-Session Antigravity Benchmarks (`4ccc6ea` + hardening patch, `Gemini 4 Hydrogen (High)`):**
    - **Full Multi-Agent Brownfield Native E2E (`05a7279e`..`fc87e9f5`, `rev-6ab06875a907`):** `PASS` (`192,021` non-cached subagent tokens, parallel reviewer overlap `11:07:55Z–11:08:14Z`, `qa-isolate.js` `6/6` `fingerprintMatch: true`).
    - **12-Run Reviewer Re-run (`dfc66ec3`..`5d4f03dc`):** Precision **88.9%** (`72/81`), Recall **100.0%** (`72/72`), Exact Severity **84.7%** (`61/72`), Within-One-Level **100.0%** (`72/72`), **`0`** false alarms on `known_non_findings` (`PARTIALLY VERIFIED`; single author adjudicator, `claude` CLI reviewer runs `NOT RUN`).
    - **Repeated State-File Token/Latency Benchmark:** `N = 10` CLI stdout `−13.3%`, median `+25.84 ms`; `N = 3`/arm agent `outputTokens` `−41.7%` mean / `−38.5%` median (`0/3` vs `3/3` Windows PowerShell quote errors), `totalTokens` median `−14.2%` / mean `+12.1%` (cache variance).
  - Historical `d3fcdbc` / `8c2dae2` / `b141525` baselines remain preserved separately in [`benchmark/results/benchmark-report.md`](../benchmark/results/benchmark-report.md).
- **CI matrix status:** the current matrix has 7 jobs (`ubuntu-latest` and `windows-latest` × Node `18`/`22`/`24`, `macos-latest` × Node `22`) and runs on every push to `main` and on pull requests; macOS Node `18`/`24` are not in CI. `d517fdf` passed **9/9** under the earlier 9-job matrix (run [`50041733489`](https://github.com/mluthfiich/ship-feature/actions/runs/50041733489), `HISTORICAL PASS`). Current CI result: [`release-evidence.md`](release-evidence.md).
- **Reviewer evaluation scope:** the 12-run historical baseline in `evaluation-status.json` (`PARTIALLY VERIFIED`, `8c2dae2`/`64df22d`, Antigravity CLI 1.5.31 / `Gemini 4 Neon (High)`) remains untouched and `VERIFIED` for integrity; the 12-run `4ccc6ea` Antigravity re-run (`Gemini 4 Hydrogen (High)`) validates current calibrated prompts under the same single-adjudicator snapshot protocol (`PARTIALLY VERIFIED`; `claude` CLI reviewer runs `NOT RUN`).

### Runtime telemetry: what each runtime provides

`workflow-check.js timing --runtime` reads Claude Code transcripts only. On any other runtime it answers `NOT AVAILABLE` with the reason and no number.

| Runtime | Timing | Token usage | Cache usage | Cost |
|---|---|---|---|---|
| Claude Code, inside a session (`timing --runtime`) | Available: run, per agent, orchestrator, gaps, user wait | Available: per agent and orchestrator | Available: read and write | `NOT AVAILABLE`: the transcript has no price |
| Claude Code, headless (`claude -p`, used by the native benchmark runner) | Available: per turn | Available | Available: read and write | CLI estimate (`total_cost_usd`), not an invoice |
| Antigravity, inside a session | `NOT AVAILABLE` | `NOT AVAILABLE`: the [hooks page](https://antigravity.google/docs/hooks) documents where `transcript.jsonl` is and a `modelName` field, but no token field | `NOT AVAILABLE` | `NOT AVAILABLE` |
| Antigravity CLI, headless (`agy -p --output-format json` or `stream-json`) | Run and step duration ([documented](https://antigravity.google/docs/cli/headless), recorded in this repository); time per agent not verified | Input, output, thinking and total (documented, recorded); split per agent not verified | Read only; whether it is part of the input is `UNVERIFIED` (one recorded run has more cache reads than input) | `NOT AVAILABLE`: no such field |

On Claude Code, `contextPacks` counts only what the transcript proves. `status: PARTIAL` means that some command may have built a pack (`unknown`) or some agent may have read one (`filesReadUnverified`), so a 0 next to it does not mean "none". On the Antigravity CLI, steps are not agents: usage per step is never reported as usage per agent.

No Antigravity transcript parser is shipped, because the content of that file is not documented. The official pages were read on 2026-12-25; the recorded Antigravity runs are from CLI 1.5.32 and 1.6.0. Token counts are never derived from bytes, characters or prompt length.

---

## 9. Production Release Checklist (`v1.5.2`)

Rows record the commit named in "Tested Commit" (`HISTORICAL PASS` when that is not HEAD); current HEAD status is in [`release-evidence.md`](release-evidence.md). Status vocabulary: `PASS`, `HISTORICAL PASS`, `PASS WITH WARNINGS`, `PARTIALLY VERIFIED`, `FAIL`, `BLOCKED`, `NOT RUN`, `N/A`. Every item records the verification procedure, expected outcome, actual result, evidence, commit SHA, and blocker/reason when not run. `BLOCKED` means an external condition (HTTP 429 quota) prevented execution; `NOT RUN` is reserved for checks never attempted. No Git tag, npm publish, or GitHub Release has been executed.

| Checklist Item | Status | Command / Procedure | Expected Result | Actual Result | Evidence | Tested Commit | Reason if Not Run / Blocked |
|---|---|---|---|---|---|---|---|
| Package & manifest versions match (`1.5.2`) | `PASS` | `node --test test/manifests.test.js` | All manifests parse cleanly and report `1.5.2` | Passed in full automated test suite (`0` failed; `package.json`, `.claude-plugin/*`, `.antigravity-plugin/plugin.json` all `1.5.2`) | `test/manifests.test.js` | `d517fdf` | — |
| Canonical ↔ generated agent sync (18 files) | `PASS` | `node scripts/build-agents.js --check` | Exit `0` (`agent files are up to date`) | Exit `0` (`agent files are up to date`) | `scripts/build-agents.js` | `d517fdf` | — |
| Full automated test suite & security regressions | `PASS` | `npm test` (macOS) + GitHub Actions Windows/Ubuntu/macOS CI | `0` failures across all unit, routing, QA isolation, symlink-race, inode, OS lock, cleanup, and secret-leak tests | macOS Node `v24.22.1`: **191 tests (`184` pass, `0` fail, `7` Windows-only skipped)**; Windows CI (`50041733489`): **191/191 pass** (incl. real 150-iter symlink race & `FileShare` locks) | `npm test`, `test/risk-classification.test.js`, `test/qa-isolation.test.js`, CI `50041733489` | `d517fdf` | — |
| Installer & fresh-install compatibility | `PASS` | `test/install.test.js` + 10 clean temp installs (`--claude --force` & `--antigravity --force`) | Installs 9 Claude + 9 Antigravity agents, protects overwrites without `--force` | Passed in `npm test` and verified via 10/10 clean temp installs (`29–32 ms` each) | `test/install.test.js`, `scripts/install.js` | `d517fdf` | — |
| Reviewer dataset integrity & calibrated re-run | `PASS` (`VERIFIED` dataset / `PARTIALLY VERIFIED` runs) | `node benchmark/reviewer-ground-truth/check-dataset.js` + 12-run `4ccc6ea` re-run | Exit `0`, `status: VERIFIED`, plus precision/recall/severity measured | Dataset `VERIFIED` (`12` historical runs); `4ccc6ea` 12-run Antigravity re-run: **88.9% precision (`72/81`), 100% recall (`72/72`), 84.7% exact severity (`61/72`), 100% within-1-level, `0` NF false alarms** | `benchmark/reviewer-ground-truth/dataset-integrity-check.json`, transcripts `dfc66ec3`..`5d4f03dc` | `d517fdf` (check) / `4ccc6ea` (re-run) | Single adjudicator & one runtime family (`claude` CLI reviewer runs `NOT RUN`) |
| Package tarball dry-run (`npm pack`) | `PASS` | `npm pack --dry-run` + `test/manifests.test.js` | Only shipped runtime/skill/agent files included, version `1.5.2` | Passed (`ship-feature-1.5.2.tgz`; only `scripts/install.js`, `skills/ship-feature/**`, `agents/*.md`, `agents-claude/*.md`, `package.json`, `README.md`, `LICENSE`) | `package.json`, `test/manifests.test.js` | `d517fdf` | — |
| Logo & marketplace metadata syntax | `PASS` | Validated SVG + base64 `logo` data URI in `test/manifests.test.js` | Valid JSON + `assets/ship-feature-logo.svg` + valid data URIs | Both `marketplace.json` files valid JSON + decoded SVG data URIs + `.claude-plugin/icon.png` present | `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` | `d517fdf` | — |
| Official Claude validator (`claude plugin validate .`) | `PASS WITH WARNINGS` | `claude plugin validate .` (`2.1.331`) | Exit `0` with no errors | Exit `0` (`1` skill, `9` agents; `1` benign warning on unknown cross-tool `marketplace.json` `plugins[0].logo` ignored at load time) | `.claude-plugin/plugin.json`, `.claude-plugin/icon.png` | `d517fdf` | — |
| Official Antigravity validator (`agy plugin validate --strict .`) | `PASS` | `agy plugin validate --strict .` (`1.5.32`) | Exit `0` with no errors | Exit `0`, `0` warnings (`1` skill, `9` agents) | `.antigravity-plugin/plugin.json` | `d517fdf` | — |
| GitHub Actions CI matrix at `d517fdf` (9 jobs then; now 7) | `HISTORICAL PASS` | GitHub Actions push to `main` (`.github/workflows/ci.yml`) | 9/9 matrix jobs pass (`ubuntu`/`windows`/`macos-latest` × Node `18`/`22`/`24`) | CI run [`50041733489`](https://github.com/mluthfiich/ship-feature/actions/runs/50041733489) on `d517fdf`: **9/9 `success`** (`ubuntu`/`windows`/`macos` × Node `18`/`22`/`24`) | GitHub Actions `50041733489` | `d517fdf` | — |
| Claude Code Standalone Native E2E & Benchmark (`claude`) | `PASS` | Clean `install.js --claude --force` + `claude -p` / `--resume` across `Q1`, `Q2`, `C1` (Ambiguity), `C2` (`COORDINATED`), `F1` (`FULL` 2-Turn) | All profiles route accurately, enforce approval & isolation, and pass `npm test` | **5/5 `PASS`** (`Q1` `14.50 s`/`0` agents; `Q2` `50.56 s`/`1` agent/`−80.7%` non-cached tokens vs `F1`; `C1` `14.64 s` `AMBIGUOUS` gate; `C2` `84.85 s`/`2` agents/`13/13` tests/`−77.2%` tokens vs `F1`; `F1` `375.79 s`/`5` agents/`qa-isolate.js`/`11/11` tests -> `REPORT_DONE`) | `benchmark/results/benchmark-report.md` §15 | `d517fdf` | — |
| Antigravity Standalone Native E2E & Benchmark (`agy`) | `PASS` (`Q1`/`Q2`/`C1`/`F1` w/ Resume) / `PARTIALLY VERIFIED` (`C2` timeout) | Clean `install.js --antigravity --force` + `agy -p` (`1.5.32`, `gemini-4-carbon-medium`) across `Q1`, `Q2`, `C1`, `C2`, `F1` (+ checkpoint resume) | All profiles route accurately, enforce approval, parallel review, isolated QA, and resume recovery | `Q1` `PASS` (`27.41 s`/`23,816` tok); `Q2` `PASS` (`175.90 s`/`48,099` tok/`2/2` tests); `C1` `PASS` (`44.42 s` `AMBIGUOUS`); `C2` `PARTIALLY VERIFIED` (3 files + `9/9` tests PASS, hit `420 s` harness timeout); `F1` `PASS` end-to-end (`T1` approval `296.61 s` -> `T2` backend + parallel review overlap -> `T3` checkpoint resume `266.35 s` `0` reruns -> `qa-isolate.js` `5/5` + `76` assertions -> `REPORT_DONE`) | `benchmark/results/benchmark-report.md` §15 | `d517fdf` | Harness `420 s` cap cut off JSON emit on `C2` and `F1-T2` (`F1` completed cleanly via checkpoint resume `F1-T3`) |
