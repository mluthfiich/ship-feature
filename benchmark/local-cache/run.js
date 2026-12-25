#!/usr/bin/env node
// Deterministic local benchmark for the context-pack cache (deprecated, kept for compatibility).
// It measures local wall-clock time for cold cache writes, warm cache hits,
// and uncached rebuilds using representative small/typical/large contract
// fixtures, and verifies fail-closed cache integrity probes.
// It makes no model calls, measures no model tokens, and claims no token saving.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const cp = require('../../skills/ship-feature/scripts/context-pack.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const FIXTURE_DIR = path.join(__dirname, 'fixture');
const CONTRACT_PATH = 'docs/task-contract.md';
const SCHEMA_VERSION = 3;
const DEFAULT_SEED = 42;
const DEFAULT_CLI_PAIRS = 50;
const IN_PROCESS_EFFECT_MS = 0.05;
const IN_PROCESS_EFFECT_PERCENT = 5;
const CLI_EFFECT_MS = 1;
const CLI_EFFECT_PERCENT = 5;
const MIN_PAIRS_FOR_VERDICT = 10;
// Half-width of the noise band around a median delta: 2 standard errors, with the median's
// standard error estimated from the MAD (1.4826 * MAD ~ sigma; the median has ~1.2533x the mean's error).
const NOISE_Z = 2;
const MEDIAN_SE_PER_MAD = 1.4826 * 1.2533;
const CLI_TIMEOUT_MS = 120000;
const RESULTS_DIR_REL = 'benchmark/results/';
const VERDICTS = ['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'REGRESSED', 'INCONCLUSIVE', 'NOT_RUN'];

const ROLE_SCENARIOS = [
  { name: 'backend', role: 'backend', tasks: ['T2'], focus: [] },
  { name: 'frontend', role: 'frontend', tasks: ['T3'], focus: [] },
  {
    name: 'reviewer', role: 'reviewer', tasks: [],
    focus: ['AC-1', 'AC-2', 'AC-3', 'AC-4', 'AC-UX-1'],
  },
  { name: 'qa', role: 'qa', tasks: ['T4'], focus: [] },
  { name: 'specialist', role: 'specialist', tasks: [], focus: [] },
];

const FIXTURES = {
  small: {
    dir: 'small',
    contractRel: 'benchmark/local-cache/fixture/small/contract.md',
    contractAbs: path.join(FIXTURE_DIR, 'small', 'contract.md'),
    workspaceAbs: path.join(FIXTURE_DIR, 'small', 'workspace'),
  },
  typical: {
    dir: 'typical',
    contractRel: 'benchmark/local-cache/fixture/contract.md',
    contractAbs: path.join(FIXTURE_DIR, 'contract.md'),
    workspaceAbs: path.join(FIXTURE_DIR, 'workspace'),
  },
  large: {
    dir: 'large',
    contractRel: 'benchmark/local-cache/fixture/large/contract.md',
    contractAbs: path.join(FIXTURE_DIR, 'large', 'contract.md'),
    workspaceAbs: path.join(FIXTURE_DIR, 'large', 'workspace'),
  },
};

const FIXTURE_NAMES = Object.keys(FIXTURES);

const FIXTURE_SCENARIOS = {
  small: [
    { name: 'backend', role: 'backend', tasks: ['T1'], focus: [] },
    { name: 'frontend', role: 'frontend', tasks: [], focus: [] },
    { name: 'reviewer', role: 'reviewer', tasks: [], focus: ['AC-1'] },
    { name: 'qa', role: 'qa', tasks: [], focus: [] },
    { name: 'specialist', role: 'specialist', tasks: [], focus: [] },
  ],
  typical: [...ROLE_SCENARIOS],
  large: [...ROLE_SCENARIOS],
};

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function timeCall(fn) {
  const start = performance.now();
  const result = fn();
  const ms = performance.now() - start;
  return { result, ms };
}

function medianOf(sortedValues) {
  const middle = Math.floor(sortedValues.length / 2);
  return sortedValues.length % 2 === 1 ? sortedValues[middle] : (sortedValues[middle - 1] + sortedValues[middle]) / 2;
}

// Descriptive statistics over the finite samples only. No finite sample -> null, never NaN.
function stats(samples) {
  const finite = samples.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return null;
  const sorted = [...finite].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const median = medianOf(sorted);
  const p95 = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
  const mad = medianOf(finite.map((s) => Math.abs(s - median)).sort((a, b) => a - b));
  return {
    iterations: sorted.length,
    minMs: round3(sorted[0]),
    medianMs: round3(median),
    meanMs: round3(total / sorted.length),
    maxMs: round3(sorted[sorted.length - 1]),
    totalMs: round3(total),
    p95Ms: round3(p95),
    madMs: round3(mad),
    rawSamplesMs: finite.map((s) => round3(s)),
  };
}

function createSeededRandom(seed) {
  let state = seed !== undefined && seed !== null ? (seed >>> 0) : (DEFAULT_SEED >>> 0);
  if (state === 0) state = 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xFFFFFFFF;
  };
}

function copyTree(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else fs.copyFileSync(from, to);
  }
}

function readWorkspaceDigests(workspaceDir) {
  const docsDir = path.join(workspaceDir, 'docs');
  const files = {};
  for (const name of fs.readdirSync(docsDir).sort()) {
    files[`docs/${name}`] = sha256Hex(fs.readFileSync(path.join(docsDir, name), 'utf8').replace(/\r\n/g, '\n').trim());
  }
  return files;
}

function fixtureManifestSha256(fixture) {
  const parts = [];
  parts.push(sha256Hex(fs.readFileSync(fixture.contractAbs, 'utf8')));
  const docsDir = path.join(fixture.workspaceAbs, 'docs');
  for (const name of fs.readdirSync(docsDir).sort()) {
    parts.push(sha256Hex(fs.readFileSync(path.join(docsDir, name), 'utf8')));
  }
  return sha256Hex(parts.join('|'));
}

// ---- One scenario input, two consumers --------------------------------------------------
// The in-process call and the CLI call are both derived from this one immutable object, so
// they cannot drift apart: same contract text, same contract path as the pack prints it
// ("Source: docs/task-contract.md", also part of the cache key), role, focus, tasks, workspace.
function makeScenarioInput(fixtureName, spec, contractText, workspaceDir) {
  return Object.freeze({
    fixtureName,
    name: spec.name,
    role: spec.role,
    contractText,
    contractPath: CONTRACT_PATH,
    objective: '',
    paths: Object.freeze([]),
    refs: Object.freeze([]),
    focus: Object.freeze([...spec.focus]),
    tasks: Object.freeze([...spec.tasks]),
    workspaceDir,
    mode: '',
    compact: true,
    maxBytes: 0,
  });
}

function toBuildOptions(input, cacheDir) {
  return {
    role: input.role,
    contractText: input.contractText,
    contractPath: input.contractPath,
    objective: input.objective,
    paths: [...input.paths],
    refs: [...input.refs],
    focus: [...input.focus],
    tasks: [...input.tasks],
    workspaceDir: input.workspaceDir,
    mode: input.mode,
    compact: input.compact,
    maxBytes: input.maxBytes,
    cacheDir,
  };
}

