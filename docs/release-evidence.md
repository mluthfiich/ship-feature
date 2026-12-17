# Release Evidence (single source of truth for HEAD)

This is the only document that states the **current** verification status. Every other document records evidence tied to the commit it names and is historical unless it points here.

Status vocabulary: `PASS` (run, passed, on the stated commit) · `HISTORICAL PASS` (passed on an earlier commit) · `PARTIALLY VERIFIED` · `NOT RUN` · `BLOCKED` (external condition, e.g. HTTP 429 quota) · `FAIL`. CI results and local results are never merged into one number.

## 1. Verified commit

| Field | Value |
|---|---|
| Commit | `74c03820051e19190660a06cee42b4dcc52ded5c` (`main`, package `1.5.2`) |
| CI run | [`50080167446`](https://github.com/mluthfiich/ship-feature/actions/runs/50080167446) — `success`, 7/7 jobs, started `2026-12-17T14:48:38Z`, last job finished `2026-12-17T14:58:59Z` |
| Local verification | `2026-12-17T15:04:23Z`, macOS, Node v24.22.1, working tree = `74c0382` + the uncommitted changes listed in §6 |
| Version | `package.json`, `.claude-plugin/*`, `.antigravity-plugin/plugin.json` all `1.5.2` (`test/manifests.test.js`) |

## 2. CI at `74c0382` — `PASS`

Matrix (`.github/workflows/ci.yml`): Ubuntu and Windows × Node 18/22/24, macOS × Node 22 = **7 jobs**. Each job runs `npm test` and `node scripts/build-agents.js --check`.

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
- **Not in CI:** macOS with Node 18 and Node 24. macOS Node 24 passes locally (§3). macOS Node 18 is `NOT RUN`. To check manually: switch Node with your version manager (e.g. `nvm use 18`) and run `npm test && node scripts/build-agents.js --check`. Do not claim macOS Node 18 support without that run.

## 3. Local verification at `74c0382` + §6 changes — `PASS`

| Check | Result |
|---|---|
| `npm test` (macOS, Node v24.22.1) | 202 tests: 195 pass, 0 fail, 7 Windows-only skipped (191 at the CI-verified `74c0382` + 11 new tests from §6) |
| `node scripts/build-agents.js --check` | exit 0, `agent files are up to date` |
| `node benchmark/reviewer-ground-truth/check-dataset.js` | exit 0, `status: VERIFIED`, 12 recorded runs |
| `npm pack --dry-run` | `ship-feature-1.5.2.tgz`, 34 files |
| `claude plugin validate .` (2.1.331) | `PASS WITH WARNINGS` (unknown `logo` field in marketplace.json ignored at load) |
| `agy plugin validate --strict .` (1.5.32) | `PASS` |
| `actionlint .github/workflows/ci.yml` | exit 0 |

## 4. Security regression — `PASS` on CI at `74c0382` and on macOS; the stricter race test has not yet run on Windows

`readStateFileSafely`, `validateWritableStateTarget`, `atomicRenameCrossOs`, `writePrivateStateFile` (`skills/ship-feature/scripts/workflow-check.js`) were re-read against the hardening requirements. No code change was needed.

| Threat | Covered by | Result |
|---|---|---|
| Symlink as state file (read and overwrite) | `readStateFileSafely` (`lstat`, `O_NOFOLLOW`, post-open `lstat` where `O_NOFOLLOW` is absent), `validateWritableStateTarget` | `PASS` |
| Swap between check and open | `fstat` on the opened fd compared by `(dev, ino)` as BigInt; mismatch → `STATE_FILE_RACE_ERROR` | `PASS` |
| Real concurrent swap by a separate process | `Real concurrent multi-process symlink-swap race…` (≥150 reads, until the racer has interleaved, max 5 s; racer uses atomic rename) | `PASS`, 0 leaks |
| Secret exposure | `DO_NOT_LEAK_SECRET_TOKEN` asserted absent from `parsed` and `raw` | `PASS` |
| Torn / invalid JSON accepted as state | `INVALID_STATE_JSON` is never `ok`; an unmanaged file is refused for overwrite | `PASS` |
| Temp-file leak | tmp removed on every failure path; tests assert no `*.tmp` remains | `PASS` |
| Windows lock (EPERM/EBUSY) | `atomicRenameCrossOs` retries 20/50/100 ms, then throws the original error; real `FileShare` locks from a separate `powershell.exe` | `PASS` on Windows CI at `74c0382` |

Measured under a real separate-process race on macOS (scratch script, 3 × 20,000 reads): `OK_managed` ≈ 3%, `SYMLINK_STATE_FILE` ≈ 23%, `STATE_FILE_READ_ERROR` ≈ 74%, `STATE_FILE_RACE_ERROR` < 0.2%, `INVALID_STATE_JSON` **0**, secret leaks **0**. Because atomic rename never yields a torn read, the race test no longer accepts `INVALID_STATE_JSON` and now asserts that the race rejected at least one read. CI run `50095687541` (`ae80317`) showed the first version of that assertion was timing-dependent: on Windows Node 22 all 150 reads finished in 104 ms before the racer process interleaved, so no read was rejected and the test failed (the security assertions did not fail: no leak, only managed payloads accepted). The loop now reads at least 150 times and continues (max 5 s) until the racer has produced a rejection.

Residual risk: a swap between the final `validateWritableStateTarget` and `rename` cannot be closed in user space, but `rename(2)`/`MoveFileEx` replace the directory entry and never write through a symlink, so no secret is read or overwritten. When a filesystem reports `ino = 0`, the read side falls back to the post-open `lstat` symlink check only.

## 5. Native E2E, benchmark, reviewer evaluation

**At `74c0382`, native E2E, the benchmark re-run and the reviewer re-run are `NOT RUN`.** Reason: quota. `agy usage` on 2026-12-17 shortly before 15:04Z: Gemini weekly 11% (resets `2026-12-23`), Gemini five-hour 1% (resets `15:59Z`); Claude/GPT weekly 81%, five-hour 62%. Every historical Antigravity measurement used a Gemini model, so a run on another model is not comparable and would be reported separately.

Historical results (do not read as HEAD results):

| Runtime / commit | Scenario | Status | Key numbers |
|---|---|---|---|
| Claude Code 2.1.331, `claude-sonnet-5-5`, `d517fdf` | QUICK read-only, QUICK bugfix, ambiguity gate, COORDINATED, FULL (2-turn approval) | `HISTORICAL PASS` 5/5, N=1 each | non-cached tokens: QUICK bugfix 67,685; COORDINATED 80,038; FULL 351,110; latency 50.56 s / 84.85 s / 375.79 s |
| Antigravity 1.5.32, `gemini-4-carbon-medium`, `d517fdf` | QUICK read-only, QUICK bugfix, ambiguity gate | `HISTORICAL PASS`, N=1 each | — |
| same | COORDINATED | `PARTIALLY VERIFIED` | harness 420 s timeout before the JSON report; 3 files implemented, 9/9 tests pass, tokens not available |
| same | FULL with checkpoint resume | `HISTORICAL PASS` overall; turn 2 `PARTIALLY VERIFIED` | turn 2 hit the 420 s timeout; resume from `PHASE_4` ran 0 duplicate agents |
| Antigravity 1.5.31, Gemini 4 Neon (High), `8c2dae2`/`64df22d` | 12 isolated reviewer runs | `PARTIALLY VERIFIED` | precision 88.9% (72/81), recall 100% (72/72), exact severity 84.7%, within-one 100%, 0 false alarms; single adjudicator |

**Runner status:** `benchmark/native-e2e/run.js` is built and its oracle is tested (§6).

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

### Post-fix native campaign

`NOT RUN` at the time of this commit. The campaign (Q, C, F × 5 on Claude Code) is run against this commit's SHA and recorded in a follow-up commit that only adds `benchmark/results/native-e2e/*.json` and updates this section.

**Baseline overhead (measured 2026-12-17):** an empty-task `claude -p` costs 30,363 cache-creation tokens with only project settings and 31,908 with the user's plugins and hooks loaded, so the historical Claude Code "non-cached" figures contain roughly 30k tokens of fixed Claude Code overhead per turn; per-profile comparisons should subtract it (or compare runs, as above, only against each other). The runner loads project settings only, so personal hooks cannot change a run.

Details live in `docs/operations-guide.md` §8 and `benchmark/results/benchmark-report.md` §15. Token savings are single-sample (N=1 per scenario) and are not a statistical result. Open work once quota allows: COORDINATED on Antigravity with a timeout derived from measured stage durations (the 420 s harness limit was arbitrary), then at least 5 runs per profile per runtime with cold and warm cache recorded separately.

## 6. Uncommitted changes since `74c0382`

| File | Change |
|---|---|
| `.github/workflows/ci.yml` | `cancel-in-progress` only for pull requests; one log line with SHA, OS, Node |
| `test/risk-classification.test.js` | race test no longer accepts `INVALID_STATE_JSON`; tautological count assertion replaced by "at least one read rejected", reading until the racer has interleaved (max 5 s) |
| `benchmark/native-e2e/` (`run.js`, `scenarios.json`, `fixture/`, `reference/`) | reproducible native runner (cache-independent `processed` tokens, derived cache condition) for QUICK / COORDINATED / FULL: disposable git fixture, clean install, stream-json trace (agents, tools, retries, per-turn tokens), per-turn timeout, pass/fail from independent HTTP probes and `npm test`, `summarize` for median/mean/p95 |
| `test/native-e2e-probes.test.js` | 9 tests: each probe rejects the untouched fixture and accepts a known-correct reference solution, and each scenario prompt routes to its profile without a clarification stop |
| `skills/ship-feature/SKILL.md` | states that `scripts/…` paths are relative to the skill directory and forbids hand routing when `route` cannot run (test in `test/skill.test.js`) |
| `skills/ship-feature/scripts/package.json` (new) | pins the installed scripts to CommonJS inside ES-module projects (test in `test/install.test.js`) |
| `skills/ship-feature/scripts/workflow-check.js` | clause splitter no longer splits commas inside `{ }` (one regex character class; test in `test/routing.test.js`) |
| `benchmark/results/native-e2e/pre-fix-*/`, `superseded-*/` | 30 superseded runs (15 + 5 + 5 + 5) kept with explanations |
| `docs/release-evidence.md` and stale claims in `README.md`, `CHANGELOG.md`, `docs/*`, `benchmark/*` | one current-status document; "9 jobs / macOS 15 Intel / current `d3fcdbc`" claims relabelled historical |

## 7. Known limitations

- QA isolation is a disposable workspace copy. There is no OS-level filesystem sandbox and no network isolation; do not run QA on untrusted repositories without an external sandbox.
- Antigravity web retrieval (`read_url_content`) is unavailable; Researcher and SEO mark direct HTML/header checks `NOT RUN`.
- No Git tag, npm publish or GitHub Release exists.

## 8. Release gate

| Gate | Status |
|---|---|
| Required CI jobs pass at the tested SHA | `PASS` (7/7 at `74c0382`); re-run needed for §6 changes |
| Security regression passes | `PASS` (CI and macOS); Windows run of the stricter race test pending |
| No known critical/high issue open | `PASS` (none found in this audit) |
| Native E2E for required profiles at HEAD | `NOT RUN` (quota); COORDINATED on Antigravity `PARTIALLY VERIFIED` |
| Human approval and recovery tested natively | `HISTORICAL PASS` (`d517fdf`); `NOT RUN` at HEAD |
| Documentation matches HEAD | `PASS` once §6 is committed |
| Benchmark reproducible with enough samples | `PARTIALLY VERIFIED`: QUICK N=5 on Claude Code; COORDINATED and FULL `NOT RUN`; Antigravity `NOT RUN` |
| macOS Node 18 tested | `NOT RUN` |

**Verdict: `RELEASE CANDIDATE` on engineering evidence (CI, security, validators), not `PRODUCTION READY`: the native E2E, benchmark and macOS Node 18 gates are open.**
