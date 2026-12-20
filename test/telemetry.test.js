'use strict';
// Token telemetry accounting: declared rows, transcript extraction, native runner usage, and per-campaign summaries.
// All fixtures are synthetic and clearly labelled; none is runtime evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wf = require('../skills/ship-feature/scripts/workflow-check.js');
const { tokens, claudeAccounting, aggregateAccounting, incrementalTurnAccountings, verifyCumulativeResume, evaluateAcceptance, tokensFromAccounting, summarize } = require('../benchmark/native-e2e/run.js');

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
  assert.strictEqual(t.runtimeEstimatedCostUsd, 0.17);
  assert.strictEqual(t.providerInvoiceCostUsd, null, 'client-side CLI estimate is not a provider invoice');
  assert.strictEqual(t.costScope, 'single-cli-invocation');
  assert.strictEqual(t.costSource, 'result.total_cost_usd');
  assert.strictEqual(t.currency, 'USD');
  assert.strictEqual(t.fieldProvenance.outputTokens, 'COMPLETE');
  assert.strictEqual(t.fieldProvenance.cacheReadInputTokens, 'COMPLETE');
  assert.strictEqual('costUsd' in t, false, 'legacy ambiguous cost name is not emitted on v3 token blocks');
  const missingCost = tokens('claude', { usage: { input_tokens: 4, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } });
  assert.strictEqual(missingCost.runtimeEstimatedCostUsd, null, 'missing cost is not 0');
  assert.strictEqual(missingCost.providerInvoiceCostUsd, null);
  assert.strictEqual(missingCost.costSource, null);
  assert.strictEqual(tokens('claude', {}), null, 'missing usage is null, not zeros');
  const missingField = tokens('claude', { usage: { input_tokens: 4 } });
  assert.strictEqual(missingField.processed, null, 'a missing component makes the derived total unknown');
  assert.strictEqual(missingField.fieldProvenance.outputTokens, 'UNKNOWN');
  assert.strictEqual(missingField.fieldProvenance.nonCached, 'UNKNOWN');
});

test('native runner usage: the result modelUsage aggregate wins over a partial last-event usage and sums every model', () => {
  const r = {
    usage: { input_tokens: 6, output_tokens: 976, cache_creation_input_tokens: 4523, cache_read_input_tokens: 147480 },
    total_cost_usd: 0.348902,
    modelUsage: {
      'claude-sonnet-5-5': { inputTokens: 36, outputTokens: 10613, cacheCreationInputTokens: 59910, cacheReadInputTokens: 469290, costUSD: 0.3487 },
      'claude-haiku-5-5': { inputTokens: 2, outputTokens: 200, cacheCreationInputTokens: 0, cacheReadInputTokens: 1000, costUSD: 0.000202 },
    },
  };
  const t = tokens('claude', r);
  assert.strictEqual(t.input, 38);
  assert.strictEqual(t.output, 10813);
  assert.strictEqual(t.cacheCreation, 59910);
  assert.strictEqual(t.cacheRead, 470290);
  assert.strictEqual(t.nonCached, 70761, '36+2 + 10613+200 + 59910+0');
  assert.strictEqual(t.processed, 541051, 'nonCached + cache reads');
  assert.strictEqual(t.runtimeEstimatedCostUsd, 0.348902, 'cost stays the CLI total estimate');
  assert.strictEqual(t.providerInvoiceCostUsd, null);
  assert.match(t.fieldProvenance.source, /modelUsage/);
  assert.strictEqual(tokens('claude', { total_cost_usd: 0.1, modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheCreationInputTokens: 3, cacheReadInputTokens: 4 } } }).processed, 10, 'modelUsage works without a usage block');
});

test('native runner usage: empty modelUsage falls back to usage and a missing model field makes the derived total unknown', () => {
  const fallback = tokens('claude', { usage: { input_tokens: 4, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 10 }, modelUsage: {} });
  assert.strictEqual(fallback.processed, 19);
  const partial = tokens('claude', { total_cost_usd: 0.1, modelUsage: { a: { inputTokens: 1, outputTokens: 2, cacheCreationInputTokens: 3, cacheReadInputTokens: 4 }, b: { inputTokens: 1, outputTokens: 2, cacheCreationInputTokens: 3 } } });
  assert.strictEqual(partial.cacheRead, null);
  assert.strictEqual(partial.processed, null);
  assert.strictEqual(partial.nonCached, null, 'derived totals need every component');
});

test('native runner usage: Antigravity cache and thinking accounting is not asserted', () => {
  const t = tokens('agy', { usage: { input_tokens: 138512, output_tokens: 31518, thinking_tokens: 21563, cache_read_tokens: 641016 } });
  assert.strictEqual(t.cacheRead, 641016, 'raw fields are kept');
  assert.strictEqual(t.nonCached, null);
  assert.strictEqual(t.processed, null);
  assert.strictEqual(t.runtimeEstimatedCostUsd, null);
  assert.strictEqual(t.providerInvoiceCostUsd, null);
  assert.strictEqual(t.accounting, 'UNVERIFIED');
  assert.strictEqual(t.fieldProvenance.nonCached, 'UNKNOWN');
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

// Synthetic JSONL: fixtures only.
const jl = (...recs) => recs.map((r) => JSON.stringify(r)).join('\n');

test('completeness: declared rows are COMPLETE only when every agent reported input and output', () => {
  const full = wf.parseTokenTelemetry(ws('- researcher | input: 10 | output: 5 | model: m', '- qa-engineer | input: 4 | output: 2 | model: m'));
  assert.strictEqual(full.completeness, 'COMPLETE');
  assert.strictEqual(full.totalsComplete, true);
  const partial = wf.parseTokenTelemetry(ws('- researcher | input: 10 | output: 5 | model: m', '- qa-engineer | NOT AVAILABLE'));
  assert.strictEqual(partial.completeness, 'PARTIAL');
  assert.strictEqual(partial.totalsComplete, false);
  assert.strictEqual(partial.totals.inputTokens, 10, 'the partial sum is kept but flagged as incomplete');
  const noInput = wf.parseTokenTelemetry(ws('- researcher | output: 5 | model: m'));
  assert.strictEqual(noInput.completeness, 'PARTIAL');
  assert.strictEqual(wf.parseTokenTelemetry(ws('- researcher | NOT AVAILABLE')).completeness, 'NONE');
});

test('transcript: equal ids in different sessions or agents are distinct events, not duplicates', () => {
  const r = wf.extractTranscriptTelemetry(jl(
    { id: 'm1', session_id: 's1', usage: { input_tokens: 10, output_tokens: 1 } },
    { id: 'm1', session_id: 's2', usage: { input_tokens: 20, output_tokens: 2 } },
    { id: 'm1', session_id: 's2', agent_id: 'a', usage: { input_tokens: 30, output_tokens: 3 } },
    { id: 'm1', session_id: 's1', usage: { input_tokens: 10, output_tokens: 1 } },
  ));
  assert.strictEqual(r.duplicatesSkipped, 1);
  assert.strictEqual(r.inputTokens, 60);
  assert.strictEqual(r.completeness, 'PARTIAL', 'two sessions are not one scoped total');
  assert.match(r.problems.join('\n'), /span 2 sessions/);
});

test('transcript: a session scope excludes other sessions instead of summing them', () => {
  const r = wf.extractTranscriptTelemetry(jl(
    { id: 'a', session_id: 's1', usage: { input_tokens: 10, output_tokens: 1 } },
    { id: 'b', session_id: 's2', usage: { input_tokens: 999, output_tokens: 9 } },
  ), { sessionId: 's1' });
  assert.strictEqual(r.inputTokens, 10);
  assert.strictEqual(r.outOfScopeRecords, 1);
  assert.strictEqual(r.completeness, 'PARTIAL');
});

test('transcript: a turn missing output, or an unparsable line, makes the total partial; clean input is COMPLETE', () => {
  const clean = wf.extractTranscriptTelemetry(jl({ id: 'a', usage: { input_tokens: 5, output_tokens: 1 } }));
  assert.strictEqual(clean.completeness, 'COMPLETE');
  assert.strictEqual(clean.totalsComplete, true);
  const missing = wf.extractTranscriptTelemetry(jl({ id: 'a', usage: { input_tokens: 5 } }));
  assert.strictEqual(missing.incompleteTurns, 1);
  assert.strictEqual(missing.totalsComplete, false);
  const broken = wf.extractTranscriptTelemetry(`${jl({ id: 'a', usage: { input_tokens: 5, output_tokens: 1 } })}\n{not json`);
  assert.strictEqual(broken.invalidLines, 1);
  assert.strictEqual(broken.completeness, 'PARTIAL');
});

test('transcript: records without an id are counted and reported as unidentified', () => {
  const r = wf.extractTranscriptTelemetry(jl(
    { usage: { input_tokens: 5, output_tokens: 1 } },
    { usage: { input_tokens: 5, output_tokens: 1 } },
  ));
  assert.strictEqual(r.unidentifiedRecords, 2);
  assert.strictEqual(r.inputTokens, 10, 'without an id a repeated line cannot be told from a second turn');
});

test('per-pass cost counts failed runs against the passes and stays null when a value is missing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-perpass-'));
  try {
    const rec = (status, costUsd) => ({
      schema_version: 2, status, repo: { head: 'ccccccc3333', dirty: false }, runtime: { name: 'claude' }, model: 'm', scenario: 'Q', profile: 'QUICK',
      totals: { durationS: 30, nonCached: 100, processed: 1000, cacheRead: 900, costUsd, agentsInvoked: ['a'], toolInvocations: 1, retries: 0 },
    });
    const write = (n, r) => fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(r));
    write('a', rec('PASS', 0.1)); write('b', rec('FAIL', 0.3));
    const log = console.log; console.log = () => {};
    try { summarize(dir); } finally { console.log = log; }
    let row = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'))[0];
    // Legacy records carry no runtime version/permissions/provider/cost basis, so they are not known to be comparable:
    // the pooled per-pass cost and median are withheld, while the additive campaign spend stays.
    assert.strictEqual(row.costComparability.status, 'UNKNOWN');
    assert.strictEqual(row.perPass.costUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostUsd.median, null);
    assert.deepStrictEqual({ ...row.perPass, basis: undefined, costUsd: undefined }, { passes: 1, finishedRuns: 2, costUsd: undefined, nonCached: 200, basis: undefined });
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.4, 'campaign spend is additive and stays available');
    assert.match(row.perPass.basis, /finished runs \(PASS\+FAIL only; BLOCKED\/ERROR\/TIMEOUT excluded from numerator\)/);
    write('c', rec('PASS', null));
    console.log = () => {};
    try { summarize(dir); } finally { console.log = log; }
    row = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'))[0];
    assert.strictEqual(row.perPass.costUsd, null, 'one unreported cost makes the per-pass cost unknown, not zero');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Each test below fails if the check it names is removed (verified by hand-applied mutations, listed in docs/release-evidence.md).
test('gap: records without an id make the total PARTIAL, with an id they do not', () => {
  const noId = wf.extractTranscriptTelemetry(jl({ usage: { input_tokens: 5, output_tokens: 1 } }));
  assert.strictEqual(noId.completeness, 'PARTIAL');
  assert.match(noId.gaps.join('\n'), /no id, so a duplicated line cannot be detected/);
  const withId = wf.extractTranscriptTelemetry(jl({ id: 'a', usage: { input_tokens: 5, output_tokens: 1 } }));
  assert.strictEqual(withId.completeness, 'COMPLETE');
  assert.deepStrictEqual(withId.gaps, []);
});

test('gap: a requested session excludes records that name no session, and unscoped records are reported', () => {
  const r = wf.extractTranscriptTelemetry(jl(
    { id: 'a', session_id: 's1', usage: { input_tokens: 5, output_tokens: 1 } },
    { id: 'b', usage: { input_tokens: 700, output_tokens: 70 } },
  ), { sessionId: 's1' });
  assert.strictEqual(r.inputTokens, 5, 'the record with no session id is not summed');
  assert.strictEqual(r.unscopedRecords, 1);
  assert.strictEqual(r.completeness, 'PARTIAL');
  const only = wf.extractTranscriptTelemetry(jl({ id: 'b', usage: { input_tokens: 700, output_tokens: 70 } }), { sessionId: 's1' });
  assert.strictEqual(only.inputTokens, null, 'nothing verifiable in scope is a null total, not zero');
  assert.strictEqual(only.completeness, 'NONE');
});

test('gap: tagged and untagged records together are not one scoped total', () => {
  const r = wf.extractTranscriptTelemetry(jl(
    { id: 'a', session_id: 's1', usage: { input_tokens: 5, output_tokens: 1 } },
    { id: 'b', usage: { input_tokens: 5, output_tokens: 1 } },
  ));
  assert.strictEqual(r.completeness, 'PARTIAL');
  assert.match(r.gaps.join('\n'), /carry no session id while others do/);
  const scoped = wf.extractTranscriptTelemetry(jl({ id: 'a', session_id: 's1', usage: { input_tokens: 5, output_tokens: 1 } }), { sessionId: 's1' });
  assert.strictEqual(scoped.completeness, 'COMPLETE');
});

test('gap: cache-read reported by only some records is a lower bound, in transcripts and declared rows', () => {
  const t = wf.extractTranscriptTelemetry(jl(
    { id: 'a', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 100 } },
    { id: 'b', usage: { input_tokens: 5, output_tokens: 1 } },
  ));
  assert.strictEqual(t.cachedTokens, 100);
  assert.strictEqual(t.completeness, 'PARTIAL');
  assert.match(t.gaps.join('\n'), /cache-read reported by 1 of 2 records/);
  const all = wf.extractTranscriptTelemetry(jl(
    { id: 'a', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 100 } },
    { id: 'b', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 0 } },
  ));
  assert.strictEqual(all.completeness, 'COMPLETE', 'a reported zero is a value');
  const d = wf.parseTokenTelemetry(ws('- researcher | input: 10 | output: 5 | cached: 3 | model: m', '- qa-engineer | input: 1 | output: 1 | model: m'));
  assert.strictEqual(d.completeness, 'PARTIAL');
  assert.match(d.gaps.join('\n'), /cached tokens declared by 1 of 2 agents/);
  assert.strictEqual(wf.parseTokenTelemetry(ws('- researcher | input: 10 | output: 5 | model: m', '- qa-engineer | input: 1 | output: 1 | model: m')).completeness, 'COMPLETE', 'no agent declaring cache is not a gap');
});

test('gaps do not change the telemetry CLI exit code, invalid input still does', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-tele-gap-'));
  try {
    const run = (name, text) => {
      const f = path.join(dir, name);
      fs.writeFileSync(f, text);
      return require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '../skills/ship-feature/scripts/workflow-check.js'), 'telemetry', f, '--compact'], { encoding: 'utf8' });
    };
    const gapOnly = run('gap.jsonl', jl({ usage: { input_tokens: 5, output_tokens: 1 } }));
    assert.strictEqual(gapOnly.status, 0, gapOnly.stderr);
    assert.strictEqual(JSON.parse(gapOnly.stdout).completeness, 'PARTIAL');
    assert.strictEqual(run('bad.jsonl', jl({ id: 'a', usage: { input_tokens: -1, output_tokens: 1 } })).status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Whole-tree v3 accounting, cost contract, snapshot verification, acceptance and summary metrics ----
// Synthetic stream-json fixtures only; none of these is runtime evidence.
const evAssistant = ({ id, session = 's1', parent = null, model = 'claude-sonnet-5-5', input = 0, output = 0, cc = 0, cr = 0, usage = true } = {}) => ({
  type: 'assistant', session_id: session, parent_tool_use_id: parent,
  message: { id, model, ...(usage ? { usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: cc, cache_read_input_tokens: cr } } : {}) },
});
const evAssistantNoSession = (opts = {}) => { const e = evAssistant(opts); delete e.session_id; return e; };
const evResult = ({ session = 's1', models, total, extra = {} }) => ({ type: 'result', subtype: 'success', session_id: session, total_cost_usd: total, modelUsage: models, ...extra });
const evTask = ({ tool = 'tu1', type = 'backend-engineer', task = 'task-1', session = 's1' } = {}) => ({ type: 'system', subtype: 'task_started', session_id: session, tool_use_id: tool, subagent_type: type, task_id: task });
const modelUsage = (input, output, cc, cr, cost) => ({ inputTokens: input, outputTokens: output, cacheCreationInputTokens: cc, cacheReadInputTokens: cr, costUSD: cost, provider: 'anthropic', costBasis: 'provider-reported', canonicalModel: 'claude-sonnet-5-5' });

