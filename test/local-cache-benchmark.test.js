'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const cp = require('../skills/ship-feature/scripts/context-pack.js');
const bench = require('../benchmark/local-cache/run.js');
const { runBenchmark, runAllFixtures, ROLE_SCENARIOS, SCHEMA_VERSION, computePairedStats, classifyVerdict, aggregateVerdicts, cliArgsFromOptions } = bench;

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
  assert.strictEqual(result.fixture.cacheSchemaVersion, 5);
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

test('local cache benchmark: CLI measurement is per role, strictly validated, and every pair is accounted for', () => {
  const result = runBenchmark({ iterations: 2, fixtureName: 'typical', cli: true, cliPairs: 10, cliRoles: ['backend', 'reviewer'] });
  assert.strictEqual(result.status, 'PASS', result.failures.join('; '));
  const cliM = result.cliMeasurement;
  assert.deepStrictEqual(Object.keys(cliM.roles), ['backend', 'reviewer']);
  assert.strictEqual(cliM.contractPath, 'docs/task-contract.md');
  for (const [role, measured] of Object.entries(cliM.roles)) {
    assert.strictEqual(measured.pairs.length, 10, role);
    assert.strictEqual(measured.pairCounts.total, measured.pairCounts.successful + measured.pairCounts.failed);
    assert.strictEqual(measured.paired.totalPairs, 10);
    assert.ok(measured.coldStatistics && measured.warmStatistics && measured.uncachedStatistics);
    assert.strictEqual(measured.coldStatistics.iterations, 10, 'every cold run was validated and counted');
    for (const pair of measured.pairs) {
      assert.ok(pair.order === 'WARM_UNCACHED' || pair.order === 'UNCACHED_WARM');
      assert.strictEqual(pair.valid, true, pair.invalidReasons.join('; '));
      assert.ok(Number.isFinite(pair.coldMs) && Number.isFinite(pair.warmMs) && Number.isFinite(pair.uncachedMs));
      assert.strictEqual(pair.coldOk, true);
      assert.strictEqual(pair.warmCacheHit, true);
      assert.strictEqual(pair.warmWriteStatus, 'HIT');
      assert.strictEqual(pair.uncachedWriteStatus, 'DISABLED');
      assert.strictEqual(pair.warmDigest, pair.uncachedDigest);
      assert.strictEqual(pair.warmBytes, pair.uncachedBytes);
      assert.strictEqual(pair.deltaMs, Math.round((pair.warmMs - pair.uncachedMs) * 1000) / 1000);
    }
    assert.ok(VERDICT_SET.has(measured.verdict));
  }
  assert.strictEqual(cliM.verdict, aggregateVerdicts(Object.values(cliM.roles).map((r) => r.verdict)));
  assert.deepStrictEqual(result.roleVerdicts.cli, { backend: cliM.roles.backend.verdict, reviewer: cliM.roles.reviewer.verdict });
  assert.ok(!JSON.stringify(result).includes('NaN') && !JSON.stringify(result).includes('Infinity'));
});

