'use strict';
// The benchmark records whether an agent worked test-first and how large its change was, read from the tool calls in the
// trace and from git, never from the agent's own report. These tests pin that reading on synthetic traces.
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyzeTrace, diffStats, referenceSrcChange, runOnce, evaluateAcceptance } = require('../benchmark/native-e2e/run.js');
const SCENARIOS = require('../benchmark/native-e2e/scenarios.json');

const DIR = path.join(os.tmpdir(), 'sf-meth-project');
let n = 0;
const edit = (file, name = 'Edit') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `e${n += 1}`, name, input: { file_path: file } }] } });
const run = (command, failed, name = 'Bash') => {
  const id = `t${n += 1}`;
  return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: { command } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed, content: failed ? 'Exit code 1' : 'ok' }] } }];
};
const SRC = path.join(DIR, 'src', 'api', 'items.js');
const TEST = path.join(DIR, 'test', 'app.test.js');

test('red first: a test is written and fails before the first production edit', () => {
  const t = analyzeTrace([edit(TEST), ...run('npm test', true), edit(SRC), ...run('npm test', false)], DIR);
  assert.equal(t.redFirst, true);
  assert.equal(t.greenAfterLastEdit, true);
  assert.deepEqual([t.testRuns, t.failedRuns, t.srcEdits, t.testEdits], [2, 1, 1, 1]);
});

test('production code edited before any test is not test-first, even if tests fail afterwards', () => {
  const t = analyzeTrace([edit(SRC), edit(TEST), ...run('npm test', true), edit(SRC), ...run('npm test', false)], DIR);
  assert.equal(t.redFirst, false);
});

test('a test that never ran red before the production edit is not red-first', () => {
  assert.equal(analyzeTrace([edit(TEST), ...run('npm test', false), edit(SRC)], DIR).redFirst, false);
  assert.equal(analyzeTrace([edit(TEST), edit(SRC), ...run('npm test', true)], DIR).redFirst, false);
});

test('a failing run that came before the test was written does not count as red', () => {
  assert.equal(analyzeTrace([...run('npm test', true), edit(TEST), edit(SRC), ...run('npm test', false)], DIR).redFirst, false);
});

test('no production edit: redFirst is null (not applicable), not false', () => {
  const t = analyzeTrace([edit(TEST), ...run('npm test', true)], DIR);
  assert.equal(t.redFirst, null);
  assert.equal(t.greenAfterLastEdit, false);
  assert.equal(analyzeTrace([], DIR).greenAfterLastEdit, null);
});

test('a pass that precedes the last edit is stale, not fresh evidence', () => {
  assert.equal(analyzeTrace([edit(TEST), edit(SRC), ...run('npm test', false), edit(SRC)], DIR).greenAfterLastEdit, false);
  assert.equal(analyzeTrace([edit(SRC), ...run('node --test', false), edit(TEST), ...run('npm run test', true)], DIR).greenAfterLastEdit, false);
});

test('the last test run decides: a pass followed by a failure is not green', () => {
  assert.equal(analyzeTrace([edit(TEST), edit(SRC), ...run('npm test', false), ...run('npm test', true)], DIR).greenAfterLastEdit, false);
  assert.equal(analyzeTrace([edit(TEST), edit(SRC), ...run('npm test', true), ...run('npm test', false)], DIR).greenAfterLastEdit, true);
});

// `npm test 2>&1 | tail -30` exits 0 even when tests fail, so the trace must be read for the failure itself.
const piped = (command, output) => {
  const id = `p${n += 1}`;
  return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: output }] } }];
};
test('a failing test run is recognised from its output when the shell reports exit 0', () => {
  const failing = 'not ok 1 - returns 404\n# tests 5\n# pass 4\n# fail 1\n';
  const t = analyzeTrace([edit(TEST), ...piped('npm test 2>&1 | tail -30', failing), edit(SRC), ...piped('npm test 2>&1 | tail -20', 'ℹ tests 5\nℹ pass 5\nℹ fail 0\n')], DIR);
  assert.equal(t.redFirst, true);
  assert.equal(t.failedRuns, 1);
  assert.equal(t.greenAfterLastEdit, true);
  assert.equal(analyzeTrace([edit(SRC), ...piped('npm test | tail -5', 'ℹ tests 5\nℹ pass 4\nℹ fail 1\n')], DIR).greenAfterLastEdit, false);
  assert.equal(analyzeTrace([edit(SRC), ...piped('npm test', [{ type: 'text', text: '✖ failing tests:\n' }])], DIR).greenAfterLastEdit, false);
});