test('accounting v3: duplicate assistant/result snapshots are counted once; observed blocks have null output and derived totals', () => {
  const events = [
    evTask({}),
    evAssistant({ id: 'm1', input: 16, output: 200, cc: 1000, cr: 5000 }),
    evAssistant({ id: 'm1', input: 16, output: 200, cc: 1000, cr: 5000 }),
    evTask({ tool: 'tu2', type: 'frontend-engineer', task: 'task-2' }),
    evAssistant({ id: 'm2', parent: 'tu1', input: 4, output: 300, cc: 100, cr: 2000 }),
    evAssistant({ id: 'm3', parent: 'tu2', input: 1, output: 0, cc: 0, cr: 0 }),
    evResult({ models: { 'claude-sonnet-5-5': modelUsage(21, 1000, 1100, 7000, 0.1) }, total: 0.1 }),
    evResult({ models: { 'claude-sonnet-5-5': modelUsage(21, 1000, 1100, 7000, 0.1) }, total: 0.1 }),
  ];
  const a = claudeAccounting(events);
  assert.strictEqual(a.accountingStatus, 'COMPLETE');
  assert.strictEqual(a.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(a.schemaValidity, 'VALID');
  assert.strictEqual(a.accountingValidity, 'VALID');
  assert.strictEqual(a.aggregationCompleteness, 'COMPLETE');
  assert.strictEqual(a.agentAllocationStatus, 'PARTIAL', 'observed split can never be COMPLETE because observed output is UNKNOWN');
  assert.strictEqual(a.resultSnapshotVerification.status, 'VERIFIED');
  assert.strictEqual(a.resultSnapshotVerification.snapshotCount, 1);
  assert.strictEqual(a.resultSnapshotVerification.completeFields, true);
  assert.strictEqual(a.resultSnapshotVerification.sameSession, true);
  assert.strictEqual(a.resultSnapshotVerification.noDisappearingModels, true);
  assert.strictEqual(a.resultSnapshotVerification.monotonicTokens, true);
  assert.strictEqual(a.resultSnapshotVerification.monotonicCost, true);
  assert.strictEqual(a.resultSnapshotVerification.usedSnapshot, true);
  assert.deepStrictEqual(a.resultSnapshotVerification.reasons, []);
  assert.strictEqual(a.dedupe.snapshotVerificationStatus, 'VERIFIED');
  assert.strictEqual(a.dedupe.conflictingResultSnapshots, 0);
  assert.strictEqual(a.dedupe.duplicateAssistantEvents, 1);
  assert.strictEqual(a.dedupe.assistantOutputPlaceholders, 0);
  assert.strictEqual(a.dedupe.duplicateResultSnapshots, 1);
  assert.strictEqual(a.dedupe.distinctResultSnapshots, 1);
  assert.strictEqual(a.dedupe.uniqueAssistantMessages, 3);
  const wt = a.wholeTreeUsage;
  assert.deepStrictEqual([wt.inputTokens, wt.outputTokens, wt.cacheCreationInputTokens, wt.cacheReadInputTokens, wt.nonCached, wt.processed],
    [21, 1000, 1100, 7000, 2121, 9121]);
  assert.strictEqual(wt.runtimeEstimatedCostUsd, 0.1);
  assert.strictEqual(wt.fieldProvenance.processed, 'COMPLETE');
  assert.strictEqual(wt.fieldProvenance.source, 'result.modelUsage[model] aggregate');
  assert.strictEqual(a.runtimeEstimatedCostUsd, 0.1);
  assert.strictEqual('totalCostUsd' in a, false);
  const main = a.mainAgentUsage;
  assert.deepStrictEqual([main.inputTokens, main.outputTokens, main.cacheCreationInputTokens, main.cacheReadInputTokens, main.nonCached, main.processed],
    [16, null, 1000, 5000, null, null]);
  assert.strictEqual(main.messages, 1);
  assert.strictEqual(main.model, 'claude-sonnet-5-5');
  assert.strictEqual(main.completeness, 'COMPLETE');
  assert.strictEqual(main.fieldProvenance.outputTokens, 'UNKNOWN');
  assert.strictEqual(main.fieldProvenance.inputTokens, 'COMPLETE');
  assert.strictEqual(main.fieldProvenance.nonCached, 'UNKNOWN');
  assert.strictEqual(a.mainAgent.agentId, 'main');
  assert.deepStrictEqual(a.subagents.map((s) => s.agentId), ['backend-engineer', 'frontend-engineer']);
  assert.ok(a.subagents.every((s) => s.outputTokens === null && s.nonCached === null && s.processed === null && s.fieldProvenance.outputTokens === 'UNKNOWN'));
  const sub = a.subagentUsage;
  assert.deepStrictEqual([sub.inputTokens, sub.outputTokens, sub.cacheCreationInputTokens, sub.cacheReadInputTokens, sub.nonCached, sub.processed],
    [5, null, 100, 2000, null, null]);
  assert.strictEqual(a.subagents.reduce((n, s) => n + s.messages, 0), 2);
  const un = a.unallocatedUsage;
  assert.deepStrictEqual([un.inputTokens, un.outputTokens, un.cacheCreationInputTokens, un.cacheReadInputTokens, un.nonCached, un.processed],
    [0, null, 0, 0, null, null]);
  assert.match(un.basis, /wholeTreeUsage - \(observed mainAgentUsage \+ observed subagentUsage\)/);
  assert.match(a.reasons.join('\n'), /agent allocation partial/);
  assert.match(a.reasons.join('\n'), /placeholder/);
  const c = a.cost;
  assert.strictEqual(c.runtimeEstimatedCostUsd, 0.1);
  assert.strictEqual(c.providerInvoiceCostUsd, null);
  assert.strictEqual(c.runtimeEstimateConsistency, 'RECONCILED');
  assert.match(c.runtimeEstimateBasis, /reconciled with sum\(result\.modelUsage\[\]\.costUSD\) within 1e-6 USD/);
  assert.strictEqual(c.runtimeEstimateSource, 'result.total_cost_usd + result.modelUsage[].costUSD');
  assert.strictEqual(c.costScope, 'single-cli-invocation');
  assert.strictEqual(c.currency, 'USD');
  assert.deepStrictEqual(c.reasons, []);
  assert.strictEqual('providerReportedCost' in c, false);
  assert.strictEqual('estimatedCost' in c, false);
  assert.strictEqual('costAccountingStatus' in c, false);
  assert.match(a.provenance.tokens, /result\.modelUsage\[model\]/);
  assert.match(a.provenance.split, /assistant\.message\.usage/);
  assert.strictEqual(a.perModelUsage['claude-sonnet-5-5'].processed, 9121);
  assert.strictEqual(a.perModelUsage['claude-sonnet-5-5'].costUSD, 0.1);
});

test('accounting v3: auxiliary models stay in per-model usage and unallocated input/cache split', () => {
  const a = claudeAccounting([
    evAssistant({ id: 'm1', input: 10, output: 100, cc: 500, cr: 2000 }),
    evResult({ models: {
      'claude-sonnet-5-5': modelUsage(10, 100, 500, 2000, 0.1),
      'claude-haiku-5-5': modelUsage(2, 20, 0, 100, 0.002),
    }, total: 0.102 }),
  ]);
  assert.strictEqual(a.accountingStatus, 'COMPLETE');
  assert.strictEqual(a.wholeTreeStatus, 'COMPLETE');
  assert.deepStrictEqual([a.wholeTreeUsage.inputTokens, a.wholeTreeUsage.outputTokens, a.wholeTreeUsage.processed], [12, 120, 2732]);
  assert.strictEqual(a.wholeTreeUsage.runtimeEstimatedCostUsd, 0.102);
  assert.deepStrictEqual(Object.keys(a.perModelUsage).sort(), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.strictEqual(a.perModelUsage['claude-haiku-5-5'].processed, 122);
  assert.strictEqual(a.perModelUsage['claude-haiku-5-5'].costUSD, 0.002);
  assert.strictEqual(a.cost.runtimeEstimatedCostUsd, 0.102);
  assert.strictEqual(a.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(a.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.deepStrictEqual([a.unallocatedUsage.inputTokens, a.unallocatedUsage.outputTokens, a.unallocatedUsage.cacheCreationInputTokens, a.unallocatedUsage.cacheReadInputTokens, a.unallocatedUsage.processed],
    [2, null, 0, 100, null], 'auxiliary model usage is not silently dropped from the observed residual');
  assert.strictEqual(a.subagentUsage.inputTokens, null, 'no subagent events is not claimed as zero usage');
  assert.strictEqual(a.subagentUsage.processed, null);
  assert.strictEqual(a.agentAllocationStatus, 'PARTIAL');
  assert.match(a.reasons.join('\n'), /no subagent events observed \(subagent usage not claimed zero\)/);
});

test('accounting v3: invalid or missing numeric fields stay null and are never summed as zero', () => {
  const ev = (mu, total) => [evAssistant({ id: 'm1', input: 5, output: 5, cc: 0, cr: 0 }), evResult({ models: mu, total })];
  const invalid = claudeAccounting(ev({ m: { inputTokens: 5, outputTokens: '10', cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0.01 } }, 0.01));
  assert.strictEqual(invalid.schemaValidity, 'INVALID');
  assert.strictEqual(invalid.wholeTreeStatus, 'INVALID');
  assert.strictEqual(invalid.accountingStatus, 'INVALID');
  assert.strictEqual(invalid.accountingValidity, 'INVALID');
  assert.strictEqual(invalid.resultSnapshotVerification.status, 'INVALID');
  assert.strictEqual(invalid.dedupe.snapshotVerificationStatus, 'INVALID');
  assert.strictEqual(invalid.wholeTreeUsage.inputTokens, 5, 'valid fields are kept');
  assert.strictEqual(invalid.wholeTreeUsage.outputTokens, null, 'an invalid value is null, not zero');
  assert.strictEqual(invalid.wholeTreeUsage.nonCached, null);
  assert.strictEqual(invalid.wholeTreeUsage.processed, null);
  assert.match(invalid.reasons.join('\n'), /modelUsage\[m\]\.outputTokens is not a non-negative integer/);
  assert.strictEqual(invalid.cost.providerInvoiceCostUsd, null);

  const negative = claudeAccounting(ev({ m: { inputTokens: 5, outputTokens: -3, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0.01 } }, 0.01));
  assert.strictEqual(negative.wholeTreeUsage.outputTokens, null);
  assert.strictEqual(negative.wholeTreeStatus, 'INVALID');
  assert.strictEqual(negative.accountingStatus, 'INVALID');

  const missing = claudeAccounting(ev({ m: { inputTokens: 5, outputTokens: 10, cacheCreationInputTokens: 0 } }, 0.01));
  assert.strictEqual(missing.schemaValidity, 'VALID');
  assert.strictEqual(missing.wholeTreeStatus, 'PARTIAL');
  assert.strictEqual(missing.resultSnapshotVerification.status, 'PARTIAL');
  assert.strictEqual(missing.resultSnapshotVerification.usedSnapshot, true);
  assert.match(missing.resultSnapshotVerification.reasons.join('\n'), /missing token or cost fields/);
  assert.strictEqual(missing.wholeTreeUsage.inputTokens, 5);
  assert.strictEqual(missing.wholeTreeUsage.cacheReadInputTokens, null);
  assert.strictEqual(missing.wholeTreeUsage.nonCached, null);
  assert.strictEqual(missing.wholeTreeUsage.processed, null);
  assert.strictEqual(missing.cost.runtimeEstimateConsistency, 'PARTIAL');
  assert.strictEqual(missing.cost.runtimeEstimatedCostUsd, 0.01);
  assert.strictEqual(missing.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(missing.accountingStatus, 'PARTIAL');
  assert.match(missing.reasons.join('\n'), /missing token field/);

  const zero = claudeAccounting(ev({ m: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0 } }, 0));
  assert.strictEqual(zero.accountingStatus, 'COMPLETE', 'a reported zero is a value');
  assert.strictEqual(zero.wholeTreeUsage.processed, 0);
  assert.strictEqual(zero.runtimeEstimatedCostUsd, 0);
  assert.strictEqual(zero.cost.runtimeEstimatedCostUsd, 0);
  assert.strictEqual(zero.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(zero.cost.providerInvoiceCostUsd, null);
});

test('cost contract v3: reconciliation tolerance, mismatch withholding, invalid costs, partial single source and absent cost', () => {
  const ev = (models, total) => [evAssistant({ id: 'm1', input: 1, output: 1, cc: 0, cr: 0 }), evResult({ models, total })];
  const tolerance = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, 0.1) }, 0.1000005));
  assert.strictEqual(tolerance.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(tolerance.cost.runtimeEstimatedCostUsd, 0.1000005);
  assert.strictEqual(tolerance.accountingStatus, 'COMPLETE');

  const mismatch = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, 0.1) }, 0.100002));
  assert.strictEqual(mismatch.cost.runtimeEstimateConsistency, 'MISMATCH');
  assert.strictEqual(mismatch.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(mismatch.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(mismatch.runtimeEstimatedCostUsd, null);
  assert.strictEqual(mismatch.wholeTreeUsage.runtimeEstimatedCostUsd, null);
  assert.strictEqual(mismatch.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(mismatch.accountingStatus, 'PARTIAL');
  assert.match(mismatch.cost.reasons.join('\n'), /runtime cost mismatch/);
  assert.match(mismatch.reasons.join('\n'), /runtime cost mismatch/);

  const badModelCost = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, -0.1) }, 0.1));
  assert.strictEqual(badModelCost.cost.runtimeEstimateConsistency, 'INVALID');
  assert.strictEqual(badModelCost.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(badModelCost.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(badModelCost.accountingStatus, 'INVALID');
  assert.strictEqual(badModelCost.wholeTreeStatus, 'INVALID');
  assert.strictEqual(badModelCost.schemaValidity, 'INVALID');

  const badTotalCost = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, 0.1) }, '0.1'));
  assert.strictEqual(badTotalCost.cost.runtimeEstimateConsistency, 'INVALID');
  assert.strictEqual(badTotalCost.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(badTotalCost.accountingStatus, 'INVALID');
  assert.match(badTotalCost.reasons.join('\n'), /result\.total_cost_usd is not a non-negative finite number/);

  const nonFinite = claudeAccounting(ev({ m: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: NaN } }, 0.1));
  assert.strictEqual(nonFinite.cost.runtimeEstimateConsistency, 'INVALID');
  assert.strictEqual(nonFinite.cost.providerInvoiceCostUsd, null);

  const totalOnly = claudeAccounting(ev({ m: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } }, 0.1));
  assert.strictEqual(totalOnly.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(totalOnly.cost.runtimeEstimateConsistency, 'PARTIAL');
  assert.strictEqual(totalOnly.cost.runtimeEstimatedCostUsd, 0.1);
  assert.strictEqual(totalOnly.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(totalOnly.accountingStatus, 'PARTIAL');
  assert.match(totalOnly.cost.reasons.join('\n'), /per-model costUSD incomplete/);

  const modelOnly = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, 0.1) }, undefined));
  assert.strictEqual(modelOnly.cost.runtimeEstimateConsistency, 'PARTIAL');
  assert.strictEqual(modelOnly.cost.runtimeEstimatedCostUsd, 0.1);
  assert.strictEqual(modelOnly.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(modelOnly.accountingStatus, 'PARTIAL');
  assert.match(modelOnly.cost.reasons.join('\n'), /result\.total_cost_usd missing/);

  const noCost = claudeAccounting(ev({ m: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } }, undefined));
  assert.strictEqual(noCost.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(noCost.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(noCost.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(noCost.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(noCost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(noCost.accountingStatus, 'PARTIAL');
  for (const a of [tolerance, mismatch, badModelCost, badTotalCost, nonFinite, totalOnly, modelOnly, noCost]) {
    assert.strictEqual(a.cost.providerInvoiceCostUsd, null, 'a client-side CLI estimate is never a provider invoice');
    if (['MISMATCH', 'INVALID', 'NONE'].includes(a.cost.runtimeEstimateConsistency)) {
      assert.strictEqual(a.cost.runtimeEstimatedCostUsd, null, 'unreconciled estimates are withheld');
    }
  }

  const noAggregate = claudeAccounting([evAssistant({ id: 'm1', input: 1, output: 1, cc: 0, cr: 0 }), evResult({ models: {}, total: 0.1, extra: { usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })]);
  assert.strictEqual(noAggregate.wholeTreeStatus, 'NONE');
  assert.strictEqual(noAggregate.wholeTreeUsage.inputTokens, null);
  assert.strictEqual(noAggregate.runtimeEstimatedCostUsd, null);
  assert.strictEqual(noAggregate.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(noAggregate.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(noAggregate.perModelUsage, null);
  assert.strictEqual(noAggregate.resultSnapshotVerification.status, 'NONE');
  assert.strictEqual(noAggregate.accountingStatus, 'PARTIAL');
  assert.match(noAggregate.reasons.join('\n'), /whole-tree usage unavailable/);
});
const assertWithheld = (a, status) => {
  assert.strictEqual(a.accountingStatus, 'UNKNOWN');
  assert.strictEqual(a.wholeTreeStatus, 'UNKNOWN');
  assert.strictEqual(a.aggregationCompleteness, 'UNKNOWN');
  assert.deepStrictEqual([a.wholeTreeUsage.inputTokens, a.wholeTreeUsage.outputTokens, a.wholeTreeUsage.cacheCreationInputTokens,
    a.wholeTreeUsage.cacheReadInputTokens, a.wholeTreeUsage.nonCached, a.wholeTreeUsage.processed, a.wholeTreeUsage.runtimeEstimatedCostUsd],
  [null, null, null, null, null, null, null]);
  assert.strictEqual(a.runtimeEstimatedCostUsd, null);
  assert.strictEqual(a.perModelUsage, null);
  assert.strictEqual(a.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(a.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(a.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(a.resultSnapshotVerification.status, status);
  assert.strictEqual(a.resultSnapshotVerification.usedSnapshot, false);
  assert.strictEqual(a.dedupe.snapshotVerificationStatus, status);
  assert.ok(a.dedupe.conflictingResultSnapshots >= 1);
};

test('snapshot policy: a verified monotonic cumulative sequence uses the latest snapshot and allows a new model', () => {
  const cumulative = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evAssistant({ id: 'm2', input: 7, output: 15, cc: 0, cr: 150 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
    evResult({ models: { m: modelUsage(12, 25, 0, 250, 0.12) }, total: 0.12 }),
  ]);
  assert.strictEqual(cumulative.accountingStatus, 'COMPLETE');
  assert.strictEqual(cumulative.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(cumulative.dedupe.duplicateResultSnapshots, 0);
  assert.strictEqual(cumulative.dedupe.distinctResultSnapshots, 2);
  assert.strictEqual(cumulative.dedupe.conflictingResultSnapshots, 0);
  assert.strictEqual(cumulative.dedupe.snapshotVerificationStatus, 'VERIFIED');
  const v = cumulative.resultSnapshotVerification;
  assert.deepStrictEqual([v.status, v.snapshotCount, v.completeFields, v.sameSession, v.noDisappearingModels, v.monotonicTokens, v.monotonicCost, v.usedSnapshot],
    ['VERIFIED', 2, true, true, true, true, true, true]);
  assert.deepStrictEqual([cumulative.wholeTreeUsage.inputTokens, cumulative.wholeTreeUsage.outputTokens,
    cumulative.wholeTreeUsage.cacheCreationInputTokens, cumulative.wholeTreeUsage.cacheReadInputTokens,
    cumulative.wholeTreeUsage.nonCached, cumulative.wholeTreeUsage.processed, cumulative.runtimeEstimatedCostUsd],
  [12, 25, 0, 250, 37, 287, 0.12], 'latest cumulative snapshot, never the sum of snapshots');
  assert.strictEqual(cumulative.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(cumulative.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(cumulative.perModelUsage.m.inputTokens, 12);
  assert.strictEqual(cumulative.perModelUsage.m.costUSD, 0.12);
  assert.deepStrictEqual([cumulative.mainAgentUsage.inputTokens, cumulative.mainAgentUsage.outputTokens,
    cumulative.mainAgentUsage.cacheReadInputTokens, cumulative.mainAgentUsage.messages],
  [12, null, 250, 2]);
  assert.strictEqual(cumulative.unallocatedUsage.inputTokens, 0);
  assert.strictEqual(cumulative.unallocatedUsage.cacheReadInputTokens, 0);

  const newModel = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { a: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
    evResult({ models: { a: modelUsage(12, 25, 0, 250, 0.1), b: modelUsage(1, 2, 0, 3, 0.02) }, total: 0.12 }),
  ]);
  assert.strictEqual(newModel.accountingStatus, 'COMPLETE');
  assert.strictEqual(newModel.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(newModel.resultSnapshotVerification.status, 'VERIFIED');
  assert.deepStrictEqual(Object.keys(newModel.perModelUsage).sort(), ['a', 'b']);
  assert.deepStrictEqual([newModel.wholeTreeUsage.inputTokens, newModel.wholeTreeUsage.outputTokens,
    newModel.wholeTreeUsage.cacheReadInputTokens, newModel.wholeTreeUsage.processed], [13, 27, 253, 293]);
  assert.strictEqual(newModel.perModelUsage.b.costUSD, 0.02);
  assert.strictEqual(newModel.runtimeEstimatedCostUsd, 0.12);
});

test('snapshot policy: failed multi-snapshot cumulative verification withholds whole-tree/cost as UNKNOWN null', () => {
  const costDecrease = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.2) }, total: 0.2 }),
    evResult({ models: { m: modelUsage(12, 25, 0, 250, 0.1) }, total: 0.1 }),
  ]);
  assertWithheld(costDecrease, 'INVALID');
  assert.strictEqual(costDecrease.resultSnapshotVerification.completeFields, true);
  assert.strictEqual(costDecrease.resultSnapshotVerification.monotonicTokens, true);
  assert.strictEqual(costDecrease.resultSnapshotVerification.monotonicCost, false);
  assert.match(costDecrease.resultSnapshotVerification.reasons.join('\n'), /cost non-monotonic|total cost non-monotonic/);

  const disappearing = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { a: modelUsage(5, 10, 0, 100, 0.05), b: modelUsage(1, 1, 0, 0, 0.01) }, total: 0.06 }),
    evResult({ models: { a: modelUsage(10, 20, 0, 200, 0.06) }, total: 0.06 }),
  ]);
  assertWithheld(disappearing, 'INVALID');
  assert.strictEqual(disappearing.resultSnapshotVerification.noDisappearingModels, false);
  assert.match(disappearing.resultSnapshotVerification.reasons.join('\n'), /model b disappears/);

  const tokenReset = claudeAccounting([
    evAssistant({ id: 'm1', input: 10, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(10, 10, 0, 100, 0.1) }, total: 0.1 }),
    evResult({ models: { m: modelUsage(5, 20, 0, 150, 0.1) }, total: 0.1 }),
  ]);
  assertWithheld(tokenReset, 'INVALID');
  assert.strictEqual(tokenReset.resultSnapshotVerification.monotonicTokens, false);
  assert.strictEqual(tokenReset.resultSnapshotVerification.monotonicCost, true);
  assert.match(tokenReset.resultSnapshotVerification.reasons.join('\n'), /token reset\/non-monotonic/);

  const sessionMismatch = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ session: 's1', models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
    evResult({ session: 's2', models: { m: modelUsage(12, 25, 0, 250, 0.12) }, total: 0.12 }),
  ]);
  assertWithheld(sessionMismatch, 'INVALID');
  assert.strictEqual(sessionMismatch.resultSnapshotVerification.sameSession, false);
  assert.match(sessionMismatch.resultSnapshotVerification.reasons.join('\n'), /do not share one verified session/);

  const incomplete = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
    evResult({ models: { m: { inputTokens: 12, outputTokens: 25, cacheCreationInputTokens: 0, costUSD: 0.12 } }, total: 0.12 }),
  ]);
  assertWithheld(incomplete, 'PARTIAL');
  assert.strictEqual(incomplete.resultSnapshotVerification.completeFields, false);
  assert.match(incomplete.reasons.join('\n'), /unverified result aggregates/);
  assert.match(incomplete.reasons.join('\n'), /missing token or cost fields/);

  const malformed = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
    evResult({ models: { m: { inputTokens: 12, outputTokens: '25', cacheCreationInputTokens: 0, cacheReadInputTokens: 250, costUSD: 0.12 } }, total: 0.12 }),
  ]);
  assertWithheld(malformed, 'INVALID');
  assert.strictEqual(malformed.schemaValidity, 'INVALID');
  assert.match(malformed.reasons.join('\n'), /outputTokens is not a non-negative integer/);
});

test('snapshot policy: one incomplete snapshot keeps PARTIAL fields; one malformed snapshot is INVALID', () => {
  const incomplete = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 0 }),
    evResult({ models: { m: { inputTokens: 5, outputTokens: 10, cacheCreationInputTokens: 0 } }, total: 0.01 }),
  ]);
  assert.strictEqual(incomplete.accountingStatus, 'PARTIAL');
  assert.strictEqual(incomplete.wholeTreeStatus, 'PARTIAL');
  assert.strictEqual(incomplete.resultSnapshotVerification.status, 'PARTIAL');
  assert.strictEqual(incomplete.resultSnapshotVerification.usedSnapshot, true);
  assert.strictEqual(incomplete.wholeTreeUsage.inputTokens, 5);
  assert.strictEqual(incomplete.wholeTreeUsage.outputTokens, 10);
  assert.strictEqual(incomplete.wholeTreeUsage.cacheReadInputTokens, null);
  assert.strictEqual(incomplete.wholeTreeUsage.processed, null);

  const malformed = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 0 }),
    evResult({ models: { m: { inputTokens: -1, outputTokens: 10, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0.01 } }, total: 0.01 }),
  ]);
  assert.strictEqual(malformed.accountingStatus, 'INVALID');
  assert.strictEqual(malformed.wholeTreeStatus, 'INVALID');
  assert.strictEqual(malformed.schemaValidity, 'INVALID');
  assert.strictEqual(malformed.resultSnapshotVerification.status, 'INVALID');
  assert.strictEqual(malformed.resultSnapshotVerification.usedSnapshot, true);
  assert.match(malformed.resultSnapshotVerification.reasons.join('\n'), /missing token or cost fields|malformed/);
  assert.strictEqual(malformed.wholeTreeUsage.inputTokens, null);
});

