#!/usr/bin/env node
// Deterministic integrity checker for the reviewer ground-truth dataset and its recorded runs.
// It validates dataset references, raw run records, adjudication references, and metric arithmetic.
// It does not re-execute reviewers or independently validate adjudication judgments.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const repoRoot = path.resolve(root, '..', '..');
const expectedPath = path.join(root, 'expected-findings.json');
const statusPath = path.join(root, 'evaluation-status.json');
const runsRoot = path.join(root, 'runs');
const errors = [];

const severityRank = { Critical: 4, High: 3, Medium: 2, Low: 1 };
const reviewerRoles = ['spec-compliance-reviewer', 'quality-unslop-reviewer'];
const statusVocabulary = ['VERIFIED', 'PARTIALLY VERIFIED', 'INFERRED', 'NOT RUN', 'NOT AVAILABLE', 'BLOCKED', 'FAILED'];
const coreMetricKeys = [
  'precision',
  'recall',
  'false_positive_rate',
  'severity_accuracy',
  'within_one_level_severity',
  'missed_findings',
  'reviewer_overlap',
  'spec_vs_quality_attribution',
];
const extendedMetricKeys = [...coreMetricKeys, 'evidence_completeness', 'actionability'];

function check(condition, message) {
  if (!condition) errors.push(message);
}

function close(a, b) {
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-6;
}

function round6(n) {
  return Number(n.toFixed(6));
}

function metricValue(numerator, denominator) {
  return denominator === 0 ? null : round6(numerator / denominator);
}

function compareMetric(label, recorded, value, numerator, denominator) {
  if (!recorded || typeof recorded !== 'object') {
    errors.push(`${label} missing`);
    return;
  }
  check(
    recorded.status === 'VERIFIED' || recorded.status === 'PARTIALLY VERIFIED',
    `${label} status must be VERIFIED or PARTIALLY VERIFIED when runs exist`
  );
  if (value !== null) {
    check(close(recorded.value, value), `${label} value mismatch: recorded ${recorded.value}, recomputed ${value}`);
  }
  check(recorded.numerator === numerator, `${label} numerator mismatch: recorded ${recorded.numerator}, recomputed ${numerator}`);
  check(recorded.denominator === denominator, `${label} denominator mismatch: recorded ${recorded.denominator}, recomputed ${denominator}`);
  check(typeof recorded.scope === 'string' && recorded.scope.length > 0, `${label} scope missing`);
}

function findingsSection(response) {
  const start = response.indexOf('FINDINGS:');
  if (start < 0) return '';
  const after = response.slice(start + 'FINDINGS:'.length);
  const end = after.indexOf('NEXT_ACTION:');
  return end < 0 ? after : after.slice(0, end);
}

function countNumberedFindings(section) {
  return (section.match(/^\s*\d+\.\s+\*\*/gm) || []).length;
}

function findingBlocks(section) {
  const blocks = [];
  let current = null;
  for (const line of section.split(/\r?\n/)) {
    if (/^\s*\d+\.\s+\*\*/.test(line)) {
      if (current) blocks.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) blocks.push(current);
  return blocks.map((lines) => lines.join('\n'));
}

const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));

check(expected.schema_version === 1, 'expected-findings schema_version must be 1');
check(status.schema_version === 1, 'evaluation-status schema_version must be 1');
check(expected.dataset_version === status.dataset_version, 'dataset_version mismatch between expected findings and status');
check(expected.dataset_integrity_status === 'VERIFIED', 'expected-findings dataset_integrity_status must be VERIFIED');
check(statusVocabulary.includes(status.status), `evaluation status must be one of: ${statusVocabulary.join(', ')}`);
check(
  expected.native_reviewer_evaluation_status === status.status,
  `expected-findings native_reviewer_evaluation_status (${expected.native_reviewer_evaluation_status}) must match evaluation status (${status.status})`
);
check(typeof status.reason === 'string' && status.reason.length > 0, 'evaluation status reason missing');
check(
  status.expected_findings_ref === 'benchmark/reviewer-ground-truth/expected-findings.json',
  'evaluation status expected_findings_ref must point at the dataset expected-findings.json'
);

