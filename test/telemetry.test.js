'use strict';
// Token telemetry accounting: declared rows, transcript extraction, native runner usage, and per-campaign summaries.
// All fixtures are synthetic and clearly labelled; none is runtime evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wf = require('../skills/ship-feature/scripts/workflow-check.js');
const { tokens, claudeAccounting, aggregateAccounting, incrementalTurnAccountings, evaluateAcceptance, summarize } = require('../benchmark/native-e2e/run.js');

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
  assert.strictEqual(t.costUsd, 0.348902, 'cost stays the CLI total');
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
    assert.deepStrictEqual(row.perPass, { passes: 1, costUsd: 0.4, nonCached: 200 }, '(0.1 + 0.3) / 1 pass');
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

// ---- Whole-tree accounting, cost contract, acceptance and summary metrics (synthetic stream-json fixtures) ----
const evAssistant = ({ id, session = 's1', parent = null, model = 'claude-sonnet-5-5', input = 0, output = 0, cc = 0, cr = 0, usage = true } = {}) => ({
  type: 'assistant', session_id: session, parent_tool_use_id: parent,
  message: { id, model, ...(usage ? { usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: cc, cache_read_input_tokens: cr } } : {}) },
});
const evResult = ({ session = 's1', models, total, extra = {} }) => ({ type: 'result', subtype: 'success', session_id: session, total_cost_usd: total, modelUsage: models, ...extra });
const evTask = ({ tool = 'tu1', type = 'backend-engineer', task = 'task-1', session = 's1' } = {}) => ({ type: 'system', subtype: 'task_started', session_id: session, tool_use_id: tool, subagent_type: type, task_id: task });
const modelUsage = (input, output, cc, cr, cost) => ({ inputTokens: input, outputTokens: output, cacheCreationInputTokens: cc, cacheReadInputTokens: cr, costUSD: cost, provider: 'anthropic', costBasis: 'provider-reported', canonicalModel: 'claude-sonnet-5-5' });

test('accounting: duplicate assistant messages and result snapshots are counted once; whole-tree comes from the aggregate', () => {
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
  assert.strictEqual(a.wholeTreeUsage.inputTokens, 21);
  assert.strictEqual(a.wholeTreeUsage.outputTokens, 1000);
  assert.strictEqual(a.wholeTreeUsage.cacheCreationInputTokens, 1100);
  assert.strictEqual(a.wholeTreeUsage.cacheReadInputTokens, 7000);
  assert.strictEqual(a.wholeTreeUsage.nonCached, 2121, 'input + output + cache creation');
  assert.strictEqual(a.wholeTreeUsage.processed, 9121, 'nonCached + cache read');
  assert.strictEqual(a.wholeTreeUsage.totalCostUsd, 0.1);
  assert.strictEqual(a.totalCostUsd, 0.1);
  assert.strictEqual(a.mainAgentUsage.inputTokens, 16);
  assert.strictEqual(a.mainAgentUsage.outputTokens, 200);
  assert.strictEqual(a.mainAgentUsage.messages, 1);
  assert.deepStrictEqual(a.subagents.map((s) => s.agentId), ['backend-engineer', 'frontend-engineer']);
  assert.strictEqual(a.subagentUsage.inputTokens, 5);
  assert.strictEqual(a.subagentUsage.outputTokens, 300);
  assert.strictEqual(a.subagents.reduce((n, s) => n + s.messages, 0), 2);
  assert.strictEqual(a.unallocatedUsage.inputTokens, 0, '21 - (16 + 5)');
  assert.strictEqual(a.unallocatedUsage.outputTokens, 500, '1000 - (200 + 300)');
  assert.strictEqual(a.agentAllocationStatus, 'PARTIAL', 'whole-tree is complete but the observed split has unallocated output');
  assert.match(a.reasons.join('\n'), /agent allocation partial/);
  assert.strictEqual(a.cost.costAccountingStatus, 'COMPLETE');
  assert.strictEqual(a.cost.providerReportedCost, 0.1);
  assert.strictEqual(a.cost.estimatedCost, null, 'no estimated cost is invented');
  assert.strictEqual(a.cost.costScope, 'single-cli-invocation');
  assert.match(a.cost.costAccountingMethod, /reconciled/);
  assert.deepStrictEqual(a.provenance.tokens.includes('modelUsage') || a.provenance.tokens.includes('result.modelUsage'), true);
  assert.strictEqual(a.dedupe.duplicateAssistantEvents, 1);
  assert.strictEqual(a.dedupe.duplicateResultSnapshots, 1);
  assert.strictEqual(a.dedupe.distinctResultSnapshots, 1);
  assert.strictEqual(a.dedupe.uniqueAssistantMessages, 3);
  assert.strictEqual(a.perModelUsage['claude-sonnet-5-5'].processed, 9121);
  assert.strictEqual(a.perModelUsage['claude-sonnet-5-5'].costUSD, 0.1);
});