function cliArgsFromOptions(options, contractFile, cacheDir) {
  const args = ['build',
    '--role', options.role,
    '--contract', contractFile,
    '--json'];
  if (options.objective && options.objective.length > 0) { args.push('--objective', options.objective); }
  if (options.paths && options.paths.length > 0) { args.push('--paths', options.paths.join(',')); }
  if (options.refs && options.refs.length > 0) { args.push('--refs', options.refs.join(',')); }
  if (options.focus && options.focus.length > 0) { args.push('--ac', options.focus.join(',')); }
  if (options.tasks && options.tasks.length > 0) { args.push('--task', options.tasks.join(',')); }
  if (options.workspaceDir) { args.push('--workspace', options.workspaceDir); }
  if (options.mode && options.mode.length > 0) { args.push('--mode', options.mode); }
  if (options.compact === true) { args.push('--compact'); }
  if (options.maxBytes && options.maxBytes > 0) { args.push('--max-bytes', String(options.maxBytes)); }
  if (cacheDir) { args.push('--cache-dir', cacheDir); }
  return args;
}

// The CLI reads the contract at input.contractPath relative to its working directory.
function toCliArgs(input, cacheDir) {
  return cliArgsFromOptions(toBuildOptions(input, ''), input.contractPath, cacheDir);
}

// ---- Paired statistics and verdicts ------------------------------------------------------
// paired delta = warm - uncached
// negative delta = warm faster (improvement)
// positive delta = warm slower (regression)
// A pair is valid only when both durations are finite and non-negative; callers pass NaN for
// a pair that failed validation, so it is counted in failedPairs and excluded from every statistic.
function computePairedStats(warmSamples, uncachedSamples) {
  const pairCount = Math.max(warmSamples.length, uncachedSamples.length);
  const valid = [];
  for (let i = 0; i < pairCount; i += 1) {
    const warm = warmSamples[i];
    const uncached = uncachedSamples[i];
    if (Number.isFinite(warm) && Number.isFinite(uncached) && warm >= 0 && uncached >= 0) valid.push({ warm, uncached });
  }
  const successfulPairs = valid.length;
  const failedPairs = pairCount - successfulPairs;
  if (successfulPairs === 0) {
    return {
      medianDeltaMs: null,
      meanDeltaMs: null,
      medianDeltaPercent: null,
      meanDeltaPercent: null,
      p95DeltaMs: null,
      madDeltaMs: null,
      rawDeltasMs: [],
      successfulPairs: 0,
      failedPairs,
      totalPairs: pairCount,
    };
  }
  const deltas = valid.map((p) => p.warm - p.uncached);
  const sortedDeltas = [...deltas].sort((a, b) => a - b);
  const medianDelta = medianOf(sortedDeltas);
  const meanDelta = deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
  const p95Delta = sortedDeltas[Math.max(0, Math.ceil(sortedDeltas.length * 0.95) - 1)];
  const madDelta = medianOf(deltas.map((d) => Math.abs(d - medianDelta)).sort((a, b) => a - b));
  // Percentage uses the SAME valid pair: delta / that pair's own uncached value.
  const percents = valid.filter((p) => p.uncached > 0).map((p) => ((p.warm - p.uncached) / p.uncached) * 100);
  const medianPercent = percents.length > 0 ? medianOf([...percents].sort((a, b) => a - b)) : null;
  const meanPercent = percents.length > 0 ? percents.reduce((sum, p) => sum + p, 0) / percents.length : null;
  return {
    medianDeltaMs: round3(medianDelta),
    meanDeltaMs: round3(meanDelta),
    medianDeltaPercent: medianPercent === null ? null : round3(medianPercent),
    meanDeltaPercent: meanPercent === null ? null : round3(meanPercent),
    p95DeltaMs: round3(p95Delta),
    madDeltaMs: round3(madDelta),
    rawDeltasMs: deltas.map((d) => round3(d)),
    successfulPairs,
    failedPairs,
    totalPairs: pairCount,
  };
}

// Classification policy (delta = warm - uncached; negative = warm faster):
//   NOT_RUN       no valid pair at all
//   INCONCLUSIVE  fewer than MIN_PAIRS_FOR_VERDICT valid pairs, or a missing/non-finite median,
//                 percent or MAD, or a noise band too wide to tell the sign or the size apart
//   IMPROVED      the whole noise band is below zero, and the median beats both thresholds
//   REGRESSED     the whole noise band is above zero, and the median beats both thresholds
//   NO_MATERIAL_DIFFERENCE  only with enough pairs and a band that sits inside +-effectMs,
//                 or a reliably signed difference that is below the percent threshold
// The noise band is median +- NOISE_Z * SE(median), SE estimated from the MAD, so a large MAD
// (a noisy host) can never produce a material verdict or a "no difference" claim.
// p95 is descriptive only; no verdict reads it.
function classifyVerdict(pairedStats, effectMs, effectPercent) {
  if (!pairedStats || !pairedStats.successfulPairs) return 'NOT_RUN';
  if (pairedStats.successfulPairs < MIN_PAIRS_FOR_VERDICT) return 'INCONCLUSIVE';
  const { medianDeltaMs: median, medianDeltaPercent: percent, madDeltaMs: mad } = pairedStats;
  if (![median, percent, mad].every((value) => typeof value === 'number' && Number.isFinite(value))) return 'INCONCLUSIVE';
  const half = (NOISE_Z * MEDIAN_SE_PER_MAD * mad) / Math.sqrt(pairedStats.successfulPairs);
  const low = median - half;
  const high = median + half;
  if (high < 0 && median < -effectMs && percent < -effectPercent) return 'IMPROVED';
  if (low > 0 && median > effectMs && percent > effectPercent) return 'REGRESSED';
  if (low > -effectMs && high < effectMs) return 'NO_MATERIAL_DIFFERENCE';
  if ((high < 0 || low > 0) && Math.abs(percent) <= effectPercent) return 'NO_MATERIAL_DIFFERENCE';
  return 'INCONCLUSIVE';
}

// Aggregate a list of independent verdicts into one.
// Policy:
//   ALL IMPROVED   -> IMPROVED
//   Any REGRESSED, none IMPROVED or INCONCLUSIVE -> REGRESSED (a layer without a
//   difference must not hide a measured regression)
//   Mixed IMPROVED+REGRESSED -> INCONCLUSIVE
//   Any INCONCLUSIVE present (and at least one ran) -> INCONCLUSIVE
//   ALL NO_MATERIAL_DIFFERENCE -> NO_MATERIAL_DIFFERENCE
//   All NOT_RUN -> NOT_RUN
// Never converts all-INCONCLUSIVE into NO_MATERIAL_DIFFERENCE.
function aggregateVerdicts(verdicts) {
  const ran = verdicts.filter((v) => v !== 'NOT_RUN');
  if (ran.length === 0) return 'NOT_RUN';
  const allImproved = ran.every((v) => v === 'IMPROVED');
  const allNoDiff = ran.every((v) => v === 'NO_MATERIAL_DIFFERENCE');
  const hasImproved = ran.includes('IMPROVED');
  const hasRegressed = ran.includes('REGRESSED');
  const hasInconclusive = ran.includes('INCONCLUSIVE');
  if (allImproved) return 'IMPROVED';
  if (hasInconclusive || (hasImproved && hasRegressed)) return 'INCONCLUSIVE';
  if (hasRegressed) return 'REGRESSED';
  if (allNoDiff) return 'NO_MATERIAL_DIFFERENCE';
  return 'INCONCLUSIVE';
}