const caseIds = new Set();
const snapshotText = new Map();
for (const c of expected.cases || []) {
  check(typeof c.case_id === 'string' && c.case_id.length > 0, 'case_id missing');
  check(!caseIds.has(c.case_id), `duplicate case_id: ${c.case_id}`);
  caseIds.add(c.case_id);
  const snapshotFile = path.join(repoRoot, c.snapshot_path || '');
  check(fs.existsSync(snapshotFile), `missing snapshot: ${c.snapshot_path}`);
  if (fs.existsSync(snapshotFile)) snapshotText.set(c.case_id, fs.readFileSync(snapshotFile, 'utf8'));
}

const findingIds = new Set();
const findingsById = new Map();
const findingsByCase = new Map();
for (const f of expected.findings || []) {
  check(typeof f.id === 'string' && f.id.length > 0, 'finding id missing');
  check(!findingIds.has(f.id), `duplicate finding id: ${f.id}`);
  findingIds.add(f.id);
  findingsById.set(f.id, f);
  check(caseIds.has(f.case_id), `finding ${f.id} references unknown case ${f.case_id}`);
  check(expected.severity_levels.includes(f.expected_severity), `finding ${f.id} has invalid severity ${f.expected_severity}`);
  check(typeof f.title === 'string' && f.title.length > 0, `finding ${f.id} has no title`);
  check(Array.isArray(f.files) && f.files.length > 0, `finding ${f.id} has no files`);
  check(Array.isArray(f.evidence_markers) && f.evidence_markers.length > 0, `finding ${f.id} has no evidence markers`);
  for (const marker of f.evidence_markers || []) {
    check(snapshotText.get(f.case_id)?.includes(marker), `finding ${f.id} marker not found in ${f.case_id} snapshot: ${marker}`);
  }
  if (!findingsByCase.has(f.case_id)) findingsByCase.set(f.case_id, []);
  findingsByCase.get(f.case_id).push(f.id);
}

const nonFindingIds = new Set();
const nonFindingsByCase = new Map();
for (const nf of expected.known_non_findings || []) {
  check(typeof nf.id === 'string' && nf.id.length > 0, 'known_non_finding id missing');
  check(!nonFindingIds.has(nf.id), `duplicate known_non_finding id: ${nf.id}`);
  nonFindingIds.add(nf.id);
  check(caseIds.has(nf.case_id), `known_non_finding ${nf.id} references unknown case ${nf.case_id}`);
  for (const marker of nf.evidence_markers || []) {
    check(snapshotText.get(nf.case_id)?.includes(marker), `known_non_finding ${nf.id} marker not found in ${nf.case_id} snapshot: ${marker}`);
  }
  if (!nonFindingsByCase.has(nf.case_id)) nonFindingsByCase.set(nf.case_id, []);
  nonFindingsByCase.get(nf.case_id).push(nf.id);
}

for (const c of expected.cases || []) {
  const expectedFindings = findingsByCase.get(c.case_id) || [];
  const declared = c.expected_finding_ids || [];
  check(expectedFindings.length === declared.length, `case ${c.case_id} finding count mismatch (${expectedFindings.length} vs ${declared.length})`);
  for (const id of declared) check(findingIds.has(id), `case ${c.case_id} declares missing finding ${id}`);
  for (const id of expectedFindings) check(declared.includes(id), `case ${c.case_id} does not declare finding ${id}`);

  const expectedNonFindings = nonFindingsByCase.get(c.case_id) || [];
  const declaredNon = c.known_non_finding_ids || [];
  check(expectedNonFindings.length === declaredNon.length, `case ${c.case_id} non-finding count mismatch (${expectedNonFindings.length} vs ${declaredNon.length})`);
  for (const id of declaredNon) check(nonFindingIds.has(id), `case ${c.case_id} declares missing non-finding ${id}`);
  for (const id of expectedNonFindings) check(declaredNon.includes(id), `case ${c.case_id} does not declare non-finding ${id}`);
}

const runs = Array.isArray(status.runs) ? status.runs : [];
check(Array.isArray(status.runs), 'evaluation status runs must be an array');

const runIds = new Set();
const conversationIds = new Set();
let rawBlockCount = 0;
let evidenceComplete = 0;
let actionable = 0;

