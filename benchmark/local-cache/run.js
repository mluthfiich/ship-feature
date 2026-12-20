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

// Role scenarios tailored per fixture so tasks/focus/artifacts match each contract.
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
  let state = seed !== undefined && seed !== null ? (seed >>> 0) : (Date.now() >>> 0);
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

function measureScenario({ fixture, spec, iterations, cacheDir, workspaceDir, contractText, rng }) {
  const baseOptions = buildOptions(fixture, spec, cacheDir, workspaceDir, contractText);
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };

  const cold = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
  check(cold.result.ok === true, `${spec.name}: cold build failed: ${cold.result.error || ''}`);
  check(cold.result.cacheHit === false, `${spec.name}: cold build unexpectedly hit cache`);
  check(cold.result.cacheWriteStatus === 'WRITTEN', `${spec.name}: cold build did not write cache (${cold.result.cacheWriteStatus})`);
  check(cold.result.artifactStatus === 'VERIFIED', `${spec.name}: verified artifacts expected, got ${cold.result.artifactStatus}`);

  const uncachedBase = buildOptions(fixture, spec, '', workspaceDir, contractText);
  const uncachedReference = cp.buildContextPack(uncachedBase);
  check(uncachedReference.ok === true && uncachedReference.markdownDigest === cold.result.markdownDigest && uncachedReference.bytes === cold.result.bytes,
    `${spec.name}: uncached reference output differs from cached cold output`);

  const warmSamples = [];
  const uncachedSamples = [];
  for (let index = 0; index < iterations; index += 1) {
    const warmFirst = rng() < 0.5;
    if (warmFirst) {
      const warm = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
      warmSamples.push(warm.ms);
      check(warm.result.ok === true && warm.result.cacheHit === true
        && warm.result.cacheWriteStatus === 'HIT'
        && warm.result.markdownDigest === cold.result.markdownDigest
        && warm.result.bytes === cold.result.bytes,
        `${spec.name}: warm iteration ${index + 1} was not an identical cache hit`);
      const uncachedRun = timeCall(() => cp.buildContextPack(uncachedBase));
      uncachedSamples.push(uncachedRun.ms);
      check(uncachedRun.result.ok === true && uncachedRun.result.markdownDigest === cold.result.markdownDigest,
        `${spec.name}: uncached iteration ${index + 1} output differs from cold output`);
    } else {
      const uncachedRun = timeCall(() => cp.buildContextPack(uncachedBase));
      uncachedSamples.push(uncachedRun.ms);
      check(uncachedRun.result.ok === true && uncachedRun.result.markdownDigest === cold.result.markdownDigest,
        `${spec.name}: uncached iteration ${index + 1} output differs from cold output`);
      const warm = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
      warmSamples.push(warm.ms);
      check(warm.result.ok === true && warm.result.cacheHit === true
        && warm.result.cacheWriteStatus === 'HIT'
        && warm.result.markdownDigest === cold.result.markdownDigest
        && warm.result.bytes === cold.result.bytes,
        `${spec.name}: warm iteration ${index + 1} was not an identical cache hit`);
    }
  }

  const warmStats = stats(warmSamples);
  const uncachedStats = stats(uncachedSamples);
  const warmMedian = warmStats.medianMs;
  const uncachedMedian = uncachedStats.medianMs;

  // Paired absolute/percentage difference (warm - uncached).
  const pairedDiffs = warmSamples.map((w, i) => w - uncachedSamples[i]);
  const pairedAbsDiff = round3(pairedDiffs.reduce((sum, d) => sum + d, 0) / pairedDiffs.length);
  const pairedPctDiff = uncachedMedian > 0 ? round3(((uncachedMedian - warmMedian) / uncachedMedian) * 100) : null;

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
      medianSpeedup: warmMedian > 0 ? round3(uncachedMedian / warmMedian) : null,
      pairedAbsDiffMs: pairedAbsDiff,
      pairedPctDiffPercent: pairedPctDiff,
      basis: 'ratio and paired difference of median local wall-clock ms in-process; not a token, model latency, or quality claim',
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

  // Invalid JSON probe.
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

  // Stale artifact probe.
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

