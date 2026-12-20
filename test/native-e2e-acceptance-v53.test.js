'use strict';
// V5.3 P0: the summary must use the ONE canonical acceptance result of evaluateAcceptance() and must never re-derive FULL
// acceptance from review/QA booleans. Fixtures are synthetic records; assertions are on the final summary output.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { evaluateAcceptance, summarize } = require('../benchmark/native-e2e/run.js');
const SCENARIOS = require('../benchmark/native-e2e/scenarios.json');

const accounting = (cost) => ({
  accountingStatus: 'COMPLETE', wholeTreeStatus: 'COMPLETE', agentAllocationStatus: 'PARTIAL', schemaValidity: 'VALID', accountingValidity: 'VALID', sessionIdentity: 'COMPLETE',
  runtimeEstimatedCostUsd: cost,
  perModelUsage: { m: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, nonCached: 2, processed: 2, costUSD: cost, provider: 'firstParty', costBasis: 'list', canonicalModel: 'm' } },
  cost: { runtimeEstimatedCostUsd: cost, providerInvoiceCostUsd: null, runtimeEstimateConsistency: 'RECONCILED', currency: 'USD', reasons: [] },
});
const record = ({ scenario, acceptance, cost = 0.5, cache = { controlled: false, experiment: 'uncontrolled' } }) => ({
  schema_version: 3, status: 'PASS', repo: { head: 'abcdef1', dirty: false }, runtime: { name: 'claude', version: '2.1.0' }, permissions: 'limited', model: 'm',
  scenario, profile: SCENARIOS[scenario].profile, cache,
  totals: { durationS: 30, nonCached: 100, processed: 1000, cacheRead: 900, runtimeEstimatedCostUsd: cost, providerInvoiceCostUsd: null, agentsInvoked: ['a'], toolInvocations: 1, retries: 0 },
  accounting: accounting(cost), acceptance,
});
const summarizeRecords = (records) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v53-accept-'));
  const log = console.log; console.log = () => {};
  try {
    records.forEach((r, i) => fs.writeFileSync(path.join(dir, `r${i}.json`), JSON.stringify(r)));
    summarize(dir);
    return JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
};
const baseFull = () => evaluateAcceptance({ status: 'PASS', checks: Object.fromEntries(SCENARIOS.F.acceptance.requiredChecks.map((c) => [c, true])), scenario: SCENARIOS.F });
// What evaluateAcceptance() returns for FULL evidence that is schema-valid and green but SELF_REPORTED / HOST_OBSERVED.
const greenFull = (provenance) => {
  const a = baseFull();
  a.reviewAccepted = true; a.qaAccepted = true; a.reviewStatus = 'PASS'; a.qaStatus = 'PASS'; a.evidenceStatus = 'PASS';
  a.trust = { ...a.trust, provenance }; a.provenanceStatus = provenance;
  a.fullyAcceptedTask = provenance === 'HOST_OBSERVED';
  a.fullyAcceptedTaskStatus = a.fullyAcceptedTask ? 'ACCEPTED' : 'NOT_EVALUATED';
  return a;
};
const only = (rows) => { assert.equal(rows.length, 1); return rows[0]; };

test('A: SELF_REPORTED green FULL evidence is not counted, not in the status distribution, and not in the cost denominator', () => {
  const row = only(summarizeRecords([record({ scenario: 'F', acceptance: greenFull('SELF_REPORTED') })]));
  assert.equal(row.acceptance.scenarioAccepted, 1);
  assert.equal(row.acceptance.fullyAcceptedTask, 0);
  assert.deepEqual(row.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 0, NOT_ACCEPTED: 0, NOT_EVALUATED: 1 });
  assert.equal(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);
  assert.equal(row.costComparability.comparableSubgroups[0].fullyAcceptedTask, 0);
  assert.equal(row.costComparability.comparableSubgroups[0].runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);
});

test('B: HOST_OBSERVED green FULL evidence counts exactly once; the ratio uses all attempt costs when comparable', () => {
  const row = only(summarizeRecords([
    record({ scenario: 'F', acceptance: greenFull('HOST_OBSERVED'), cost: 0.5 }),
    record({ scenario: 'F', acceptance: greenFull('SELF_REPORTED'), cost: 0.25 }),
  ]));
  assert.equal(row.acceptance.fullyAcceptedTask, 1);
  assert.deepEqual(row.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 1, NOT_ACCEPTED: 0, NOT_EVALUATED: 1 });
  assert.equal(row.costComparability.status, 'COMPARABLE');
  assert.equal(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.75, 'all attempt spend divided by ONE fully accepted task');
  assert.equal(row.costComparability.comparableSubgroups[0].fullyAcceptedTask, 1);
  assert.equal(row.costComparability.comparableSubgroups[0].runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.75);
});

