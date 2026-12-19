#!/usr/bin/env node
// Deterministic integrity checker for the reviewer ground-truth dataset and its recorded runs.
// It validates dataset references, raw run records, adjudication references, and metric arithmetic.
// It does not re-execute reviewers or independently validate adjudication judgments.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = __dirname;
const repoRoot = path.resolve(root, '..', '..');
const expectedPath = path.join(root, 'expected-findings.json');
const statusPath = path.join(root, 'evaluation-status.json');
const adjudicationPath = path.join(root, 'adjudication-second-pass.json');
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

// A case flagged run_status NOT RUN (no runs yet) or RECORDED SEPARATELY (runs in
// status.separate_case_runs) is outside the baseline campaign: it is excluded from the per-cell
// run requirement and the overlap denominator, and no baseline run may point at it.
const unrunCaseIds = new Set((expected.cases || []).filter((c) => c.run_status === 'NOT RUN' || c.run_status === 'RECORDED SEPARATELY').map((c) => c.case_id));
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

const fpOccurrencesById = new Map();
const severityOccurrencesById = new Map();
for (const run of runs) {
  for (const detail of run.false_positive_details || []) {
    if (!fpOccurrencesById.has(detail.id)) {
      fpOccurrencesById.set(detail.id, { caseIds: new Set(), titles: new Set(), notes: new Set(), runIds: [] });
    }
    const entry = fpOccurrencesById.get(detail.id);
    entry.caseIds.add(run.case_id);
    entry.titles.add(detail.title);
    entry.notes.add(detail.note);
    entry.runIds.push(run.run_id);
  }
  for (const mismatch of run.severity_mismatches || []) {
    if (!severityOccurrencesById.has(mismatch.finding_id)) severityOccurrencesById.set(mismatch.finding_id, []);
    severityOccurrencesById.get(mismatch.finding_id).push({
      run_id: run.run_id,
      reported: mismatch.reported,
      levels_apart: mismatch.levels_apart,
    });
  }
}

const adjudicationRef = 'benchmark/reviewer-ground-truth/adjudication-second-pass.json';
let adjudication = null;
if (!fs.existsSync(adjudicationPath)) {
  errors.push(`missing adjudication file: ${adjudicationRef}`);
} else {
  try {
    adjudication = JSON.parse(fs.readFileSync(adjudicationPath, 'utf8'));
  } catch (error) {
    errors.push(`adjudication file is not valid JSON: ${error.message}`);
  }
}

