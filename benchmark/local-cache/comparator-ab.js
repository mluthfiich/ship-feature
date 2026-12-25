#!/usr/bin/env node
// Isolated A/B of one change: the cache sort-key comparator in context-pack.js.
//   baseline  = the V5.7 comparator  (a.key.localeCompare(b.key))
//   treatment = the current comparator (plain code-unit order)
// Each side runs from its own temp copy of the scripts directory, so the two sides differ in
// that one line only (the generator digest differs, hence separate cache dirs). Same host,
// Node, fixture, role, contract path, workspace and CLI arguments for both. Every round
// runs both sides' cold, warm and uncached CLI invocations in a seeded random interleaved order.
// No model call, no token measurement, no network.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('../../skills/ship-feature/scripts/context-pack.js');
const bench = require('./run.js');

const SCRIPTS_DIR = path.join(bench.REPO_ROOT, 'skills', 'ship-feature', 'scripts');
const TREATMENT_LINE = '.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((entry) => entry.item);';
const BASELINE_LINE = '.sort((a, b) => a.key.localeCompare(b.key)).map((entry) => entry.item);';
const DEFAULT_ROUNDS = 60;

function shuffle(items, rng) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function prepareSides(root) {
  const source = fs.readFileSync(path.join(SCRIPTS_DIR, 'context-pack.js'), 'utf8');
  if (source.split(TREATMENT_LINE).length !== 2) throw new Error('the current comparator line was not found exactly once; the A/B no longer describes the source');
  const sides = {};
  for (const [name, text] of [['baseline', source.replace(TREATMENT_LINE, BASELINE_LINE)], ['treatment', source]]) {
    const dir = path.join(root, name, 'scripts');
    bench.copyTree(SCRIPTS_DIR, dir);
    fs.writeFileSync(path.join(dir, 'context-pack.js'), text, 'utf8');
    sides[name] = { script: path.join(dir, 'context-pack.js'), sourceSha256: bench.sha256Hex(text), comparator: name === 'baseline' ? BASELINE_LINE : TREATMENT_LINE };
  }
  if (sides.treatment.sourceSha256 !== bench.sha256Hex(source)) throw new Error('treatment copy differs from the repository source');
  return sides;
}