test('"fail 0" and passing output are not read as a failure', () => {
  const t = analyzeTrace([edit(TEST), ...piped('npm test', 'ℹ tests 5\nℹ pass 5\nℹ fail 0\n# fail 0\n'), edit(SRC)], DIR);
  assert.equal(t.failedRuns, 0);
  assert.equal(t.redFirst, false);
});

test('only test commands count: other shell commands and docs edits are ignored', () => {
  const t = analyzeTrace([edit(path.join(DIR, 'docs', 'task-contract.md'), 'Write'), ...run('git status', true), ...run('npm run build', true), ...run('node --test', true, 'PowerShell')], DIR);
  assert.deepEqual([t.testRuns, t.srcEdits, t.testEdits], [1, 0, 0]);
});

test('paths: Windows separators and files outside the project are classified correctly', () => {
  const t = analyzeTrace([edit('test\\app.test.js'), edit('src\\a.js'), edit(path.join(os.tmpdir(), 'elsewhere', 'src', 'x.js'), 'Write'), edit('C:/x/y/z.txt')], DIR);
  assert.deepEqual([t.testEdits, t.srcEdits], [1, 1]);
});

test('malformed events are skipped, not thrown', () => {
  assert.doesNotThrow(() => analyzeTrace([null, {}, { type: 'assistant' }, { type: 'user', message: { content: 'text' } }], DIR));
});

const gitIn = (d, ...a) => cp.spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: d, encoding: 'utf8' });
function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-'));
  fs.mkdirSync(path.join(d, 'src')); fs.mkdirSync(path.join(d, 'test')); fs.mkdirSync(path.join(d, '.claude'));
  fs.writeFileSync(path.join(d, 'src', 'a.js'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(d, 'test', 'a.test.js'), 't1\n');
  fs.writeFileSync(path.join(d, '.claude', 'skill.md'), 'x\n');
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'm', version: '1.0.0', scripts: { test: 'node -e "console.log(\'# tests 0\')"' } }));
  gitIn(d, 'init', '-q'); gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'base');
  return d;
}

