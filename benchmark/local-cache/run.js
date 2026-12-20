#!/usr/bin/env node
// Deterministic local benchmark for the context-pack cache (v4).
// It measures local wall-clock time for cold cache writes and warm cache hits
// using a fixed contract/workspace fixture, and verifies fail-closed cache
// integrity probes (corrupt JSON and stale reusable artifacts).
// It makes no model calls, measures no model tokens, and claims no token saving.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const cp = require('../../skills/ship-feature/scripts/context-pack.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const FIXTURE_DIR = path.join(__dirname, 'fixture');
const CONTRACT_REL = 'benchmark/local-cache/fixture/contract.md';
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
  return {
    iterations: sorted.length,
    minMs: round3(sorted[0]),
    medianMs: round3(median),
    meanMs: round3(total / sorted.length),
    maxMs: round3(sorted[sorted.length - 1]),
    totalMs: round3(total),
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

function runBenchmark({ iterations = 25 } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('iterations must be a positive integer');
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-context-cache-bench-'));
  const workspaceDir = path.join(temporaryRoot, 'workspace');
  const cacheDir = path.join(temporaryRoot, 'cache');
  const failures = [];
  const scenarioResults = [];
  const bases = new Map();

  const check = (condition, message) => {
    if (!condition) failures.push(message);
  };

  try {
    copyTree(path.join(FIXTURE_DIR, 'workspace'), workspaceDir);
    fs.mkdirSync(cacheDir, { recursive: true });
    const contractText = fs.readFileSync(path.join(FIXTURE_DIR, 'contract.md'), 'utf8');
    const workspaceFiles = readWorkspaceDigests(workspaceDir);

    for (const spec of ROLE_SCENARIOS) {
      const baseOptions = {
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
      };
      bases.set(spec.name, baseOptions);

      const cold = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
      check(cold.result.ok === true, `${spec.name}: cold build failed: ${cold.result.error || ''}`);
      check(cold.result.cacheHit === false, `${spec.name}: cold build unexpectedly hit cache`);
      check(cold.result.cacheWriteStatus === 'WRITTEN', `${spec.name}: cold build did not write cache (${cold.result.cacheWriteStatus})`);
      check(cold.result.artifactStatus === 'VERIFIED', `${spec.name}: verified artifacts expected, got ${cold.result.artifactStatus}`);

      const uncached = cp.buildContextPack({ ...baseOptions });
      check(uncached.ok === true && uncached.markdownDigest === cold.result.markdownDigest && uncached.bytes === cold.result.bytes,
        `${spec.name}: uncached output differs from cached cold output`);

      const samples = [];
      const uncachedSamples = [];
      for (let index = 0; index < iterations; index += 1) {
        const warm = timeCall(() => cp.buildContextPack({ ...baseOptions, cacheDir }));
        samples.push(warm.ms);
        if (!warm.result.ok || warm.result.cacheHit !== true
          || warm.result.cacheWriteStatus !== 'HIT'
          || warm.result.markdownDigest !== cold.result.markdownDigest
          || warm.result.bytes !== cold.result.bytes) {
          failures.push(`${spec.name}: warm iteration ${index + 1} was not an identical cache hit`);
        }
        const uncachedRun = timeCall(() => cp.buildContextPack({ ...baseOptions }));
        uncachedSamples.push(uncachedRun.ms);
        if (!uncachedRun.result.ok || uncachedRun.result.markdownDigest !== cold.result.markdownDigest) {
          failures.push(`${spec.name}: uncached iteration ${index + 1} output differs from cold output`);
        }
      }
      const warmStats = stats(samples);
      const uncachedStats = stats(uncachedSamples);

      const digestHex = String(cold.result.inputDigest || '').replace(/^sha256:/, '');
      const cacheFile = path.join(cacheDir, `cp-${spec.role}-${digestHex.slice(0, 16)}.json`);
      const cacheFileExists = fs.existsSync(cacheFile);
      check(cacheFileExists, `${spec.name}: expected cache file ${path.basename(cacheFile)} not found`);
      const cacheFileBytes = cacheFileExists ? fs.statSync(cacheFile).size : null;

      scenarioResults.push({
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
          medianSpeedup: warmStats.medianMs > 0 ? round3(uncachedStats.medianMs / warmStats.medianMs) : null,
          basis: 'ratio of median local wall-clock ms in-process; not a token, model latency, or quality claim',
        },
        deterministicOutput: true,
      });
    }

    // Fail-closed cache probes: a corrupted entry must be reported as a miss and
    // regenerated, and a stale artifact must force a fresh pack without writing.
    const backendBase = bases.get('backend');
    const backendCacheFile = path.join(cacheDir, 'cp-backend-'
      + `${String(scenarioResults.find((scenario) => scenario.name === 'backend').cold.inputDigest).replace(/^sha256:/, '').slice(0, 16)}.json`);
    let invalidJsonProbe;
    let staleArtifactProbe;

    const healthyBackend = cp.buildContextPack({ ...backendBase, cacheDir });
    check(healthyBackend.ok === true && healthyBackend.cacheHit === true, 'integrity setup: backend cache should hit before probes');
    fs.writeFileSync(backendCacheFile, '{not valid json', 'utf8');
    const repaired = cp.buildContextPack({ ...backendBase, cacheDir });
    const repairedAgain = cp.buildContextPack({ ...backendBase, cacheDir });
    invalidJsonProbe = {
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
    check(invalidJsonProbe.status === 'PASS', 'invalid JSON cache entry was not repaired fail-closed');

    const researchPath = path.join(workspaceDir, 'docs', 'research-report.md');
    const researchOriginal = fs.readFileSync(researchPath);
    try {
      fs.writeFileSync(researchPath, `${researchOriginal.toString('utf8')}\nchanged after cache write\n`, 'utf8');
      const stale = cp.buildContextPack({ ...backendBase, cacheDir });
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
      check(staleArtifactProbe.status === 'PASS', 'stale artifact did not force a fresh non-persisted pack');
    } finally {
      fs.writeFileSync(researchPath, researchOriginal);
    }
    const restored = cp.buildContextPack({ ...backendBase, cacheDir });
    check(restored.ok === true && restored.cacheHit === true, 'healthy cache entry must remain usable after restoring artifact');
    staleArtifactProbe.healthyCacheReusableAfterRestore = restored.cacheHit === true;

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
        contract: CONTRACT_REL,
        contractSha256: sha256Hex(contractText),
        artifactWorkspaceFiles: workspaceFiles,
        generatorVersion: cp.GENERATOR_VERSION,
        generatorDigest: `sha256:${cp.GENERATOR_DIGEST}`,
        cacheSchemaVersion: cp.CACHE_SCHEMA_VERSION,
      },
      scenarios: scenarioResults,
      integrityProbes: {
        invalidJson: invalidJsonProbe,
        staleArtifact: staleArtifactProbe,
      },
      failures,
    };
    return result;
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function parseCliArgs(argv) {
  const options = { iterations: 25, out: null };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const value = argv[index + 1];
    if (token === '--iterations' && value) {
      options.iterations = Number(value);
      index += 1;
    } else if (token === '--out' && value) {
      options.out = value;
      index += 1;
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
      console.log('Usage: node benchmark/local-cache/run.js [--iterations N] [--out result.json]');
      process.exit(0);
    }
    const result = runBenchmark({ iterations: options.iterations });
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (options.out) {
      const destination = path.resolve(options.out);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, text, 'utf8');
      console.log(`Wrote ${path.relative(process.cwd(), destination) || destination} (status ${result.status})`);
    } else {
      process.stdout.write(text);
    }
    process.exitCode = result.status === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { runBenchmark, ROLE_SCENARIOS, REPO_ROOT };
