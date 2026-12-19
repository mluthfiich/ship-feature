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
  assert.strictEqual(out.adjudication.status, 'PARTIALLY VERIFIED');
  assert.strictEqual(out.adjudication.ground_truth_changed, false);
  assert.strictEqual(out.adjudication.metrics_changed, false);
  assert.strictEqual(out.adjudication.false_positive_topics, 8);
  assert.strictEqual(out.adjudication.false_positive_occurrences, 16);
  assert.strictEqual(out.adjudication.false_positive_occurrences_valid_additional_finding, 16);
  assert.strictEqual(out.adjudication.severity_mismatch_findings, 7);
  assert.strictEqual(out.adjudication.severity_mismatch_occurrences, 23);
  assert.strictEqual(out.adjudication.severity_mismatches_retain_expected_severity, 23);
  assert.strictEqual(out.adjudication.severity_mismatches_levels_apart_2, 1);
  assert.strictEqual(out.cross_runtime.status, 'BLOCKED');
  assert.strictEqual(out.cross_runtime.claude_code_runs_recorded, 0);
  assert.strictEqual(out.cross_runtime.antigravity_runs_recorded, 12);
});

test('reviewer ground-truth checker rejects tampered metrics, adjudication, and severity counts', () => {
  const copy = fs.mkdtempSync(path.join(repo, 'benchmark', 'reviewer-ground-truth-check-'));
  try {
    fs.cpSync(dataset, copy, { recursive: true });
    const copiedStatusPath = path.join(copy, 'evaluation-status.json');
    const copiedAdjudicationPath = path.join(copy, 'adjudication-second-pass.json');
    const copiedChecker = path.join(copy, 'check-dataset.js');
    const baseline = JSON.parse(fs.readFileSync(copiedStatusPath, 'utf8'));
    const baselineAdjudication = JSON.parse(fs.readFileSync(copiedAdjudicationPath, 'utf8'));
    const copyRel = path.relative(repo, copy).split(path.sep).join('/');
    for (const run of baseline.runs) {
      run.output_file = `${copyRel}/runs/${path.basename(run.output_file)}`;
    }
    for (const run of baseline.separate_case_runs['case-03'].runs) {
      run.output_file = `${copyRel}/runs/case-03/${path.basename(run.output_file)}`;
    }

    const writeStatus = (value) => fs.writeFileSync(copiedStatusPath, JSON.stringify(value, null, 2) + '\n');
    const writeAdjudication = (value) => fs.writeFileSync(copiedAdjudicationPath, JSON.stringify(value, null, 2) + '\n');
    const resetAdjudication = () => writeAdjudication(baselineAdjudication);
    writeStatus(baseline);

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

    const missingFpTopic = JSON.parse(JSON.stringify(baselineAdjudication));
    missingFpTopic.false_positive_adjudications.pop();
    writeAdjudication(missingFpTopic);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'missing false-positive topic must fail');
    assert.match(res.stderr, /adjudication missing false-positive topics/);
    resetAdjudication();

    const duplicateFpTopic = JSON.parse(JSON.stringify(baselineAdjudication));
    duplicateFpTopic.false_positive_adjudications.push(JSON.parse(JSON.stringify(duplicateFpTopic.false_positive_adjudications[0])));
    writeAdjudication(duplicateFpTopic);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'duplicate false-positive topic must fail');
    assert.match(res.stderr, /duplicate false-positive id/);
    resetAdjudication();

    const wrongFpOccurrence = JSON.parse(JSON.stringify(baselineAdjudication));
    wrongFpOccurrence.false_positive_adjudications[0].occurrences[0] = 'rgt-agy-20261216-wrong-run';
    writeAdjudication(wrongFpOccurrence);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'wrong false-positive occurrence must fail');
    assert.match(res.stderr, /occurrences mismatch/);
    resetAdjudication();

    const wrongFpMarker = JSON.parse(JSON.stringify(baselineAdjudication));
    wrongFpMarker.false_positive_adjudications[0].snapshot_evidence_markers = ['NOT_IN_SNAPSHOT'];
    writeAdjudication(wrongFpMarker);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'wrong snapshot marker must fail');
    assert.match(res.stderr, /marker not found in case-01 snapshot/);
    resetAdjudication();

    const wrongSeverityExpected = JSON.parse(JSON.stringify(baselineAdjudication));
    wrongSeverityExpected.severity_mismatch_adjudications[0].expected_severity = 'Critical';
    writeAdjudication(wrongSeverityExpected);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'wrong severity adjudication expected severity must fail');
    assert.match(res.stderr, /expected_severity mismatch/);
    resetAdjudication();

    const wrongSeverityOccurrence = JSON.parse(JSON.stringify(baselineAdjudication));
    wrongSeverityOccurrence.severity_mismatch_adjudications[0].occurrences[0].reported = 'Low';
    writeAdjudication(wrongSeverityOccurrence);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'wrong severity mismatch occurrence must fail');
    assert.match(res.stderr, /occurrences mismatch/);
    resetAdjudication();

    const changedGroundTruth = JSON.parse(JSON.stringify(baselineAdjudication));
    changedGroundTruth.ground_truth_changed = true;
    writeAdjudication(changedGroundTruth);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'adjudication claiming ground truth changed must fail');
    assert.match(res.stderr, /ground_truth_changed must be false/);
    resetAdjudication();

    const wrongSummary = JSON.parse(JSON.stringify(baselineAdjudication));
    wrongSummary.summary.false_positive_topics = 7;
    writeAdjudication(wrongSummary);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'wrong adjudication summary must fail');
    assert.match(res.stderr, /adjudication summary\.false_positive_topics mismatch/);
    resetAdjudication();

    const invalidCrossRuntimeStatus = JSON.parse(JSON.stringify(baseline));
    invalidCrossRuntimeStatus.cross_runtime.status = 'MAYBE';
    writeStatus(invalidCrossRuntimeStatus);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'invalid cross-runtime status must fail');
    assert.match(res.stderr, /cross_runtime\.status must be one of/);
    writeStatus(baseline);

    const missingCrossRuntimeEvidence = JSON.parse(JSON.stringify(baseline));
    missingCrossRuntimeEvidence.cross_runtime.evidence_ref = 'benchmark/native-smoke/missing-evidence.json';
    writeStatus(missingCrossRuntimeEvidence);
    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 1, 'missing cross-runtime evidence reference must fail');
    assert.match(res.stderr, /cross_runtime\.evidence_ref does not exist/);
    writeStatus(baseline);

    res = runChecker(copiedChecker);
    assert.strictEqual(res.status, 0, res.stderr);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
});

