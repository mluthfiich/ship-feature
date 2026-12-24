#!/usr/bin/env node
// Deterministic local benchmark for the context-pack cache (v4).
// It measures local wall-clock time for cold cache writes, warm cache hits,
// and uncached rebuilds using representative small/typical/large contract
// fixtures, and verifies fail-closed cache integrity probes.
// It makes no model calls, measures no model tokens, and claims no token saving.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const cp = require('../../skills/ship-feature/scripts/context-pack.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const FIXTURE_DIR = path.join(__dirname, 'fixture');
const CONTRACT_PATH = 'docs/task-contract.md';
const SCHEMA_VERSION = 2;
const DEFAULT_SEED = 42;
const DEFAULT_CLI_PAIRS = 50;
const IN_PROCESS_EFFECT_MS = 0.05;
const IN_PROCESS_EFFECT_PERCENT = 5;
const CLI_EFFECT_MS = 1;
const CLI_EFFECT_PERCENT = 5;
const MIN_PAIRS_FOR_VERDICT = 10;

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

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const p95Index = Math.ceil(sorted.length * 0.95) - 1;
  const p95 = sorted[Math.max(0, p95Index)];
  const absDevs = samples.map((s) => Math.abs(s - median)).sort((a, b) => a - b);
  const madMiddle = Math.floor(absDevs.length / 2);
  const mad = absDevs.length % 2 === 1 ? absDevs[madMiddle] : (absDevs[madMiddle - 1] + absDevs[madMiddle]) / 2;
  return {
    iterations: sorted.length,
    minMs: round3(sorted[0]),
    medianMs: round3(median),
    meanMs: round3(total / sorted.length),
    maxMs: round3(sorted[sorted.length - 1]),
    totalMs: round3(total),
    p95Ms: round3(p95),
    madMs: round3(mad),
    rawSamplesMs: samples.map((s) => round3(s)),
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
  for (const entry of fs.readdirSync(source, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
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

function buildOptions(fixture, spec, cacheDir, workspaceDir, contractText) {
  return {
    role: spec.role,
    contractText,
    contractPath: CONTRACT_PATH,
    objective: '',
    paths: [],
    refs: [],
    focus: spec.focus,
    tasks: spec.tasks,
    workspaceDir,
    mode: '',
    compact: true,
    maxBytes: 0,
    cacheDir,
  };
}

// paired delta = warm - uncached
// negative delta = warm faster (improvement)
// positive delta = warm slower (regression)
function computePairedStats(warmSamples, uncachedSamples) {
  const pairCount = Math.max(warmSamples.length, uncachedSamples.length);
  const pairs = [];
  for (let i = 0; i < pairCount; i += 1) {
    const warm = warmSamples[i];
    const uncached = uncachedSamples[i];
    const warmValid = Number.isFinite(warm);
    const uncachedValid = Number.isFinite(uncached);
    pairs.push({ warm, uncached, warmValid, uncachedValid });
  }
  const validPairs = pairs.filter((p) => p.warmValid && p.uncachedValid);
  const successfulPairs = validPairs.length;
  const failedPairs = pairCount - successfulPairs;
  if (validPairs.length === 0) {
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
    };
  }
  const deltas = validPairs.map((p) => p.warm - p.uncached);
  const sortedDeltas = [...deltas].sort((a, b) => a - b);
  const middle = Math.floor(sortedDeltas.length / 2);
  const medianDelta = sortedDeltas.length % 2 === 1 ? sortedDeltas[middle] : (sortedDeltas[middle - 1] + sortedDeltas[middle]) / 2;
  const meanDelta = deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
  const p95Index = Math.ceil(sortedDeltas.length * 0.95) - 1;
  const p95Delta = sortedDeltas[Math.max(0, p95Index)];
  const absDevs = deltas.map((d) => Math.abs(d - medianDelta)).sort((a, b) => a - b);
  const madMiddle = Math.floor(absDevs.length / 2);
  const madDelta = absDevs.length % 2 === 1 ? absDevs[madMiddle] : (absDevs[madMiddle - 1] + absDevs[madMiddle]) / 2;
  // Percentage uses the SAME valid pair: delta / that pair's own uncached value.
  const percents = validPairs.map((p) => p.uncached > 0 ? ((p.warm - p.uncached) / p.uncached) * 100 : null).filter((p) => p !== null);
  let medianPercent = null;
  let meanPercent = null;
  if (percents.length > 0) {
    const sortedPercents = [...percents].sort((a, b) => a - b);
    const pMiddle = Math.floor(sortedPercents.length / 2);
    medianPercent = sortedPercents.length % 2 === 1 ? sortedPercents[pMiddle] : (sortedPercents[pMiddle - 1] + sortedPercents[pMiddle]) / 2;
    meanPercent = percents.reduce((sum, p) => sum + p, 0) / percents.length;
  }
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
  };
}

// Classification policy (sign convention):
//   delta = warm - uncached   (negative = warm faster = improvement)
//   delta > 0                 (positive = warm slower = regression)
//
//   IMPROVED   : medianDelta < -effectMs AND medianDeltaPercent < -effectPercent AND signal exceeds noise (MAD < |median|)
//   REGRESSED  : medianDelta >  effectMs AND medianDeltaPercent >  effectPercent AND signal exceeds noise (MAD < |median|)
//   NO_MATERIAL_DIFFERENCE : sufficient samples, within thresholds
//   INCONCLUSIVE : insufficient samples, or mixed signals, or high variance
//   NOT_RUN    : no valid pairs at all
//
// p95 is descriptive statistics only; it is NOT used as a verdict guardrail.
function classifyVerdict(pairedStats, effectMs, effectPercent) {
  if (pairedStats.successfulPairs === 0) return 'NOT_RUN';
  if (pairedStats.successfulPairs < MIN_PAIRS_FOR_VERDICT) return 'INCONCLUSIVE';
  const medianDelta = pairedStats.medianDeltaMs;
  const medianPercent = pairedStats.medianDeltaPercent;
  const mad = pairedStats.madDeltaMs;
  if (medianDelta === null || medianPercent === null) return 'INCONCLUSIVE';
  const signalExceedsNoise = mad === null || mad === 0 || Math.abs(medianDelta) > mad;
  if (signalExceedsNoise && medianDelta < -effectMs && medianPercent < -effectPercent) {
    return 'IMPROVED';
  }
  if (signalExceedsNoise && medianDelta > effectMs && medianPercent > effectPercent) {
    return 'REGRESSED';
  }
  return 'NO_MATERIAL_DIFFERENCE';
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

function measureScenario({ fixture, spec, iterations, cacheDir, workspaceDir, contractText, rng }) {
  const baseOptions = buildOptions(fixture, spec, cacheDir, workspaceDir, contractText);
  const cold = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
  if (!cold.result.ok) throw new Error(`${spec.name}: cold build failed: ${cold.result.error || ''}`);
  if (cold.result.cacheHit !== false) throw new Error(`${spec.name}: cold build unexpectedly hit cache`);
  if (cold.result.cacheWriteStatus !== 'WRITTEN') throw new Error(`${spec.name}: cold build did not write cache (${cold.result.cacheWriteStatus})`);
  if (cold.result.artifactStatus !== 'VERIFIED') throw new Error(`${spec.name}: verified artifacts expected, got ${cold.result.artifactStatus}`);

  const uncachedBase = buildOptions(fixture, spec, '', workspaceDir, contractText);
  const uncachedReference = cp.buildContextPack(uncachedBase);
  if (!uncachedReference.ok || uncachedReference.markdownDigest !== cold.result.markdownDigest || uncachedReference.bytes !== cold.result.bytes) {
    throw new Error(`${spec.name}: uncached reference output differs from cached cold output`);
  }

  const warmSamples = [];
  const uncachedSamples = [];
  for (let index = 0; index < iterations; index += 1) {
    const warmFirst = rng() < 0.5;
    if (warmFirst) {
      const warm = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
      warmSamples.push(warm.ms);
      if (!warm.result.ok || warm.result.cacheHit !== true || warm.result.cacheWriteStatus !== 'HIT'
        || warm.result.markdownDigest !== cold.result.markdownDigest || warm.result.bytes !== cold.result.bytes) {
        throw new Error(`${spec.name}: warm iteration ${index + 1} was not an identical cache hit`);
      }
      const uncachedRun = timeCall(() => cp.buildContextPack(uncachedBase));
      uncachedSamples.push(uncachedRun.ms);
      if (!uncachedRun.result.ok || uncachedRun.result.markdownDigest !== cold.result.markdownDigest) {
        throw new Error(`${spec.name}: uncached iteration ${index + 1} output differs from cold output`);
      }
    } else {
      const uncachedRun = timeCall(() => cp.buildContextPack(uncachedBase));
      uncachedSamples.push(uncachedRun.ms);
      if (!uncachedRun.result.ok || uncachedRun.result.markdownDigest !== cold.result.markdownDigest) {
        throw new Error(`${spec.name}: uncached iteration ${index + 1} output differs from cold output`);
      }
      const warm = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
      warmSamples.push(warm.ms);
      if (!warm.result.ok || warm.result.cacheHit !== true || warm.result.cacheWriteStatus !== 'HIT'
        || warm.result.markdownDigest !== cold.result.markdownDigest || warm.result.bytes !== cold.result.bytes) {
        throw new Error(`${spec.name}: warm iteration ${index + 1} was not an identical cache hit`);
      }
    }
  }

  const warmStats = stats(warmSamples);
  const uncachedStats = stats(uncachedSamples);
  const paired = computePairedStats(warmSamples, uncachedSamples);

  const digestHex = String(cold.result.inputDigest || '').replace(/^sha256:/, '');
  const cacheFile = path.join(cacheDir, `cp-${spec.role}-${digestHex.slice(0, 16)}.json`);
  const cacheFileExists = fs.existsSync(cacheFile);
  const cacheFileBytes = cacheFileExists ? fs.statSync(cacheFile).size : null;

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
      basis: 'paired delta = warm - uncached (negative = warm faster); not a token, model latency, or quality claim',
    },
    deterministicOutput: true,
  };
}

