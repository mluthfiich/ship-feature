#!/usr/bin/env node
// Deterministic integrity checker for the reviewer ground-truth dataset.
// Verifies references and evidence markers only; it does not execute reviewers
// or compute precision/recall metrics.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const expectedPath = path.join(root, 'expected-findings.json');
const statusPath = path.join(root, 'evaluation-status.json');
const errors = [];

function check(condition, message) {
  if (!condition) errors.push(message);
}

const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
const repoRoot = path.resolve(root, '..', '..');

check(expected.schema_version === 1, 'expected-findings schema_version must be 1');
check(status.schema_version === 1, 'evaluation-status schema_version must be 1');
check(expected.dataset_version === status.dataset_version, 'dataset_version mismatch between expected findings and status');
check(status.status === 'NOT RUN', 'evaluation status must remain NOT RUN when no native reviewer runs exist');
check(Array.isArray(status.runs) && status.runs.length === 0, 'evaluation status runs must be empty until real runs exist');
check(status.metrics && Object.values(status.metrics).every((m) => m && m.status === 'NOT RUN' && m.value === null), 'all reviewer metrics must be NOT RUN with null values');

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
const findingsByCase = new Map();
for (const f of expected.findings || []) {
  check(typeof f.id === 'string' && f.id.length > 0, 'finding id missing');
  check(!findingIds.has(f.id), `duplicate finding id: ${f.id}`);
  findingIds.add(f.id);
  check(caseIds.has(f.case_id), `finding ${f.id} references unknown case ${f.case_id}`);
  check(expected.severity_levels.includes(f.expected_severity), `finding ${f.id} has invalid severity ${f.expected_severity}`);
  check(Array.isArray(f.evidence_markers) && f.evidence_markers.length > 0, `finding ${f.id} has no evidence markers`);
  for (const marker of f.evidence_markers || []) {
    check(snapshotText.get(f.case_id)?.includes(marker), `finding ${f.id} marker not found in ${f.case_id} snapshot: ${marker}`);
  }
  if (!findingsByCase.has(f.case_id)) findingsByCase.set(f.case_id, []);
  findingsByCase.get(f.case_id).push(f.id);
}

const nonFindingIds = new Set();
for (const nf of expected.known_non_findings || []) {
  check(typeof nf.id === 'string' && nf.id.length > 0, 'known_non_finding id missing');
  check(!nonFindingIds.has(nf.id), `duplicate known_non_finding id: ${nf.id}`);
  nonFindingIds.add(nf.id);
  check(caseIds.has(nf.case_id), `known_non_finding ${nf.id} references unknown case ${nf.case_id}`);
  for (const marker of nf.evidence_markers || []) {
    check(snapshotText.get(nf.case_id)?.includes(marker), `known_non_finding ${nf.id} marker not found in ${nf.case_id} snapshot: ${marker}`);
  }
}

for (const c of expected.cases || []) {
  const expectedFindings = findingsByCase.get(c.case_id) || [];
  const declared = c.expected_finding_ids || [];
  check(expectedFindings.length === declared.length, `case ${c.case_id} finding count mismatch (${expectedFindings.length} vs ${declared.length})`);
  for (const id of declared) check(findingIds.has(id), `case ${c.case_id} declares missing finding ${id}`);
  for (const id of expectedFindings) check(declared.includes(id), `case ${c.case_id} does not declare finding ${id}`);
}

if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}

console.log(JSON.stringify({
  ok: true,
  status: 'VERIFIED',
  dataset_version: expected.dataset_version,
  cases: (expected.cases || []).length,
  expected_findings: (expected.findings || []).length,
  known_non_findings: (expected.known_non_findings || []).length,
  scope: 'deterministic dataset integrity only; native reviewer evaluation remains NOT RUN',
}, null, 2));