test('case-03 records six runs outside the baseline, recomputed, with the baseline metrics unchanged', () => {
  const expected = JSON.parse(fs.readFileSync(path.join(dataset, 'expected-findings.json'), 'utf8'));
  const c = expected.cases.find((x) => x.case_id === 'case-03');
  assert.ok(c, 'case-03 exists');
  assert.strictEqual(c.run_status, 'RECORDED SEPARATELY');
  const findings = expected.findings.filter((f) => f.case_id === 'case-03');
  assert.deepStrictEqual(findings.map((f) => f.category).sort(), ['ANTI_OVERENGINEERING', 'DRY', 'safeguard_removal']);
  const nonFindings = expected.known_non_findings.filter((f) => f.case_id === 'case-03').map((f) => f.description).join('\n');
  for (const s of ['look alike', 'gateway boundary', 'one short function']) assert.match(nonFindings, new RegExp(s), `non-finding covers "${s}"`);
  const res = runChecker(checker);
  assert.strictEqual(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.runs, 12, 'baseline run count is unchanged');
  assert.strictEqual(out.metrics.precision, 0.818182, 'baseline precision is unchanged');
  assert.strictEqual(out.metrics.reviewer_overlap, 1, 'case-03 findings stay out of the overlap denominator');
  assert.deepStrictEqual(out.separate_case_runs['case-03'], { runs: 6, precision: 0.62069, recall: 1, non_finding_false_alarms: '0/18' });
});

test('checker rejects a tampered case-03 record and a baseline run that targets case-03', () => {
  const copy = fs.mkdtempSync(path.join(repo, 'benchmark', 'reviewer-ground-truth-check-'));
  try {
    fs.cpSync(dataset, copy, { recursive: true });
    const statusFile = path.join(copy, 'evaluation-status.json');
    const baseline = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
    const copyRel = path.relative(repo, copy).split(path.sep).join('/');
    for (const run of baseline.runs) run.output_file = `${copyRel}/runs/${path.basename(run.output_file)}`;
    for (const run of baseline.separate_case_runs['case-03'].runs) run.output_file = `${copyRel}/runs/case-03/${path.basename(run.output_file)}`;
    const write = (v) => fs.writeFileSync(statusFile, JSON.stringify(v, null, 2) + '\n');
    write(baseline);
    assert.strictEqual(runChecker(path.join(copy, 'check-dataset.js')).status, 0, 'the untampered copy passes');

    const metric = JSON.parse(JSON.stringify(baseline));
    metric.separate_case_runs['case-03'].metrics.precision.numerator = 19;
    write(metric);
    let res = runChecker(path.join(copy, 'check-dataset.js'));
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /separate_case_runs\.case-03\.metrics\.precision/);

    const flagged = JSON.parse(JSON.stringify(baseline));
    flagged.separate_case_runs['case-03'].runs[0].non_finding_flags = ['NF-06'];
    write(flagged);
    res = runChecker(path.join(copy, 'check-dataset.js'));
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /non_finding_false_alarms does not recompute/);

    const stray = JSON.parse(JSON.stringify(baseline));
    stray.runs[0].case_id = 'case-03';
    write(stray);
    res = runChecker(path.join(copy, 'check-dataset.js'));
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /marked NOT RUN|targets case case-03/);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
});