function runRounds({ rounds, seed, fixtureName, roleName }) {
  const fixture = bench.FIXTURES[fixtureName];
  const spec = bench.FIXTURE_SCENARIOS[fixtureName].find((s) => s.name === roleName);
  if (!spec) throw new Error(`Unknown role ${roleName}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-comparator-ab-'));
  try {
    const sides = prepareSides(root);
    const workspace = path.join(root, 'workspace');
    bench.copyTree(fixture.workspaceAbs, workspace);
    const contractText = fs.readFileSync(fixture.contractAbs, 'utf8');
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(project, 'docs', 'task-contract.md'), contractText, 'utf8');
    const input = bench.makeScenarioInput(fixtureName, spec, contractText, workspace);
    const reference = cp.buildContextPack(bench.toBuildOptions(input, ''));
    if (!reference.ok) throw new Error(`in-process reference failed: ${reference.error}`);

    const expect = {
      cold: { cacheHit: false, cacheWriteStatus: 'WRITTEN', reference },
      warm: { cacheHit: true, cacheWriteStatus: 'HIT', reference },
      uncached: { cacheHit: false, cacheWriteStatus: 'DISABLED', reference },
    };
    const rng = bench.createSeededRandom(seed);
    const records = [];
    for (let round = 1; round <= rounds; round += 1) {
      const cacheDirs = {};
      const record = { round, conditions: {}, order: [] };
      try {
        for (const name of shuffle(['baseline', 'treatment'], rng)) {
          cacheDirs[name] = fs.mkdtempSync(path.join(os.tmpdir(), `sf-ab-${name}-`));
          const cold = bench.timeCall(() => bench.cliRun(sides[name].script, bench.toCliArgs(input, cacheDirs[name]), project));
          const check = bench.validateCliRun(cold.result, expect.cold);
          record.conditions[name] = { coldMs: bench.round3(cold.ms), coldOk: check.ok, problems: check.ok ? [] : [`cold: ${check.error}`] };
          record.order.push(`${name}:cold`);
        }
        const slots = shuffle(['baseline', 'treatment'].flatMap((name) => [[name, 'warm'], [name, 'uncached']]), rng);
        for (const [name, kind] of slots) {
          const condition = record.conditions[name];
          record.order.push(`${name}:${kind}`);
          if (!condition.coldOk) continue;
          const dir = kind === 'warm' ? cacheDirs[name] : '';
          const timed = bench.timeCall(() => bench.cliRun(sides[name].script, bench.toCliArgs(input, dir), project));
          const check = bench.validateCliRun(timed.result, expect[kind]);
          condition[`${kind}Ms`] = bench.round3(timed.ms);
          condition[`${kind}Ok`] = check.ok;
          condition[`${kind}Exit`] = timed.result.status;
          condition[`${kind}Digest`] = check.parsed ? check.parsed.markdownDigest : null;
          condition[`${kind}Bytes`] = check.parsed ? check.parsed.bytes : null;
          condition[`${kind}CacheHit`] = check.parsed ? check.parsed.cacheHit : null;
          condition[`${kind}WriteStatus`] = check.parsed ? check.parsed.cacheWriteStatus : null;
          if (!check.ok) condition.problems.push(`${kind}: ${check.error}`);
        }
      } finally {
        for (const dir of Object.values(cacheDirs)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
      for (const condition of Object.values(record.conditions)) {
        const finite = [condition.warmMs, condition.uncachedMs].every((ms) => Number.isFinite(ms) && ms >= 0);
        if (!finite) condition.problems.push('a duration is missing or not a finite non-negative number');
        if (condition.warmDigest !== condition.uncachedDigest || condition.warmBytes !== condition.uncachedBytes) condition.problems.push('warm and uncached output differ');
        condition.valid = condition.problems.length === 0;
        condition.deltaMs = condition.valid ? bench.round3(condition.warmMs - condition.uncachedMs) : null;
        condition.deltaPercent = condition.valid && condition.uncachedMs > 0 ? bench.round3((condition.deltaMs / condition.uncachedMs) * 100) : null;
      }
      record.pairValid = Object.values(record.conditions).every((c) => c.valid);
      records.push(record);
    }
    return { sides, records, referenceDigest: reference.markdownDigest, referenceBytes: reference.bytes, contractSha256: bench.sha256Hex(contractText) };
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function summarize(measured) {
  const { records } = measured;
  const summary = { conditions: {}, treatmentVsBaseline: null };
  for (const name of ['baseline', 'treatment']) {
    const warm = records.map((r) => (r.conditions[name].valid ? r.conditions[name].warmMs : NaN));
    const uncached = records.map((r) => (r.conditions[name].valid ? r.conditions[name].uncachedMs : NaN));
    const paired = bench.computePairedStats(warm, uncached);
    const valid = records.filter((r) => r.conditions[name].valid);
    summary.conditions[name] = {
      pairs: { total: records.length, successful: paired.successfulPairs, failed: paired.failedPairs },
      warm: bench.stats(valid.map((r) => r.conditions[name].warmMs)),
      uncached: bench.stats(valid.map((r) => r.conditions[name].uncachedMs)),
      cold: bench.stats(records.filter((r) => r.conditions[name].coldOk).map((r) => r.conditions[name].coldMs)),
      paired,
      warmFaster: valid.filter((r) => r.conditions[name].deltaMs < 0).length,
      warmSlower: valid.filter((r) => r.conditions[name].deltaMs > 0).length,
      warmEqual: valid.filter((r) => r.conditions[name].deltaMs === 0).length,
      verdict: bench.classifyVerdict(paired, bench.CLI_EFFECT_MS, bench.CLI_EFFECT_PERCENT),
    };
  }
  // Effect of the change: the same warm CLI run with the new comparator minus the old one, per round.
  const base = records.map((r) => (r.pairValid ? r.conditions.baseline.warmMs : NaN));
  const treat = records.map((r) => (r.pairValid ? r.conditions.treatment.warmMs : NaN));
  const effect = bench.computePairedStats(treat, base);
  summary.treatmentVsBaseline = {
    basis: 'per round: treatment warm - baseline warm (negative = the new comparator is faster); percent is relative to that round\'s baseline warm',
    paired: effect,
    treatmentFaster: records.filter((r) => r.pairValid && r.conditions.treatment.warmMs < r.conditions.baseline.warmMs).length,
    treatmentSlower: records.filter((r) => r.pairValid && r.conditions.treatment.warmMs > r.conditions.baseline.warmMs).length,
    verdict: bench.classifyVerdict(effect, bench.CLI_EFFECT_MS, bench.CLI_EFFECT_PERCENT),
  };
  return summary;
}

function readme(result) {
  const f = (v) => (v === null || v === undefined ? '\u2014' : String(v));
  const c = result.summary.conditions;
  const e = result.summary.treatmentVsBaseline;
  const lines = [];
  lines.push('# Cache comparator A/B (V5.9): `localeCompare` vs code-unit order');
  lines.push('');
  lines.push('Generated from `result.json`. Verdict of the change (treatment warm minus baseline warm): **`' + e.verdict + '`**. The context-pack cache stays deprecated either way; a single-host millisecond gain does not re-promote it.');
  lines.push('');
  lines.push('## Identity');
  lines.push('- Head `' + result.source.headCommit + '`, working tree `' + result.source.label + '` (staged ' + result.source.stagedFiles.length + ', unstaged ' + result.source.unstagedFiles.length + ', untracked ' + result.source.untrackedFiles.length + ')');
  lines.push('- Baseline source SHA-256 `' + result.variants.baseline.sourceSha256 + '` (V5.7 comparator `' + result.variants.baseline.comparator + '`)');
  lines.push('- Treatment source SHA-256 `' + result.variants.treatment.sourceSha256 + '` (current comparator `' + result.variants.treatment.comparator + '`)');
  lines.push('- Runner SHA-256 `' + result.source.benchmarkRunnerSha256 + '`, A/B script SHA-256 `' + result.source.abScriptSha256 + '`, fixture manifest SHA-256 `' + result.source.fixtureManifestSha256 + '`');
  lines.push('- Host: ' + result.environment.platform + ' ' + result.environment.arch + ' (' + result.environment.osRelease + '), ' + f(result.environment.cpuModel) + ', Node `' + result.environment.node + '`; seed `' + result.seed + '`; ' + result.generatedAt);
  lines.push('- Fixture `' + result.parameters.fixture + '`, role `' + result.parameters.role + '`, contract path `' + result.parameters.contractPath + '`, ' + result.parameters.rounds + ' rounds, both sides run the same CLI arguments.');
  lines.push('');
  lines.push('## Actual command');
  lines.push('```');
  lines.push(result.command);
  lines.push('```');
  lines.push('CLI arguments per run: `' + result.parameters.cliArgs + '`');
  lines.push('');
  lines.push('## Per condition (CLI wall clock, ms, includes Node startup)');
  lines.push('| Condition | Valid/total pairs | Cold median | Warm median | Warm mean | Warm p95 | Warm MAD | Uncached median | Uncached mean | Uncached p95 | Uncached MAD | Warm faster / slower | Median delta ms | Median delta % | Delta MAD | Verdict |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const name of ['baseline', 'treatment']) {
    const s = c[name];
    lines.push('| ' + name + ' | ' + s.pairs.successful + '/' + s.pairs.total + ' | ' + f(s.cold && s.cold.medianMs) + ' | ' + f(s.warm && s.warm.medianMs) + ' | ' + f(s.warm && s.warm.meanMs) + ' | ' + f(s.warm && s.warm.p95Ms) + ' | ' + f(s.warm && s.warm.madMs) + ' | ' + f(s.uncached && s.uncached.medianMs) + ' | ' + f(s.uncached && s.uncached.meanMs) + ' | ' + f(s.uncached && s.uncached.p95Ms) + ' | ' + f(s.uncached && s.uncached.madMs) + ' | ' + s.warmFaster + ' / ' + s.warmSlower + ' | ' + f(s.paired.medianDeltaMs) + ' | ' + f(s.paired.medianDeltaPercent) + ' | ' + f(s.paired.madDeltaMs) + ' | `' + s.verdict + '` |');
  }
  lines.push('');
  lines.push('Delta = warm - uncached within one condition (negative = the cache helped).');
  lines.push('');
  lines.push('## The change itself: treatment warm - baseline warm, per round');
  lines.push('- Valid rounds: ' + e.paired.successfulPairs + '/' + e.paired.totalPairs + ' (failed ' + e.paired.failedPairs + ')');
  lines.push('- Median delta ' + f(e.paired.medianDeltaMs) + ' ms (' + f(e.paired.medianDeltaPercent) + '%), mean ' + f(e.paired.meanDeltaMs) + ' ms, p95 ' + f(e.paired.p95DeltaMs) + ' ms, MAD ' + f(e.paired.madDeltaMs) + ' ms');
  lines.push('- Treatment faster in ' + e.treatmentFaster + ' rounds, slower in ' + e.treatmentSlower + '.');
  lines.push('- Verdict `' + e.verdict + '` (CLI thresholds ' + bench.CLI_EFFECT_MS + ' ms and ' + bench.CLI_EFFECT_PERCENT + '%, 2 standard-error noise band from the MAD, at least 10 valid rounds).');
  lines.push('');
  lines.push('## Limitations');
  for (const item of result.limitations) lines.push('- ' + item);
  lines.push('');
  lines.push('Raw paired samples for every round (order, durations, exit status, cache hit, digests, bytes, validity, delta, percent): [`result.json`](result.json).');
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = { rounds: DEFAULT_ROUNDS, seed: 59, fixture: 'typical', role: 'backend', outDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const value = argv[i + 1];
    if (token === '--rounds' && value) { options.rounds = Number(value); i += 1; }
    else if (token === '--seed' && value) { options.seed = Number(value); i += 1; }
    else if (token === '--fixture' && value) { options.fixture = value; i += 1; }
    else if (token === '--role' && value) { options.role = value; i += 1; }
    else if (token === '--out-dir' && value) { options.outDir = value; i += 1; }
    else throw new Error(`Unknown option: ${token}\nUsage: node benchmark/local-cache/comparator-ab.js [--rounds 60] [--seed 59] [--fixture typical] [--role backend] [--out-dir <new dir>]`);
  }
  if (!Number.isInteger(options.rounds) || options.rounds < 1) throw new Error('--rounds must be a positive integer');
  if (!bench.FIXTURES[options.fixture]) throw new Error(`Unknown fixture ${options.fixture}`);
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const destDir = options.outDir ? path.resolve(options.outDir) : null;
  if (destDir && (fs.existsSync(path.join(destDir, 'result.json')) || fs.existsSync(path.join(destDir, 'README.md')))) {
    throw new Error(`Refusing to overwrite the record in ${destDir}; choose a new directory.`);
  }
  const measured = runRounds({ rounds: options.rounds, seed: options.seed, fixtureName: options.fixture, roleName: options.role });
  const summary = summarize(measured);
  const source = { ...bench.collectSourceIdentity(), abScriptSha256: bench.sha256Hex(fs.readFileSync(__filename, 'utf8')) };
  const fixture = bench.FIXTURES[options.fixture];
  source.fixtureManifestSha256 = bench.sha256Hex([fixture.contractAbs, ...fs.readdirSync(path.join(fixture.workspaceAbs, 'docs')).sort().map((n) => path.join(fixture.workspaceAbs, 'docs', n))].map((p) => bench.sha256Hex(fs.readFileSync(p, 'utf8'))).join('|'));
  const spec = bench.FIXTURE_SCENARIOS[options.fixture].find((s) => s.name === options.role);
  if (!spec) throw new Error(`Unknown role ${options.role}`);
  const result = {
    schemaVersion: 1,
    benchmark: 'context-pack-comparator-ab',
    generatedAt: new Date().toISOString(),
    command: `node benchmark/local-cache/comparator-ab.js ${argv.join(' ')}`.trim(),
    source,
    environment: bench.collectEnvironment(),
    variants: {
      baseline: { sourceSha256: measured.sides.baseline.sourceSha256, comparator: measured.sides.baseline.comparator, description: 'V5.7 comparator (locale-aware, loads the ICU collator on first use)' },
      treatment: { sourceSha256: measured.sides.treatment.sourceSha256, comparator: measured.sides.treatment.comparator, description: 'current comparator (plain code-unit order)' },
    },
    seed: options.seed,
    parameters: {
      fixture: options.fixture, role: options.role, rounds: options.rounds, contractPath: 'docs/task-contract.md',
      cliArgs: bench.toCliArgs(bench.makeScenarioInput(options.fixture, spec, '', '<workspace>'), '<cache-dir, or none for uncached>').join(' '),
      referenceMarkdownDigest: measured.referenceDigest, referenceBytes: measured.referenceBytes, contractSha256: measured.contractSha256,
    },
    rounds: measured.records,
    summary,
    crossPlatform: { [`${process.platform}-${process.arch}-node${process.versions.node.split('.')[0]}`]: 'RUN (this host)', 'windows-x64': 'NOT RUN', 'linux-x64': 'NOT RUN', 'other-node-versions': 'NOT RUN' },
    limitations: [
      'One host, one Node version, one fixture and role; other platforms and Node versions: NOT RUN.',
      'Wall-clock CLI timings include process startup and are sensitive to host load; the verdict uses a MAD-based noise band, not a significance test.',
      'This isolates the comparator only; it does not measure the full V5.8 change set (entry digest, --out) against V5.7.',
      'Local measurement only: no model call. Token savings: NOT MEASURED. Model cost savings: NOT MEASURED.',
      'The cache stays deprecated compatibility; a gain of a few milliseconds on one host is not a reason to re-promote it.',
    ],
  };
  if (destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    fs.writeFileSync(path.join(destDir, 'README.md'), `${readme(result)}\n`, { encoding: 'utf8', flag: 'wx' });
    console.log(`Wrote ${path.join(destDir, 'result.json')} and README.md; verdict ${summary.treatmentVsBaseline.verdict}`);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
  return summary.conditions.baseline.pairs.failed + summary.conditions.treatment.pairs.failed === 0 ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { prepareSides, runRounds, summarize, readme, TREATMENT_LINE, BASELINE_LINE };