test('accounting: per-model usage keeps auxiliary models and cost scope stays provider-reported', () => {
  const a = claudeAccounting([
    evAssistant({ id: 'm1', input: 10, output: 100, cc: 500, cr: 2000 }),
    evResult({ models: {
      'claude-sonnet-5-5': modelUsage(10, 100, 500, 2000, 0.1),
      'claude-haiku-5-5': modelUsage(2, 20, 0, 100, 0.002),
    }, total: 0.102 }),
  ]);
  assert.strictEqual(a.accountingStatus, 'COMPLETE');
  assert.strictEqual(a.wholeTreeUsage.inputTokens, 12);
  assert.strictEqual(a.wholeTreeUsage.outputTokens, 120);
  assert.strictEqual(a.wholeTreeUsage.processed, 2732);
  assert.deepStrictEqual(Object.keys(a.perModelUsage).sort(), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.strictEqual(a.perModelUsage['claude-haiku-5-5'].processed, 122);
  assert.strictEqual(a.cost.providerReportedCost, 0.102);
  assert.strictEqual(a.cost.estimatedCost, null);
  assert.strictEqual(a.unallocatedUsage.outputTokens, 20);
  assert.strictEqual(a.unallocatedUsage.inputTokens, 2, 'the auxiliary model is unallocated, not silently dropped');
  assert.strictEqual(a.unallocatedUsage.processed, 122);
});

test('accounting: invalid or missing numeric fields stay null and are never summed as zero', () => {
  const ev = (mu, total) => [evAssistant({ id: 'm1', input: 5, output: 5, cc: 0, cr: 0 }), evResult({ models: mu, total })];
  const invalid = claudeAccounting(ev({ m: { inputTokens: 5, outputTokens: '10', cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0.01 } }, 0.01));
  assert.strictEqual(invalid.schemaValidity, 'INVALID');
  assert.strictEqual(invalid.wholeTreeStatus, 'INVALID');
  assert.strictEqual(invalid.wholeTreeUsage.inputTokens, 5, 'valid fields are kept');
  assert.strictEqual(invalid.wholeTreeUsage.outputTokens, null, 'an invalid value is null, not zero');
  assert.strictEqual(invalid.wholeTreeUsage.nonCached, null);
  assert.strictEqual(invalid.wholeTreeUsage.processed, null);
  assert.notStrictEqual(invalid.accountingStatus, 'COMPLETE');
  assert.match(invalid.reasons.join('\n'), /outputTokens is not a non-negative integer/);

  const negative = claudeAccounting(ev({ m: { inputTokens: 5, outputTokens: -3, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0.01 } }, 0.01));
  assert.strictEqual(negative.wholeTreeUsage.outputTokens, null);
  assert.strictEqual(negative.wholeTreeStatus, 'INVALID');

  const missing = claudeAccounting(ev({ m: { inputTokens: 5, outputTokens: 10, cacheCreationInputTokens: 0 } }, 0.01));
  assert.strictEqual(missing.schemaValidity, 'VALID');
  assert.strictEqual(missing.wholeTreeStatus, 'PARTIAL');
  assert.strictEqual(missing.wholeTreeUsage.inputTokens, 5);
  assert.strictEqual(missing.wholeTreeUsage.cacheReadInputTokens, null);
  assert.strictEqual(missing.wholeTreeUsage.nonCached, null);
  assert.strictEqual(missing.wholeTreeUsage.processed, null);
  assert.strictEqual(missing.cost.costAccountingStatus, 'PARTIAL', 'model cost is incomplete so the provider total is unreconciled');
  assert.notStrictEqual(missing.accountingStatus, 'COMPLETE');
  assert.match(missing.reasons.join('\n'), /missing token field/);

  const zero = claudeAccounting(ev({ m: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0 } }, 0));
  assert.strictEqual(zero.accountingStatus, 'COMPLETE', 'a reported zero is a value');
  assert.strictEqual(zero.wholeTreeUsage.processed, 0);
  assert.strictEqual(zero.totalCostUsd, 0);
  assert.strictEqual(zero.cost.providerReportedCost, 0);
  assert.strictEqual(zero.cost.estimatedCost, null);
});