function runBenchmark({ iterations = 25, fixtureName = 'typical', seed = null, cli = false } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  if (!FIXTURES[fixtureName]) throw new Error(`Unknown fixture "${fixtureName}". Use ${FIXTURE_NAMES.join(', ')}.`);

  const fixture = FIXTURES[fixtureName];
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-context-cache-bench-'));
  const workspaceDir = path.join(temporaryRoot, 'workspace');
  const cacheDir = path.join(temporaryRoot, 'cache');
  const failures = [];
  const scenarioResults = [];
  const rng = createSeededRandom(seed);

  let cliMeasurement = null;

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

    // Fail-closed cache probes on the backend scenario, within the same fixture.
    let integrityProbes;
    try {
      integrityProbes = measureIntegrityProbes(fixture, backendSpec, iterations, cacheDir, workspaceDir, contractText);
    } catch (error) {
      failures.push(`integrity probes: ${error.message}`);
      integrityProbes = { invalidJson: { status: 'FAIL' }, staleArtifact: { status: 'FAIL' } };
    }

    // Optional CLI wall-clock measurement.
    if (cli) {
      const scriptPath = path.join(REPO_ROOT, 'skills', 'ship-feature', 'scripts', 'context-pack.js');
      const cliArgs = ['build', '--role', 'backend', '--contract', fixture.contractAbs];
      const cliCold = timeCall(() => spawnSync(process.execPath, [scriptPath, ...cliArgs, '--cache-dir', cacheDir], { encoding: 'utf8' }));
      const cliWarm = timeCall(() => spawnSync(process.execPath, [scriptPath, ...cliArgs, '--cache-dir', cacheDir], { encoding: 'utf8' }));
      const cliUncached = timeCall(() => spawnSync(process.execPath, [scriptPath, ...cliArgs], { encoding: 'utf8' }));
      cliMeasurement = {
        script: 'context-pack.js build --role backend',
        coldMs: round3(cliCold.ms),
        warmMs: round3(cliWarm.ms),
        uncachedMs: round3(cliUncached.ms),
        coldExit: cliCold.result.status,
        warmExit: cliWarm.result.status,
        uncachedExit: cliUncached.result.status,
      };
    }

    // Performance verdict: IMPROVED if warm median is >=5% faster AND >=1ms faster than uncached.
    let performanceVerdict = 'NOT_RUN';
    const validScenarios = scenarioResults.filter((s) => s.warmVsUncached.pairedPctDiffPercent !== null);
    if (validScenarios.length > 0) {
      const allImproved = validScenarios.every((s) => s.warmVsUncached.pairedPctDiffPercent >= 5 && s.warmVsUncached.pairedAbsDiffMs >= 1);
      const allRegressed = validScenarios.every((s) => s.warmVsUncached.pairedPctDiffPercent <= -5 && s.warmVsUncached.pairedAbsDiffMs <= -1);
      if (allImproved) performanceVerdict = 'IMPROVED';
      else if (allRegressed) performanceVerdict = 'REGRESSED';
      else performanceVerdict = 'NO_MATERIAL_DIFFERENCE';
    }

    const result = {
      schemaVersion: 1,
      benchmark: 'context-pack-local-cache',
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      generatedAt: new Date().toISOString(),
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
      fixture: {
        name: fixtureName,
        contract: fixture.contractRel,
        contractSha256: sha256Hex(contractText),
        artifactWorkspaceFiles: workspaceFiles,
        generatorVersion: cp.GENERATOR_VERSION,
        generatorDigest: `sha256:${cp.GENERATOR_DIGEST}`,
        cacheSchemaVersion: cp.CACHE_SCHEMA_VERSION,
      },
      scenarios: scenarioResults,
      integrityProbes,
      failures,
      seed: seed !== null ? seed : null,
      performanceVerdict,
    };
    if (cli) result.cliMeasurement = cliMeasurement;
    return result;
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function runAllFixtures({ iterations = 50, seed = null, cli = false } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  const fixtureResults = {};
  let allFailures = [];
  let cliMeasurement = null;
  let overallVerdict = 'NOT_RUN';

  for (const name of FIXTURE_NAMES) {
    const result = runBenchmark({ iterations, fixtureName: name, seed, cli });
    fixtureResults[name] = result;
    allFailures = allFailures.concat(result.failures.map((f) => `[${name}] ${f}`));
    if (result.cliMeasurement) cliMeasurement = result.cliMeasurement;
  }

  const verdicts = Object.values(fixtureResults).map((r) => r.performanceVerdict);
  const improved = verdicts.filter((v) => v === 'IMPROVED').length;
  const regressed = verdicts.filter((v) => v === 'REGRESSED').length;
  if (verdicts.length > 0) {
    if (improved === verdicts.length) overallVerdict = 'IMPROVED';
    else if (regressed === verdicts.length) overallVerdict = 'REGRESSED';
    else if (improved > 0 || regressed > 0) overallVerdict = 'INCONCLUSIVE';
    else overallVerdict = 'NO_MATERIAL_DIFFERENCE';
  }

  return {
    schemaVersion: 1,
    benchmark: 'context-pack-local-cache-multi',
    status: allFailures.length === 0 ? 'PASS' : 'FAIL',
    generatedAt: new Date().toISOString(),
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
    seed: seed !== null ? seed : null,
    fixtures: fixtureResults,
    cliMeasurement,
    performanceVerdict: overallVerdict,
    failures: allFailures,
  };
}

function parseCliArgs(argv) {
  const options = { iterations: 50, out: null, fixture: 'typical', seed: null, cli: false };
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
  return options;
}

if (require.main === module) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node benchmark/local-cache/run.js [--iterations N] [--out result.json] [--fixture name] [--all-fixtures] [--seed N] [--cli]');
      process.exit(0);
    }
    let result;
    if (options.allFixtures) {
      result = runAllFixtures({ iterations: options.iterations, seed: options.seed, cli: options.cli });
    } else {
      result = runBenchmark({ iterations: options.iterations, fixtureName: options.fixture, seed: options.seed, cli: options.cli });
    }
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (options.out) {
      const destination = path.resolve(options.out);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, text, 'utf8');
      console.log(`Wrote ${path.relative(process.cwd(), destination) || destination} (status ${result.status}, verdict ${result.performanceVerdict})`);
    } else {
      process.stdout.write(text);
    }
    process.exitCode = result.status === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { runBenchmark, runAllFixtures, ROLE_SCENARIOS, REPO_ROOT, FIXTURES };
