'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runBenchmark, runAllFixtures, ROLE_SCENARIOS } = require('../benchmark/local-cache/run.js');

test('local cache benchmark: deterministic fixture scenarios pass with verified artifacts and fail-closed probes', () => {
  const result = runBenchmark({ iterations: 2 });
  assert.strictEqual(result.schemaVersion, 1);
  assert.strictEqual(result.benchmark, 'context-pack-local-cache');
  assert.strictEqual(result.status, 'PASS');
  assert.deepStrictEqual(result.failures, []);
  assert.strictEqual(result.measurement.iterationsPerScenario, 2);
  assert.strictEqual(result.measurement.modelCalls, 0);
  assert.strictEqual(result.measurement.modelTokensMeasured, false);
  assert.strictEqual(result.measurement.remoteRuns, 'NOT RUN');
  assert.strictEqual(result.measurement.tokenSavingsClaimed, false);
  assert.strictEqual(result.fixture.generatorVersion, 'context-pack-v4');
  assert.strictEqual(result.fixture.cacheSchemaVersion, 4);
  assert.match(result.fixture.generatorDigest, /^sha256:[0-9a-f]{64}$/);

  assert.deepStrictEqual(result.scenarios.map((s) => s.name), ROLE_SCENARIOS.map((s) => s.name));
  for (const scenario of result.scenarios) {
    assert.strictEqual(scenario.cold.cacheHit, false);
    assert.strictEqual(scenario.cold.cacheMissReason, 'CACHE_NOT_FOUND');
    assert.strictEqual(scenario.cold.cacheWriteStatus, 'WRITTEN');
    assert.strictEqual(scenario.cold.artifactStatus, 'VERIFIED');
    assert.strictEqual(scenario.cold.reusedArtifacts.length, 3);
    assert.deepStrictEqual(scenario.cold.reusedArtifacts.map((a) => a.kind).sort(),
      ['research-report', 'seo-spec', 'ui-ux-spec']);
    assert.match(scenario.cold.inputDigest, /^sha256:[0-9a-f]{64}$/);
    assert.match(scenario.cold.markdownDigest, /^sha256:[0-9a-f]{64}$/);
    assert.match(scenario.cold.cacheFile, new RegExp(`^cache/cp-${scenario.role}-[0-9a-f]{16}\\.json$`));
    assert.ok(scenario.cold.cacheFileBytes > 0);
    assert.strictEqual(scenario.warm.iterations, 2);
    assert.strictEqual(scenario.uncached.iterations, 2);
    assert.ok(scenario.warm.medianMs >= 0 && scenario.uncached.medianMs >= 0);
    assert.strictEqual(scenario.deterministicOutput, true);
    assert.ok(scenario.warmVsUncached.medianSpeedup === null || Number.isFinite(scenario.warmVsUncached.medianSpeedup));
    assert.match(scenario.warmVsUncached.basis, /not a token, model latency, or quality claim/);
  }

  assert.strictEqual(result.integrityProbes.invalidJson.status, 'PASS');
  assert.strictEqual(result.integrityProbes.invalidJson.cacheMissReason, 'INVALID_JSON');
  assert.strictEqual(result.integrityProbes.invalidJson.cacheWriteStatus, 'WRITTEN');
  assert.strictEqual(result.integrityProbes.invalidJson.regeneratedIdenticalMarkdown, true);
  assert.strictEqual(result.integrityProbes.invalidJson.rehitAfterRewrite, true);
  assert.strictEqual(result.integrityProbes.staleArtifact.status, 'PASS');
  assert.strictEqual(result.integrityProbes.staleArtifact.cacheMissReason, 'ARTIFACT_STALE');
  assert.strictEqual(result.integrityProbes.staleArtifact.cacheWriteStatus, 'SKIPPED_ARTIFACT_STALE');
  assert.strictEqual(result.integrityProbes.staleArtifact.artifactStatus, 'STALE');
  assert.deepStrictEqual(result.integrityProbes.staleArtifact.staleArtifactKinds, ['research-report']);
  assert.strictEqual(result.integrityProbes.staleArtifact.healthyCacheReusableAfterRestore, true);
});