// ---- In-process measurement --------------------------------------------------------------
function measureScenario({ input, iterations, cacheDir, rng }) {
  const spec = { name: input.name, role: input.role, tasks: [...input.tasks], focus: [...input.focus] };
  const cachedOptions = toBuildOptions(input, cacheDir);
  const uncachedOptions = toBuildOptions(input, '');
  const cold = timeCall(() => cp.buildContextPack(cachedOptions));
  if (!cold.result.ok) throw new Error(`${spec.name}: cold build failed: ${cold.result.error || ''}`);
  if (cold.result.cacheHit !== false) throw new Error(`${spec.name}: cold build unexpectedly hit cache`);
  if (cold.result.cacheWriteStatus !== 'WRITTEN') throw new Error(`${spec.name}: cold build did not write cache (${cold.result.cacheWriteStatus})`);
  if (cold.result.artifactStatus !== 'VERIFIED') throw new Error(`${spec.name}: verified artifacts expected, got ${cold.result.artifactStatus}`);

  const uncachedReference = cp.buildContextPack(uncachedOptions);
  if (!uncachedReference.ok || uncachedReference.markdownDigest !== cold.result.markdownDigest || uncachedReference.bytes !== cold.result.bytes) {
    throw new Error(`${spec.name}: uncached reference output differs from cached cold output`);
  }

  const warmSamples = [];
  const uncachedSamples = [];
  const runWarm = (index) => {
    const warm = timeCall(() => cp.buildContextPack(cachedOptions));
    warmSamples.push(warm.ms);
    if (!warm.result.ok || warm.result.cacheHit !== true || warm.result.cacheWriteStatus !== 'HIT'
      || warm.result.markdownDigest !== cold.result.markdownDigest || warm.result.bytes !== cold.result.bytes) {
      throw new Error(`${spec.name}: warm iteration ${index + 1} was not an identical cache hit`);
    }
  };
  const runUncached = (index) => {
    const uncachedRun = timeCall(() => cp.buildContextPack(uncachedOptions));
    uncachedSamples.push(uncachedRun.ms);
    if (!uncachedRun.result.ok || uncachedRun.result.markdownDigest !== cold.result.markdownDigest) {
      throw new Error(`${spec.name}: uncached iteration ${index + 1} output differs from cold output`);
    }
  };
  for (let index = 0; index < iterations; index += 1) {
    if (rng() < 0.5) { runWarm(index); runUncached(index); } else { runUncached(index); runWarm(index); }
  }

  const warmStats = stats(warmSamples);
  const uncachedStats = stats(uncachedSamples);
  const paired = computePairedStats(warmSamples, uncachedSamples);
  const verdict = classifyVerdict(paired, IN_PROCESS_EFFECT_MS, IN_PROCESS_EFFECT_PERCENT);

  const digestHex = String(cold.result.inputDigest || '').replace(/^sha256:/, '');
  const cacheFile = path.join(cacheDir, `cp-${spec.role}-${digestHex.slice(0, 16)}.json`);
  const cacheFileBytes = fs.existsSync(cacheFile) ? fs.statSync(cacheFile).size : null;

  return {
    name: spec.name,
    role: spec.role,
    requestedTasks: spec.tasks,
    focus: spec.focus,
    cold: {
      ms: round3(cold.ms),
      cacheHit: cold.result.cacheHit,
      cacheMissReason: cold.result.cacheMissReason,
      cacheWriteStatus: cold.result.cacheWriteStatus,
      markdownBytes: cold.result.bytes,
      markdownSha256: cold.result.sha256,
      markdownDigest: cold.result.markdownDigest,
      inputDigest: cold.result.inputDigest,
      artifactStatus: cold.result.artifactStatus,
      reusedArtifacts: cold.result.adaptive.reusedArtifacts.map((artifact) => ({
        kind: artifact.kind, path: artifact.path, sha256: artifact.sha256,
      })),
      cacheFile: `cache/${path.basename(cacheFile)}`,
      cacheFileBytes,
    },
    warm: warmStats,
    uncached: uncachedStats,
    warmVsUncached: {
      medianSpeedupRatio: warmStats.medianMs > 0 ? round3(uncachedStats.medianMs / warmStats.medianMs) : null,
      pairedMeanDeltaMs: paired.meanDeltaMs,
      pairedMedianDeltaMs: paired.medianDeltaMs,
      pairedMeanDeltaPercent: paired.meanDeltaPercent,
      pairedMedianDeltaPercent: paired.medianDeltaPercent,
      pairedP95DeltaMs: paired.p95DeltaMs,
      pairedMadDeltaMs: paired.madDeltaMs,
      pairedRawDeltasMs: paired.rawDeltasMs,
      pairedSuccessfulPairs: paired.successfulPairs,
      pairedFailedPairs: paired.failedPairs,
      pairedTotalPairs: paired.totalPairs,
      basis: 'paired delta = warm - uncached (negative = warm faster); not a token, model latency, or quality claim',
    },
    verdict,
    deterministicOutput: true,
  };
}

function measureIntegrityProbes(input, cacheDir) {
  const baseOptions = toBuildOptions(input, cacheDir);
  const workspaceDir = input.workspaceDir;
  const healthyBackend = cp.buildContextPack({ ...baseOptions, cacheDir });
  if (!healthyBackend.ok || healthyBackend.cacheHit !== true) {
    throw new Error('integrity setup: backend cache should hit before probes');
  }

  const digestHex = String(healthyBackend.inputDigest || '').replace(/^sha256:/, '');
  const backendCacheFile = path.join(cacheDir, `cp-${input.role}-${digestHex.slice(0, 16)}.json`);

  fs.writeFileSync(backendCacheFile, '{not valid json', 'utf8');
  const repaired = cp.buildContextPack({ ...baseOptions, cacheDir });
  const repairedAgain = cp.buildContextPack({ ...baseOptions, cacheDir });
  const invalidJsonProbe = {
    status: repaired.ok && !repaired.cacheHit && repaired.cacheMissReason === 'INVALID_JSON'
      && repaired.cacheWriteStatus === 'WRITTEN'
      && repaired.markdownDigest === healthyBackend.markdownDigest && repairedAgain.cacheHit === true
      ? 'PASS' : 'FAIL',
    cacheHit: repaired.cacheHit,
    cacheMissReason: repaired.cacheMissReason,
    cacheWriteStatus: repaired.cacheWriteStatus,
    regeneratedIdenticalMarkdown: repaired.markdownDigest === healthyBackend.markdownDigest,
    rehitAfterRewrite: repairedAgain.cacheHit === true,
  };

  const researchPath = path.join(workspaceDir, 'docs', 'research-report.md');
  const researchOriginal = fs.readFileSync(researchPath);
  let staleArtifactProbe;
  try {
    fs.writeFileSync(researchPath, `${researchOriginal.toString('utf8')}\nchanged after cache write\n`, 'utf8');
    const stale = cp.buildContextPack({ ...baseOptions, cacheDir });
    staleArtifactProbe = {
      status: stale.ok === true && stale.cacheHit === false
        && stale.cacheMissReason === 'ARTIFACT_STALE'
        && stale.cacheWriteStatus === 'SKIPPED_ARTIFACT_STALE'
        && stale.artifactStatus === 'STALE'
        && stale.adaptive.staleArtifacts.some((artifact) => artifact.kind === 'research-report')
        ? 'PASS' : 'FAIL',
      cacheHit: stale.cacheHit,
      cacheMissReason: stale.cacheMissReason,
      cacheWriteStatus: stale.cacheWriteStatus,
      artifactStatus: stale.artifactStatus,
      staleArtifactKinds: stale.adaptive.staleArtifacts.map((artifact) => artifact.kind),
    };
  } finally {
    fs.writeFileSync(researchPath, researchOriginal);
  }
  const restored = cp.buildContextPack({ ...baseOptions, cacheDir });
  staleArtifactProbe.healthyCacheReusableAfterRestore = restored.ok === true && restored.cacheHit === true;

  return { invalidJson: invalidJsonProbe, staleArtifact: staleArtifactProbe };
}