test('accounting: provider cost must reconcile; missing cost stays null and is not estimated', () => {
  const ev = (models, total) => [evAssistant({ id: 'm1', input: 1, output: 1, cc: 0, cr: 0 }), evResult({ models, total })];
  const mismatch = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, 0.1) }, 0.2));
  assert.strictEqual(mismatch.cost.costAccountingStatus, 'INVALID');
  assert.strictEqual(mismatch.cost.providerReportedCost, null);
  assert.strictEqual(mismatch.totalCostUsd, null);
  assert.strictEqual(mismatch.accountingStatus, 'INVALID');
  assert.match(mismatch.reasons.join('\n'), /provider cost mismatch/);

  const noTotal = claudeAccounting(ev({ m: modelUsage(1, 1, 0, 0, 0.1) }, undefined));
  assert.strictEqual(noTotal.cost.costAccountingStatus, 'PARTIAL');
  assert.strictEqual(noTotal.cost.providerReportedCost, 0.1);
  assert.strictEqual(noTotal.accountingStatus, 'PARTIAL', 'unreconciled provider cost is not COMPLETE');
  assert.match(noTotal.cost.reasons.join('\n'), /without top-level cross-check/);

  const noCost = claudeAccounting(ev({ m: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } }, undefined));
  assert.strictEqual(noCost.cost.costAccountingStatus, 'NONE');
  assert.strictEqual(noCost.cost.providerReportedCost, null);
  assert.strictEqual(noCost.cost.estimatedCost, null);
  assert.strictEqual(noCost.totalCostUsd, null);
  assert.strictEqual(noCost.wholeTreeStatus, 'COMPLETE', 'usage can be complete while cost is absent');
  assert.strictEqual(noCost.accountingStatus, 'PARTIAL');

  const noAggregate = claudeAccounting([evAssistant({ id: 'm1', input: 1, output: 1, cc: 0, cr: 0 }), evResult({ models: {}, total: 0.1, extra: { usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })]);
  assert.strictEqual(noAggregate.wholeTreeStatus, 'NONE');
  assert.strictEqual(noAggregate.wholeTreeUsage.inputTokens, null);
  assert.strictEqual(noAggregate.totalCostUsd, null);
  assert.strictEqual(noAggregate.accountingStatus, 'PARTIAL', 'usage-only result is not a whole-tree aggregate');
  assert.match(noAggregate.reasons.join('\n'), /whole-tree usage unavailable/);
});