for (const run of runs) {
  if (!run || typeof run !== 'object') {
    errors.push('run record must be an object');
    continue;
  }
  const label = run.run_id || '(run without run_id)';
  check(typeof run.run_id === 'string' && run.run_id.length > 0, `${label}: run_id missing`);
  check(!runIds.has(run.run_id), `${label}: duplicate run_id`);
  runIds.add(run.run_id);
  check(reviewerRoles.includes(run.reviewer), `${label}: unknown reviewer ${run.reviewer}`);
  check(caseIds.has(run.case_id), `${label}: unknown case_id ${run.case_id}`);
  check(typeof run.runtime === 'string' && run.runtime.length > 0, `${label}: runtime missing`);
  check(typeof run.runtime_version === 'string' && run.runtime_version.length > 0, `${label}: runtime_version missing`);
  check(typeof run.model === 'string' && run.model.length > 0, `${label}: model missing`);
  check(typeof run.model_id === 'string' && run.model_id.length > 0, `${label}: model_id missing`);
  check(typeof run.model_evidence === 'string' && run.model_evidence.length > 0, `${label}: model_evidence missing`);
  check(typeof run.harness === 'string' && run.harness.length > 0, `${label}: harness missing`);
  check(typeof run.agent_profile_mode === 'string' && run.agent_profile_mode.length > 0, `${label}: agent_profile_mode missing`);
  check(run.status === 'SUCCESS', `${label}: run status must be SUCCESS`);
  check(typeof run.duration_seconds === 'number' && Number.isFinite(run.duration_seconds) && run.duration_seconds > 0, `${label}: duration_seconds invalid`);
  check(typeof run.finished_at === 'string' && !Number.isNaN(Date.parse(run.finished_at)), `${label}: finished_at invalid`);
  check(typeof run.conversation_id === 'string' && run.conversation_id.length > 0, `${label}: conversation_id missing`);
  check(!conversationIds.has(run.conversation_id), `${label}: duplicate conversation_id`);
  conversationIds.add(run.conversation_id);
  check(typeof run.output_file === 'string' && run.output_file.length > 0, `${label}: output_file missing`);

  const expectedIds = findingsByCase.get(run.case_id) || [];
  check(expectedIds.length > 0, `${label}: case has no expected findings`);

  const matched = Array.isArray(run.matched_finding_ids) ? run.matched_finding_ids : [];
  check(Array.isArray(run.matched_finding_ids), `${label}: matched_finding_ids must be an array`);
  check(new Set(matched).size === matched.length, `${label}: duplicate matched finding id`);
  for (const id of matched) {
    const finding = findingsById.get(id);
    check(!!finding, `${label}: unknown matched finding ${id}`);
    check(finding?.case_id === run.case_id, `${label}: matched finding ${id} belongs to ${finding?.case_id}`);
  }

  const fp = Array.isArray(run.false_positive_ids) ? run.false_positive_ids : [];
  check(Array.isArray(run.false_positive_ids), `${label}: false_positive_ids must be an array`);
  check(new Set(fp).size === fp.length, `${label}: duplicate false-positive id`);
  for (const id of fp) check(typeof id === 'string' && id.length > 0, `${label}: invalid false-positive id`);
  check(Array.isArray(run.false_positive_details), `${label}: false_positive_details must be an array`);
  check(run.false_positive_details?.length === fp.length, `${label}: false-positive detail count mismatch`);
  for (const detail of run.false_positive_details || []) {
    check(fp.includes(detail.id), `${label}: detail ${detail.id} not in false_positive_ids`);
    check(!matched.includes(detail.id), `${label}: ${detail.id} is both matched and false positive`);
    check(typeof detail.title === 'string' && detail.title.length > 0, `${label}: false-positive ${detail.id} has no title`);
    check(typeof detail.note === 'string' && detail.note.length > 0, `${label}: false-positive ${detail.id} has no note`);
  }

  const missed = expectedIds.filter((id) => !matched.includes(id));
  check(
    JSON.stringify(run.missed_finding_ids) === JSON.stringify(missed),
    `${label}: missed_finding_ids mismatch: recorded ${JSON.stringify(run.missed_finding_ids)}, recomputed ${JSON.stringify(missed)}`
  );
  const reported = matched.length + fp.length;
  check(run.reported_finding_count === reported, `${label}: reported_finding_count ${run.reported_finding_count} != ${reported}`);
  check(
    Number.isInteger(run.reported_raw_finding_count) && run.reported_raw_finding_count >= reported,
    `${label}: reported_raw_finding_count invalid`
  );
  if (run.reported_raw_finding_count !== reported) {
    check(
      Array.isArray(run.adjudication_notes) && run.adjudication_notes.length > 0,
      `${label}: raw/reported count differs without an adjudication note`
    );
  }

  check(Array.isArray(run.severity_mismatches), `${label}: severity_mismatches must be an array`);
  const mismatchIds = new Set();
  for (const mismatch of run.severity_mismatches || []) {
    check(typeof mismatch.finding_id === 'string', `${label}: severity mismatch without finding_id`);
    check(!mismatchIds.has(mismatch.finding_id), `${label}: duplicate severity mismatch ${mismatch.finding_id}`);
    mismatchIds.add(mismatch.finding_id);
    check(matched.includes(mismatch.finding_id), `${label}: severity mismatch ${mismatch.finding_id} is not matched`);
    const finding = findingsById.get(mismatch.finding_id);
    check(!!finding, `${label}: severity mismatch references unknown finding ${mismatch.finding_id}`);
    check(expected.severity_levels.includes(mismatch.reported), `${label}: invalid reported severity ${mismatch.reported}`);
    if (finding && expected.severity_levels.includes(mismatch.reported)) {
      const levelsApart = Math.abs(severityRank[mismatch.reported] - severityRank[finding.expected_severity]);
      check(mismatch.expected === finding.expected_severity, `${label}: mismatch expected severity does not match dataset`);
      check(levelsApart > 0, `${label}: ${mismatch.finding_id} is listed as a mismatch but severities match`);
      check(mismatch.levels_apart === levelsApart, `${label}: ${mismatch.finding_id} levels_apart ${mismatch.levels_apart} != ${levelsApart}`);
    }
  }
  const exact = matched.length - (run.severity_mismatches || []).length;
  const within = matched.length - (run.severity_mismatches || []).filter((m) => m.levels_apart > 1).length;
  check(run.severity_exact_matches === exact, `${label}: severity_exact_matches ${run.severity_exact_matches} != ${exact}`);
  check(run.severity_within_one_matches === within, `${label}: severity_within_one_matches ${run.severity_within_one_matches} != ${within}`);

  if (reported > 0) {
    compareMetric(`${label} precision`, run.metrics?.precision, metricValue(matched.length, reported), matched.length, reported);
    compareMetric(`${label} false_positive_rate`, run.metrics?.false_positive_rate, metricValue(fp.length, reported), fp.length, reported);
  }
  if (expectedIds.length > 0) {
    compareMetric(`${label} recall`, run.metrics?.recall, metricValue(matched.length, expectedIds.length), matched.length, expectedIds.length);
    compareMetric(`${label} missed_findings`, run.metrics?.missed_findings, metricValue(missed.length, expectedIds.length), missed.length, expectedIds.length);
  }
  if (matched.length > 0) {
    compareMetric(`${label} severity_accuracy`, run.metrics?.severity_accuracy, metricValue(exact, matched.length), exact, matched.length);
    compareMetric(`${label} within_one_level_severity`, run.metrics?.within_one_level_severity, metricValue(within, matched.length), within, matched.length);
  }

  const outputFile = path.resolve(repoRoot, run.output_file || '');
  check(outputFile.startsWith(runsRoot + path.sep), `${label}: output_file escapes the runs directory`);
  check(fs.existsSync(outputFile), `${label}: output_file missing: ${run.output_file}`);
  if (fs.existsSync(outputFile)) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(outputFile, 'utf8'));
    } catch (error) {
      errors.push(`${label}: output_file is not valid JSON: ${error.message}`);
    }
    if (raw) {
      check(raw.status === 'SUCCESS', `${label}: raw run status is ${raw.status}`);
      check(raw.conversation_id === run.conversation_id, `${label}: raw conversation_id mismatch`);
      check(close(raw.duration_seconds, run.duration_seconds), `${label}: raw duration_seconds mismatch`);
      const usageKeys = ['input_tokens', 'output_tokens', 'thinking_tokens', 'cache_read_tokens', 'total_tokens'];
      for (const key of usageKeys) {
        check(Number.isInteger(raw.usage?.[key]) && raw.usage[key] >= 0, `${label}: raw usage.${key} invalid`);
        check(raw.usage?.[key] === run.usage?.[key], `${label}: usage.${key} mismatch between status and raw run`);
      }
      if (usageKeys.every((key) => Number.isInteger(raw.usage?.[key]))) {
        check(
          raw.usage.total_tokens === raw.usage.input_tokens + raw.usage.output_tokens,
          `${label}: raw total_tokens != input_tokens + output_tokens`
        );
      }
      if (typeof raw.response === 'string') {
        const section = findingsSection(raw.response);
        const rawCount = countNumberedFindings(section);
        check(rawCount === run.reported_raw_finding_count, `${label}: parsed ${rawCount} raw findings, recorded ${run.reported_raw_finding_count}`);
        const blocks = findingBlocks(section);
        check(blocks.length === rawCount, `${label}: parsed ${blocks.length} finding blocks, expected ${rawCount}`);
        rawBlockCount += rawCount;
        for (const block of blocks) {
          const hasEvidence = /evidence\*{0,2}\s*:/i.test(block);
          const hasFile = /review-snapshot\.md|src\/|test\/|public\/|notes\//i.test(block);
          const hasLine = /\bL\d+|line \d+|lines \d+/i.test(block);
          const hasCorrection = /smallest correction\*{0,2}\s*:/i.test(block);
          if (hasEvidence && hasFile && hasLine) evidenceComplete += 1;
          if (hasCorrection) actionable += 1;
        }
      } else {
        errors.push(`${label}: raw response is missing`);
      }
    }
  }
}