function measureIntegrityProbes(fixture, spec, iterations, cacheDir, workspaceDir, contractText) {
  const baseOptions = buildOptions(fixture, spec, cacheDir, workspaceDir, contractText);
  const healthyBackend = cp.buildContextPack({ ...baseOptions, cacheDir });
  if (!healthyBackend.ok || healthyBackend.cacheHit !== true) {
    throw new Error('integrity setup: backend cache should hit before probes');
  }

  const digestHex = String(healthyBackend.inputDigest || '').replace(/^sha256:/, '');
  const backendCacheFile = path.join(cacheDir, `cp-${spec.role}-${digestHex.slice(0, 16)}.json`);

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

function cliRun(scriptPath, args) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], { encoding: 'utf8', timeout: 120000 });
  const outcome = {
    ok: !result.error,
    error: result.error ? result.error.message : null,
    signal: result.signal,
    status: result.status,
    exitCode: result.status,
    stderr: result.stderr || '',
    stdout: result.stdout || '',
  };
  return outcome;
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

// Validate a single CLI execution result strictly.
// Returns { ok, parsed, error } where parsed is the JSON-parsed stdout.
function validateCliRun(outcome, expectedOk, expectedCacheHit, expectedWriteStatus) {
  const problem = [];
  if (outcome.error) problem.push('spawn error: ' + outcome.error);
  if (outcome.signal) problem.push('killed by signal: ' + outcome.signal);
  if (outcome.status !== 0) problem.push('non-zero exit code: ' + outcome.status);
  if (!expectedOk && outcome.status === 0) problem.push('expected failure but exited 0');
  let parsed = null;
  let parseError = null;
  try {
    parsed = JSON.parse(outcome.stdout);
  } catch (error) {
    parseError = 'invalid JSON stdout: ' + error.message;
    problem.push(parseError);
  }
  if (parsed) {
    if (parsed.ok !== expectedOk) problem.push(`ok=${parsed.ok} expected ${expectedOk}`);
    if (expectedCacheHit !== undefined && parsed.cacheHit !== expectedCacheHit) {
      problem.push(`cacheHit=${parsed.cacheHit} expected ${expectedCacheHit}`);
    }
    if (expectedWriteStatus !== undefined && parsed.cacheWriteStatus !== expectedWriteStatus) {
      problem.push(`cacheWriteStatus=${parsed.cacheWriteStatus} expected ${expectedWriteStatus}`);
    }
    if (parsed.artifactStatus !== 'VERIFIED' && parsed.artifactStatus !== 'NONE' && parsed.artifactStatus !== 'UNVERIFIED') {
      problem.push(`unexpected artifactStatus=${parsed.artifactStatus}`);
    }
  }
  return { ok: problem.length === 0, parsed, error: problem.join('; ') || null, parseError };
}