test('accounting: conflicting result aggregates and session mismatches are UNKNOWN; no total is invented', () => {
  const conflict = claudeAccounting([
    evAssistant({ id: 'm1', input: 1, output: 1, cc: 0, cr: 0 }),
    evResult({ models: { m: modelUsage(1, 1, 0, 0, 0.1) }, total: 0.1 }),
    evResult({ models: { m: modelUsage(100, 100, 0, 0, 0.5) }, total: 0.5 }),
  ]);
  assert.strictEqual(conflict.accountingStatus, 'UNKNOWN');
  assert.strictEqual(conflict.wholeTreeStatus, 'UNKNOWN');
  assert.strictEqual(conflict.aggregationCompleteness, 'UNKNOWN');
  assert.strictEqual(conflict.wholeTreeUsage.inputTokens, null);
  assert.strictEqual(conflict.totalCostUsd, null);
  assert.strictEqual(conflict.dedupe.conflictingResultSnapshots, 1);
  assert.match(conflict.reasons.join('\n'), /conflicting result aggregates/);

  const sessionMismatch = claudeAccounting([
    evAssistant({ id: 'm1', session: 's1', input: 1, output: 1, cc: 0, cr: 0 }),
    evAssistant({ id: 'm2', session: 's2', input: 100, output: 100, cc: 0, cr: 0 }),
    evResult({ session: 's1', models: { m: modelUsage(1, 1, 0, 0, 0.1) }, total: 0.1 }),
  ]);
  assert.strictEqual(sessionMismatch.accountingStatus, 'UNKNOWN');
  assert.strictEqual(sessionMismatch.wholeTreeStatus, 'UNKNOWN');
  assert.strictEqual(sessionMismatch.totalCostUsd, null);
  assert.strictEqual(sessionMismatch.wholeTreeUsage.inputTokens, null, 'sessions are not summed as one scope');
  assert.strictEqual(sessionMismatch.dedupe.outOfScopeAssistantEvents, 1);
  assert.match(sessionMismatch.reasons.join('\n'), /session mismatch/);
  assert.deepStrictEqual(sessionMismatch.sessionIds, ['s1', 's2']);

  const missingSession = claudeAccounting([
    evAssistant({ id: 'm1', session: null, input: 1, output: 1, cc: 0, cr: 0 }),
    evResult({ session: null, models: { m: modelUsage(1, 1, 0, 0, 0.1) }, total: 0.1 }),
  ]);
  assert.strictEqual(missingSession.sessionId, null);
  assert.strictEqual(missingSession.sessionIdentity, 'MISSING');
  assert.strictEqual(missingSession.accountingStatus, 'PARTIAL');
  assert.match(missingSession.reasons.join('\n'), /session identity missing/);
});

