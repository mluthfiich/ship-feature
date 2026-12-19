'use strict';
// Token telemetry accounting: declared rows, transcript extraction, native runner usage, and per-campaign summaries.
// All fixtures are synthetic and clearly labelled; none is runtime evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wf = require('../skills/ship-feature/scripts/workflow-check.js');
const { tokens, summarize } = require('../benchmark/native-e2e/run.js');

const ws = (...rows) => ['### Workflow State', 'Token telemetry:', ...rows].join('\n');

test('declared rows: unknown agents and duplicates are problems, not totals', () => {
  const r = wf.parseTokenTelemetry(ws(
    '- backend-engineer | input: 100 | output: 10 | model: m',
    '- backend-engineer | input: 999 | output: 99 | model: m',
    '- made-up-agent | input: 5 | output: 5 | model: m',
  ));
  assert.strictEqual(r.problems.length, 2);
  assert.match(r.problems.join('\n'), /duplicate token telemetry row for agent "backend-engineer"/);
  assert.match(r.problems.join('\n'), /unknown agent "made-up-agent"/);
  assert.strictEqual(r.totals.inputTokens, 100, 'the duplicate and the unknown agent add nothing');
});

test('declared rows: NOT AVAILABLE stays null, negative and non-integer values are rejected', () => {
  const r = wf.parseTokenTelemetry(ws(
    '- researcher | NOT AVAILABLE',
    '- qa-engineer | input: -5 | output: 10 | model: m',
    '- frontend-engineer | input: 1.5 | output: 10 | model: m',
  ));
  assert.strictEqual(r.agents[0].totalTokens, null, 'NOT AVAILABLE is not turned into 0');
  assert.strictEqual(r.totals.inputTokens, null);
  assert.strictEqual(r.problems.length, 2);
});

test('declared rows: a calculated total is flagged, an inconsistent total and a missing model warn, nothing is verified', () => {
  const r = wf.parseTokenTelemetry(ws(
    '- pm-architect | input: 100 | output: 10 | model: m',
    '- backend-engineer | input: 100 | output: 10 | total: 500 | model: m',
    '- frontend-engineer | input: 100 | output: 10',
  ));
  assert.deepStrictEqual(r.problems, []);
  assert.deepStrictEqual(r.calculatedTotalAgents, ['pm-architect', 'frontend-engineer']);
  assert.match(r.warnings.join('\n'), /declares total 500 but input \+ output is 110; cache semantics unknown/);
  assert.match(r.warnings.join('\n'), /"frontend-engineer" declares tokens without a model/);
  assert.strictEqual(r.provenance, 'agent-declared');
  assert.strictEqual(r.verified, false, 'agent-declared values are never verified benchmark metrics');
  assert.strictEqual(r.cacheSemantics, 'UNKNOWN');
});

test('transcript: normal usage, both cache-read spellings, and thinking tokens kept out of the totals', () => {
  const r = wf.extractTranscriptTelemetry([
    JSON.stringify({ id: 'a', model: 'm', input_tokens: 100, output_tokens: 10, cache_read_tokens: 40, thinking_tokens: 7 }),
    JSON.stringify({ id: 'b', input_tokens: 50, output_tokens: 5, cache_read_input_tokens: 20 }),
  ].join('\n'));
  assert.strictEqual(r.inputTokens, 150);
  assert.strictEqual(r.outputTokens, 15);
  assert.strictEqual(r.cachedTokens, 60);
  assert.strictEqual(r.totalTokens, 165, 'input + output only; thinking may already be inside output');
  assert.strictEqual(r.totalTokensSource, 'calculated: input + output');
  assert.strictEqual(r.provenance, 'runtime-transcript');
  assert.strictEqual(r.cacheSemantics, 'UNKNOWN');
});

test('transcript: zero is a value, a missing field is unavailable', () => {
  const zero = wf.extractTranscriptTelemetry(JSON.stringify({ input_tokens: 0, output_tokens: 0 }));
  assert.strictEqual(zero.available, true);
  assert.strictEqual(zero.inputTokens, 0);
  const none = wf.extractTranscriptTelemetry(JSON.stringify({ input_tokens: null, type: 'x' }));
  assert.strictEqual(none.available, false);
  assert.strictEqual(none.inputTokens, null);
  assert.strictEqual(none.totalTokens, null);
});

test('transcript: the same event written twice is counted once', () => {
  const line = JSON.stringify({ id: 'msg-1', input_tokens: 100, output_tokens: 10 });
  const r = wf.extractTranscriptTelemetry([line, line, JSON.stringify({ id: 'msg-2', input_tokens: 1, output_tokens: 1 })].join('\n'));
  assert.strictEqual(r.inputTokens, 101);
  assert.strictEqual(r.duplicatesSkipped, 1);
});