let adjudicationSummary = null;
if (adjudication) {
  check(adjudication.schema_version === 1, 'adjudication schema_version must be 1');
  check(adjudication.dataset_version === status.dataset_version, 'adjudication dataset_version mismatch');
  check(typeof adjudication.adjudicated_at === 'string' && !Number.isNaN(Date.parse(adjudication.adjudicated_at)), 'adjudication.adjudicated_at invalid');
  check(typeof adjudication.mode === 'string' && adjudication.mode.length > 0, 'adjudication.mode missing');
  check(typeof adjudication.scope === 'string' && adjudication.scope.length > 0, 'adjudication.scope missing');
  check(typeof adjudication.rationale_note === 'string' || typeof adjudication.adjudicator === 'string', 'adjudication.adjudicator missing');
  check(adjudication.ground_truth_changed === false, 'adjudication.ground_truth_changed must be false');
  check(adjudication.metrics_changed === false, 'adjudication.metrics_changed must be false');
  const taxonomyCategories = new Set(expected.finding_taxonomy?.categories || []);
  check(taxonomyCategories.has('valid_additional_finding'), 'taxonomy missing valid_additional_finding');

  const fpList = Array.isArray(adjudication.false_positive_adjudications) ? adjudication.false_positive_adjudications : [];
  check(Array.isArray(adjudication.false_positive_adjudications), 'adjudication.false_positive_adjudications must be an array');
  const seenFp = new Set();
  for (const entry of fpList) {
    if (!entry || typeof entry !== 'object') {
      errors.push('adjudication false-positive entry must be an object');
      continue;
    }
    const id = entry.false_positive_id;
    check(typeof id === 'string' && id.length > 0, 'adjudication false-positive entry missing id');
    check(!seenFp.has(id), `adjudication duplicate false-positive id: ${id}`);
    seenFp.add(id);
    const recorded = fpOccurrencesById.get(id);
    check(!!recorded, `adjudication unknown false-positive id: ${id}`);
    if (!recorded) continue;
    check(entry.case_id === [...recorded.caseIds][0], `adjudication ${id} case_id mismatch`);
    check(entry.title === [...recorded.titles][0], `adjudication ${id} title mismatch`);
    check(Array.isArray(entry.occurrences) && entry.occurrences.every((x) => typeof x === 'string' && x.length > 0), `adjudication ${id} occurrences invalid`);
    check(entry.occurrence_count === (entry.occurrences || []).length, `adjudication ${id} occurrence_count mismatch`);
    const sortedRecordedRuns = [...recorded.runIds].sort();
    const sortedEntryRuns = [...(entry.occurrences || [])].sort();
    check(JSON.stringify(sortedEntryRuns) === JSON.stringify(sortedRecordedRuns), `adjudication ${id} occurrences mismatch`);
    const snapshotTextForCase = snapshotText.get(entry.case_id);
    const expectedSnapshot = (expected.cases || []).find((c) => c.case_id === entry.case_id)?.snapshot_path;
    check(typeof entry.snapshot_ref === 'string' && entry.snapshot_ref === expectedSnapshot, `adjudication ${id} snapshot_ref mismatch`);
    check(Array.isArray(entry.snapshot_evidence_markers) && entry.snapshot_evidence_markers.length > 0, `adjudication ${id} snapshot_evidence_markers missing`);
    for (const marker of entry.snapshot_evidence_markers || []) {
      check(typeof marker === 'string' && marker.length > 0 && !!snapshotTextForCase && snapshotTextForCase.includes(marker), `adjudication ${id} marker not found in ${entry.case_id} snapshot: ${marker}`);
    }
    check(taxonomyCategories.has(entry.classification), `adjudication ${id} classification not in taxonomy: ${entry.classification}`);
    check(entry.classification === 'valid_additional_finding', `adjudication ${id} classification must be valid_additional_finding`);
    check(entry.decision === 'valid_additional_finding', `adjudication ${id} decision must be valid_additional_finding`);
    check(typeof entry.rationale === 'string' && entry.rationale.length > 0, `adjudication ${id} rationale missing`);
  }
  const missingFp = [...fpOccurrencesById.keys()].filter((id) => !seenFp.has(id)).sort();
  check(missingFp.length === 0, `adjudication missing false-positive topics: ${missingFp.join(', ')}`);
  check(fpList.length === fpOccurrencesById.size, `adjudication false-positive topic count ${fpList.length} != recorded ${fpOccurrencesById.size}`);

  const sevList = Array.isArray(adjudication.severity_mismatch_adjudications) ? adjudication.severity_mismatch_adjudications : [];
  check(Array.isArray(adjudication.severity_mismatch_adjudications), 'adjudication.severity_mismatch_adjudications must be an array');
  const seenSev = new Set();
  for (const entry of sevList) {
    if (!entry || typeof entry !== 'object') {
      errors.push('adjudication severity entry must be an object');
      continue;
    }
    const id = entry.finding_id;
    check(typeof id === 'string' && id.length > 0, 'adjudication severity entry missing finding_id');
    check(!seenSev.has(id), `adjudication duplicate severity finding id: ${id}`);
    seenSev.add(id);
    const recorded = severityOccurrencesById.get(id);
    const finding = findingsById.get(id);
    check(!!recorded, `adjudication unknown severity finding id: ${id}`);
    check(!!finding, `adjudication severity finding missing from dataset: ${id}`);
    if (!recorded || !finding) continue;
    check(entry.case_id === finding.case_id, `adjudication ${id} case_id mismatch`);
    check(entry.expected_severity === finding.expected_severity, `adjudication ${id} expected_severity mismatch`);
    check(entry.decision === 'retain_expected_severity', `adjudication ${id} decision must be retain_expected_severity`);
    check(typeof entry.rationale === 'string' && entry.rationale.length > 0, `adjudication ${id} rationale missing`);
    const occurrences = Array.isArray(entry.occurrences) ? entry.occurrences : [];
    check(Array.isArray(entry.occurrences) && occurrences.every((o) => o && typeof o.run_id === 'string' && typeof o.reported === 'string' && Number.isInteger(o.levels_apart)), `adjudication ${id} occurrences invalid`);
    check(entry.occurrence_count === occurrences.length, `adjudication ${id} occurrence_count mismatch`);
    const keyOf = (o) => `${o.run_id}|${o.reported}|${o.levels_apart}`;
    const recordedKeys = recorded.map(keyOf).sort();
    const entryKeys = occurrences.map(keyOf).sort();
    check(JSON.stringify(entryKeys) === JSON.stringify(recordedKeys), `adjudication ${id} occurrences mismatch`);
    const expectedReportedSeverities = [...new Set(recorded.map((o) => o.reported))].sort();
    check(Array.isArray(entry.reported_severities) && JSON.stringify([...entry.reported_severities].sort()) === JSON.stringify(expectedReportedSeverities), `adjudication ${id} reported_severities mismatch`);
    const levels2 = recorded.filter((o) => o.levels_apart > 1).length;
    check(entry.levels_apart_2_occurrences === levels2, `adjudication ${id} levels_apart_2_occurrences mismatch`);
  }
  const missingSev = [...severityOccurrencesById.keys()].filter((id) => !seenSev.has(id)).sort();
  check(missingSev.length === 0, `adjudication missing severity finding ids: ${missingSev.join(', ')}`);
  check(sevList.length === severityOccurrencesById.size, `adjudication severity finding count ${sevList.length} != recorded ${severityOccurrencesById.size}`);

  const recomputedSummary = {
    false_positive_topics: fpOccurrencesById.size,
    false_positive_occurrences: [...fpOccurrencesById.values()].reduce((n, x) => n + x.runIds.length, 0),
    false_positive_occurrences_valid_additional_finding: fpList.reduce(
      (n, entry) => n + (entry.classification === 'valid_additional_finding' ? entry.occurrence_count || 0 : 0),
      0
    ),
    severity_mismatch_findings: severityOccurrencesById.size,
    severity_mismatch_occurrences: [...severityOccurrencesById.values()].reduce((n, x) => n + x.length, 0),
    severity_mismatches_retain_expected_severity: sevList.reduce(
      (n, entry) => n + (entry.decision === 'retain_expected_severity' ? entry.occurrence_count || 0 : 0),
      0
    ),
    severity_mismatches_levels_apart_2: [...severityOccurrencesById.values()].reduce(
      (n, list) => n + list.filter((o) => o.levels_apart > 1).length,
      0
    ),
  };
  for (const [key, value] of Object.entries(recomputedSummary)) {
    check(adjudication.summary?.[key] === value, `adjudication summary.${key} mismatch: recorded ${adjudication.summary?.[key]}, recomputed ${value}`);
  }
  adjudicationSummary = {
    status: status.adjudication?.status,
    ref: adjudicationRef,
    ground_truth_changed: adjudication.ground_truth_changed,
    metrics_changed: adjudication.metrics_changed,
    ...recomputedSummary,
  };

  const statusAdj = status.adjudication;
  check(!!statusAdj && typeof statusAdj === 'object', 'evaluation status adjudication block missing');
  if (statusAdj) {
    check(['VERIFIED', 'PARTIALLY VERIFIED'].includes(statusAdj.status), 'evaluation status adjudication.status must be VERIFIED or PARTIALLY VERIFIED');
    check(statusAdj.ref === adjudicationRef, `evaluation status adjudication.ref must be ${adjudicationRef}`);
    check(statusAdj.ground_truth_changed === false, 'evaluation status adjudication.ground_truth_changed must be false');
    check(statusAdj.metrics_changed === false, 'evaluation status adjudication.metrics_changed must be false');
    for (const [key, value] of Object.entries(recomputedSummary)) {
      check(statusAdj.summary?.[key] === value, `evaluation status adjudication.summary.${key} mismatch: recorded ${statusAdj.summary?.[key]}, recomputed ${value}`);
    }
  }
}