test('accounting: declared subagents without events and missing assistant usage are gaps, not zero', () => {
  const a = claudeAccounting([
    evTask({ tool: 'tu1', type: 'backend-engineer', task: 't1' }),
    evTask({ tool: 'tu2', type: 'frontend-engineer', task: 't2' }),
    evAssistant({ id: 'm1', input: 10, output: 20, cc: 0, cr: 100 }),
    evAssistant({ id: 'm2', parent: 'tu1', usage: false }),
    evResult({ models: { m: modelUsage(10, 20, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(a.subagents.length, 2);
  assert.strictEqual(a.subagents[0].messages, 1);
  assert.strictEqual(a.subagents[0].completeness, 'PARTIAL');
  assert.strictEqual(a.subagents[1].messages, 0);
  assert.strictEqual(a.subagents[1].completeness, 'NONE');
  assert.strictEqual(a.subagentUsage.processed, null, 'incomplete subagent usage is not turned into zero');
  assert.strictEqual(a.unallocatedUsage.processed, null);
  assert.strictEqual(a.agentAllocationStatus, 'PARTIAL');
  assert.match(a.reasons.join('\n'), /no assistant usage events/);
  assert.match(a.reasons.join('\n'), /missing usage fields/);

  const noSub = claudeAccounting([
    evAssistant({ id: 'm1', input: 10, output: 20, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(10, 20, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  assert.strictEqual(noSub.subagents.length, 0);
  assert.strictEqual(noSub.subagentUsage.processed, null, 'no subagent events is not claimed as zero usage');
  assert.strictEqual(noSub.unallocatedUsage.processed, 0);
  assert.match(noSub.reasons.join('\n'), /no subagent events observed/);
});

test('multi-turn aggregation withholds totals unless resume cumulative scope is verified', () => {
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
  assert.strictEqual(agg.wholeTreeUsage.inputTokens, null);
  assert.strictEqual(agg.wholeTreeUsage.outputTokens, null);
  assert.strictEqual(agg.totalCostUsd, null);
  assert.strictEqual(agg.turnCount, 2);
  assert.deepStrictEqual(agg.dedupe.turnAccountingStatuses, ['COMPLETE', 'COMPLETE']);
  assert.match(agg.reasons.join('\n'), /not summed/);
  const single = aggregateAccounting([t1]);
  assert.strictEqual(single.turnCount, 1);
  assert.strictEqual(single.wholeTreeUsage.inputTokens, 5);
  assert.strictEqual(aggregateAccounting([], { runtime: 'claude' }).accountingStatus, 'NONE');
  assert.strictEqual(aggregateAccounting([t1], { runtime: 'agy' }).accountingStatus, 'UNKNOWN');
});

test('verified cumulative resume uses the final snapshot for the whole run and derives per-turn deltas', () => {
  const t1 = claudeAccounting([
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 100 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 100, 0.05) }, total: 0.05 }),
  ]);
  const t2Raw = claudeAccounting([
    evAssistant({ id: 'm2', input: 7, output: 15, cc: 0, cr: 150 }),
    evResult({ models: { m: modelUsage(12, 25, 0, 250, 0.12) }, total: 0.12 }),
  ]);
  const agg = aggregateAccounting([t1, t2Raw], { resumed: true });
  assert.strictEqual(agg.accountingStatus, 'COMPLETE');
  assert.strictEqual(agg.aggregationMode, 'cumulative-resume');
  assert.strictEqual(agg.wholeTreeUsage.inputTokens, 12);
  assert.strictEqual(agg.wholeTreeUsage.outputTokens, 25);
  assert.strictEqual(agg.wholeTreeUsage.cacheReadInputTokens, 250);
  assert.strictEqual(agg.wholeTreeUsage.processed, 287);
  assert.strictEqual(agg.totalCostUsd, 0.12, 'final cumulative cost, not 0.05 + 0.12');
  assert.strictEqual(agg.mainAgentUsage.processed, 287);
  assert.strictEqual(agg.unallocatedUsage.processed, 0);
  assert.strictEqual(agg.dedupe.multiTurn, 'cumulative-resume');
  const perTurn = incrementalTurnAccountings([t1, t2Raw], { resumed: true });
  assert.strictEqual(perTurn.length, 2);
  assert.strictEqual(perTurn[0].aggregationMode, 'initial-turn');
  assert.strictEqual(perTurn[1].aggregationMode, 'incremental-resume-delta');
  assert.strictEqual(perTurn[1].wholeTreeUsage.inputTokens, 7);
  assert.strictEqual(perTurn[1].wholeTreeUsage.outputTokens, 15);
  assert.strictEqual(perTurn[1].wholeTreeUsage.cacheReadInputTokens, 150);
  assert.strictEqual(perTurn[1].wholeTreeUsage.processed, 172);
  assert.strictEqual(perTurn[1].totalCostUsd, 0.07);
  assert.strictEqual(perTurn[1].unallocatedUsage.processed, 0);
  assert.ok(Math.abs(perTurn[0].totalCostUsd + perTurn[1].totalCostUsd - agg.totalCostUsd) < 1e-9);
  assert.strictEqual(perTurn[0].wholeTreeUsage.processed + perTurn[1].wholeTreeUsage.processed, agg.wholeTreeUsage.processed);
  const unproven = aggregateAccounting([t1, t2Raw]);
  assert.strictEqual(unproven.accountingStatus, 'UNKNOWN', 'without a verified resume signal totals stay withheld');
  const differentSession = claudeAccounting([
    evAssistant({ id: 'm2', session: 's2', input: 7, output: 15, cc: 0, cr: 150 }),
    evResult({ session: 's2', models: { m: modelUsage(12, 25, 0, 250, 0.12) }, total: 0.12 }),
  ]);
  assert.strictEqual(aggregateAccounting([t1, differentSession], { resumed: true }).accountingStatus, 'UNKNOWN', 'different sessions cannot be cumulative');
  assert.strictEqual(incrementalTurnAccountings([t1, differentSession], { resumed: true }), null);
});

test('mutation: duplicating events does not inflate totals; changing a metric or cost is detected', () => {
  const baseEvents = [
    evAssistant({ id: 'm1', input: 5, output: 10, cc: 0, cr: 0 }),
    evResult({ models: { m: modelUsage(5, 10, 0, 0, 0.05) }, total: 0.05 }),
  ];
  const base = claudeAccounting(baseEvents);
  const dup = claudeAccounting([...baseEvents, baseEvents[0], baseEvents[1]]);
  assert.strictEqual(dup.wholeTreeUsage.outputTokens, base.wholeTreeUsage.outputTokens);
  assert.strictEqual(dup.totalCostUsd, base.totalCostUsd);
  assert.strictEqual(dup.dedupe.duplicateAssistantEvents, base.dedupe.duplicateAssistantEvents + 1);
  assert.strictEqual(dup.dedupe.duplicateResultSnapshots, base.dedupe.duplicateResultSnapshots + 1);
  const metricMutated = claudeAccounting(baseEvents.map((e) => (e.type === 'result' ? { ...e, modelUsage: { m: { ...e.modelUsage.m, outputTokens: 999 } } } : e)));
  assert.strictEqual(metricMutated.wholeTreeUsage.outputTokens, 999, 'aggregate metric change is reflected');
  assert.strictEqual(metricMutated.unallocatedUsage.outputTokens, 989, 'the split gap changes with the metric');
  const costMutated = claudeAccounting(baseEvents.map((e) => (e.type === 'result' ? { ...e, modelUsage: { m: { ...e.modelUsage.m, costUSD: 0.9 } } } : e)));
  assert.strictEqual(costMutated.cost.costAccountingStatus, 'INVALID', 'a cost that no longer reconciles is caught');
  assert.strictEqual(costMutated.totalCostUsd, null);
});

test('acceptance: scenarioPass stays separate from reviewer/QA verdicts and requires every declared check', () => {
  const scenario = { acceptance: { requiredChecks: ['completed', 'probesAllTrue', 'testsPass'], reviewRequired: false, qaRequired: false, basis: 'synthetic basis' } };
  const checks = { completed: true, probesAllTrue: true, testsPass: true, buildPasses: true };
  const pass = evaluateAcceptance({ status: 'PASS', checks, scenario });
  assert.strictEqual(pass.scenarioPass, true);
  assert.strictEqual(pass.acceptedTask, true);
  assert.strictEqual(pass.reviewPass, null);
  assert.strictEqual(pass.qaPass, null);
  assert.strictEqual(pass.reviewStatus, 'NOT_EVALUATED');
  assert.strictEqual(pass.qaStatus, 'NOT_EVALUATED');
  assert.strictEqual(pass.basis, 'synthetic basis');
  const blocked = evaluateAcceptance({ status: 'BLOCKED', checks, scenario });
  assert.strictEqual(blocked.scenarioPass, false);
  assert.strictEqual(blocked.acceptedTask, false);
  const missing = evaluateAcceptance({ status: 'PASS', checks: { completed: true, probesAllTrue: true }, scenario });
  assert.strictEqual(missing.acceptedTask, false, 'a missing required check is not accepted');
  const reviewRequired = evaluateAcceptance({ status: 'PASS', checks, scenario: { acceptance: { requiredChecks: ['completed'], reviewRequired: true } } });
  assert.strictEqual(reviewRequired.acceptedTask, false, 'an uncaptured required reviewer verdict cannot be accepted');
});

test('every scenario declares an explicit acceptance policy', () => {
  const scenarios = require('../benchmark/native-e2e/scenarios.json');
  for (const [key, sc] of Object.entries(scenarios)) {
    assert.ok(sc.acceptance && Array.isArray(sc.acceptance.requiredChecks) && sc.acceptance.requiredChecks.length > 0, `${key} acceptance policy`);
    assert.strictEqual(sc.acceptance.reviewRequired, false, key);
    assert.strictEqual(sc.acceptance.qaRequired, false, key);
    assert.match(sc.acceptance.basis, /independent reviewer and QA verdicts are not evaluated/, key);
  }
});

const summaryUsage = { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 100, nonCached: 30, processed: 130 };
const summaryNull = { inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, nonCached: null, processed: null };
const summaryAccounting = (cost, status = 'COMPLETE') => {
  const complete = status === 'COMPLETE';
  return {
    accountingStatus: status, wholeTreeStatus: complete ? 'COMPLETE' : 'UNKNOWN', agentAllocationStatus: 'PARTIAL',
    mainAgentUsage: { ...summaryUsage, messages: 1, model: 'm', completeness: 'COMPLETE' },
    subagentUsage: summaryNull, unallocatedUsage: { ...summaryNull, basis: complete ? 'basis' : null },
    wholeTreeUsage: { ...summaryUsage, totalCostUsd: complete ? cost : null },
    perModelUsage: { m: { ...summaryUsage, costUSD: cost, provider: 'p', costBasis: 'b', canonicalModel: 'm' } },
    cost: { providerReportedCost: complete ? cost : null, estimatedCost: null, costAccountingStatus: complete ? 'COMPLETE' : 'UNKNOWN', costScope: 'single-cli-invocation', costAccountingMethod: 'm', costSource: 's', currency: 'USD', reasons: [] },
    subagents: [], reasons: [],
  };
};
const summaryRec = ({ status = 'PASS', cost, accounting, acceptance, cache = { controlled: false }, head = 'ddddddd4444' } = {}) => ({
  schema_version: 2, status, repo: { head, dirty: false }, runtime: { name: 'claude' }, model: 'm', scenario: 'Q', profile: 'QUICK',
  cache, totals: { durationS: 30, nonCached: 100, processed: 1000, cacheRead: 900, costUsd: cost ?? null, agentsInvoked: ['a'], toolInvocations: 1, retries: 0 },
  ...(accounting ? { accounting } : {}), ...(acceptance ? { acceptance } : {}),
});
const acceptanceRec = (accepted, scenarioPass) => ({ scenarioPass, acceptedTask: accepted, reviewPass: null, reviewStatus: 'NOT_EVALUATED', qaPass: null, qaStatus: 'NOT_EVALUATED', basis: 'synthetic automation policy' });
const readSummaryRows = (dir) => {
  const log = console.log; console.log = () => {};
  try { summarize(dir); } finally { console.log = log; }
  return JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
};

test('cost per accepted task counts every attempt (PASS, FAIL, BLOCKED) and requires complete accounting', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-accepted-'));
  try {
    const write = (n, r) => fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(r));
    write('a', summaryRec({ status: 'PASS', cost: 0.1, accounting: summaryAccounting(0.1), acceptance: acceptanceRec(true, true) }));
    write('b', summaryRec({ status: 'FAIL', cost: 0.3, accounting: summaryAccounting(0.3), acceptance: acceptanceRec(false, false) }));
    write('c', summaryRec({ status: 'BLOCKED', cost: 0.2, accounting: summaryAccounting(0.2), acceptance: acceptanceRec(false, false) }));
    let [row] = readSummaryRows(dir);
    assert.strictEqual(row.acceptance.scenarioPass, 1);
    assert.strictEqual(row.acceptance.acceptedTask, 1);
    assert.strictEqual(row.acceptance.reviewPass, null);
    assert.strictEqual(row.acceptance.qaPass, null);
    assert.strictEqual(row.acceptance.reviewEvaluated, 0);
    assert.strictEqual(row.costPerAcceptedTaskUsd, 0.6, '(0.1 + 0.3 + 0.2) / 1 accepted task');
    assert.strictEqual(row.totalAttemptsCostUsd, 0.6);
    assert.strictEqual(row.perPass.costUsd, 0.4, 'perPass still uses finished runs only (PASS + FAIL)');
    assert.match(row.costPerAcceptedTaskBasis, /^accounting:/);
    assert.strictEqual(row.accounting.statuses.COMPLETE, 3);
    assert.strictEqual(row.accounting.wholeTree.processed, 130);
    assert.strictEqual(row.accounting.mainAgentObserved.processed, 130);
    assert.strictEqual(row.accounting.subagentObserved.records, 0);
    assert.strictEqual(row.accounting.perModel.m.processed.median, 130);
    assert.strictEqual(row.accounting.perModel.m.costUSD.median, 0.2);
    assert.strictEqual(row.accounting.cost.estimatedCostRecords, 0);
    assert.deepStrictEqual(row.accounting.agentAllocation, { COMPLETE: 0, PARTIAL: 2, INVALID: 0, NONE: 0, UNKNOWN: 0 }, 'medians and allocation counts cover finished runs');
    write('d', summaryRec({ status: 'PASS', cost: 0.1, accounting: summaryAccounting(0.1, 'PARTIAL'), acceptance: acceptanceRec(true, true) }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.costPerAcceptedTaskUsd, null, 'an incomplete accounting record makes the campaign cost unknown, not zero');
    assert.strictEqual(row.totalAttemptsCostUsd, null);
    assert.strictEqual(row.accounting.statuses.COMPLETE, 3);
    assert.strictEqual(row.accounting.statuses.PARTIAL, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mutation: cost per accepted task changes with the denominator and turns null when a failed attempt has no cost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-denominator-'));
  try {
    const write = (n, r) => fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(r));
    write('a', summaryRec({ status: 'PASS', cost: 0.1, accounting: summaryAccounting(0.1), acceptance: acceptanceRec(true, true) }));
    write('b', summaryRec({ status: 'FAIL', cost: 0.3, accounting: summaryAccounting(0.3), acceptance: acceptanceRec(false, false) }));
    let [row] = readSummaryRows(dir);
    assert.strictEqual(row.costPerAcceptedTaskUsd, 0.4);
    fs.rmSync(path.join(dir, 'b.json'));
    write('b2', summaryRec({ status: 'PASS', cost: 0.1, accounting: summaryAccounting(0.1), acceptance: acceptanceRec(true, true) }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.costPerAcceptedTaskUsd, 0.1, 'a changed denominator changes the metric instead of reusing the old value');
    assert.strictEqual(row.acceptance.acceptedTask, 2);
    fs.rmSync(path.join(dir, 'b2.json'));
    write('b3', summaryRec({ status: 'FAIL', cost: null, acceptance: acceptanceRec(false, false) }));
    [row] = readSummaryRows(dir);
    assert.strictEqual(row.costPerAcceptedTaskUsd, null, 'a failed attempt without cost makes the denominator cost unknown');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cost per accepted task is null when nothing was accepted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-noaccepted-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(summaryRec({ status: 'FAIL', cost: 0.3, accounting: summaryAccounting(0.3), acceptance: acceptanceRec(false, false) })));
    const [row] = readSummaryRows(dir);
    assert.strictEqual(row.acceptance.acceptedTask, 0);
    assert.strictEqual(row.costPerAcceptedTaskUsd, null, 'no accepted task means no cost per accepted task');
    assert.strictEqual(row.totalAttemptsCostUsd, 0.3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy records without accounting stay readable and are labelled legacy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-legacy-sum-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(summaryRec({ status: 'PASS', cost: 0.1, acceptance: acceptanceRec(true, true) })));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(summaryRec({ status: 'FAIL', cost: 0.3, acceptance: acceptanceRec(false, false) })));
    const [row] = readSummaryRows(dir);
    assert.strictEqual(row.acceptance.acceptedTask, 1);
    assert.strictEqual(row.costPerAcceptedTaskUsd, 0.4);
    assert.match(row.costPerAcceptedTaskBasis, /^legacy:/);
    assert.strictEqual(row.accounting.recordsWithAccounting, 0);
    assert.strictEqual(row.accounting.legacyRecords, 2);
    assert.strictEqual(row.accounting.statuses.COMPLETE, 0);
    assert.strictEqual(row.accounting.wholeTree.records, 0);
    const legacyOnly = summaryRec({ status: 'PASS', cost: 0.1 });
    fs.writeFileSync(path.join(dir, 'c.json'), JSON.stringify(legacyOnly));
    const [row2] = readSummaryRows(dir);
    assert.match(row2.acceptance.basis, /legacy record/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('warm-cache and uncontrolled records are separate summary groups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cache-groups-'));
  try {
    const write = (n, r) => fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(r));
    write('warm-new', summaryRec({ cache: { controlled: true, experiment: 'warm' } }));
    write('warm-legacy', summaryRec({ cache: { controlled: true } }));
    write('uncontrolled-new', summaryRec({ cache: { controlled: false, experiment: 'uncontrolled' } }));
    write('uncontrolled-legacy', summaryRec({ cache: { controlled: false } }));
    const rows = readSummaryRows(dir);
    assert.strictEqual(rows.length, 2);
    const warm = rows.find((r) => r.cache.experiment === 'warm');
    const uncontrolled = rows.find((r) => r.cache.experiment === 'uncontrolled');
    assert.ok(warm && uncontrolled);
    assert.strictEqual(warm.runs, 2);
    assert.strictEqual(warm.cache.controlled, true);
    assert.match(warm.group, /cache:warm/);
    assert.strictEqual(uncontrolled.runs, 2);
    assert.strictEqual(uncontrolled.cache.controlled, false);
    assert.doesNotMatch(uncontrolled.group, /cache:warm/);
    assert.ok(rows.every((r) => !('cacheConditions' in r)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
