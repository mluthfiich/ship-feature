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
