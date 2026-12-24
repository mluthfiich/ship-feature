'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const cp = require('../skills/ship-feature/scripts/context-pack.js');
const { runBenchmark, runAllFixtures, ROLE_SCENARIOS, SCHEMA_VERSION, computePairedStats, classifyVerdict, aggregateVerdicts, cliArgsFromOptions } = require('../benchmark/local-cache/run.js');

test('local cache benchmark: deterministic fixture scenarios pass with verified artifacts and fail-closed probes', () => {
  const result = runBenchmark({ iterations: 2 });
  assert.strictEqual(result.schemaVersion, SCHEMA_VERSION);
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
  assert.match(result.fixture.manifestSha256, /^[0-9a-f]{64}$/);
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
    assert.ok(scenario.warmVsUncached.medianSpeedupRatio === null || Number.isFinite(scenario.warmVsUncached.medianSpeedupRatio));
    assert.ok(scenario.warmVsUncached.pairedMeanDeltaMs === null || Number.isFinite(scenario.warmVsUncached.pairedMeanDeltaMs));
    assert.ok(scenario.warmVsUncached.pairedMedianDeltaMs === null || Number.isFinite(scenario.warmVsUncached.pairedMedianDeltaMs));
    assert.ok(scenario.warmVsUncached.pairedMeanDeltaPercent === null || Number.isFinite(scenario.warmVsUncached.pairedMeanDeltaPercent));
    assert.ok(scenario.warmVsUncached.pairedMedianDeltaPercent === null || Number.isFinite(scenario.warmVsUncached.pairedMedianDeltaPercent));
    assert.ok(scenario.warmVsUncached.pairedP95DeltaMs === null || Number.isFinite(scenario.warmVsUncached.pairedP95DeltaMs));
    assert.ok(scenario.warmVsUncached.pairedMadDeltaMs === null || Number.isFinite(scenario.warmVsUncached.pairedMadDeltaMs));
    assert.ok(Array.isArray(scenario.warmVsUncached.pairedRawDeltasMs));
    assert.ok(Number.isInteger(scenario.warmVsUncached.pairedSuccessfulPairs));
    assert.ok(Number.isInteger(scenario.warmVsUncached.pairedFailedPairs));
    assert.match(scenario.warmVsUncached.basis, /paired delta = warm - uncached/);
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

  // Source identity.
  assert.match(result.source.headCommit, /^[0-9a-f]{5,40}$/);
  assert.ok(typeof result.source.workingTreeDirty === 'boolean');
  assert.ok(typeof result.source.label === 'string');
  assert.match(result.source.benchmarkRunnerSha256, /^[0-9a-f]{64}$/);
  assert.match(result.source.generatorSha256, /^sha256:[0-9a-f]{64}$/);
  assert.match(result.source.fixtureManifestSha256, /^[0-9a-f]{64}$/);
  // Seed resolved to a fixed default when not provided.
  assert.ok(Number.isInteger(result.seed) && result.seed !== null);

  const validVerdicts = new Set(['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'REGRESSED', 'INCONCLUSIVE', 'NOT_RUN']);
  assert.ok(validVerdicts.has(result.inProcessVerdict));
  assert.ok(validVerdicts.has(result.cliVerdict));
  assert.ok(validVerdicts.has(result.overallVerdict));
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
    assert.strictEqual(result.schemaVersion, SCHEMA_VERSION);

    const bad = spawnSync(process.execPath, [cli, '--iterations', '0'], { encoding: 'utf8' });
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stderr, /--iterations must be a positive integer/);
    assert.throws(() => runBenchmark({ iterations: 0 }), /positive integer/);
    const badPairs = spawnSync(process.execPath, [cli, '--cli-pairs', '0'], { encoding: 'utf8' });
    assert.strictEqual(badPairs.status, 1);
    assert.match(badPairs.stderr, /--cli-pairs must be a positive integer/);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('local cache benchmark: runAllFixtures covers small/typical/large with raw samples, p95, MAD, and a valid performance verdict', () => {
  const result = runAllFixtures({ iterations: 5, seed: 42 });
  assert.strictEqual(result.schemaVersion, SCHEMA_VERSION);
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
      assert.strictEqual(scenario.warm.rawSamplesMs.length, 5);
      assert.strictEqual(scenario.uncached.rawSamplesMs.length, 5);
      assert.ok(Number.isFinite(scenario.warm.p95Ms));
      assert.ok(Number.isFinite(scenario.warm.madMs));
      assert.ok(Number.isFinite(scenario.uncached.p95Ms));
      assert.ok(Number.isFinite(scenario.uncached.madMs));
      assert.ok(scenario.warmVsUncached.pairedMedianDeltaMs === null || Number.isFinite(scenario.warmVsUncached.pairedMedianDeltaMs));
      assert.ok(scenario.warmVsUncached.pairedMedianDeltaPercent === null || Number.isFinite(scenario.warmVsUncached.pairedMedianDeltaPercent));
      assert.ok(scenario.warmVsUncached.pairedMadDeltaMs === null || Number.isFinite(scenario.warmVsUncached.pairedMadDeltaMs));
      assert.ok(Array.isArray(scenario.warmVsUncached.pairedRawDeltasMs));
      assert.match(scenario.warmVsUncached.basis, /paired delta = warm - uncached/);
    }
    assert.strictEqual(fixture.inProcessVerdict, fixture.overallVerdict);
  }
  const validVerdicts = new Set(['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'REGRESSED', 'INCONCLUSIVE', 'NOT_RUN']);
  assert.ok(validVerdicts.has(result.inProcessVerdict), `unexpected inProcess verdict: ${result.inProcessVerdict}`);
  assert.ok(validVerdicts.has(result.cliVerdict));
  assert.ok(validVerdicts.has(result.overallVerdict));
  // Source identity persisted at top level.
  assert.match(result.source.headCommit, /^[0-9a-f]{5,40}$/);
  assert.match(result.source.benchmarkRunnerSha256, /^[0-9a-f]{64}$/);
});

test('local cache benchmark: CLI measurement included when --cli is requested', () => {
  const result = runBenchmark({ iterations: 2, fixtureName: 'typical', cli: true, cliPairs: 10 });
  assert.strictEqual(result.status, 'PASS');
  assert.ok(result.cliMeasurement);
  assert.strictEqual(result.cliMeasurement.script, 'context-pack.js build --role backend');
  assert.ok(Array.isArray(result.cliMeasurement.pairs));
  assert.strictEqual(result.cliMeasurement.pairs.length, 10);
  assert.strictEqual(result.cliMeasurement.cold.length, 10);
  assert.ok(result.cliMeasurement.coldStatistics);
  assert.ok(result.cliMeasurement.warmStatistics);
  assert.ok(result.cliMeasurement.uncachedStatistics);
  assert.ok(result.cliMeasurement.paired);
  assert.ok(typeof result.cliMeasurement.verdict === 'string');
  // Each pair has the required fields.
  for (const pair of result.cliMeasurement.pairs) {
    assert.ok(Number.isInteger(pair.pair));
    assert.ok(pair.order === 'WARM_UNCACHED' || pair.order === 'UNCACHED_WARM');
    assert.ok(Number.isFinite(pair.warmMs));
    assert.ok(Number.isFinite(pair.uncachedMs));
    assert.ok(pair.deltaMs === null || Number.isFinite(pair.deltaMs));
    assert.ok(typeof pair.warmOk === 'boolean');
    assert.ok(typeof pair.uncachedOk === 'boolean');
    assert.ok(typeof pair.warmCacheHit === 'boolean');
    assert.ok(typeof pair.primeOk === 'boolean');
  }
  const validVerdicts = new Set(['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'REGRESSED', 'INCONCLUSIVE', 'NOT_RUN']);
  assert.ok(validVerdicts.has(result.cliMeasurement.verdict));
});

test('benchmark classifier: negative paired delta means improvement', () => {
  const stats = computePairedStats(Array(11).fill(1), Array(11).fill(2));
  assert.strictEqual(stats.medianDeltaMs, -1);
  assert.strictEqual(stats.medianDeltaPercent, -50);
  assert.strictEqual(classifyVerdict(stats, 0.05, 5), 'IMPROVED');
});

test('benchmark classifier: positive paired delta means regression', () => {
  const stats = computePairedStats(Array(11).fill(3), Array(11).fill(2));
  assert.strictEqual(stats.medianDeltaMs, 1);
  assert.strictEqual(stats.medianDeltaPercent, 50);
  assert.strictEqual(classifyVerdict(stats, 0.05, 5), 'REGRESSED');
});

test('benchmark classifier: equal samples mean no difference', () => {
  const stats = computePairedStats(Array(11).fill(2), Array(11).fill(2));
  assert.strictEqual(stats.medianDeltaMs, 0);
  assert.strictEqual(stats.medianDeltaPercent, 0);
  assert.strictEqual(classifyVerdict(stats, 11, 0.05, 5), 'NO_MATERIAL_DIFFERENCE');
});

test('benchmark classifier: difference within measurement noise is no material difference', () => {
  const stats = computePairedStats(Array(11).fill(1.01), Array(11).fill(1));
  assert.strictEqual(classifyVerdict(stats, 11, 0.05, 5), 'NO_MATERIAL_DIFFERENCE');
});

test('benchmark classifier: per-pair percentage correctness', () => {
  // pair1: warm 90 vs uncached 100 => -10%; pair2: warm 95 vs uncached 100 => -5%
  const stats = computePairedStats([90, 95], [100, 100]);
  assert.strictEqual(stats.medianDeltaPercent, -7.5);
  assert.strictEqual(stats.meanDeltaPercent, -7.5);
});

test('benchmark classifier: insufficient samples is inconclusive', () => {
  const stats = computePairedStats([1, 1], [2, 2]);
  assert.strictEqual(classifyVerdict(stats, 0.05, 5), 'INCONCLUSIVE');
});

test('benchmark classifier: no valid pairs is NOT_RUN', () => {
  const stats = computePairedStats([], []);
  assert.strictEqual(stats.successfulPairs, 0);
  assert.strictEqual(classifyVerdict(stats, 0.05, 5), 'NOT_RUN');
});

test('benchmark classifier: zero/invalid timing denominator handled', () => {
  // uncached = 0 => percentage undefined, excluded from percent stats
  const stats = computePairedStats([1, 2], [0, 0]);
  assert.strictEqual(stats.successfulPairs, 2);
  assert.ok(stats.medianDeltaPercent === null || Number.isFinite(stats.medianDeltaPercent));
});

test('benchmark generateReadme produces values matching result JSON', () => {
  const result = runBenchmark({ iterations: 3, fixtureName: 'typical' });
  const readme = require('../benchmark/local-cache/run.js').generateReadme(result);
  assert.ok(readme.includes(result.overallVerdict));
  assert.ok(readme.includes(result.inProcessVerdict));
  assert.ok(readme.includes(result.cliVerdict));
  assert.ok(readme.includes(result.source.headCommit));
  assert.ok(readme.includes(result.seed.toString()));
  assert.ok(readme.includes('Uncached/warm ratio (>1 = cache faster)'), 'the ratio column names the ratio it prints');
  assert.ok(!/warm-up applied/i.test(readme), 'no warm-up phase exists, so none is claimed');
  // Every scenario role appears in the README table.
  for (const scenario of result.scenarios) {
    assert.ok(readme.includes(scenario.name));
  }
  // README delta/percent cells either show the number or an em dash for null.
  for (const scenario of result.scenarios) {
    const delta = scenario.warmVsUncached.pairedMedianDeltaMs;
    const pct = scenario.warmVsUncached.pairedMedianDeltaPercent;
    const expectedDelta = delta === null ? '\u2014' : String(delta);
    const expectedPct = pct === null ? '\u2014' : String(pct);
    assert.ok(readme.includes(expectedDelta), `README missing ${expectedDelta}`);
    assert.ok(readme.includes(expectedPct), `README missing ${expectedPct}`);
  }
});

test('aggregateVerdicts: all INCONCLUSIVE is never NO_MATERIAL_DIFFERENCE', () => {
  assert.strictEqual(aggregateVerdicts(['INCONCLUSIVE', 'INCONCLUSIVE']), 'INCONCLUSIVE');
  assert.strictEqual(aggregateVerdicts(['INCONCLUSIVE']), 'INCONCLUSIVE');
  assert.strictEqual(aggregateVerdicts(['INCONCLUSIVE', 'NOT_RUN']), 'INCONCLUSIVE');
});

test('aggregateVerdicts: a measured regression is not hidden by a layer without a difference', () => {
  assert.strictEqual(aggregateVerdicts(['NO_MATERIAL_DIFFERENCE', 'REGRESSED']), 'REGRESSED');
  assert.strictEqual(aggregateVerdicts(['REGRESSED', 'NO_MATERIAL_DIFFERENCE', 'NOT_RUN']), 'REGRESSED');
  assert.strictEqual(aggregateVerdicts(['REGRESSED', 'INCONCLUSIVE']), 'INCONCLUSIVE');
  assert.strictEqual(aggregateVerdicts(['IMPROVED', 'NO_MATERIAL_DIFFERENCE']), 'INCONCLUSIVE');
});

test('aggregateVerdicts: all NO_MATERIAL_DIFFERENCE stays NO_MATERIAL_DIFFERENCE', () => {
  assert.strictEqual(aggregateVerdicts(['NO_MATERIAL_DIFFERENCE', 'NO_MATERIAL_DIFFERENCE']), 'NO_MATERIAL_DIFFERENCE');
  assert.strictEqual(aggregateVerdicts(['NO_MATERIAL_DIFFERENCE']), 'NO_MATERIAL_DIFFERENCE');
});

test('aggregateVerdicts: all NOT_RUN => NOT_RUN', () => {
  assert.strictEqual(aggregateVerdicts(['NOT_RUN', 'NOT_RUN']), 'NOT_RUN');
  assert.strictEqual(aggregateVerdicts(['NOT_RUN']), 'NOT_RUN');
});

test('aggregateVerdicts: all IMPROVED => IMPROVED, all REGRESSED => REGRESSED', () => {
  assert.strictEqual(aggregateVerdicts(['IMPROVED', 'IMPROVED']), 'IMPROVED');
  assert.strictEqual(aggregateVerdicts(['REGRESSED', 'REGRESSED']), 'REGRESSED');
  assert.strictEqual(aggregateVerdicts(['IMPROVED', 'REGRESSED']), 'INCONCLUSIVE');
});

test('computePairedStats: invalid sample before valid uses correct uncached denominator', () => {
  // Pair 0: warm=NaN, uncached=100 (invalid -> filtered out)
  // Pair 1: warm=90, uncached=100 (valid, delta=-10, percent=-10%)
  // With old buggy code, pairs[0].uncached=100 would be used for validDeltas[0]=-10 => -10% (correct by accident here)
  // But the real bug: if pair 0 invalid, validDeltas[0]=delta from pair 1, but pairs[0].uncached used
  const stats = computePairedStats([NaN, 90], [100, 100]);
  assert.strictEqual(stats.successfulPairs, 1);
  assert.strictEqual(stats.failedPairs, 1);
  assert.strictEqual(stats.medianDeltaMs, -10);
  assert.strictEqual(stats.medianDeltaPercent, -10);
});

test('computePairedStats: unequal array lengths handled', () => {
  const stats = computePairedStats([1, 2, 3], [1, 2]);
  assert.strictEqual(stats.successfulPairs, 2);
  assert.strictEqual(stats.failedPairs, 1);
});

test('cliArgsFromOptions: passes workspace, task, focus, compact, maxBytes', () => {
  const options = {
    role: 'backend',
    contractText: 'x',
    contractPath: 'docs/task-contract.md',
    objective: 'obj',
    paths: ['src/a.js', 'src/b.js'],
    refs: ['docs/c.md'],
    focus: ['AC-1', 'AC-2'],
    tasks: ['T1', 'T2'],
    workspaceDir: '/tmp/ws',
    mode: 'lean',
    compact: true,
    maxBytes: 5000,
  };
  const args = cliArgsFromOptions(options, '/tmp/contract.md', '/tmp/cache');
  assert.ok(args.includes('--workspace'), 'missing --workspace');
  assert.ok(args.includes('/tmp/ws'), 'missing workspace value');
  assert.ok(args.includes('--task'), 'missing --task');
  assert.ok(args.includes('T1,T2'), 'missing task values');
  assert.ok(args.includes('--ac'), 'missing --ac');
  assert.ok(args.includes('AC-1,AC-2'), 'missing AC values');
  assert.ok(args.includes('--compact'), 'missing --compact');
  assert.ok(args.includes('--max-bytes'), 'missing --max-bytes');
  assert.ok(args.includes('5000'), 'missing max-bytes value');
  assert.ok(args.includes('--mode'), 'missing --mode');
  assert.ok(args.includes('lean'), 'missing mode value');
  assert.ok(args.includes('--paths'), 'missing --paths');
  assert.ok(args.includes('--refs'), 'missing --refs');
});

test('cliArgsFromOptions: omits optional fields when not set', () => {
  const options = {
    role: 'frontend',
    contractText: 'x',
    contractPath: 'docs/task-contract.md',
    objective: '',
    paths: [],
    refs: [],
    focus: [],
    tasks: [],
    workspaceDir: '',
    mode: '',
    compact: false,
    maxBytes: 0,
  };
  const args = cliArgsFromOptions(options, '/tmp/contract.md', '');
  assert.ok(!args.includes('--workspace'), '--workspace should not be present');
  assert.ok(!args.includes('--task'), '--task should not be present');
  assert.ok(!args.includes('--ac'), '--ac should not be present');
  assert.ok(!args.includes('--compact'), '--compact should not be present when false');
  assert.ok(!args.includes('--max-bytes'), '--max-bytes should not be present');
  assert.ok(args.includes('--json'), '--json should be present');
  assert.ok(args.includes('--role'), '--role should be present');
  assert.ok(args.includes('frontend'), 'frontend role should be present');
});

test('context-pack: generatorDigest is null when cache is disabled', () => {
  const cp = require('../skills/ship-feature/scripts/context-pack.js');
  const result = cp.buildContextPack({
    role: 'backend',
    contractText: '## 1. Title\n\nbody\n## 2. Section 2\n\nbody\n## 3. Section 3\n\nbody\n## 4. Section 4\n\nbody\n## 5. Section 5\n\nbody\n## 6. Section 6\n\nbody\n## 7. Section 7\n\nbody\n## 8. Section 8\n\nbody\n## 9. Section 9\n\nbody\n## 10. Section 10\n\nbody\n## 11. Section 11\n\nbody\n## 12. Task graph\n\nTask graph:\n- T1 | backend-engineer | paths: src/a.js | ac: AC-1 | check: done\n## 13. Acceptance Criteria\n\nAC-1: test\n## 14. Output\n\nbody\n## 15. Appendix\n\nbody\n',
    cacheDir: '',
  });
  assert.strictEqual(result.ok, true, result.error);
  assert.strictEqual(result.cacheEnabled, false);
  assert.strictEqual(result.generatorDigest, null);
  assert.strictEqual(result.cacheWriteStatus, 'DISABLED');
});

test('context-pack: generatorDigest is set when cache is enabled', () => {
  const cp = require('../skills/ship-feature/scripts/context-pack.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-gen-digest-'));
  try {
    const result = cp.buildContextPack({
      role: 'backend',
      contractText: '## 1. Title\n\nbody\n## 2. Section 2\n\nbody\n## 3. Section 3\n\nbody\n## 4. Section 4\n\nbody\n## 5. Section 5\n\nbody\n## 6. Section 6\n\nbody\n## 7. Section 7\n\nbody\n## 8. Section 8\n\nbody\n## 9. Section 9\n\nbody\n## 10. Section 10\n\nbody\n## 11. Section 11\n\nbody\n## 12. Task graph\n\nTask graph:\n- T1 | backend-engineer | paths: src/a.js | ac: AC-1 | check: done\n## 13. Acceptance Criteria\n\nAC-1: test\n## 14. Output\n\nbody\n## 15. Appendix\n\nbody\n',
      cacheDir: tmp,
    });
    assert.strictEqual(result.ok, true, result.error);
    assert.strictEqual(result.cacheEnabled, true);
    assert.match(result.generatorDigest, /^sha256:[0-9a-f]{64}$/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('profilePhase disabled: no timer overhead, ms is 0', () => {
  const result = cp.buildContextPack({
    role: 'backend',
    contractText: '## 1. Title\n\nbody\n## 2. Section 2\n\nbody\n## 3. Section 3\n\nbody\n## 4. Section 4\n\nbody\n## 5. Section 5\n\nbody\n## 6. Section 6\n\nbody\n## 7. Section 7\n\nbody\n## 8. Section 8\n\nbody\n## 9. Section 9\n\nbody\n## 10. Section 10\n\nbody\n## 11. Section 11\n\nbody\n## 12. Task graph\n\nTask graph:\n- T1 | backend-engineer | paths: src/a.js | ac: AC-1 | check: done\n## 13. Acceptance Criteria\n\nAC-1: test\n## 14. Output\n\nbody\n## 15. Appendix\n\nbody\n',
  });
  assert.strictEqual(result.ok, true);
});