test('C: missing or malformed provenance is never FULL ACCEPTED', () => {
  const noTrust = greenFull('HOST_OBSERVED'); delete noTrust.trust; delete noTrust.provenanceStatus;
  const garbage = greenFull('HOST_OBSERVED'); garbage.trust.provenance = 'TRUSTED'; garbage.provenanceStatus = 'TRUSTED';
  const noCanonical = greenFull('HOST_OBSERVED'); delete noCanonical.fullyAcceptedTask; delete noCanonical.fullyAcceptedTaskStatus;
  for (const [label, acceptance] of [['no trust object', noTrust], ['unknown provenance value', garbage], ['no canonical result', noCanonical]]) {
    const row = only(summarizeRecords([record({ scenario: 'F', acceptance })]));
    assert.equal(row.acceptance.fullyAcceptedTask, 0, label);
    assert.equal(row.acceptance.fullyAcceptedTaskStatuses.ACCEPTED, 0, label);
    assert.equal(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null, label);
  }
});

test('D: legacy FULL records (no reviewer/QA evidence, no host capture) are never FULL ACCEPTED, scenario acceptance stays separate', () => {
  const v2 = { schema_version: 2, status: 'PASS', repo: { head: 'abcdef2', dirty: false }, runtime: { name: 'claude' }, model: 'm', scenario: 'F', profile: 'FULL', cache: { controlled: false },
    totals: { durationS: 3, nonCached: 1, processed: 1, cacheRead: 0, agentsInvoked: [], toolInvocations: 0, retries: 0, costUsd: 0.1 },
    acceptance: { scenarioPass: true, acceptedTask: true, reviewPass: null, qaPass: null } };
  const noAcceptanceObject = { ...v2, repo: { head: 'abcdef3', dirty: false }, acceptance: undefined };
  // V5.1-style new schema: review/QA booleans true, but no canonical result and no provenance.
  const v51 = record({ scenario: 'F', acceptance: (() => { const a = greenFull('HOST_OBSERVED'); delete a.fullyAcceptedTask; delete a.fullyAcceptedTaskStatus; delete a.trust; delete a.provenanceStatus; return a; })() });
  v51.repo.head = 'abcdef4';
  const rows = summarizeRecords([v2, noAcceptanceObject, v51]);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.acceptance.fullyAcceptedTask, 0, row.group);
    assert.equal(row.acceptance.fullyAcceptedTaskStatuses.ACCEPTED, 0, row.group);
    assert.equal(row.acceptance.scenarioAccepted, 1, `${row.group}: scenario acceptance is reported separately`);
  }
});

test('E: QUICK and COORDINATED keep their declared policy (no reviewer/QA needed)', () => {
  const ok = (key) => evaluateAcceptance({ status: 'PASS', checks: Object.fromEntries(SCENARIOS[key].acceptance.requiredChecks.map((c) => [c, true])), scenario: SCENARIOS[key] });
  for (const key of ['Q', 'C']) {
    const a = ok(key);
    assert.equal(a.fullyAcceptedTask, true, `${key}: canonical`);
    const row = only(summarizeRecords([record({ scenario: key, acceptance: a })]));
    assert.equal(row.acceptance.fullyAcceptedTask, 1, key);
    assert.deepEqual(row.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 1, NOT_ACCEPTED: 0, NOT_EVALUATED: 0 }, key);
    assert.equal(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.5, key);
  }
  const failed = evaluateAcceptance({ status: 'FAIL', checks: { completed: true }, scenario: SCENARIOS.Q });
  assert.equal(only(summarizeRecords([record({ scenario: 'Q', acceptance: failed })])).acceptance.fullyAcceptedTask, 0);
});

test('F: contradictory canonical fields fail closed as INVALID and are never counted', () => {
  const trueButNotEvaluated = { ...greenFull('HOST_OBSERVED'), fullyAcceptedTask: true, fullyAcceptedTaskStatus: 'NOT_EVALUATED' };
  const trueButSelfReported = { ...greenFull('SELF_REPORTED'), fullyAcceptedTask: true, fullyAcceptedTaskStatus: 'ACCEPTED' };
  const falseButAccepted = { ...greenFull('HOST_OBSERVED'), fullyAcceptedTask: false, fullyAcceptedTaskStatus: 'ACCEPTED' };
  const provenanceMismatch = { ...greenFull('HOST_OBSERVED'), provenanceStatus: 'SELF_REPORTED' };
  const reviewNotAccepted = { ...greenFull('HOST_OBSERVED'), reviewAccepted: null };
  const unknownStatus = { ...greenFull('HOST_OBSERVED'), fullyAcceptedTaskStatus: 'MAYBE' };
  const onlyOneField = (() => { const a = greenFull('HOST_OBSERVED'); delete a.fullyAcceptedTaskStatus; return a; })();
  const nonBoolean = { ...greenFull('HOST_OBSERVED'), fullyAcceptedTask: 'true' };
  const cases = { trueButNotEvaluated, trueButSelfReported, falseButAccepted, provenanceMismatch, reviewNotAccepted, unknownStatus, onlyOneField, nonBoolean };
  for (const [label, acceptance] of Object.entries(cases)) {
    const row = only(summarizeRecords([record({ scenario: 'F', acceptance })]));
    assert.equal(row.acceptance.fullyAcceptedTask, 0, label);
    assert.equal(row.acceptance.fullyAcceptedTaskStatuses.ACCEPTED, 0, label);
    assert.equal(row.acceptance.fullyAcceptedTaskStatuses.INVALID, 1, label);
    assert.equal(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null, label);
  }
});