// ---- CLI measurement ----------------------------------------------------------------------
function cliRun(scriptPath, args, cwd) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8', timeout: CLI_TIMEOUT_MS, cwd, maxBuffer: 64 * 1024 * 1024,
  });
  return {
    error: result.error ? result.error.message : null,
    signal: result.signal,
    status: result.status,
    stderr: result.stderr || '',
    stdout: result.stdout || '',
  };
}

function reusedArtifactIds(result) {
  return ((result.adaptive && result.adaptive.reusedArtifacts) || []).map((a) => `${a.kind}|${a.path}|${a.sha256}`);
}

// The CLI pack must mean the same thing as the in-process pack it is compared with: same bytes,
// same task selection, same AC focus, same artifact verdict and the same reusable artifact hashes.
function checkEquivalence(reference, parsed) {
  const mismatches = [];
  const same = (name, expected, actual) => {
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      mismatches.push(`${name}: in-process=${JSON.stringify(expected)} cli=${JSON.stringify(actual)}`);
    }
  };
  const adaptive = parsed && parsed.adaptive ? parsed.adaptive : {};
  same('markdownDigest', reference.markdownDigest, parsed.markdownDigest);
  same('bytes', reference.bytes, parsed.bytes);
  same('artifactStatus', reference.artifactStatus, parsed.artifactStatus);
  same('tasks', reference.adaptive.tasks, adaptive.tasks);
  same('dependencyTasks', reference.adaptive.dependencyTasks, adaptive.dependencyTasks);
  same('acIds', reference.adaptive.acIds, adaptive.acIds);
  same('focus', reference.focus, parsed.focus);
  same('reusedArtifacts', reusedArtifactIds(reference), reusedArtifactIds(parsed));
  return { ok: mismatches.length === 0, mismatches };
}

// One validation path for every CLI run (cold/prime, warm, uncached). The only difference is
// the expected cache state: { cacheHit, cacheWriteStatus, artifactStatus = 'VERIFIED', reference }.
function validateCliRun(outcome, expected) {
  const problems = [];
  if (outcome.error) problems.push(`spawn error: ${outcome.error}`);
  if (outcome.signal) problems.push(`killed by signal: ${outcome.signal}`);
  if (outcome.status !== 0) problems.push(`exit status ${outcome.status}`);
  let parsed = null;
  try {
    parsed = JSON.parse(outcome.stdout);
  } catch (error) {
    problems.push(`stdout is not JSON: ${error.message}`);
  }
  if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
    problems.push('stdout JSON is not an object');
    parsed = null;
  }
  if (parsed) {
    if (parsed.ok !== true) problems.push(`ok=${parsed.ok}`);
    if (parsed.cacheHit !== expected.cacheHit) problems.push(`cacheHit=${parsed.cacheHit} expected ${expected.cacheHit}`);
    if (parsed.cacheWriteStatus !== expected.cacheWriteStatus) {
      problems.push(`cacheWriteStatus=${parsed.cacheWriteStatus} expected ${expected.cacheWriteStatus}`);
    }
    const artifactStatus = expected.artifactStatus || 'VERIFIED';
    if (parsed.artifactStatus !== artifactStatus) problems.push(`artifactStatus=${parsed.artifactStatus} expected ${artifactStatus}`);
    if (typeof parsed.markdown !== 'string') {
      problems.push('markdown is missing');
    } else {
      if (!/^sha256:[0-9a-f]{64}$/.test(String(parsed.markdownDigest))) problems.push(`invalid markdownDigest ${parsed.markdownDigest}`);
      else if (parsed.markdownDigest !== `sha256:${sha256Hex(parsed.markdown)}`) problems.push('markdownDigest does not match the markdown');
      if (!Number.isInteger(parsed.bytes) || parsed.bytes !== Buffer.byteLength(parsed.markdown, 'utf8')) {
        problems.push(`bytes=${parsed.bytes} does not match the UTF-8 length of the markdown`);
      }
    }
    if (expected.reference && problems.length === 0) {
      const equivalence = checkEquivalence(expected.reference, parsed);
      for (const mismatch of equivalence.mismatches) problems.push(`not equivalent to the in-process pack, ${mismatch}`);
    }
  }
  return { ok: problems.length === 0, parsed, problems, error: problems.length > 0 ? problems.join('; ') : null };
}

