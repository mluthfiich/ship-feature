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
    for (const [cid, sep] of Object.entries(baseline.separate_case_runs)) {
      for (const run of sep.runs) run.output_file = `${copyRel}/runs/${cid}/${path.basename(run.output_file)}`;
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

test('case-04 records six runs outside the baseline, recomputed, with one known non-finding flagged', () => {
  const expected = JSON.parse(fs.readFileSync(path.join(dataset, 'expected-findings.json'), 'utf8'));
  const c = expected.cases.find((x) => x.case_id === 'case-04');
  assert.ok(c && c.run_status === 'RECORDED SEPARATELY');
  assert.deepStrictEqual(expected.findings.filter((f) => f.case_id === 'case-04').map((f) => f.id), ['RGT-16', 'RGT-17', 'RGT-18', 'RGT-19']);
  assert.strictEqual(expected.known_non_findings.filter((f) => f.case_id === 'case-04').length, 3);
  const res = runChecker(checker);
  assert.strictEqual(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.runs, 12, 'baseline run count is unchanged');
  assert.strictEqual(out.metrics.precision, 0.818182, 'baseline precision is unchanged');
  assert.deepStrictEqual(out.separate_case_runs['case-04'], { runs: 6, precision: 0.489796, recall: 1, non_finding_false_alarms: '1/18' });
});

test('checker rejects a tampered case-03 record and a baseline run that targets case-03', () => {
  const copy = fs.mkdtempSync(path.join(repo, 'benchmark', 'reviewer-ground-truth-check-'));
  try {
    fs.cpSync(dataset, copy, { recursive: true });
    const statusFile = path.join(copy, 'evaluation-status.json');
    const baseline = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
    const copyRel = path.relative(repo, copy).split(path.sep).join('/');
    for (const run of baseline.runs) run.output_file = `${copyRel}/runs/${path.basename(run.output_file)}`;
    for (const [cid, sep] of Object.entries(baseline.separate_case_runs)) for (const run of sep.runs) run.output_file = `${copyRel}/runs/${cid}/${path.basename(run.output_file)}`;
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

// Mutation tests: each mutation breaks one property of a copied dataset and the checker must reject it.
// The checker validates structure and arithmetic; it does not judge the adjudicator's reasoning.
function mutate(fn) {
  const copy = fs.mkdtempSync(path.join(repo, 'benchmark', 'reviewer-ground-truth-check-'));
  try {
    fs.cpSync(dataset, copy, { recursive: true });
    const rel = path.relative(repo, copy).split(path.sep).join('/');
    const readJson = (n) => JSON.parse(fs.readFileSync(path.join(copy, n), 'utf8'));
    const status = readJson('evaluation-status.json');
    const exp = readJson('expected-findings.json');
    const adj = readJson('adjudication-case-03.json');
    const adj2 = readJson('adjudication-case-03-second.json');
    const adj4 = readJson('adjudication-case-04.json');
    for (const run of status.runs) run.output_file = `${rel}/runs/${path.basename(run.output_file)}`;
    for (const [cid, sep] of Object.entries(status.separate_case_runs)) for (const run of sep.runs) run.output_file = `${rel}/runs/${cid}/${path.basename(run.output_file)}`;
    fn({ status, exp, adj, adj2, adj4, copy, rel });
    for (const [n, v] of [['evaluation-status.json', status], ['expected-findings.json', exp], ['adjudication-case-03.json', adj], ['adjudication-case-03-second.json', adj2], ['adjudication-case-04.json', adj4]]) {
      fs.writeFileSync(path.join(copy, n), JSON.stringify(v, null, 2) + '\n');
    }
    return runChecker(path.join(copy, 'check-dataset.js'));
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

const MUTATIONS = [
  ['an untouched copy passes', () => {}, 0, null],
  ['a missing raw report', ({ copy }) => fs.rmSync(path.join(copy, 'runs', 'case-03', 'spec-compliance-reviewer-r1.md')), 1, /output_file missing/],
  ['a duplicate case-03 run id', ({ status }) => { const r = status.separate_case_runs['case-03'].runs; r[1].run_id = r[0].run_id; }, 1, /run_id missing or duplicate/],
  ['a duplicate baseline conversation id', ({ status }) => { status.runs[1].conversation_id = status.runs[0].conversation_id; }, 1, /duplicate conversation_id/],
  ['a duplicate case-03 conversation id', ({ status }) => { const r = status.separate_case_runs['case-03'].runs; r[0].conversation_id = 'x'; r[1].conversation_id = 'x'; }, 1, /duplicate conversation_id/],
  ['a finding linked to the wrong case', ({ status }) => { status.separate_case_runs['case-03'].runs[0].matched_finding_ids[0] = 'RGT-01'; }, 1, /matched ids must be unique seeded findings/],
  ['an invalid severity', ({ status }) => { status.separate_case_runs['case-03'].runs[0].severity_mismatches[0].reported = 'Severe'; }, 1, /does not recompute|bad severity mismatch/],
  ['a missing evidence marker', ({ exp }) => { exp.findings.find((f) => f.id === 'RGT-13').evidence_markers[0] = 'text that is not in the snapshot'; }, 1, /marker not found/],
  ['a changed snapshot without a matching hash', ({ copy, exp, rel }) => {
    const p = path.join(copy, 'cases', 'case-03-engineering-principles', 'snapshot.md');
    fs.appendFileSync(p, '\nan extra line\n');
    exp.cases.find((c) => c.case_id === 'case-03').snapshot_path = `${rel}/cases/case-03-engineering-principles/snapshot.md`;
  }, 1, /snapshot_sha256/],
  ['a missing adjudication topic', ({ adj }) => { adj.topics.pop(); }, 1, /adjudication must cover exactly the unmatched findings|summary counts do not recompute/],
  ['a duplicate adjudication topic', ({ adj }) => { adj.topics.push(JSON.parse(JSON.stringify(adj.topics[0]))); }, 1, /duplicate topic/],
  ['an invalid adjudication classification', ({ adj }) => { adj.topics[0].classification = 'plausible_maybe'; }, 1, /invalid classification/],
  ['an adjudication that changes the ground truth', ({ adj }) => { adj.ground_truth_changed = true; }, 1, /must not change ground truth/],
  ['an incorrect adjudicated denominator', ({ adj }) => { adj.adjudicated_metrics.all_runs.reported = 28; }, 1, /adjudicated_metrics.all_runs does not recompute/],
  ['an incorrect case-03 metric denominator', ({ status }) => { status.separate_case_runs['case-03'].metrics.precision.denominator = 30; }, 1, /metrics.precision/],
  ['a prompt revision that differs within one role', ({ status }) => { status.separate_case_runs['case-03'].runs[1].prompt_sha256 = 'f'.repeat(64); }, 1, /prompt_sha256 differs/],
  ['a missing baseline model provenance field', ({ status }) => { delete status.runs[0].model_id; }, 1, /model_id missing/],
  ['a case-04 metric denominator that does not recompute', ({ status }) => { status.separate_case_runs['case-04'].metrics.precision.denominator = 50; }, 1, /metrics.precision/],
  ['a case-04 run that flags a non-finding the metrics do not count', ({ status }) => { status.separate_case_runs['case-04'].runs[1].non_finding_flags = ['NF-09']; }, 1, /non_finding_false_alarms/],
  ['a case-04 run linked to a case-03 finding', ({ status }) => { status.separate_case_runs['case-04'].runs[0].matched_finding_ids[0] = 'RGT-13'; }, 1, /matched ids must be unique seeded findings/],
  ['a changed case-04 snapshot hash', ({ status }) => { status.separate_case_runs['case-04'].runs[2].snapshot_sha256 = 'b'.repeat(64); }, 1, /snapshot_sha256/],
  ['a NOT RUN case that still has run records', ({ exp }) => { exp.cases.find((c) => c.case_id === 'case-03').run_status = 'NOT RUN'; }, 1, /NOT RUN but has a separate run record/],
  ['a baseline run that targets case-03', ({ status }) => { status.runs[0].case_id = 'case-03'; }, 1, /targets case case-03/],
  ['a blocked campaign that still reports runs', ({ status, exp }) => { status.status = 'BLOCKED'; exp.native_reviewer_evaluation_status = 'BLOCKED'; }, 1, /cannot record 12 run/],
  ['a case-04 verdict flipped without updating the summary', ({ adj4 }) => { adj4.topics.find((t) => t.id === 'FP-C04-04').classification = 'valid_additional_finding'; adj4.topics.find((t) => t.id === 'FP-C04-04').adjudicated_severity = 'Low'; }, 1, /does not recompute/],
  ['a case-04 adjudication that drops a topic', ({ adj4 }) => { adj4.topics.pop(); }, 1, /must cover exactly the unmatched findings|summary counts do not recompute/],
  ['a case-04 adjudication that changes the ground truth', ({ adj4 }) => { adj4.ground_truth_changed = true; }, 1, /adjudication-case-04: must not change ground truth/],
  ['a case-04 adjudicated precision that was inflated', ({ adj4 }) => { adj4.adjudicated_metrics.all_runs.adjudicated_precision = 0.99; }, 1, /adjudicated_metrics.all_runs does not recompute/],
  ['a case-04 evidence marker that is not in the snapshot', ({ adj4 }) => { adj4.topics[0].evidence_markers[0] = 'text that is not in the snapshot'; }, 1, /evidence marker not found/],
  ['a case-04 severity proposal applied to a different label than the dataset', ({ adj4 }) => { adj4.severity_review.findings[0].original_label = 'Low'; }, 1, /original_label differs/],
  ['a second adjudication with a missing topic', ({ adj2 }) => { adj2.topics.pop(); }, 1, /topics do not match/],
  ['a second adjudication whose agreement was inflated', ({ adj2 }) => { adj2.agreement.severity_on_topics_valid_in_both.agree = 2; }, 1, /agreement does not recompute/],
  ['a second adjudication that flips a verdict but keeps the old agreement', ({ adj2 }) => { adj2.topics[2].classification = 'valid_additional_finding'; }, 1, /agreement does not recompute|precision does not recompute/],
  ['a second adjudication by the first adjudicator', ({ adj, adj2 }) => { adj2.adjudicator = adj.adjudicator; }, 1, /independence statement missing or the adjudicator is the first one/],
  ['a second adjudication with a different snapshot hash', ({ adj2 }) => { adj2.snapshot_sha256 = 'a'.repeat(64); }, 1, /second: case_id or snapshot_sha256 mismatch/],
];

for (const [name, fn, code, pattern] of MUTATIONS) {
  test(`dataset checker: ${name}`, () => {
    const res = mutate(fn);
    assert.strictEqual(res.status, code, `${name}: expected exit ${code}, got ${res.status}: ${res.stderr.slice(0, 300)}`);
    if (pattern) assert.match(res.stderr, pattern);
  });
}