const campaignComplete = status.status === 'PARTIALLY VERIFIED' || status.status === 'VERIFIED';

if (runs.length === 0) {
  for (const key of coreMetricKeys) {
    check(
      status.metrics?.[key]?.status === 'NOT RUN' && status.metrics[key].value === null,
      `metric ${key} must be NOT RUN with a null value when no runs exist`
    );
  }
} else {
  check(typeof status.run_environment === 'object' && status.run_environment !== null, 'run_environment missing when runs exist');
  for (const key of ['runtime', 'runtime_version', 'model_label', 'harness', 'agent_profile_mode', 'claude_code', 'antigravity_quota', 'subagent_lifecycle', 'privacy_and_leakage']) {
    check(
      typeof status.run_environment?.[key] === 'string' && status.run_environment[key].length > 0,
      `run_environment.${key} missing`
    );
  }
  check(Array.isArray(status.limitations) && status.limitations.length > 0, 'limitations missing when runs exist');
  for (const limitation of status.limitations || []) {
    check(typeof limitation === 'string' && limitation.length > 0, 'limitation must be a non-empty string');
  }
  for (const key of extendedMetricKeys) {
    check(status.metrics?.[key] !== undefined, `metric ${key} missing when runs exist`);
  }
}

const stability = status.stability && typeof status.stability === 'object' ? status.stability : null;
const declaredRunsPerCell =
  stability && Number.isInteger(stability.runs_per_cell) && stability.runs_per_cell >= 1 ? stability.runs_per_cell : 1;
