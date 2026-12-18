# Release Evidence (single source of truth for HEAD)

This is the only document that states the **current** verification status. Every other document records evidence tied to the commit it names and is historical unless it points here.

Status vocabulary: `PASS` (run, passed, on the stated commit) · `HISTORICAL PASS` (passed on an earlier commit) · `PARTIALLY VERIFIED` · `NOT RUN` · `BLOCKED` (external condition, e.g. HTTP 429 quota) · `FAIL`. CI results and local results are never merged into one number.

## 1. Verified commit

| Field | Value |
|---|---|
| Last CI-verified commit | **`678d056`** (`main`, package `1.5.2`) — CI #94 run [`50183649481`](https://github.com/mluthfiich/ship-feature/actions/runs/50183649481): **7/7 `success`** (`ubuntu`/`windows` × Node `18`/`22`/`24`, `macos` × Node `22`) |
| Earlier CI milestones | `f608f2a` (CI #93 `50179587424`, 7/7) · `913cdc3` (CI #92 `50179267056`, 7/7) · `f07dd57` (CI #91 `50170373477`, 7/7) · `ff60d46` (CI #90 `50132188194`, 7/7 after macOS capacity rerun) · `740ad53` (CI #89 `50101496423`, 7/7) · `74c0382` (CI #88 `50080167446`, 7/7) |
| Local verification (working tree) | Windows 11, Node `v22.23.2`, working tree = `678d056` + §6 hardening/CI/evidence updates (**206/206** tests passed, 0 failed, 0 skipped) |
| Version | `package.json`, `.claude-plugin/*`, `.antigravity-plugin/plugin.json` all `1.5.2` (`test/manifests.test.js`) |

## 2. CI — `PASS` at `678d056` (CI #94, 7/7)

CI history on `main` (all failures are explained, none hidden):

| Commit | Run | Result | Why |
|---|---|---|---|
| `74c0382` | 50080167446 | `success` 7/7 | — |
| `ae80317` | 50095687541 | `failure` | my new race-test count assertion was timing-dependent on Windows Node 22 (§4); fixed |
| `53fd987` | 50097487497 | `failure` (6/7 green) | macOS job was cancelled by the concurrency group when a newer push queued |
| `38f1084` | 50100038268 | `cancelled` | whole run cancelled 2 s after the next push (`740ad53`) created its run: the old group `ci-<ref>` cancels *pending* runs even with `cancel-in-progress: false` |
| `740ad53` | 50101496423 | `success` 7/7 | — |
| `ff60d46` | 50132188194 | `success` 7/7 | macOS cancelled once by GitHub runner capacity, succeeded on `gh run rerun --failed` |
| `f07dd57` | 50170373477 | `success` 7/7 | — |
| `913cdc3` | 50179267056 | `success` 7/7 | — |
| `f608f2a` | 50179587424 | `success` 7/7 | — |
| `678d056` | 50183649481 | `success` 7/7 | latest committed `main` HEAD (`2026-12-17T23:31:44Z`) |

The group is now `ci-<sha>` for pushes (and `ci-<ref>` for pull requests, which still supersede), so every `main` SHA keeps its own complete result. The per-SHA group is `PASS` by `actionlint` only; it is exercised the first time two pushes land back to back.

Matrix at `74c0382` (`.github/workflows/ci.yml`): Ubuntu and Windows × Node 18/22/24, macOS × Node 22 = **7 jobs**. Each job runs `npm test` and `node scripts/build-agents.js --check`.

| OS | Node | Tests | Pass | Fail | Skipped | Duration |
|---|---|---:|---:|---:|---:|---:|
| ubuntu-latest | 18 | 191 | 184 | 0 | 7 | 7.3 s |
| ubuntu-latest | 22 | 191 | 184 | 0 | 7 | 7.4 s |
| ubuntu-latest | 24 | 191 | 184 | 0 | 7 | 8.5 s |
| windows-latest | 18 | 191 | 191 | 0 | 0 | 22.3 s |
| windows-latest | 22 | 191 | 191 | 0 | 0 | 25.8 s |
| windows-latest | 24 | 191 | 191 | 0 | 0 | 30.2 s |
| macos-latest | 22 | 191 | 184 | 0 | 7 | 10.2 s |

The 7 skipped tests are Windows-only (`process.platform !== 'win32'`) and run, unskipped, on the three Windows jobs (including real `FileShare.None`/`FileShare.Read` locks from a separate process). No test is skipped to hide a regression.

Notes:
- The macOS job waited about 10 minutes for a runner (GitHub macOS arm64 capacity) and then ran in 19 s. `timeout-minutes: 10` covers job execution only (slowest job: 30 s of tests); queue time is GitHub's own limit.
- `cancel-in-progress` applies to pull requests only, so every `main` SHA keeps a complete result.
- Each job logs `sha=… os=… node=…` so a log line ties the result to the tested commit.
- **Not in CI:** macOS with Node 18 and Node 24. macOS Node 24 passes locally (§3). macOS Node 18 is `PASS` locally, not in CI: on macOS arm64 (Darwin) with Node v18.20.8 (the `node@18` npm binary in a scratch directory) at `f07dd57`, `node --test` gave 203 tests, 196 pass, 0 fail, 7 Windows-only skipped, and `node scripts/build-agents.js --check` exited 0 (`agent files are up to date`).

## 3. Local verification at `678d056` + working-tree hardening — `PASS`

| Check | Result |
|---|---|
| `node --test --test-concurrency=2` (Windows Node `v22.23.2`, `678d056` baseline) | 204 tests: 204 pass, 0 fail, 0 skipped (55.6 s) |
| `node --test --test-concurrency=2` (Windows Node `v22.23.2`, working tree) | **206 tests: 206 pass, 0 fail, 0 skipped** (replaces single stress test with 30-case deterministic boundary race, failure-category suite, and `RACER_ACTIVE`-synchronized stress test, plus `FileShare.Read\|Delete` + clean locker termination) |
| `node scripts/build-agents.js --check` | exit 0, `agent files are up to date` |
| `node benchmark/reviewer-ground-truth/check-dataset.js` | exit 0, `status: VERIFIED`, 12 recorded runs |
| `npm pack --dry-run` (via `test/manifests.test.js`) | `PASS`, `ship-feature-1.5.2.tgz` |
| `claude plugin validate .` / `agy plugin validate --strict .` / `actionlint` | `NOT RUN` on this Windows host (binaries absent); historical `PASS WITH WARNINGS` / `PASS` / exit 0 on macOS `740ad53` (`claude` 2.1.331, `agy` 1.5.32) |

## 4. Security regression — `PASS` at `678d056` + working-tree deterministic/stress suite (Windows verified locally; pending CI re-run for working-tree tests)

`readStateFileSafely`, `validateWritableStateTarget`, `atomicRenameCrossOs`, `writePrivateStateFile` (`skills/ship-feature/scripts/workflow-check.js`) were audited against all race and Windows locking scenarios. No production code defect was found.

| Threat | Covered by | Result |
|---|---|---|
| Symlink as state file (read and overwrite) | `readStateFileSafely` (`lstat`, `O_NOFOLLOW`, post-open `lstat` where `O_NOFOLLOW` is absent), `validateWritableStateTarget` | `PASS` |
| Boundary-exact swap between check and open/fstat/read | `Deterministic race…` (`30` cases: `native` & `no-O_NOFOLLOW` × `afterLstat`/`beforeOpen`/`afterOpen`/`beforeFstat`/`beforeRead` × `symlink`/`replace`/`delete`; `24` applied, `6` OS-blocked post-open, `0` leaks, 100% fd balance) | `PASS` |
| Failure categories (corrupt/empty/plain JSON, dir, dangling/secret symlink, `EACCES`) | `State-file failure categories fail closed…` | `PASS` |
| Real concurrent swap by a separate process | `Multi-process stress…` (`RACER_ACTIVE` handshake -> `300` reads, `30` writes, `RACER_DONE` graceful exit `0`; `0` secret leaks, `0` secret in temp files, `0` `*.tmp` left) | `PASS`, 0 leaks |
| Windows lock (`EBUSY`/`EPERM`, `FileShare.None`/`Read`/`Read\|Delete`, transient) | `atomicRenameCrossOs` retries 20/50/100 ms; real `FileShare.None`, `FileShare.Read`, `FileShare.Read\|Delete`, and `25 ms` transient lock via `powershell.exe` (all exit `0`, never killed) | `PASS` locally on Windows Node `v22.23.2` |

Measured under a real separate-process race on macOS (scratch script, 3 × 20,000 reads): `OK_managed` ≈ 3%, `SYMLINK_STATE_FILE` ≈ 23%, `STATE_FILE_READ_ERROR` ≈ 74%, `STATE_FILE_RACE_ERROR` < 0.2%, `INVALID_STATE_JSON` **0**, secret leaks **0**. Because atomic rename never yields a torn read, the race test no longer accepts `INVALID_STATE_JSON` and now asserts that the race rejected at least one read. CI run `50095687541` (`ae80317`) showed the first version of that assertion was timing-dependent: on Windows Node 22 all 150 reads finished in 104 ms before the racer process interleaved, so no read was rejected and the test failed (the security assertions did not fail: no leak, only managed payloads accepted). The loop now reads at least 150 times and continues (max 5 s) until the racer has produced a rejection.

Residual risk: a swap between the final `validateWritableStateTarget` and `rename` cannot be closed in user space, but `rename(2)`/`MoveFileEx` replace the directory entry and never write through a symlink, so no secret is read or overwritten. When a filesystem reports `ino = 0`, the read side falls back to the post-open `lstat` symlink check only.

## 5. Native E2E, benchmark, reviewer evaluation

**Native campaign at `740ad53` (2026-12-17):** Claude Code QUICK / COORDINATED / FULL with at least 5 valid runs each, and one Antigravity COORDINATED run (§5 "Post-fix native campaign"). Reviewer benchmark: `NOT RUN` again (it needs Gemini quota, which is now exhausted). Quota after the campaign (`agy usage`): Gemini weekly 0% (resets `2026-12-23`); Claude/GPT weekly 81%.

Historical results (do not read as HEAD results):

| Runtime / commit | Scenario | Status | Key numbers |
|---|---|---|---|
| Claude Code 2.1.331, `claude-sonnet-5-5`, `d517fdf` | QUICK read-only, QUICK bugfix, ambiguity gate, COORDINATED, FULL (2-turn approval) | `HISTORICAL PASS` 5/5, N=1 each | non-cached tokens: QUICK bugfix 67,685; COORDINATED 80,038; FULL 351,110; latency 50.56 s / 84.85 s / 375.79 s |
| Antigravity 1.5.32, `gemini-4-carbon-medium`, `d517fdf` | QUICK read-only, QUICK bugfix, ambiguity gate | `HISTORICAL PASS`, N=1 each | — |
| same | COORDINATED | `PARTIALLY VERIFIED` | harness 420 s timeout before the JSON report; 3 files implemented, 9/9 tests pass, tokens not available |
| same | FULL with checkpoint resume | `HISTORICAL PASS` overall; turn 2 `PARTIALLY VERIFIED` | turn 2 hit the 420 s timeout; resume from `PHASE_4` ran 0 duplicate agents |
| Antigravity 1.5.31, Gemini 4 Neon (High), `8c2dae2`/`64df22d` | 12 isolated reviewer runs (`evaluation-status.json`) | `PARTIALLY VERIFIED` | precision 81.8% (72/88), recall 100% (72/72), exact severity 68.1% (49/72), within-one 98.6% (71/72), 0 NF false alarms; single adjudicator |
| Antigravity in-session, Gemini 4 Hydrogen (High), `4ccc6ea` | 12 isolated reviewer re-runs (re-verified from transcripts `dfc66ec3`..`5d4f03dc`) | `PARTIALLY VERIFIED` | precision 88.9% (72/81; 90.0% per raw block denominator 72/80), recall 100% (72/72), exact severity 84.7% (61/72), within-one 100% (72/72), 0 NF false alarms; single adjudicator |

**Runner status:** `benchmark/native-e2e/run.js` ran the campaign below; its oracle (independent HTTP probes + `npm test`) is tested (§6).

### Defects found by the first native runs (Claude Code 2.1.331, `claude-sonnet-5-5`)

Fifteen runs (Q ×5 `PASS`, C ×5 `PASS`, F ×5 `FAIL`) were made first. Their traces show that **every run failed to execute the router**: `SKILL.md` said `node scripts/workflow-check.js route …` without saying the path is relative to the skill directory, so in an installed project the command failed with "Cannot find module" and the orchestrator **routed by hand**. Consequences:

1. No run exercised the deterministic router, so the Q and C `PASS` results prove the outcome, not the routing.
2. The FULL scenario (a JWT validation change) was hand-routed to QUICK/MEDIUM with one agent, **no contract and no approval gate**: the workflow failed open when its router was unavailable. `FAIL` 5/5 with correct code (all probes true) but no gate.

3. After the first fix the router was found but crashed: the skill's scripts are CommonJS and Node takes the module type from the nearest `package.json`, which in a project with `"type": "module"` is the project's own, so `require is not defined`. **Installed skills could not run their helper scripts in any ES-module project.** Of five runs, three correctly stopped (the new fail-closed rule) and two worked around it by copying the skill elsewhere (`benchmark/results/native-e2e/pre-fix-esm-require-error/`).

4. Benchmark artifact, not a product defect: with the router working, four of five Q runs took about 148 s because the fixture's seeded bug crashed the handler inside the test process, so the agent's red regression test hung `npm test` for the tool's 120 s limit (the fifth run fixed first and took 24 s). The fixture now turns handler exceptions into a 500 so a red test fails fast; those five runs are archived in `superseded-fixture-hang/` (tokens and cost valid, latency not).

5. Benchmark specification, not a product defect: "pageSize capped at 50" was read two ways (clamp vs reject), so 2 of 5 COORDINATED runs failed my independent probe with both agents, tests and build fine. The prompt now says to return 400 above 50; those runs are in `superseded-ambiguous-prompt/`.

Fixes: `SKILL.md` now states where the scripts live and forbids routing, risk classification or skipping the gate by hand when `route` cannot run (guarded by a test). A one-line `skills/ship-feature/scripts/package.json` (`{ "type": "commonjs" }`) pins the scripts to CommonJS (test installs into an ES-module project and runs the installed router; it fails without the file). Records are kept, unedited, in `benchmark/results/native-e2e/pre-fix-route-script-missing/` and `pre-fix-esm-require-error/` `superseded-fixture-hang/` and `superseded-ambiguous-prompt/` and are not part of any summary.

Router findings (no contract change made):
- The clause splitter cut commas inside `{ … }` and produced an action-less fragment (`message } }`) that triggered the ambiguity gate. Fixed (one regex character class) with a regression test that fails on the old splitter.
- The gate stops on any comma-separated or standalone requirement clause without an action verb (e.g. "It must return 404 …", "with 30 seconds of clock skew allowed"). That is the documented design, so the benchmark prompts were written as imperative clauses and a test pins each prompt to its expected profile. Whether such clauses should attach to the preceding action is a contract decision left to the maintainer.
- Risk is vocabulary-driven: "JWT"/"authentication" gives `FULL/HIGH` with an approval gate, but "token check in src/auth.js" gives `QUICK/LOW`. The SKILL's post-discovery `--paths` reassessment is what is meant to cover this.

### Post-fix native campaign — Claude Code `PASS` (N≥5 per profile); Antigravity `PARTIALLY VERIFIED` (N=1)

Setup: Claude Code 2.1.331, `claude-sonnet-5-5`, project settings only, disposable fixture, router actually executed in every run, pass/fail from independent HTTP probes plus `npm test`/`npm run build`. Q ran at `38f1084`, C and F at `740ad53` (the commits between differ only in benchmark fixture/prompt text and CI). Every run was warm-cache. Records: `benchmark/results/native-e2e/*.json` (raw traces stay local in the OS temp dir). Statistics from `node benchmark/native-e2e/run.js summarize benchmark/results/native-e2e` (p95 is not reported below N=20).

| Profile | Valid runs | Pass | Latency median (range) | `processed` tokens median | non-cached median | Cost median | Agents | Tools | Retries |
|---|---:|---:|---|---:|---:|---:|---|---:|---:|
| QUICK (Q) | 5 | 5 | 23.3 s (19.9–26.0) | 84,281 | 2,678 | $0.156 | 1 (backend) | 9 | 0 |
| COORDINATED (C) | 5 | 5 | 45.8 s (38.3–62.9) | 97,126 | 4,504 | $0.283 | 2 (backend, frontend) | 14 | 0 |
| FULL (F, 2 turns), pre-fix `740ad53` | 6 | 5 | 220.1 s (199.3–256.9) | 251,230 | 15,873 | $1.165 | 5 (pm-architect, backend, spec-compliance, quality-unslop, qa) | 48 | 0 |

FULL at `740ad53`: seven records, one `BLOCKED` (Claude five-hour quota; excluded, then recovered), so six valid runs, five `PASS` and one `FAIL`. All 24 valid Claude runs (19 + 5 post-fix FULL) had zero retries and ran the router.

**Finding (`FAIL` in F, nondeterministic) and its fix:** in one FULL run (1 of 6) the orchestrator stopped at the approval gate *before* `pm-architect` wrote `docs/task-contract.md` (turn 1 lasted 15 s with no agent; the independent check `gateBeforeEdits` was false because no contract existed at the gate). `SKILL.md` Phase 1 orders the contract (1A–1E) before the gate but did not say that the gate requires the file on disk. Commit `f608f2a` adds that one sentence to the Human Approval Gate section (test: `test/skill.test.js`). Re-run on `f608f2a`: **5/5 `PASS`**, `gateBeforeEdits` true in all five, all five agents in every run, 0 retries.

| FULL at `f608f2a` (N=5) | median | range | mean |
|---|---:|---|---:|
| latency | 266.9 s | 227.3–425.0 | 288.8 |
| non-cached tokens | 17,116 | 16,194–41,551 | 22,404 |
| `processed` tokens | 400,783 | 247,052–1,344,134 | 569,878 |
| cost | $1.305 | $1.143–2.015 | $1.420 |
| tool calls | 59 | 52–80 | 64.6 |

Caveats: 5/5 after a 1-in-6 failure rate does not prove the defect is gone (with a true failure rate of 1/6 the chance of five clean runs is about 40%); it shows the gate now held in 5 consecutive runs. Run 4 is an outlier (425 s, 1.34M `processed` tokens, $2.02, 80 tool calls) that was not investigated. Compared with the 6 valid pre-fix runs (median 220 s, $1.165), the median latency and cost are higher; the sample is too small to say whether the extra sentence or ordinary variance causes it. The `dirty` flag in these records is `false`.

**Antigravity COORDINATED (agy 1.6.0, `gemini-4-carbon-medium`, `740ad53`): `PASS`, N=1.** Completed in 522.2 s with no timeout (the earlier 420 s harness limit was arbitrary and too short), subagents `backend-engineer` and `frontend-engineer` invoked natively, 36 tool steps, probes all true, 15/15 tests, build passes; tokens: input 138,512, output 31,518, thinking 21,563, cache read 641,016, non-cached 53,081 (cost not reported by the CLI). The `dirty` flag in this record is `true` only because the runner parser fix below was not yet committed when it ran; the product files were at `740ad53`. An earlier identical run (526.5 s, same functional results) was recorded `FAIL` because the runner read subagent names from the wrong event field (`agent_name`; the real field is `subagent_info.subagents[].type_name`); it is kept unedited in `benchmark/results/native-e2e/superseded-agy-parser-defect/` and excluded from summaries. One valid sample is not a statistic, and no further Antigravity run is possible before the Gemini quota resets on 2026-12-23.

What these numbers do **not** show: they are not comparable with the historical Claude Code figures above (different fixture, prompt, settings; those include ~30k tokens of fixed overhead, below). There is no baseline "without ship-feature" run, so no token-saving claim is made.

**Baseline overhead (measured 2026-12-17):** an empty-task `claude -p` costs 30,363 cache-creation tokens with only project settings and 31,908 with the user's plugins and hooks loaded, so the historical Claude Code "non-cached" figures contain roughly 30k tokens of fixed Claude Code overhead per turn; per-profile comparisons should subtract it (or compare runs, as above, only against each other). The runner loads project settings only, so personal hooks cannot change a run.

Details live in `docs/operations-guide.md` §8 and `benchmark/results/benchmark-report.md` §15. Open work: at least 5 Antigravity runs per profile after the Gemini quota resets, cold-cache runs recorded separately, a no-skill baseline, and the reviewer re-run.

## 6. Changes since `74c0382` (released in the commits up to `740ad53`, plus this change)

| File | Change |
|---|---|
| `.github/workflows/ci.yml` | `cancel-in-progress` only for pull requests; one log line with SHA, OS, Node; per-SHA concurrency group for pushes (this change) |
| `test/risk-classification.test.js` | race test no longer accepts `INVALID_STATE_JSON`; tautological count assertion replaced by "at least one read rejected", reading until the racer has interleaved (max 5 s) |
| `benchmark/native-e2e/` (`run.js` — this change also reads Antigravity subagent names/tools from the real event fields — `scenarios.json`, `fixture/`, `reference/`) | reproducible native runner (cache-independent `processed` tokens, derived cache condition) for QUICK / COORDINATED / FULL: disposable git fixture, clean install, stream-json trace (agents, tools, retries, per-turn tokens), per-turn timeout, pass/fail from independent HTTP probes and `npm test`, `summarize` for median/mean/p95 |
| `test/native-e2e-probes.test.js` | 9 tests: each probe rejects the untouched fixture and accepts a known-correct reference solution, and each scenario prompt routes to its profile without a clarification stop |
| `skills/ship-feature/SKILL.md` | states that `scripts/…` paths are relative to the skill directory and forbids hand routing when `route` cannot run (test in `test/skill.test.js`) |
| `skills/ship-feature/scripts/package.json` (new) | pins the installed scripts to CommonJS inside ES-module projects (test in `test/install.test.js`) |
| `skills/ship-feature/scripts/workflow-check.js` | clause splitter no longer splits commas inside `{ }` (one regex character class; test in `test/routing.test.js`) |
| `benchmark/results/native-e2e/` | 19 current run records (Q×5, C×5, F×7, Antigravity C×1) and 31 superseded runs (15 + 5 + 5 + 5 + 1) kept with explanations |
| `docs/release-evidence.md` and stale claims in `README.md`, `CHANGELOG.md`, `docs/*`, `benchmark/*` | one current-status document; "9 jobs / macOS 15 Intel / current `d3fcdbc`" claims relabelled historical |

## 7. Known limitations

- QA isolation is a disposable workspace copy. There is no OS-level filesystem sandbox and no network isolation; do not run QA on untrusted repositories without an external sandbox.
- Antigravity web retrieval (`read_url_content`) is unavailable; Researcher and SEO mark direct HTML/header checks `NOT RUN`.
- No Git tag, npm publish or GitHub Release exists.

## 8. Release gate

| Gate | Status |
|---|---|
| Required CI jobs pass at the tested SHA | `PASS` (7/7 at `678d056` CI #94; 7/7 at `f608f2a`, `913cdc3`, `f07dd57`, `ff60d46`, `740ad53`) |
| Security regression passes | `PASS` (CI #94 at `678d056` + expanded 206-test deterministic/stress/FileShare suite verified locally on Windows; CI re-run pending commit) |
| No known critical/high issue open | `PASS` (none found in this audit) |
| Native E2E for required profiles at HEAD | `PASS` on Claude Code (Q 5/5, C 5/5, F 5/6 at `740ad53` and 5/5 at `f608f2a`); Antigravity: COORDINATED `PASS` N=1, QUICK and FULL `NOT RUN` at HEAD |
| Human approval and recovery tested natively | `PASS` on Claude Code FULL (turn 2 "approved"; 5/6 before the gate fix, 5/5 at `f608f2a`, §5); `HISTORICAL PASS` on Antigravity (`d517fdf`) |
| Documentation matches HEAD | `PASS` |
| Benchmark reproducible with enough samples | `PASS` on Claude Code (N≥5 each profile, scripted, independent probes); `PARTIALLY VERIFIED` overall: Antigravity N=1, reviewer benchmark not re-run, no no-skill baseline |
| macOS Node 18 tested | `PASS` locally (macOS arm64, Node v18.20.8, 203/196/0/7); not part of CI |

**Verdict: `RELEASE CANDIDATE`, not `PRODUCTION READY`.** CI (7/7), security regression and Claude Code native E2E at N≥5 are `PASS`. Still open: Antigravity at N≥5 (blocked by quota until 2026-12-23), the reviewer benchmark re-run, and a larger FULL sample (the gate fix has 5 clean runs, not a proof).