test('transcript: aggregate plus per-turn records overlap, so no total is reported', () => {
  const r = wf.extractTranscriptTelemetry([
    JSON.stringify({ id: 't1', input_tokens: 100, output_tokens: 10 }),
    JSON.stringify({ id: 't2', input_tokens: 50, output_tokens: 5 }),
    JSON.stringify({ type: 'result', usage: { input_tokens: 150, output_tokens: 15 } }),
  ].join('\n'));
  assert.strictEqual(r.available, false);
  assert.strictEqual(r.partial, true);
  assert.strictEqual(r.totalTokens, null);
  assert.match(r.problems.join('\n'), /overlap/);
});

test('transcript: invalid numbers are reported and not summed; a partial transcript is marked partial', () => {
  const bad = wf.extractTranscriptTelemetry([
    JSON.stringify({ id: 'a', input_tokens: 100, output_tokens: -3 }),
    JSON.stringify({ id: 'b', input_tokens: '7', output_tokens: 2 }),
    '{"id":"c","input_tokens":',
  ].join('\n'));
  assert.strictEqual(bad.outputTokens, 2, 'only the valid integer is counted');
  assert.strictEqual(bad.inputTokens, 100);
  assert.strictEqual(bad.partial, true);
  assert.strictEqual(bad.invalidLines, 1);
  assert.strictEqual(bad.problems.length, 2);
});

test('native runner usage: Claude fields are disjoint and add up, a missing usage or cost stays null', () => {
  const t = tokens('claude', { usage: { input_tokens: 4, output_tokens: 500, cache_creation_input_tokens: 2000, cache_read_input_tokens: 80000 }, total_cost_usd: 0.17 });
  assert.strictEqual(t.nonCached, 2504, 'input + output + cache creation');
  assert.strictEqual(t.processed, 82504, 'plus cache reads');
  assert.strictEqual(t.costUsd, 0.17);
  assert.strictEqual(tokens('claude', { usage: { input_tokens: 4, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }).costUsd, null, 'missing cost is not 0');
  assert.strictEqual(tokens('claude', {}), null, 'missing usage is null, not zeros');
  assert.strictEqual(tokens('claude', { usage: { input_tokens: 4 } }).processed, null, 'a missing component makes the derived total unknown');
});

test('native runner usage: Antigravity cache and thinking accounting is not asserted', () => {
  const t = tokens('agy', { usage: { input_tokens: 138512, output_tokens: 31518, thinking_tokens: 21563, cache_read_tokens: 641016 } });
  assert.strictEqual(t.cacheRead, 641016, 'raw fields are kept');
  assert.strictEqual(t.nonCached, null);
  assert.strictEqual(t.processed, null);
  assert.strictEqual(t.accounting, 'UNVERIFIED');
});

test('summaries are per campaign: the same runtime, model, and scenario at different commits are never pooled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-summary-'));
  try {
    const rec = (head, redFirst) => ({
      schema_version: 2, status: 'PASS', repo: { head, dirty: false }, runtime: { name: 'claude' }, model: 'm', scenario: 'Q', profile: 'QUICK',
      cache: { controlled: false, readShareOfProcessed: 0.97 },
      totals: { durationS: 30, nonCached: 100, processed: 1000, cacheRead: 970, costUsd: 0.1, agentsInvoked: ['a'], toolInvocations: 3, retries: 0 },
      verification: { methodology: { tdd: { redFirst, greenAfterLastEdit: true }, srcRatio: 1 } },
    });
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(rec('aaaaaaa1111', false)));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(rec('bbbbbbb2222', true)));
    const log = console.log; console.log = () => {};
    try { summarize(dir); } finally { console.log = log; }
    const rows = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    assert.strictEqual(rows.length, 2, 'two campaigns, two rows');
    assert.deepStrictEqual(rows.map((r) => r.methodology.tddRedFirst).sort(), ['0/1', '1/1']);
    for (const r of rows) {
      assert.strictEqual(r.cache.controlled, false, 'cache state was never controlled');
      assert.strictEqual('cacheConditions' in r, false, 'no inferred warm/cold label');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the committed native summary keeps one row per campaign and the legacy pooled copy', () => {
  const root = path.join(__dirname, '..', 'benchmark', 'results', 'native-e2e');
  const rows = JSON.parse(fs.readFileSync(path.join(root, 'summary.json'), 'utf8'));
  assert.strictEqual(new Set(rows.map((r) => r.group)).size, rows.length);
  assert.ok(rows.every((r) => r.campaign && r.campaign.commit), 'every row names its commit');
  const legacy = JSON.parse(fs.readFileSync(path.join(root, 'summary-pooled-legacy.json'), 'utf8'));
  assert.strictEqual(legacy.length, 4, 'the pooled history is preserved unchanged');
  assert.strictEqual(legacy[0].methodology.tddRedFirst, '7/10');
});