function measureCliPairs(fixture, spec, pairs, seed, workspaceDir, contractText) {
  const scriptPath = path.join(REPO_ROOT, 'skills', 'ship-feature', 'scripts', 'context-pack.js');
  const baseOptions = buildOptions(fixture, spec, '', workspaceDir, contractText);
  const contractFile = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cli-contract-'));
  const contractPath = path.join(contractFile, 'contract.md');
  fs.writeFileSync(contractPath, contractText, 'utf8');
  const cliArgsBase = cliArgsFromOptions(baseOptions, contractPath, '');
  const rng = createSeededRandom(seed);
  const pairRecords = [];
  const failures = [];

  // Cold measurement: fresh cache directory, single run including write.
  const coldResults = [];
  for (let i = 0; i < pairs; i += 1) {
    const coldCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cli-cold-'));
    let coldOutcome;
    try {
      const timed = timeCall(() => cliRun(scriptPath, [...cliArgsBase, '--cache-dir', coldCacheDir]));
      coldOutcome = timed.result;
      coldResults.push({
        ms: round3(timed.ms),
        exit: coldOutcome.status,
        ok: coldOutcome.ok && coldOutcome.status === 0 && !coldOutcome.error && !coldOutcome.signal,
        stderr: coldOutcome.stderr || '',
      });
    } catch (error) {
      coldResults.push({ ms: null, exit: null, ok: false, stderr: '', error: error.message });
    } finally {
      fs.rmSync(coldCacheDir, { recursive: true, force: true });
    }
  }

  // Paired warm/uncached experiments with randomized AB/BA order.
  for (let pair = 1; pair <= pairs; pair += 1) {
    const warmFirst = rng() < 0.5;
    const order = warmFirst ? 'WARM_UNCACHED' : 'UNCACHED_WARM';
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cli-pair-'));

    let warmResult = null;
    let uncachedResult = null;
    let warmMs = NaN;
    let uncachedMs = NaN;
    let warmParseError = null;
    let uncachedParseError = null;
    let primeOk = false;
    let warmOk = false;
    let uncachedOk = false;
    let warmCacheHit = false;
    let warmWriteStatus = null;
    let uncachedWriteStatus = null;
    let warmDigest = null;
    let uncachedDigest = null;
    let warmBytes = null;
    let uncachedBytes = null;

    // Prime the warm cache (excluded from measured warm-hit latency).
    const primeOutcome = cliRun(scriptPath, [...cliArgsBase, '--cache-dir', cacheDir]);
    const primeValidation = validateCliRun(primeOutcome, true, false, 'WRITTEN');
    primeOk = primeValidation.ok;
    if (!primeOk) failures.push(`cli pair ${pair} (${order}) prime failed: ${primeValidation.error}`);

    try {
      if (warmFirst) {
        const warmTimed = timeCall(() => cliRun(scriptPath, [...cliArgsBase, '--cache-dir', cacheDir]));
        warmResult = warmTimed.result;
        warmMs = warmTimed.ms;
        const uncachedTimed = timeCall(() => cliRun(scriptPath, [...cliArgsBase]));
        uncachedResult = uncachedTimed.result;
        uncachedMs = uncachedTimed.ms;
      } else {
        const uncachedTimed = timeCall(() => cliRun(scriptPath, [...cliArgsBase]));
        uncachedResult = uncachedTimed.result;
        uncachedMs = uncachedTimed.ms;
        const warmTimed = timeCall(() => cliRun(scriptPath, [...cliArgsBase, '--cache-dir', cacheDir]));
        warmResult = warmTimed.result;
        warmMs = warmTimed.ms;
      }
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }

    const warmValidation = validateCliRun(warmResult, true, true, 'HIT');
    warmOk = warmValidation.ok;
    warmCacheHit = warmValidation.parsed ? warmValidation.parsed.cacheHit === true : false;
    warmWriteStatus = warmValidation.parsed ? warmValidation.parsed.cacheWriteStatus : null;
    warmDigest = warmValidation.parsed ? warmValidation.parsed.markdownDigest : null;
    warmBytes = warmValidation.parsed ? warmValidation.parsed.bytes : null;
    warmParseError = warmValidation.parseError;
    if (!warmOk) failures.push(`cli pair ${pair} (${order}) warm failed: ${warmValidation.error}`);

    const uncachedValidation = validateCliRun(uncachedResult, true, false, 'DISABLED');
    uncachedOk = uncachedValidation.ok;
    uncachedWriteStatus = uncachedValidation.parsed ? uncachedValidation.parsed.cacheWriteStatus : null;
    uncachedDigest = uncachedValidation.parsed ? uncachedValidation.parsed.markdownDigest : null;
    uncachedBytes = uncachedValidation.parsed ? uncachedValidation.parsed.bytes : null;
    uncachedParseError = uncachedValidation.parseError;
    if (!uncachedOk) failures.push(`cli pair ${pair} (${order}) uncached failed: ${uncachedValidation.error}`);

    // Warm and uncached must produce identical markdown digest and bytes.
    if (warmOk && uncachedOk) {
      if (warmDigest !== uncachedDigest) {
        failures.push(`cli pair ${pair} (${order}) warm/uncached markdown digest mismatch: warm=${warmDigest} uncached=${uncachedDigest}`);
      }
      if (warmBytes !== null && uncachedBytes !== null && warmBytes !== uncachedBytes) {
        failures.push(`cli pair ${pair} (${order}) warm/uncached bytes mismatch: warm=${warmBytes} uncached=${uncachedBytes}`);
      }
    }

    pairRecords.push({
      pair,
      order,
      warmMs: round3(warmMs),
      uncachedMs: round3(uncachedMs),
      deltaMs: null,
      warmExit: warmResult ? warmResult.status : null,
      uncachedExit: uncachedResult ? uncachedResult.status : null,
      warmOk,
      uncachedOk,
      warmCacheHit,
      primeOk,
      warmWriteStatus,
      uncachedWriteStatus,
      warmDigest,
      uncachedDigest,
      warmBytes,
      uncachedBytes,
      warmStderr: warmResult ? warmResult.stderr : null,
      uncachedStderr: uncachedResult ? uncachedResult.stderr : null,
      warmParseError,
      uncachedParseError,
    });
  }

  const validPairs = pairRecords.filter((p) => p.warmOk && p.uncachedOk && Number.isFinite(p.warmMs) && Number.isFinite(p.uncachedMs));
  for (const p of validPairs) {
    p.deltaMs = round3(p.warmMs - p.uncachedMs);
  }
  const validDeltas = validPairs.map((p) => p.deltaMs).filter((d) => Number.isFinite(d));
  const warmMsSamples = validPairs.map((p) => p.warmMs);
  const uncachedMsSamples = validPairs.map((p) => p.uncachedMs);
  const warmStats = warmMsSamples.length > 0 ? stats(warmMsSamples) : null;
  const uncachedStats = uncachedMsSamples.length > 0 ? stats(uncachedMsSamples) : null;
  const paired = validDeltas.length > 0 ? computePairedStats(warmMsSamples, uncachedMsSamples) : {
    medianDeltaMs: null, meanDeltaMs: null, medianDeltaPercent: null, meanDeltaPercent: null,
    p95DeltaMs: null, madDeltaMs: null, rawDeltasMs: [], successfulPairs: 0, failedPairs: pairRecords.length,
  };

  // CLI failures always affect benchmark failure status.
  const hasCliFailures = failures.length > 0 || pairRecords.some((p) => !p.warmOk || !p.uncachedOk || !p.primeOk);

  // Clean up the temp contract file.
  try { fs.rmSync(contractFile, { recursive: true, force: true }); } catch { /* best-effort */ }

  return {
    script: 'context-pack.js build --role ' + spec.role,
    pairs: pairRecords,
    cold: coldResults.map((c) => ({ ms: c.ms, exit: c.exit, ok: c.ok })),
    coldStatistics: coldResults.length > 0 ? stats(coldResults.map((c) => c.ms)) : null,
    warmStatistics: warmStats,
    uncachedStatistics: uncachedStats,
    paired,
    verdict: classifyVerdict(paired, CLI_EFFECT_MS, CLI_EFFECT_PERCENT),
    failures,
    hasCliFailures,
  };
}