if (stability) {
  check(Number.isInteger(stability.runs_per_cell) && stability.runs_per_cell >= 1, 'stability.runs_per_cell must be an integer >= 1');
  check(stability.total_runs === runs.length, `stability.total_runs ${stability.total_runs} != recorded runs ${runs.length}`);
  check(typeof stability.scope === 'string' && stability.scope.length > 0, 'stability.scope missing');
}

if (campaignComplete) {
  check(runs.length > 0, 'a completed or partial campaign must record at least one run');
  for (const reviewer of reviewerRoles) {
    for (const caseId of caseIds) {
      const cell = runs.filter((run) => run.reviewer === reviewer && run.case_id === caseId);
      check(
        cell.length === declaredRunsPerCell,
        `campaign cell ${reviewer}/${caseId} must have exactly ${declaredRunsPerCell} run(s), found ${cell.length}`
      );
    }
  }
}

if (runs.length > 0) {
  const totalReported = runs.reduce((n, run) => n + run.reported_finding_count, 0);
  const totalMatched = runs.reduce((n, run) => n + run.matched_finding_ids.length, 0);
  const totalFp = runs.reduce((n, run) => n + run.false_positive_ids.length, 0);
  const totalExact = runs.reduce((n, run) => n + run.severity_exact_matches, 0);
  const totalWithin = runs.reduce((n, run) => n + run.severity_within_one_matches, 0);
  const totalMissed = runs.reduce((n, run) => n + run.missed_finding_ids.length, 0);
  const totalExpected = runs.reduce((n, run) => n + (findingsByCase.get(run.case_id) || []).length, 0);
  const totalRawBlocks = runs.reduce((n, run) => n + run.reported_raw_finding_count, 0);

  check(totalReported === totalMatched + totalFp, 'aggregate reported findings != matched + false positives');
  check(totalMissed === totalExpected - totalMatched, 'aggregate missed findings != expected - matched');
  check(totalRawBlocks === rawBlockCount, `raw block count ${rawBlockCount} != recorded ${totalRawBlocks}`);
  check(evidenceComplete === totalRawBlocks, `evidence completeness ${evidenceComplete}/${totalRawBlocks}`);
  check(actionable === totalRawBlocks, `actionability ${actionable}/${totalRawBlocks}`);

  let shared = 0;
  let specOnly = 0;
  let qualityOnly = 0;
  for (const finding of expected.findings || []) {
    const specMatched = runs.some(
      (run) => run.reviewer === 'spec-compliance-reviewer' && run.case_id === finding.case_id && run.matched_finding_ids.includes(finding.id)
    );
    const qualityMatched = runs.some(
      (run) => run.reviewer === 'quality-unslop-reviewer' && run.case_id === finding.case_id && run.matched_finding_ids.includes(finding.id)
    );
    if (specMatched && qualityMatched) shared += 1;
    else if (specMatched) specOnly += 1;
    else if (qualityMatched) qualityOnly += 1;
  }
  if (campaignComplete) {
    check(shared === (expected.findings || []).length, `campaign complete but only ${shared}/${expected.findings.length} expected findings matched by both roles`);
  }

  if (totalReported > 0) {
    compareMetric('metrics.precision', status.metrics?.precision, metricValue(totalMatched, totalReported), totalMatched, totalReported);
    compareMetric('metrics.false_positive_rate', status.metrics?.false_positive_rate, metricValue(totalFp, totalReported), totalFp, totalReported);
  }
  if (totalExpected > 0) {
    compareMetric('metrics.recall', status.metrics?.recall, metricValue(totalMatched, totalExpected), totalMatched, totalExpected);
    compareMetric('metrics.missed_findings', status.metrics?.missed_findings, metricValue(totalMissed, totalExpected), totalMissed, totalExpected);
  }
  if (totalMatched > 0) {
    compareMetric('metrics.severity_accuracy', status.metrics?.severity_accuracy, metricValue(totalExact, totalMatched), totalExact, totalMatched);
    compareMetric('metrics.within_one_level_severity', status.metrics?.within_one_level_severity, metricValue(totalWithin, totalMatched), totalWithin, totalMatched);
  }
  compareMetric(
    'metrics.reviewer_overlap',
    status.metrics?.reviewer_overlap,
    metricValue(shared, (expected.findings || []).length),
    shared,
    (expected.findings || []).length
  );
  if (totalRawBlocks > 0) {
    compareMetric('metrics.evidence_completeness', status.metrics?.evidence_completeness, metricValue(evidenceComplete, totalRawBlocks), evidenceComplete, totalRawBlocks);
    compareMetric('metrics.actionability', status.metrics?.actionability, metricValue(actionable, totalRawBlocks), actionable, totalRawBlocks);
  }
  const attribution = status.metrics?.spec_vs_quality_attribution;
  check(!!attribution && typeof attribution === 'object', 'metrics.spec_vs_quality_attribution missing');
  if (attribution) {
    check(
      attribution.status === 'VERIFIED' || attribution.status === 'PARTIALLY VERIFIED',
      'metrics.spec_vs_quality_attribution status must be VERIFIED or PARTIALLY VERIFIED when runs exist'
    );
    check(attribution.value?.shared === shared, `attribution shared ${attribution.value?.shared} != ${shared}`);
    check(attribution.value?.spec_only === specOnly, `attribution spec_only ${attribution.value?.spec_only} != ${specOnly}`);
    check(attribution.value?.quality_only === qualityOnly, `attribution quality_only ${attribution.value?.quality_only} != ${qualityOnly}`);
    check(typeof attribution.scope === 'string' && attribution.scope.length > 0, 'attribution scope missing');
  }

  const recomputeCase = (caseId) => {
    const rs = runs.filter((run) => run.case_id === caseId);
    const expectedIds = findingsByCase.get(caseId) || [];
    const reported = rs.reduce((n, run) => n + run.reported_finding_count, 0);
    const matched = rs.reduce((n, run) => n + run.matched_finding_ids.length, 0);
    const fp = rs.reduce((n, run) => n + run.false_positive_ids.length, 0);
    const exact = rs.reduce((n, run) => n + run.severity_exact_matches, 0);
    const within = rs.reduce((n, run) => n + run.severity_within_one_matches, 0);
    const missed = rs.reduce((n, run) => n + run.missed_finding_ids.length, 0);
    const opportunities = expectedIds.length * rs.length;
    const specRuns = rs.filter((run) => run.reviewer === 'spec-compliance-reviewer');
    const qualityRuns = rs.filter((run) => run.reviewer === 'quality-unslop-reviewer');
    const specSet = new Set(specRuns.flatMap((run) => [...run.matched_finding_ids, ...run.false_positive_ids]));
    const qualitySet = new Set(qualityRuns.flatMap((run) => [...run.matched_finding_ids, ...run.false_positive_ids]));
    const intersection = [...specSet].filter((id) => qualitySet.has(id)).length;
    const union = new Set([...specSet, ...qualitySet]).size;
    const both = expectedIds.filter(
      (id) => specRuns.some((run) => run.matched_finding_ids.includes(id)) && qualityRuns.some((run) => run.matched_finding_ids.includes(id))
    ).length;
    return { rs, expectedIds, reported, matched, fp, exact, within, missed, opportunities, intersection, union, both };
  };

  for (const caseId of caseIds) {
    const recorded = status.per_case?.[caseId];
    const actual = recomputeCase(caseId);
    check(!!recorded, `per_case.${caseId} missing`);
    if (!recorded) continue;
    check(recorded.expected_findings === actual.expectedIds.length, `per_case.${caseId} expected_findings mismatch`);
    check(recorded.runs === actual.rs.length, `per_case.${caseId} runs mismatch`);
    check(recorded.matched_opportunities === actual.matched, `per_case.${caseId} matched_opportunities mismatch`);
    check(recorded.expected_opportunities === actual.opportunities, `per_case.${caseId} expected_opportunities mismatch`);
    check(recorded.reported_findings === actual.reported, `per_case.${caseId} reported_findings mismatch`);
    check(recorded.false_positives === actual.fp, `per_case.${caseId} false_positives mismatch`);
    check(recorded.missed_findings === actual.missed, `per_case.${caseId} missed_findings mismatch`);
    if (actual.reported > 0) {
      compareMetric(`per_case.${caseId}.precision`, recorded.precision, metricValue(actual.matched, actual.reported), actual.matched, actual.reported);
      compareMetric(`per_case.${caseId}.false_positive_rate`, recorded.false_positive_rate, metricValue(actual.fp, actual.reported), actual.fp, actual.reported);
    }
    if (actual.opportunities > 0) {
      compareMetric(`per_case.${caseId}.recall`, recorded.recall, metricValue(actual.matched, actual.opportunities), actual.matched, actual.opportunities);
    }
    if (actual.matched > 0) {
      compareMetric(`per_case.${caseId}.severity_accuracy`, recorded.severity_accuracy, metricValue(actual.exact, actual.matched), actual.exact, actual.matched);
      compareMetric(`per_case.${caseId}.within_one_level_severity`, recorded.within_one_level_severity, metricValue(actual.within, actual.matched), actual.within, actual.matched);
    }
    compareMetric(
      `per_case.${caseId}.reviewer_overlap.expected_finding_overlap`,
      recorded.reviewer_overlap?.expected_finding_overlap,
      metricValue(actual.both, actual.expectedIds.length),
      actual.both,
      actual.expectedIds.length
    );
    compareMetric(
      `per_case.${caseId}.reviewer_overlap.reported_set_jaccard`,
      recorded.reviewer_overlap?.reported_set_jaccard,
      metricValue(actual.intersection, actual.union),
      actual.intersection,
      actual.union
    );
  }

  for (const reviewer of reviewerRoles) {
    const recorded = status.per_reviewer?.[reviewer];
    const rs = runs.filter((run) => run.reviewer === reviewer);
    const reported = rs.reduce((n, run) => n + run.reported_finding_count, 0);
    const matched = rs.reduce((n, run) => n + run.matched_finding_ids.length, 0);
    const fp = rs.reduce((n, run) => n + run.false_positive_ids.length, 0);
    const exact = rs.reduce((n, run) => n + run.severity_exact_matches, 0);
    const within = rs.reduce((n, run) => n + run.severity_within_one_matches, 0);
    const missed = rs.reduce((n, run) => n + run.missed_finding_ids.length, 0);
    const opportunities = rs.reduce((n, run) => n + (findingsByCase.get(run.case_id) || []).length, 0);
    check(!!recorded, `per_reviewer.${reviewer} missing`);
    if (!recorded) continue;
    check(recorded.cases === rs.length, `per_reviewer.${reviewer} cases mismatch`);
    check(recorded.matched_opportunities === matched, `per_reviewer.${reviewer} matched_opportunities mismatch`);
    check(recorded.expected_opportunities === opportunities, `per_reviewer.${reviewer} expected_opportunities mismatch`);
    check(recorded.reported_findings === reported, `per_reviewer.${reviewer} reported_findings mismatch`);
    check(recorded.false_positives === fp, `per_reviewer.${reviewer} false_positives mismatch`);
    check(recorded.missed_findings === missed, `per_reviewer.${reviewer} missed_findings mismatch`);
    if (reported > 0) {
      compareMetric(`per_reviewer.${reviewer}.precision`, recorded.precision, metricValue(matched, reported), matched, reported);
      compareMetric(`per_reviewer.${reviewer}.false_positive_rate`, recorded.false_positive_rate, metricValue(fp, reported), fp, reported);
    }
    if (opportunities > 0) {
      compareMetric(`per_reviewer.${reviewer}.recall`, recorded.recall, metricValue(matched, opportunities), matched, opportunities);
    }
    if (matched > 0) {
      compareMetric(`per_reviewer.${reviewer}.severity_accuracy`, recorded.severity_accuracy, metricValue(exact, matched), exact, matched);
      compareMetric(`per_reviewer.${reviewer}.within_one_level_severity`, recorded.within_one_level_severity, metricValue(within, matched), within, matched);
    }
  }

  const totals = status.totals;
  check(!!totals && typeof totals === 'object', 'totals missing');
  if (totals) {
    check(totals.expected_finding_opportunities === totalExpected, `totals.expected_finding_opportunities ${totals.expected_finding_opportunities} != ${totalExpected}`);
    check(totals.matched_opportunities === totalMatched, `totals.matched_opportunities ${totals.matched_opportunities} != ${totalMatched}`);
    check(totals.raw_numbered_finding_blocks === totalRawBlocks, `totals.raw_numbered_finding_blocks ${totals.raw_numbered_finding_blocks} != ${totalRawBlocks}`);
    check(totals.reported_findings === totalReported, `totals.reported_findings ${totals.reported_findings} != ${totalReported}`);
    check(totals.false_positives === totalFp, `totals.false_positives ${totals.false_positives} != ${totalFp}`);
    check(totals.missed_findings === totalMissed, `totals.missed_findings ${totals.missed_findings} != ${totalMissed}`);
    check(totals.exact_severity_matches === totalExact, `totals.exact_severity_matches ${totals.exact_severity_matches} != ${totalExact}`);
    check(totals.within_one_severity_matches === totalWithin, `totals.within_one_severity_matches ${totals.within_one_severity_matches} != ${totalWithin}`);
  }
}

if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}

const summaryMetrics = {};
for (const key of extendedMetricKeys) {
  const metric = status.metrics?.[key];
  if (!metric) continue;
  summaryMetrics[key] = metric.value;
}

console.log(
  JSON.stringify(
    {
      ok: true,
      status: 'VERIFIED',
      dataset_version: expected.dataset_version,
      cases: (expected.cases || []).length,
      expected_findings: (expected.findings || []).length,
      known_non_findings: (expected.known_non_findings || []).length,
      evaluation_status: status.status,
      runs: runs.length,
      metrics: summaryMetrics,
      scope:
        'deterministic dataset and run-record integrity; metric arithmetic recomputed from recorded raw runs; reviewer accuracy remains partial when the campaign uses declared repeated runs per reviewer-case cell on one runtime/model and main-agent role variants',
    },
    null,
    2
  )
);