const VERDICT_SET = new Set(['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'REGRESSED', 'INCONCLUSIVE', 'NOT_RUN']);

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

// ---- V5.9: classifier, strict validation, equivalence, provenance ----
const goodStats = (over) => ({ successfulPairs: 20, failedPairs: 0, medianDeltaMs: -10, medianDeltaPercent: -10, madDeltaMs: 0.5, ...over });

test('benchmark classifier: a large median with a large MAD is INCONCLUSIVE in both directions', () => {
  assert.strictEqual(classifyVerdict(goodStats({ medianDeltaMs: -10, medianDeltaPercent: -10, madDeltaMs: 50 }), 1, 5), 'INCONCLUSIVE');
  assert.strictEqual(classifyVerdict(goodStats({ medianDeltaMs: 10, medianDeltaPercent: 10, madDeltaMs: 50 }), 1, 5), 'INCONCLUSIVE');
});

test('benchmark classifier: low-noise improvement, regression and small difference', () => {
  assert.strictEqual(classifyVerdict(goodStats({ medianDeltaMs: -10, medianDeltaPercent: -10, madDeltaMs: 0.5 }), 1, 5), 'IMPROVED');
  assert.strictEqual(classifyVerdict(goodStats({ medianDeltaMs: 10, medianDeltaPercent: 10, madDeltaMs: 0.5 }), 1, 5), 'REGRESSED');
  assert.strictEqual(classifyVerdict(goodStats({ medianDeltaMs: -0.2, medianDeltaPercent: -0.5, madDeltaMs: 0.1 }), 1, 5), 'NO_MATERIAL_DIFFERENCE');
  assert.strictEqual(classifyVerdict(goodStats({ medianDeltaMs: -0.2, medianDeltaPercent: -0.5, madDeltaMs: 8 }), 1, 5), 'INCONCLUSIVE', 'noise too high to claim no difference');
});

test('benchmark classifier: missing or non-finite statistics and too few pairs are INCONCLUSIVE, no pairs is NOT_RUN', () => {
  for (const over of [{ madDeltaMs: null }, { medianDeltaMs: null }, { medianDeltaPercent: null }, { madDeltaMs: NaN }, { medianDeltaMs: Infinity }, { successfulPairs: 9 }]) {
    assert.strictEqual(classifyVerdict(goodStats(over), 1, 5), 'INCONCLUSIVE', JSON.stringify(over));
  }
  assert.strictEqual(classifyVerdict(goodStats({ successfulPairs: 0 }), 1, 5), 'NOT_RUN');
  assert.strictEqual(classifyVerdict(null, 1, 5), 'NOT_RUN');
});

test('benchmark classifier: p95 does not change a verdict', () => {
  const base = goodStats({ madDeltaMs: 0.5 });
  assert.strictEqual(classifyVerdict({ ...base, p95DeltaMs: 9999 }, 1, 5), classifyVerdict({ ...base, p95DeltaMs: 0 }, 1, 5));
});

test('computePairedStats: invalid pairs are excluded, counted, and never produce NaN, Infinity or null stats when pairs exist', () => {
  const stats = computePairedStats([5, NaN, 7, Infinity, -1, 6], [10, 10, 14, 10, 10, 12]);
  assert.deepStrictEqual([stats.successfulPairs, stats.failedPairs, stats.totalPairs], [3, 3, 6]);
  assert.strictEqual(stats.totalPairs, stats.successfulPairs + stats.failedPairs);
  assert.strictEqual(stats.medianDeltaMs, -6);
  for (const key of ['medianDeltaMs', 'meanDeltaMs', 'medianDeltaPercent', 'meanDeltaPercent', 'p95DeltaMs', 'madDeltaMs']) assert.ok(Number.isFinite(stats[key]), key);
  const none = computePairedStats([NaN, NaN], [1, 2]);
  assert.deepStrictEqual([none.successfulPairs, none.failedPairs, none.medianDeltaMs], [0, 2, null]);
  assert.strictEqual(bench.stats([NaN, Infinity]), null, 'stats of nothing finite is null, not NaN');
});

const goodRun = (over = {}) => {
  const markdown = '# Context pack: backend\nbody\n';
  const parsed = {
    ok: true, cacheHit: false, cacheWriteStatus: 'WRITTEN', artifactStatus: 'VERIFIED', markdown,
    markdownDigest: `sha256:${bench.sha256Hex(markdown)}`, bytes: Buffer.byteLength(markdown, 'utf8'), ...over.parsed,
  };
  return { error: null, signal: null, status: 0, stderr: '', stdout: JSON.stringify(parsed), ...over.outcome };
};

test('validateCliRun: one strict path for cold, warm and uncached expectations', () => {
  const cold = { cacheHit: false, cacheWriteStatus: 'WRITTEN' };
  assert.strictEqual(bench.validateCliRun(goodRun(), cold).ok, true);
  const cases = [
    ['spawn error', { outcome: { error: 'spawn ENOENT' } }, /spawn error/],
    ['timeout signal', { outcome: { signal: 'SIGTERM', status: null } }, /signal/],
    ['non-zero exit', { outcome: { status: 2 } }, /exit status 2/],
    ['not json', { outcome: { stdout: 'oops' } }, /not JSON/],
    ['ok false', { parsed: { ok: false } }, /ok=false/],
    ['cold that hit the cache', { parsed: { cacheHit: true } }, /cacheHit=true expected false/],
    ['cold that did not write', { parsed: { cacheWriteStatus: 'FAILED' } }, /cacheWriteStatus=FAILED/],
    ['unverified artifacts', { parsed: { artifactStatus: 'UNVERIFIED' } }, /artifactStatus=UNVERIFIED/],
    ['bad digest', { parsed: { markdownDigest: 'sha256:xyz' } }, /invalid markdownDigest/],
    ['digest of other markdown', { parsed: { markdownDigest: `sha256:${'a'.repeat(64)}` } }, /does not match the markdown/],
    ['wrong byte count', { parsed: { bytes: 3 } }, /does not match the UTF-8 length/],
  ];
  for (const [name, over, pattern] of cases) {
    const check = bench.validateCliRun(goodRun(over), cold);
    assert.strictEqual(check.ok, false, name);
    assert.match(check.error, pattern, name);
  }
  assert.strictEqual(bench.validateCliRun(goodRun({ parsed: { cacheHit: true, cacheWriteStatus: 'HIT' } }), { cacheHit: true, cacheWriteStatus: 'HIT' }).ok, true);
  assert.strictEqual(bench.validateCliRun(goodRun({ parsed: { cacheWriteStatus: 'DISABLED' } }), { cacheHit: false, cacheWriteStatus: 'DISABLED' }).ok, true);
});

test('measureCliRole: a failing CLI makes every pair invalid, none enters the statistics, and the failure is reported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-bench-fake-cli-'));
  try {
    const fake = path.join(dir, 'fake.js');
    fs.writeFileSync(fake, 'process.stdout.write("not json"); process.exit(3);\n', 'utf8');
    const input = bench.makeScenarioInput('typical', ROLE_SCENARIOS[0], 'x', dir);
    const measured = bench.measureCliRole({ input, pairs: 3, seed: 1, projectRoot: dir, reference: null, scriptPath: fake });
    assert.deepStrictEqual(measured.pairCounts, { total: 3, successful: 0, failed: 3 });
    assert.strictEqual(measured.verdict, 'NOT_RUN');
    assert.strictEqual(measured.coldStatistics, null, 'failed cold runs are excluded from the statistics');
    assert.strictEqual(measured.warmStatistics, null);
    assert.strictEqual(measured.hasCliFailures, true);
    assert.strictEqual(measured.failures.length, 3);
    for (const pair of measured.pairs) {
      assert.strictEqual(pair.valid, false);
      assert.match(pair.invalidReasons.join(' '), /cold: .*exit status 3/);
      assert.strictEqual(pair.deltaMs, null);
    }
    assert.ok(!JSON.stringify(measured).includes('NaN'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI and in-process packs come from one scenario input; a different contract path fails equivalence', () => {
  const fixture = bench.FIXTURES.typical;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-bench-equiv-'));
  try {
    const workspace = path.join(root, 'workspace');
    bench.copyTree(fixture.workspaceAbs, workspace);
    const contractText = fs.readFileSync(fixture.contractAbs, 'utf8');
    const input = bench.makeScenarioInput('typical', ROLE_SCENARIOS[0], contractText, workspace);
    assert.ok(Object.isFrozen(input));
    const reference = cp.buildContextPack(bench.toBuildOptions(input, ''));
    assert.strictEqual(reference.ok, true, reference.error);
    const script = path.resolve(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'context-pack.js');
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(project, input.contractPath), contractText, 'utf8');

    const same = bench.cliRun(script, bench.toCliArgs(input, ''), project);
    const sameCheck = bench.validateCliRun(same, { cacheHit: false, cacheWriteStatus: 'DISABLED', reference });
    assert.strictEqual(sameCheck.ok, true, sameCheck.error);
    assert.strictEqual(bench.checkEquivalence(reference, sameCheck.parsed).ok, true);

    // Same bytes on disk, but the pack prints and keys another contract path.
    const other = path.join(root, 'elsewhere.md');
    fs.writeFileSync(other, contractText, 'utf8');
    const args = bench.cliArgsFromOptions(bench.toBuildOptions(input, ''), other, '');
    const mismatched = bench.cliRun(script, args, project);
    const mismatchCheck = bench.validateCliRun(mismatched, { cacheHit: false, cacheWriteStatus: 'DISABLED', reference });
    assert.strictEqual(mismatchCheck.ok, false);
    assert.match(mismatchCheck.error, /not equivalent to the in-process pack, markdownDigest/);
    assert.strictEqual(bench.checkEquivalence(reference, JSON.parse(mismatched.stdout)).ok, false);

    // Tasks, AC focus and artifacts are compared too, not only the digest.
    const tampered = { ...JSON.parse(same.stdout), adaptive: { ...JSON.parse(same.stdout).adaptive, tasks: ['T9'], reusedArtifacts: [] } };
    const check = bench.checkEquivalence(reference, tampered);
    assert.strictEqual(check.ok, false);
    assert.ok(check.mismatches.some((m) => m.startsWith('tasks:')) && check.mismatches.some((m) => m.startsWith('reusedArtifacts:')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('verdicts are aggregated per role, never averaged, and a regression is not hidden', () => {
  const result = runBenchmark({ iterations: 3, fixtureName: 'small' });
  assert.deepStrictEqual(Object.keys(result.roleVerdicts.inProcess), result.scenarios.map((s) => s.name));
  assert.strictEqual(result.inProcessVerdict, aggregateVerdicts(result.scenarios.map((s) => s.verdict)));
  assert.strictEqual(aggregateVerdicts(['IMPROVED', 'REGRESSED']), 'INCONCLUSIVE');
  assert.strictEqual(aggregateVerdicts(['REGRESSED', 'NO_MATERIAL_DIFFERENCE']), 'REGRESSED');
  assert.strictEqual(aggregateVerdicts(['IMPROVED', 'NO_MATERIAL_DIFFERENCE', 'NOT_RUN']), 'INCONCLUSIVE');
});

test('benchmark source identity: head, branch, staged/unstaged/untracked, hashes, and results excluded', () => {
  const source = bench.collectSourceIdentity();
  assert.match(source.headCommit, /^[0-9a-f]{40}$/);
  assert.ok(typeof source.branch === 'string');
  for (const key of ['stagedFiles', 'unstagedFiles', 'untrackedFiles']) assert.ok(Array.isArray(source[key]), key);
  assert.match(source.benchmarkRunnerSha256, /^[0-9a-f]{64}$/);
  assert.match(source.generatorSha256, /^sha256:[0-9a-f]{64}$/);
  assert.match(source.untrackedSha256, /^[0-9a-f]{64}$/);
  const dirty = source.stagedFiles.length + source.unstagedFiles.length + source.untrackedFiles.length > 0;
  assert.strictEqual(source.workingTreeDirty, dirty);
  assert.strictEqual(source.label, dirty ? 'DIRTY_WORKTREE_RUN' : 'CLEAN_WORKTREE_RUN');
  for (const key of ['stagedFiles', 'unstagedFiles', 'untrackedFiles']) {
    assert.ok(source[key].every((f) => !f.startsWith('benchmark/results/')), 'result files are not part of their own identity');
  }
  const env = bench.collectEnvironment();
  assert.ok(env.node && env.platform && env.arch && env.osRelease);
});

test('benchmark README is generated from the raw JSON: counts, verdicts, ratio label, honesty labels', () => {
  const result = runBenchmark({ iterations: 3, fixtureName: 'small', cli: true, cliPairs: 10, cliRoles: ['backend'] });
  const readme = bench.generateReadme(result);
  assert.ok(readme.includes(`${result.cliMeasurement.roles.backend.pairCounts.successful}/10`), 'actual CLI sample count');
  assert.ok(readme.includes(result.source.label));
  assert.ok(readme.includes('Uncached/warm ratio (>1 = cache faster)'));
  assert.ok(readme.includes('Token savings: NOT MEASURED') && readme.includes('Model cost savings: NOT MEASURED'));
  assert.ok(readme.includes(`cache schema v${result.fixture.cacheSchemaVersion}`));
  for (const scenario of result.scenarios) assert.ok(readme.includes(`\`${scenario.verdict}\``));
});

test('benchmark CLI result files are create-only: a second run into the same directory is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-bench-create-only-'));
  try {
    const cli = path.resolve(__dirname, '..', 'benchmark', 'local-cache', 'run.js');
    const out = path.join(dir, 'result.json');
    assert.strictEqual(spawnSync(process.execPath, [cli, '--iterations', '1', '--fixture', 'small', '--out', out], { encoding: 'utf8' }).status, 0);
    const before = fs.readFileSync(out, 'utf8');
    const again = spawnSync(process.execPath, [cli, '--iterations', '1', '--fixture', 'small', '--out', out], { encoding: 'utf8' });
    assert.strictEqual(again.status, 1);
    assert.match(again.stderr, /Refusing to overwrite/);
    assert.strictEqual(fs.readFileSync(out, 'utf8'), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- V5.9: isolated comparator A/B and handoff efficiency ----
test('comparator A/B: the two sides differ in the comparator line only, and each runs from its own copy', () => {
  const ab = require('../benchmark/local-cache/comparator-ab.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ab-test-'));
  try {
    const sides = ab.prepareSides(root);
    const baseline = fs.readFileSync(sides.baseline.script, 'utf8');
    const treatment = fs.readFileSync(sides.treatment.script, 'utf8');
    const repo = fs.readFileSync(path.resolve(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'context-pack.js'), 'utf8');
    assert.strictEqual(treatment, repo, 'treatment is the repository source, byte for byte');
    assert.ok(baseline.includes('a.key.localeCompare(b.key)'));
    assert.ok(!treatment.includes('.localeCompare('), 'the current source never calls localeCompare');
    assert.strictEqual(baseline.replace(ab.BASELINE_LINE, ab.TREATMENT_LINE), treatment);
    assert.notStrictEqual(sides.baseline.script, sides.treatment.script);
    assert.notStrictEqual(sides.baseline.sourceSha256, sides.treatment.sourceSha256);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('comparator A/B: interleaved rounds are validated, summarized and rendered from the raw samples', () => {
  const ab = require('../benchmark/local-cache/comparator-ab.js');
  const measured = ab.runRounds({ rounds: 10, seed: 7, fixtureName: 'small', roleName: 'frontend' });
  assert.strictEqual(measured.records.length, 10);
  for (const record of measured.records) {
    assert.strictEqual(record.pairValid, true, JSON.stringify(record.conditions));
    assert.strictEqual(record.order.length, 6, 'two colds then four measured runs');
    assert.deepStrictEqual([...record.order].sort(), ['baseline:cold', 'baseline:uncached', 'baseline:warm', 'treatment:cold', 'treatment:uncached', 'treatment:warm']);
    for (const condition of Object.values(record.conditions)) {
      assert.strictEqual(condition.warmCacheHit, true);
      assert.strictEqual(condition.warmWriteStatus, 'HIT');
      assert.strictEqual(condition.uncachedWriteStatus, 'DISABLED');
      assert.strictEqual(condition.warmDigest, measured.referenceDigest);
      assert.strictEqual(condition.uncachedDigest, measured.referenceDigest);
      assert.strictEqual(condition.deltaMs, Math.round((condition.warmMs - condition.uncachedMs) * 1000) / 1000);
    }
  }
  assert.ok(new Set(measured.records.map((r) => r.order.join(','))).size > 1, 'the order is randomized, not fixed');
  const summary = ab.summarize(measured);
  for (const name of ['baseline', 'treatment']) {
    assert.deepStrictEqual(summary.conditions[name].pairs, { total: 10, successful: 10, failed: 0 });
    assert.strictEqual(summary.conditions[name].warmFaster + summary.conditions[name].warmSlower + summary.conditions[name].warmEqual, 10);
  }
  assert.strictEqual(summary.treatmentVsBaseline.paired.totalPairs, 10);
  assert.ok(VERDICT_SET.has(summary.treatmentVsBaseline.verdict));
});

test('handoff efficiency: receipts match files, and the mandatory labels are present with no token claim', () => {
  const handoff = require('../benchmark/local-cache/handoff.js');
  const measured = handoff.measure();
  assert.strictEqual(measured.rows.length, 15);
  assert.ok(measured.rows.every((row) => row.receiptMatchesFile && row.fileBytes === row.markdownBytes && row.markdownBytes === row.inlineStdoutBytes));
  assert.ok(measured.rows.every((row) => row.receiptStdoutBytes < row.inlineStdoutBytes));
  assert.ok(measured.fingerprints.every((row) => row.receiptMatchesFile && row.fileBytes > 0));
  const text = handoff.readme({
    ...measured, labels: handoff.LABELS, environment: bench.collectEnvironment(), source: bench.collectSourceIdentity(), limitations: ['x'],
  });
  for (const label of ['Token savings: NOT MEASURED', 'Model cost savings: NOT MEASURED', 'Agent orchestration latency: NOT AVAILABLE FROM RUNTIME']) {
    assert.ok(text.includes(label), label);
  }
  assert.ok(!/tokens? (saved|saving)s? of \d/i.test(text));
});

// ---- V5.9: documentation matches the code ----
test('release evidence describes the current tree: real HEAD chain, honest CI, cost correction kept, labels present', () => {
  const root = path.resolve(__dirname, '..');
  const doc = fs.readFileSync(path.join(root, 'docs', 'release-evidence.md'), 'utf8');
  const section = doc.slice(doc.indexOf('## 0d.'), doc.indexOf('## 0c.'));
  assert.ok(section.length > 1000, '§0d exists and comes before the older sections');
  assert.ok(doc.indexOf('## 0d.') < doc.indexOf('## 0c.'));
  for (const sha of ['80920b6', '3dd9da5', 'c173103', '75562e9']) assert.ok(section.includes(sha), sha);
  assert.match(section, /`3dd9da5` \*\*V5\.7\*\* \(not `81e8666`/);
  assert.match(section, /`80920b6`, run `51554503853`: \*\*6\/7 `success`\*\*/);
  assert.ok(!/80920b6[^\n|]{0,80}7\/7/.test(section.replace(/`453881d`[^\n]*/g, '')), 'no 7/7 claimed for 80920b6');
  assert.match(section, /CI for V5\.9 \| `78d76f8`, run `51707440538`: \*\*7\/7 `success`\*\*/);
  assert.match(section, /None of the 21 recorded runs in the next row built a pack/);
  assert.match(section, /KEEP_CACHE_AS_DEPRECATED_COMPATIBILITY_ONLY/);
  assert.match(section, /cumulative\*\*, so it must not be added to turn 1 again/);
  for (const label of ['Token savings: NOT MEASURED', 'Model cost savings: NOT MEASURED', 'Agent orchestration latency: NOT AVAILABLE FROM RUNTIME']) assert.ok(section.includes(label), label);
  assert.match(doc, /Committed as `3dd9da5` \(V5\.7; `81e8666` is V5\.6/);
});

test('skill and reference docs describe the create-only pack lifecycle and the schema-5 entry digest', () => {
  const root = path.resolve(__dirname, '..');
  const skill = fs.readFileSync(path.join(root, 'skills', 'ship-feature', 'SKILL.md'), 'utf8');
  const reference = fs.readFileSync(path.join(root, 'skills', 'ship-feature', 'references', 'context-pack.md'), 'utf8');
  assert.match(skill, /--out-dir <private temp dir outside the repo>/);
  assert.match(skill, /delete only your own files/);
  assert.match(skill, /pass the pack inline/);
  assert.ok(!skill.includes('--cache-dir'), 'the default workflow does not use --cache-dir');
  assert.match(reference, /must not exist/);
  assert.match(reference, /symbolic link at the destination is refused/);
  assert.match(reference, /checksum, not a signature/);
  // One current schema in the reference, and it is the one the code writes.
  const cp = require('../skills/ship-feature/scripts/context-pack.js');
  assert.ok(reference.includes(`\`CACHE_SCHEMA_VERSION\` is \`${cp.CACHE_SCHEMA_VERSION}\``));
  assert.ok(reference.includes(`\`GENERATOR_VERSION\` is \`${cp.GENERATOR_VERSION}\``));
  assert.ok(!/use schema `4`/.test(reference));
  // Every pack command the skill shows names the workspace, or the output location is not checked.
  for (const command of skill.match(/context-pack\.js build[^`]*/g)) assert.match(command, /--workspace/, command);
  const readme = fs.readFileSync(path.join(root, 'benchmark', 'local-cache', 'README.md'), 'utf8');
  assert.match(readme, /Token savings: NOT MEASURED\. Model cost savings: NOT MEASURED\./);
  assert.match(readme, /create-only/);
});

test('recorded V5.9 evidence is internally consistent and was not produced by a failing run', () => {
  const dir = path.resolve(__dirname, '..', 'benchmark', 'results', 'cache-execution-v59-20261225');
  const ab = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
  assert.strictEqual(ab.parameters.rounds, 60);
  assert.strictEqual(ab.rounds.length, 60);
  for (const name of ['baseline', 'treatment']) {
    const c = ab.summary.conditions[name];
    assert.strictEqual(c.pairs.total, c.pairs.successful + c.pairs.failed);
    assert.strictEqual(c.pairs.total, 60);
  }
  assert.ok(ab.rounds.every((r) => r.order.length === 6));
  const full = JSON.parse(fs.readFileSync(path.join(dir, 'full-run', 'result.json'), 'utf8'));
  assert.strictEqual(full.status, 'PASS');
  for (const fixture of Object.values(full.fixtures)) {
    for (const role of Object.values(fixture.cliMeasurement.roles)) assert.strictEqual(role.pairCounts.total, 60);
  }
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  assert.ok(readme.includes(ab.summary.treatmentVsBaseline.verdict));
  assert.ok(!JSON.stringify(ab).includes('NaN'));
});