test('local cache benchmark: CLI writes a PASS result and validates options', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-local-cache-bench-'));
  try {
    const outFile = path.join(outDir, 'result.json');
    const cli = path.resolve(__dirname, '..', 'benchmark', 'local-cache', 'run.js');
    const ok = spawnSync(process.execPath, [cli, '--iterations', '2', '--out', outFile], { encoding: 'utf8' });
    assert.strictEqual(ok.status, 0, ok.stderr);
    const result = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.strictEqual(result.status, 'PASS');
    assert.strictEqual(result.scenarios.length, 5);

    const bad = spawnSync(process.execPath, [cli, '--iterations', '0'], { encoding: 'utf8' });
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stderr, /--iterations must be a positive integer/);
    assert.throws(() => runBenchmark({ iterations: 0 }), /positive integer/);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('local cache benchmark: runAllFixtures covers small/typical/large with raw samples, p95, MAD, and a valid performance verdict', () => {
  const result = runAllFixtures({ iterations: 5, seed: 42 });
  assert.strictEqual(result.schemaVersion, 1);
  assert.strictEqual(result.benchmark, 'context-pack-local-cache-multi');
  assert.strictEqual(result.status, 'PASS');
  assert.deepStrictEqual(result.failures, []);
  assert.strictEqual(result.measurement.iterationsPerScenario, 5);
  assert.strictEqual(result.seed, 42);
  assert.deepStrictEqual(Object.keys(result.fixtures).sort(), ['large', 'small', 'typical']);
  for (const [name, fixture] of Object.entries(result.fixtures)) {
    assert.strictEqual(fixture.status, 'PASS');
    assert.deepStrictEqual(fixture.failures, []);
    assert.strictEqual(fixture.scenarios.length, 5);
    assert.deepStrictEqual(fixture.scenarios.map((s) => s.name), ['backend', 'frontend', 'reviewer', 'qa', 'specialist']);
    assert.strictEqual(fixture.integrityProbes.invalidJson.status, 'PASS');
    assert.strictEqual(fixture.integrityProbes.staleArtifact.status, 'PASS');
    for (const scenario of fixture.scenarios) {
      assert.strictEqual(scenario.cold.cacheHit, false);
      assert.strictEqual(scenario.cold.cacheMissReason, 'CACHE_NOT_FOUND');
      assert.strictEqual(scenario.cold.cacheWriteStatus, 'WRITTEN');
      assert.strictEqual(scenario.cold.artifactStatus, 'VERIFIED');
      assert.match(scenario.cold.inputDigest, /^sha256:[0-9a-f]{64}$/);
      assert.match(scenario.cold.markdownDigest, /^sha256:[0-9a-f]{64}$/);
      assert.strictEqual(scenario.deterministicOutput, true);
      // Raw samples retained.
      assert.strictEqual(scenario.warm.rawSamplesMs.length, 5);
      assert.strictEqual(scenario.uncached.rawSamplesMs.length, 5);
      // p95 and MAD present and finite.
      assert.ok(Number.isFinite(scenario.warm.p95Ms));
      assert.ok(Number.isFinite(scenario.warm.madMs));
      assert.ok(Number.isFinite(scenario.uncached.p95Ms));
      assert.ok(Number.isFinite(scenario.uncached.madMs));
      // Paired difference fields present.
      assert.ok(scenario.warmVsUncached.pairedPctDiffPercent === null || Number.isFinite(scenario.warmVsUncached.pairedPctDiffPercent));
      assert.ok(Number.isFinite(scenario.warmVsUncached.pairedAbsDiffMs));
      assert.ok(scenario.warmVsUncached.medianSpeedup === null || Number.isFinite(scenario.warmVsUncached.medianSpeedup));
      assert.match(scenario.warmVsUncached.basis, /not a token, model latency, or quality claim/);
    }
  }
  const validVerdicts = new Set(['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'REGRESSED', 'INCONCLUSIVE', 'NOT_RUN']);
  assert.ok(validVerdicts.has(result.performanceVerdict), `unexpected verdict: ${result.performanceVerdict}`);
});

test('local cache benchmark: CLI measurement included when --cli is requested', () => {
  const result = runBenchmark({ iterations: 2, fixtureName: 'typical', cli: true });
  assert.strictEqual(result.status, 'PASS');
  assert.ok(result.cliMeasurement);
  assert.strictEqual(result.cliMeasurement.script, 'context-pack.js build --role backend');
  assert.ok(Number.isFinite(result.cliMeasurement.coldMs));
  assert.ok(Number.isFinite(result.cliMeasurement.warmMs));
  assert.ok(Number.isFinite(result.cliMeasurement.uncachedMs));
  assert.strictEqual(result.cliMeasurement.coldExit, 0);
  assert.strictEqual(result.cliMeasurement.warmExit, 0);
  assert.strictEqual(result.cliMeasurement.uncachedExit, 0);
});