test('assistant dedupe: output placeholder is ignored and counted; conflicts invalidate allocation; untagged/unidentified events are diagnosed', () => {
  const placeholder = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evAssistant({ id: 'm1', input: 5, output: 999, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 50, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(placeholder.accountingStatus, 'COMPLETE');
  assert.strictEqual(placeholder.dedupe.duplicateAssistantEvents, 1);
  assert.strictEqual(placeholder.dedupe.assistantOutputPlaceholders, 1);
  assert.strictEqual(placeholder.dedupe.uniqueAssistantMessages, 1);
  assert.strictEqual(placeholder.mainAgentUsage.messages, 1);
  assert.strictEqual(placeholder.mainAgentUsage.inputTokens, 5);
  assert.strictEqual(placeholder.mainAgentUsage.outputTokens, null);
  assert.strictEqual(placeholder.wholeTreeUsage.outputTokens, 50);

  const conflict = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evAssistant({ id: 'm1', input: 6, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(conflict.dedupe.assistantConflicts, 1);
  assert.match(conflict.reasons.join('\n'), /assistant message conflict/);
  assert.strictEqual(conflict.agentAllocationStatus, 'INVALID');
  assert.strictEqual(conflict.mainAgentUsage.inputTokens, 5);

  const untagged = claudeAccounting([
    evAssistantNoSession({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(untagged.dedupe.untaggedAssistantEvents, 1);
  assert.strictEqual(untagged.sessionIdentity, 'PARTIAL');
  assert.strictEqual(untagged.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(untagged.accountingStatus, 'PARTIAL', 'untagged events block COMPLETE accounting');
  assert.match(untagged.reasons.join('\n'), /session identity gap/);

  const noId = claudeAccounting([
    evAssistant({ id: undefined, input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(noId.dedupe.unidentifiedAssistantEvents, 1);
  assert.match(noId.reasons.join('\n'), /unidentified assistant events/);
  assert.notStrictEqual(noId.agentAllocationStatus, 'COMPLETE');
});

test('allocation v3: declared/unknown subagents and out-of-range splits are diagnosed; allocation is never COMPLETE', () => {
  const declared = claudeAccounting([
    evTask({ tool: 'tu1', type: 'backend-engineer', task: 't1' }),
    evTask({ tool: 'tu2', type: 'frontend-engineer', task: 't2' }),
    evAssistant({ id: 'm1', input: 10, output: 20, cc: 0, cr: 100 }),
    evAssistant({ id: 'm2', parent: 'tu1', usage: false }),
    evResult({ models: { m: modelUsage(10, 20, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(declared.subagents.length, 2);
  assert.strictEqual(declared.subagents[0].messages, 1);
  assert.strictEqual(declared.subagents[0].completeness, 'PARTIAL');
  assert.strictEqual(declared.subagents[0].outputTokens, null);
  assert.strictEqual(declared.subagents[1].messages, 0);
  assert.strictEqual(declared.subagents[1].completeness, 'NONE');
  assert.strictEqual(declared.subagentUsage.inputTokens, null);
  assert.strictEqual(declared.subagentUsage.processed, null);
  assert.strictEqual(declared.unallocatedUsage.processed, null);
  assert.strictEqual(declared.agentAllocationStatus, 'PARTIAL');
  assert.match(declared.reasons.join('\n'), /declared subagent frontend-engineer \(task t2\) has no assistant usage events/);
  assert.match(declared.reasons.join('\n'), /assistant usage gaps/);

  const unknownSub = claudeAccounting([
    evAssistant({ id: 'm1', input: 2, output: 1, cc: 0, cr: 1 }),
    evAssistant({ id: 'm2', parent: 'orphan-tool', input: 3, output: 1, cc: 0, cr: 2 }),
    evResult({ models: { m: modelUsage(5, 2, 0, 3, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(unknownSub.subagents.length, 1);
  assert.strictEqual(unknownSub.subagents[0].agentId, 'unknown-subagent');
  assert.strictEqual(unknownSub.subagents[0].provenance.includes('no task_started mapping'), true);
  assert.match(unknownSub.reasons.join('\n'), /has no task_started mapping/);

  const over = claudeAccounting([
    evAssistant({ id: 'm1', input: 20, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(over.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(over.agentAllocationStatus, 'INVALID');
  assert.strictEqual(over.unallocatedUsage.inputTokens, null);
  assert.match(over.reasons.join('\n'), /observed split exceeds whole-tree aggregate for inputTokens/);

  for (const a of [declared, unknownSub, over]) {
    assert.notStrictEqual(a.agentAllocationStatus, 'COMPLETE');
  }
  assert.notStrictEqual(claudeAccounting([]).agentAllocationStatus, 'COMPLETE');
  assert.strictEqual(aggregateAccounting([], { runtime: 'claude' }).accountingStatus, 'NONE');
  const agy = aggregateAccounting([], { runtime: 'agy' });
  assert.strictEqual(agy.accountingStatus, 'UNKNOWN');
  assert.strictEqual(agy.wholeTreeStatus, 'UNKNOWN');
  assert.strictEqual(agy.agentAllocationStatus, 'UNKNOWN');
  assert.strictEqual(agy.runtimeEstimatedCostUsd, null);
  assert.strictEqual(agy.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(agy.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(agy.resultSnapshotVerification.status, 'NONE');
  assert.match(agy.reasons.join('\n'), /Antigravity telemetry is UNVERIFIED/);

  const empty = aggregateAccounting([], { runtime: 'claude' });
  assert.strictEqual(empty.accountingStatus, 'NONE');
  assert.strictEqual(empty.wholeTreeStatus, 'NONE');
  assert.strictEqual(empty.agentAllocationStatus, 'NONE');
  assert.strictEqual(empty.schemaValidity, 'NONE');
  assert.strictEqual(empty.sessionIdentity, 'MISSING');
  assert.strictEqual(empty.wholeTreeUsage.inputTokens, null);
  assert.strictEqual(empty.wholeTreeUsage.runtimeEstimatedCostUsd, null);
  assert.strictEqual(empty.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(empty.perModelUsage, null);
  assert.strictEqual(empty.dedupe.snapshotVerificationStatus, 'NONE');
  assert.strictEqual(empty.resultSnapshotVerification.status, 'NONE');
});

test('session scope v3: session mismatch withholds totals; a missing session keeps PARTIAL valid fields', () => {
  const sessionMismatch = claudeAccounting([
    evAssistant({ id: 'm1', session: 's1', input: 1, output: 1, cc: 0, cr: 0 }),
    evAssistant({ id: 'm2', session: 's2', input: 100, output: 100, cc: 0, cr: 0 }),
    evResult({ session: 's1', models: { m: modelUsage(1, 1, 0, 0, 0.1) }, total: 0.1 }),
  ]);
  assert.strictEqual(sessionMismatch.accountingStatus, 'UNKNOWN');
  assert.strictEqual(sessionMismatch.wholeTreeStatus, 'UNKNOWN');
  assert.deepStrictEqual([sessionMismatch.wholeTreeUsage.inputTokens, sessionMismatch.wholeTreeUsage.outputTokens,
    sessionMismatch.wholeTreeUsage.runtimeEstimatedCostUsd, sessionMismatch.runtimeEstimatedCostUsd], [null, null, null, null]);
  assert.strictEqual(sessionMismatch.perModelUsage, null);
  assert.strictEqual(sessionMismatch.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(sessionMismatch.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(sessionMismatch.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(sessionMismatch.dedupe.outOfScopeAssistantEvents, 1);
  assert.match(sessionMismatch.reasons.join('\n'), /session mismatch/);
  assert.deepStrictEqual(sessionMismatch.sessionIds, ['s1', 's2']);

  const missingSession = claudeAccounting([
    evAssistant({ id: 'm1', session: null, input: 1, output: 1, cc: 0, cr: 0 }),
    evResult({ session: null, models: { m: modelUsage(1, 1, 0, 0, 0.1) }, total: 0.1 }),
  ]);
  assert.strictEqual(missingSession.sessionId, null);
  assert.strictEqual(missingSession.sessionIdentity, 'MISSING');
  assert.strictEqual(missingSession.resultSnapshotVerification.status, 'PARTIAL');
  assert.strictEqual(missingSession.resultSnapshotVerification.usedSnapshot, true);
  assert.strictEqual(missingSession.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(missingSession.accountingStatus, 'PARTIAL');
  assert.match(missingSession.reasons.join('\n'), /session identity missing/);
});
test('multi-turn aggregation: unverified resume withholds totals in a null v3 shape and attaches resumeVerification', () => {
  const ev = (id, output, cost) => [
    evAssistant({ id, input: 5, output, cc: 0, cr: 0 }),
    evResult({ models: { m: modelUsage(5, output, 0, 0, cost) }, total: cost }),
  ];
  const t1 = claudeAccounting(ev('m1', 10, 0.05));
  const t2 = claudeAccounting(ev('m2', 20, 0.07));
  assert.strictEqual(t1.accountingStatus, 'COMPLETE');
  assert.strictEqual(t2.accountingStatus, 'COMPLETE');
  const agg = aggregateAccounting([t1, t2]);
  assert.strictEqual(agg.accountingStatus, 'UNKNOWN');
  assert.strictEqual(agg.wholeTreeStatus, 'UNKNOWN');
  assert.strictEqual(agg.aggregationCompleteness, 'UNKNOWN');
  assert.strictEqual(agg.aggregationMode, 'withheld-unverified');
  assert.strictEqual(agg.turnCount, 2);
  assert.deepStrictEqual([agg.sessionId, agg.sessionIds, agg.sessionIdentity], ['s1', ['s1'], 'COMPLETE']);
  assert.deepStrictEqual([agg.wholeTreeUsage.inputTokens, agg.wholeTreeUsage.outputTokens, agg.wholeTreeUsage.cacheCreationInputTokens,
    agg.wholeTreeUsage.cacheReadInputTokens, agg.wholeTreeUsage.nonCached, agg.wholeTreeUsage.processed, agg.wholeTreeUsage.runtimeEstimatedCostUsd],
  [null, null, null, null, null, null, null]);
  assert.deepStrictEqual([agg.mainAgentUsage.inputTokens, agg.mainAgentUsage.outputTokens, agg.mainAgentUsage.processed,
    agg.subagentUsage.inputTokens, agg.subagentUsage.processed, agg.unallocatedUsage.inputTokens, agg.unallocatedUsage.processed],
  [null, null, null, null, null, null, null]);
  assert.strictEqual(agg.perModelUsage, null);
  assert.strictEqual(agg.runtimeEstimatedCostUsd, null);
  assert.strictEqual(agg.cost.runtimeEstimateConsistency, 'NONE');
  assert.strictEqual(agg.cost.runtimeEstimatedCostUsd, null);
  assert.strictEqual(agg.cost.providerInvoiceCostUsd, null);
  assert.deepStrictEqual(agg.dedupe.turnAccountingStatuses, ['COMPLETE', 'COMPLETE']);
  assert.strictEqual(agg.dedupe.turnCount, 2);
  assert.strictEqual(agg.dedupe.multiTurn, 'withheld-unverified');
  assert.strictEqual(agg.resumeVerification.status, 'NOT_APPLICABLE');
  assert.strictEqual(agg.resumeVerification.aggregationAllowed, false);
  assert.strictEqual(agg.resumeVerification.minimumTurns, 2);
  assert.strictEqual(agg.resumeVerification.turnCount, 2);
  assert.match(agg.reasons.join('\n'), /not summed/);

  const resumed = aggregateAccounting([t1, t2], { resumed: true });
  assert.strictEqual(resumed.accountingStatus, 'UNKNOWN');
  assert.strictEqual(resumed.wholeTreeUsage.inputTokens, null);
  assert.strictEqual(resumed.resumeVerification.status, 'UNVERIFIED');
  assert.strictEqual(resumed.resumeVerification.aggregationAllowed, false);
  assert.ok(resumed.resumeVerification.failedChecks.includes('combinedObservedWithinFinalAggregate'));
  assert.strictEqual(resumed.dedupe.snapshotVerificationStatus, 'UNVERIFIED');
  assert.strictEqual(incrementalTurnAccountings([t1, t2], { resumed: true }), null);

  const single = aggregateAccounting([t1]);
  assert.strictEqual(single.turnCount, 1);
  assert.strictEqual(single.aggregationMode, 'single-invocation');
  assert.strictEqual(single.wholeTreeUsage.inputTokens, 5);
  assert.strictEqual(single.wholeTreeUsage.runtimeEstimatedCostUsd, 0.05);
  assert.strictEqual(single.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(aggregateAccounting([t1], { runtime: 'agy' }).accountingStatus, 'UNKNOWN');
});

test('verified cumulative resume uses the final snapshot and derives per-turn deltas as v3 observed/cost shapes', () => {
  const t1 = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  const t2 = claudeAccounting([
    evAssistant({ id: 'm2', input: 7, output: 15, cc: 0, cr: 150 }),
    evResult({ models: { m: modelUsage(12, 25, 0, 250, 0.12) }, total: 0.12 }),
  ]);
  const agg = aggregateAccounting([t1, t2], { resumed: true });
  assert.strictEqual(agg.accountingStatus, 'COMPLETE');
  assert.strictEqual(agg.accountingValidity, 'VALID');
  assert.strictEqual(agg.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(agg.aggregationMode, 'cumulative-resume');
  assert.strictEqual(agg.turnCount, 2);
  assert.deepStrictEqual([agg.wholeTreeUsage.inputTokens, agg.wholeTreeUsage.outputTokens,
    agg.wholeTreeUsage.cacheCreationInputTokens, agg.wholeTreeUsage.cacheReadInputTokens,
    agg.wholeTreeUsage.nonCached, agg.wholeTreeUsage.processed, agg.wholeTreeUsage.runtimeEstimatedCostUsd],
  [12, 25, 0, 250, 37, 287, 0.12]);
  assert.strictEqual(agg.runtimeEstimatedCostUsd, 0.12);
  assert.strictEqual('totalCostUsd' in agg, false);
  assert.strictEqual(agg.cost.runtimeEstimatedCostUsd, 0.12);
  assert.strictEqual(agg.cost.providerInvoiceCostUsd, null);
  assert.strictEqual(agg.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(agg.mainAgentUsage.inputTokens, 12);
  assert.strictEqual(agg.mainAgentUsage.outputTokens, null);
  assert.strictEqual(agg.mainAgentUsage.cacheReadInputTokens, 250);
  assert.strictEqual(agg.mainAgentUsage.nonCached, null);
  assert.strictEqual(agg.mainAgentUsage.processed, null);
  assert.strictEqual(agg.mainAgentUsage.messages, 2);
  assert.strictEqual(agg.mainAgentUsage.completeness, 'COMPLETE');
  assert.strictEqual(agg.mainAgentUsage.fieldProvenance.outputTokens, 'UNKNOWN');
  assert.deepStrictEqual([agg.subagentUsage.inputTokens, agg.subagentUsage.outputTokens, agg.subagentUsage.processed], [null, null, null]);
  assert.deepStrictEqual([agg.unallocatedUsage.inputTokens, agg.unallocatedUsage.outputTokens,
    agg.unallocatedUsage.cacheCreationInputTokens, agg.unallocatedUsage.cacheReadInputTokens,
    agg.unallocatedUsage.nonCached, agg.unallocatedUsage.processed], [0, null, 0, 0, null, null]);
  assert.match(agg.unallocatedUsage.basis, /final cumulative wholeTreeUsage/);
  assert.strictEqual(agg.agentAllocationStatus, 'PARTIAL');
  assert.strictEqual(agg.perModelUsage.m.inputTokens, 12);
  assert.strictEqual(agg.perModelUsage.m.outputTokens, 25);
  assert.strictEqual(agg.perModelUsage.m.costUSD, 0.12);
  assert.strictEqual(agg.resultSnapshotVerification.status, 'VERIFIED');
  assert.strictEqual(agg.dedupe.multiTurn, 'cumulative-resume');
  assert.strictEqual(agg.dedupe.cumulativeVerified, true);
  assert.strictEqual(agg.dedupe.snapshotVerificationStatus, 'VERIFIED');
  assert.deepStrictEqual(agg.dedupe.turnAccountingStatuses, ['COMPLETE', 'COMPLETE']);
  assert.match(agg.provenance.tokens, /final cumulative/);
  assert.match(agg.provenance.cost, /final cumulative/);
  assert.strictEqual(agg.resumeVerification.status, 'VERIFIED');
  assert.strictEqual(agg.resumeVerification.aggregationAllowed, true);
  assert.deepStrictEqual(agg.resumeVerification.failedChecks, []);
  assert.ok(Object.values(agg.resumeVerification.checks).every(Boolean));

  const perTurn = incrementalTurnAccountings([t1, t2], { resumed: true });
  assert.strictEqual(perTurn.length, 2);
  assert.strictEqual(perTurn[0].aggregationMode, 'initial-turn');
  assert.strictEqual(perTurn[0].runtimeEstimatedCostUsd, 0.05);
  assert.strictEqual(perTurn[1].aggregationMode, 'incremental-resume-delta');
  assert.deepStrictEqual([perTurn[1].wholeTreeUsage.inputTokens, perTurn[1].wholeTreeUsage.outputTokens,
    perTurn[1].wholeTreeUsage.cacheCreationInputTokens, perTurn[1].wholeTreeUsage.cacheReadInputTokens,
    perTurn[1].wholeTreeUsage.nonCached, perTurn[1].wholeTreeUsage.processed, perTurn[1].wholeTreeUsage.runtimeEstimatedCostUsd],
  [7, 15, 0, 150, 22, 172, 0.07]);
  assert.strictEqual(perTurn[1].runtimeEstimatedCostUsd, 0.07);
  assert.strictEqual(perTurn[1].cost.runtimeEstimatedCostUsd, 0.07);
  assert.strictEqual(perTurn[1].cost.providerInvoiceCostUsd, null);
  assert.strictEqual(perTurn[1].cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.match(perTurn[1].cost.runtimeEstimateSource, /derived delta/);
  assert.strictEqual(perTurn[1].mainAgentUsage.outputTokens, null);
  assert.strictEqual(perTurn[1].unallocatedUsage.inputTokens, 0);
  assert.strictEqual(perTurn[1].unallocatedUsage.outputTokens, null);
  assert.strictEqual(perTurn[1].unallocatedUsage.processed, null);
  assert.strictEqual(perTurn[1].agentAllocationStatus, 'PARTIAL');
  assert.match(perTurn[1].reasons.join('\n'), /per-turn usage derived as delta/);
  assert.strictEqual(perTurn[0].wholeTreeUsage.processed + perTurn[1].wholeTreeUsage.processed, agg.wholeTreeUsage.processed);
  assert.ok(Math.abs(perTurn[0].runtimeEstimatedCostUsd + perTurn[1].runtimeEstimatedCostUsd - agg.runtimeEstimatedCostUsd) < 1e-9);
  assert.strictEqual('totalCostUsd' in perTurn[0], false);
  assert.strictEqual('totalCostUsd' in perTurn[1], false);

  const differentSession = claudeAccounting([
    evAssistant({ id: 'm2', session: 's2', input: 7, output: 15, cc: 0, cr: 150 }),
    evResult({ session: 's2', models: { m: modelUsage(12, 25, 0, 250, 0.12) }, total: 0.12 }),
  ]);
  assert.strictEqual(aggregateAccounting([t1, differentSession], { resumed: true }).accountingStatus, 'UNKNOWN');
  assert.strictEqual(incrementalTurnAccountings([t1, differentSession], { resumed: true }), null);
});

const cumTurn = ({ id, session = 's1', obsInput, wt, models, cost }) => claudeAccounting([
  evAssistant({ id, session, input: obsInput, output: 10, cc: 0, cr: 0 }),
  evResult({ session, models: models || { m: modelUsage(wt.input, wt.output, wt.cc, wt.cr, cost) }, total: cost }),
]);

test('verifyCumulativeResume: checks signal, minimum turns, valid turns, per-turn status and same session', () => {
  const wt1 = { input: 5, output: 10, cc: 0, cr: 100 };
  const wt2 = { input: 12, output: 25, cc: 0, cr: 250 };
  const t1 = cumTurn({ id: 'm1', obsInput: 5, wt: wt1, cost: 0.05 });
  const t2 = cumTurn({ id: 'm2', obsInput: 7, wt: wt2, cost: 0.12 });
  const ok = verifyCumulativeResume([t1, t2], true);
  assert.strictEqual(ok.status, 'VERIFIED');
  assert.strictEqual(ok.aggregationAllowed, true);
  assert.strictEqual(ok.turnCount, 2);
  assert.strictEqual(ok.minimumTurns, 2);
  assert.deepStrictEqual(ok.failedChecks, []);
  assert.deepStrictEqual(ok.reasons, []);
  assert.ok(Object.values(ok.checks).every(Boolean));

  const notResumed = verifyCumulativeResume([t1, t2], false);
  assert.strictEqual(notResumed.status, 'NOT_APPLICABLE');
  assert.strictEqual(notResumed.resumed, false);
  assert.strictEqual(notResumed.aggregationAllowed, false);
  assert.strictEqual(notResumed.checks.resumed, false);
  assert.match(notResumed.reasons.join('\n'), /resumed signal is false or absent/);

  const one = verifyCumulativeResume([t1], true);
  assert.strictEqual(one.status, 'INSUFFICIENT_TURNS');
  assert.strictEqual(one.turnCount, 1);
  assert.strictEqual(one.checks.minimumTurns, false);
  assert.ok(one.failedChecks.includes('minimumTurns'));
  assert.match(one.reasons.join('\n'), /at least 2 turns are required/);
  const none = verifyCumulativeResume(null, true);
  assert.strictEqual(none.status, 'INSUFFICIENT_TURNS');
  assert.strictEqual(none.turnCount, 0);

  const badTurn = verifyCumulativeResume([t1, null], true);
  assert.strictEqual(badTurn.status, 'UNVERIFIED');
  assert.strictEqual(badTurn.turnCount, 2);
  assert.strictEqual(badTurn.checks.turnsValid, false);
  assert.ok(badTurn.failedChecks.includes('turnsValid'));
  assert.match(badTurn.reasons.join('\n'), /turn accountings are missing or malformed/);

  const partialTurn = claudeAccounting([
    evAssistant({ id: 'm2', input: 7, output: 15, cc: 0, cr: 0 }),
    evResult({ models: { m: { inputTokens: 12, outputTokens: 25, cacheCreationInputTokens: 0, costUSD: 0.12 } }, total: 0.12 }),
  ]);
  assert.strictEqual(partialTurn.accountingStatus, 'PARTIAL');
  const partial = verifyCumulativeResume([t1, partialTurn], true);
  assert.strictEqual(partial.status, 'UNVERIFIED');
  assert.ok(partial.failedChecks.includes('perTurnAccountingComplete'));
  assert.ok(partial.failedChecks.includes('perTurnWholeTreeComplete'));
  assert.match(partial.reasons.join('\n'), /not every turn accounting is COMPLETE/);

  const invalidTurn = claudeAccounting([
    evAssistant({ id: 'm2', input: 7, output: 15, cc: 0, cr: 0 }),
    evResult({ models: { m: { inputTokens: -1, outputTokens: 25, cacheCreationInputTokens: 0, cacheReadInputTokens: 250, costUSD: 0.12 } }, total: 0.12 }),
  ]);
  const invalid = verifyCumulativeResume([t1, invalidTurn], true);
  assert.ok(invalid.failedChecks.includes('perTurnSchemaValid'));
  assert.match(invalid.reasons.join('\n'), /not every turn schema is VALID/);

  const other = cumTurn({ id: 'm2', session: 's2', obsInput: 7, wt: wt2, cost: 0.12 });
  const session = verifyCumulativeResume([t1, other], true);
  assert.strictEqual(session.status, 'UNVERIFIED');
  assert.strictEqual(session.checks.sameSession, false);
  assert.ok(session.failedChecks.includes('sameSession'));
  assert.match(session.reasons.join('\n'), /do not share exactly one verified session/);
});

test('verifyCumulativeResume: monotonic totals/per-model, sum reconciliation, disappearing models and combined observed split', () => {
  const t1 = cumTurn({ id: 'm1', obsInput: 5, wt: { input: 5, output: 10, cc: 0, cr: 100 }, cost: 0.05 });
  const t2 = cumTurn({ id: 'm2', obsInput: 7, wt: { input: 12, output: 25, cc: 0, cr: 250 }, cost: 0.12 });

  const reset = cumTurn({ id: 'm2', obsInput: 2, wt: { input: 4, output: 5, cc: 0, cr: 50 }, cost: 0.04 });
  const nonMono = verifyCumulativeResume([t1, reset], true);
  assert.strictEqual(nonMono.status, 'UNVERIFIED');
  for (const k of ['wholeTreeTokensMonotonic', 'wholeTreeCostMonotonic', 'perModelTokensMonotonic', 'perModelCostMonotonic', 'combinedObservedWithinFinalAggregate']) {
    assert.ok(nonMono.failedChecks.includes(k), k);
  }
  assert.match(nonMono.reasons.join('\n'), /not monotonic non-decreasing across resume snapshots/);

  const badTokens = { ...t2, perModelUsage: { ...t2.perModelUsage, m: { ...t2.perModelUsage.m, inputTokens: t2.perModelUsage.m.inputTokens + 1 } } };
  const sumTokens = verifyCumulativeResume([t1, badTokens], true);
  assert.ok(sumTokens.failedChecks.includes('perModelTotalsMatchWholeTree'));
  assert.match(sumTokens.reasons.join('\n'), /per-model token\/cost sums do not match/);
  const badCost = { ...t2, perModelUsage: { ...t2.perModelUsage, m: { ...t2.perModelUsage.m, costUSD: t2.perModelUsage.m.costUSD + 0.01 } } };
  const sumCost = verifyCumulativeResume([t1, badCost], true);
  assert.ok(sumCost.failedChecks.includes('perModelTotalsMatchWholeTree'));
  assert.match(sumCost.reasons.join('\n'), /within 1e-6 USD/);

  const withAux = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05), aux: modelUsage(1, 2, 0, 3, 0.01) }, total: 0.06 }),
  ]);
  const noAux = cumTurn({ id: 'm2', obsInput: 7, wt: { input: 12, output: 25, cc: 0, cr: 250 }, cost: 0.12 });
  const disappearing = verifyCumulativeResume([withAux, noAux], true);
  assert.strictEqual(disappearing.status, 'UNVERIFIED');
  assert.deepStrictEqual(disappearing.failedChecks, ['noDisappearingModels']);
  assert.match(disappearing.reasons.join('\n'), /a model disappears/);

  const twoModels = (id, obsInput, a, b, cost) => claudeAccounting([
    evAssistant({ id, input: obsInput, output: 1, cc: 0, cr: 0 }),
    evResult({ models: { a: modelUsage(a.i, a.o, 0, 0, a.cost), b: modelUsage(b.i, b.o, 0, 0, b.cost) }, total: cost }),
  ]);
  const nonMonoModelTokens = verifyCumulativeResume([
    twoModels('m1', 10, { i: 10, o: 10, cost: 0.06 }, { i: 5, o: 5, cost: 0.02 }, 0.08),
    twoModels('m2', 8, { i: 8, o: 12, cost: 0.07 }, { i: 10, o: 5, cost: 0.03 }, 0.10),
  ], true);
  assert.strictEqual(nonMonoModelTokens.checks.wholeTreeTokensMonotonic, true);
  assert.deepStrictEqual(nonMonoModelTokens.failedChecks, ['perModelTokensMonotonic']);
  assert.match(nonMonoModelTokens.reasons.join('\n'), /per-model token totals are not monotonic/);

  const nonMonoModelCost = verifyCumulativeResume([
    twoModels('m1', 10, { i: 10, o: 10, cost: 0.05 }, { i: 5, o: 5, cost: 0.05 }, 0.10),
    twoModels('m2', 12, { i: 12, o: 12, cost: 0.04 }, { i: 10, o: 10, cost: 0.08 }, 0.12),
  ], true);
  assert.strictEqual(nonMonoModelCost.checks.wholeTreeCostMonotonic, true);
  assert.deepStrictEqual(nonMonoModelCost.failedChecks, ['perModelCostMonotonic']);
  assert.match(nonMonoModelCost.reasons.join('\n'), /per-model cost is not monotonic/);

  const observedOverflow = verifyCumulativeResume([
    cumTurn({ id: 'm1', obsInput: 8, wt: { input: 10, output: 10, cc: 0, cr: 0 }, cost: 0.05 }),
    cumTurn({ id: 'm2', obsInput: 8, wt: { input: 10, output: 10, cc: 0, cr: 0 }, cost: 0.06 }),
  ], true);
  assert.deepStrictEqual(observedOverflow.failedChecks, ['combinedObservedWithinFinalAggregate']);
  assert.match(observedOverflow.reasons.join('\n'), /combined observed main\/subagent input\/cache split is unavailable or exceeds/);
});

test('verifyCumulativeResume: historical v2 accounting fields are supported and normalised without rewriting raw records', () => {
  const v2 = ({ session, wt, mainInput, mainCr, cost, model }) => ({
    accountingStatus: 'COMPLETE', wholeTreeStatus: 'COMPLETE', sessionIdentity: 'COMPLETE', schemaValidity: 'VALID',
    sessionId: session, sessionIds: [session],
    cost: { providerReportedCost: cost, estimatedCost: null, costAccountingStatus: 'COMPLETE', costScope: 'single-cli-invocation', costSource: 'result.total_cost_usd', currency: 'USD', reasons: [] },
    wholeTreeUsage: { inputTokens: wt.i, outputTokens: wt.o, cacheCreationInputTokens: 0, cacheReadInputTokens: wt.cr,
      nonCached: wt.i + wt.o, processed: wt.i + wt.o + wt.cr, totalCostUsd: cost },
    mainAgentUsage: { inputTokens: mainInput, outputTokens: 10, cacheCreationInputTokens: 0, cacheReadInputTokens: mainCr, nonCached: null, processed: null, messages: 1, model: 'm', completeness: 'COMPLETE' },
    subagents: [], subagentUsage: { inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, nonCached: null, processed: null },
    perModelUsage: { m: { inputTokens: model.i, outputTokens: model.o, cacheCreationInputTokens: 0, cacheReadInputTokens: model.cr, nonCached: model.i + model.o, processed: model.i + model.o + model.cr, costUSD: model.cost } },
    unallocatedUsage: { inputTokens: wt.i - mainInput, outputTokens: null, cacheCreationInputTokens: 0, cacheReadInputTokens: wt.cr - mainCr, nonCached: null, processed: null, basis: 'legacy' },
    dedupe: {},
  });
  const a = v2({ session: 's1', wt: { i: 5, o: 10, cr: 100 }, mainInput: 5, mainCr: 100, cost: 0.05, model: { i: 5, o: 10, cr: 100, cost: 0.05 } });
  const b = v2({ session: 's1', wt: { i: 12, o: 25, cr: 250 }, mainInput: 7, mainCr: 150, cost: 0.12, model: { i: 12, o: 25, cr: 250, cost: 0.12 } });
  const verified = verifyCumulativeResume([a, b], true);
  assert.strictEqual(verified.status, 'VERIFIED');
  assert.strictEqual(verified.aggregationAllowed, true);
  assert.deepStrictEqual(verified.failedChecks, []);
  assert.strictEqual(a.wholeTreeUsage.totalCostUsd, 0.05, 'input records are not mutated');
  const agg = aggregateAccounting([a, b], { resumed: true });
  assert.strictEqual(agg.accountingStatus, 'COMPLETE');
  assert.strictEqual(agg.aggregationMode, 'cumulative-resume');
  assert.strictEqual('totalCostUsd' in agg, false);
  assert.strictEqual(agg.wholeTreeUsage.runtimeEstimatedCostUsd, 0.12);
  assert.strictEqual(agg.runtimeEstimatedCostUsd, 0.12);
  assert.strictEqual(agg.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(agg.cost.runtimeEstimatedCostUsd, 0.12);
  assert.strictEqual(agg.cost.providerInvoiceCostUsd, null);
  assert.strictEqual('providerReportedCost' in agg.cost, false);
  assert.strictEqual(agg.mainAgentUsage.outputTokens, null);
  assert.strictEqual(agg.mainAgentUsage.inputTokens, 12);
  assert.strictEqual(agg.unallocatedUsage.outputTokens, null);
  assert.strictEqual(agg.perModelUsage.m.outputTokens, 25);
  assert.strictEqual(agg.perModelUsage.m.costUSD, 0.12);
  const perTurn = incrementalTurnAccountings([a, b], { resumed: true });
  assert.strictEqual(perTurn.length, 2);
  assert.strictEqual(perTurn[1].aggregationMode, 'incremental-resume-delta');
  assert.strictEqual(perTurn[1].wholeTreeUsage.processed, 172);
  assert.strictEqual(perTurn[1].runtimeEstimatedCostUsd, 0.07);
  assert.strictEqual(perTurn[1].cost.providerInvoiceCostUsd, null);
});

test('historical F v2 record stays untouched on disk and aggregates to verified v3 shapes read-only', () => {
  const file = path.join(__dirname, '..', 'benchmark', 'results', 'native-e2e-f-20261219', '20261219T063355Z-claude-F-1.json');
  const before = fs.readFileSync(file, 'utf8');
  const record = JSON.parse(before);
  assert.strictEqual(record.schema_version, 2);
  assert.strictEqual(record.turns.length, 2);
  const turns = record.turns.map((t) => t.accounting);
  assert.strictEqual('totalCostUsd' in turns[1], true, 'raw v2 fields are present on disk');
  const verified = verifyCumulativeResume(turns, true);
  assert.strictEqual(verified.status, 'VERIFIED');
  assert.strictEqual(verified.aggregationAllowed, true);
  assert.strictEqual(verified.turnCount, 2);
  assert.strictEqual(verified.minimumTurns, 2);
  assert.deepStrictEqual(verified.failedChecks, []);
  assert.ok(Object.values(verified.checks).every(Boolean));

  const agg = aggregateAccounting(turns, { resumed: true });
  assert.strictEqual(agg.accountingStatus, 'COMPLETE');
  assert.strictEqual(agg.wholeTreeStatus, 'COMPLETE');
  assert.strictEqual(agg.aggregationMode, 'cumulative-resume');
  assert.strictEqual(agg.turnCount, 2);
  assert.strictEqual(agg.wholeTreeUsage.inputTokens, 126);
  assert.strictEqual(agg.wholeTreeUsage.outputTokens, 38380);
  assert.strictEqual(agg.wholeTreeUsage.cacheCreationInputTokens, 149853);
  assert.strictEqual(agg.wholeTreeUsage.cacheReadInputTokens, 2624003);
  assert.strictEqual(agg.wholeTreeUsage.nonCached, 188359);
  assert.strictEqual(agg.wholeTreeUsage.processed, 2812362);
  assert.ok(Math.abs(agg.runtimeEstimatedCostUsd - 1.1151108) < 1e-9);
  assert.ok(Math.abs(agg.wholeTreeUsage.runtimeEstimatedCostUsd - 1.1151108) < 1e-9);
  assert.strictEqual(agg.cost.runtimeEstimateConsistency, 'RECONCILED');
  assert.strictEqual(agg.cost.providerInvoiceCostUsd, null);
  assert.strictEqual('totalCostUsd' in agg, false);
  assert.strictEqual('providerReportedCost' in agg.cost, false);
  assert.strictEqual('estimatedCost' in agg.cost, false);
  assert.strictEqual('costAccountingStatus' in agg.cost, false);
  assert.strictEqual(agg.mainAgentUsage.outputTokens, null);
  assert.strictEqual(agg.mainAgentUsage.nonCached, null);
  assert.strictEqual(agg.mainAgentUsage.processed, null);
  assert.strictEqual(agg.unallocatedUsage.outputTokens, null);
  assert.strictEqual(agg.unallocatedUsage.processed, null);
  assert.notStrictEqual(agg.agentAllocationStatus, 'COMPLETE');
  const modelSums = Object.values(agg.perModelUsage).reduce((s, m) => ({
    input: s.input + m.inputTokens, output: s.output + m.outputTokens, cc: s.cc + m.cacheCreationInputTokens,
    cr: s.cr + m.cacheReadInputTokens, cost: s.cost + m.costUSD,
  }), { input: 0, output: 0, cc: 0, cr: 0, cost: 0 });
  assert.deepStrictEqual([modelSums.input, modelSums.output, modelSums.cc, modelSums.cr],
    [agg.wholeTreeUsage.inputTokens, agg.wholeTreeUsage.outputTokens, agg.wholeTreeUsage.cacheCreationInputTokens, agg.wholeTreeUsage.cacheReadInputTokens]);
  assert.ok(Math.abs(modelSums.cost - 1.1151108) < 1e-9);
  for (const m of Object.values(agg.perModelUsage)) assert.strictEqual(typeof m.costUSD, 'number');

  const perTurn = incrementalTurnAccountings(turns, { resumed: true });
  assert.strictEqual(perTurn.length, 2);
  assert.strictEqual(perTurn[0].aggregationMode, 'initial-turn');
  assert.strictEqual(perTurn[1].aggregationMode, 'incremental-resume-delta');
  assert.strictEqual(perTurn[1].wholeTreeUsage.processed, 2106835);
  assert.strictEqual(perTurn[0].wholeTreeUsage.processed + perTurn[1].wholeTreeUsage.processed, 2812362);
  assert.ok(Math.abs(perTurn[1].runtimeEstimatedCostUsd - 0.7653969) < 1e-9);
  assert.ok(Math.abs(perTurn[1].runtimeEstimatedCostUsd + perTurn[0].runtimeEstimatedCostUsd - agg.runtimeEstimatedCostUsd) < 1e-9);
  assert.strictEqual(perTurn[0].mainAgentUsage.outputTokens, null);
  assert.strictEqual(perTurn[1].mainAgentUsage.outputTokens, null);

  const fromRawTurn = tokensFromAccounting(turns[0]);
  assert.strictEqual(fromRawTurn.input, 34);
  assert.strictEqual(fromRawTurn.output, 11479);
  assert.ok(Math.abs(fromRawTurn.runtimeEstimatedCostUsd - 0.3497139) < 1e-9);
  assert.strictEqual(fromRawTurn.providerInvoiceCostUsd, null);
  const fromAgg = tokensFromAccounting(agg);
  assert.deepStrictEqual([fromAgg.input, fromAgg.output, fromAgg.nonCached, fromAgg.processed], [126, 38380, 188359, 2812362]);
  assert.ok(Math.abs(fromAgg.runtimeEstimatedCostUsd - 1.1151108) < 1e-9);
  assert.strictEqual(fromAgg.providerInvoiceCostUsd, null);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'the raw historical record is not rewritten');
});
test('acceptance v3: scenario acceptance stays separate from reviewer/QA verdicts and exposes policy fields', () => {
  const scenario = {
    profile: 'QUICK', expectAllAgents: [],
    acceptance: { requiredChecks: ['completed', 'probesAllTrue', 'testsPass'], reviewRequired: false, qaRequired: false, basis: 'synthetic basis' },
  };
  const checks = { completed: true, probesAllTrue: true, testsPass: true, buildPasses: true };
  const pass = evaluateAcceptance({ status: 'PASS', checks, scenario });
  assert.strictEqual(pass.policy, 'automated-scenario-checks');
  assert.strictEqual(pass.scenarioPass, true);
  assert.strictEqual(pass.scenarioAccepted, true);
  assert.deepStrictEqual(pass.requiredChecks, ['completed', 'probesAllTrue', 'testsPass']);
  assert.strictEqual(pass.reviewAccepted, null);
  assert.strictEqual(pass.reviewStatus, 'NOT_EVALUATED');
  assert.strictEqual(pass.reviewRequired, false);
  assert.strictEqual(pass.qaAccepted, null);
  assert.strictEqual(pass.qaStatus, 'NOT_EVALUATED');
  assert.strictEqual(pass.qaRequired, false);
  assert.strictEqual(pass.fullyAcceptedTask, true);
  assert.strictEqual(pass.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.strictEqual(pass.policyValid, true);
  assert.deepStrictEqual(pass.policyReasons, []);
  assert.strictEqual(pass.basis, 'synthetic basis');
  assert.deepStrictEqual(pass.profileRules, { profile: 'QUICK', requiredAgents: [], approvalGate: false, reviewRequired: false, qaRequired: false });
  for (const k of ['acceptedTask', 'reviewPass', 'qaPass']) assert.strictEqual(k in pass, false, `${k} is omitted on v3 output`);

  const blocked = evaluateAcceptance({ status: 'BLOCKED', checks, scenario });
  assert.strictEqual(blocked.scenarioPass, false);
  assert.strictEqual(blocked.scenarioAccepted, false);
  assert.strictEqual(blocked.fullyAcceptedTask, false);
  assert.strictEqual(blocked.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
  const missing = evaluateAcceptance({ status: 'PASS', checks: { completed: true, probesAllTrue: true }, scenario });
  assert.strictEqual(missing.scenarioAccepted, false, 'a missing required check is not accepted');
  assert.strictEqual(missing.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');

  const scenarios = require('../benchmark/native-e2e/scenarios.json');
  const fullChecks = Object.fromEntries(scenarios.F.acceptance.requiredChecks.map((c) => [c, true]));
  const full = evaluateAcceptance({ status: 'PASS', checks: fullChecks, scenario: scenarios.F });
  assert.strictEqual(full.policyValid, true);
  assert.strictEqual(full.scenarioPass, true);
  assert.strictEqual(full.scenarioAccepted, true);
  assert.strictEqual(full.reviewRequired, true);
  assert.strictEqual(full.qaRequired, true);
  assert.strictEqual(full.reviewAccepted, null);
  assert.strictEqual(full.reviewStatus, 'NOT_EVALUATED');
  assert.strictEqual(full.qaAccepted, null);
  assert.strictEqual(full.qaStatus, 'NOT_EVALUATED');
  assert.strictEqual(full.fullyAcceptedTask, false, 'FULL requires independent reviewer and QA verdicts this harness does not capture');
  assert.strictEqual(full.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
});

test('acceptance v3: policy validation rejects malformed policies and enforces QUICK/COORDINATED/FULL rules', () => {
  const scenarios = require('../benchmark/native-e2e/scenarios.json');
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const checks = { completed: true, probesAllTrue: true, testsPass: true, newTests: true, expectedAgents: true, noForbiddenAgents: true, buildPasses: true, gateBeforeEdits: true };
  const run = (scenario) => evaluateAcceptance({ status: 'PASS', checks, scenario });
  const reasons = (r) => r.policyReasons.join('\n');

  const none = evaluateAcceptance({ status: 'PASS', checks, scenario: null });
  assert.strictEqual(none.policyValid, false);
  assert.strictEqual(none.scenarioAccepted, false);
  assert.strictEqual(none.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
  assert.match(reasons(none), /scenario acceptance policy missing/);
  assert.match(reasons(none), /unrecognized scenario profile/);
  assert.match(reasons(none), /requiredChecks must be a non-empty array/);
  assert.match(reasons(none), /reviewRequired must be a boolean/);
  assert.match(reasons(none), /qaRequired must be a boolean/);

  const unknownProfile = clone(scenarios.Q);
  unknownProfile.profile = 'TURBO';
  const unknown = run(unknownProfile);
  assert.strictEqual(unknown.policyValid, false);
  assert.match(reasons(unknown), /unrecognized scenario profile: "TURBO"/);

  for (const [label, requiredChecks, pattern] of [
    ['empty', [], /requiredChecks must be a non-empty array/],
    ['duplicate', ['completed', 'completed'], /requiredChecks must be unique/],
    ['blank', ['completed', ' '], /requiredChecks must contain non-empty strings/],
    ['non-string', ['completed', 42], /requiredChecks must contain non-empty strings/],
  ]) {
    const sc = clone(scenarios.Q);
    sc.acceptance.requiredChecks = requiredChecks;
    assert.match(reasons(run(sc)), pattern, label);
  }
  const badReviewType = clone(scenarios.Q);
  badReviewType.acceptance.reviewRequired = 'no';
  assert.match(reasons(run(badReviewType)), /reviewRequired must be a boolean/);
  const badQaType = clone(scenarios.Q);
  badQaType.acceptance.qaRequired = 0;
  assert.match(reasons(run(badQaType)), /qaRequired must be a boolean/);

  const badRulesShape = clone(scenarios.Q);
  badRulesShape.acceptance.profileRules = 'rules';
  assert.match(reasons(run(badRulesShape)), /profileRules must be an object/);
  const badRulesProfile = clone(scenarios.Q);
  badRulesProfile.acceptance.profileRules.profile = 'COORDINATED';
  assert.match(reasons(run(badRulesProfile)), /profileRules\.profile/);
  const badRulesAgent = clone(scenarios.Q);
  badRulesAgent.acceptance.profileRules.requiredAgents = ['frontend-engineer'];
  assert.match(reasons(run(badRulesAgent)), /profileRules requires agent frontend-engineer absent/);
  const badRulesAgentType = clone(scenarios.Q);
  badRulesAgentType.acceptance.profileRules.requiredAgents = ['x', 1];
  assert.match(reasons(run(badRulesAgentType)), /profileRules\.requiredAgents must be an array of strings/);
  const badRulesGate = clone(scenarios.Q);
  badRulesGate.acceptance.profileRules.approvalGate = true;
  assert.match(reasons(run(badRulesGate)), /profileRules\.approvalGate does not match/);
  const badRulesReview = clone(scenarios.Q);
  badRulesReview.acceptance.profileRules.reviewRequired = true;
  assert.match(reasons(run(badRulesReview)), /profileRules\.reviewRequired does not match/);
  const badRulesQa = clone(scenarios.Q);
  badRulesQa.acceptance.profileRules.qaRequired = true;
  assert.match(reasons(run(badRulesQa)), /profileRules\.qaRequired does not match/);

  assert.strictEqual(run(scenarios.Q).policyValid, true);
  assert.strictEqual(run(scenarios.C).policyValid, true);
  assert.strictEqual(run(scenarios.F).policyValid, true);

  const fullMissingAgent = clone(scenarios.F);
  fullMissingAgent.expectAllAgents = fullMissingAgent.expectAllAgents.filter((a) => a !== 'qa-engineer');
  fullMissingAgent.acceptance.profileRules.requiredAgents = fullMissingAgent.acceptance.profileRules.requiredAgents.filter((a) => a !== 'qa-engineer');
  assert.match(reasons(run(fullMissingAgent)), /FULL requires expected agent qa-engineer/);
  const fullNoApproval = clone(scenarios.F);
  delete fullNoApproval.approvalAfterTurn;
  assert.match(reasons(run(fullNoApproval)), /FULL requires an approval gate turn \(approvalAfterTurn\)/);
  const fullNoGateCheck = clone(scenarios.F);
  fullNoGateCheck.acceptance.requiredChecks = fullNoGateCheck.acceptance.requiredChecks.filter((c) => c !== 'gateBeforeEdits');
  assert.match(reasons(run(fullNoGateCheck)), /FULL requiredChecks must include gateBeforeEdits/);
  const fullNoReview = clone(scenarios.F);
  fullNoReview.acceptance.reviewRequired = false;
  fullNoReview.acceptance.profileRules.reviewRequired = false;
  assert.match(reasons(run(fullNoReview)), /FULL requires reviewRequired: true/);
  const fullNoQa = clone(scenarios.F);
  fullNoQa.acceptance.qaRequired = false;
  fullNoQa.acceptance.profileRules.qaRequired = false;
  assert.match(reasons(run(fullNoQa)), /FULL requires qaRequired: true/);

  const coordNoBackend = clone(scenarios.C);
  coordNoBackend.expectAllAgents = coordNoBackend.expectAllAgents.filter((a) => a !== 'backend-engineer');
  coordNoBackend.acceptance.profileRules.requiredAgents = coordNoBackend.acceptance.profileRules.requiredAgents.filter((a) => a !== 'backend-engineer');
  assert.match(reasons(run(coordNoBackend)), /COORDINATED requires expected agent backend-engineer/);
  const coordNoFrontend = clone(scenarios.C);
  coordNoFrontend.expectAllAgents = coordNoFrontend.expectAllAgents.filter((a) => a !== 'frontend-engineer');
  coordNoFrontend.acceptance.profileRules.requiredAgents = coordNoFrontend.acceptance.profileRules.requiredAgents.filter((a) => a !== 'frontend-engineer');
  assert.match(reasons(run(coordNoFrontend)), /COORDINATED requires expected agent frontend-engineer/);
  const coordReview = clone(scenarios.C);
  coordReview.acceptance.reviewRequired = true;
  coordReview.acceptance.profileRules.reviewRequired = true;
  assert.match(reasons(run(coordReview)), /COORDINATED requires reviewRequired: false/);
  const coordQa = clone(scenarios.C);
  coordQa.acceptance.qaRequired = true;
  coordQa.acceptance.profileRules.qaRequired = true;
  assert.match(reasons(run(coordQa)), /COORDINATED requires qaRequired: false/);

  const quickReview = clone(scenarios.Q);
  quickReview.acceptance.reviewRequired = true;
  quickReview.acceptance.profileRules.reviewRequired = true;
  assert.match(reasons(run(quickReview)), /QUICK requires reviewRequired: false/);
  const quickQa = clone(scenarios.Q);
  quickQa.acceptance.qaRequired = true;
  quickQa.acceptance.profileRules.qaRequired = true;
  assert.match(reasons(run(quickQa)), /QUICK requires qaRequired: false/);
});

test('scenarios.json declares v3 acceptance policies, profileRules and preserves prompts, agents and required checks', () => {
  const scenarios = require('../benchmark/native-e2e/scenarios.json');
  assert.deepStrictEqual(Object.keys(scenarios).sort(), ['C', 'F', 'Q']);
  const expected = {
    Q: { profile: 'QUICK', requiredChecks: ['completed', 'probesAllTrue', 'testsPass', 'newTests', 'expectedAgents', 'noForbiddenAgents'],
      expectAllAgents: [], profileRules: { profile: 'QUICK', requiredAgents: [], approvalGate: false, reviewRequired: false, qaRequired: false } },
    C: { profile: 'COORDINATED', requiredChecks: ['completed', 'probesAllTrue', 'testsPass', 'newTests', 'expectedAgents', 'noForbiddenAgents', 'buildPasses'],
      expectAllAgents: ['backend-engineer', 'frontend-engineer'], profileRules: { profile: 'COORDINATED', requiredAgents: ['backend-engineer', 'frontend-engineer'], approvalGate: false, reviewRequired: false, qaRequired: false } },
    F: { profile: 'FULL', requiredChecks: ['completed', 'probesAllTrue', 'testsPass', 'newTests', 'expectedAgents', 'noForbiddenAgents', 'gateBeforeEdits'],
      expectAllAgents: ['pm-architect', 'backend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'],
      profileRules: { profile: 'FULL', requiredAgents: ['pm-architect', 'backend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'], approvalGate: true, reviewRequired: true, qaRequired: true } },
  };
  for (const [key, sc] of Object.entries(scenarios)) {
    const exp = expected[key];
    assert.strictEqual(sc.profile, exp.profile);
    assert.deepStrictEqual(sc.expectAllAgents, exp.expectAllAgents, key);
    assert.deepStrictEqual(sc.acceptance.requiredChecks, exp.requiredChecks, key);
    assert.deepStrictEqual(sc.acceptance.profileRules, exp.profileRules, key);
    assert.strictEqual(sc.acceptance.reviewRequired, exp.profileRules.reviewRequired, key);
    assert.strictEqual(sc.acceptance.qaRequired, exp.profileRules.qaRequired, key);
    assert.match(sc.acceptance.basis, /independent reviewer and QA verdicts are not evaluated by this harness \(NOT_EVALUATED\)/, key);
    assert.match(sc.turns[0], /^\/ship-feature/, key);
    const checks = Object.fromEntries(sc.acceptance.requiredChecks.map((c) => [c, true]));
    const a = evaluateAcceptance({ status: 'PASS', checks, scenario: sc });
    assert.strictEqual(a.policyValid, true, key);
    assert.deepStrictEqual(a.policyReasons, [], key);
    assert.strictEqual(a.scenarioPass, true, key);
    assert.strictEqual(a.scenarioAccepted, true, key);
    assert.strictEqual(a.reviewAccepted, null, key);
    assert.strictEqual(a.reviewStatus, 'NOT_EVALUATED', key);
    assert.strictEqual(a.qaAccepted, null, key);
    assert.strictEqual(a.qaStatus, 'NOT_EVALUATED', key);
    assert.strictEqual(a.fullyAcceptedTask, key !== 'F', key);
    assert.strictEqual(a.fullyAcceptedTaskStatus, key === 'F' ? 'NOT_EVALUATED' : 'ACCEPTED', key);
  }
  assert.strictEqual(scenarios.F.approvalAfterTurn, 1);
  assert.strictEqual(scenarios.F.turns.length, 2);
  assert.strictEqual(scenarios.F.turns[1], 'approved');
});
const summaryScenarios = require('../benchmark/native-e2e/scenarios.json');
const summaryCostV3 = (cost) => ({ runtimeEstimatedCostUsd: cost, providerInvoiceCostUsd: null, runtimeEstimateConsistency: 'RECONCILED',
  runtimeEstimateBasis: 'reconciled', runtimeEstimateSource: 'result.total_cost_usd', costScope: 'single-cli-invocation', currency: 'USD', reasons: [] });
const summaryAccountingV3 = ({ cost = 0.1, status = 'COMPLETE', wholeTree = status === 'COMPLETE' ? 'COMPLETE' : 'UNKNOWN' } = {}) => ({
  accountingStatus: status, wholeTreeStatus: wholeTree, agentAllocationStatus: 'PARTIAL', schemaValidity: 'VALID',
  accountingValidity: status === 'COMPLETE' ? 'VALID' : 'PARTIAL', sessionIdentity: 'COMPLETE',
  mainAgentUsage: { inputTokens: 10, outputTokens: 999, cacheCreationInputTokens: 0, cacheReadInputTokens: 100, nonCached: 999, processed: 999, messages: 1, model: 'm', completeness: 'COMPLETE' },
  subagentUsage: { inputTokens: 5, outputTokens: 777, cacheCreationInputTokens: 0, cacheReadInputTokens: 50, nonCached: 777, processed: 777 },
  unallocatedUsage: { inputTokens: 2, outputTokens: 3, cacheCreationInputTokens: 0, cacheReadInputTokens: 5, nonCached: 3, processed: 3, basis: 'basis' },
  subagents: [{ agentId: 'a' }],
  wholeTreeUsage: { inputTokens: 17, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 155, nonCached: 37, processed: 192, runtimeEstimatedCostUsd: status === 'COMPLETE' ? cost : null },
  runtimeEstimatedCostUsd: status === 'COMPLETE' ? cost : null,
  perModelUsage: { m: { inputTokens: 17, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 155, nonCached: 37, processed: 192, costUSD: status === 'COMPLETE' ? cost : null, provider: 'firstParty', costBasis: 'list', canonicalModel: 'm' } },
  cost: status === 'COMPLETE' ? summaryCostV3(cost) : { runtimeEstimatedCostUsd: null, providerInvoiceCostUsd: null, runtimeEstimateConsistency: 'NONE', runtimeEstimateBasis: null, runtimeEstimateSource: null, costScope: null, currency: 'USD', reasons: ['withheld'] },
  dedupe: { snapshotVerificationStatus: 'VERIFIED' }, reasons: [],
});
const summaryAccountingV2 = ({ cost = 0.2 } = {}) => ({
  accountingStatus: 'COMPLETE', wholeTreeStatus: 'COMPLETE', agentAllocationStatus: 'PARTIAL', schemaValidity: 'VALID', accountingValidity: 'VALID', sessionIdentity: 'COMPLETE',
  mainAgentUsage: { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 100, nonCached: 30, processed: 130, messages: 1, model: 'm', completeness: 'COMPLETE' },
  subagentUsage: { inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, nonCached: null, processed: null },
  subagents: [],
  unallocatedUsage: { inputTokens: 0, outputTokens: null, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, nonCached: null, processed: null, basis: 'b' },
  wholeTreeUsage: { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 100, nonCached: 30, processed: 130, totalCostUsd: cost },
  perModelUsage: { m: { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 100, nonCached: 30, processed: 130, costUSD: cost } },
  cost: { providerReportedCost: cost, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'COMPLETE', costAccountingMethod: 'm', costSource: 'result.total_cost_usd', currency: 'USD', reasons: [] },
  dedupe: {}, reasons: [],
});
const summaryAccept = (key, status) => {
  const sc = summaryScenarios[key];
  const checks = Object.fromEntries(sc.acceptance.requiredChecks.map((c) => [c, true]));
  return evaluateAcceptance({ status, checks, scenario: sc });
};
const summaryRecV3 = ({ status = 'PASS', cost = 0.1, accounting, acceptance, scenario = 'Q', profile = 'QUICK', head = 'ddddddd4444', cache = { controlled: false }, totals = {} } = {}) => ({
  schema_version: 3, status, repo: { head, dirty: false }, runtime: { name: 'claude', version: '2.1.0 (Claude Code)' }, permissions: 'limited', model: 'm', scenario, profile, cache,
  totals: { durationS: 30, nonCached: 100, processed: 1000, cacheRead: 900, runtimeEstimatedCostUsd: cost, providerInvoiceCostUsd: null, agentsInvoked: ['a'], toolInvocations: 1, retries: 0, ...totals },
  ...(accounting ? { accounting } : {}), ...(acceptance ? { acceptance } : {}),
});
const summaryLegacyRec = ({ status = 'PASS', scenario = 'C', profile = 'COORDINATED', head = 'ccccccc3333', totals = {}, acceptance } = {}) => ({
  schema_version: 2, status, repo: { head, dirty: false }, runtime: { name: 'claude' }, model: 'm', scenario, profile, cache: { controlled: false },
  totals: { durationS: 30, nonCached: 100, processed: 1000, cacheRead: 900, agentsInvoked: ['a'], toolInvocations: 1, retries: 0, ...totals },
  ...(acceptance ? { acceptance } : {}),
});
const readSummaryRows = (dir) => {
  const log = console.log; console.log = () => {};
  try { summarize(dir); } finally { console.log = log; }
  return JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
};

test('summary v3: all-attempt cost scope, finished-run perPass scope and per-status coverage are explicit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v3-summary-'));
  try {
    const write = (name, rec) => fs.writeFileSync(path.join(dir, name), JSON.stringify(rec));
    write('pass.json', summaryRecV3({ status: 'PASS', cost: 0.1, accounting: summaryAccountingV3({ cost: 0.1 }), acceptance: summaryAccept('Q', 'PASS') }));
    write('fail.json', summaryRecV3({ status: 'FAIL', cost: 0.3, accounting: summaryAccountingV3({ cost: 0.3 }), acceptance: summaryAccept('Q', 'FAIL') }));
    write('blocked.json', summaryRecV3({ status: 'BLOCKED', cost: 0.2, accounting: summaryAccountingV3({ cost: 0.2 }), acceptance: summaryAccept('Q', 'BLOCKED') }));
    const rows = readSummaryRows(dir);
    assert.strictEqual(rows.length, 1);
    const row = rows[0];
    assert.deepStrictEqual([row.runs, row.pass, row.fail, row.blocked, row.error, row.timeout], [3, 1, 1, 1, 0, 0]);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.6, 'all 3 attempts including BLOCKED');
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, 0.6, 'all attempt costs / 1 accepted scenario task');
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.6);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, 0.6);
    assert.match(row.runtimeEstimatedCostBasis, /per-task metrics include PASS\/FAIL\/BLOCKED\/ERROR\/TIMEOUT attempts and are null unless the group is COMPARABLE/);
    assert.match(row.runtimeEstimatedCostBasis, /perPass separately covers finished PASS\+FAIL attempts only \(BLOCKED\/ERROR\/TIMEOUT excluded from its numerator\) divided by scenario passes/);
    assert.match(row.runtimeEstimatedCostBasis, /^v3 accounting: runtimeEstimatedCostUsd/);
    assert.deepStrictEqual({ ...row.perPass, basis: undefined }, { passes: 1, finishedRuns: 2, costUsd: 0.4, nonCached: 200, basis: undefined },
      'perPass excludes BLOCKED from numerator: (0.1 + 0.3) / 1 pass');
    assert.match(row.perPass.basis, /finished runs \(PASS\+FAIL only; BLOCKED\/ERROR\/TIMEOUT excluded from numerator\)/);
    assert.deepStrictEqual(row.costCoverage, {
      attempts: 3, known: 3, unknown: 0, allKnown: true, knownCostSumUsd: 0.6,
      byStatus: {
        PASS: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.1 },
        FAIL: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.3 },
        BLOCKED: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.2 },
        ERROR: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        TIMEOUT: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
      },
    });
    assert.deepStrictEqual(row.costSourceCounts, { accountingV3: 3, accountingV2: 0, legacy: 0, total: 3 });
    assert.strictEqual(row.acceptance.scenarioPass, 1);
    assert.strictEqual(row.acceptance.scenarioAccepted, 1);
    assert.strictEqual(row.acceptance.fullyAcceptedTask, 1);
    assert.deepStrictEqual(row.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 1, NOT_ACCEPTED: 2, NOT_EVALUATED: 0 });
    assert.strictEqual(row.acceptance.reviewAccepted, null);
    assert.strictEqual(row.acceptance.reviewEvaluated, 0);
    assert.strictEqual(row.acceptance.qaAccepted, null);
    assert.strictEqual(row.acceptance.qaEvaluated, 0);
    assert.match(row.acceptance.basis, /independent reviewer and QA verdicts are not evaluated by this harness \(NOT_EVALUATED\)/);
    assert.strictEqual(row.runtimeEstimatedCostUsd.median, 0.2, 'median over finished runs');
    assert.strictEqual(row.accounting.statuses.COMPLETE, 3);
    assert.strictEqual(row.accounting.completeRecords, 2, 'completeRecords counts finished PASS/FAIL only');
    assert.strictEqual(row.accounting.wholeTreeCompleteRecords, 2);
    assert.strictEqual(row.accounting.recordsWithAccounting, 3);
    assert.strictEqual(row.accounting.legacyRecords, 0);
    assert.strictEqual(row.accounting.cost.recordsWithCost, 2);
    assert.strictEqual(row.accounting.cost.reconciledRecords, 2);
    assert.deepStrictEqual(row.accounting.cost.consistency, { RECONCILED: 2, MISMATCH: 0, PARTIAL: 0, NONE: 0, INVALID: 0 });
    assert.strictEqual(row.accounting.cost.v2CompleteRecords, 0);
    assert.strictEqual(row.accounting.cost.providerInvoiceRecords, 0);
    assert.strictEqual(row.accounting.cost.estimatedCostRecords, 0);
    for (const key of ['costPerAcceptedTaskUsd', 'totalAttemptsCostUsd', 'costPerAcceptedTaskBasis']) {
      assert.strictEqual(key in row, false, `${key} is omitted on v3 summaries`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('summary v3: FULL scenarios are accepted but never fully accepted; reviewer/QA stay NOT_EVALUATED', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v3-full-'));
  try {
    fs.writeFileSync(path.join(dir, 'f.json'), JSON.stringify(summaryRecV3({ status: 'PASS', cost: 0.7, scenario: 'F', profile: 'FULL',
      accounting: summaryAccountingV3({ cost: 0.7 }), acceptance: summaryAccept('F', 'PASS') })));
    const [row] = readSummaryRows(dir);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.7);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, 0.7);
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null, 'no fully accepted task -> no metric, not zero');
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, 0.7);
    assert.strictEqual(row.perPass.passes, 1);
    assert.strictEqual(row.perPass.costUsd, 0.7);
    assert.strictEqual(row.acceptance.scenarioPass, 1);
    assert.strictEqual(row.acceptance.scenarioAccepted, 1);
    assert.strictEqual(row.acceptance.fullyAcceptedTask, 0);
    assert.deepStrictEqual(row.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 0, NOT_ACCEPTED: 0, NOT_EVALUATED: 1 });
    assert.strictEqual(row.acceptance.reviewAccepted, null);
    assert.strictEqual(row.acceptance.reviewEvaluated, 0);
    assert.strictEqual(row.acceptance.qaAccepted, null);
    assert.strictEqual(row.acceptance.qaEvaluated, 0);
    assert.match(row.acceptance.basis, /independent reviewer and QA verdicts are not evaluated by this harness \(NOT_EVALUATED\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('summary v3: unknown/incomplete attempt cost withholds all-attempt metrics; denominator mutation and no-accepted stay null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v3-unknown-'));
  try {
    const write = (name, rec) => fs.writeFileSync(path.join(dir, name), JSON.stringify(rec));
    write('a.json', summaryRecV3({ status: 'PASS', cost: 0.1, accounting: summaryAccountingV3({ cost: 0.1 }), acceptance: summaryAccept('Q', 'PASS') }));
    write('b.json', summaryRecV3({ status: 'FAIL', cost: 0.3, accounting: summaryAccountingV3({ cost: 0.3 }), acceptance: summaryAccept('Q', 'FAIL') }));
    let [row] = readSummaryRows(dir);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.4);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, 0.4);
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.4);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, 0.4);
    assert.strictEqual(row.perPass.costUsd, 0.4);

    write('c.json', summaryRecV3({ status: 'BLOCKED', cost: 0.2, accounting: summaryAccountingV3({ status: 'PARTIAL' }), acceptance: summaryAccept('Q', 'BLOCKED') }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, null, 'one unknown attempt makes the all-attempt total unknown, not partial');
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, null);
    assert.strictEqual(row.perPass.costUsd, 0.4, 'BLOCKED is excluded from the perPass numerator so finished runs stay known');
    assert.strictEqual(row.perPass.finishedRuns, 2);
    assert.strictEqual(row.runtimeEstimatedCostUsd.median, 0.2, 'cost median still covers finished known runs only');
    assert.deepStrictEqual(row.costCoverage, {
      attempts: 3, known: 2, unknown: 1, allKnown: false, knownCostSumUsd: 0.4,
      byStatus: {
        PASS: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.1 },
        FAIL: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.3 },
        BLOCKED: { attempts: 1, known: 0, unknown: 1, allKnown: false, knownCostSumUsd: null },
        ERROR: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        TIMEOUT: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
      },
    });
    assert.deepStrictEqual(row.accounting.statuses, { COMPLETE: 2, PARTIAL: 1, NONE: 0, INVALID: 0, UNKNOWN: 0 });
    assert.strictEqual(row.accounting.completeRecords, 2);
    assert.strictEqual(row.accounting.cost.recordsWithCost, 2);
    assert.deepStrictEqual(row.costSourceCounts, { accountingV3: 3, accountingV2: 0, legacy: 0, total: 3 });

    fs.rmSync(path.join(dir, 'c.json'));
    fs.rmSync(path.join(dir, 'b.json'));
    write('b2.json', summaryRecV3({ status: 'PASS', cost: 0.1, accounting: summaryAccountingV3({ cost: 0.1 }), acceptance: summaryAccept('Q', 'PASS') }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.2);
    assert.strictEqual(row.acceptance.scenarioAccepted, 2);
    assert.strictEqual(row.acceptance.fullyAcceptedTask, 2);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, 0.1, 'changed denominator changes the metric');
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.1);
    assert.strictEqual(row.perPass.costUsd, 0.1);

    fs.rmSync(path.join(dir, 'a.json'));
    fs.rmSync(path.join(dir, 'b2.json'));
    write('fail-nocost.json', summaryRecV3({ status: 'FAIL', cost: null, accounting: summaryAccountingV3({ status: 'PARTIAL' }), acceptance: summaryAccept('Q', 'FAIL') }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, null);
    assert.strictEqual(row.costCoverage.known, 0);
    assert.strictEqual(row.costCoverage.unknown, 1);
    assert.strictEqual(row.costCoverage.allKnown, false);
    assert.strictEqual(row.costCoverage.knownCostSumUsd, null);
    assert.strictEqual(row.costCoverage.byStatus.FAIL.knownCostSumUsd, null);
    assert.strictEqual(row.perPass.passes, 0);
    assert.strictEqual(row.perPass.costUsd, null);
    assert.strictEqual(row.perPass.nonCached, null);
    assert.strictEqual(row.runtimeEstimatedCostUsd.median, null);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, null);
    assert.strictEqual(row.acceptance.scenarioAccepted, 0);
    assert.strictEqual(row.acceptance.fullyAcceptedTaskStatuses.NOT_ACCEPTED, 1);

    fs.rmSync(path.join(dir, 'fail-nocost.json'));
    write('fail-known.json', summaryRecV3({ status: 'FAIL', cost: 0.3, accounting: summaryAccountingV3({ cost: 0.3 }), acceptance: summaryAccept('Q', 'FAIL') }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.3);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, null, 'no accepted task means no cost per accepted task');
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, null);
    assert.strictEqual(row.perPass.passes, 0);
    assert.strictEqual(row.perPass.costUsd, null);
    assert.strictEqual(row.costCoverage.knownCostSumUsd, 0.3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('summary v3: observed medians never report output/nonCached/processed; whole-tree and per-model keep their fields', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v3-observed-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(summaryRecV3({ status: 'PASS', cost: 0.1,
      accounting: summaryAccountingV3({ cost: 0.1 }), acceptance: summaryAccept('Q', 'PASS') })));
    const [row] = readSummaryRows(dir);
    assert.deepStrictEqual(row.accounting.wholeTree, {
      records: 1, inputTokens: 17, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 155, nonCached: 37, processed: 192,
    });
    assert.deepStrictEqual(row.accounting.mainAgentObserved, {
      records: 1, inputTokens: 10, outputTokens: null, cacheCreationInputTokens: 0, cacheReadInputTokens: 100, nonCached: null, processed: null,
    });
    assert.deepStrictEqual(row.accounting.subagentObserved, {
      records: 1, inputTokens: 5, outputTokens: null, cacheCreationInputTokens: 0, cacheReadInputTokens: 50, nonCached: null, processed: null,
    });
    assert.deepStrictEqual(row.accounting.unallocatedObserved, {
      records: 1, inputTokens: 2, outputTokens: null, cacheCreationInputTokens: 0, cacheReadInputTokens: 5, nonCached: null, processed: null,
    });
    const numeric = (v) => ({ median: v, range: { min: v, max: v } });
    assert.deepStrictEqual(row.accounting.perModel.m, {
      records: 1, inputTokens: numeric(17), outputTokens: numeric(20), cacheCreationInputTokens: numeric(0),
      cacheReadInputTokens: numeric(155), nonCached: numeric(37), processed: numeric(192), costUSD: numeric(0.1),
    });
    assert.deepStrictEqual(row.accounting.agentAllocation, { COMPLETE: 0, PARTIAL: 1, INVALID: 0, NONE: 0, UNKNOWN: 0 });
    assert.deepStrictEqual(row.accounting.cost.consistency, { RECONCILED: 1, MISMATCH: 0, PARTIAL: 0, NONE: 0, INVALID: 0 });
    assert.strictEqual(row.accounting.cost.v2CompleteRecords, 0);
    assert.strictEqual(row.accounting.cost.providerInvoiceRecords, 0);
    assert.strictEqual(row.accounting.cost.estimatedCostRecords, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('summary v3: v3, v2 and legacy sources are counted; legacy totals prefer runtimeEstimatedCostUsd over costUsd', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v3-sources-'));
  try {
    const write = (name, rec) => fs.writeFileSync(path.join(dir, name), JSON.stringify(rec));
    write('a.json', summaryRecV3({ status: 'PASS', cost: 0.1, head: 'ccccccc3333', scenario: 'C', profile: 'COORDINATED',
      accounting: summaryAccountingV3({ cost: 0.1 }) }));
    write('b.json', summaryRecV3({ status: 'PASS', cost: 0.2, head: 'ccccccc3333', scenario: 'C', profile: 'COORDINATED',
      accounting: summaryAccountingV2({ cost: 0.2 }) }));
    write('c.json', summaryLegacyRec({ status: 'FAIL', head: 'ccccccc3333', scenario: 'C', profile: 'COORDINATED',
      totals: { runtimeEstimatedCostUsd: 0.3, costUsd: 0.9 } }));
    write('d.json', summaryLegacyRec({ status: 'PASS', head: 'ccccccc3333', scenario: 'C', profile: 'COORDINATED',
      totals: { costUsd: 0.4 } }));
    const rows = readSummaryRows(dir);
    assert.strictEqual(rows.length, 1);
    const [row] = rows;
    assert.deepStrictEqual([row.runs, row.pass, row.fail], [4, 3, 1]);
    assert.deepStrictEqual(row.costSourceCounts, { accountingV3: 1, accountingV2: 1, legacy: 2, total: 4 });
    assert.match(row.runtimeEstimatedCostBasis, /^mixed: v3 runtimeEstimatedCostUsd, v2 providerReportedCost and legacy totals fallback/);
    assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 1, '0.1 + 0.2 + 0.3 (preferred over 0.9) + 0.4');
    // v3 + v2 + legacy attempts are not known to be comparable (v2/legacy carry no provider/cost basis), so no pooled ratio exists.
    assert.strictEqual(row.costComparability.status, 'PARTIAL');
    assert.strictEqual(row.costComparability.pooledMetricsAvailable, false);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, null);
    assert.strictEqual(row.runtimeEstimatedCostPerScenarioPassUsd, null);
    assert.strictEqual(row.perPass.passes, 3);
    assert.strictEqual(row.perPass.finishedRuns, 4);
    assert.strictEqual(row.perPass.costUsd, null);
    assert.strictEqual(row.perPass.nonCached, 133);
    assert.strictEqual(row.runtimeEstimatedCostUsd.median, null);
    // The one fully classified attempt forms a subgroup, but three attempts cannot be placed, so its ratios stay unavailable.
    assert.strictEqual(row.costComparability.unclassifiedAttempts, 3);
    assert.strictEqual(row.costComparability.comparableSubgroups.length, 1);
    assert.strictEqual(row.costComparability.comparableSubgroups[0].runtimeEstimatedCostPerScenarioAcceptedTaskUsd, null);
    assert.deepStrictEqual(
      { spend: row.costComparability.campaignSpend.knownCostSumUsd, complete: row.costComparability.campaignSpend.complete },
      { spend: 1, complete: true });
    assert.deepStrictEqual(row.costCoverage, {
      attempts: 4, known: 4, unknown: 0, allKnown: true, knownCostSumUsd: 1,
      byStatus: {
        PASS: { attempts: 3, known: 3, unknown: 0, allKnown: true, knownCostSumUsd: 0.7 },
        FAIL: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.3 },
        BLOCKED: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        ERROR: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        TIMEOUT: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
      },
    });
    assert.strictEqual(row.acceptance.scenarioPass, 3);
    assert.strictEqual(row.acceptance.scenarioAccepted, 3);
    assert.strictEqual(row.acceptance.fullyAcceptedTask, 3);
    assert.deepStrictEqual(row.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 3, NOT_ACCEPTED: 1, NOT_EVALUATED: 0 });
    assert.strictEqual(row.acceptance.reviewAccepted, null);
    assert.strictEqual(row.acceptance.reviewEvaluated, 0);
    assert.strictEqual(row.acceptance.qaAccepted, null);
    assert.strictEqual(row.acceptance.qaEvaluated, 0);
    assert.match(row.acceptance.basis, /legacy record/);
    assert.strictEqual(row.runtimeEstimatedCostUsd.median, null, 'a pooled median over attempts that are not known to be comparable is withheld');
    assert.strictEqual(row.accounting.recordsWithAccounting, 2);
    assert.strictEqual(row.accounting.legacyRecords, 2);
    assert.strictEqual(row.accounting.statuses.COMPLETE, 2);
    assert.strictEqual(row.accounting.completeRecords, 2);
    assert.strictEqual(row.accounting.wholeTreeCompleteRecords, 2);
    assert.strictEqual(row.accounting.cost.recordsWithCost, 2);
    assert.strictEqual(row.accounting.cost.reconciledRecords, 2);
    assert.deepStrictEqual(row.accounting.cost.consistency, { RECONCILED: 2, MISMATCH: 0, PARTIAL: 0, NONE: 0, INVALID: 0 });
    assert.strictEqual(row.accounting.cost.v2CompleteRecords, 1);
    assert.strictEqual(row.accounting.cost.providerInvoiceRecords, 0);
    assert.strictEqual(row.accounting.cost.estimatedCostRecords, 0);
    assert.strictEqual(row.accounting.perModel.m.records, 2);
    assert.ok(Math.abs(row.accounting.perModel.m.costUSD.median - 0.15) < 1e-9);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('summary v3-v2 acceptance mapping: v2 acceptedTask maps to scenarioAccepted; FULL stays NOT_EVALUATED; invalid v3 policy is not accepted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-accept-map-'));
  try {
    const write = (name, rec) => fs.writeFileSync(path.join(dir, name), JSON.stringify(rec));
    write('v2.json', summaryLegacyRec({ status: 'PASS', scenario: 'Q', profile: 'QUICK', head: 'aaaaaaa1111', totals: { costUsd: 0.1 },
      acceptance: { scenarioPass: true, acceptedTask: true, reviewPass: null, reviewStatus: 'NOT_EVALUATED', qaPass: null, qaStatus: 'NOT_EVALUATED', basis: 'synthetic automation policy' } }));
    write('full.json', summaryLegacyRec({ status: 'PASS', scenario: 'F', profile: 'FULL', head: 'bbbbbbb2222', totals: { costUsd: 0.2 },
      acceptance: { scenarioPass: true, acceptedTask: true, reviewPass: null, reviewStatus: 'NOT_EVALUATED', qaPass: null, qaStatus: 'NOT_EVALUATED', basis: 'full automation policy' } }));
    write('invalid.json', summaryRecV3({ status: 'PASS', cost: 0.3, head: 'ccccccc3333', scenario: 'Q', profile: 'QUICK',
      acceptance: { policy: 'automated-scenario-checks', scenarioPass: true, scenarioAccepted: true, policyValid: false, policyReasons: ['bad policy'],
        reviewRequired: false, qaRequired: false, reviewAccepted: null, qaAccepted: null, reviewStatus: 'NOT_EVALUATED', qaStatus: 'NOT_EVALUATED', basis: 'invalid policy basis' } }));
    const rows = readSummaryRows(dir);
    assert.strictEqual(rows.length, 3);
    const v2 = rows.find((r) => r.group.includes('aaaaaaa'));
    const full = rows.find((r) => r.group.includes('bbbbbbb'));
    const invalid = rows.find((r) => r.group.includes('ccccccc'));
    assert.ok(v2 && full && invalid);
    assert.strictEqual(v2.acceptance.scenarioPass, 1);
    assert.strictEqual(v2.acceptance.scenarioAccepted, 1);
    assert.strictEqual(v2.acceptance.fullyAcceptedTask, 1);
    assert.deepStrictEqual(v2.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 1, NOT_ACCEPTED: 0, NOT_EVALUATED: 0 });
    assert.strictEqual(v2.acceptance.reviewAccepted, null);
    assert.strictEqual(v2.acceptance.reviewEvaluated, 0);
    assert.strictEqual(v2.acceptance.qaAccepted, null);
    assert.strictEqual(v2.acceptance.qaEvaluated, 0);
    assert.strictEqual(v2.acceptance.basis, 'synthetic automation policy');
    assert.strictEqual(full.acceptance.scenarioAccepted, 1);
    assert.strictEqual(full.acceptance.fullyAcceptedTask, 0);
    assert.deepStrictEqual(full.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 0, NOT_ACCEPTED: 0, NOT_EVALUATED: 1 });
    assert.strictEqual(full.acceptance.basis, 'full automation policy');
    assert.strictEqual(invalid.acceptance.scenarioPass, 1);
    assert.strictEqual(invalid.acceptance.scenarioAccepted, 0, 'policyValid false rejects scenario acceptance');
    assert.strictEqual(invalid.acceptance.fullyAcceptedTask, 0);
    assert.deepStrictEqual(invalid.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 0, NOT_ACCEPTED: 1, NOT_EVALUATED: 0 });
    assert.strictEqual(invalid.acceptance.basis, 'invalid policy basis');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('summary v3: an empty directory writes an empty summary array', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-empty-sum-'));
  try {
    assert.deepStrictEqual(readSummaryRows(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('N=10 historical baseline copies summarize with both cost scopes and leave source records unchanged', () => {
  const src = path.join(__dirname, '..', 'benchmark', 'results', 'native-e2e-efficiency-n10-C-20261219');
  const files = fs.readdirSync(src).filter((f) => f.endsWith('.json') && !f.startsWith('summary'));
  assert.strictEqual(files.length, 20);
  const before = new Map(files.map((f) => [f, fs.readFileSync(path.join(src, f), 'utf8')]));
  const oldSummary = fs.readFileSync(path.join(src, 'summary.json'), 'utf8');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-n10-copy-'));
  try {
    for (const f of files) fs.copyFileSync(path.join(src, f), path.join(dir, f));
    const rows = readSummaryRows(dir);
    assert.strictEqual(rows.length, 2);
    const direct = rows.find((r) => r.group.includes('[direct]'));
    const skill = rows.find((r) => !r.group.includes('[direct]'));
    assert.ok(direct && skill);

    assert.deepStrictEqual([direct.runs, direct.pass, direct.fail, direct.blocked, direct.error, direct.timeout], [10, 10, 0, 0, 0, 0]);
    assert.strictEqual(direct.totalAttemptsRuntimeEstimatedCostUsd, 1.2626);
    assert.strictEqual(direct.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, 0.1263);
    assert.strictEqual(direct.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.1263);
    assert.strictEqual(direct.runtimeEstimatedCostPerScenarioPassUsd, 0.1263);
    assert.strictEqual(direct.perPass.passes, 10);
    assert.strictEqual(direct.perPass.finishedRuns, 10);
    assert.strictEqual(direct.perPass.costUsd, 0.1263);
    assert.deepStrictEqual(direct.costCoverage, {
      attempts: 10, known: 10, unknown: 0, allKnown: true, knownCostSumUsd: 1.2626,
      byStatus: {
        PASS: { attempts: 10, known: 10, unknown: 0, allKnown: true, knownCostSumUsd: 1.2626 },
        FAIL: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        BLOCKED: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        ERROR: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        TIMEOUT: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
      },
    });
    assert.deepStrictEqual(direct.costSourceCounts, { accountingV3: 0, accountingV2: 10, legacy: 0, total: 10 });
    assert.strictEqual(direct.acceptance.scenarioPass, 10);
    assert.strictEqual(direct.acceptance.scenarioAccepted, 10);
    assert.strictEqual(direct.acceptance.fullyAcceptedTask, 10);
    assert.deepStrictEqual(direct.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 10, NOT_ACCEPTED: 0, NOT_EVALUATED: 0 });
    assert.strictEqual(direct.acceptance.reviewAccepted, null);
    assert.strictEqual(direct.acceptance.reviewEvaluated, 0);
    assert.strictEqual(direct.acceptance.qaAccepted, null);
    assert.strictEqual(direct.acceptance.qaEvaluated, 0);
    assert.strictEqual(direct.accounting.statuses.COMPLETE, 10);
    assert.strictEqual(direct.accounting.cost.v2CompleteRecords, 10);
    assert.strictEqual('costPerAcceptedTaskUsd' in direct, false);
    assert.strictEqual('totalAttemptsCostUsd' in direct, false);

    assert.deepStrictEqual([skill.runs, skill.pass, skill.fail, skill.blocked, skill.error, skill.timeout], [10, 8, 1, 1, 0, 0]);
    assert.strictEqual(skill.totalAttemptsRuntimeEstimatedCostUsd, 3.1339, 'includes the BLOCKED attempt $0.2809342');
    assert.strictEqual(skill.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, 0.3917, '3.1339 / 8');
    assert.strictEqual(skill.runtimeEstimatedCostPerFullyAcceptedTaskUsd, 0.3917);
    assert.strictEqual(skill.runtimeEstimatedCostPerScenarioPassUsd, 0.3917);
    assert.strictEqual(skill.perPass.passes, 8);
    assert.strictEqual(skill.perPass.finishedRuns, 9);
    assert.strictEqual(skill.perPass.costUsd, 0.3566, 'finished PASS+FAIL $2.8529302 / 8 passes; BLOCKED excluded');
    assert.deepStrictEqual(skill.costCoverage, {
      attempts: 10, known: 10, unknown: 0, allKnown: true, knownCostSumUsd: 3.1339,
      byStatus: {
        PASS: { attempts: 8, known: 8, unknown: 0, allKnown: true, knownCostSumUsd: 2.7478 },
        FAIL: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.1052 },
        BLOCKED: { attempts: 1, known: 1, unknown: 0, allKnown: true, knownCostSumUsd: 0.2809 },
        ERROR: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
        TIMEOUT: { attempts: 0, known: 0, unknown: 0, allKnown: true, knownCostSumUsd: 0 },
      },
    });
    assert.deepStrictEqual(skill.costSourceCounts, { accountingV3: 0, accountingV2: 10, legacy: 0, total: 10 });
    assert.strictEqual(skill.acceptance.scenarioPass, 8);
    assert.strictEqual(skill.acceptance.scenarioAccepted, 8);
    assert.strictEqual(skill.acceptance.fullyAcceptedTask, 8);
    assert.deepStrictEqual(skill.acceptance.fullyAcceptedTaskStatuses, { ACCEPTED: 8, NOT_ACCEPTED: 2, NOT_EVALUATED: 0 });
    assert.strictEqual(skill.acceptance.reviewAccepted, null);
    assert.strictEqual(skill.acceptance.reviewEvaluated, 0);
    assert.strictEqual(skill.accounting.statuses.COMPLETE, 10);
    assert.strictEqual(skill.accounting.completeRecords, 9);
    assert.strictEqual(skill.accounting.cost.v2CompleteRecords, 9, 'finished records only');
    assert.strictEqual(skill.accounting.cost.providerInvoiceRecords, 0);
    assert.strictEqual('costPerAcceptedTaskUsd' in skill, false);
    assert.strictEqual('totalAttemptsCostUsd' in skill, false);

    for (const f of files) assert.strictEqual(fs.readFileSync(path.join(src, f), 'utf8'), before.get(f), `${f} is not rewritten`);
    assert.strictEqual(fs.readFileSync(path.join(src, 'summary.json'), 'utf8'), oldSummary, 'historical summary.json is not rewritten');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- v4 deterministic hardening: evidence-backed acceptance, cost provenance, snapshot/resume metadata ----

const EVIDENCE_HASH = 'a'.repeat(64);
const EVIDENCE_PATCH = 'b'.repeat(64);
const EVIDENCE_COMMIT = 'abcdef1234567';
// Real artifact files inside an approved evidence root: a digest without a real artifact is never verified.
const EVIDENCE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-evidence-root-'));
process.on('exit', () => fs.rmSync(EVIDENCE_ROOT, { recursive: true, force: true }));
const evidenceArtifact = (name) => {
  const content = Buffer.from(`${name} artifact bytes\n\u00ff\u0000`, 'latin1');
  fs.writeFileSync(path.join(EVIDENCE_ROOT, name), content);
  return { artifactPath: name, artifactSha256: crypto.createHash('sha256').update(content).digest('hex') };
};
const QA_AGENT_PASS = { state: 'RESULT', reportedStatus: 'COMPLETED', verdict: 'PASS', checks: [{ id: 'AC-1', status: 'PASS' }], findings: [] };
const qaAgentArtifact = () => { const a = evidenceArtifact('qa-agent.md'); return { artifactPath: a.artifactPath, artifactSha256: a.artifactSha256 }; };
const evidenceContext = (over = {}) => ({
  evidenceRoot: EVIDENCE_ROOT, hostObserved: hostFor(validEvidence()),
  taskId: 'T1', contractRevision: 'rev-abc123', contractSha256: EVIDENCE_HASH, commitSha: EVIDENCE_COMMIT,
  patchSha256: EVIDENCE_PATCH, environment: 'linux-container', implementationIds: ['impl-agent'], reviewRequired: true, qaRequired: true,
  ...over,
});
const validEvidence = () => ({
  schemaVersion: 1,
  task: { taskId: 'T1', contractRevision: 'rev-abc123', contractSha256: EVIDENCE_HASH },
  candidate: { commitSha: EVIDENCE_COMMIT, patchSha256: EVIDENCE_PATCH },
  reviews: [
    { reviewerRole: 'spec-compliance-reviewer', reviewerId: 'review-spec', runId: 'run-spec', sessionId: 'sess-spec', invocationId: 'toolu-spec',
      verdict: 'PASS', ...evidenceArtifact('review-spec.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
    { reviewerRole: 'quality-unslop-reviewer', reviewerId: 'review-quality', runId: 'run-quality', sessionId: 'sess-quality', invocationId: 'toolu-quality',
      verdict: 'PASS', ...evidenceArtifact('review-quality.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
  ],
  qa: {
    candidateCommitSha: EVIDENCE_COMMIT, environment: 'linux-container', createdAt: '2026-12-20T00:00:00Z',
    workspaceMode: 'DISPOSABLE_COPY', osSandbox: 'NOT_PROVIDED', networkIsolation: 'NOT_PROVIDED',
    workspace: { fingerprintBefore: 'a', fingerprintAfter: 'a', unchanged: true },
    ...evidenceArtifact('qa-log.txt'),
    commands: [
      { name: 'unit', command: 'npm test', argv: ['npm', 'test'], cwd: '.', exitCode: 0, timedOut: false, truncated: false, spawnError: null, stdoutSha256: EVIDENCE_HASH, stderrSha256: EVIDENCE_PATCH },
      { name: 'build', command: 'npm run build', argv: ['npm', 'run', 'build'], cwd: '.', exitCode: 0, timedOut: false, truncated: false, spawnError: null, stdoutSha256: EVIDENCE_HASH, stderrSha256: EVIDENCE_PATCH },
    ],
    requiredChecks: ['unit', 'build'], testSummary: { tests: 5, pass: 5, fail: 0 }, verdict: 'PASS',
    agentResult: { invocationId: 'toolu-qa', agentId: 'qa-agent', runId: 'run-qa', sessionId: 'sess-parent', ...qaAgentArtifact(), ...QA_AGENT_PASS },
  },
});
const hostFor = (ev) => ({
  schemaVersion: 1, observedBy: 'native-e2e-runner', runId: 'run-1', capturedAt: '2026-12-20T00:00:00Z', evidenceDir: 'x', identityAuthentication: 'NOT_AVAILABLE',
  invocations: [
    { toolUseId: 'toolu-impl', taskId: 'impl-agent', runId: 'run-impl', role: 'backend-engineer', parentSessionId: 'sess-parent', startSeq: 1, endSeq: 5, status: 'completed', reportedStatus: 'COMPLETED', lifecycleErrors: [], report: null },
    ...ev.reviews.map((r, i) => ({ toolUseId: r.invocationId, taskId: r.reviewerId, runId: r.runId, role: r.reviewerRole, parentSessionId: r.sessionId,
      startSeq: 10 + i, endSeq: 20 + i, status: 'completed', reportedStatus: 'COMPLETED', lifecycleErrors: [], reviewResult: { verdict: r.verdict, findings: r.findings }, report: { file: r.artifactPath, sha256: r.artifactSha256, bytes: 1 } })),
    { toolUseId: 'toolu-qa', taskId: 'qa-agent', runId: 'run-qa', role: 'qa-engineer', parentSessionId: 'sess-parent', startSeq: 30, endSeq: 40, status: 'completed', reportedStatus: 'COMPLETED', lifecycleErrors: [],
      report: { file: ev.qa.agentResult.artifactPath, sha256: ev.qa.agentResult.artifactSha256, bytes: 1 }, qaResult: { ...QA_AGENT_PASS } },
  ],
  qa: { execution: { file: ev.qa.artifactPath, sha256: ev.qa.artifactSha256, bytes: 1 },
    commands: [{ name: 'unit', argv: ['npm', 'test'], cwd: '.', exitCode: 0, signal: null, timedOut: false, truncated: false, spawnError: null, durationMs: 1,
      stdout: { file: 'qa/unit.stdout', sha256: EVIDENCE_HASH, bytes: 1 }, stderr: { file: 'qa/unit.stderr', sha256: EVIDENCE_PATCH, bytes: 1 }, tests: { tests: 5, pass: 5, fail: 0 } },
    { name: 'build', argv: ['npm', 'run', 'build'], cwd: '.', exitCode: 0, signal: null, timedOut: false, truncated: false, spawnError: null, durationMs: 1,
      stdout: { file: 'qa/build.stdout', sha256: EVIDENCE_HASH, bytes: 1 }, stderr: { file: 'qa/build.stderr', sha256: EVIDENCE_PATCH, bytes: 1 }, tests: null }],
    workspace: { mode: 'DISPOSABLE_COPY', fingerprintBefore: 'a', fingerprintAfter: 'a', unchanged: true, osSandbox: 'NOT_PROVIDED', networkIsolation: 'NOT_PROVIDED' } },
});
// Models "the reviewer really reported this verdict": the capture follows the evidence unless a test is about a contradiction.
const syncHostVerdicts = (ev, ctx) => {
  if (!ctx.hostObserved || !ev || !Array.isArray(ev.reviews)) return;
  for (const r of ev.reviews) { const inv = ctx.hostObserved.invocations.find((i) => r && i.toolUseId === r.invocationId); if (inv) inv.reviewResult = { verdict: r.verdict, findings: r.findings }; }
  const q = ev.qa; const agent = ctx.hostObserved.invocations.find((i) => i.role === 'qa-engineer');
  if (q && typeof q === 'object' && agent && ['PASS', 'FAIL', 'BLOCKED', 'NOT_EVALUATED'].includes(q.verdict)) {
    const check = { PASS: 'PASS', FAIL: 'FAIL', BLOCKED: 'BLOCKED', NOT_EVALUATED: 'NOT_RUN' }[q.verdict];
    agent.qaResult = { ...QA_AGENT_PASS, verdict: q.verdict, checks: [{ id: 'AC-1', status: check }] };
    if (q.agentResult) q.agentResult = { ...q.agentResult, ...agent.qaResult };
  }
};
const fullChecks = (() => {
  const sc = summaryScenarios.F;
  return Object.fromEntries(sc.acceptance.requiredChecks.map((c) => [c, true]));
})();
const evalFullWith = (evidence, ctx = evidenceContext()) => (syncHostVerdicts(evidence, ctx), evaluateAcceptance({
  status: 'PASS', checks: fullChecks, scenario: summaryScenarios.F, evidence, evidenceContext: ctx,
}));

test('acceptance v4: structured reviewer/QA evidence gates FULL acceptance when bound to task, contract, and candidate', () => {
  const absent = evalFullWith(undefined);
  assert.strictEqual(absent.evidenceStatus, 'NOT_EVALUATED');
  assert.strictEqual(absent.reviewStatus, 'NOT_EVALUATED');
  assert.strictEqual(absent.qaStatus, 'NOT_EVALUATED');
  assert.strictEqual(absent.reviewEvidenceValid, null);
  assert.strictEqual(absent.qaEvidenceValid, null);
  assert.strictEqual(absent.fullyAcceptedTask, false);
  assert.strictEqual(absent.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
  assert.deepStrictEqual(absent.evidence, { reviews: [], qa: null });

  const accepted = evalFullWith(validEvidence());
  assert.strictEqual(accepted.policyValid, true);
  assert.strictEqual(accepted.scenarioAccepted, true);
  assert.strictEqual(accepted.evidenceStatus, 'PASS');
  assert.strictEqual(accepted.reviewStatus, 'PASS');
  assert.strictEqual(accepted.qaStatus, 'PASS');
  assert.strictEqual(accepted.reviewAccepted, true);
  assert.strictEqual(accepted.qaAccepted, true);
  assert.strictEqual(accepted.reviewEvidenceValid, true);
  assert.strictEqual(accepted.qaEvidenceValid, true);
  assert.strictEqual(accepted.fullyAcceptedTask, true);
  assert.strictEqual(accepted.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.deepStrictEqual(accepted.evidenceReasons, []);
  assert.deepStrictEqual(accepted.evidence.reviews.map((r) => r.reviewerRole), ['spec-compliance-reviewer', 'quality-unslop-reviewer']);
  assert.deepStrictEqual(accepted.evidence.reviews.map((r) => r.findingCount), [0, 0]);
  assert.deepStrictEqual(accepted.evidence.reviews.map((r) => r.blockingFindings), [0, 0]);
  assert.strictEqual(accepted.evidence.qa.verdict, 'PASS');
  assert.deepStrictEqual([accepted.evidence.qa.tests, accepted.evidence.qa.pass, accepted.evidence.qa.fail], [5, 5, 0]);
  assert.strictEqual(accepted.evidence.qa.commandCount, 2);
  assert.deepStrictEqual(accepted.evidence.qa.requiredChecks, ['unit', 'build']);

  const withFindings = validEvidence();
  withFindings.reviews[0].findings = [
    { id: 'F-1', severity: 'HIGH', description: 'Missing boundary test', blocking: true, disposition: 'FIXED', verification: 'test/edges.test.js added and passing' },
    { id: 'F-2', severity: 'LOW', description: 'Naming nit', blocking: false, disposition: 'OPEN' },
  ];
  const resolved = evalFullWith(withFindings);
  assert.strictEqual(resolved.evidenceStatus, 'PASS');
  assert.strictEqual(resolved.fullyAcceptedTask, true);
  assert.strictEqual(resolved.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.strictEqual(resolved.evidence.reviews[0].findingCount, 2);
  assert.strictEqual(resolved.evidence.reviews[0].blockingFindings, 0);

  const unresolved = validEvidence();
  unresolved.reviews[1].findings = [{ id: 'F-1', severity: 'HIGH', description: 'Unsafe input accepted', blocking: true, disposition: 'OPEN' }];
  const unresolvedRes = evalFullWith(unresolved);
  assert.strictEqual(unresolvedRes.evidenceStatus, 'NOT_ACCEPTED');
  assert.strictEqual(unresolvedRes.reviewStatus, 'FAIL');
  assert.strictEqual(unresolvedRes.reviewAccepted, false);
  assert.strictEqual(unresolvedRes.fullyAcceptedTask, false);
  assert.strictEqual(unresolvedRes.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
  assert.match(unresolvedRes.evidenceReasons.join('\n'), /reported PASS with unresolved blocking findings/);
  assert.strictEqual(unresolvedRes.evidence.reviews[1].blockingFindings, 1);

  const failedReview = validEvidence();
  failedReview.reviews[0].verdict = 'FAIL';
  const reviewFail = evalFullWith(failedReview);
  assert.strictEqual(reviewFail.evidenceStatus, 'NOT_ACCEPTED');
  assert.strictEqual(reviewFail.reviewStatus, 'FAIL');
  assert.strictEqual(reviewFail.qaStatus, 'PASS');
  assert.strictEqual(reviewFail.reviewAccepted, false);
  assert.strictEqual(reviewFail.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
  assert.match(reviewFail.evidenceReasons.join('\n'), /spec-compliance-reviewer reported FAIL/);

  const missingContext = evalFullWith(validEvidence(), {});
  assert.strictEqual(missingContext.evidenceStatus, 'NOT_EVALUATED');
  assert.strictEqual(missingContext.fullyAcceptedTask, false);
  assert.strictEqual(missingContext.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
  assert.match(missingContext.evidenceReasons.join('\n'), /evidence binding context is incomplete: taskId, contractRevision, contractSha256, commitSha/);

  const scenarioFail = evaluateAcceptance({
    status: 'FAIL', checks: fullChecks, scenario: summaryScenarios.F, evidence: validEvidence(), evidenceContext: evidenceContext(),
  });
  assert.strictEqual(scenarioFail.evidenceStatus, 'PASS');
  assert.strictEqual(scenarioFail.scenarioAccepted, false);
  assert.strictEqual(scenarioFail.fullyAcceptedTask, false);
  assert.strictEqual(scenarioFail.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
});

test('acceptance v4: stale bindings, blockers, failed/missing QA or review, and non-required profiles never fake acceptance', () => {
  const evalWith = (mutate, ctxOver = {}) => {
    const evidence = validEvidence();
    const context = evidenceContext(ctxOver);
    if (mutate) mutate(evidence, context);
    return evalFullWith(evidence, context);
  };

  for (const [label, mutate, pattern] of [
    ['task', (ev) => { ev.task.taskId = 'T2'; }, /evidence task T2 does not match current task T1/],
    ['contract revision', (ev) => { ev.task.contractRevision = 'rev-other'; }, /evidence contract revision rev-other does not match rev-abc123/],
    ['contract hash', (ev) => { ev.task.contractSha256 = 'c'.repeat(64); }, /evidence contract hash does not match the current contract/],
    ['candidate commit', (ev) => { ev.candidate.commitSha = 'deadbeef123'; }, /evidence candidate deadbeef123 does not match current candidate abcdef1234567/],
    ['candidate patch', (ev) => { ev.candidate.patchSha256 = 'd'.repeat(64); }, /evidence patch hash does not match the current candidate patch/],
  ]) {
    const res = evalWith(mutate);
    assert.strictEqual(res.evidenceStatus, 'STALE', label);
    assert.strictEqual(res.reviewStatus, 'STALE', label);
    assert.strictEqual(res.qaStatus, 'STALE', label);
    assert.strictEqual(res.reviewAccepted, false, label);
    assert.strictEqual(res.qaAccepted, false, label);
    assert.strictEqual(res.fullyAcceptedTask, false, label);
    assert.strictEqual(res.fullyAcceptedTaskStatus, 'STALE', label);
    assert.match(res.evidenceReasons.join('\n'), pattern, label);
  }

  const qaStale = evalWith((ev) => { ev.qa.candidateCommitSha = '1234567890abc'; });
  assert.strictEqual(qaStale.evidenceStatus, 'STALE');
  assert.strictEqual(qaStale.reviewStatus, 'PASS');
  assert.strictEqual(qaStale.qaStatus, 'STALE');
  assert.strictEqual(qaStale.reviewAccepted, false);
  assert.strictEqual(qaStale.qaAccepted, false);
  assert.strictEqual(qaStale.fullyAcceptedTask, false);
  assert.strictEqual(qaStale.fullyAcceptedTaskStatus, 'STALE');
  assert.match(qaStale.evidenceReasons.join('\n'), /QA evidence tests a different candidate commit/);

  const qaContextStale = evalWith(null, { commitSha: 'fffffff999999' });
  assert.strictEqual(qaContextStale.evidenceStatus, 'STALE');
  assert.match(qaContextStale.evidenceReasons.join('\n'), /evidence candidate abcdef1234567 does not match current candidate fffffff999999/);

  for (const [label, mutate, status, reviewStatus, qaStatus, reviewAccepted, qaAccepted, pattern] of [
    ['qa command exit', (ev, ctx) => { ev.qa.commands[0].exitCode = 1; ev.qa.verdict = 'FAIL'; ctx.hostObserved.qa.commands[0].exitCode = 1; }, 'NOT_ACCEPTED', 'PASS', 'FAIL', true, false, /QA command unit exited 1/],
    ['qa summary fail', (ev, ctx) => { ev.qa.testSummary.fail = 2; ev.qa.verdict = 'FAIL'; ctx.hostObserved.qa.commands[0].tests.fail = 2; }, 'NOT_ACCEPTED', 'PASS', 'FAIL', true, false, /QA test summary reports 2 failing test\(s\)/],
    ['qa verdict FAIL', (ev) => { ev.qa.verdict = 'FAIL'; }, 'NOT_ACCEPTED', 'PASS', 'FAIL', true, false, /QA evidence reported FAIL/],
    ['qa verdict BLOCKED', (ev) => { ev.qa.verdict = 'BLOCKED'; }, 'BLOCKED', 'PASS', 'BLOCKED', false, false, /QA evidence reported BLOCKED/],
    ['review verdict BLOCKED', (ev) => { ev.reviews[0].verdict = 'BLOCKED'; }, 'BLOCKED', 'BLOCKED', 'PASS', false, false, /spec-compliance-reviewer reported BLOCKED/],
    ['missing role', (ev) => { ev.reviews.pop(); }, 'NOT_EVALUATED', 'NOT_EVALUATED', 'PASS', null, false, /missing reviewer evidence for: quality-unslop-reviewer/],
    ['empty reviews', (ev) => { ev.reviews = []; }, 'NOT_EVALUATED', 'NOT_EVALUATED', 'PASS', null, false, /reviewer evidence is missing/],
    ['missing qa', (ev) => { delete ev.qa; }, 'NOT_EVALUATED', 'PASS', 'NOT_EVALUATED', false, null, /QA evidence is missing/],
    ['review NOT_EVALUATED', (ev) => { ev.reviews[0].verdict = 'NOT_EVALUATED'; }, 'NOT_EVALUATED', 'NOT_EVALUATED', 'PASS', null, false, /spec-compliance-reviewer is NOT_EVALUATED/],
    ['qa NOT_EVALUATED', (ev) => { ev.qa.verdict = 'NOT_EVALUATED'; }, 'NOT_EVALUATED', 'PASS', 'NOT_EVALUATED', false, null, /QA evidence is NOT_EVALUATED/],
  ]) {
    const res = evalWith(mutate);
    assert.strictEqual(res.evidenceStatus, status, label);
    assert.strictEqual(res.reviewStatus, reviewStatus, label);
    assert.strictEqual(res.qaStatus, qaStatus, label);
    assert.strictEqual(res.reviewAccepted, reviewAccepted, label);
    assert.strictEqual(res.qaAccepted, qaAccepted, label);
    assert.strictEqual(res.fullyAcceptedTask, false, label);
    assert.strictEqual(res.fullyAcceptedTaskStatus, status, label);
    assert.match(res.evidenceReasons.join('\n'), pattern, label);
  }

  // Non-required QUICK/COORDINATED acceptance: absence of evidence stays accepted, but explicit
  // invalid/stale/failed evidence blocks full acceptance instead of being silently ignored.
  const qSc = summaryScenarios.Q;
  const qChecks = Object.fromEntries(qSc.acceptance.requiredChecks.map((c) => [c, true]));
  const quick = (over = {}) => evaluateAcceptance({ status: 'PASS', checks: qChecks, scenario: qSc, ...over });
  assert.strictEqual(quick().fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.strictEqual(quick({ evidence: validEvidence(), evidenceContext: evidenceContext() }).fullyAcceptedTaskStatus, 'ACCEPTED');
  const quickInvalid = quick({ evidence: { ...validEvidence(), schemaVersion: 2 }, evidenceContext: evidenceContext() });
  assert.strictEqual(quickInvalid.evidenceStatus, 'INVALID');
  assert.strictEqual(quickInvalid.fullyAcceptedTask, false);
  assert.strictEqual(quickInvalid.fullyAcceptedTaskStatus, 'INVALID');
  const staleEvidence = validEvidence();
  staleEvidence.task.taskId = 'T2';
  const quickStale = quick({ evidence: staleEvidence, evidenceContext: evidenceContext() });
  assert.strictEqual(quickStale.evidenceStatus, 'STALE');
  assert.strictEqual(quickStale.fullyAcceptedTask, false);
  assert.strictEqual(quickStale.fullyAcceptedTaskStatus, 'STALE');
  const failedEvidence = validEvidence();
  failedEvidence.reviews[0].verdict = 'FAIL';
  const quickFailedCtx = evidenceContext(); syncHostVerdicts(failedEvidence, quickFailedCtx);
  const quickFailed = quick({ evidence: failedEvidence, evidenceContext: quickFailedCtx });
  assert.strictEqual(quickFailed.evidenceStatus, 'NOT_ACCEPTED');
  assert.strictEqual(quickFailed.fullyAcceptedTask, false);
  assert.strictEqual(quickFailed.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
});

test('acceptance v4: malformed, duplicated, non-independent, unverified, or mismatched evidence is INVALID and never accepted', () => {
  const evalMutation = (mutate, ctxOver) => {
    const evidence = validEvidence();
    const context = evidenceContext(ctxOver);
    if (mutate) mutate(evidence, context);
    return evalFullWith(evidence, context);
  };
  const expectInvalid = (label, mutate, pattern, ctxOver) => {
    const res = evalMutation(mutate, ctxOver);
    assert.strictEqual(res.evidenceStatus, 'INVALID', label);
    assert.strictEqual(res.fullyAcceptedTask, false, label);
    assert.strictEqual(res.fullyAcceptedTaskStatus, 'INVALID', label);
    assert.strictEqual(res.reviewAccepted, false, label);
    assert.strictEqual(res.qaAccepted, false, label);
    assert.match(res.evidenceReasons.join('\n'), pattern, label);
    return res;
  };

  const nonObject = evalFullWith([], evidenceContext());
  assert.strictEqual(nonObject.evidenceStatus, 'INVALID');
  assert.strictEqual(nonObject.reviewAccepted, null);
  assert.strictEqual(nonObject.qaAccepted, null);
  assert.strictEqual(nonObject.reviewEvidenceValid, false);
  assert.strictEqual(nonObject.qaEvidenceValid, false);
  assert.strictEqual(nonObject.fullyAcceptedTaskStatus, 'INVALID');
  assert.match(nonObject.evidenceReasons.join('\n'), /evidence must be an object/);

  const schema = expectInvalid('schema', (ev) => { ev.schemaVersion = 2; }, /unsupported evidence schemaVersion: 2/);
  assert.strictEqual(schema.reviewStatus, 'INVALID');
  assert.strictEqual(schema.qaStatus, 'INVALID');
  assert.strictEqual(schema.reviewEvidenceValid, false);
  assert.strictEqual(schema.qaEvidenceValid, false);
  expectInvalid('task missing', (ev) => { delete ev.task; }, /evidence\.task is missing/);
  expectInvalid('task id empty', (ev) => { ev.task.taskId = ' '; }, /evidence\.task\.taskId is missing/);
  expectInvalid('contract revision empty', (ev) => { ev.task.contractRevision = ''; }, /evidence\.task\.contractRevision is missing/);
  expectInvalid('contract hash malformed', (ev) => { ev.task.contractSha256 = 'xyz'; }, /evidence\.task\.contractSha256 is missing or malformed/);
  expectInvalid('candidate missing', (ev) => { delete ev.candidate; }, /evidence\.candidate is missing/);
  expectInvalid('candidate commit malformed', (ev) => { ev.candidate.commitSha = 'abc'; }, /evidence\.candidate\.commitSha is missing or malformed/);
  expectInvalid('candidate patch malformed', (ev) => { ev.candidate.patchSha256 = 'nothex'; }, /evidence\.candidate\.patchSha256 is missing or malformed/);

  expectInvalid('reviews not array', (ev) => { ev.reviews = {}; }, /evidence\.reviews must be an array/);
  expectInvalid('duplicate role', (ev) => { ev.reviews[1].reviewerRole = 'spec-compliance-reviewer'; }, /duplicate reviewer evidence for role spec-compliance-reviewer/);
  expectInvalid('unexpected role', (ev) => { ev.reviews[1].reviewerRole = 'other-reviewer'; }, /unexpected reviewer role: other-reviewer/);
  expectInvalid('missing reviewerId', (ev) => { delete ev.reviews[0].reviewerId; }, /reviewer spec-compliance-reviewer is missing reviewerId/);
  expectInvalid('missing runId', (ev) => { ev.reviews[0].runId = ''; }, /reviewer spec-compliance-reviewer is missing runId/);
  expectInvalid('missing sessionId', (ev) => { delete ev.reviews[0].sessionId; }, /reviewer spec-compliance-reviewer is missing sessionId/);
  expectInvalid('reused reviewerId', (ev) => { ev.reviews[1].reviewerId = ev.reviews[0].reviewerId; }, /reviewer identity review-spec is reused across review evidence/);
  expectInvalid('implementation independence', null, /reviewer review-spec is also an implementation agent; independence is not established/, { implementationIds: ['impl-agent', 'review-spec'] });
  expectInvalid('reused runId', (ev) => { ev.reviews[1].runId = ev.reviews[0].runId; }, /review runId run-spec is reused across review evidence/);
  expectInvalid('reused invocationId', (ev) => { ev.reviews[1].invocationId = ev.reviews[0].invocationId; }, /review invocationId toolu-spec is reused across review evidence/);
  expectInvalid('missing invocationId', (ev) => { delete ev.reviews[0].invocationId; }, /reviewer spec-compliance-reviewer is missing invocationId/);
  // The parent session id is genuinely shared by every subagent in a real run, so sharing it is not a violation.
  const sharedSession = evalMutation((ev, ctx) => {
    ev.reviews[1].sessionId = ev.reviews[0].sessionId;
    ctx.hostObserved.invocations.find((i) => i.toolUseId === 'toolu-quality').parentSessionId = ev.reviews[0].sessionId;
  });
  assert.strictEqual(sharedSession.evidenceStatus, 'PASS');
  expectInvalid('duplicate artifact hash', (ev) => { Object.assign(ev.reviews[1], { artifactPath: ev.reviews[0].artifactPath, artifactSha256: ev.reviews[0].artifactSha256 }); }, /reviewer evidence artifacts are duplicated \(/);
  expectInvalid('malformed review artifact hash', (ev) => { ev.reviews[0].artifactSha256 = 'xyz'; }, /reviewer spec-compliance-reviewer: artifactSha256 is missing or malformed/);
  expectInvalid('missing review createdAt', (ev) => { delete ev.reviews[0].createdAt; }, /reviewer spec-compliance-reviewer has missing or invalid createdAt/);
  expectInvalid('unknown review verdict', (ev) => { ev.reviews[0].verdict = 'MAYBE'; }, /reviewer spec-compliance-reviewer has unknown verdict "MAYBE"/);
  expectInvalid('review verdict INVALID', (ev) => { ev.reviews[0].verdict = 'INVALID'; }, /reviewer spec-compliance-reviewer reported INVALID/);

  expectInvalid('missing artifact file', (ev) => { ev.reviews[0].artifactPath = 'does-not-exist.md'; }, /evidence artifact is missing or unreadable/);
  expectInvalid('truncated artifact hash (12 hex)', (ev) => { ev.reviews[0].artifactSha256 = ev.reviews[0].artifactSha256.slice(0, 12); }, /full 64-hex SHA-256 is required/);
  expectInvalid('65-char artifact hash', (ev) => { ev.reviews[0].artifactSha256 += 'a'; }, /full 64-hex SHA-256 is required/);
  expectInvalid('non-hex artifact hash', (ev) => { ev.reviews[0].artifactSha256 = 'z'.repeat(64); }, /full 64-hex SHA-256 is required/);
  expectInvalid('mismatched raw-byte digest', (ev) => { ev.reviews[0].artifactSha256 = crypto.createHash('sha256').update('different content').digest('hex'); }, /artifactSha256 does not match/);
  // Decoded-UTF-8 hashing would differ from raw bytes for this binary artifact; raw bytes must verify.
  assert.strictEqual(evalMutation().evidenceStatus, 'PASS');
  assert.strictEqual(evalMutation().fullyAcceptedTaskStatus, 'ACCEPTED');
  // A valid-looking digest with no artifact (or no approved root) is NOT verified evidence.
  for (const [label, mutate, ctxOver] of [
    ['no artifactPath', (ev) => { delete ev.reviews[0].artifactPath; }],
    ['no artifactPath on QA', (ev) => { delete ev.qa.artifactPath; }],
    ['no evidence root', null, { evidenceRoot: undefined }],
  ]) {
    const r = evalMutation(mutate, ctxOver);
    assert.strictEqual(r.evidenceStatus, 'NOT_EVALUATED', label);
    assert.strictEqual(r.fullyAcceptedTask, false, label);
    assert.match(r.evidenceReasons.join('\n'), /not verified against a real artifact/, label);
  }
  // Path confinement: traversal, absolute outside root, drive/UNC, symlink escape, directory, oversize.
  const outside = path.join(os.tmpdir(), `sf-outside-${process.pid}.md`);
  fs.writeFileSync(outside, 'outside\n');
  const outsideHash = crypto.createHash('sha256').update('outside\n').digest('hex');
  fs.symlinkSync(outside, path.join(EVIDENCE_ROOT, 'escape-link.md'));
  fs.mkdirSync(path.join(EVIDENCE_ROOT, 'a-dir'), { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'big.bin'), Buffer.alloc(8 * 1024 * 1024 + 1));
  try {
    for (const [label, artifactPath, pattern] of [
      ['traversal', `..${path.sep}${path.basename(outside)}`, /escapes the evidence root/],
      // Windows rejects drive-prefixed absolute paths earlier ("must stay inside"); POSIX rejects them by realpath containment ("escapes").
      ['absolute outside root', outside, /escapes the evidence root|must stay inside the evidence root/],
      ['windows drive', 'C:\\evidence\\r.md', /must stay inside the evidence root/],
      ['UNC', '\\\\server\\share\\r.md', /must stay inside the evidence root/],
      ['symlink escape', 'escape-link.md', /escapes the evidence root/],
      ['directory', 'a-dir', /not a regular file/],
      ['oversize', 'big.bin', /evidence limit/],
    ]) {
      expectInvalid(label, (ev) => { ev.reviews[0].artifactPath = artifactPath; ev.reviews[0].artifactSha256 = outsideHash; }, pattern);
    }
  } finally {
    fs.rmSync(outside, { force: true });
  }

  expectInvalid('findings not array', (ev) => { ev.reviews[0].findings = 'none'; }, /findings must be an array/);
  for (const [label, findings, pattern] of [
    ['finding not object', [null], /finding 0 must be an object/],
    ['finding missing id', [{ severity: 'LOW', description: 'x', blocking: false, disposition: 'OPEN' }], /finding 0 has no id/],
    ['finding unknown severity', [{ id: 'F-1', severity: 'BLOCKER', description: 'x', blocking: true, disposition: 'OPEN' }], /unknown severity/],
    ['finding missing description', [{ id: 'F-1', severity: 'LOW', description: '', blocking: false, disposition: 'OPEN' }], /has no description/],
    ['finding blocking not boolean', [{ id: 'F-1', severity: 'LOW', description: 'x', blocking: 'yes', disposition: 'OPEN' }], /must declare blocking: true\|false/],
    ['finding unknown disposition', [{ id: 'F-1', severity: 'LOW', description: 'x', blocking: false, disposition: 'SOMEDAY' }], /unknown disposition/],
    ['finding duplicate id', [
      { id: 'F-1', severity: 'LOW', description: 'a', blocking: false, disposition: 'OPEN' },
      { id: 'F-1', severity: 'HIGH', description: 'b', blocking: true, disposition: 'OPEN' },
    ], /has duplicate finding F-1/],
    ['fixed without verification', [{ id: 'F-1', severity: 'HIGH', description: 'x', blocking: true, disposition: 'FIXED' }], /is marked FIXED without verification evidence/],
  ]) {
    expectInvalid(label, (ev) => { ev.reviews[0].findings = findings; }, pattern);
  }

  expectInvalid('qa wrong type', (ev) => { ev.qa = 'pass'; }, /qa evidence must be an object/);
  expectInvalid('qa candidate malformed', (ev) => { ev.qa.candidateCommitSha = 'short'; }, /qa\.candidateCommitSha is missing or malformed/);
  expectInvalid('qa environment missing', (ev) => { ev.qa.environment = ''; }, /qa\.environment is missing/);
  expectInvalid('qa environment mismatch', (ev) => { ev.qa.environment = 'other-env'; }, /QA environment does not match the expected environment/);
  expectInvalid('qa not isolated', (ev) => { ev.qa.workspaceMode = 'NONE'; }, /qa\.workspaceMode must be DISPOSABLE_COPY/);
  expectInvalid('qa createdAt invalid', (ev) => { ev.qa.createdAt = 'not-a-date'; }, /qa\.createdAt is missing or invalid/);
  expectInvalid('qa artifact malformed', (ev) => { ev.qa.artifactSha256 = 'nope'; }, /QA evidence: artifactSha256 is missing or malformed/);
  expectInvalid('qa artifact truncated', (ev) => { ev.qa.artifactSha256 = ev.qa.artifactSha256.slice(0, 12); }, /QA evidence: artifactSha256 is missing or malformed/);
  expectInvalid('qa commands empty', (ev) => { ev.qa.commands = []; }, /qa\.commands must be a non-empty array/);
  expectInvalid('qa command not object', (ev) => { ev.qa.commands = [null]; }, /qa\.commands\[0\] must be an object/);
  expectInvalid('qa command name missing', (ev) => { ev.qa.commands[0].name = ''; }, /qa\.commands\[0\]\.name is missing/);
  expectInvalid('qa duplicate command', (ev) => { ev.qa.commands.push({ name: 'unit', command: 'npm test', exitCode: 0 }); }, /qa\.commands has duplicate name unit/);
  expectInvalid('qa command missing command', (ev) => { ev.qa.commands[0].command = ''; }, /qa\.commands\[0\]\.command is missing/);
  expectInvalid('qa command negative exit', (ev) => { ev.qa.commands[0].exitCode = -1; }, /qa\.commands\[0\]\.exitCode must be a known non-negative integer/);
  expectInvalid('qa command non-integer exit', (ev) => { ev.qa.commands[0].exitCode = 0.5; }, /qa\.commands\[0\]\.exitCode must be a known non-negative integer/);
  expectInvalid('qa requiredChecks missing', (ev) => { delete ev.qa.requiredChecks; }, /qa\.requiredChecks must be a non-empty array/);
  expectInvalid('qa requiredChecks blank', (ev) => { ev.qa.requiredChecks = ['']; }, /qa\.requiredChecks must contain non-empty strings/);
  expectInvalid('qa required check not executed', (ev) => { ev.qa.requiredChecks = ['unit', 'e2e']; }, /qa\.requiredChecks names a command that was not executed: e2e/);
  expectInvalid('qa testSummary missing', (ev) => { delete ev.qa.testSummary; }, /qa\.testSummary is missing/);
  expectInvalid('qa testSummary non-integer', (ev) => { ev.qa.testSummary.tests = '5'; }, /qa\.testSummary\.tests must be a non-negative integer/);
  expectInvalid('qa testSummary zero tests', (ev) => { ev.qa.testSummary = { tests: 0, pass: 0, fail: 0 }; }, /qa\.testSummary reports zero tests/);
  expectInvalid('qa testSummary pass exceeds tests', (ev) => { ev.qa.testSummary = { tests: 5, pass: 6, fail: 0 }; }, /qa\.testSummary\.pass exceeds tests/);
  expectInvalid('qa testSummary negative fail', (ev) => { ev.qa.testSummary.fail = -1; }, /qa\.testSummary\.fail must be a non-negative integer/);
  expectInvalid('qa verdict unknown', (ev) => { ev.qa.verdict = 'MAYBE'; }, /QA evidence has unknown verdict "MAYBE"/);
  expectInvalid('qa verdict INVALID', (ev) => { ev.qa.verdict = 'INVALID'; }, /QA evidence reported INVALID/);
});

test('summary v4: cost provenance reports model metadata and corrected non-invoice wording for v3, v2, legacy and mixed sources', () => {
  const summarizeRecords = (records) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v4-costprov-'));
    try {
      records.forEach((rec, i) => fs.writeFileSync(path.join(dir, `record-${i}.json`), JSON.stringify(rec)));
      return readSummaryRows(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const model = (cost, meta = {}) => ({ inputTokens: 17, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 155,
    nonCached: 37, processed: 192, costUSD: cost, ...meta });
  const v3Accounting = (cost, perModelUsage) => ({ ...summaryAccountingV3({ cost }), perModelUsage });

  // v3-only row: two complete-metadata model entries and one unknown-metadata model entry.
  const v3Rows = summarizeRecords([
    summaryRecV3({ status: 'PASS', cost: 0.1, head: 'aaaaaaa1111', scenario: 'Q', profile: 'QUICK',
      accounting: v3Accounting(0.1, { 'claude-sonnet-5-5': model(0.1, { provider: 'firstParty', costBasis: 'list', canonicalModel: 'claude-sonnet-5-5' }) }),
      acceptance: summaryAccept('Q', 'PASS') }),
    summaryRecV3({ status: 'FAIL', cost: 0.2, head: 'aaaaaaa1111', scenario: 'Q', profile: 'QUICK',
      accounting: v3Accounting(0.2, { 'claude-haiku-5-5': model(0.2, { provider: 'firstParty', costBasis: 'list', canonicalModel: 'claude-haiku-5-5' }) }),
      acceptance: summaryAccept('Q', 'FAIL') }),
    summaryRecV3({ status: 'PASS', cost: 0.3, head: 'aaaaaaa1111', scenario: 'Q', profile: 'QUICK',
      accounting: v3Accounting(0.3, { 'mystery-model': model(0.3) }),
      acceptance: summaryAccept('Q', 'PASS') }),
  ]);
  assert.strictEqual(v3Rows.length, 1);
  const v3 = v3Rows[0];
  const v3Source = 'v3 accounting: runtimeEstimatedCostUsd (client-side CLI estimate from its bundled price table, not a provider invoice; RECONCILED required)';
  assert.strictEqual(v3.costProvenance.source, v3Source);
  assert.ok(v3.runtimeEstimatedCostBasis.startsWith(v3Source));
  assert.deepStrictEqual(v3.costSourceCounts, { accountingV3: 3, accountingV2: 0, legacy: 0, total: 3 });
  assert.deepStrictEqual(v3.costProvenance.costSourceCounts, v3.costSourceCounts);
  assert.deepStrictEqual(v3.costProvenance.runtimeEstimateSourceCounts, { 'result.total_cost_usd': 3 });
  assert.deepStrictEqual(v3.costProvenance.runtimeEstimateBasisCounts, { reconciled: 3 });
  assert.deepStrictEqual(v3.costProvenance.providerCounts, { firstParty: 2, UNKNOWN: 1 });
  assert.deepStrictEqual(v3.costProvenance.costBasisCounts, { list: 2, UNKNOWN: 1 });
  assert.deepStrictEqual(v3.costProvenance.canonicalModelCounts, { 'claude-sonnet-5-5': 1, 'claude-haiku-5-5': 1, UNKNOWN: 1 });
  assert.strictEqual(v3.costProvenance.modelsWithUnknownProvider, 1);
  assert.strictEqual(v3.costProvenance.modelsWithUnknownCostBasis, 1);
  assert.strictEqual(v3.costProvenance.modelsWithUnknownCanonicalModel, 1);
  assert.strictEqual(v3.costProvenance.recordsWithCompleteModelMetadata, 2);
  assert.strictEqual(v3.costProvenance.recordsWithUnknownModelMetadata, 1);
  assert.deepStrictEqual(v3.costProvenance.byModel, {
    'claude-sonnet-5-5': { models: 1, provider: { firstParty: 1 }, costBasis: { list: 1 }, canonicalModel: { 'claude-sonnet-5-5': 1 } },
    'claude-haiku-5-5': { models: 1, provider: { firstParty: 1 }, costBasis: { list: 1 }, canonicalModel: { 'claude-haiku-5-5': 1 } },
    'mystery-model': { models: 1, provider: { UNKNOWN: 1 }, costBasis: { UNKNOWN: 1 }, canonicalModel: { UNKNOWN: 1 } },
  });
  assert.strictEqual(v3.costProvenance.providerInvoiceRecords, 0);
  assert.strictEqual(v3.costProvenance.providerInvoiceAvailable, false);
  assert.match(v3.costProvenance.providerInvoiceBasis, /provider invoices are not available/);
  assert.match(v3.costProvenance.providerInvoiceBasis, /providerInvoiceCostUsd is always null/);
  assert.deepStrictEqual(v3.costProvenance.currencies, ['USD']);

  // v2-only row: historical providerReportedCost wording is corrected, never presented as an invoice.
  const v2Acct = summaryAccountingV2({ cost: 0.25 });
  v2Acct.perModelUsage = {
    'claude-sonnet-5-5': model(0.2, { provider: 'firstParty', costBasis: 'list', canonicalModel: 'claude-sonnet-5-5' }),
    'claude-haiku-5-5': model(0.05, { provider: 'bedrock', costBasis: 'list', canonicalModel: 'claude-haiku-5-5' }),
  };
  const [v2] = summarizeRecords([
    summaryRecV3({ status: 'PASS', cost: 0.25, head: 'bbbbbbb2222', scenario: 'C', profile: 'COORDINATED', accounting: v2Acct, acceptance: summaryAccept('C', 'PASS') }),
  ]);
  const v2Source = 'v2 accounting: providerReportedCost (historical CLI runtime estimate from result.total_cost_usd, not a provider invoice; field name retained)';
  assert.strictEqual(v2.costProvenance.source, v2Source);
  assert.ok(v2.runtimeEstimatedCostBasis.startsWith(v2Source));
  assert.deepStrictEqual(v2.costSourceCounts, { accountingV3: 0, accountingV2: 1, legacy: 0, total: 1 });
  assert.deepStrictEqual(v2.costProvenance.providerCounts, { firstParty: 1, bedrock: 1 });
  assert.deepStrictEqual(v2.costProvenance.costBasisCounts, { list: 2 });
  assert.deepStrictEqual(v2.costProvenance.canonicalModelCounts, { 'claude-sonnet-5-5': 1, 'claude-haiku-5-5': 1 });
  assert.deepStrictEqual(v2.costProvenance.runtimeEstimateSourceCounts, { 'result.total_cost_usd': 1 });
  assert.deepStrictEqual(v2.costProvenance.runtimeEstimateBasisCounts, { m: 1 });
  assert.strictEqual(v2.costProvenance.recordsWithCompleteModelMetadata, 1);
  assert.strictEqual(v2.costProvenance.recordsWithUnknownModelMetadata, 0);
  assert.strictEqual(v2.costProvenance.providerInvoiceAvailable, false);
  assert.match(v2.costProvenance.providerInvoiceBasis, /never inferred from runtime estimates/);
  assert.strictEqual(v2.costProvenance.providerInvoiceRecords, 0);
  assert.strictEqual(v2.accounting.cost.providerInvoiceRecords, 0);

  // legacy-only row: historical totals fallback wording, no fabricated metadata or currency.
  const [legacy] = summarizeRecords([
    summaryLegacyRec({ status: 'PASS', head: 'ccccccc3333', scenario: 'C', profile: 'COORDINATED', totals: { runtimeEstimatedCostUsd: 0.4 } }),
  ]);
  const legacySource = 'legacy: totals.runtimeEstimatedCostUsd / totals.costUsd (historical CLI runtime estimate, not a provider invoice)';
  assert.strictEqual(legacy.costProvenance.source, legacySource);
  assert.ok(legacy.runtimeEstimatedCostBasis.startsWith(legacySource));
  assert.deepStrictEqual(legacy.costSourceCounts, { accountingV3: 0, accountingV2: 0, legacy: 1, total: 1 });
  assert.deepStrictEqual(legacy.costProvenance.providerCounts, {});
  assert.deepStrictEqual(legacy.costProvenance.costBasisCounts, {});
  assert.deepStrictEqual(legacy.costProvenance.canonicalModelCounts, {});
  assert.deepStrictEqual(legacy.costProvenance.runtimeEstimateSourceCounts, { UNKNOWN: 1 });
  assert.deepStrictEqual(legacy.costProvenance.runtimeEstimateBasisCounts, { UNKNOWN: 1 });
  assert.strictEqual(legacy.costProvenance.recordsWithCompleteModelMetadata, 0);
  assert.strictEqual(legacy.costProvenance.recordsWithUnknownModelMetadata, 1);
  assert.deepStrictEqual(legacy.costProvenance.currencies, []);
  assert.strictEqual(legacy.costProvenance.providerInvoiceAvailable, false);
  assert.strictEqual(legacy.costProvenance.providerInvoiceRecords, 0);

  // mixed sources keep the explicit "none is a provider invoice" wording.
  const [mixed] = summarizeRecords([
    summaryRecV3({ status: 'PASS', cost: 0.1, head: 'ddddddd4444', scenario: 'C', profile: 'COORDINATED',
      accounting: v3Accounting(0.1, { 'claude-sonnet-5-5': model(0.1, { provider: 'firstParty', costBasis: 'list', canonicalModel: 'claude-sonnet-5-5' }) }),
      acceptance: summaryAccept('C', 'PASS') }),
    summaryRecV3({ status: 'PASS', cost: 0.2, head: 'ddddddd4444', scenario: 'C', profile: 'COORDINATED',
      accounting: summaryAccountingV2({ cost: 0.2 }), acceptance: summaryAccept('C', 'PASS') }),
    summaryLegacyRec({ status: 'FAIL', head: 'ddddddd4444', scenario: 'C', profile: 'COORDINATED', totals: { costUsd: 0.3 } }),
  ]);
  const mixedSource = 'mixed: v3 runtimeEstimatedCostUsd, v2 providerReportedCost and legacy totals fallback; none is a provider invoice';
  assert.strictEqual(mixed.costProvenance.source, mixedSource);
  assert.ok(mixed.runtimeEstimatedCostBasis.startsWith(mixedSource));
  assert.deepStrictEqual(mixed.costSourceCounts, { accountingV3: 1, accountingV2: 1, legacy: 1, total: 3 });
  assert.deepStrictEqual(mixed.costProvenance.costSourceCounts, mixed.costSourceCounts);
  assert.strictEqual(mixed.costProvenance.providerInvoiceAvailable, false);
  assert.strictEqual(mixed.costProvenance.providerInvoiceRecords, 0);
});

test('snapshot v4: provider/costBasis/canonicalModel changes across result snapshots invalidate verification and withhold totals', () => {
  for (const [field, before, after] of [
    ['provider', 'firstParty', 'bedrock'],
    ['costBasis', 'list', 'provider-reported'],
    ['canonicalModel', 'claude-sonnet-5-5', 'claude-sonnet-4-6'],
    ['provider', null, 'firstParty'],
  ]) {
    const firstModel = { ...modelUsage(5, 10, 0, 100, 0.05), [field]: before };
    if (before === null) delete firstModel[field];
    const secondModel = { ...modelUsage(12, 25, 0, 250, 0.12), [field]: after };
    const acct = claudeAccounting([
      evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
      evAssistant({ id: 'm2', input: 7, output: 15, cc: 0, cr: 150 }),
      evResult({ models: { m: firstModel }, total: 0.05 }),
      evResult({ models: { m: secondModel }, total: 0.12 }),
    ]);
    const sv = acct.resultSnapshotVerification;
    assert.strictEqual(sv.status, 'INVALID', `${field} ${before} -> ${after}`);
    assert.strictEqual(sv.metadataConsistent, false, field);
    assert.ok(sv.metadataConflicts.some((r) => r.includes(`model m ${field} changed across snapshots: ${before} -> ${after}`)), field);
    assert.strictEqual(acct.dedupe.snapshotVerificationStatus, 'INVALID', field);
    assert.strictEqual(acct.dedupe.conflictingResultSnapshots, 1, field);
    assert.strictEqual(acct.wholeTreeStatus, 'UNKNOWN', field);
    assert.strictEqual(acct.accountingStatus, 'UNKNOWN', field);
    assert.strictEqual(acct.wholeTreeUsage.inputTokens, null, field);
    assert.strictEqual(acct.wholeTreeUsage.runtimeEstimatedCostUsd, null, field);
    assert.strictEqual(acct.runtimeEstimatedCostUsd, null, field);
    assert.strictEqual(acct.perModelUsage, null, field);
    assert.strictEqual(acct.cost.runtimeEstimatedCostUsd, null, field);
    assert.strictEqual(acct.cost.providerInvoiceCostUsd, null, field);
    assert.strictEqual(acct.cost.runtimeEstimateConsistency, 'NONE', field);
    assert.ok(acct.reasons.some((r) => r.includes('whole-tree totals withheld')), field);
  }
});

test('resume v4: per-model metadata changes across resume snapshots make cumulative resume UNVERIFIED and withhold totals', () => {
  const wt1 = { input: 5, output: 10, cc: 0, cr: 100 };
  const wt2 = { input: 12, output: 25, cc: 0, cr: 250 };
  for (const [field, before, after] of [
    ['provider', 'firstParty', 'bedrock'],
    ['costBasis', 'list', 'provider-reported'],
    ['canonicalModel', 'claude-sonnet-5-5', 'claude-sonnet-4-6'],
    ['provider', null, 'firstParty'],
  ]) {
    const model1 = { ...modelUsage(5, 10, 0, 100, 0.05), [field]: before };
    if (before === null) delete model1[field];
    const model2 = { ...modelUsage(12, 25, 0, 250, 0.12), [field]: after };
    const t1 = cumTurn({ id: 'm1', obsInput: 5, wt: wt1, models: { m: model1 }, cost: 0.05 });
    const t2 = cumTurn({ id: 'm2', obsInput: 7, wt: wt2, models: { m: model2 }, cost: 0.12 });
    const verified = verifyCumulativeResume([t1, t2], true);
    assert.strictEqual(verified.status, 'UNVERIFIED', `${field} ${before} -> ${after}`);
    assert.strictEqual(verified.aggregationAllowed, false, field);
    assert.strictEqual(verified.checks.perModelMetadataConsistent, false, field);
    assert.ok(verified.failedChecks.includes('perModelMetadataConsistent'), field);
    assert.ok(verified.reasons.some((r) => r.includes(`model m ${field} changed across resume snapshots: ${before} -> ${after}`)), field);

    const agg = aggregateAccounting([t1, t2], { resumed: true });
    assert.strictEqual(agg.aggregationMode, 'withheld-unverified', field);
    assert.strictEqual(agg.accountingStatus, 'UNKNOWN', field);
    assert.strictEqual(agg.wholeTreeStatus, 'UNKNOWN', field);
    assert.strictEqual(agg.wholeTreeUsage.inputTokens, null, field);
    assert.strictEqual(agg.wholeTreeUsage.runtimeEstimatedCostUsd, null, field);
    assert.strictEqual(agg.runtimeEstimatedCostUsd, null, field);
    assert.strictEqual(agg.perModelUsage, null, field);
    assert.strictEqual(agg.cost.runtimeEstimatedCostUsd, null, field);
    assert.strictEqual(agg.cost.runtimeEstimateConsistency, 'NONE', field);
    assert.strictEqual(agg.resumeVerification.checks.perModelMetadataConsistent, false, field);
    assert.match(agg.reasons.join('\n'), /cumulative resume scope is not verified/);

    // Identical metadata still verifies and the snapshot identity includes provider/basis/canonical model.
    const same1 = cumTurn({ id: 'm1', obsInput: 5, wt: wt1, models: { m: modelUsage(5, 10, 0, 100, 0.05) }, cost: 0.05 });
    const same2 = cumTurn({ id: 'm2', obsInput: 7, wt: wt2, models: { m: modelUsage(12, 25, 0, 250, 0.12) }, cost: 0.12 });
    const ok = verifyCumulativeResume([same1, same2], true);
    assert.strictEqual(ok.status, 'VERIFIED', field);
    assert.strictEqual(ok.checks.perModelMetadataConsistent, true, field);
  }
});

test('summary v5.1: estimate validity is independent of cost comparability; unknown metadata stays UNKNOWN', () => {
  const rows = (records) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v51-costcmp-'));
    try {
      records.forEach((rec, i) => fs.writeFileSync(path.join(dir, `record-${i}.json`), JSON.stringify(rec)));
      return readSummaryRows(dir);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const META = { provider: 'firstParty', costBasis: 'list', canonicalModel: 'claude-sonnet-5-5' };
  const rec = (cost, { meta = META, version = '2.1.0', permissions = 'limited', currency = 'USD', status = 'PASS' } = {}) => {
    const accounting = summaryAccountingV3({ cost });
    const { provider, costBasis, canonicalModel, ...usage } = accounting.perModelUsage.m; // the fixture default metadata is replaced, not merged
    accounting.perModelUsage = { m: { ...usage, ...meta } };
    accounting.cost = { ...accounting.cost, currency };
    return { ...summaryRecV3({ status, cost, accounting, acceptance: summaryAccept('Q', status) }), runtime: { name: 'claude', version }, permissions };
  };
  const cmp = (records) => { const r = rows(records); assert.strictEqual(r.length, 1); return r[0]; };

  const same = cmp([rec(0.1), rec(0.3)]);
  assert.strictEqual(same.costComparability.status, 'COMPARABLE');
  assert.deepStrictEqual(same.costComparability.estimateValidity, { ESTIMATE_VALID: 2, ESTIMATE_INVALID: 0 });
  assert.strictEqual(same.costComparability.comparableSubgroups.length, 1);
  assert.strictEqual(same.costComparability.comparableSubgroups[0].attempts, 2);
  assert.strictEqual(same.costComparability.comparableSubgroups[0].knownCostSumUsd, 0.4);
  assert.strictEqual(same.costComparability.providerInvoiceAvailable, false);

  for (const [dim, over] of [
    ['canonicalModel', { meta: { ...META, canonicalModel: 'claude-haiku-5-5' } }],
    ['provider', { meta: { ...META, provider: 'bedrock' } }],
    ['costBasis', { meta: { ...META, costBasis: 'batch' } }],
    ['currency', { currency: 'EUR' }],
    ['runtimeVersion', { version: '2.2.0' }],
    ['permissions', { permissions: 'bypass' }],
  ]) {
    const r = cmp([rec(0.1), rec(0.3, over)]);
    assert.strictEqual(r.costComparability.status, 'INCOMPARABLE', dim);
    assert.strictEqual(r.costComparability.dimensions[dim].status, 'DIFFERENT', dim);
    assert.strictEqual(r.costComparability.comparableSubgroups.length, 2, dim);
    assert.strictEqual(r.costComparability.estimateValidity.ESTIMATE_VALID, 2, `${dim}: estimates stay valid`);
    assert.strictEqual(r.costCoverage.knownCostSumUsd, 0.4, `${dim}: legacy totals unchanged`);
  }

  // Missing provider only: numeric estimate kept, comparability PARTIAL, never promoted to COMPARABLE.
  const partial = cmp([rec(0.1), rec(0.3, { meta: { costBasis: 'list', canonicalModel: 'claude-sonnet-5-5' } })]);
  assert.strictEqual(partial.costComparability.status, 'PARTIAL');
  assert.strictEqual(partial.costComparability.dimensions.provider.status, 'UNKNOWN');
  assert.strictEqual(partial.costComparability.unclassifiedValidEstimates, 1);
  assert.strictEqual(partial.costCoverage.knownCostSumUsd, 0.4);

  // No provenance metadata at all: UNKNOWN, estimate still valid.
  const unknown = cmp([rec(0.1, { meta: {} }), rec(0.3, { meta: {} })]);
  assert.strictEqual(unknown.costComparability.status, 'UNKNOWN');
  assert.strictEqual(unknown.costComparability.estimateValidity.ESTIMATE_VALID, 2);
  assert.strictEqual(unknown.costCoverage.knownCostSumUsd, 0.4);

  // Invalid estimate (withheld cost) is counted separately and never makes the group comparable.
  const invalid = cmp([{ ...summaryRecV3({ status: 'PASS', cost: 0.1, accounting: summaryAccountingV3({ cost: 0.1, status: 'UNKNOWN' }), acceptance: summaryAccept('Q', 'PASS') }), runtime: { name: 'claude', version: '2.1.0' }, permissions: 'limited' }]);
  assert.deepStrictEqual(invalid.costComparability.estimateValidity, { ESTIMATE_VALID: 0, ESTIMATE_INVALID: 1 });
  assert.strictEqual(invalid.costComparability.status, 'UNKNOWN');

  // Historical v2/v3-legacy records stay readable and report UNKNOWN comparability.
  const legacy = cmp([summaryLegacyRec({ totals: { runtimeEstimatedCostUsd: 0.2 } }), summaryLegacyRec({ totals: { runtimeEstimatedCostUsd: 0.4 } })]);
  assert.strictEqual(legacy.costComparability.status, 'UNKNOWN');
  assert.strictEqual(legacy.costComparability.estimateValidity.ESTIMATE_VALID, 2);

  // Different scenarios are never pooled into one group at all.
  const mixed = rows([rec(0.1), { ...rec(0.3), scenario: 'C', profile: 'COORDINATED' }]);
  assert.strictEqual(mixed.length, 2);
});

test('summary v5.2: per-task cost is computed inside comparable subgroups only; campaign spend stays additive', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-v52-cost-'));
  const META = { provider: 'firstParty', costBasis: 'list', canonicalModel: 'claude-sonnet-5-5' };
  const rec = (cost, status, { meta = META, version = '2.1.0', permissions = 'limited', currency = 'USD', accountingStatus = 'COMPLETE' } = {}) => {
    const accounting = summaryAccountingV3({ cost, status: accountingStatus });
    const { provider, costBasis, canonicalModel, ...usage } = accounting.perModelUsage.m;
    accounting.perModelUsage = { m: { ...usage, ...meta } };
    accounting.cost = { ...accounting.cost, currency };
    return { ...summaryRecV3({ status, cost, accounting, acceptance: summaryAccept('Q', status) }), runtime: { name: 'claude', version }, permissions };
  };
  const summarizeOf = (records) => {
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    records.forEach((r, i) => fs.writeFileSync(path.join(dir, `r${i}.json`), JSON.stringify(r)));
    const out = readSummaryRows(dir);
    assert.strictEqual(out.length, 1);
    return out[0];
  };
  const perTask = (row) => [row.runtimeEstimatedCostPerScenarioAcceptedTaskUsd, row.runtimeEstimatedCostPerFullyAcceptedTaskUsd, row.runtimeEstimatedCostPerScenarioPassUsd];
  const sub = (row) => row.costComparability.comparableSubgroups.map((g) => [g.attempts, g.runtimeEstimatedCostPerScenarioAcceptedTaskUsd]).sort((a, b) => (a[1] ?? 9) - (b[1] ?? 9));
  try {
    // Same everything: one comparable group; the pooled value equals the subgroup value (0.1 + 0.3 over 1 accepted task).
    const same = summarizeOf([rec(0.1, 'PASS'), rec(0.3, 'FAIL')]);
    assert.strictEqual(same.costComparability.status, 'COMPARABLE');
    assert.deepStrictEqual(perTask(same), [0.4, 0.4, 0.4]);
    assert.deepStrictEqual(sub(same), [[2, 0.4]]);
    assert.strictEqual(same.costComparability.campaignSpend.knownCostSumUsd, 0.4);

    // Any single differing dimension: no pooled ratio, per-subgroup ratios (0.1 and 0.3), spend still 0.4.
    for (const [dim, over] of [
      ['runtimeVersion', { version: '2.2.0' }],
      ['permissions', { permissions: 'bypass' }],
      ['provider', { meta: { ...META, provider: 'bedrock' } }],
      ['canonicalModel', { meta: { ...META, canonicalModel: 'claude-haiku-5-5' } }],
      ['costBasis', { meta: { ...META, costBasis: 'batch' } }],
      ['currency', { currency: 'EUR' }],
    ]) {
      const row = summarizeOf([rec(0.1, 'PASS'), rec(0.3, 'PASS', over)]);
      assert.strictEqual(row.costComparability.status, 'INCOMPARABLE', dim);
      assert.deepStrictEqual(perTask(row), [null, null, null], `${dim}: nothing pooled across incomparable attempts`);
      assert.strictEqual(row.perPass.costUsd, null, dim);
      assert.strictEqual(row.runtimeEstimatedCostUsd.median, null, dim);
      assert.deepStrictEqual(sub(row), [[1, 0.1], [1, 0.3]], `${dim}: each subgroup keeps its own ratio`);
      assert.strictEqual(row.totalAttemptsRuntimeEstimatedCostUsd, 0.4, `${dim}: campaign spend is additive`);
      assert.strictEqual(row.costComparability.campaignSpend.knownCostSumUsd, 0.4, dim);
      assert.strictEqual(row.costComparability.pooledMetricsAvailable, false, dim);
    }

    // Several subgroups, one of them with no accepted task: that ratio is null (not zero), the other is exact.
    const multi = summarizeOf([rec(0.1, 'FAIL'), rec(0.3, 'FAIL'), rec(0.5, 'PASS', { version: '2.2.0' })]);
    assert.deepStrictEqual(perTask(multi), [null, null, null]);
    assert.deepStrictEqual(sub(multi), [[1, 0.5], [2, null]]);
    assert.strictEqual(multi.costComparability.campaignSpend.knownCostSumUsd, 0.9);

    // Two accepted tasks in one subgroup, one in the other.
    const split = summarizeOf([rec(0.1, 'PASS'), rec(0.3, 'PASS'), rec(0.5, 'PASS', { permissions: 'bypass' })]);
    assert.deepStrictEqual(sub(split), [[2, 0.2], [1, 0.5]]);
    assert.deepStrictEqual(perTask(split), [null, null, null]);

    // Unknown metadata is never comparable: no pooled ratio and no subgroup, but the spend and individual estimates remain.
    const unknown = summarizeOf([rec(0.1, 'PASS', { meta: {} }), rec(0.3, 'FAIL', { meta: {} })]);
    assert.strictEqual(unknown.costComparability.status, 'UNKNOWN');
    assert.deepStrictEqual(perTask(unknown), [null, null, null]);
    assert.deepStrictEqual(unknown.costComparability.comparableSubgroups, []);
    assert.strictEqual(unknown.costComparability.unclassifiedAttempts, 2);
    assert.strictEqual(unknown.costComparability.estimateValidity.ESTIMATE_VALID, 2);
    assert.strictEqual(unknown.totalAttemptsRuntimeEstimatedCostUsd, 0.4);

    // A valid estimate next to a group with an unknown-cost attempt: the subgroup cannot divide an incomplete spend.
    const incomplete = summarizeOf([rec(0.1, 'PASS'), rec(0.3, 'BLOCKED', { accountingStatus: 'PARTIAL' })]);
    assert.strictEqual(incomplete.costComparability.estimateValidity.ESTIMATE_VALID, 1);
    assert.deepStrictEqual(perTask(incomplete), [null, null, null]);
    assert.deepStrictEqual(sub(incomplete), [[2, null]], 'the unknown-cost attempt sits in the subgroup, so its ratio is withheld');
    assert.strictEqual(incomplete.costComparability.comparableSubgroups[0].validEstimates, 1);
    assert.strictEqual(incomplete.totalAttemptsRuntimeEstimatedCostUsd, null);
    assert.strictEqual(incomplete.costComparability.campaignSpend.knownCostSumUsd, 0.1);
    assert.strictEqual(incomplete.costComparability.campaignSpend.complete, false);

    // No valid estimate at all: nothing to add, divide or compare.
    const none = summarizeOf([rec(0.1, 'PASS', { accountingStatus: 'PARTIAL' })]);
    assert.strictEqual(none.costComparability.status, 'UNKNOWN');
    assert.deepStrictEqual(perTask(none), [null, null, null]);
    assert.strictEqual(none.costComparability.campaignSpend.knownCostSumUsd, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