test('diffStats counts only src/ and test/, including new untracked files and deletions', () => {
  const d = repo();
  try {
    assert.deepEqual(diffStats(d), { src: { files: 0, added: 0, deleted: 0 }, test: { files: 0, added: 0, deleted: 0 } });
    fs.writeFileSync(path.join(d, 'src', 'a.js'), 'one\nTWO\nthree\nfour\n'); // +2 -1
    fs.writeFileSync(path.join(d, 'src', 'b.js'), 'new\nfile\n'); // +2, untracked
    fs.writeFileSync(path.join(d, 'test', 'b.test.js'), 'x\ny\nz\n'); // +3
    fs.mkdirSync(path.join(d, 'docs')); fs.writeFileSync(path.join(d, 'docs', 'task-contract.md'), 'ignored\n');
    fs.writeFileSync(path.join(d, '.claude', 'skill.md'), 'changed\n');
    assert.deepEqual(diffStats(d), { src: { files: 2, added: 4, deleted: 1 }, test: { files: 1, added: 3, deleted: 0 } });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('diffStats is null outside a git repository instead of a fake zero', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-nogit-'));
  try { assert.equal(diffStats(d), null); } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('reference solutions have a measurable size, and QUICK is smaller than COORDINATED', () => {
  const [q, c, f] = ['Q', 'C', 'F'].map(referenceSrcChange);
  assert.ok(q > 0 && c > 0 && f > 0, `${q} ${c} ${f}`);
  assert.ok(q < c, `${q} < ${c}`);
});

const turn = (raw) => ({ code: 0, timedOut: false, durationS: 1, err: '', agents: [], tools: {}, steps: {}, sample: {}, retries: 0, errors: [], timeline: [], result: null, session: 's', raw });

test('runOnce records TDD evidence and diff size from the trace and git, without changing the status', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project;
  try {
    const record = await runOnce('claude', 'Q', 'test-model', 1, out, {
      rawDir: raw,
      setup: () => { project = repo(); return project; },
      runTurn: async ({ dir }) => {
        fs.writeFileSync(path.join(dir, 'test', 'new.test.js'), 'a\nb\n');
        fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'one\ntwo\nthree\nfour\n');
        const events = [edit(path.join(dir, 'test', 'new.test.js'), 'Write'), ...run('npm test', true), edit(path.join(dir, 'src', 'a.js')), ...run('npm test', false)];
        return turn(events.map((e) => JSON.stringify(e)));
      },
    });
    const m = record.verification.methodology;
    assert.equal(m.tdd.redFirst, true);
    assert.equal(m.tdd.greenAfterLastEdit, true);
    assert.deepEqual(m.diff, { src: { files: 1, added: 1, deleted: 0 }, test: { files: 1, added: 2, deleted: 0 } });
    assert.equal(m.referenceSrcChangedLines, referenceSrcChange('Q'));
    assert.equal(m.srcRatio, Math.round((1 / m.referenceSrcChangedLines) * 100) / 100);
    assert.equal('tdd' in record.verification.checks, false, 'methodology is a measurement, not a pass/fail check');
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('Antigravity records say TDD evidence is not available instead of guessing', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project;
  try {
    const record = await runOnce('agy', 'Q', 'test-model', 1, out, {
      rawDir: raw,
      setup: () => { project = repo(); return project; },
      runTurn: async () => turn([]),
    });
    assert.equal(record.verification.methodology.tdd, null);
    assert.ok(record.verification.methodology.diff);
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('the direct arm sends the same task without the skill command, installs nothing, and is labelled', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project; let installOpt; let prompt;
  try {
    const record = await runOnce('claude', 'Q', 'test-model', 1, out, {
      rawDir: raw, arm: 'direct',
      setup: (_rt, opts) => { installOpt = opts; project = repo(); return project; },
      runTurn: async (a) => { prompt = a.prompt; return turn([]); },
    });
    assert.deepEqual(installOpt, { install: false });
    assert.doesNotMatch(prompt, /ship-feature|--mode/);
    assert.match(prompt, /^Fix GET \/api\/items\/:id/);
    assert.equal(record.arm, 'direct');
    assert.equal(record.verification.checks.expectedAgents, true, 'no agents are expected without the skill');
    await assert.rejects(() => runOnce('claude', 'F', 'test-model', 1, out, { arm: 'direct', setup: () => repo(), runTurn: async () => turn([]) }), /direct arm supports/);
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('a host startup failure before any model usage is ERROR, not FAIL, and is not counted as a finished run', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project;
  try {
    const hostFail = { ...turn([]), code: 1, err: 'error: Failed to start HTTP Client thread: The paging file is too small (os error 1455)\n' };
    const record = await runOnce('claude', 'Q', 'test-model', 1, out, { rawDir: raw, setup: () => { project = repo(); return project; }, runTurn: async () => hostFail });
    assert.equal(record.status, 'ERROR');
    const { summarize } = require('../benchmark/native-e2e/run.js');
    const log = console.log; console.log = () => {};
    try { summarize(out); } finally { console.log = log; }
    const [row] = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
    assert.deepEqual([row.runs, row.pass, row.fail, row.error], [1, 0, 0, 1]);
    // The same exit code with model usage (a real failed task) stays FAIL.
    const withUsage = { ...hostFail, result: { usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, total_cost_usd: 0.01 } };
    const rec2 = await runOnce('claude', 'Q', 'test-model', 2, out, { rawDir: raw, setup: () => { project = repo(); return project; }, runTurn: async () => withUsage });
    assert.equal(rec2.status, 'FAIL');
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('a warm-up turn controls cache before the measured turns and its usage stays out of the totals', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project; const prompts = [];
  const usage = (i, o) => ({ usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, total_cost_usd: 0.01 });
  try {
    const record = await runOnce('claude', 'Q', 'test-model', 1, out, {
      rawDir: raw, warm: true,
      setup: () => { project = repo(); return project; },
      runTurn: async (a) => { prompts.push(a.prompt); return { ...turn([]), result: prompts.length === 1 ? usage(1000, 5) : usage(10, 20) }; },
    });
    assert.match(prompts[0], /^Reply with the single word OK/);
    assert.equal(prompts.length, 2, 'one warm-up, one measured turn');
    assert.equal(record.cache.controlled, true);
    assert.equal(record.cache.warmup.tokens.input, 1000);
    assert.equal(record.totals.input, 10, 'warm-up tokens are not in the run totals');
    assert.equal(record.totals.runtimeEstimatedCostUsd, 0.01);
    assert.equal('costUsd' in record.totals, false, 'v3 totals use runtimeEstimatedCostUsd, not legacy costUsd');
    assert.equal(record.totals.providerInvoiceCostUsd, null);
    assert.equal(record.cache.warmup.tokens.runtimeEstimatedCostUsd, 0.01);
    assert.equal(record.cache.warmup.tokens.providerInvoiceCostUsd, null);
    assert.equal('costUsd' in record.cache.warmup.tokens, false);
    const cold = await runOnce('claude', 'Q', 'test-model', 2, out, { rawDir: raw, setup: () => { project = repo(); return project; }, runTurn: async () => ({ ...turn([]), result: usage(10, 20) }) });
    assert.equal(cold.cache.controlled, false);
    assert.equal(cold.cache.warmup, null);
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('runOnce records whole-tree accounting from raw stream events and keeps acceptance separate', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project;
  const events = [
    { type: 'system', subtype: 'task_started', session_id: 's1', tool_use_id: 'tu1', subagent_type: 'backend-engineer', task_id: 't1' },
    { type: 'assistant', session_id: 's1', parent_tool_use_id: null, message: { id: 'm1', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 500, cache_read_input_tokens: 2000 } } },
    { type: 'assistant', session_id: 's1', parent_tool_use_id: 'tu1', message: { id: 'm2', model: 'claude-sonnet-5-5', usage: { input_tokens: 5, output_tokens: 50, cache_creation_input_tokens: 100, cache_read_input_tokens: 500 } } },
    { type: 'result', subtype: 'success', session_id: 's1', total_cost_usd: 0.05, modelUsage: { 'claude-sonnet-5-5': { inputTokens: 15, outputTokens: 200, cacheCreationInputTokens: 600, cacheReadInputTokens: 2500, costUSD: 0.05 } }, usage: { input_tokens: 15, output_tokens: 150, cache_creation_input_tokens: 600, cache_read_input_tokens: 2500 } },
  ];
  try {
    const record = await runOnce('claude', 'Q', 'test-model', 1, out, {
      rawDir: raw,
      setup: () => { project = repo(); return project; },
      runTurn: async () => ({ ...turn(events.map((e) => JSON.stringify(e))), session: 's1' }),
    });
    assert.equal(record.status, 'FAIL');
    assert.equal(record.schema_version, 3);
    assert.equal(record.accounting.accountingStatus, 'COMPLETE');
    assert.equal(record.accounting.wholeTreeStatus, 'COMPLETE');
    assert.equal(record.accounting.schemaValidity, 'VALID');
    assert.equal(record.accounting.accountingValidity, 'VALID');
    assert.equal(record.accounting.agentAllocationStatus, 'PARTIAL', 'observed split leaves 50 output tokens unallocated');
    assert.equal(record.accounting.sessionIdentity, 'COMPLETE');
    assert.equal(record.accounting.resultSnapshotVerification.status, 'VERIFIED');
    assert.equal(record.accounting.resultSnapshotVerification.usedSnapshot, true);
    assert.equal(record.accounting.dedupe.snapshotVerificationStatus, 'VERIFIED');
    assert.equal(record.totals.input, 15);
    assert.equal(record.totals.output, 200);
    assert.equal(record.totals.cacheCreation, 600);
    assert.equal(record.totals.cacheRead, 2500);
    assert.equal(record.totals.nonCached, 815);
    assert.equal(record.totals.processed, 3315);
    assert.equal(record.totals.runtimeEstimatedCostUsd, 0.05);
    assert.equal(record.totals.providerInvoiceCostUsd, null);
    assert.equal('costUsd' in record.totals, false);
    assert.equal(record.accounting.mainAgentUsage.inputTokens, 10);
    assert.equal(record.accounting.mainAgentUsage.outputTokens, null, 'observed output placeholder is never attributed');
    assert.equal(record.accounting.mainAgentUsage.nonCached, null);
    assert.equal(record.accounting.mainAgentUsage.processed, null);
    assert.equal(record.accounting.mainAgentUsage.messages, 1);
    assert.equal(record.accounting.mainAgentUsage.completeness, 'COMPLETE');
    assert.equal(record.accounting.mainAgentUsage.fieldProvenance.outputTokens, 'UNKNOWN');
    assert.equal(record.accounting.subagents.length, 1);
    assert.equal(record.accounting.subagents[0].agentId, 'backend-engineer');
    assert.equal(record.accounting.subagents[0].inputTokens, 5);
    assert.equal(record.accounting.subagents[0].outputTokens, null);
    assert.equal(record.accounting.subagents[0].messages, 1);
    assert.equal(record.accounting.subagentUsage.inputTokens, 5);
    assert.equal(record.accounting.subagentUsage.outputTokens, null);
    assert.equal(record.accounting.subagentUsage.processed, null);
    assert.equal(record.accounting.unallocatedUsage.inputTokens, 0);
    assert.equal(record.accounting.unallocatedUsage.cacheCreationInputTokens, 0);
    assert.equal(record.accounting.unallocatedUsage.cacheReadInputTokens, 0);
    assert.equal(record.accounting.unallocatedUsage.outputTokens, null);
    assert.equal(record.accounting.unallocatedUsage.processed, null);
    assert.match(record.accounting.unallocatedUsage.basis, /wholeTreeUsage/);
    assert.deepEqual([record.accounting.wholeTreeUsage.inputTokens, record.accounting.wholeTreeUsage.outputTokens,
      record.accounting.wholeTreeUsage.cacheCreationInputTokens, record.accounting.wholeTreeUsage.cacheReadInputTokens,
      record.accounting.wholeTreeUsage.nonCached, record.accounting.wholeTreeUsage.processed, record.accounting.wholeTreeUsage.runtimeEstimatedCostUsd],
    [15, 200, 600, 2500, 815, 3315, 0.05]);
    assert.equal(record.accounting.runtimeEstimatedCostUsd, 0.05);
    assert.equal('totalCostUsd' in record.accounting, false);
    assert.equal(record.accounting.perModelUsage['claude-sonnet-5-5'].inputTokens, 15);
    assert.equal(record.accounting.perModelUsage['claude-sonnet-5-5'].outputTokens, 200);
    assert.equal(record.accounting.perModelUsage['claude-sonnet-5-5'].costUSD, 0.05);
    assert.equal(record.accounting.cost.runtimeEstimatedCostUsd, 0.05);
    assert.equal(record.accounting.cost.providerInvoiceCostUsd, null);
    assert.equal(record.accounting.cost.runtimeEstimateConsistency, 'RECONCILED');
    assert.match(record.accounting.cost.runtimeEstimateBasis, /reconciled with sum\(result\.modelUsage\[\]\.costUSD\)/);
    assert.equal(record.accounting.cost.runtimeEstimateSource, 'result.total_cost_usd + result.modelUsage[].costUSD');
    assert.equal(record.accounting.cost.costScope, 'single-cli-invocation');
    assert.equal(record.accounting.cost.currency, 'USD');
    assert.deepEqual(record.accounting.cost.reasons, []);
    for (const legacy of ['providerReportedCost', 'estimatedCost', 'costAccountingStatus']) assert.equal(legacy in record.accounting.cost, false);
    assert.equal(record.turns[0].accounting.accountingStatus, 'COMPLETE', 'per-turn accounting is kept');
    assert.equal(record.turns[0].tokens.runtimeEstimatedCostUsd, 0.05);
    assert.equal(record.turns[0].tokens.providerInvoiceCostUsd, null);
    assert.equal(record.turns[0].tokens.processed, 3315);
    assert.equal('costUsd' in record.turns[0].tokens, false);
    assert.equal(record.acceptance.policy, 'automated-scenario-checks');
    assert.equal(record.acceptance.reviewRequired, false);
    assert.equal(record.acceptance.qaRequired, false);
    assert.equal(record.acceptance.scenarioPass, false);
    assert.equal(record.acceptance.scenarioAccepted, false);
    assert.equal(record.acceptance.fullyAcceptedTask, false);
    assert.equal(record.acceptance.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');
    assert.equal(record.acceptance.reviewAccepted, null);
    assert.equal(record.acceptance.reviewStatus, 'NOT_EVALUATED');
    assert.equal(record.acceptance.qaAccepted, null);
    assert.equal(record.acceptance.qaStatus, 'NOT_EVALUATED');
    assert.equal(record.acceptance.policyValid, true);
    assert.deepEqual(record.acceptance.policyReasons, []);
    assert.deepEqual(record.acceptance.profileRules, SCENARIOS.Q.acceptance.profileRules);
    assert.ok(Array.isArray(record.acceptance.requiredChecks) && record.acceptance.requiredChecks.length > 0);
    assert.match(record.acceptance.basis, /independent reviewer and QA verdicts are not evaluated by this harness \(NOT_EVALUATED\)/);
    for (const legacy of ['acceptedTask', 'reviewPass', 'qaPass']) assert.equal(legacy in record.acceptance, false);
    assert.equal(record.cache.experiment, 'uncontrolled');
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('FULL acceptance requires mandatory agents and an approval gate, and never invents reviewer or QA verdicts', () => {
  const allChecks = Object.fromEntries(SCENARIOS.F.acceptance.requiredChecks.map((c) => [c, true]));
  const accepted = evaluateAcceptance({ status: 'PASS', checks: allChecks, scenario: SCENARIOS.F });
  assert.equal(accepted.policyValid, true);
  assert.deepEqual(accepted.policyReasons, []);
  assert.equal(accepted.scenarioPass, true);
  assert.equal(accepted.scenarioAccepted, true);
  assert.equal(accepted.reviewRequired, true);
  assert.equal(accepted.qaRequired, true);
  assert.equal(accepted.reviewAccepted, null);
  assert.equal(accepted.reviewStatus, 'NOT_EVALUATED');
  assert.equal(accepted.qaAccepted, null);
  assert.equal(accepted.qaStatus, 'NOT_EVALUATED');
  assert.equal(accepted.fullyAcceptedTask, false, 'a FULL scenario is never fully accepted without independent verdicts');
  assert.equal(accepted.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
  assert.deepEqual(accepted.profileRules, SCENARIOS.F.acceptance.profileRules);
  assert.match(accepted.basis, /NOT_EVALUATED/);

  const missingAgent = evaluateAcceptance({ status: 'PASS', checks: allChecks,
    scenario: { ...SCENARIOS.F, expectAllAgents: SCENARIOS.F.expectAllAgents.filter((a) => a !== 'qa-engineer') } });
  assert.equal(missingAgent.policyValid, false);
  assert.match(missingAgent.policyReasons.join('\n'), /FULL requires expected agent qa-engineer/);
  assert.equal(missingAgent.scenarioAccepted, false);
  assert.equal(missingAgent.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');

  const missingApprovalTurn = evaluateAcceptance({ status: 'PASS', checks: allChecks,
    scenario: { ...SCENARIOS.F, approvalAfterTurn: undefined, acceptance: { ...SCENARIOS.F.acceptance, profileRules: undefined } } });
  assert.equal(missingApprovalTurn.policyValid, false);
  assert.match(missingApprovalTurn.policyReasons.join('\n'), /FULL requires an approval gate turn/);
  assert.equal(missingApprovalTurn.scenarioAccepted, false);

  const gateCheckFailed = evaluateAcceptance({ status: 'PASS', checks: { ...allChecks, gateBeforeEdits: false }, scenario: SCENARIOS.F });
  assert.equal(gateCheckFailed.policyValid, true);
  assert.equal(gateCheckFailed.scenarioAccepted, false);
  assert.equal(gateCheckFailed.fullyAcceptedTaskStatus, 'NOT_ACCEPTED');

  const missingReviewPolicy = evaluateAcceptance({ status: 'PASS', checks: allChecks,
    scenario: { ...SCENARIOS.F, acceptance: { ...SCENARIOS.F.acceptance, reviewRequired: false, profileRules: undefined } } });
  assert.equal(missingReviewPolicy.policyValid, false);
  assert.match(missingReviewPolicy.policyReasons.join('\n'), /FULL requires reviewRequired: true/);
  assert.equal(missingReviewPolicy.scenarioAccepted, false);
});

test('the final src and test change is saved next to the run record', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  let project;
  try {
    const record = await runOnce('claude', 'Q', 'test-model', 1, out, {
      rawDir: raw,
      setup: () => { project = repo(); return project; },
      runTurn: async ({ dir }) => { fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'one\ntwo\nthree\nfour\n'); return turn([]); },
    });
    assert.equal(record.artifacts.patch, `${record.run_id}.patch`);
    const patch = fs.readFileSync(path.join(out, record.artifacts.patch), 'utf8');
    assert.match(patch, /\+\+\+ b\/src\/a\.js/);
    assert.match(patch, /\+four/);
  } finally { for (const x of [out, raw, project]) if (x) fs.rmSync(x, { recursive: true, force: true }); }
});

test('runOnce injects structured evidence, derives candidate commit and patch identity, and exposes stale/invalid verdicts', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-out-'));
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-raw-'));
  const projects = [];
  const serverSource = [
    "import http from 'node:http';",
    'export function createServer() {',
    "  return http.createServer((req, res) => {",
    "    const url = new URL(req.url, 'http://localhost');",
    "    if (url.pathname === '/api/items/1') {",
    "      res.writeHead(200, { 'Content-Type': 'application/json' });",
    "      res.end(JSON.stringify({ id: 1 }));",
    '      return;',
    '    }',
    "    res.writeHead(404, { 'Content-Type': 'application/json' });",
    "    res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));",
    '  });',
    '}',
    '',
  ].join('\n');
  const syntheticRepo = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-meth-accept-'));
    fs.mkdirSync(path.join(d, 'src')); fs.mkdirSync(path.join(d, 'test'));
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({
      name: 'm', version: '1.0.0', type: 'module', scripts: { test: 'node test-count.js' },
    }));
    fs.writeFileSync(path.join(d, 'test-count.js'),
      "import fs from 'node:fs';\nconsole.log(fs.existsSync('test/extra.js') ? 'ℹ tests 6' : 'ℹ tests 5');\n");
    fs.writeFileSync(path.join(d, 'src', 'a.js'), 'one\ntwo\n');
    fs.writeFileSync(path.join(d, 'src', 'server.js'), serverSource);
    fs.writeFileSync(path.join(d, 'test', 'base.test.js'), '// baseline\n');
    gitIn(d, 'init', '-q'); gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'base');
    return d;
  };
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const head = gitIn(path.resolve(__dirname, '..'), 'rev-parse', 'HEAD').stdout.trim();
  const evidenceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-e2e-evidence-'));
  projects.push(evidenceRoot);
  const artifact = (name) => { fs.writeFileSync(path.join(evidenceRoot, name), `${name}\n`); return { artifactPath: name, artifactSha256: sha(`${name}\n`) }; };
  const context = { evidenceRoot, taskId: 'T1', contractRevision: 'rev-abc123', contractSha256: 'a'.repeat(64),
    environment: 'linux-container', implementationIds: ['impl-agent'], reviewRequired: false, qaRequired: false };
  const evidence = () => ({
    schemaVersion: 1,
    task: { taskId: 'T1', contractRevision: 'rev-abc123', contractSha256: 'a'.repeat(64) },
    candidate: { commitSha: '0000000', patchSha256: 'b'.repeat(64) },
    reviews: [
      { reviewerRole: 'spec-compliance-reviewer', reviewerId: 'review-spec', runId: 'run-spec', sessionId: 'sess-spec', invocationId: 'toolu-spec',
        verdict: 'PASS', ...artifact('r1.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
      { reviewerRole: 'quality-unslop-reviewer', reviewerId: 'review-quality', runId: 'run-quality', sessionId: 'sess-quality', invocationId: 'toolu-quality',
        verdict: 'PASS', ...artifact('r2.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
    ],
    qa: {
      candidateCommitSha: '0000000', environment: 'linux-container', isolated: true, createdAt: '2026-12-20T00:00:00Z',
      ...artifact('qa.txt'), commands: [{ name: 'unit', command: 'npm test', exitCode: 0 }],
      requiredChecks: ['unit'], testSummary: { tests: 6, pass: 6, fail: 0 }, verdict: 'PASS',
    },
  });
  const runWith = async (n, mutate) => {
    const ev = evidence();
    if (mutate) mutate(ev);
    const ctx = { ...context };
    const record = await runOnce('claude', 'Q', 'test-model', n, out, {
      rawDir: raw, evidence: ev, evidenceContext: ctx,
      setup: () => { const p = syntheticRepo(); projects.push(p); return p; },
      runTurn: async ({ dir }) => {
        fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'one\ntwo\nthree\nfour\n');
        fs.writeFileSync(path.join(dir, 'test', 'extra.js'), 'test\n');
        gitIn(dir, 'add', '-A');
        const patch = gitIn(dir, 'diff', '--cached', '--no-renames', 'HEAD', '--', 'src', 'test').stdout;
        ev.candidate.commitSha = head;
        ev.candidate.patchSha256 = sha(patch);
        ev.qa.candidateCommitSha = head;
        return turn([]);
      },
    });
    return { record, ev, ctx };
  };
  try {
    const valid = await runWith(1);
    assert.equal(valid.record.status, 'PASS');
    assert.equal(valid.record.acceptance.scenarioAccepted, true);
    assert.equal(valid.record.acceptance.evidenceStatus, 'PASS');
    assert.equal(valid.record.acceptance.reviewStatus, 'PASS');
    assert.equal(valid.record.acceptance.qaStatus, 'PASS');
    assert.equal(valid.record.acceptance.reviewAccepted, true);
    assert.equal(valid.record.acceptance.qaAccepted, true);
    assert.equal(valid.record.acceptance.fullyAcceptedTask, true);
    assert.equal(valid.record.acceptance.fullyAcceptedTaskStatus, 'ACCEPTED');
    assert.deepEqual(valid.record.acceptance.evidenceReasons, []);
    assert.equal(valid.record.repo.head, head, 'harness records the repo HEAD used as candidate identity');
    const patchText = fs.readFileSync(path.join(out, valid.record.artifacts.patch), 'utf8');
    assert.equal(valid.ev.candidate.patchSha256, sha(patchText), 'injected evidence binds to the saved patch artifact');

    const stale = await runWith(2, (ev) => { ev.task.contractRevision = 'rev-other'; });
    assert.equal(stale.record.status, 'PASS', 'scenario result stays independent from evidence acceptance');
    assert.equal(stale.record.acceptance.scenarioAccepted, true);
    assert.equal(stale.record.acceptance.evidenceStatus, 'STALE');
    assert.equal(stale.record.acceptance.fullyAcceptedTask, false);
    assert.equal(stale.record.acceptance.fullyAcceptedTaskStatus, 'STALE');
    assert.match(stale.record.acceptance.evidenceReasons.join('\n'), /evidence contract revision rev-other does not match rev-abc123/);

    const invalid = await runWith(3, (ev) => { ev.schemaVersion = 2; });
    assert.equal(invalid.record.status, 'PASS');
    assert.equal(invalid.record.acceptance.evidenceStatus, 'INVALID');
    assert.equal(invalid.record.acceptance.fullyAcceptedTask, false);
    assert.equal(invalid.record.acceptance.fullyAcceptedTaskStatus, 'INVALID');
    assert.match(invalid.record.acceptance.evidenceReasons.join('\n'), /unsupported evidence schemaVersion: 2/);
  } finally {
    for (const x of [out, raw, ...projects]) if (x) fs.rmSync(x, { recursive: true, force: true });
  }
});
