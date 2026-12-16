const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.join(__dirname, '..');
const dataset = path.join(repo, 'benchmark', 'reviewer-ground-truth');
const checker = path.join(dataset, 'check-dataset.js');

function runChecker(script) {
  return spawnSync(process.execPath, [script], { cwd: repo, encoding: 'utf8' });
}

test('reviewer ground-truth checker verifies the recorded native evaluation and recomputed metrics', () => {
  const res = runChecker(checker);
  assert.strictEqual(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.status, 'VERIFIED');
  assert.strictEqual(out.evaluation_status, 'PARTIALLY VERIFIED');
  assert.strictEqual(out.runs, 12);
  assert.strictEqual(out.metrics.precision, 0.818182);
  assert.strictEqual(out.metrics.recall, 1);
  assert.strictEqual(out.metrics.false_positive_rate, 0.181818);
  assert.strictEqual(out.metrics.severity_accuracy, 0.680556);
  assert.strictEqual(out.metrics.within_one_level_severity, 0.986111);
  assert.strictEqual(out.metrics.missed_findings, 0);
  assert.strictEqual(out.metrics.reviewer_overlap, 1);
});

test('reviewer ground-truth checker rejects tampered metrics, adjudication, and severity counts', () => {
  const copy = fs.mkdtempSync(path.join(repo, 'benchmark', 'reviewer-ground-truth-check-'));
  try {
    fs.cpSync(dataset, copy, { recursive: true });
    const copiedStatusPath = path.join(copy, 'evaluation-status.json');
    const copiedChecker = path.join(copy, 'check-dataset.js');
    const baseline = JSON.parse(fs.readFileSync(copiedStatusPath, 'utf8'));
    const copyRel = path.relative(repo, copy).split(path.sep).join('/');
    for (const run of baseline.runs) {
      run.output_file = `${copyRel}/runs/${path.basename(run.output_file)}`;
    }

    const writeStatus = (value) => fs.writeFileSync(copiedStatusPath, JSON.stringify(value, null, 2) + '\n');

    const tamperedMetric = JSON.parse(JSON.stringify(baseline));
    tamperedMetric.metrics.precision.value = 0.5;
    writeStatus(tamperedMetric);
    let res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'tampered precision must fail');
    assert.match(res.stderr, /metrics\.precision value mismatch/);

    const tamperedAdjudication = JSON.parse(JSON.stringify(baseline));
    tamperedAdjudication.runs[0].matched_finding_ids[0] = 'RGT-99';
    writeStatus(tamperedAdjudication);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'unknown matched finding must fail');
    assert.match(res.stderr, /unknown matched finding RGT-99/);

    const tamperedSeverity = JSON.parse(JSON.stringify(baseline));
    tamperedSeverity.runs[0].severity_exact_matches = 6;
    writeStatus(tamperedSeverity);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'tampered severity count must fail');
    assert.match(res.stderr, /severity_exact_matches/);

    const tamperedStability = JSON.parse(JSON.stringify(baseline));
    tamperedStability.stability.runs_per_cell = 4;
    writeStatus(tamperedStability);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'tampered stability runs_per_cell must fail');
    assert.match(res.stderr, /must have exactly 4 run\(s\)/);

    const tamperedTotalRuns = JSON.parse(JSON.stringify(baseline));
    tamperedTotalRuns.stability.total_runs = 11;
    writeStatus(tamperedTotalRuns);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'tampered stability total_runs must fail');
    assert.match(res.stderr, /stability\.total_runs 11 != recorded runs 12/);

    writeStatus(baseline);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 0, res.stderr);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
});