const crossRuntime = status.cross_runtime && typeof status.cross_runtime === 'object' ? status.cross_runtime : null;
if (runs.length > 0) {
  check(!!crossRuntime, 'cross_runtime missing when runs exist');
}
let crossRuntimeSummary = null;
if (crossRuntime) {
  check(statusVocabulary.includes(crossRuntime.status), `cross_runtime.status must be one of: ${statusVocabulary.join(', ')}`);
  check(typeof crossRuntime.scope === 'string' && crossRuntime.scope.length > 0, 'cross_runtime.scope missing');
  if (crossRuntime.status === 'BLOCKED' || crossRuntime.status === 'NOT RUN' || crossRuntime.status === 'FAILED') {
    check(typeof crossRuntime.blocker === 'string' && crossRuntime.blocker.length > 0, 'cross_runtime.blocker missing');
    check(typeof crossRuntime.evidence_ref === 'string' && crossRuntime.evidence_ref.length > 0, 'cross_runtime.evidence_ref missing');
  }
  if (typeof crossRuntime.evidence_ref === 'string' && crossRuntime.evidence_ref.length > 0) {
    const evidenceFile = path.resolve(repoRoot, crossRuntime.evidence_ref);
    check(fs.existsSync(evidenceFile), `cross_runtime.evidence_ref does not exist: ${crossRuntime.evidence_ref}`);
  }
  const claudeRuns = runs.filter((run) => /claude/i.test(run.runtime)).length;
  const antigravityRuns = runs.filter((run) => /antigravity/i.test(run.runtime)).length;
  check(crossRuntime.claude_code_runs_recorded === claudeRuns, `cross_runtime.claude_code_runs_recorded ${crossRuntime.claude_code_runs_recorded} != ${claudeRuns}`);
  check(crossRuntime.antigravity_runs_recorded === antigravityRuns, `cross_runtime.antigravity_runs_recorded ${crossRuntime.antigravity_runs_recorded} != ${antigravityRuns}`);
  crossRuntimeSummary = {
    status: crossRuntime.status,
    blocker: crossRuntime.blocker,
    evidence_ref: crossRuntime.evidence_ref,
    claude_code_runs_recorded: crossRuntime.claude_code_runs_recorded,
    antigravity_runs_recorded: crossRuntime.antigravity_runs_recorded,
  };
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

check(campaignComplete || runs.length === 0, `evaluation status ${status.status} cannot record ${runs.length} run(s): only a VERIFIED or PARTIALLY VERIFIED campaign records runs`);
if (campaignComplete) {
  check(runs.length > 0, 'a completed or partial campaign must record at least one run');
  for (const reviewer of reviewerRoles) {
    for (const caseId of caseIds) {
      if (unrunCaseIds.has(caseId)) continue;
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

  for (const run of runs) check(!unrunCaseIds.has(run.case_id), `run ${run.run_id || ''} targets case ${run.case_id} marked NOT RUN`);
  const scoredFindings = (expected.findings || []).filter((f) => !unrunCaseIds.has(f.case_id));
  let shared = 0;
  let specOnly = 0;
  let qualityOnly = 0;
  for (const finding of scoredFindings) {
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
    check(shared === scoredFindings.length, `campaign complete but only ${shared}/${scoredFindings.length} scored findings matched by both roles`);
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
    metricValue(shared, scoredFindings.length),
    shared,
    scoredFindings.length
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
    if (unrunCaseIds.has(caseId)) continue;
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

// Cases recorded outside the baseline campaign: counts, severities, and metrics are recomputed.
for (const c of expected.cases || []) {
  const has = !!status.separate_case_runs?.[c.case_id];
  if (c.run_status === 'NOT RUN') check(!has, `case ${c.case_id} is NOT RUN but has a separate run record`);
  if (c.run_status === 'RECORDED SEPARATELY') check(has, `case ${c.case_id} is RECORDED SEPARATELY but has no record`);
}
const separateSummary = {};
// A second adjudication must cover the same topics as the first and its agreement figures must recompute from the two files.
function validateSecondAdjudication(caseId, rec, snapshotHash) {
  const label = `adjudication-${caseId}-second`;
  const file = path.join(root, `adjudication-${caseId}-second.json`);
  check(rec.second_adjudication_ref === `benchmark/reviewer-ground-truth/adjudication-${caseId}-second.json` && fs.existsSync(file), `${label}: file missing or second_adjudication_ref wrong`);
  if (!fs.existsSync(file)) return;
  let b; let a;
  try { b = JSON.parse(fs.readFileSync(file, 'utf8')); a = JSON.parse(fs.readFileSync(path.join(root, `adjudication-${caseId}.json`), 'utf8')); } catch (e) { errors.push(`${label}: invalid JSON: ${e.message}`); return; }
  check(b.case_id === caseId && b.snapshot_sha256 === snapshotHash, `${label}: case_id or snapshot_sha256 mismatch`);
  check(b.ground_truth_changed === false && b.protocol_metrics_changed === false, `${label}: must not change ground truth or protocol metrics`);
  check(typeof b.independence === 'string' && b.independence.length > 0 && typeof b.adjudicator === 'string' && b.adjudicator !== a.adjudicator, `${label}: independence statement missing or the adjudicator is the first one`);
  const taxonomy = new Set(expected.finding_taxonomy?.categories || []);
  const first = new Map((a.topics || []).map((t) => [t.id, t]));
  const second = b.topics || [];
  check(second.length === first.size && second.every((t) => first.has(t.id)), `${label}: topics do not match the first adjudication`);
  let ta = 0; let oa = 0; let ot = 0; let sa = 0; let sc = 0; let valid = 0;
  for (const t of second) {
    const f = first.get(t.id); if (!f) continue;
    check(taxonomy.has(t.classification) && t.classification !== 'expected_true_positive', `${label}: ${t.id} has an invalid classification`);
    check(typeof t.rationale === 'string' && t.rationale.length > 0, `${label}: ${t.id} has no rationale`);
    const n = f.occurrences.length; ot += n;
    if (t.classification === f.classification) { ta += 1; oa += n; }
    if (t.classification === 'valid_additional_finding') valid += n;
    if (t.classification === 'valid_additional_finding' && f.classification === 'valid_additional_finding') { sc += 1; if (t.adjudicated_severity === f.adjudicated_severity) sa += 1; }
  }
  const g = b.agreement || {};
  check(g.topics?.agree === ta && g.topics?.total === second.length && g.occurrences_classification?.agree === oa && g.occurrences_classification?.total === ot && g.severity_on_topics_valid_in_both?.agree === sa && g.severity_on_topics_valid_in_both?.total === sc, `${label}: agreement does not recompute`);
  const ap = b.adjudicated_precision || {};
  check(ap.valid_additional === valid && ap.reported === a.adjudicated_metrics?.all_runs?.reported && ap.matched === a.adjudicated_metrics?.all_runs?.matched && ap.value === Math.round(((ap.matched + valid) / ap.reported) * 1e6) / 1e6, `${label}: adjudicated precision does not recompute`);
}
// Deterministic checks of an adjudication file for a separately recorded case: structure, references, and arithmetic.
// The judgment itself (classification, severity) is one adjudicator's and is not validated here.
function validateCaseAdjudication(caseId, rec, rs, snapshotHash, expIds) {
  const label = `adjudication-${caseId}`;
  const file = path.join(root, `adjudication-${caseId}.json`);
  check(rec.adjudication_ref === `benchmark/reviewer-ground-truth/adjudication-${caseId}.json` && fs.existsSync(file), `${label}: file missing or adjudication_ref wrong`);
  if (!fs.existsSync(file)) return;
  let a;
  try { a = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { errors.push(`${label}: invalid JSON: ${e.message}`); return; }
  check(a.case_id === caseId && a.dataset_version === expected.dataset_version, `${label}: case_id or dataset_version mismatch`);
  check(a.snapshot_sha256 === snapshotHash, `${label}: snapshot_sha256 is not the committed snapshot`);
  check(a.ground_truth_changed === false && a.protocol_metrics_changed === false, `${label}: must not change ground truth or protocol metrics`);
  check(typeof a.independence === 'string' && /NOT INDEPENDENT|independent/i.test(a.independence), `${label}: independence statement missing`);
  const taxonomy = new Set(expected.finding_taxonomy?.categories || []);
  const text = snapshotText.get(caseId) || '';
  const fpOcc = new Map();
  for (const run of rs) for (const d of run.false_positive_details || []) {
    if (!fpOcc.has(d.id)) fpOcc.set(d.id, new Map());
    fpOcc.get(d.id).set(run.run_id, true);
  }
  const topics = Array.isArray(a.topics) ? a.topics : [];
  const topicIds = new Set();
  const classCount = {};
  let valid = 0; let exactV = 0; let overV = 0; let underV = 0;
  const validByRun = new Map();
  for (const tp of topics) {
    check(!topicIds.has(tp.id), `${label}: duplicate topic ${tp.id}`);
    topicIds.add(tp.id);
    check(taxonomy.has(tp.classification) && tp.classification !== 'expected_true_positive', `${label}: ${tp.id} has an invalid classification ${tp.classification}`);
    check(typeof tp.rationale === 'string' && tp.rationale.length > 0, `${label}: ${tp.id} has no rationale`);
    check(Array.isArray(tp.evidence_markers) && tp.evidence_markers.length > 0 && tp.evidence_markers.every((m) => text.includes(m)), `${label}: ${tp.id} evidence marker not found in the snapshot`);
    const recorded = fpOcc.get(tp.id);
    check(!!recorded, `${label}: topic ${tp.id} is not an unmatched finding of any run`);
    const runIds = (tp.occurrences || []).map((o) => o.run_id);
    check(recorded && runIds.length === recorded.size && runIds.every((id) => recorded.has(id)) && new Set(runIds).size === runIds.length, `${label}: ${tp.id} occurrences do not match the recorded runs`);
    const isValid = tp.classification === 'valid_additional_finding';
    check(isValid ? severityRank[tp.adjudicated_severity] !== undefined : tp.adjudicated_severity === null, `${label}: ${tp.id} adjudicated_severity invalid for ${tp.classification}`);
    classCount[tp.classification] = (classCount[tp.classification] || 0) + runIds.length;
    for (const o of tp.occurrences || []) {
      check(severityRank[o.reported_severity] !== undefined, `${label}: ${tp.id} reported_severity invalid`);
      if (isValid) {
        valid += 1;
        const d = severityRank[o.reported_severity] - severityRank[tp.adjudicated_severity];
        if (d === 0) exactV += 1; else if (d > 0) overV += 1; else underV += 1;
        validByRun.set(o.run_id, (validByRun.get(o.run_id) || 0) + 1);
      }
    }
  }
  const allFp = new Set(rs.flatMap((r) => r.false_positive_ids));
  check([...allFp].every((id) => topicIds.has(id)) && topicIds.size === allFp.size, `${label}: adjudication must cover exactly the unmatched findings`);
  const totalUnmatched = rs.reduce((n, r) => n + r.false_positive_ids.length, 0);
  const s = a.summary || {};
  check(s.unmatched_topics === topics.length && s.unmatched_occurrences === totalUnmatched, `${label}: summary counts do not recompute`);
  for (const k of ['valid_additional_finding', 'unsupported_finding', 'duplicate_finding', 'incorrect_finding']) {
    check((s.occurrences_by_classification || {})[k] === (classCount[k] || 0), `${label}: occurrences_by_classification.${k} does not recompute`);
  }
  check(JSON.stringify(s.valid_additional_severity_vs_adjudicated) === JSON.stringify({ exact: exactV, over_classified: overV, under_classified: underV }), `${label}: valid-additional severity summary does not recompute`);
  const prec = (list) => {
    const reported = list.reduce((n, r) => n + r.reported_finding_count, 0);
    const matched = list.reduce((n, r) => n + r.matched_finding_ids.length, 0);
    const va = list.reduce((n, r) => n + (validByRun.get(r.run_id) || 0), 0);
    return { reported, matched, valid_additional: va, protocol_precision: round6(matched / reported), adjudicated_precision: round6((matched + va) / reported) };
  };
  const am = a.adjudicated_metrics || {};
  check(JSON.stringify(am.all_runs) === JSON.stringify(prec(rs)), `${label}: adjudicated_metrics.all_runs does not recompute`);
  for (const [key, role] of [['quality_unslop_reviewer', 'quality-unslop-reviewer'], ['spec_compliance_reviewer', 'spec-compliance-reviewer']]) {
    check(JSON.stringify(am[key]) === JSON.stringify(prec(rs.filter((r) => r.reviewer === role))), `${label}: adjudicated_metrics.${key} does not recompute`);
  }
  // Severity of the seeded findings under the original labels and under the proposed revision.
  const reportedSev = (run, id) => (run.severity_mismatches.find((m) => m.finding_id === id)?.reported) || findingsById.get(id).expected_severity;
  const proposed = Object.fromEntries((a.severity_review?.findings || []).map((f) => [f.id, f.proposed_label_v1_1]));
  const stats = (list, labelOf) => {
    let exact = 0; let over = 0; let under = 0; let n = 0;
    for (const r of list) for (const id of r.matched_finding_ids) {
      const d = severityRank[reportedSev(r, id)] - severityRank[labelOf(id)];
      n += 1; if (d === 0) exact += 1; else if (d > 0) over += 1; else under += 1;
    }
    return { exact, over_classified: over, under_classified: under, matched: n, exact_accuracy: round6(exact / n) };
  };
  const sr = a.severity_review || {};
  for (const [key, labelOf] of [['original_labels', (id) => findingsById.get(id).expected_severity], ['proposed_labels_v1_1', (id) => proposed[id]]]) {
    check(expIds.every((id) => severityRank[labelOf(id)] !== undefined), `${label}: ${key} lacks a label for every seeded finding`);
    check(JSON.stringify(sr[key]?.all_runs) === JSON.stringify(stats(rs, labelOf)), `${label}: severity_review.${key}.all_runs does not recompute`);
    for (const [k2, role] of [['quality_unslop_reviewer', 'quality-unslop-reviewer'], ['spec_compliance_reviewer', 'spec-compliance-reviewer']]) {
      check(JSON.stringify(sr[key]?.[k2]) === JSON.stringify(stats(rs.filter((r) => r.reviewer === role), labelOf)), `${label}: severity_review.${key}.${k2} does not recompute`);
    }
  }
  for (const f of sr.findings || []) check(findingsById.get(f.id)?.expected_severity === f.original_label, `${label}: severity_review ${f.id} original_label differs from expected-findings.json`);
}
for (const [caseId, rec] of Object.entries(status.separate_case_runs || {})) {
  const label = `separate_case_runs.${caseId}`;
  const expIds = findingsByCase.get(caseId) || [];
  const nfIds = nonFindingsByCase.get(caseId) || [];
  check(unrunCaseIds.has(caseId) && expIds.length > 0, `${label}: case must be seeded and flagged RECORDED SEPARATELY`);
  check(['VERIFIED', 'PARTIALLY VERIFIED'].includes(rec.status), `${label}: invalid status`);
  const rs = Array.isArray(rec.runs) ? rec.runs : [];
  check(rs.length > 0, `${label}: no runs`);
  const seen = new Set();
  const promptByRole = {};
  const convSeen = new Set();
  const caseDef = (expected.cases || []).find((c) => c.case_id === caseId);
  const snapshotHash = caseDef && fs.existsSync(path.join(repoRoot, caseDef.snapshot_path)) ? crypto.createHash('sha256').update(fs.readFileSync(path.join(repoRoot, caseDef.snapshot_path))).digest('hex') : null;
  const tally = (list) => list.reduce((a, r) => ({
    reported: a.reported + r.reported_finding_count, matched: a.matched + r.matched_finding_ids.length,
    fp: a.fp + r.false_positive_ids.length, exact: a.exact + r.severity_exact_matches, within: a.within + r.severity_within_one_matches,
    flags: a.flags + r.non_finding_flags.length, runs: a.runs + 1,
  }), { reported: 0, matched: 0, fp: 0, exact: 0, within: 0, flags: 0, runs: 0 });
  for (const run of rs) {
    const rl = `${label}.${run.run_id}`;
    check(typeof run.run_id === 'string' && !seen.has(run.run_id), `${rl}: run_id missing or duplicate`);
    seen.add(run.run_id);
    check(reviewerRoles.includes(run.reviewer) && run.case_id === caseId, `${rl}: reviewer or case_id invalid`);
    check(typeof run.duration_seconds === 'number' && run.duration_seconds > 0, `${rl}: duration_seconds invalid`);
    const matched = run.matched_finding_ids || [];
    const fp = run.false_positive_ids || [];
    check(new Set(matched).size === matched.length && matched.every((id) => expIds.includes(id)), `${rl}: matched ids must be unique seeded findings of ${caseId}`);
    check(new Set(fp).size === fp.length && (run.false_positive_details || []).length === fp.length, `${rl}: false-positive ids and details disagree`);
    for (const d of run.false_positive_details || []) {
      check(fp.includes(d.id) && !matched.includes(d.id) && d.title && d.note, `${rl}: bad false-positive detail ${d.id}`);
    }
    const missed = expIds.filter((id) => !matched.includes(id));
    check(JSON.stringify(run.missed_finding_ids) === JSON.stringify(missed), `${rl}: missed_finding_ids mismatch`);
    check(run.reported_finding_count === matched.length + fp.length, `${rl}: reported_finding_count mismatch`);
    check(Number.isInteger(run.reported_raw_finding_count) && run.reported_raw_finding_count >= run.reported_finding_count, `${rl}: reported_raw_finding_count invalid`);
    check(Array.isArray(run.non_finding_flags) && run.non_finding_flags.every((id) => nfIds.includes(id)), `${rl}: non_finding_flags must list known non-findings`);
    const ids = new Set();
    for (const m of run.severity_mismatches || []) {
      const finding = findingsById.get(m.finding_id);
      check(!!finding && matched.includes(m.finding_id) && !ids.has(m.finding_id), `${rl}: bad severity mismatch ${m.finding_id}`);
      ids.add(m.finding_id);
      if (finding) {
        const apart = Math.abs(severityRank[m.reported] - severityRank[finding.expected_severity]);
        check(m.expected === finding.expected_severity && apart > 0 && m.levels_apart === apart, `${rl}: severity mismatch ${m.finding_id} does not recompute`);
      }
    }
    const far = (run.severity_mismatches || []).filter((m) => m.levels_apart > 1).length;
    check(run.severity_exact_matches === matched.length - (run.severity_mismatches || []).length, `${rl}: severity_exact_matches mismatch`);
    check(run.severity_within_one_matches === matched.length - far, `${rl}: severity_within_one_matches mismatch`);
    check(/^[0-9a-f]{64}$/.test(run.snapshot_sha256 || '') && run.snapshot_sha256 === snapshotHash, `${rl}: snapshot_sha256 missing or not the committed snapshot`);
    check(/^[0-9a-f]{64}$/.test(run.prompt_sha256 || ''), `${rl}: prompt_sha256 missing`);
    if (promptByRole[run.reviewer] === undefined) promptByRole[run.reviewer] = run.prompt_sha256;
    check(promptByRole[run.reviewer] === run.prompt_sha256, `${rl}: prompt_sha256 differs from another ${run.reviewer} run; counted runs must share one prompt revision`);
    check(typeof run.execution_mode === 'string' && run.execution_mode.length > 0, `${rl}: execution_mode missing`);
    if (run.conversation_id != null) { check(!convSeen.has(run.conversation_id), `${rl}: duplicate conversation_id`); convSeen.add(run.conversation_id); }
    const raw = path.resolve(repoRoot, run.output_file || '');
    check(raw.startsWith(path.join(runsRoot, caseId) + path.sep) && fs.existsSync(raw), `${rl}: output_file missing or outside runs/${caseId}`);
    if (fs.existsSync(raw)) check(fs.readFileSync(raw, 'utf8').includes('STATUS: COMPLETED'), `${rl}: raw report lacks STATUS: COMPLETED`);
  }
  const metricsFor = (a, label2, m) => {
    compareMetric(`${label2}.precision`, m.precision, metricValue(a.matched, a.reported), a.matched, a.reported);
    compareMetric(`${label2}.recall`, m.recall, metricValue(a.matched, a.runs * expIds.length), a.matched, a.runs * expIds.length);
    compareMetric(`${label2}.false_positive_rate`, m.false_positive_rate, metricValue(a.fp, a.reported), a.fp, a.reported);
    compareMetric(`${label2}.severity_accuracy`, m.severity_accuracy, metricValue(a.exact, a.matched), a.exact, a.matched);
    compareMetric(`${label2}.within_one_level_severity`, m.within_one_level_severity, metricValue(a.within, a.matched), a.within, a.matched);
  };
  const all = tally(rs);
  metricsFor(all, `${label}.metrics`, rec.metrics || {});
  const nfa = rec.metrics?.non_finding_false_alarms;
  check(nfa && nfa.numerator === all.flags && nfa.denominator === all.runs * nfIds.length, `${label}.metrics.non_finding_false_alarms does not recompute`);
  for (const reviewer of reviewerRoles) {
    metricsFor(tally(rs.filter((r) => r.reviewer === reviewer)), `${label}.per_reviewer.${reviewer}`, rec.per_reviewer?.[reviewer] || {});
  }
  if (rec.adjudication_ref) validateCaseAdjudication(caseId, rec, rs, snapshotHash, expIds);
  if (rec.second_adjudication_ref) validateSecondAdjudication(caseId, rec, snapshotHash);
  separateSummary[caseId] = { runs: rs.length, precision: rec.metrics?.precision?.value, recall: rec.metrics?.recall?.value, non_finding_false_alarms: `${all.flags}/${all.runs * nfIds.length}` };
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
      adjudication: adjudicationSummary,
      cross_runtime: crossRuntimeSummary,
      separate_case_runs: separateSummary,
      scope:
        'deterministic dataset and run-record integrity plus adjudication coverage/marker checks; metric arithmetic recomputed from recorded raw runs; adjudication judgments are recorded offline by a single adjudicator and are not independently re-scored by this checker; reviewer accuracy remains partial when the campaign uses declared repeated runs per reviewer-case cell on one runtime/model and main-agent role variants',
    },
    null,
    2
  )
);