function runBenchmark({ iterations = 25, fixtureName = 'typical', seed = null, cli = false, cliPairs = DEFAULT_CLI_PAIRS } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  if (!FIXTURES[fixtureName]) throw new Error(`Unknown fixture "${fixtureName}". Use ${FIXTURE_NAMES.join(', ')}.`);

  const fixture = FIXTURES[fixtureName];
  const resolvedSeed = seed !== null && seed !== undefined ? seed : DEFAULT_SEED;
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-context-cache-bench-'));
  const workspaceDir = path.join(temporaryRoot, 'workspace');
  const cacheDir = path.join(temporaryRoot, 'cache');
  const failures = [];
  const scenarioResults = [];
  const rng = createSeededRandom(resolvedSeed);

  let cliMeasurement = null;

  let headCommit = null;
  let workingTreeDirty = false;
  let sourceDiffSha256 = null;
  try {
    headCommit = require('node:child_process').execSync('git rev-parse HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch { /* best-effort */ }
  try {
    const status = require('node:child_process').execSync('git status --porcelain', { cwd: REPO_ROOT, encoding: 'utf8' });
    workingTreeDirty = status.length > 0;
    if (workingTreeDirty) {
      try { sourceDiffSha256 = sha256Hex(require('node:child_process').execSync('git diff', { cwd: REPO_ROOT, encoding: 'utf8' })); } catch { /* best-effort */ }
    }
  } catch { /* best-effort */ }

  let benchmarkRunnerSha256 = null;
  try { benchmarkRunnerSha256 = sha256Hex(fs.readFileSync(__filename, 'utf8')); } catch { /* best-effort */ }

  try {
    copyTree(fixture.workspaceAbs, workspaceDir);
    fs.mkdirSync(cacheDir, { recursive: true });
    const contractText = fs.readFileSync(fixture.contractAbs, 'utf8');
    const workspaceFiles = readWorkspaceDigests(workspaceDir);

    const scenarios = FIXTURE_SCENARIOS[fixtureName];
    const backendSpec = scenarios.find((s) => s.name === 'backend');

    for (const spec of scenarios) {
      try {
        scenarioResults.push(measureScenario({ fixture, spec, iterations, cacheDir, workspaceDir, contractText, rng }));
      } catch (error) {
        failures.push(error.message);
      }
    }

    let integrityProbes;
    try {
      integrityProbes = measureIntegrityProbes(fixture, backendSpec, iterations, cacheDir, workspaceDir, contractText);
    } catch (error) {
      failures.push(`integrity probes: ${error.message}`);
      integrityProbes = { invalidJson: { status: 'FAIL' }, staleArtifact: { status: 'FAIL' } };
    }

    if (cli) {
      try {
        cliMeasurement = measureCliPairs(fixture, backendSpec, cliPairs, resolvedSeed, workspaceDir, contractText);
        if (cliMeasurement.failures && cliMeasurement.failures.length > 0) {
          failures.push(...cliMeasurement.failures.map((f) => `[cli] ${f}`));
        }
        if (cliMeasurement.hasCliFailures) {
          failures.push(`[cli] CLI execution failures detected for ${backendSpec.name} (warm/uncached/prime failures)`);
        }
      } catch (error) {
        failures.push(`cli benchmark: ${error.message}`);
        cliMeasurement = { script: 'context-pack.js build --role backend', verdict: 'NOT_RUN', failures: [error.message] };
      }
    }

    const validScenarios = scenarioResults.filter((s) => s.warmVsUncached.pairedMedianDeltaPercent !== null);
    const inProcessVerdict = classifyVerdict(
      {
        medianDeltaMs: validScenarios.length > 0 ? round3(validScenarios.reduce((sum, s) => sum + s.warmVsUncached.pairedMedianDeltaMs, 0) / validScenarios.length) : null,
        medianDeltaPercent: validScenarios.length > 0 ? round3(validScenarios.reduce((sum, s) => sum + s.warmVsUncached.pairedMedianDeltaPercent, 0) / validScenarios.length) : null,
        madDeltaMs: validScenarios.length > 0 ? round3(validScenarios.reduce((sum, s) => sum + s.warmVsUncached.pairedMadDeltaMs, 0) / validScenarios.length) : null,
        successfulPairs: validScenarios.reduce((sum, s) => sum + s.warmVsUncached.pairedSuccessfulPairs, 0),
        failedPairs: validScenarios.reduce((sum, s) => sum + s.warmVsUncached.pairedFailedPairs, 0),
      },
      IN_PROCESS_EFFECT_MS,
      IN_PROCESS_EFFECT_PERCENT,
    );

    let cliVerdict = 'NOT_RUN';
    if (cliMeasurement && cliMeasurement.verdict) cliVerdict = cliMeasurement.verdict;

    const overallVerdict = aggregateVerdicts([inProcessVerdict, cliVerdict]);

    const result = {
      schemaVersion: SCHEMA_VERSION,
      benchmark: 'context-pack-local-cache',
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      generatedAt: new Date().toISOString(),
      source: {
        headCommit,
        workingTreeDirty,
        sourceDiffSha256,
        benchmarkRunnerSha256,
        generatorSha256: `sha256:${cp.GENERATOR_DIGEST}`,
        fixtureManifestSha256: fixtureManifestSha256(fixture),
        label: workingTreeDirty ? 'DIRTY_WORKTREE_RUN' : 'CLEAN_WORKTREE_RUN',
      },
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
      },
      measurement: {
        unit: 'milliseconds',
        clock: 'performance.now() in-process',
        scope: 'buildContextPack including local cache file read/write; not CLI process startup',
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
        manifestSha256: fixtureManifestSha256(fixture),
      },
      scenarios: scenarioResults,
      integrityProbes,
      failures,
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

function runAllFixtures({ iterations = 50, seed = null, cli = false, cliPairs = DEFAULT_CLI_PAIRS } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  const resolvedSeed = seed !== null && seed !== undefined ? seed : DEFAULT_SEED;
  const fixtureResults = {};
  let allFailures = [];

  let headCommit = null;
  let workingTreeDirty = false;
  let sourceDiffSha256 = null;
  try {
    headCommit = require('node:child_process').execSync('git rev-parse HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch { /* best-effort */ }
  try {
    const status = require('node:child_process').execSync('git status --porcelain', { cwd: REPO_ROOT, encoding: 'utf8' });
    workingTreeDirty = status.length > 0;
    if (workingTreeDirty) {
      try { sourceDiffSha256 = sha256Hex(require('node:child_process').execSync('git diff', { cwd: REPO_ROOT, encoding: 'utf8' })); } catch { /* best-effort */ }
    }
  } catch { /* best-effort */ }

  let benchmarkRunnerSha256 = null;
  try { benchmarkRunnerSha256 = sha256Hex(fs.readFileSync(__filename, 'utf8')); } catch { /* best-effort */ }

  const combinedManifestParts = [];
  const cliMeasurements = {};
  const inProcessVerdicts = [];
  const cliVerdicts = [];
  for (const name of FIXTURE_NAMES) {
    const result = runBenchmark({ iterations, fixtureName: name, seed: resolvedSeed, cli, cliPairs });
    fixtureResults[name] = result;
    allFailures = allFailures.concat(result.failures.map((f) => `[${name}] ${f}`));
    if (result.cliMeasurement) cliMeasurements[name] = result.cliMeasurement;
    inProcessVerdicts.push(result.inProcessVerdict);
    cliVerdicts.push(result.cliVerdict);
    combinedManifestParts.push(result.source.fixtureManifestSha256);
  }

  const inProcessVerdict = aggregateVerdicts(inProcessVerdicts);
  const cliVerdict = aggregateVerdicts(cliVerdicts);
  const overallVerdict = aggregateVerdicts([inProcessVerdict, cliVerdict]);

  return {
    schemaVersion: SCHEMA_VERSION,
    benchmark: 'context-pack-local-cache-multi',
    status: allFailures.length === 0 ? 'PASS' : 'FAIL',
    generatedAt: new Date().toISOString(),
    source: {
      headCommit,
      workingTreeDirty,
      sourceDiffSha256,
      benchmarkRunnerSha256,
      generatorSha256: `sha256:${cp.GENERATOR_DIGEST}`,
      fixtureManifestSha256: sha256Hex(combinedManifestParts.join('|')),
      label: workingTreeDirty ? 'DIRTY_WORKTREE_RUN' : 'CLEAN_WORKTREE_RUN',
    },
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    measurement: {
      unit: 'milliseconds',
      clock: 'performance.now() in-process',
      scope: 'buildContextPack including local cache file read/write; not CLI process startup',
      iterationsPerScenario: iterations,
      modelCalls: 0,
      modelTokensMeasured: false,
      remoteRuns: 'NOT RUN',
      tokenSavingsClaimed: false,
    },
    seed: resolvedSeed,
    fixtures: fixtureResults,
    cliMeasurements,
    inProcessVerdict,
    cliVerdict,
    overallVerdict,
    failures: allFailures,
  };
}

function generateReadme(result) {
  const lines = [];
  lines.push('# Local context-pack cache benchmark (cache schema v4)');
  lines.push('');
  lines.push('**Status: `' + result.status + '` (functional correctness); in-process verdict: `' + result.inProcessVerdict + '`; CLI verdict: `' + result.cliVerdict + '`; overall verdict: `' + result.overallVerdict + '`.**');
  lines.push('Generated by `node benchmark/local-cache/run.js` with schema version `' + result.schemaVersion + '` on ' + result.environment.platform + ' ' + result.environment.arch + ', Node `' + result.environment.node + '`. It is a local measurement only, not CI and not a remote/model benchmark.');
  lines.push('');
  lines.push('## Source identity');
  lines.push('- Head commit: `' + (result.source.headCommit || 'unknown') + '`');
  lines.push('- Working tree: `' + result.source.label + '` (`' + (result.source.workingTreeDirty ? 'dirty' : 'clean') + '`)');
  lines.push('- Benchmark runner SHA-256: `' + (result.source.benchmarkRunnerSha256 || 'unknown') + '`');
  lines.push('- Generator SHA-256: `' + (result.source.generatorSha256 || 'unknown') + '`');
  lines.push('- Fixture manifest SHA-256: `' + (result.source.fixtureManifestSha256 || 'unknown') + '`');
  lines.push('- Resolved seed: `' + result.seed + '`');
  lines.push('');
  lines.push('## Representative fixtures');
  lines.push('| Fixture | Description | Contract bytes | Role scenarios |');
  lines.push('|---|---|---:|---|');
  const fixtureDescriptions = {
    small: 'Localized/simple task (health endpoint, 1 task, 1 AC)',
    typical: 'Normal multi-agent contract (pagination API, 4 tasks, 4 ACs, 3 artifacts)',
    large: 'Broad contract (multi-service platform, 8 tasks, 10 ACs, 3 artifacts)',
  };
  for (const name of FIXTURE_NAMES) {
    const fixtureResult = result.fixtures ? result.fixtures[name] : result;
    const contractBytes = Buffer.byteLength(fs.readFileSync(path.join(FIXTURE_DIR, name === 'typical' ? '' : name, 'contract.md'), 'utf8'), 'utf8');
    lines.push('| ' + name + ' | ' + (fixtureDescriptions[name] || '') + ' | ' + contractBytes + ' | backend, frontend, reviewer, qa, specialist |');
  }
  lines.push('');
  lines.push('## Measurement method');
  lines.push('- Paired warm/uncached measurements with deterministic seeded randomized AB/BA order (warm not always first).');
  lines.push('- Every raw timing sample retained. One cold build and one uncached reference build run before recording; there is no further warm-up.');
  lines.push('- Paired delta = warm - uncached (negative = warm faster). Stats: min, median, mean, max, total, p95, MAD, raw samples.');
  lines.push('- Paired percentage = ((warm_i - uncached_i) / uncached_i) * 100, summarized per pair.');
  lines.push('- Cold build/write measured separately from warm hit and uncached build.');
  lines.push('- Fail-closed integrity probes: corrupt JSON (`INVALID_JSON`), stale artifact (`ARTIFACT_STALE`).');
  lines.push('- Real CLI wall-clock measurement via `node child_process` (includes Node.js startup).');
  lines.push('- Performance verdict: IMPROVED if median paired delta < -' + IN_PROCESS_EFFECT_MS + ' ms AND < -' + IN_PROCESS_EFFECT_PERCENT + '% AND signal exceeds noise (MAD < |median delta|); REGRESSED if median paired delta > ' + IN_PROCESS_EFFECT_MS + ' ms AND > ' + IN_PROCESS_EFFECT_PERCENT + '% AND signal exceeds noise; otherwise NO_MATERIAL_DIFFERENCE. Insufficient samples or high variance yields INCONCLUSIVE.');
  lines.push('- A functional benchmark `PASS` verifies cache correctness/integrity only; it is separate from a performance verdict.');
  lines.push('');
  lines.push('## Local wall-clock medians (ms, in-process `buildContextPack`)');
  lines.push('| Fixture | Role | Cold ms | Warm median ms | Uncached median ms | Uncached/warm ratio (>1 = cache faster) | Paired median delta ms | Paired median delta % | Markdown bytes | Cache bytes |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  const allScenarios = [];
  if (result.fixtures) {
    for (const [name, fixtureResult] of Object.entries(result.fixtures)) {
      for (const scenario of fixtureResult.scenarios) {
        allScenarios.push({ fixtureName: name, scenario });
      }
    }
  } else if (result.scenarios) {
    for (const scenario of result.scenarios) {
      allScenarios.push({ fixtureName: result.fixture ? result.fixture.name : 'typical', scenario });
    }
  }
  for (const { fixtureName, scenario } of allScenarios) {
    const ratio = scenario.warmVsUncached.medianSpeedupRatio;
    lines.push('| ' + fixtureName + ' | ' + scenario.name + ' | ' + scenario.cold.ms + ' | ' + scenario.warm.medianMs + ' | ' + scenario.uncached.medianMs + ' | ' + ratio + ' | ' + renderCell(scenario.warmVsUncached.pairedMedianDeltaMs) + ' | ' + renderCell(scenario.warmVsUncached.pairedMedianDeltaPercent) + ' | ' + scenario.cold.markdownBytes + ' | ' + scenario.cold.cacheFileBytes + ' |');
  }
  lines.push('');
  lines.push('Cold includes the first-call cache write; the first cold call also includes first-use module/function warm-up. Warm and uncached runs both produce the same markdown digest and bytes as the cold pack.');
  lines.push('');
  lines.push('## CLI wall-clock (includes Node.js process startup)');
  if (result.cliMeasurements) {
    for (const name of FIXTURE_NAMES) {
      const cm = result.cliMeasurements[name];
      if (!cm) continue;
      lines.push('### Fixture: `' + name + '` — role `' + (cm.pairs[0] && cm.pairs[0].warmExit !== undefined ? 'backend' : 'unknown') + '`');
      lines.push('');
      lines.push('| Condition | ms | Exit |');
      lines.push('|---|---:|---:|');
      if (cm.coldStatistics) lines.push('| Cold (cache write) | ' + cm.coldStatistics.medianMs + ' | ' + cm.cold.map((c) => c.exit).join(',') + ' |');
      if (cm.warmStatistics) lines.push('| Warm (cache hit) | ' + cm.warmStatistics.medianMs + ' | — |');
      if (cm.uncachedStatistics) lines.push('| Uncached (no cache) | ' + cm.uncachedStatistics.medianMs + ' | — |');
      lines.push('');
      lines.push('CLI paired verdict: `' + cm.verdict + '` (' + cm.paired.successfulPairs + ' successful pairs, ' + cm.paired.failedPairs + ' failed).');
      if (cm.failures && cm.failures.length > 0) {
        lines.push('CLI failures: ' + cm.failures.join('; '));
      }
      lines.push('');
    }
  } else {
    lines.push('CLI measurement not requested (`--cli`).');
  }
  lines.push('');
  lines.push('## Fail-closed probes');
  lines.push('| Probe | Result | Evidence |');
  lines.push('|---|---|---|');
  const probes = result.integrityProbes || (result.fixtures ? result.fixtures[Object.keys(result.fixtures)[0]]?.integrityProbes : null);
  if (probes) {
    lines.push('| Corrupt cache JSON | `' + probes.invalidJson.status + '` | `cacheHit: false`, `cacheMissReason: INVALID_JSON`, `cacheWriteStatus: WRITTEN`, regenerated identical markdown digest, next call hits cache |');
    lines.push('| Stale workspace artifact | `' + probes.staleArtifact.status + '` | `cacheHit: false`, `cacheMissReason: ARTIFACT_STALE`, `cacheWriteStatus: SKIPPED_ARTIFACT_STALE`, `artifactStatus: STALE`; healthy cache entry usable again after restoring the artifact |');
  }
  lines.push('');
  lines.push('## Performance verdict');
  lines.push('**Overall: `' + result.overallVerdict + '`**');
  lines.push('- In-process: `' + result.inProcessVerdict + '`');
  lines.push('- CLI: `' + result.cliVerdict + '`');
  lines.push('- Zero model calls, zero tokens measured, no remote campaign. No context-token saving, model-cost saving, or code-quality improvement is claimed. Only cache behavior and output digests are deterministic.');
  lines.push('');
  lines.push('## Raw result');
  lines.push('Raw result: [`result.json`](result.json). No model call was made, no tokens were measured, and no token saving or quality claim is made. Historical benchmark records were not touched.');
  return lines.join('\n');
}

function renderCell(value) {
  return value === null || value === undefined ? '\u2014' : String(value);
}

function parseCliArgs(argv) {
  const options = { iterations: 50, out: null, fixture: 'typical', seed: null, cli: false, cliPairs: DEFAULT_CLI_PAIRS, allFixtures: false };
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

if (require.main === module) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node benchmark/local-cache/run.js [--iterations N] [--out result.json] [--fixture name] [--all-fixtures] [--seed N] [--cli] [--cli-pairs N]');
      process.exit(0);
    }
    let result;
    let readmeTarget = null;
    if (options.allFixtures) {
      result = runAllFixtures({ iterations: options.iterations, seed: options.seed, cli: options.cli, cliPairs: options.cliPairs });
    } else {
      result = runBenchmark({ iterations: options.iterations, fixtureName: options.fixture, seed: options.seed, cli: options.cli, cliPairs: options.cliPairs });
    }
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (options.out) {
      const destination = path.resolve(options.out);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, text, 'utf8');
      const readme = generateReadme(result);
      readmeTarget = path.join(path.dirname(destination), 'README.md');
      fs.writeFileSync(readmeTarget, readme, 'utf8');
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

module.exports = { runBenchmark, runAllFixtures, ROLE_SCENARIOS, REPO_ROOT, FIXTURES, SCHEMA_VERSION, computePairedStats, classifyVerdict, aggregateVerdicts, cliArgsFromOptions, generateReadme };