// One role: `pairs` rounds, each = a fresh cache dir, one cold run (writes the cache, timed and
// validated like every other run), then warm and uncached in a seeded random order.
function measureCliRole({ input, pairs, seed, projectRoot, reference, scriptPath }) {
  const script = scriptPath || path.join(REPO_ROOT, 'skills', 'ship-feature', 'scripts', 'context-pack.js');
  const rng = createSeededRandom(seed);
  const run = (cacheDir) => timeCall(() => cliRun(script, toCliArgs(input, cacheDir), projectRoot));
  const expectCold = { cacheHit: false, cacheWriteStatus: 'WRITTEN', reference };
  const expectWarm = { cacheHit: true, cacheWriteStatus: 'HIT', reference };
  const expectUncached = { cacheHit: false, cacheWriteStatus: 'DISABLED', reference };
  const records = [];
  const failures = [];

  for (let pair = 1; pair <= pairs; pair += 1) {
    const order = rng() < 0.5 ? 'WARM_UNCACHED' : 'UNCACHED_WARM';
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cli-pair-'));
    const record = {
      pair, order, valid: false, invalidReasons: [],
      coldMs: null, coldOk: false, coldExit: null,
      warmMs: null, uncachedMs: null, deltaMs: null, deltaPercent: null,
      warmOk: false, uncachedOk: false, warmCacheHit: false,
      warmWriteStatus: null, uncachedWriteStatus: null,
      warmDigest: null, uncachedDigest: null, warmBytes: null, uncachedBytes: null,
      warmExit: null, uncachedExit: null, stderr: [],
    };
    try {
      const cold = run(cacheDir);
      const coldCheck = validateCliRun(cold.result, expectCold);
      record.coldMs = round3(cold.ms);
      record.coldOk = coldCheck.ok;
      record.coldExit = cold.result.status;
      if (cold.result.stderr) record.stderr.push(`cold: ${cold.result.stderr}`);
      if (!coldCheck.ok) record.invalidReasons.push(`cold: ${coldCheck.error}`);
      if (coldCheck.ok) {
        const measured = {};
        const measure = (name, dir, expected) => { measured[name] = { timed: run(dir), expected }; };
        if (order === 'WARM_UNCACHED') { measure('warm', cacheDir, expectWarm); measure('uncached', '', expectUncached); }
        else { measure('uncached', '', expectUncached); measure('warm', cacheDir, expectWarm); }
        for (const name of ['warm', 'uncached']) {
          const { timed, expected } = measured[name];
          const check = validateCliRun(timed.result, expected);
          record[`${name}Ms`] = round3(timed.ms);
          record[`${name}Ok`] = check.ok;
          record[`${name}Exit`] = timed.result.status;
          record[`${name}WriteStatus`] = check.parsed ? check.parsed.cacheWriteStatus : null;
          record[`${name}Digest`] = check.parsed ? check.parsed.markdownDigest : null;
          record[`${name}Bytes`] = check.parsed ? check.parsed.bytes : null;
          if (name === 'warm') record.warmCacheHit = check.parsed ? check.parsed.cacheHit === true : false;
          if (timed.result.stderr) record.stderr.push(`${name}: ${timed.result.stderr}`);
          if (!check.ok) record.invalidReasons.push(`${name}: ${check.error}`);
        }
        if (record.warmOk && record.uncachedOk) {
          if (record.warmDigest !== record.uncachedDigest) record.invalidReasons.push('warm and uncached markdown digests differ');
          if (record.warmBytes !== record.uncachedBytes) record.invalidReasons.push('warm and uncached bytes differ');
        }
        const finite = [record.warmMs, record.uncachedMs].every((ms) => Number.isFinite(ms) && ms >= 0);
        if (!finite) record.invalidReasons.push('a duration is not a finite non-negative number');
      }
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    record.valid = record.invalidReasons.length === 0;
    if (record.valid) {
      record.deltaMs = round3(record.warmMs - record.uncachedMs);
      record.deltaPercent = record.uncachedMs > 0 ? round3((record.deltaMs / record.uncachedMs) * 100) : null;
    } else {
      failures.push(`${input.name} pair ${pair} (${order}) invalid: ${record.invalidReasons.join(' | ')}`);
    }
    records.push(record);
  }

  const aligned = (key) => records.map((r) => (r.valid ? r[key] : NaN));
  const paired = computePairedStats(aligned('warmMs'), aligned('uncachedMs'));
  const validRecords = records.filter((r) => r.valid);
  return {
    role: input.role,
    script: `context-pack.js build --role ${input.role}`,
    pairs: records,
    pairCounts: { total: records.length, successful: paired.successfulPairs, failed: paired.failedPairs },
    coldStatistics: stats(records.filter((r) => r.coldOk).map((r) => r.coldMs)),
    warmStatistics: stats(validRecords.map((r) => r.warmMs)),
    uncachedStatistics: stats(validRecords.map((r) => r.uncachedMs)),
    paired,
    verdict: classifyVerdict(paired, CLI_EFFECT_MS, CLI_EFFECT_PERCENT),
    failures,
    hasCliFailures: failures.length > 0,
  };
}

// ---- Source identity -----------------------------------------------------------------------
function git(args) {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

function listOf(text) {
  return (text || '').split('\n').filter((line) => line.length > 0 && !line.startsWith(RESULTS_DIR_REL));
}

// What produced the numbers. Files under benchmark/results are the output itself and never part
// of the identity, so writing a result cannot make its own run look dirty.
function collectSourceIdentity() {
  const head = (git(['rev-parse', 'HEAD']) || '').trim() || null;
  const branch = (git(['rev-parse', '--abbrev-ref', 'HEAD']) || '').trim() || null;
  const staged = listOf(git(['diff', '--cached', '--name-only']));
  const unstaged = listOf(git(['diff', '--name-only']));
  const untracked = listOf(git(['ls-files', '--others', '--exclude-standard']));
  const dirty = staged.length + unstaged.length + untracked.length > 0;
  const trackedDiff = dirty ? git(['diff', 'HEAD', '--', '.', `:(exclude)${RESULTS_DIR_REL.slice(0, -1)}`]) : '';
  const untrackedHash = sha256Hex(untracked.slice().sort().map((rel) => {
    let content = '';
    try { content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'); } catch { /* unreadable: hashed as empty */ }
    return `${rel}\0${sha256Hex(content)}`;
  }).join('\n'));
  let benchmarkRunnerSha256 = null;
  try { benchmarkRunnerSha256 = sha256Hex(fs.readFileSync(__filename, 'utf8')); } catch { /* best-effort */ }
  return {
    headCommit: head,
    branch,
    workingTreeDirty: dirty,
    stagedFiles: staged,
    unstagedFiles: unstaged,
    untrackedFiles: untracked,
    sourceDiffSha256: trackedDiff === null ? null : sha256Hex(trackedDiff),
    untrackedSha256: untrackedHash,
    benchmarkRunnerSha256,
    generatorSha256: `sha256:${cp.GENERATOR_DIGEST}`,
    label: dirty ? 'DIRTY_WORKTREE_RUN' : 'CLEAN_WORKTREE_RUN',
    excludedFromIdentity: RESULTS_DIR_REL,
  };
}

function collectEnvironment() {
  const cpus = os.cpus();
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpuModel: cpus.length > 0 ? cpus[0].model : null,
    cpuCount: cpus.length,
    totalMemoryBytes: os.totalmem(),
  };
}

// ---- Runs -----------------------------------------------------------------------------------
function resolveCliRoles(requested, scenarios) {
  if (!requested || requested.length === 0) return scenarios.map((s) => s.name);
  const known = new Set(ROLE_SCENARIOS.map((s) => s.name));
  const unknown = requested.filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`Unknown --cli-roles: ${unknown.join(', ')}. Use ${[...known].join(', ')}.`);
  return requested;
}

function runBenchmark({ iterations = 25, fixtureName = 'typical', seed = null, cli = false, cliPairs = DEFAULT_CLI_PAIRS, cliRoles = null } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  if (!FIXTURES[fixtureName]) throw new Error(`Unknown fixture "${fixtureName}". Use ${FIXTURE_NAMES.join(', ')}.`);
  if (!Number.isInteger(cliPairs) || cliPairs < 1) throw new Error('cliPairs must be a positive integer');

  const fixture = FIXTURES[fixtureName];
  const scenarios = FIXTURE_SCENARIOS[fixtureName];
  const selectedRoles = cli ? resolveCliRoles(cliRoles, scenarios) : [];
  const resolvedSeed = seed !== null && seed !== undefined ? seed : DEFAULT_SEED;
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-context-cache-bench-'));
  const workspaceDir = path.join(temporaryRoot, 'workspace');
  const cacheDir = path.join(temporaryRoot, 'cache');
  const projectRoot = path.join(temporaryRoot, 'project');
  const failures = [];
  const scenarioResults = [];
  const rng = createSeededRandom(resolvedSeed);
  const source = { ...collectSourceIdentity(), fixtureManifestSha256: fixtureManifestSha256(fixture) };

  try {
    copyTree(fixture.workspaceAbs, workspaceDir);
    fs.mkdirSync(cacheDir, { recursive: true });
    const contractText = fs.readFileSync(fixture.contractAbs, 'utf8');
    const workspaceFiles = readWorkspaceDigests(workspaceDir);
    const inputs = scenarios.map((spec) => makeScenarioInput(fixtureName, spec, contractText, workspaceDir));
    const backendInput = inputs.find((input) => input.name === 'backend');

    for (const input of inputs) {
      try {
        scenarioResults.push(measureScenario({ input, iterations, cacheDir, rng }));
      } catch (error) {
        failures.push(error.message);
      }
    }

    let integrityProbes;
    try {
      integrityProbes = measureIntegrityProbes(backendInput, cacheDir);
    } catch (error) {
      failures.push(`integrity probes: ${error.message}`);
      integrityProbes = { invalidJson: { status: 'FAIL' }, staleArtifact: { status: 'FAIL' } };
    }

    let cliMeasurement = null;
    if (cli) {
      // The CLI finds the contract at docs/task-contract.md under its working directory, so it
      // prints and keys the same contract path the in-process call was given.
      fs.mkdirSync(path.join(projectRoot, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(projectRoot, CONTRACT_PATH), contractText, 'utf8');
      const roles = {};
      for (const [index, name] of selectedRoles.entries()) {
        const input = inputs.find((candidate) => candidate.name === name);
        if (!input) continue;
        try {
          const reference = cp.buildContextPack(toBuildOptions(input, ''));
          if (!reference.ok) throw new Error(`in-process reference failed: ${reference.error}`);
          roles[name] = measureCliRole({ input, pairs: cliPairs, seed: resolvedSeed + index, projectRoot, reference });
        } catch (error) {
          roles[name] = { role: input.role, verdict: 'NOT_RUN', pairs: [], pairCounts: { total: 0, successful: 0, failed: 0 }, failures: [error.message], hasCliFailures: true };
        }
        failures.push(...roles[name].failures.map((f) => `[cli:${name}] ${f}`));
      }
      cliMeasurement = {
        pairsRequestedPerRole: cliPairs,
        contractPath: CONTRACT_PATH,
        contractPathNote: 'the CLI runs with the working directory set to a temp project root that holds docs/task-contract.md',
        coldRun: 'the first run of each pair, into an empty cache dir; timed and validated like warm and uncached',
        roles,
        verdict: aggregateVerdicts(Object.values(roles).map((r) => r.verdict)),
      };
    }

    const inProcessVerdict = aggregateVerdicts(scenarioResults.map((s) => s.verdict));
    const cliVerdict = cliMeasurement ? cliMeasurement.verdict : 'NOT_RUN';
    const overallVerdict = aggregateVerdicts([inProcessVerdict, cliVerdict]);

    const result = {
      schemaVersion: SCHEMA_VERSION,
      benchmark: 'context-pack-local-cache',
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      generatedAt: new Date().toISOString(),
      source,
      environment: collectEnvironment(),
      measurement: {
        unit: 'milliseconds',
        clock: 'performance.now() in-process; wall clock around spawnSync for the CLI',
        scope: 'in-process: buildContextPack including local cache file read/write; CLI: whole node process including startup',
        iterationsPerScenario: iterations,
        modelCalls: 0,
        modelTokensMeasured: false,
        remoteRuns: 'NOT RUN',
        tokenSavingsClaimed: false,
        caveat: 'Wall-clock timings depend on machine and filesystem load and are not model latency. '
          + 'Only cache behavior and output digests are deterministic.',
      },
      seed: resolvedSeed,
      fixture: {
        name: fixtureName,
        contract: fixture.contractRel,
        contractSha256: sha256Hex(contractText),
        artifactWorkspaceFiles: workspaceFiles,
        generatorVersion: cp.GENERATOR_VERSION,
        generatorDigest: `sha256:${cp.GENERATOR_DIGEST}`,
        cacheSchemaVersion: cp.CACHE_SCHEMA_VERSION,
        manifestSha256: source.fixtureManifestSha256,
      },
      scenarios: scenarioResults,
      integrityProbes,
      failures,
      roleVerdicts: {
        inProcess: Object.fromEntries(scenarioResults.map((s) => [s.name, s.verdict])),
        cli: cliMeasurement ? Object.fromEntries(Object.entries(cliMeasurement.roles).map(([name, r]) => [name, r.verdict])) : {},
      },
      inProcessVerdict,
      cliVerdict,
      overallVerdict,
    };
    if (cli) result.cliMeasurement = cliMeasurement;
    return result;
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function runAllFixtures({ iterations = 50, seed = null, cli = false, cliPairs = DEFAULT_CLI_PAIRS, cliRoles = null } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  const resolvedSeed = seed !== null && seed !== undefined ? seed : DEFAULT_SEED;
  const fixtureResults = {};
  let allFailures = [];
  const source = collectSourceIdentity();
  const combinedManifestParts = [];
  for (const name of FIXTURE_NAMES) {
    const result = runBenchmark({ iterations, fixtureName: name, seed: resolvedSeed, cli, cliPairs, cliRoles });
    fixtureResults[name] = result;
    allFailures = allFailures.concat(result.failures.map((f) => `[${name}] ${f}`));
    combinedManifestParts.push(result.source.fixtureManifestSha256);
  }
  // Each layer is aggregated over fixtures on its own, then the layers are combined.
  const inProcessVerdict = aggregateVerdicts(FIXTURE_NAMES.map((n) => fixtureResults[n].inProcessVerdict));
  const cliVerdict = aggregateVerdicts(FIXTURE_NAMES.map((n) => fixtureResults[n].cliVerdict));
  return {
    schemaVersion: SCHEMA_VERSION,
    benchmark: 'context-pack-local-cache-multi',
    status: allFailures.length === 0 ? 'PASS' : 'FAIL',
    generatedAt: new Date().toISOString(),
    source: { ...source, fixtureManifestSha256: sha256Hex(combinedManifestParts.join('|')) },
    environment: collectEnvironment(),
    measurement: {
      unit: 'milliseconds',
      clock: 'performance.now() in-process; wall clock around spawnSync for the CLI',
      scope: 'in-process: buildContextPack including local cache file read/write; CLI: whole node process including startup',
      iterationsPerScenario: iterations,
      modelCalls: 0,
      modelTokensMeasured: false,
      remoteRuns: 'NOT RUN',
      tokenSavingsClaimed: false,
    },
    seed: resolvedSeed,
    fixtures: fixtureResults,
    fixtureVerdicts: Object.fromEntries(FIXTURE_NAMES.map((n) => [n, {
      inProcess: fixtureResults[n].inProcessVerdict, cli: fixtureResults[n].cliVerdict, overall: fixtureResults[n].overallVerdict,
    }])),
    inProcessVerdict,
    cliVerdict,
    overallVerdict: aggregateVerdicts([inProcessVerdict, cliVerdict]),
    failures: allFailures,
  };
}

// ---- Report ----------------------------------------------------------------------------------
function renderCell(value) {
  return value === null || value === undefined ? '\u2014' : String(value);
}

function generateReadme(result) {
  const fixtures = result.fixtures ? result.fixtures : { [result.fixture.name]: result };
  const first = Object.values(fixtures)[0];
  const lines = [];
  lines.push(`# Local context-pack cache benchmark (cache schema v${first.fixture.cacheSchemaVersion})`);
  lines.push('');
  lines.push('**Status: `' + result.status + '` (functional correctness); in-process verdict: `' + result.inProcessVerdict + '`; CLI verdict: `' + result.cliVerdict + '`; overall verdict: `' + result.overallVerdict + '`.**');
  lines.push('Generated from `result.json` (schema version `' + result.schemaVersion + '`) on ' + result.environment.platform + ' ' + result.environment.arch + ', Node `' + result.environment.node + '`. A local measurement on one host: not CI, not a remote or model benchmark. Other platforms and Node versions: NOT RUN.');
  lines.push('');
  lines.push('## Source identity');
  lines.push('- Head commit: `' + (result.source.headCommit || 'unknown') + '` (branch `' + (result.source.branch || 'unknown') + '`)');
  lines.push('- Working tree: `' + result.source.label + '` (staged ' + result.source.stagedFiles.length + ', unstaged ' + result.source.unstagedFiles.length + ', untracked ' + result.source.untrackedFiles.length + '; `' + result.source.excludedFromIdentity + '` is excluded from the identity)');
  for (const [title, files] of [['Staged', result.source.stagedFiles], ['Unstaged', result.source.unstagedFiles], ['Untracked', result.source.untrackedFiles]]) {
    if (files.length > 0) lines.push('  - ' + title + ': ' + files.map((f) => '`' + f + '`').join(', '));
  }
  lines.push('- Tracked diff vs HEAD SHA-256: `' + renderCell(result.source.sourceDiffSha256) + '`; untracked content SHA-256: `' + renderCell(result.source.untrackedSha256) + '`');
  lines.push('- Benchmark runner SHA-256: `' + (result.source.benchmarkRunnerSha256 || 'unknown') + '`');
  lines.push('- Generator SHA-256: `' + (result.source.generatorSha256 || 'unknown') + '`');
  lines.push('- Fixture manifest SHA-256: `' + (result.source.fixtureManifestSha256 || 'unknown') + '`');
  lines.push('- Seed: `' + result.seed + '`; generated at `' + result.generatedAt + '`');
  lines.push('- Host: ' + result.environment.platform + ' ' + result.environment.arch + ' (' + renderCell(result.environment.osRelease) + '), ' + renderCell(result.environment.cpuModel) + ', ' + renderCell(result.environment.cpuCount) + ' CPUs');
  lines.push('');
  lines.push('## Representative fixtures');
  lines.push('| Fixture | Description | Contract bytes | Role scenarios |');
  lines.push('|---|---|---:|---|');
  const fixtureDescriptions = {
    small: 'Localized/simple task (health endpoint, 1 task, 1 AC)',
    typical: 'Normal multi-agent contract (pagination API, 4 tasks, 4 ACs, 3 artifacts)',
    large: 'Broad contract (multi-service platform, 8 tasks, 10 ACs, 3 artifacts)',
  };
  for (const name of Object.keys(fixtures)) {
    const contractBytes = Buffer.byteLength(fs.readFileSync(FIXTURES[name].contractAbs, 'utf8'), 'utf8');
    lines.push('| ' + name + ' | ' + (fixtureDescriptions[name] || '') + ' | ' + contractBytes + ' | ' + fixtures[name].scenarios.map((s) => s.name).join(', ') + ' |');
  }
  lines.push('');
  lines.push('## Measurement method');
  lines.push('- Paired warm/uncached measurements in a seeded random AB/BA order (warm not always first). Every raw sample is kept in `result.json`.');
  lines.push('- Paired delta = warm - uncached (negative = warm faster); percentage = delta / that pair\'s own uncached time. Statistics: min, median, mean, max, total, p95, MAD, raw samples.');
  lines.push('- A CLI pair counts only if cold (cache write), warm (genuine hit, write status `HIT`) and uncached (write status `DISABLED`) all exited 0 with JSON stdout, `ok: true`, artifact status `VERIFIED`, a valid markdown digest and UTF-8 byte count, equivalence to the in-process pack (digest, bytes, tasks, AC focus, reusable artifact hashes), identical warm/uncached digest and bytes, and finite non-negative durations. Other pairs stay in the raw JSON with reasons and are left out of every statistic and verdict.');
  lines.push('- The in-process call and the CLI call are built from one scenario input (same contract text and contract path `docs/task-contract.md`, role, focus, tasks, workspace, compact).');
  lines.push('- Verdict per role from the median paired delta with a noise band of 2 standard errors (SE from the MAD): `IMPROVED`/`REGRESSED` only when the whole band is on one side of zero and beats both thresholds (in-process ' + IN_PROCESS_EFFECT_MS + ' ms and ' + IN_PROCESS_EFFECT_PERCENT + '%; CLI ' + CLI_EFFECT_MS + ' ms and ' + CLI_EFFECT_PERCENT + '%); `NO_MATERIAL_DIFFERENCE` only with at least ' + MIN_PAIRS_FOR_VERDICT + ' valid pairs and a band inside the ms threshold; otherwise `INCONCLUSIVE`. Role verdicts are aggregated, never averaged; a regression is not hidden by a neutral role; mixed improvement and regression is `INCONCLUSIVE`. p95 is descriptive only.');
  lines.push('- A functional `PASS` verifies cache correctness and integrity only; it is separate from the performance verdict.');
  lines.push('');
  lines.push('## In-process medians (ms, `buildContextPack`)');
  lines.push('| Fixture | Role | Cold ms | Warm median ms | Uncached median ms | Uncached/warm ratio (>1 = cache faster) | Paired median delta ms | Paired median delta % | MAD ms | Valid pairs | Verdict | Markdown bytes | Cache bytes |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|');
  for (const [name, fixtureResult] of Object.entries(fixtures)) {
    for (const scenario of fixtureResult.scenarios) {
      const w = scenario.warmVsUncached;
      lines.push('| ' + name + ' | ' + scenario.name + ' | ' + scenario.cold.ms + ' | ' + scenario.warm.medianMs + ' | ' + scenario.uncached.medianMs + ' | ' + renderCell(w.medianSpeedupRatio) + ' | ' + renderCell(w.pairedMedianDeltaMs) + ' | ' + renderCell(w.pairedMedianDeltaPercent) + ' | ' + renderCell(w.pairedMadDeltaMs) + ' | ' + w.pairedSuccessfulPairs + '/' + w.pairedTotalPairs + ' | `' + scenario.verdict + '` | ' + scenario.cold.markdownBytes + ' | ' + renderCell(scenario.cold.cacheFileBytes) + ' |');
    }
  }
  lines.push('');
  lines.push('Cold includes the first-call cache write and first-use module warm-up. Warm and uncached runs produce the same markdown digest and bytes as the cold pack.');
  lines.push('');
  lines.push('## CLI wall-clock (includes Node.js process startup)');
  const cliFixtures = Object.entries(fixtures).filter(([, fixtureResult]) => fixtureResult.cliMeasurement);
  if (cliFixtures.length === 0) {
    lines.push('CLI measurement not requested (`--cli`).');
  } else {
    lines.push('| Fixture | Role | Valid/total pairs | Cold median ms | Warm median ms | Uncached median ms | Paired median delta ms | Delta % | MAD ms | Verdict |');
    lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---|');
    for (const [name, fixtureResult] of cliFixtures) {
      for (const [role, measured] of Object.entries(fixtureResult.cliMeasurement.roles)) {
        const p = measured.paired || {};
        lines.push('| ' + name + ' | ' + role + ' | ' + measured.pairCounts.successful + '/' + measured.pairCounts.total + ' | ' + renderCell(measured.coldStatistics && measured.coldStatistics.medianMs) + ' | ' + renderCell(measured.warmStatistics && measured.warmStatistics.medianMs) + ' | ' + renderCell(measured.uncachedStatistics && measured.uncachedStatistics.medianMs) + ' | ' + renderCell(p.medianDeltaMs) + ' | ' + renderCell(p.medianDeltaPercent) + ' | ' + renderCell(p.madDeltaMs) + ' | `' + measured.verdict + '` |');
      }
    }
    lines.push('');
    for (const [name, fixtureResult] of cliFixtures) {
      lines.push('- `' + name + '`: CLI verdict `' + fixtureResult.cliMeasurement.verdict + '`, requested ' + fixtureResult.cliMeasurement.pairsRequestedPerRole + ' pairs per role.');
    }
    const failed = cliFixtures.flatMap(([name, r]) => r.failures.filter((f) => f.startsWith('[cli')).map((f) => name + ' ' + f));
    if (failed.length > 0) {
      lines.push('');
      lines.push('CLI failures (excluded from statistics): ' + failed.slice(0, 20).join('; ') + (failed.length > 20 ? ` ... (${failed.length} total, all in result.json)` : ''));
    }
  }
  lines.push('');
  lines.push('## Fail-closed probes');
  lines.push('| Fixture | Probe | Result | Evidence |');
  lines.push('|---|---|---|---|');
  for (const [name, fixtureResult] of Object.entries(fixtures)) {
    const probes = fixtureResult.integrityProbes;
    lines.push('| ' + name + ' | Corrupt cache JSON | `' + probes.invalidJson.status + '` | `INVALID_JSON`, rewritten, identical markdown, next call hits |');
    lines.push('| ' + name + ' | Stale workspace artifact | `' + probes.staleArtifact.status + '` | `ARTIFACT_STALE`, `SKIPPED_ARTIFACT_STALE`, healthy entry reusable after restore |');
  }
  lines.push('');
  lines.push('## Performance verdict');
  lines.push('**Overall: `' + result.overallVerdict + '`**');
  lines.push('- In-process (aggregated over roles and fixtures): `' + result.inProcessVerdict + '`');
  lines.push('- CLI (aggregated over roles and fixtures): `' + result.cliVerdict + '`');
  for (const [name, fixtureResult] of Object.entries(fixtures)) {
    const roles = fixtureResult.roleVerdicts;
    lines.push('- `' + name + '` in-process by role: ' + Object.entries(roles.inProcess).map(([r, v]) => r + '=' + v).join(', ') + (Object.keys(roles.cli).length > 0 ? '; CLI by role: ' + Object.entries(roles.cli).map(([r, v]) => r + '=' + v).join(', ') : ''));
  }
  lines.push('- Zero model calls, zero tokens measured, no remote campaign. Token savings: NOT MEASURED. Model cost savings: NOT MEASURED. No context-token saving, model-cost saving, or code-quality improvement is claimed.');
  lines.push('');
  lines.push('## Raw result');
  lines.push('Raw result: [`result.json`](result.json). This README is generated from it. Historical benchmark records were not touched.');
  return lines.join('\n');
}

// ---- CLI entry --------------------------------------------------------------------------------
function parseCliArgs(argv) {
  const options = { iterations: 50, out: null, fixture: 'typical', seed: null, cli: false, cliPairs: DEFAULT_CLI_PAIRS, cliRoles: null, allFixtures: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const value = argv[index + 1];
    if (token === '--iterations' && value) {
      options.iterations = Number(value);
      index += 1;
    } else if (token === '--out' && value) {
      options.out = value;
      index += 1;
    } else if (token === '--fixture' && value) {
      options.fixture = value;
      index += 1;
    } else if (token === '--all-fixtures') {
      options.allFixtures = true;
    } else if (token === '--seed' && value) {
      options.seed = Number(value);
      index += 1;
    } else if (token === '--cli-pairs' && value) {
      options.cliPairs = Number(value);
      index += 1;
    } else if (token === '--cli-roles' && value) {
      options.cliRoles = value.split(',').map((name) => name.trim()).filter(Boolean);
      index += 1;
    } else if (token === '--cli') {
      options.cli = true;
    } else if (token === '--help' || token === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown option: ${token}`);
    }
  }
  if (!Number.isInteger(options.iterations) || options.iterations < 1) {
    throw new Error('--iterations must be a positive integer');
  }
  if (!Number.isInteger(options.cliPairs) || options.cliPairs < 1) {
    throw new Error('--cli-pairs must be a positive integer');
  }
  return options;
}

// Result files are create-only: a published benchmark record is never replaced.
function writeNewFile(destination, text) {
  try {
    fs.writeFileSync(destination, text, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Refusing to overwrite ${destination}; choose a new output directory.`);
    throw error;
  }
}

if (require.main === module) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node benchmark/local-cache/run.js [--iterations N] [--out result.json] [--fixture name] [--all-fixtures] [--seed N] [--cli] [--cli-pairs N] [--cli-roles backend,qa]');
      process.exit(0);
    }
    const runOptions = { iterations: options.iterations, seed: options.seed, cli: options.cli, cliPairs: options.cliPairs, cliRoles: options.cliRoles };
    const result = options.allFixtures ? runAllFixtures(runOptions) : runBenchmark({ ...runOptions, fixtureName: options.fixture });
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (options.out) {
      const destination = path.resolve(options.out);
      const readmeTarget = path.join(path.dirname(destination), 'README.md');
      if (fs.existsSync(destination) || fs.existsSync(readmeTarget)) {
        throw new Error(`Refusing to overwrite an existing record in ${path.dirname(destination)}; choose a new output directory.`);
      }
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      writeNewFile(destination, text);
      writeNewFile(readmeTarget, `${generateReadme(result)}\n`);
      console.log(`Wrote ${path.relative(process.cwd(), destination) || destination} (status ${result.status}, verdict ${result.overallVerdict})`);
      console.log(`Wrote ${path.relative(process.cwd(), readmeTarget)}`);
    } else {
      process.stdout.write(text);
    }
    process.exitCode = result.status === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  runBenchmark,
  runAllFixtures,
  ROLE_SCENARIOS,
  REPO_ROOT,
  FIXTURES,
  FIXTURE_NAMES,
  FIXTURE_SCENARIOS,
  VERDICTS,
  SCHEMA_VERSION,
  CLI_EFFECT_MS,
  CLI_EFFECT_PERCENT,
  computePairedStats,
  classifyVerdict,
  aggregateVerdicts,
  cliArgsFromOptions,
  generateReadme,
  validateCliRun,
  checkEquivalence,
  makeScenarioInput,
  toBuildOptions,
  toCliArgs,
  measureCliRole,
  collectSourceIdentity,
  collectEnvironment,
  cliRun,
  stats,
  copyTree,
  createSeededRandom,
  round3,
  sha256Hex,
  timeCall,
};