test('canonical non-accepted statuses (STALE, BLOCKED, INVALID) are preserved in the distribution, not collapsed', () => {
  const rows = ['STALE', 'BLOCKED', 'INVALID'].map((s, i) => {
    const a = greenFull('SELF_REPORTED'); a.fullyAcceptedTaskStatus = s; a.evidenceStatus = s;
    const r = record({ scenario: 'F', acceptance: a }); r.repo.head = `abcde0${i}`; return r;
  });
  const out = summarizeRecords(rows);
  assert.equal(out.length, 3);
  for (const s of ['STALE', 'BLOCKED', 'INVALID']) assert.equal(out.filter((r) => r.acceptance.fullyAcceptedTaskStatuses[s] === 1).length, 1, s);
  assert.ok(out.every((r) => r.acceptance.fullyAcceptedTask === 0));
});

// ---- P2: cache states are distinct; missing metadata is UNKNOWN and blocks unsafe per-task comparison ----
test('cache states: warm, cold, disabled, uncontrolled, legacy controlled flags and missing metadata stay distinct', () => {
  const states = [
    ['warm', { controlled: true, experiment: 'warm' }, '| cache:warm'],
    ['cold', { controlled: false, experiment: 'cold' }, '| cache:cold'],
    ['disabled', { controlled: false, experiment: 'disabled' }, '| cache:disabled'],
    ['uncontrolled', { controlled: false, experiment: 'uncontrolled' }, null],
    ['legacy controlled:true', { controlled: true }, '| cache:warm'],
    ['legacy controlled:false', { controlled: false }, null],
    ['missing cache object', undefined, '| cache:unknown'],
    ['empty cache object', {}, '| cache:unknown'],
  ];
  const records = states.map(([label, cache], i) => {
    const r = record({ scenario: 'Q', acceptance: evaluateAcceptance({ status: 'PASS', checks: Object.fromEntries(SCENARIOS.Q.acceptance.requiredChecks.map((c) => [c, true])), scenario: SCENARIOS.Q }) });
    r.repo.head = `abc${String(i).padStart(4, '0')}`; r.label = label;
    if (cache === undefined) delete r.cache; else r.cache = cache;
    return r;
  });
  const rows = summarizeRecords(records);
  assert.equal(rows.length, states.length, 'distinct repo heads, so one row per record');
  for (const [i, [label, , suffix]] of states.entries()) {
    const row = rows.find((x) => x.group.includes(`abc${String(i).padStart(4, '0')}`));
    if (suffix) assert.ok(row.group.endsWith(suffix), `${label}: ${row.group}`); else assert.ok(!row.group.includes('cache:'), `${label}: ${row.group}`);
  }
  const byLabel = (label) => rows.find((x) => x.group.includes(`abc${String(states.findIndex((s) => s[0] === label)).padStart(4, '0')}`));
  assert.equal(byLabel('cold').cache.experiment, 'cold');
  assert.equal(byLabel('disabled').cache.experiment, 'disabled');
  assert.equal(byLabel('missing cache object').cache.experiment, 'unknown');
  assert.equal(byLabel('legacy controlled:true').cache.experiment, 'warm');
  assert.equal(byLabel('uncontrolled').cache.experiment, 'uncontrolled');
});

test('cache states: unknown cache metadata is never guessed, so it cannot produce a per-task ratio; a known state can', () => {
  const accepted = () => evaluateAcceptance({ status: 'PASS', checks: Object.fromEntries(SCENARIOS.Q.acceptance.requiredChecks.map((c) => [c, true])), scenario: SCENARIOS.Q });
  const unknown = [0, 1].map(() => { const r = record({ scenario: 'Q', acceptance: accepted() }); delete r.cache; return r; });
  const [u] = summarizeRecords(unknown);
  assert.equal(u.costComparability.dimensions.cacheCondition.status, 'UNKNOWN');
  assert.notEqual(u.costComparability.status, 'COMPARABLE');
  assert.equal(u.costComparability.unclassifiedAttempts, 2);
  assert.deepEqual(u.costComparability.comparableSubgroups, []);
  assert.equal(u.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);

  for (const cache of [{ controlled: false, experiment: 'uncontrolled' }, { controlled: true, experiment: 'warm' }, { controlled: false, experiment: 'cold' }]) {
    const [k] = summarizeRecords([0, 1].map(() => record({ scenario: 'Q', acceptance: accepted(), cache })));
    assert.equal(k.costComparability.dimensions.cacheCondition.status, 'SAME', cache.experiment);
    assert.equal(k.costComparability.status, 'COMPARABLE', cache.experiment);
    assert.equal(k.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.5, cache.experiment);
  }
});
