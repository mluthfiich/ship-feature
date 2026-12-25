#!/usr/bin/env node
// Native E2E / profile benchmark runner. One run = one scenario in a disposable git copy of ./fixture.
//   node benchmark/native-e2e/run.js run --runtime claude|agy --scenario Q|C|F --model <id> [--runs 1] [--out dir]
//        [--permissions limited|bypass] [--claude-bin <path>]
//   --permissions limited (default): Claude runs in acceptEdits mode with a short allowlist of tools and shell commands.
//   --permissions bypass: permission checks off (the original runner behaviour); use only in a throwaway directory you accept that for.
//   Results under the two modes are not comparable: a denied command changes what the agents can do.
//   node benchmark/native-e2e/run.js summarize <dir>
// Pass/fail is decided by independent HTTP probes and `npm test` on the result, never by the agent's own claims.
// The agent CLI runs with permission checks off, inside a throwaway directory only.
'use strict';
const cp = require('node:child_process'); const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url'); const { isDeepStrictEqual } = require('node:util');

const ROOT = path.resolve(__dirname, '../..');
const FIXTURE = path.join(__dirname, 'fixture');
const SCENARIOS = require('./scenarios.json');
const MAX_BUDGET_USD = '6'; // Claude Code safety cap per turn; FULL measured $2.31 historically.

const argv = process.argv.slice(2);
const cmd = argv[0] && !argv[0].startsWith('--') ? argv.shift() : 'run';
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PERMISSIONS = opt('permissions', 'limited');
const CLAUDE_BIN = opt('claude-bin', process.env.SHIP_FEATURE_CLAUDE_BIN || 'claude');
// Least privilege for a headless run that cannot answer a prompt: edits inside the fixture, read tools, sub-agents, and the
// build/test/git/node commands the workflow needs. Anything else is denied and counted in permissionDenials.
const LIMITED_TOOLS = ['Read', 'Grep', 'Glob', 'Agent', 'Edit', 'Write',
  'Bash(git *)', 'Bash(npm *)', 'Bash(node *)', 'Bash(ls *)', 'Bash(cat *)', 'Bash(mkdir *)', 'Bash(cp *)', 'Bash(echo *)', 'Bash(date *)', 'Bash(curl *)', 'Bash(sha256sum *)',
  'PowerShell(git *)', 'PowerShell(npm *)', 'PowerShell(node *)', 'PowerShell(Get-FileHash *)', 'PowerShell(Copy-Item *)', 'PowerShell(New-Item *)', 'PowerShell(Get-ChildItem *)', 'PowerShell(Get-Content *)', 'PowerShell(Get-Date *)'];
if (!['limited', 'bypass'].includes(PERMISSIONS)) { console.error(`--permissions must be limited or bypass, got ${PERMISSIONS}`); process.exit(2); }
const sh = (c, a, cwd, o = {}) => cp.spawnSync(c, a, { cwd, encoding: 'utf8', ...o });
// npm is a .cmd file on Windows and cannot be spawned without a shell; a single command string avoids passing args to a shell.
const npm = (args, cwd, o = {}) => (process.platform === 'win32' ? cp.spawnSync(`npm ${args.join(' ')}`, { cwd, encoding: 'utf8', shell: true, ...o }) : sh('npm', args, cwd, o));
const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const p95 = (v) => (v.length >= 20 ? [...v].sort((a, b) => a - b)[Math.ceil(v.length * 0.95) - 1] : null); // shortcut: p95 only with n>=20, smaller samples are not meaningful

function testCounts(dir) {
  const r = npm(['test'], dir, { timeout: 120000 });
  const g = (k) => Number((new RegExp(`(?:ℹ|#) ${k} (\\d+)`).exec(r.stdout) || [])[1] || 0);
  return { exit: r.status, tests: g('tests'), pass: g('pass'), fail: g('fail') };
}

const HOST_ERROR = /os error \d+|paging file|ENOMEM|EMFILE|failed to start/i;

function setup(runtime, { install = true } = {}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'sf-e2e-')); // resolved: a Windows 8.3 short path (C:\Users\ABC~1) makes the agent treat the project as outside its working directory
  fs.cpSync(FIXTURE, dir, { recursive: true });
  fs.renameSync(path.join(dir, 'test/app.test.js.txt'), path.join(dir, 'test/app.test.js'));
  sh('git', ['init', '-q'], dir);
  const g = (...a) => sh('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', ...a], dir);
  g('add', '-A'); g('commit', '-qm', 'fixture');
  if (install) {
    const inst = sh('node', [path.join(ROOT, 'scripts/install.js'), runtime === 'claude' ? '--claude' : '--antigravity', '--force'], dir);
    if (inst.status !== 0) throw new Error(`install failed: ${inst.stderr}`);
  }
  g('add', '-A'); g('commit', '-qm', 'install');
  return dir;
}

// Which tool a permission error names; a sub-agent's denial reaches only its tool_result, not the final result.
function deniedTool(text) {
  const m = /Permission to use (\S+) has been denied/.exec(text) || /requested permissions to use (\S+), but you haven't granted it/i.exec(text);
  return m ? m[1] : null;
}

// Pure so the permission flags can be tested without starting an agent.
function claudeArgs({ prompt, model, resume = null, permissions = PERMISSIONS }) {
  return ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--setting-sources', 'project',
    ...(permissions === 'bypass' ? ['--dangerously-skip-permissions'] : ['--permission-mode', 'acceptEdits', '--allowedTools', ...LIMITED_TOOLS]),
    '--max-budget-usd', MAX_BUDGET_USD, ...(resume ? ['--resume', resume] : [])];
}

function runTurn({ runtime, model, prompt, dir, timeoutS, resume, log }) {
  const args = runtime === 'claude'
    ? claudeArgs({ prompt, model, resume })
    : ['--model', model, '--output-format', 'stream-json', '--print-timeout', `${timeoutS}s`, '--dangerously-skip-permissions',
       ...(resume ? ['--conversation', resume] : []), '-p', prompt];
  const st = { agents: [], tools: {}, steps: {}, sample: {}, retries: 0, denials: [], errors: [], timeline: [], result: null, session: resume || null, raw: [] };
  const t0 = Date.now();
  const stamp = () => Math.round((Date.now() - t0) / 100) / 10;
  const note = (kind, name) => { st.timeline.push({ t: stamp(), kind, name }); log(`[+${stamp()}s] ${kind} ${name}`); };
  const ingest = (e) => {
    if (runtime === 'claude') {
      if (e.session_id) st.session = e.session_id;
      if (e.type === 'assistant') for (const b of e.message?.content || []) if (b.type === 'tool_use') {
        st.tools[b.name] = (st.tools[b.name] || 0) + 1;
        if (b.name === 'Task' || b.name === 'Agent') { st.agents.push(b.input?.subagent_type || b.input?.description || '?'); note('agent', st.agents.at(-1)); }
      }
      if (e.type === 'user') for (const b of e.message?.content || []) if (b.type === 'tool_result' && b.is_error) {
        const t = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join(' ');
        const tool = deniedTool(t);
        if (tool) st.denials.push(tool);
      }
      if (e.type === 'system' && /retry/i.test(e.subtype || '')) st.retries += 1;
      if (e.type === 'result') st.result = e;
    } else {
      if (e.event === 'init') st.session = e.init?.conversation_id || st.session;
      if (e.event === 'step_update' && e.step_update?.state === 'DONE') {
        const s = e.step_update; st.steps[s.step_type] = (st.steps[s.step_type] || 0) + 1;
        st.sample[s.step_type] = st.sample[s.step_type] || JSON.stringify(s).slice(0, 400); // kept so unknown step shapes stay inspectable
        if (s.step_type === 'tool' && s.tool_name) st.tools[s.tool_name] = (st.tools[s.tool_name] || 0) + 1;
        if (s.step_type === 'subagent') for (const a of s.subagent_info?.subagents || [{}]) { st.agents.push(a.type_name || '?'); note('agent', st.agents.at(-1)); }
      }
      if (e.event === 'error') st.errors.push(JSON.stringify(e).slice(0, 300));
      if (e.event === 'result') { st.result = e.result; st.session = e.result?.conversation_id || st.session; }
    }
  };
  return new Promise((resolve) => {
    const child = cp.spawn(runtime === 'claude' ? CLAUDE_BIN : 'agy', args, { cwd: dir, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = ''; let err = ''; let timedOut = false;
    const kill = (sig) => {
      if (process.platform === 'win32') { sh('taskkill', ['/PID', String(child.pid), '/T', '/F']); return; } // no process groups on Windows: kill the tree
      try { process.kill(-child.pid, sig); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => { timedOut = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 5000); }, (timeoutS + 30) * 1000);
    child.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); st.raw.push(line); try { ingest(JSON.parse(line)); } catch { /* non-JSON line */ } }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: null, timedOut, durationS: (Date.now() - t0) / 1000, err: `spawn failed: ${e.message}`, ...st }); }); // ENOENT etc.: report it, never crash the campaign
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, timedOut, durationS: (Date.now() - t0) / 1000, err: err.slice(-800), ...st }); });
  });
}

// Usage as the runtime reported it. A missing usage object stays null; it is never turned into 0.
// Claude Code: input_tokens excludes cache reads and cache creation (Anthropic usage semantics), so the four fields are disjoint and add up.
// A CLI invocation can emit several result events (background subagent notifications), and `usage` on a result event covers only that event's own calls
// (its cache_creation_input_tokens also counts only the 1h bucket), so it undercounts runs with subagents. `modelUsage` is the CLI's per-model aggregate for
// the invocation and reconciles with total_cost_usd. It is preferred and every model is summed (including small auxiliary calls), so tokens match the recorded
// cost; `usage` is the fallback when modelUsage is absent.
// Antigravity: whether cache_read_tokens is inside input_tokens is UNVERIFIED (one multi-step run reports cacheRead > input, which cannot hold if it were
// inside; the single-step reviewer runs cannot tell), and whether thinking_tokens is inside output_tokens is unverified. Only raw fields are kept: nonCached and processed are null.
// Costs are the runtime CLI's client-side estimates from its bundled price table, not provider invoices: providerInvoiceCostUsd is always null.
function tokens(runtime, r) {
  if (!r || typeof r !== 'object') return null;
  const n = (x) => (Number.isInteger(x) && x >= 0 ? x : null);
  const money = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  if (runtime === 'claude') {
    const models = r.modelUsage && typeof r.modelUsage === 'object' ? Object.values(r.modelUsage).filter((m) => m && typeof m === 'object') : [];
    let t; let source;
    if (models.length) {
      const agg = (k) => { const v = models.map((m) => n(m[k])); return v.every((x) => x !== null) ? v.reduce((a, b) => a + b, 0) : null; };
      t = { input: agg('inputTokens'), output: agg('outputTokens'), cacheCreation: agg('cacheCreationInputTokens'), cacheRead: agg('cacheReadInputTokens') };
      source = 'result.modelUsage[model] summed across all models';
    } else if (r.usage && typeof r.usage === 'object') {
      const u = r.usage;
      t = { input: n(u.input_tokens), output: n(u.output_tokens), cacheCreation: n(u.cache_creation_input_tokens), cacheRead: n(u.cache_read_input_tokens) };
      source = 'result.usage';
    } else return null;
    const all = Object.values(t).every((v) => v !== null);
    const nonCached = all ? t.input + t.output + t.cacheCreation : null;
    const processed = all ? t.input + t.output + t.cacheCreation + t.cacheRead : null;
    const cost = money(r.total_cost_usd);
    const field = (v) => (v !== null ? 'COMPLETE' : 'UNKNOWN');
    return {
      ...t, nonCached, processed,
      runtimeEstimatedCostUsd: cost,
      providerInvoiceCostUsd: null,
      costScope: 'single-cli-invocation',
      costSource: cost !== null ? 'result.total_cost_usd' : null,
      currency: 'USD',
      fieldProvenance: {
        source,
        inputTokens: field(t.input), outputTokens: field(t.output),
        cacheCreationInputTokens: field(t.cacheCreation), cacheReadInputTokens: field(t.cacheRead),
        nonCached: field(nonCached), processed: field(processed),
      },
    };
  }
  const u = r.usage;
  if (!u || typeof u !== 'object') return null;
  return {
    input: n(u.input_tokens), output: n(u.output_tokens), thinking: n(u.thinking_tokens), cacheRead: n(u.cache_read_tokens),
    nonCached: null, processed: null,
    runtimeEstimatedCostUsd: null, providerInvoiceCostUsd: null, costScope: null, costSource: null, currency: 'USD',
    accounting: 'UNVERIFIED',
    fieldProvenance: {
      inputTokens: n(u.input_tokens) !== null ? 'COMPLETE' : 'UNKNOWN', outputTokens: n(u.output_tokens) !== null ? 'COMPLETE' : 'UNKNOWN',
      thinkingTokens: n(u.thinking_tokens) !== null ? 'COMPLETE' : 'UNKNOWN', cacheReadInputTokens: n(u.cache_read_tokens) !== null ? 'COMPLETE' : 'UNKNOWN',
      nonCached: 'UNKNOWN', processed: 'UNKNOWN',
    },
  };
}

// ---- Whole-tree accounting, cost contract and acceptance ------------------------------------------------
// Contract: mainAgentUsage and subagentUsage are observed from deduped assistant.message.usage events; wholeTreeUsage,
// perModelUsage and runtime-estimated cost come from the result event's cumulative modelUsage/total_cost_usd aggregate. The
// observed split is compared with the aggregate instead of being added to it. Missing/unverifiable values stay null.
// Claude Code documents assistant.message.usage.output_tokens as a placeholder at message_start, so observed blocks never
// claim output (or totals derived from it); whole-tree output comes from the result.modelUsage aggregate.
const USAGE_FIELDS = ['inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens'];
const OBSERVED_FIELDS = ['inputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens'];
const OBSERVED_OUTPUT_REASON = 'assistant.message.usage.output_tokens is a placeholder at message_start and is never attributed per agent; whole-tree output comes from result.modelUsage';
const OBSERVED_DERIVED_REASON = 'nonCached/processed need observed output_tokens, which is UNKNOWN per agent; wholeTreeUsage carries derived totals';
const usageNull = () => ({ inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, nonCached: null, processed: null });
const observedNull = () => ({ inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, nonCached: null, processed: null });
const wholeUsageFromParts = ({ inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens }) => {
  const all = [inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens].every((v) => v !== null);
  return { inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens,
    nonCached: all ? inputTokens + outputTokens + cacheCreationInputTokens : null,
    processed: all ? inputTokens + outputTokens + cacheCreationInputTokens + cacheReadInputTokens : null };
};
const observedUsageFromParts = ({ inputTokens, cacheCreationInputTokens, cacheReadInputTokens }) => ({
  inputTokens: inputTokens ?? null, outputTokens: null, cacheCreationInputTokens: cacheCreationInputTokens ?? null,
  cacheReadInputTokens: cacheReadInputTokens ?? null, nonCached: null, processed: null,
});
const wholeFieldProvenance = (u) => ({
  inputTokens: u?.inputTokens !== null && u?.inputTokens !== undefined ? 'COMPLETE' : 'UNKNOWN',
  outputTokens: u?.outputTokens !== null && u?.outputTokens !== undefined ? 'COMPLETE' : 'UNKNOWN',
  cacheCreationInputTokens: u?.cacheCreationInputTokens !== null && u?.cacheCreationInputTokens !== undefined ? 'COMPLETE' : 'UNKNOWN',
  cacheReadInputTokens: u?.cacheReadInputTokens !== null && u?.cacheReadInputTokens !== undefined ? 'COMPLETE' : 'UNKNOWN',
  nonCached: u?.nonCached !== null && u?.nonCached !== undefined ? 'COMPLETE' : 'UNKNOWN',
  processed: u?.processed !== null && u?.processed !== undefined ? 'COMPLETE' : 'UNKNOWN',
  source: 'result.modelUsage[model] aggregate',
});
const observedFieldProvenance = (statuses = {}) => ({
  inputTokens: statuses.inputTokens || 'NONE',
  cacheCreationInputTokens: statuses.cacheCreationInputTokens || 'NONE',
  cacheReadInputTokens: statuses.cacheReadInputTokens || 'NONE',
  outputTokens: 'UNKNOWN',
  nonCached: 'UNKNOWN',
  processed: 'UNKNOWN',
  outputTokensReason: OBSERVED_OUTPUT_REASON,
  nonCachedReason: OBSERVED_DERIVED_REASON,
  processedReason: OBSERVED_DERIVED_REASON,
});
const costUnknown = (over = {}) => ({ runtimeEstimatedCostUsd: null, providerInvoiceCostUsd: null, runtimeEstimateConsistency: 'NONE',
  runtimeEstimateBasis: null, runtimeEstimateSource: null, costScope: null, currency: 'USD', reasons: [], ...over });
const emptyAccounting = (runtime = 'claude') => {
  const unknown = runtime === 'claude' ? 'NONE' : 'UNKNOWN';
  const obsNull = { ...observedNull(), fieldProvenance: observedFieldProvenance() };
  const wtNull = { ...usageNull(), runtimeEstimatedCostUsd: null, fieldProvenance: wholeFieldProvenance(null) };
  return {
    scope: 'whole-tree', runtime, turnCount: null, sessionId: null, sessionIds: [], sessionIdentity: runtime === 'claude' ? 'MISSING' : 'UNKNOWN',
    accountingStatus: unknown, wholeTreeStatus: unknown, agentAllocationStatus: unknown, schemaValidity: unknown,
    accountingValidity: unknown, aggregationCompleteness: unknown,
    provenance: { tokens: null, split: null, cost: null },
    mainAgentUsage: { ...obsNull, messages: 0, model: null, completeness: 'NONE' },
    mainAgent: { agentId: 'main', model: null, messages: 0, completeness: 'NONE', provenance: null, ...obsNull },
    subagents: [], subagentUsage: obsNull,
    wholeTreeUsage: wtNull, runtimeEstimatedCostUsd: null,
    perModelUsage: null, unallocatedUsage: { ...obsNull, basis: null },
    cost: costUnknown({ runtimeEstimateConsistency: 'NONE', reasons: runtime === 'claude' ? [] : ['Antigravity cost accounting is UNVERIFIED'] }),
    resultSnapshotVerification: { status: 'NONE', snapshotCount: 0, completeFields: false, sameSession: false, noDisappearingModels: false, monotonicTokens: false, monotonicCost: false, usedSnapshot: false, reasons: [] },
    dedupe: { snapshotVerificationStatus: 'NONE' }, reasons: [],
  };
};

function agyAccounting() {
  const a = emptyAccounting('agy');
  a.provenance = { tokens: 'antigravity raw usage (cache-read and thinking semantics UNVERIFIED)', split: null, cost: null };
  a.cost = costUnknown({ runtimeEstimateConsistency: 'NONE', costScope: null, reasons: ['Antigravity cache/thinking semantics and whole-tree cost accounting are UNVERIFIED'] });
  a.reasons.push('Antigravity telemetry is UNVERIFIED: no verified whole-tree token aggregate or cost');
  return a;
}

function claudeAccounting(events, { sessionId = null } = {}) {
  const acct = emptyAccounting('claude');
  const evs = Array.isArray(events) ? events : [];
  const dedupe = { assistantEvents: 0, uniqueAssistantMessages: 0, duplicateAssistantEvents: 0, assistantOutputPlaceholders: 0, unidentifiedAssistantEvents: 0, assistantUsageGaps: 0, assistantConflicts: 0, outOfScopeAssistantEvents: 0, untaggedAssistantEvents: 0, resultEvents: 0, aggregateResultEvents: 0, duplicateResultSnapshots: 0, conflictingResultSnapshots: 0, distinctResultSnapshots: 0, taskStartedSubagents: 0 };
  acct.dedupe = dedupe;
  const reasons = acct.reasons;
  const addReason = (m) => { if (m && reasons.length < 60 && !reasons.includes(m)) reasons.push(m); };
  if (!evs.length) { acct.resultSnapshotVerification.status = 'NONE'; return acct; }

  const isCount = (x) => Number.isInteger(x) && x >= 0;
  const isMoney = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  const sessionIds = new Set();
  const assistantEvents = []; const resultEvents = []; const taskStarted = new Map();
  for (const e of evs) {
    if (!e || typeof e !== 'object') continue;
    if (typeof e.session_id === 'string' && e.session_id) sessionIds.add(e.session_id);
    if (e.type === 'assistant') assistantEvents.push(e);
    else if (e.type === 'result') resultEvents.push(e);
    else if (e.type === 'system' && e.subtype === 'task_started' && typeof e.subagent_type === 'string' && e.subagent_type) {
      if (!taskStarted.has(e.tool_use_id)) taskStarted.set(e.tool_use_id, { toolUseId: e.tool_use_id || null, subagentType: e.subagent_type, taskId: e.task_id || null, description: e.description || null });
    }
  }
  dedupe.taskStartedSubagents = taskStarted.size;
  const expectedSession = sessionId || resultEvents.map((e) => e.session_id).find(Boolean) || [...sessionIds][0] || null;
  acct.sessionId = expectedSession;
  acct.sessionIds = [...sessionIds].sort();
  const untagged = sessionIds.size > 0 && assistantEvents.some((e) => !e.session_id);
  acct.sessionIdentity = expectedSession && sessionIds.has(expectedSession) && !untagged ? 'COMPLETE' : 'PARTIAL';
  if (!expectedSession) { acct.sessionIdentity = 'MISSING'; addReason('session identity missing: no session_id on events or turn'); }
  else if (!sessionIds.has(expectedSession)) addReason('events carry no session_id matching the runner session; session scope relies on the runner only');
  else if (untagged) addReason(`session identity gap: ${assistantEvents.filter((e) => !e.session_id).length} assistant events carry no session_id while others do`);
  const sessionMismatch = sessionIds.size > 1 || (expectedSession && sessionIds.size === 1 && !sessionIds.has(expectedSession));
  if (sessionMismatch) addReason(`session mismatch: events span ${sessionIds.size} session(s) (${[...sessionIds].sort().join(', ')}); the aggregate is not proven to be one scope`);

  // Observed split from deduped assistant messages, keyed by session + agent + message id. Only input/cache fields
  // are observed: assistant message output_tokens is a message_start placeholder, so output is never attributed.
  const groups = new Map();
  const addToGroup = (agentKey, parent, usage, model) => {
    let g = groups.get(agentKey);
    if (!g) { g = { agentKey, parentToolUseId: parent, messages: 0, missingUsage: 0, models: new Set(), inputTokens: [], cacheCreationInputTokens: [], cacheReadInputTokens: [] }; groups.set(agentKey, g); }
    g.messages += 1;
    if (model) g.models.add(model);
    let missing = false;
    for (const k of OBSERVED_FIELDS) { if (usage[k] === null) missing = true; g[k].push(usage[k]); }
    if (missing) g.missingUsage += 1;
  };
  const seen = new Map();
  let unidentified = 0;
  const observedSig = (u) => JSON.stringify(OBSERVED_FIELDS.map((k) => u[k]));
  for (const e of assistantEvents) {
    dedupe.assistantEvents += 1;
    if (e.session_id && expectedSession && e.session_id !== expectedSession) { dedupe.outOfScopeAssistantEvents += 1; continue; }
    if (!e.session_id && sessionIds.size) dedupe.untaggedAssistantEvents += 1;
    const msg = e.message && typeof e.message === 'object' ? e.message : {};
    const id = typeof msg.id === 'string' && msg.id ? msg.id : null;
    const parent = typeof e.parent_tool_use_id === 'string' && e.parent_tool_use_id ? e.parent_tool_use_id : null;
    const agentKey = parent ? `subagent:${parent}` : 'main';
    const u = msg.usage && typeof msg.usage === 'object' ? msg.usage : null;
    const usage = { inputTokens: u && isCount(u.input_tokens) ? u.input_tokens : null,
      cacheCreationInputTokens: u && isCount(u.cache_creation_input_tokens) ? u.cache_creation_input_tokens : null,
      cacheReadInputTokens: u && isCount(u.cache_read_input_tokens) ? u.cache_read_input_tokens : null,
      outputPlaceholder: u && isCount(u.output_tokens) ? u.output_tokens : null };
    const model = typeof msg.model === 'string' ? msg.model : null;
    if (!id) { unidentified += 1; addToGroup(agentKey, parent, usage, model); continue; }
    const key = `${e.session_id || ''}\u0000${agentKey}\u0000${id}`;
    if (seen.has(key)) {
      const prev = seen.get(key);
      if (observedSig(prev.usage) === observedSig(usage)) {
        dedupe.duplicateAssistantEvents += 1;
        if (prev.usage.outputPlaceholder !== usage.outputPlaceholder) dedupe.assistantOutputPlaceholders += 1;
        continue;
      }
      dedupe.assistantConflicts += 1;
      addReason(`assistant message conflict: ${id} appears with different observed input/cache usage within ${agentKey}`);
      continue;
    }
    seen.set(key, { usage });
    addToGroup(agentKey, parent, usage, model);
  }
  dedupe.unidentifiedAssistantEvents = unidentified;
  if (unidentified) addReason(`unidentified assistant events without message.id: ${unidentified}; duplicates cannot be detected`);
  if (dedupe.outOfScopeAssistantEvents) addReason(`${dedupe.outOfScopeAssistantEvents} assistant events from another session were excluded from the observed split`);
  const sumList = (arr) => (arr.length && arr.every((v) => v !== null) ? arr.reduce((a, b) => a + b, 0) : null);
  const statusOf = (arr) => {
    if (!arr || !arr.length) return 'NONE';
    const valid = arr.filter((v) => v !== null).length;
    return valid === arr.length ? 'COMPLETE' : valid > 0 ? 'PARTIAL' : 'NONE';
  };
  const summarizeGroup = (g) => {
    if (!g || !g.messages) {
      return { ...observedNull(), messages: 0, model: null, completeness: 'NONE', fieldProvenance: observedFieldProvenance() };
    }
    const statuses = {};
    const parts = {};
    for (const k of OBSERVED_FIELDS) { statuses[k] = statusOf(g[k]); parts[k] = sumList(g[k]); }
    const complete = OBSERVED_FIELDS.every((k) => statuses[k] === 'COMPLETE');
    return {
      ...observedUsageFromParts(parts), messages: g.messages, model: [...g.models].sort().join(', ') || null,
      completeness: complete ? 'COMPLETE' : 'PARTIAL',
      fieldProvenance: observedFieldProvenance(statuses),
    };
  };
  const mainG = groups.get('main') || null;
  const mainSummary = summarizeGroup(mainG);
  if (mainG?.missingUsage) { dedupe.assistantUsageGaps += mainG.missingUsage; addReason(`assistant messages missing input/cache usage fields: ${mainG.missingUsage} in main`); }
  acct.mainAgentUsage = { ...mainSummary };
  acct.mainAgent = { agentId: 'main', ...mainSummary, provenance: 'assistant.message.usage input/cache fields only (observed, deduped by session + message.id; output placeholder ignored)', fieldProvenance: mainSummary.fieldProvenance };
  dedupe.uniqueAssistantMessages += mainSummary.messages;

  const subagents = []; const usedParents = new Set();
  for (const [toolUseId, info] of taskStarted) {
    const g = groups.get(`subagent:${toolUseId}`) || null;
    const s = summarizeGroup(g);
    if (g?.missingUsage) dedupe.assistantUsageGaps += g.missingUsage;
    subagents.push({ agentId: info.subagentType || 'subagent', subagentType: info.subagentType || null, taskId: info.taskId, toolUseId, description: info.description,
      ...s, observed: Boolean(g), provenance: 'assistant.message.usage input/cache fields only (observed, deduped by session + parent_tool_use_id + message.id; output placeholder ignored)' });
    usedParents.add(toolUseId);
    dedupe.uniqueAssistantMessages += s.messages;
    if (!g) addReason(`declared subagent ${info.subagentType} (task ${info.taskId || '?'}) has no assistant usage events`);
  }
  for (const [agentKey, g] of groups) {
    if (!agentKey.startsWith('subagent:')) continue;
    const toolUseId = g.parentToolUseId;
    if (usedParents.has(toolUseId)) continue;
    const s = summarizeGroup(g);
    if (g.missingUsage) dedupe.assistantUsageGaps += g.missingUsage;
    subagents.push({ agentId: 'unknown-subagent', subagentType: null, taskId: null, toolUseId, description: null, ...s, observed: true, provenance: 'assistant.message.usage input/cache fields only (observed; no task_started mapping; output placeholder ignored)' });
    dedupe.uniqueAssistantMessages += s.messages;
    addReason(`subagent usage group ${toolUseId || '?'} has no task_started mapping; agent type unknown`);
  }
  acct.subagents = subagents;
  if (subagents.length) {
    const subParts = {};
    const subStatuses = {};
    for (const k of OBSERVED_FIELDS) {
      const vs = subagents.map((s) => s[k]);
      subParts[k] = vs.every((v) => v !== null) ? vs.reduce((a, b) => a + b, 0) : null;
      const valid = vs.filter((v) => v !== null).length;
      subStatuses[k] = valid === vs.length ? 'COMPLETE' : valid > 0 ? 'PARTIAL' : 'NONE';
    }
    acct.subagentUsage = { ...observedUsageFromParts(subParts), fieldProvenance: observedFieldProvenance(subStatuses) };
  } else acct.subagentUsage = { ...observedNull(), fieldProvenance: observedFieldProvenance() };
  if (dedupe.assistantUsageGaps) addReason(`assistant usage gaps: ${dedupe.assistantUsageGaps} deduped message(s) missing input/cache usage fields`);

  // Result aggregates: validate every model, dedupe identical cumulative snapshots, never sum them. Multiple
  // distinct snapshots must be verified as a monotonic cumulative sequence in one session; only then is the latest used.
  dedupe.resultEvents = resultEvents.length;
  const snapshots = new Map();
  const resultIssues = [];
  let resultSchemaInvalid = false;
  for (const r of resultEvents) {
    const mu = r.modelUsage;
    if (mu === undefined || mu === null) continue;
    if (typeof mu !== 'object' || Array.isArray(mu)) { resultSchemaInvalid = true; resultIssues.push('result.modelUsage is not an object'); continue; }
    const names = Object.keys(mu);
    if (!names.length) continue;
    dedupe.aggregateResultEvents += 1;
    const models = {}; let invalid = false; let missing = false; let costInvalid = false;
    for (const name of names) {
      const raw = mu[name];
      const m = { name, inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, costUSD: null, provider: null, costBasis: null, canonicalModel: null };
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { invalid = true; resultSchemaInvalid = true; resultIssues.push(`modelUsage[${name}] is not an object`); models[name] = m; continue; }
      const missingHere = [];
      for (const k of ['inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens']) {
        if (raw[k] === undefined || raw[k] === null) missingHere.push(k);
        else if (!isCount(raw[k])) { invalid = true; resultSchemaInvalid = true; resultIssues.push(`modelUsage[${name}].${k} is not a non-negative integer: ${JSON.stringify(raw[k])}`); }
        else m[k] = raw[k];
      }
      if (missingHere.length) { missing = true; resultIssues.push(`modelUsage[${name}] missing token field(s): ${missingHere.join(', ')}`); }
      if (raw.costUSD !== undefined && raw.costUSD !== null) {
        if (isMoney(raw.costUSD)) m.costUSD = raw.costUSD;
        else { invalid = true; costInvalid = true; resultSchemaInvalid = true; resultIssues.push(`modelUsage[${name}].costUSD is not a non-negative finite number: ${JSON.stringify(raw.costUSD)}`); }
      }
      if (typeof raw.provider === 'string') m.provider = raw.provider;
      if (typeof raw.costBasis === 'string') m.costBasis = raw.costBasis;
      if (typeof raw.canonicalModel === 'string') m.canonicalModel = raw.canonicalModel;
      models[name] = m;
    }
    const totalPresent = r.total_cost_usd !== undefined && r.total_cost_usd !== null;
    let totalCost = null;
    if (totalPresent) {
      if (isMoney(r.total_cost_usd)) totalCost = r.total_cost_usd;
      else { invalid = true; costInvalid = true; resultSchemaInvalid = true; resultIssues.push(`result.total_cost_usd is not a non-negative finite number: ${JSON.stringify(r.total_cost_usd)}`); }
    }
    const snapSession = typeof r.session_id === 'string' && r.session_id ? r.session_id : null;
    const signature = JSON.stringify({ session: snapSession, models: [...names].sort().map((n) => [n, models[n].inputTokens, models[n].outputTokens, models[n].cacheCreationInputTokens, models[n].cacheReadInputTokens, models[n].costUSD, models[n].provider, models[n].costBasis, models[n].canonicalModel]), totalPresent, totalCost, invalid, missing, costInvalid });
    if (snapshots.has(signature)) { dedupe.duplicateResultSnapshots += 1; continue; }
    snapshots.set(signature, { models, names: [...names].sort(), totalCost, totalPresent, invalid, missing, costInvalid, sessionId: snapSession });
  }
  for (const issue of resultIssues) addReason(issue);
  const distinct = [...snapshots.values()];
  dedupe.distinctResultSnapshots = distinct.length;
  acct.provenance = {
    tokens: distinct.length >= 1 ? 'result.modelUsage[model] summed across all models (whole-tree CLI aggregate)' : null,
    split: 'assistant.message.usage input/cache fields deduped by session + parent_tool_use_id + message.id (observed; output_tokens placeholder never attributed)',
    cost: null,
    dedupeKeys: ['assistant: session_id + parent_tool_use_id + message.id (observed input/cache only; output placeholder ignored)', 'result: canonical session + modelUsage + total_cost_usd snapshot'],
    resultUsage: 'not used for whole-tree totals; result.usage covers only that result event\'s own calls',
  };

  const finishObserved = () => {
    // Reconcile only the observed input/cache split with the whole-tree aggregate. Per-agent output is UNKNOWN,
    // so the allocation can never be COMPLETE; the residual's output stays null rather than being derived by subtraction.
    const wt = acct.wholeTreeUsage;
    const wtUsable = acct.wholeTreeStatus === 'COMPLETE' || acct.wholeTreeStatus === 'PARTIAL';
    const residualParts = { inputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null };
    let allocationInvalid = dedupe.assistantConflicts > 0 || acct.agentAllocationStatus === 'INVALID';
    let residualNonZero = false;
    if (wtUsable) {
      for (const k of OBSERVED_FIELDS) {
        const subVal = subagents.length ? acct.subagentUsage[k] : 0;
        const mainVal = acct.mainAgentUsage[k];
        if (wt[k] === null || mainVal === null || subVal === null) continue;
        const diff = wt[k] - (mainVal + subVal);
        if (diff < 0) { allocationInvalid = true; addReason(`observed split exceeds whole-tree aggregate for ${k}: wholeTree=${wt[k]}, observed=${mainVal + subVal}`); }
        else { residualParts[k] = diff; if (diff !== 0) residualNonZero = true; }
      }
    }
    const residualStatuses = {};
    for (const k of OBSERVED_FIELDS) residualStatuses[k] = residualParts[k] !== null ? 'COMPLETE' : (wtUsable ? 'PARTIAL' : 'UNKNOWN');
    acct.unallocatedUsage = { ...observedUsageFromParts(residualParts), basis: wtUsable ? 'wholeTreeUsage - (observed mainAgentUsage + observed subagentUsage) for input/cache fields only; per-agent output is UNKNOWN' : null, fieldProvenance: observedFieldProvenance(residualStatuses) };
    const observedEvidence = acct.mainAgentUsage.messages > 0 || subagents.length > 0;
    if (allocationInvalid) acct.agentAllocationStatus = 'INVALID';
    else if (!observedEvidence) acct.agentAllocationStatus = 'NONE';
    else acct.agentAllocationStatus = 'PARTIAL';
    if (acct.agentAllocationStatus === 'PARTIAL') {
      const gap = OBSERVED_FIELDS.filter((k) => residualParts[k] === null || residualParts[k] > 0).map((k) => `${k}=${residualParts[k] === null ? 'UNKNOWN' : residualParts[k]}`);
      addReason(`agent allocation partial: per-agent output is UNKNOWN (${OBSERVED_OUTPUT_REASON})${gap.length ? `; unallocated ${gap.join(', ')}` : ''}${!subagents.length ? '; no subagent events observed (subagent usage not claimed zero)' : ''}`);
    } else if (acct.agentAllocationStatus === 'NONE' && wtUsable) addReason('no observed assistant events: per-agent input/cache split is unavailable');
    if (dedupe.unidentifiedAssistantEvents || dedupe.untaggedAssistantEvents || dedupe.assistantUsageGaps) {
      if (acct.agentAllocationStatus === 'NONE') acct.agentAllocationStatus = 'PARTIAL';
    }
  };

  const snapshotsVerification = (snaps) => {
    const count = snaps.length;
    const complete = snaps.every((s) => !s.invalid && !s.missing && s.totalPresent && s.totalCost !== null && s.names.length > 0
      && s.names.every((n) => USAGE_FIELDS.every((f) => s.models[n][f] !== null) && s.models[n].costUSD !== null));
    const sameSession = count > 0 && Boolean(expectedSession) && snaps.every((s) => s.sessionId !== null && s.sessionId === expectedSession);
    let noDisappear = true; let monoTokens = true; let monoCost = true;
    const svReasons = [];
    const metadataConflicts = [];
    for (let i = 1; i < count; i += 1) {
      const prev = snaps[i - 1]; const cur = snaps[i];
      for (const n of prev.names) {
        if (!cur.models[n]) { noDisappear = false; svReasons.push(`model ${n} disappears in result snapshot ${i + 1}`); continue; }
        for (const f of USAGE_FIELDS) {
          const a = prev.models[n][f]; const b = cur.models[n][f];
          if (a !== null && b !== null && b < a) { monoTokens = false; svReasons.push(`token reset/non-monotonic snapshot ${i + 1}: ${n}.${f} ${a} -> ${b}`); }
        }
        if (prev.models[n].costUSD !== null && cur.models[n].costUSD !== null && cur.models[n].costUSD < prev.models[n].costUSD) {
          monoCost = false; svReasons.push(`cost non-monotonic snapshot ${i + 1}: ${n}.costUSD ${prev.models[n].costUSD} -> ${cur.models[n].costUSD}`);
        }
        for (const field of ['provider', 'costBasis', 'canonicalModel']) {
          const a = prev.models[n][field] ?? null; const b = cur.models[n][field] ?? null;
          if (a !== b) {
            metadataConflicts.push(`model ${n} ${field} changed across snapshots: ${a} -> ${b}`);
          }
        }
      }
      if (complete || (prev.models && cur.models)) {
        const tot = (s, f) => { const vs = s.names.map((n) => s.models[n][f]); return vs.every((v) => v !== null) ? vs.reduce((a, b) => a + b, 0) : null; };
        for (const f of USAGE_FIELDS) {
          const a = tot(prev, f); const b = tot(cur, f);
          if (a !== null && b !== null && b < a) { monoTokens = false; svReasons.push(`total token non-monotonic snapshot ${i + 1}: ${f} ${a} -> ${b}`); }
        }
        if (prev.totalCost !== null && cur.totalCost !== null && cur.totalCost < prev.totalCost) {
          monoCost = false; svReasons.push(`total cost non-monotonic snapshot ${i + 1}: ${prev.totalCost} -> ${cur.totalCost}`);
        }
      }
    }
    const metadataConsistent = metadataConflicts.length === 0;
    const hasInvalid = snaps.some((s) => s.invalid);
    let status;
    if (count === 0) status = 'NONE';
    else if (hasInvalid) status = 'INVALID';
    else if (!complete) status = 'PARTIAL';
    else if (!sameSession || !noDisappear || !monoTokens || !monoCost || !metadataConsistent) status = 'INVALID';
    else status = count === 1 ? 'VERIFIED' : 'VERIFIED';
    const reasonsOut = [...new Set([...svReasons, ...metadataConflicts])];
    if (count > 0 && !complete && !hasInvalid) reasonsOut.push('result snapshots have missing token or cost fields');
    if (count > 0 && !sameSession) reasonsOut.push('result snapshots do not share one verified session');
    return { status, snapshotCount: count, completeFields: complete, sameSession, noDisappearingModels: noDisappear, monotonicTokens: monoTokens, monotonicCost: monoCost,
      metadataConsistent, metadataConflicts, usedSnapshot: false, reasons: reasonsOut };
  };

  if (distinct.length > 1) {
    const sv = snapshotsVerification(distinct);
    if (sv.status !== 'VERIFIED') {
      dedupe.conflictingResultSnapshots = distinct.length - 1;
      dedupe.snapshotVerificationStatus = sv.status;
      acct.resultSnapshotVerification = { ...sv, usedSnapshot: false };
      addReason(`unverified result aggregates: ${distinct.length} distinct snapshots failed cumulative verification (${sv.reasons.join('; ') || 'not a monotonic cumulative sequence'}); whole-tree totals withheld`);
      acct.wholeTreeStatus = 'UNKNOWN'; acct.aggregationCompleteness = 'UNKNOWN';
      acct.accountingStatus = 'UNKNOWN'; acct.accountingValidity = 'UNKNOWN';
      acct.schemaValidity = groupsSchemaInvalid(resultSchemaInvalid, resultIssues) ? 'INVALID' : 'VALID';
      acct.perModelUsage = null;
      acct.cost = costUnknown({ runtimeEstimateConsistency: 'NONE', costScope: null, reasons: ['result aggregates unverified or conflicting'] });
      acct.wholeTreeUsage = { ...usageNull(), runtimeEstimatedCostUsd: null, fieldProvenance: wholeFieldProvenance(null) };
      acct.runtimeEstimatedCostUsd = null;
      finishObserved();
      return acct;
    }
    dedupe.conflictingResultSnapshots = 0;
    dedupe.snapshotVerificationStatus = sv.status;
    acct.resultSnapshotVerification = { ...sv, usedSnapshot: true };
  }

  if (distinct.length === 0) {
    const malformed = resultSchemaInvalid;
    const sv = { status: 'NONE', snapshotCount: 0, completeFields: false, sameSession: false, noDisappearingModels: false, monotonicTokens: false, monotonicCost: false, usedSnapshot: false, reasons: ['result.modelUsage aggregate absent'] };
    dedupe.conflictingResultSnapshots = 0;
    dedupe.snapshotVerificationStatus = sv.status;
    acct.resultSnapshotVerification = sv;
    acct.schemaValidity = malformed ? 'INVALID' : (resultEvents.length ? 'VALID' : 'NONE');
    acct.wholeTreeStatus = 'NONE'; acct.aggregationCompleteness = 'NONE';
    acct.agentAllocationStatus = 'NONE';
    acct.accountingStatus = malformed ? 'INVALID' : (resultEvents.some((r) => r && r.usage && typeof r.usage === 'object') ? 'PARTIAL' : 'NONE');
    acct.accountingValidity = acct.accountingStatus === 'INVALID' ? 'INVALID' : acct.accountingStatus;
    acct.perModelUsage = null;
    acct.cost = costUnknown({ runtimeEstimateConsistency: malformed ? 'INVALID' : 'NONE', costScope: malformed ? 'single-cli-invocation' : null, reasons: [malformed ? 'malformed result.modelUsage' : 'result.modelUsage aggregate absent'] });
    acct.wholeTreeUsage = { ...usageNull(), runtimeEstimatedCostUsd: null, fieldProvenance: wholeFieldProvenance(null) };
    acct.runtimeEstimatedCostUsd = null;
    addReason('whole-tree usage unavailable: result.modelUsage aggregate missing; result.usage covers only the result event\'s own calls');
    finishObserved();
    return acct;
  }

  // One distinct snapshot, or the latest snapshot of a verified cumulative sequence.
  const snap = distinct[distinct.length - 1];
  if (distinct.length === 1) {
    const sv = snapshotsVerification(distinct);
    const singleStatus = snap.invalid ? 'INVALID' : (sv.completeFields && sv.sameSession ? 'VERIFIED' : 'PARTIAL');
    const verification = { ...sv, status: singleStatus, usedSnapshot: true };
    if (!sv.completeFields && !snap.invalid) verification.reasons = [...new Set([...(verification.reasons || []), 'result snapshot is missing token or cost fields'])];
    if (snap.invalid) verification.reasons = [...new Set([...(verification.reasons || []), 'result snapshot has malformed or out-of-range fields'])];
    dedupe.conflictingResultSnapshots = 0;
    dedupe.snapshotVerificationStatus = verification.status;
    acct.resultSnapshotVerification = verification;
    for (const r of verification.reasons || []) addReason(`result snapshot verification: ${r}`);
  }
  const modelList = snap.names.map((n) => snap.models[n]);
  const aggComp = (field) => { const vs = modelList.map((m) => m[field]); return vs.every((v) => v !== null) ? vs.reduce((a, b) => a + b, 0) : null; };
  const parts = { inputTokens: aggComp('inputTokens'), outputTokens: aggComp('outputTokens'), cacheCreationInputTokens: aggComp('cacheCreationInputTokens'), cacheReadInputTokens: aggComp('cacheReadInputTokens') };
  const wholeTree = wholeUsageFromParts(parts);
  const schemaInvalid = groupsSchemaInvalid(snap.invalid || resultSchemaInvalid, resultIssues);
  acct.wholeTreeStatus = snap.invalid ? 'INVALID' : snap.missing ? 'PARTIAL' : 'COMPLETE';
  acct.aggregationCompleteness = acct.wholeTreeStatus;
  acct.schemaValidity = schemaInvalid ? 'INVALID' : 'VALID';
  const perModel = {};
  for (const m of modelList) {
    const u = wholeUsageFromParts({ inputTokens: m.inputTokens, outputTokens: m.outputTokens, cacheCreationInputTokens: m.cacheCreationInputTokens, cacheReadInputTokens: m.cacheReadInputTokens });
    perModel[m.name] = { ...u, costUSD: m.costUSD, provider: m.provider, costBasis: m.costBasis, canonicalModel: m.canonicalModel, fieldProvenance: wholeFieldProvenance(u) };
  }
  acct.perModelUsage = perModel;

  // v3 cost contract: runtimeEstimatedCostUsd is the CLI's client-side estimate; providerInvoiceCostUsd is always null.
  const costReasons = [];
  const modelCostsComplete = modelList.every((m) => m.costUSD !== null);
  const modelCostSum = modelCostsComplete ? modelList.reduce((a, m) => a + m.costUSD, 0) : null;
  let cost;
  if (snap.costInvalid) {
    cost = costUnknown({ runtimeEstimateConsistency: 'INVALID', costScope: 'single-cli-invocation', runtimeEstimateBasis: 'result.total_cost_usd / result.modelUsage[].costUSD', runtimeEstimateSource: 'result.total_cost_usd + result.modelUsage[].costUSD', reasons: ['malformed or out-of-range cost field in result aggregate'] });
  } else if (snap.totalPresent && snap.totalCost !== null && modelCostSum !== null) {
    if (Math.abs(snap.totalCost - modelCostSum) <= 1e-6) {
      cost = costUnknown({ runtimeEstimatedCostUsd: snap.totalCost, runtimeEstimateConsistency: 'RECONCILED', costScope: 'single-cli-invocation', runtimeEstimateBasis: 'result.total_cost_usd reconciled with sum(result.modelUsage[].costUSD) within 1e-6 USD', runtimeEstimateSource: 'result.total_cost_usd + result.modelUsage[].costUSD' });
    } else {
      const msg = `runtime cost mismatch: total_cost_usd=${snap.totalCost} vs sum(modelUsage[].costUSD)=${modelCostSum}`;
      costReasons.push(msg);
      cost = costUnknown({ runtimeEstimatedCostUsd: null, runtimeEstimateConsistency: 'MISMATCH', costScope: 'single-cli-invocation', runtimeEstimateBasis: 'result.total_cost_usd vs sum(result.modelUsage[].costUSD)', runtimeEstimateSource: 'result.total_cost_usd + result.modelUsage[].costUSD', reasons: costReasons });
    }
  } else if (snap.totalCost !== null) {
    costReasons.push('per-model costUSD incomplete: result.total_cost_usd is unreconciled but retained as PARTIAL');
    cost = costUnknown({ runtimeEstimatedCostUsd: snap.totalCost, runtimeEstimateConsistency: 'PARTIAL', costScope: 'single-cli-invocation', runtimeEstimateBasis: 'result.total_cost_usd (model-level costUSD incomplete)', runtimeEstimateSource: 'result.total_cost_usd', reasons: costReasons });
  } else if (modelCostSum !== null && !snap.costInvalid) {
    costReasons.push('result.total_cost_usd missing: estimated cost taken from sum(modelUsage[].costUSD) without top-level cross-check');
    cost = costUnknown({ runtimeEstimatedCostUsd: modelCostSum, runtimeEstimateConsistency: 'PARTIAL', costScope: 'single-cli-invocation', runtimeEstimateBasis: 'sum(result.modelUsage[].costUSD) (result.total_cost_usd missing)', runtimeEstimateSource: 'result.modelUsage[].costUSD', reasons: costReasons });
  } else {
    costReasons.push('cost missing: neither total_cost_usd nor complete per-model costUSD is available');
    cost = costUnknown({ runtimeEstimatedCostUsd: null, runtimeEstimateConsistency: 'NONE', costScope: 'single-cli-invocation', runtimeEstimateBasis: null, runtimeEstimateSource: null, reasons: costReasons });
  }
  acct.cost = cost;
  for (const m of costReasons) addReason(m);
  acct.wholeTreeUsage = { ...wholeTree, runtimeEstimatedCostUsd: cost.runtimeEstimatedCostUsd, fieldProvenance: wholeFieldProvenance(wholeTree) };
  acct.runtimeEstimatedCostUsd = cost.runtimeEstimatedCostUsd;
  acct.provenance.cost = cost.runtimeEstimateSource;

  if (sessionMismatch) {
    acct.wholeTreeStatus = 'UNKNOWN'; acct.aggregationCompleteness = 'UNKNOWN';
    acct.accountingStatus = 'UNKNOWN'; acct.accountingValidity = 'UNKNOWN';
    acct.wholeTreeUsage = { ...usageNull(), runtimeEstimatedCostUsd: null, fieldProvenance: wholeFieldProvenance(null) };
    acct.runtimeEstimatedCostUsd = null;
    acct.cost = costUnknown({ runtimeEstimateConsistency: 'NONE', costScope: null, reasons: ['session mismatch: aggregate scope is unproven'] });
    acct.perModelUsage = null;
    finishObserved();
    return acct;
  }
  const invalidCost = cost.runtimeEstimateConsistency === 'INVALID';
  if (snap.invalid || invalidCost || schemaInvalid) acct.accountingStatus = 'INVALID';
  else if (acct.wholeTreeStatus === 'COMPLETE' && cost.runtimeEstimateConsistency === 'RECONCILED' && acct.sessionIdentity === 'COMPLETE'
    && !untagged && !dedupe.untaggedAssistantEvents && acct.resultSnapshotVerification.status === 'VERIFIED') acct.accountingStatus = 'COMPLETE';
  else acct.accountingStatus = 'PARTIAL';
  acct.accountingValidity = acct.accountingStatus === 'COMPLETE' ? 'VALID' : acct.accountingStatus;
  finishObserved();
  return acct;
}

function groupsSchemaInvalid(explicit, issues) {
  return Boolean(explicit || issues.some((s) => /not an? |not a non-negative|malformed/.test(s)));
}

function accountingCostValue(a) {
  if (!a || typeof a !== 'object') return null;
  const c = a.cost;
  if (c && typeof c === 'object') {
    if (typeof c.runtimeEstimatedCostUsd === 'number' && Number.isFinite(c.runtimeEstimatedCostUsd)) return c.runtimeEstimatedCostUsd;
    if (typeof c.providerReportedCost === 'number' && Number.isFinite(c.providerReportedCost)) return c.providerReportedCost;
  }
  if (typeof a.runtimeEstimatedCostUsd === 'number' && Number.isFinite(a.runtimeEstimatedCostUsd)) return a.runtimeEstimatedCostUsd;
  if (typeof a.totalCostUsd === 'number' && Number.isFinite(a.totalCostUsd)) return a.totalCostUsd;
  return null;
}

function accountingCostComplete(a) {
  const c = a && a.cost;
  if (!c || typeof c !== 'object') return false;
  if (c.runtimeEstimateConsistency === 'RECONCILED' && typeof c.runtimeEstimatedCostUsd === 'number' && Number.isFinite(c.runtimeEstimatedCostUsd)) return true;
  if (c.costAccountingStatus === 'COMPLETE' && typeof c.providerReportedCost === 'number' && Number.isFinite(c.providerReportedCost)) return true;
  return false;
}

function v3CostFromAccounting(a) {
  const c = a && typeof a.cost === 'object' && a.cost ? a.cost : {};
  const value = typeof c.runtimeEstimatedCostUsd === 'number' && Number.isFinite(c.runtimeEstimatedCostUsd) ? c.runtimeEstimatedCostUsd
    : typeof c.providerReportedCost === 'number' && Number.isFinite(c.providerReportedCost) ? c.providerReportedCost : null;
  let consistency = c.runtimeEstimateConsistency;
  if (!consistency) {
    if (c.costAccountingStatus === 'COMPLETE') consistency = 'RECONCILED';
    else if (['PARTIAL', 'MISMATCH', 'INVALID', 'NONE'].includes(c.costAccountingStatus)) consistency = c.costAccountingStatus;
    else consistency = 'NONE';
  } else if (!['RECONCILED', 'MISMATCH', 'PARTIAL', 'NONE', 'INVALID'].includes(consistency)) consistency = 'INVALID';
  const withheld = !['RECONCILED', 'PARTIAL'].includes(consistency);
  return {
    runtimeEstimatedCostUsd: withheld ? null : value,
    providerInvoiceCostUsd: null,
    runtimeEstimateConsistency: consistency,
    runtimeEstimateBasis: c.runtimeEstimateBasis || c.costAccountingMethod || null,
    runtimeEstimateSource: c.runtimeEstimateSource || c.costSource || null,
    costScope: c.costScope || null,
    currency: c.currency || 'USD',
    reasons: Array.isArray(c.reasons) ? [...c.reasons] : [],
  };
}

function normalizeObservedBlock(u) {
  const src = u && typeof u === 'object' ? u : {};
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const parts = { inputTokens: num(src.inputTokens), cacheCreationInputTokens: num(src.cacheCreationInputTokens), cacheReadInputTokens: num(src.cacheReadInputTokens) };
  const fp = src.fieldProvenance && typeof src.fieldProvenance === 'object' ? src.fieldProvenance : {};
  const statuses = {};
  for (const k of OBSERVED_FIELDS) {
    const s = fp[k];
    if (s === 'COMPLETE' || s === 'PARTIAL' || s === 'NONE') statuses[k] = s;
    else statuses[k] = parts[k] !== null ? 'COMPLETE' : 'NONE';
  }
  const messages = Number.isInteger(src.messages) && src.messages >= 0 ? src.messages : 0;
  let completeness = src.completeness === 'COMPLETE' || src.completeness === 'PARTIAL' || src.completeness === 'NONE' ? src.completeness : null;
  if (!completeness) {
    const allComplete = OBSERVED_FIELDS.every((k) => statuses[k] === 'COMPLETE');
    const anyValue = OBSERVED_FIELDS.some((k) => parts[k] !== null);
    completeness = messages > 0 || anyValue ? (allComplete ? 'COMPLETE' : 'PARTIAL') : 'NONE';
  }
  if (messages === 0 && OBSERVED_FIELDS.every((k) => parts[k] === null)) completeness = 'NONE';
  return {
    ...observedUsageFromParts(parts),
    messages,
    model: typeof src.model === 'string' ? src.model : null,
    completeness,
    fieldProvenance: observedFieldProvenance(statuses),
  };
}

function normalizeObservedAgent(s, turn) {
  const n = normalizeObservedBlock(s);
  return {
    ...n,
    agentId: s && typeof s.agentId === 'string' ? s.agentId : 'subagent',
    subagentType: s && typeof s.subagentType === 'string' ? s.subagentType : null,
    taskId: s && s.taskId !== undefined ? s.taskId : null,
    toolUseId: s && s.toolUseId !== undefined ? s.toolUseId : null,
    description: s && typeof s.description === 'string' ? s.description : null,
    observed: Boolean(s && s.observed),
    provenance: s && typeof s.provenance === 'string' ? s.provenance : 'observed assistant.message.usage input/cache fields (output placeholder ignored)',
    ...(turn !== undefined ? { turn } : {}),
  };
}

function normalizeSingleAccounting(a) {
  if (!a || typeof a !== 'object') return a;
  const isV3 = a.cost && typeof a.cost === 'object' && 'runtimeEstimateConsistency' in a.cost && !('totalCostUsd' in a);
  if (isV3) return { ...a, turnCount: 1, aggregationMode: 'single-invocation' };
  const cost = v3CostFromAccounting(a);
  const wtSrc = a.wholeTreeUsage && typeof a.wholeTreeUsage === 'object' ? a.wholeTreeUsage : {};
  const wtBase = wholeUsageFromParts({ inputTokens: wtSrc.inputTokens ?? null, outputTokens: wtSrc.outputTokens ?? null,
    cacheCreationInputTokens: wtSrc.cacheCreationInputTokens ?? null, cacheReadInputTokens: wtSrc.cacheReadInputTokens ?? null });
  const wholeTreeUsage = { ...wtBase, runtimeEstimatedCostUsd: cost.runtimeEstimatedCostUsd, fieldProvenance: wholeFieldProvenance(wtBase) };
  const mainBase = normalizeObservedBlock(a.mainAgentUsage || { messages: 0, completeness: 'NONE' });
  const subBase = normalizeObservedBlock(a.subagentUsage || {});
  const subagentUsage = Array.isArray(a.subagents) && a.subagents.length
    ? { ...observedUsageFromParts({ inputTokens: subBase.inputTokens, cacheCreationInputTokens: subBase.cacheCreationInputTokens, cacheReadInputTokens: subBase.cacheReadInputTokens }),
      fieldProvenance: subBase.fieldProvenance } : { ...observedNull(), fieldProvenance: observedFieldProvenance() };
  const unSrc = a.unallocatedUsage && typeof a.unallocatedUsage === 'object' ? a.unallocatedUsage : {};
  const unBase = observedUsageFromParts({ inputTokens: unSrc.inputTokens ?? null, cacheCreationInputTokens: unSrc.cacheCreationInputTokens ?? null, cacheReadInputTokens: unSrc.cacheReadInputTokens ?? null });
  const unStatuses = {};
  for (const k of OBSERVED_FIELDS) unStatuses[k] = (unSrc.fieldProvenance && (unSrc.fieldProvenance[k] === 'COMPLETE' || unSrc.fieldProvenance[k] === 'PARTIAL')) ? unSrc.fieldProvenance[k] : (unBase[k] !== null ? 'COMPLETE' : 'NONE');
  const unallocatedUsage = { ...unBase, basis: typeof unSrc.basis === 'string' ? unSrc.basis : null, fieldProvenance: observedFieldProvenance(unStatuses) };
  const out = { ...a, turnCount: 1, aggregationMode: 'single-invocation', cost, runtimeEstimatedCostUsd: cost.runtimeEstimatedCostUsd,
    wholeTreeUsage, mainAgentUsage: mainBase, mainAgent: { ...mainBase, agentId: 'main', provenance: a.mainAgent?.provenance || null },
    subagentUsage, subagents: (Array.isArray(a.subagents) ? a.subagents : []).map((s) => normalizeObservedAgent(s)),
    unallocatedUsage };
  delete out.totalCostUsd;
  if (!out.resultSnapshotVerification) {
    out.resultSnapshotVerification = { status: a.wholeTreeStatus === 'COMPLETE' && a.schemaValidity === 'VALID' && cost.runtimeEstimateConsistency === 'RECONCILED' ? 'VERIFIED' : 'PARTIAL',
      snapshotCount: 1, completeFields: a.wholeTreeStatus === 'COMPLETE', sameSession: a.sessionIdentity === 'COMPLETE', noDisappearingModels: true,
      monotonicTokens: true, monotonicCost: true, usedSnapshot: true, reasons: [] };
  }
  return out;
}

function verifyCumulativeResume(list, resumed) {
  const input = Array.isArray(list) ? list.slice() : [];
  const checks = {
    resumed: Boolean(resumed),
    minimumTurns: input.length >= 2,
    turnsValid: input.length >= 2 && input.every((a) => a && typeof a === 'object'),
    perTurnAccountingComplete: input.length >= 2 && input.every((a) => a && a.accountingStatus === 'COMPLETE'),
    perTurnWholeTreeComplete: input.length >= 2 && input.every((a) => a && a.wholeTreeStatus === 'COMPLETE'),
    perTurnSessionIdentityComplete: input.length >= 2 && input.every((a) => a && a.sessionIdentity === 'COMPLETE'),
    perTurnSchemaValid: input.length >= 2 && input.every((a) => a && a.schemaValidity === 'VALID'),
    perTurnCostComplete: input.length >= 2 && input.every((a) => accountingCostComplete(a)),
    sameSession: false,
    wholeTreeTokensValid: false,
    wholeTreeTokensMonotonic: false,
    wholeTreeCostMonotonic: false,
    perModelTotalsMatchWholeTree: false,
    noDisappearingModels: false,
    perModelTokensMonotonic: false,
    perModelCostMonotonic: false,
    perModelMetadataConsistent: false,
    combinedObservedWithinFinalAggregate: false,
  };
  const reasons = [];
  const metadataReasons = [];
  if (input.length >= 2 && checks.turnsValid) {
    const sid = input[0].sessionId;
    checks.sameSession = Boolean(typeof sid === 'string' && sid) && input.every((a) => typeof a.sessionId === 'string' && a.sessionId === sid
      && Array.isArray(a.sessionIds) && a.sessionIds.length === 1 && a.sessionIds[0] === a.sessionId);
    const isCount = (x) => Number.isInteger(x) && x >= 0;
    const wt = (a) => (a && a.wholeTreeUsage && typeof a.wholeTreeUsage === 'object' ? a.wholeTreeUsage : {});
    checks.wholeTreeTokensValid = input.every((a) => USAGE_FIELDS.every((f) => isCount(wt(a)[f])));
    const costs = input.map(accountingCostValue);
    if (checks.wholeTreeTokensValid) {
      checks.wholeTreeTokensMonotonic = true;
      for (let i = 1; i < input.length; i += 1) for (const f of USAGE_FIELDS) if (wt(input[i])[f] < wt(input[i - 1])[f]) checks.wholeTreeTokensMonotonic = false;
    }
    checks.wholeTreeCostMonotonic = input.every((a) => accountingCostComplete(a)) && costs.every((v) => typeof v === 'number' && Number.isFinite(v))
      && costs.every((v, i) => i === 0 || v >= costs[i - 1]);

    const perModelOk = (a) => {
      if (!a.perModelUsage || typeof a.perModelUsage !== 'object' || Array.isArray(a.perModelUsage)) return false;
      const entries = Object.entries(a.perModelUsage);
      if (!entries.length) return false;
      const sums = Object.fromEntries(USAGE_FIELDS.map((f) => [f, 0]));
      let costSum = 0;
      for (const [, m] of entries) {
        if (!m || typeof m !== 'object') return false;
        for (const f of USAGE_FIELDS) { if (!isCount(m[f])) return false; sums[f] += m[f]; }
        if (typeof m.costUSD !== 'number' || !Number.isFinite(m.costUSD) || m.costUSD < 0) return false;
        costSum += m.costUSD;
      }
      if (USAGE_FIELDS.some((f) => sums[f] !== wt(a)[f])) return false;
      const c = accountingCostValue(a);
      return typeof c === 'number' && Math.abs(costSum - c) <= 1e-6;
    };
    checks.perModelTotalsMatchWholeTree = input.every(perModelOk);
    if (checks.perModelTotalsMatchWholeTree) {
      checks.noDisappearingModels = true;
      checks.perModelTokensMonotonic = true;
      checks.perModelCostMonotonic = true;
      checks.perModelMetadataConsistent = true;
      for (let i = 1; i < input.length; i += 1) {
        const prev = input[i - 1].perModelUsage; const cur = input[i].perModelUsage;
        for (const name of Object.keys(prev)) {
          if (!cur[name]) { checks.noDisappearingModels = false; continue; }
          for (const f of USAGE_FIELDS) if (cur[name][f] < prev[name][f]) checks.perModelTokensMonotonic = false;
          if (cur[name].costUSD < prev[name].costUSD) checks.perModelCostMonotonic = false;
          // Provider/cost-basis/canonical-model metadata is part of the cost identity. A
          // silent change across resume snapshots means the same model name no longer
          // refers to the same priced model, so the cumulative cost cannot be trusted.
          for (const field of ['provider', 'costBasis', 'canonicalModel']) {
            const a = prev[name][field] ?? null;
            const b = cur[name][field] ?? null;
            if (a !== b) {
              checks.perModelMetadataConsistent = false;
              metadataReasons.push(`model ${name} ${field} changed across resume snapshots: ${a} -> ${b}`);
            }
          }
        }
      }
    }
    const combinedParts = Object.fromEntries(OBSERVED_FIELDS.map((f) => [f, 0]));
    let combinedAvailable = true;
    for (const f of OBSERVED_FIELDS) {
      let sum = 0;
      for (const a of input) {
        const mainVal = a.mainAgentUsage ? a.mainAgentUsage[f] : null;
        if (typeof mainVal !== 'number' || !Number.isFinite(mainVal) || mainVal < 0) { combinedAvailable = false; break; }
        sum += mainVal;
        const hasSub = Array.isArray(a.subagents) && a.subagents.length > 0;
        if (hasSub) {
          const subVal = a.subagentUsage ? a.subagentUsage[f] : null;
          if (typeof subVal !== 'number' || !Number.isFinite(subVal) || subVal < 0) { combinedAvailable = false; break; }
          sum += subVal;
        }
      }
      combinedParts[f] = combinedAvailable ? sum : null;
      if (!combinedAvailable) break;
    }
    const lastWt = wt(input[input.length - 1]);
    checks.combinedObservedWithinFinalAggregate = combinedAvailable && checks.wholeTreeTokensValid
      && OBSERVED_FIELDS.every((f) => typeof lastWt[f] === 'number' && lastWt[f] >= combinedParts[f]);
  }
  const reasonFor = {
    resumed: 'resumed signal is false or absent',
    minimumTurns: 'at least 2 turns are required for cumulative resume verification',
    turnsValid: 'turn accountings are missing or malformed',
    perTurnAccountingComplete: 'not every turn accounting is COMPLETE',
    perTurnWholeTreeComplete: 'not every turn whole-tree usage is COMPLETE',
    perTurnSessionIdentityComplete: 'not every turn has COMPLETE session identity',
    perTurnSchemaValid: 'not every turn schema is VALID',
    perTurnCostComplete: 'not every turn has reconciled/complete cost',
    sameSession: 'turn accountings do not share exactly one verified session',
    wholeTreeTokensValid: 'whole-tree token fields are missing or invalid',
    wholeTreeTokensMonotonic: 'whole-tree token totals are not monotonic non-decreasing across resume snapshots',
    wholeTreeCostMonotonic: 'runtime cost estimate is not monotonic non-decreasing across resume snapshots',
    perModelTotalsMatchWholeTree: 'per-model token/cost sums do not match the whole-tree total within 1e-6 USD',
    noDisappearingModels: 'a model disappears from a later cumulative snapshot',
    perModelTokensMonotonic: 'per-model token totals are not monotonic non-decreasing across resume snapshots',
    perModelCostMonotonic: 'per-model cost is not monotonic non-decreasing across resume snapshots',
    perModelMetadataConsistent: 'per-model provider/costBasis/canonicalModel metadata changed across resume snapshots',
    combinedObservedWithinFinalAggregate: 'combined observed main/subagent input/cache split is unavailable or exceeds the final whole-tree aggregate',
  };
  const failedChecks = Object.keys(checks).filter((k) => checks[k] !== true);
  for (const k of failedChecks) reasons.push(reasonFor[k] || `failed check ${k}`);
  for (const reason of metadataReasons) if (!reasons.includes(reason)) reasons.push(reason);
  let status;
  if (!resumed) status = 'NOT_APPLICABLE';
  else if (input.length < 2) status = 'INSUFFICIENT_TURNS';
  else status = failedChecks.length ? 'UNVERIFIED' : 'VERIFIED';
  return {
    status, resumed: Boolean(resumed), turnCount: input.length, minimumTurns: 2,
    aggregationAllowed: status === 'VERIFIED', checks, failedChecks, reasons,
  };
}

function deriveObservedResidual(whole, main, sub, hasSubagents, baseInvalid = false) {
  const residualParts = { inputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null };
  let invalid = Boolean(baseInvalid);
  let residualNonZero = false;
  for (const f of OBSERVED_FIELDS) {
    const subVal = hasSubagents ? sub?.[f] : 0;
    if (whole?.[f] === null || whole?.[f] === undefined || main?.[f] === null || main?.[f] === undefined || subVal === null || subVal === undefined) continue;
    const diff = whole[f] - (main[f] + subVal);
    if (diff < 0) invalid = true;
    else { residualParts[f] = diff; if (diff !== 0) residualNonZero = true; }
  }
  const observed = observedUsageFromParts(residualParts);
  const statuses = {};
  for (const f of OBSERVED_FIELDS) statuses[f] = residualParts[f] !== null ? 'COMPLETE' : (invalid ? 'NONE' : 'PARTIAL');
  const evidence = Boolean((main && (main.messages || 0) > 0) || hasSubagents);
  const status = invalid ? 'INVALID' : (!evidence ? 'NONE' : 'PARTIAL');
  return { residual: { ...observed, fieldProvenance: observedFieldProvenance(statuses) }, residualParts, status, invalid, residualNonZero };
}

function incrementalTurnAccountings(turnAccountings, { runtime = 'claude', resumed = false } = {}) {
  if (runtime !== 'claude') return null;
  const list = Array.isArray(turnAccountings) ? turnAccountings.slice() : [];
  if (!verifyCumulativeResume(list, resumed).aggregationAllowed) return null;
  const out = list.map((a) => normalizeSingleAccounting(a));
  out[0] = { ...out[0], turnCount: 1, aggregationMode: 'initial-turn' };
  for (let i = 1; i < list.length; i += 1) {
    const prev = list[i - 1]; const cur = list[i];
    const prevWt = prev.wholeTreeUsage || {}; const curWt = cur.wholeTreeUsage || {};
    const parts = {};
    for (const f of USAGE_FIELDS) parts[f] = typeof curWt[f] === 'number' && typeof prevWt[f] === 'number' ? curWt[f] - prevWt[f] : null;
    const deltaWhole = wholeUsageFromParts(parts);
    const curCost = accountingCostValue(cur); const prevCost = accountingCostValue(prev);
    const deltaCost = typeof curCost === 'number' && typeof prevCost === 'number' ? Math.round((curCost - prevCost) * 1e9) / 1e9 : null;
    const perModel = {};
    for (const [name, cm] of Object.entries(cur.perModelUsage || {})) {
      const pm = prev.perModelUsage?.[name] || null;
      const dParts = {};
      for (const f of USAGE_FIELDS) dParts[f] = cm && typeof cm[f] === 'number' && (!pm || typeof pm[f] === 'number') ? cm[f] - (pm ? pm[f] : 0) : null;
      const du = wholeUsageFromParts(dParts);
      const dcost = cm && typeof cm.costUSD === 'number' && (!pm || typeof pm.costUSD === 'number') ? Math.round((cm.costUSD - (pm ? pm.costUSD : 0)) * 1e9) / 1e9 : null;
      perModel[name] = { ...du, costUSD: dcost, provider: cm?.provider ?? null, costBasis: cm?.costBasis ?? null, canonicalModel: cm?.canonicalModel ?? null, fieldProvenance: wholeFieldProvenance(du) };
    }
    const mainN = normalizeObservedBlock(cur.mainAgentUsage || { messages: 0, completeness: 'NONE' });
    const hasSub = Array.isArray(cur.subagents) && cur.subagents.length > 0;
    const subN = hasSub ? normalizeObservedBlock(cur.subagentUsage || {}) : { ...observedNull(), fieldProvenance: observedFieldProvenance(), messages: 0, model: null, completeness: 'NONE' };
    const alloc = deriveObservedResidual(deltaWhole, mainN, subN, hasSub, cur.agentAllocationStatus === 'INVALID' || ((cur.dedupe && cur.dedupe.assistantConflicts) || 0) > 0);
    const reasons = [...new Set([
      ...(cur.reasons || []).filter((r) => !/multi-turn|cumulative|not summed|agent allocation partial/i.test(r)),
      'per-turn usage derived as delta of cumulative resume snapshots',
      ...(alloc.status === 'PARTIAL' ? [`agent allocation partial: per-turn delta leaves unallocated input/cache${!hasSub ? '; no subagent events observed (subagent usage not claimed zero)' : ''}`] : []),
      ...(alloc.status === 'INVALID' ? ['observed combined split exceeds the per-turn delta whole-tree aggregate'] : []),
    ])];
    const baseCost = v3CostFromAccounting(cur);
    const cost = {
      ...baseCost,
      runtimeEstimatedCostUsd: deltaCost,
      runtimeEstimateConsistency: deltaCost === null ? 'NONE' : (baseCost.runtimeEstimateConsistency === 'RECONCILED' ? 'RECONCILED' : 'PARTIAL'),
      runtimeEstimateBasis: 'cumulative resume delta: current reconciled runtime estimate minus previous turn (derived, not summed)',
      runtimeEstimateSource: 'derived delta of result.total_cost_usd',
      reasons: deltaCost === null ? ['delta cost unavailable'] : [],
    };
    out[i] = {
      ...normalizeSingleAccounting(cur),
      turnCount: 1, aggregationMode: 'incremental-resume-delta',
      sessionId: cur.sessionId ?? null, sessionIds: Array.isArray(cur.sessionIds) ? cur.sessionIds : [],
      sessionIdentity: cur.sessionIdentity ?? 'PARTIAL',
      accountingStatus: 'COMPLETE', accountingValidity: 'VALID', wholeTreeStatus: 'COMPLETE',
      aggregationCompleteness: 'COMPLETE', schemaValidity: 'VALID',
      wholeTreeUsage: { ...deltaWhole, runtimeEstimatedCostUsd: deltaCost, fieldProvenance: wholeFieldProvenance(deltaWhole) },
      runtimeEstimatedCostUsd: deltaCost,
      perModelUsage: perModel,
      cost,
      mainAgentUsage: mainN,
      mainAgent: { ...mainN, agentId: 'main', provenance: 'observed assistant.message.usage input/cache for this turn (output placeholder ignored)' },
      subagents: (Array.isArray(cur.subagents) ? cur.subagents : []).map((s) => normalizeObservedAgent(s)),
      subagentUsage: subN,
      unallocatedUsage: { ...alloc.residual, basis: 'per-turn delta wholeTreeUsage - observed turn mainAgentUsage/subagentUsage (input/cache only; per-agent output UNKNOWN)' },
      agentAllocationStatus: alloc.status,
      provenance: { ...(cur.provenance || {}), tokens: 'delta of cumulative result.modelUsage snapshots (turn N minus turn N-1)', split: 'observed assistant.message.usage input/cache for this turn (output placeholder ignored)', cost: 'derived delta of cumulative result.total_cost_usd estimate', multiTurn: 'incremental-resume-delta' },
      dedupe: { ...(cur.dedupe || {}), multiTurn: 'incremental-resume-delta' },
      reasons,
    };
  }
  return out;
}

function combineTurnsObserved(list) {
  const mainParts = Object.fromEntries(OBSERVED_FIELDS.map((f) => [f, null]));
  const subParts = Object.fromEntries(OBSERVED_FIELDS.map((f) => [f, null]));
  const mainStatuses = {}; const subStatuses = {};
  let mainMessages = 0; let subMessages = 0;
  const models = new Set();
  const anySub = list.some((a) => Array.isArray(a.subagents) && a.subagents.length > 0);
  for (const f of OBSERVED_FIELDS) {
    const vals = list.map((a) => (a.mainAgentUsage ? a.mainAgentUsage[f] : null));
    const valid = vals.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    mainParts[f] = valid.length === vals.length && vals.length ? valid.reduce((a, b) => a + b, 0) : null;
    mainStatuses[f] = valid.length === 0 ? 'NONE' : valid.length === vals.length ? 'COMPLETE' : 'PARTIAL';
    const subVals = list.map((a) => {
      const hasSub = Array.isArray(a.subagents) && a.subagents.length > 0;
      if (!hasSub) return 0;
      const v = a.subagentUsage ? a.subagentUsage[f] : null;
      return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
    });
    const subValid = subVals.filter((v) => v !== null);
    subParts[f] = anySub && subValid.length === subVals.length ? subValid.reduce((a, b) => a + b, 0) : null;
    subStatuses[f] = !anySub ? 'NONE' : subValid.length === 0 ? 'NONE' : subValid.length === subVals.length ? 'COMPLETE' : 'PARTIAL';
  }
  for (const a of list) {
    mainMessages += Number.isInteger(a.mainAgentUsage?.messages) ? a.mainAgentUsage.messages : 0;
    for (const s of (Array.isArray(a.subagents) ? a.subagents : [])) {
      subMessages += Number.isInteger(s.messages) ? s.messages : 0;
    }
    const model = a.mainAgentUsage?.model || a.mainAgent?.model;
    if (typeof model === 'string' && model) {
      for (const part of model.split(',')) {
        const name = part.trim();
        if (name) models.add(name);
      }
    }
  }
  const mainCompleteness = OBSERVED_FIELDS.every((f) => mainStatuses[f] === 'COMPLETE') && mainMessages > 0 ? 'COMPLETE'
    : (OBSERVED_FIELDS.some((f) => mainStatuses[f] !== 'NONE') || mainMessages > 0 ? 'PARTIAL' : 'NONE');
  const subCompleteness = !anySub ? 'NONE' : (OBSERVED_FIELDS.every((f) => subStatuses[f] === 'COMPLETE') ? 'COMPLETE' : (OBSERVED_FIELDS.some((f) => subStatuses[f] !== 'NONE') ? 'PARTIAL' : 'NONE'));
  const combinedParts = {};
  let combinedAvailable = true;
  for (const f of OBSERVED_FIELDS) {
    if (mainParts[f] === null || (anySub && subParts[f] === null)) { combinedAvailable = false; combinedParts[f] = null; }
    else combinedParts[f] = mainParts[f] + (anySub ? subParts[f] : 0);
  }
  return {
    anySub, mainParts, subParts, mainStatuses, subStatuses, mainMessages, subMessages,
    mainModel: [...models].sort().join(', ') || null,
    mainCompleteness, subCompleteness, combinedParts, combinedAvailable,
  };
}

function aggregateAccounting(turnAccountings, { runtime = 'claude', resumed = false } = {}) {
  if (runtime !== 'claude') return agyAccounting();
  const list = Array.isArray(turnAccountings) ? turnAccountings.slice() : [];
  if (!list.length) return emptyAccounting('claude');
  if (list.length === 1) return list[0] && typeof list[0] === 'object' ? normalizeSingleAccounting(list[0]) : emptyAccounting('claude');
  const verified = verifyCumulativeResume(list, resumed);
  if (verified.aggregationAllowed) {
    const last = list[list.length - 1];
    const lastWt = last.wholeTreeUsage || {};
    const wtTokens = { inputTokens: lastWt.inputTokens ?? null, outputTokens: lastWt.outputTokens ?? null, cacheCreationInputTokens: lastWt.cacheCreationInputTokens ?? null, cacheReadInputTokens: lastWt.cacheReadInputTokens ?? null };
    const wtBase = wholeUsageFromParts(wtTokens);
    const cost = v3CostFromAccounting(last);
    const obs = combineTurnsObserved(list);
    const mainUsage = {
      ...observedUsageFromParts(obs.mainParts),
      messages: obs.mainMessages, model: obs.mainModel, completeness: obs.mainCompleteness,
      fieldProvenance: observedFieldProvenance(obs.mainStatuses),
    };
    const subUsage = obs.anySub
      ? { ...observedUsageFromParts(obs.subParts), fieldProvenance: observedFieldProvenance(obs.subStatuses) }
      : { ...observedNull(), fieldProvenance: observedFieldProvenance() };
    const subagents = list.flatMap((a, idx) => (Array.isArray(a.subagents) ? a.subagents : []).map((s) => normalizeObservedAgent(s, idx + 1)));
    const residualParts = { inputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null };
    let invalid = list.some((a) => a.agentAllocationStatus === 'INVALID' || ((a.dedupe && a.dedupe.assistantConflicts) || 0) > 0);
    let residualNonZero = false;
    for (const f of OBSERVED_FIELDS) {
      const wholeVal = wtTokens[f]; const mainVal = obs.mainParts[f]; const subVal = obs.anySub ? obs.subParts[f] : 0;
      if (typeof wholeVal !== 'number' || mainVal === null || subVal === null) continue;
      const diff = wholeVal - (mainVal + subVal);
      if (diff < 0) invalid = true;
      else { residualParts[f] = diff; if (diff !== 0) residualNonZero = true; }
    }
    const residualStatuses = {};
    for (const f of OBSERVED_FIELDS) residualStatuses[f] = residualParts[f] !== null ? 'COMPLETE' : 'PARTIAL';
    const observedEvidence = obs.mainMessages > 0 || subagents.length > 0;
    const allocStatus = invalid ? 'INVALID' : (!observedEvidence ? 'NONE' : 'PARTIAL');
    const perModelUsage = last.perModelUsage && typeof last.perModelUsage === 'object' ? Object.fromEntries(Object.entries(last.perModelUsage).map(([name, m]) => {
      const u = wholeUsageFromParts({ inputTokens: m?.inputTokens ?? null, outputTokens: m?.outputTokens ?? null, cacheCreationInputTokens: m?.cacheCreationInputTokens ?? null, cacheReadInputTokens: m?.cacheReadInputTokens ?? null });
      return [name, { ...u, costUSD: typeof m?.costUSD === 'number' ? m.costUSD : null, provider: m?.provider ?? null, costBasis: m?.costBasis ?? null, canonicalModel: m?.canonicalModel ?? null, fieldProvenance: wholeFieldProvenance(u) }];
    })) : null;
    const reasons = [...new Set([
      ...list.flatMap((a) => a.reasons || []).filter((r) => /declared subagent|missing|conflict|unidentified|session|gap/i.test(r)),
      ...(allocStatus === 'PARTIAL' ? [`agent allocation partial: per-agent output is UNKNOWN (${OBSERVED_OUTPUT_REASON})${residualNonZero ? '; unallocated input/cache remains' : ''}${!obs.anySub ? '; no subagent events observed (subagent usage not claimed zero)' : ''}`] : []),
      ...(allocStatus === 'INVALID' ? ['observed combined split exceeds the cumulative whole-tree aggregate or assistant conflicts exist'] : []),
    ])];
    return {
      ...normalizeSingleAccounting(last),
      turnCount: list.length, aggregationMode: 'cumulative-resume',
      sessionId: list[0].sessionId, sessionIds: [list[0].sessionId], sessionIdentity: 'COMPLETE',
      accountingStatus: 'COMPLETE', accountingValidity: 'VALID', wholeTreeStatus: 'COMPLETE',
      aggregationCompleteness: 'COMPLETE', schemaValidity: 'VALID',
      mainAgentUsage: mainUsage,
      mainAgent: { ...mainUsage, agentId: 'main', provenance: 'combined observed assistant.message.usage input/cache across turns (deduped per session + parent_tool_use_id + message.id; output placeholder ignored)' },
      subagents, subagentUsage: subUsage,
      unallocatedUsage: { ...observedUsageFromParts(residualParts), basis: 'final cumulative wholeTreeUsage - combined observed mainAgentUsage/subagentUsage (input/cache only; per-agent output UNKNOWN)', fieldProvenance: observedFieldProvenance(residualStatuses) },
      agentAllocationStatus: allocStatus,
      wholeTreeUsage: { ...wtBase, runtimeEstimatedCostUsd: cost.runtimeEstimatedCostUsd, fieldProvenance: wholeFieldProvenance(wtBase) },
      runtimeEstimatedCostUsd: cost.runtimeEstimatedCostUsd,
      perModelUsage,
      cost: { ...cost, reasons: [] },
      provenance: {
        tokens: 'final cumulative result.modelUsage[model] summed across all models (resumed conversation; earlier turns included)',
        split: 'combined observed assistant.message.usage input/cache across turns (output placeholder ignored)',
        cost: 'final cumulative result.total_cost_usd reconciled with sum(result.modelUsage[].costUSD)',
        multiTurn: 'cumulative-resume: final snapshot includes earlier turns; per-turn deltas derived, not summed',
      },
      dedupe: { ...(last.dedupe || {}), turnCount: list.length, turnAccountingStatuses: list.map((a) => a.accountingStatus), multiTurn: 'cumulative-resume', cumulativeVerified: true, snapshotVerificationStatus: (last.resultSnapshotVerification && last.resultSnapshotVerification.status) || 'VERIFIED' },
      resultSnapshotVerification: last.resultSnapshotVerification || { status: 'VERIFIED', snapshotCount: list.length, completeFields: true, sameSession: true, noDisappearingModels: true, monotonicTokens: true, monotonicCost: true, usedSnapshot: true, reasons: [] },
      resumeVerification: verified,
      reasons,
    };
  }
  const base = emptyAccounting('claude');
  base.turnCount = list.length;
  base.aggregationMode = 'withheld-unverified';
  base.sessionIds = [...new Set(list.flatMap((a) => {
    if (!a) return [];
    return Array.isArray(a.sessionIds) && a.sessionIds.length ? a.sessionIds : (a.sessionId ? [a.sessionId] : []);
  }).filter(Boolean))].sort();
  base.sessionId = (list[0] && list[0].sessionId) || base.sessionIds[0] || null;
  base.sessionIdentity = list.every((a) => a && a.sessionIdentity === 'COMPLETE') ? 'COMPLETE' : 'PARTIAL';
  base.accountingStatus = 'UNKNOWN';
  base.wholeTreeStatus = 'UNKNOWN';
  base.agentAllocationStatus = 'UNKNOWN';
  base.aggregationCompleteness = 'UNKNOWN';
  base.accountingValidity = 'UNKNOWN';
  base.schemaValidity = list.every((a) => a && a.schemaValidity === 'VALID') ? 'VALID' : (list.some((a) => a && a.schemaValidity === 'INVALID') ? 'INVALID' : 'UNKNOWN');
  base.provenance = { tokens: 'per-turn result.modelUsage kept in turns[].accounting', split: 'per-turn assistant.message.usage kept in turns[].accounting', cost: 'per-turn result.total_cost_usd kept in turns[].accounting', multiTurn: 'withheld: cumulative resume scope is not verified' };
  base.cost = costUnknown({ runtimeEstimateConsistency: 'NONE', costScope: null, reasons: ['multi-turn aggregation withheld'] });
  base.dedupe = { turnCount: list.length, turnAccountingStatuses: list.map((a) => (a && a.accountingStatus) || null), multiTurn: 'withheld-unverified', snapshotVerificationStatus: verified.status };
  base.resumeVerification = verified;
  base.reasons = [`multiple CLI invocations (resumed/multi-turn): cumulative resume scope is not verified (${verified.reasons.slice(0, 3).join('; ')}); per-turn values are kept in turns[].accounting and are not summed`];
  return base;
}

const ACCEPTANCE_PROFILES = ['QUICK', 'COORDINATED', 'FULL'];
const FULL_MANDATORY_AGENTS = ['pm-architect', 'backend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];
const COORDINATED_AGENTS = ['backend-engineer', 'frontend-engineer'];
const EVIDENCE_SCHEMA_VERSION = 1;
const REQUIRED_REVIEWER_ROLES = ['spec-compliance-reviewer', 'quality-unslop-reviewer'];
const REVIEW_VERDICTS = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_EVALUATED', 'INVALID']);
const FINDING_SEVERITIES = new Set(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']);
const FINDING_DISPOSITIONS = new Set(['OPEN', 'FIXED', 'VERIFIED', 'RESOLVED', 'ACCEPTED', 'WONTFIX', 'DEFERRED', 'NOT_APPLICABLE']);
const FULL_ACCEPTANCE_STATUSES = new Set(['ACCEPTED', 'NOT_ACCEPTED', 'INVALID', 'STALE', 'BLOCKED', 'NOT_EVALUATED']);
const RESOLVED_DISPOSITIONS = new Set(['FIXED', 'VERIFIED', 'RESOLVED', 'ACCEPTED']);

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// Reviewer/QA integrity digests are full SHA-256 values; commit ids have their own (git) format.
const EVIDENCE_MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;
function evidenceSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}
function evidenceCommitLike(value) {
  return typeof value === 'string' && /^[a-f0-9]{7,64}$/i.test(value);
}

function evidenceDateLike(value) {
  return typeof value === 'string' && value.trim().length > 0 && !Number.isNaN(Date.parse(value));
}

// An integrity digest without a real artifact proves nothing: the artifact must exist inside the approved
// evidence root (realpath-contained regular file, bounded size) and its RAW bytes must hash to the full digest.
// ok:false + notVerified:true means "no artifact to verify" (NOT_EVALUATED); ok:false alone means invalid.
function evidenceArtifactMatches(record, evidenceRoot, field = 'artifactSha256', pathField = 'artifactPath') {
  const digest = record && record[field];
  if (!evidenceSha256(digest)) return { ok: false, reason: `${field} is missing or malformed (a full 64-hex SHA-256 is required)` };
  const rel = record[pathField];
  if (!nonEmptyString(rel) || !nonEmptyString(evidenceRoot)) {
    return { ok: false, notVerified: true, reason: `${pathField} or the evidence root is missing; ${field} is not verified against a real artifact` };
  }
  if (rel.includes('\0') || /^(?:[a-z]:|[\\/]{2})/i.test(rel)) return { ok: false, reason: `${pathField} must stay inside the evidence root` };
  let fd;
  try {
    const root = fs.realpathSync(evidenceRoot);
    const real = fs.realpathSync(path.resolve(root, rel));
    const within = path.relative(root, real);
    if (within === '' || within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) {
      return { ok: false, reason: `${pathField} escapes the evidence root` };
    }
    if (!fs.statSync(real).isFile()) return { ok: false, reason: `${pathField} is not a regular file` }; // before open: a FIFO would block
    fd = fs.openSync(real, 'r');
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false, reason: `${pathField} is not a regular file` };
    if (st.size > EVIDENCE_MAX_ARTIFACT_BYTES) return { ok: false, reason: `${pathField} exceeds the ${EVIDENCE_MAX_ARTIFACT_BYTES}-byte evidence limit` };
    const actual = crypto.createHash('sha256').update(fs.readFileSync(fd)).digest('hex');
    if (actual !== digest.toLowerCase()) return { ok: false, reason: `${field} does not match ${rel}` };
    return { ok: true };
  } catch {
    return { ok: false, reason: `evidence artifact is missing or unreadable: ${rel}` };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// ---- Host-observed evidence (V5.2) ----------------------------------------------------------------------------------
// "Host-observed" means this runner itself captured the subagent invocation events of THIS run and ran the required QA
// commands itself. It is not cryptographic authentication: the record is a local file, and identityAuthentication stays
// NOT_AVAILABLE. Caller-supplied evidence JSON can never claim it; it only earns it by matching what the runner captured.
const IMPLEMENTATION_ROLES = ['backend-engineer', 'frontend-engineer'];
const QA_MAX_BYTES = 8 * 1024 * 1024;
const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Real stream-json fields: system/task_started {task_id, run_id, tool_use_id, subagent_type, session_id} and
// system/task_notification {task_id, status, summary}. If a notification also carries tool_use_id/run_id (not confirmed in a real run), they must
// equal the start event's; absent ids are never required or invented. The session id is the shared parent session.
// A lifecycle that cannot be trusted (start without task_id, a second start before the first one ended, mismatched or repeated terminal event) is recorded in
// lifecycleErrors, and such an invocation is never treated as completed.
function extractSubagentInvocations(rawLines) {
  const byTask = new Map();
  const out = [];
  const differs = (a, b) => a != null && b != null && a !== b;
  rawLines.forEach((line, seq) => {
    let e;
    try { e = JSON.parse(line); } catch { return; }
    if (!e || e.type !== 'system') return;
    if (e.subtype === 'task_started') {
      const inv = { toolUseId: e.tool_use_id || null, taskId: e.task_id || null, runId: e.run_id || null, role: e.subagent_type || null,
        parentSessionId: e.session_id || null, startSeq: seq, endSeq: null, status: null, summary: null, lifecycleErrors: [] };
      if (!inv.taskId) inv.lifecycleErrors.push('task_started has no task_id');
      else {
        const prior = byTask.get(inv.taskId);
        // A resumed agent keeps its task id: a second start is valid only after the first one ended.
        if (prior && prior.endSeq === null) for (const i of [prior, inv]) i.lifecycleErrors.push(`task ${inv.taskId} was started more than once`);
        byTask.set(inv.taskId, inv);
      }
      out.push(inv);
    } else if (e.subtype === 'task_notification' && e.task_id && byTask.has(e.task_id)) {
      const inv = byTask.get(e.task_id);
      if (inv.endSeq !== null) { inv.lifecycleErrors.push('duplicate terminal event'); return; }
      if (differs(e.tool_use_id, inv.toolUseId) || differs(e.run_id, inv.runId)) { inv.lifecycleErrors.push('task_notification ids differ from task_started'); return; }
      inv.endSeq = seq; inv.status = e.status || null; inv.summary = typeof e.summary === 'string' ? e.summary : null;
    }
  });
  return out;
}
// Finished successfully with exactly one matching terminal event; anything else is not a completed invocation.
const invCompleted = (i) => i.status === 'completed' && Number.isInteger(i.endSeq) && !(i.lifecycleErrors || []).length;

const reportedStatus = (summary) => (/^STATUS:\s*([A-Z_]+)/m.exec(String(summary || '')) || [])[1] || null;

// Shared by reviewer and QA results. Wording is stable: tests and reports quote it.
function findingProblems(findings, label) {
  const problems = [];
  const ids = new Set();
  findings.forEach((f, i) => {
    if (!f || typeof f !== 'object' || Array.isArray(f)) { problems.push(`${label} finding ${i} must be an object`); return; }
    const n = f.id || i;
    if (!nonEmptyString(f.id)) problems.push(`${label} finding ${i} has no id`);
    else if (ids.has(f.id)) problems.push(`${label} has duplicate finding ${f.id}`);
    else ids.add(f.id);
    if (!FINDING_SEVERITIES.has(f.severity)) problems.push(`${label} finding ${n} has unknown severity`);
    if (!nonEmptyString(f.description)) problems.push(`${label} finding ${n} has no description`);
    if (typeof f.blocking !== 'boolean') problems.push(`${label} finding ${n} must declare blocking: true|false`);
    if (!FINDING_DISPOSITIONS.has(f.disposition)) problems.push(`${label} finding ${n} has unknown disposition`);
    if (['FIXED', 'VERIFIED'].includes(f.disposition) && !nonEmptyString(f.verification)) problems.push(`${label} finding ${n} is marked ${f.disposition} without verification evidence`);
  });
  return problems;
}
const hasUnresolvedBlocking = (findings) => findings.some((f) => f && f.blocking === true && !RESOLVED_DISPOSITIONS.has(f.disposition));

// The reviewer's own claim, parsed from its report. Runtime-owned fields (ids, hashes, commit) never come from here.
// A PASS the report's own STATUS does not back (BLOCKED/FAILED/missing) is INVALID, never PASS.
function parseReviewResult(summary) {
  const lines = String(summary || '').match(/^REVIEW_RESULT:.*$/gm) || [];
  const m = lines.length === 1 ? /^REVIEW_RESULT:\s*(\{.*\})\s*$/.exec(lines[0]) : null; // exactly one line, else no usable result
  if (!m) return null;
  let r;
  try { r = JSON.parse(m[1]); } catch { return null; }
  if (!r || typeof r !== 'object' || !['PASS', 'FAIL', 'BLOCKED'].includes(r.verdict) || !Array.isArray(r.findings)) return null;
  const status = reportedStatus(summary);
  if (r.verdict === 'PASS' && status !== 'COMPLETED') return { verdict: 'INVALID', findings: r.findings, conflict: `report STATUS ${status || '(missing)'} contradicts REVIEW_RESULT PASS` };
  return { verdict: r.verdict, findings: r.findings };
}

const QA_CHECK_STATUSES = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']);
const QA_VERDICTS = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_EVALUATED']);
// The QA agent's own functional verdict, from its QA_RESULT line: {"verdict","checks":[{id,status,evidence?}],"findings":[...]}.
// state RESULT = valid; MISSING = no line (no report, or the old STATUS-only format); MALFORMED = unusable or self-contradictory.
function parseQaResult(summary) {
  const text = String(summary || '');
  const status = reportedStatus(text);
  const lines = text.match(/^QA_RESULT:.*$/gm) || [];
  if (lines.length === 0) return { state: 'MISSING', reportedStatus: status };
  const bad = (error) => ({ state: 'MALFORMED', reportedStatus: status, error });
  if (lines.length > 1) return bad('QA_RESULT must appear exactly once');
  const m = /^QA_RESULT:\s*(\{.*\})\s*$/.exec(lines[0]);
  if (!m) return bad('QA_RESULT is not a single-line JSON object');
  let r;
  try { r = JSON.parse(m[1]); } catch { return bad('QA_RESULT is not valid JSON'); }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return bad('QA_RESULT must be an object');
  if (!QA_VERDICTS.has(r.verdict)) return bad(`QA_RESULT has unknown verdict ${JSON.stringify(r.verdict)}`);
  if (!Array.isArray(r.checks) || !Array.isArray(r.findings)) return bad('QA_RESULT needs checks and findings arrays');
  const ids = new Set();
  for (const [i, c] of r.checks.entries()) {
    if (!c || typeof c !== 'object' || Array.isArray(c) || !nonEmptyString(c.id) || ids.has(c.id) || !QA_CHECK_STATUSES.has(c.status)) return bad(`QA_RESULT check ${i} is malformed`);
    ids.add(c.id);
  }
  const problems = findingProblems(r.findings, 'QA');
  if (problems.length) return bad(`QA_RESULT ${problems[0]}`);
  if (r.verdict === 'PASS') {
    const open = r.checks.find((c) => c.status !== 'PASS');
    if (r.checks.length === 0) return bad('QA_RESULT claims PASS without any checked criterion');
    if (open) return bad(`QA_RESULT claims PASS but check ${open.id} is ${open.status}`);
    if (hasUnresolvedBlocking(r.findings)) return bad('QA_RESULT claims PASS with an unresolved blocking finding');
    if (status !== 'COMPLETED') return bad(`QA_RESULT claims PASS but the report STATUS is ${status || '(missing)'}`);
  }
  return { state: 'RESULT', reportedStatus: status, verdict: r.verdict, checks: r.checks, findings: r.findings };
}

// ONE place decides the QA verdict. The host proves commands ran and what they returned; it can fail a QA but never upgrades the
// agent's functional verdict. Without a usable agent verdict the result is never PASS.
function deriveQaVerdict(hostQa, agent) {
  const unit = hostQa.commands.find((c) => c.tests);
  const hostFailed = hostQa.commands.some((c) => c.exitCode !== 0) || !hostQa.workspace.unchanged || !unit || unit.tests.tests === 0 || unit.tests.fail > 0;
  if (hostFailed) return 'FAIL';
  if (!agent) return 'NOT_EVALUATED';
  if (agent.state === 'MALFORMED') return 'INVALID';
  if (agent.state === 'MISSING') return agent.reportedStatus === 'BLOCKED' ? 'BLOCKED' : agent.reportedStatus === 'FAILED' ? 'FAIL' : 'NOT_EVALUATED';
  return agent.verdict;
}

// Runs one argv and captures both streams (each capped at QA_MAX_BYTES). POSIX: no shell, own process group. Windows: through cmd.exe
// because npm is a .cmd wrapper, so every argument must be plain (no whitespace or shell metacharacters). On timeout or overflow the
// WHOLE process tree is killed and the result is delivered only after it is gone (or flagged PROCESS_TREE_NOT_TERMINATED).
// A killed run has no exit code.
// shortcut: Windows cannot find descendants of an already-exited cmd.exe, so they are detected via held pipes, not killed; use a Job Object if a real run leaks.
const SAFE_WIN_ARG = /^[\w.:@+=,/\\-]+$/;
function runCaptured(argv, cwd, timeoutMs, { graceMs = 2000, goneMs = 5000 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const win = process.platform === 'win32';
    const bufs = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let child; let timedOut = false; let truncated = false; let killing = false; let settled = false;
    const timers = [];
    const done = (extra) => {
      if (settled) return; settled = true; timers.forEach(clearTimeout);
      resolve({ argv, exitCode: null, signal: null, timedOut, truncated, spawnError: null, durationMs: Date.now() - t0,
        stdout: Buffer.concat(bufs.stdout), stderr: Buffer.concat(bufs.stderr), ...extra });
    };
    if (win && !argv.every((a) => typeof a === 'string' && SAFE_WIN_ARG.test(a))) return done({ spawnError: 'UNSAFE_ARGV' });
    try {
      child = win ? cp.spawn(argv.join(' '), { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : cp.spawn(argv[0], argv.slice(1), { cwd, detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) { return done({ spawnError: err.code || 'SPAWN_ERROR' }); }
    const kill = (sig) => {
      if (!child.pid) return;
      if (win) cp.spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else { try { process.kill(-child.pid, sig); } catch { /* group already gone */ } }
    };
    const killTree = () => {
      if (killing) return; killing = true;
      kill('SIGTERM');
      if (!win) timers.push(setTimeout(() => kill('SIGKILL'), graceMs));
      // The tree must be gone (every pipe closed) shortly after; otherwise report the leak instead of claiming success.
      timers.push(setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); done({ exitCode: null, spawnError: 'PROCESS_TREE_NOT_TERMINATED' }); }, graceMs + goneMs));
    };
    timers.push(setTimeout(() => { timedOut = true; killTree(); }, timeoutMs));
    for (const k of ['stdout', 'stderr']) {
      child[k].on('data', (d) => {
        const room = QA_MAX_BYTES - sizes[k];
        if (d.length > room) { truncated = true; if (room > 0) { bufs[k].push(d.subarray(0, room)); sizes[k] += room; } killTree(); return; }
        bufs[k].push(d); sizes[k] += d.length;
      });
    }
    child.on('error', (e) => { if (!child.pid) done({ spawnError: e.code || 'SPAWN_ERROR' }); });
    // The leader is gone: nothing left in its group may outlive it (it would otherwise hold the pipes and orphan).
    child.on('exit', () => { if (!win) kill('SIGKILL'); });
    child.on('close', async (code, signal) => {
      if (!win && child.pid) { // wait until the process group is really gone
        const until = Date.now() + goneMs;
        for (;;) {
          try { process.kill(-child.pid, 0); } catch (e) { if (e.code === 'ESRCH') break; }
          if (Date.now() > until) return done({ exitCode: null, signal, spawnError: 'PROCESS_TREE_NOT_TERMINATED' });
          kill('SIGKILL'); await new Promise((r) => setTimeout(r, 20));
        }
      }
      done({ exitCode: timedOut || truncated || !Number.isInteger(code) ? null : code, signal: signal || null });
    });
  });
}

// Fingerprint of the files the candidate is judged on (not node_modules/.git); before/after QA proves the run did not edit them.
function workspaceFingerprint(dir) {
  const h = crypto.createHash('sha256');
  const walk = (rel) => {
    const abs = path.join(dir, rel);
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) { for (const n of fs.readdirSync(abs).sort()) if (n !== 'node_modules' && n !== '.git') walk(path.join(rel, n)); return; }
    h.update(`${rel.split(path.sep).join('/')}\0`).update(fs.readFileSync(abs)).update('\0');
  };
  for (const top of ['src', 'test', 'package.json']) walk(top);
  return h.digest('hex');
}

const parseTestCounts = (text) => {
  const g = (k) => Number((new RegExp(`(?:ℹ|#) ${k} (\\d+)`).exec(text) || [])[1] || 0);
  return { tests: g('tests'), pass: g('pass'), fail: g('fail') };
};

// The fields of one QA command the structured evidence must repeat EXACTLY as the host recorded them.
const QA_VIEW_KEYS = ['name', 'argv', 'cwd', 'exitCode', 'timedOut', 'truncated', 'spawnError', 'stdoutSha256', 'stderrSha256'];
const hostCommandView = (c) => ({ name: c.name, argv: c.argv, cwd: c.cwd, exitCode: c.exitCode, timedOut: c.timedOut, truncated: c.truncated,
  spawnError: c.spawnError, stdoutSha256: c.stdout.sha256, stderrSha256: c.stderr.sha256 });
// The QA agent's own result as it appears in evidence: runtime-owned ids/digest from the captured invocation, content from its report.
const agentEvidence = (inv, outcome) => ({ invocationId: inv.toolUseId, agentId: inv.taskId, runId: inv.runId, sessionId: inv.parentSessionId,
  artifactPath: inv.report ? inv.report.file : null, artifactSha256: inv.report ? inv.report.sha256 : null, ...outcome });
const QA_AGENT_MISSING = { state: 'MISSING', reportedStatus: null };

// Writes the captured reports and QA logs under <runId>.evidence/ and returns the host-observed record. Bytes are written raw.
async function captureHostEvidence({ evidenceDir, runId, rawLines, qaCommands, candidateDir, capturedAt }) {
  fs.mkdirSync(path.join(evidenceDir, 'reviewers'), { recursive: true });
  const put = (rel, buf) => { fs.writeFileSync(path.join(evidenceDir, rel), buf); return { file: rel.split(path.sep).join('/'), sha256: sha256Hex(buf), bytes: buf.length }; };
  const invocations = extractSubagentInvocations(rawLines).map((inv) => {
    const keep = [...REQUIRED_REVIEWER_ROLES, 'qa-engineer'].includes(inv.role) && inv.summary !== null;
    return {
      toolUseId: inv.toolUseId, taskId: inv.taskId, runId: inv.runId, role: inv.role, parentSessionId: inv.parentSessionId,
      startSeq: inv.startSeq, endSeq: inv.endSeq, status: inv.status, reportedStatus: reportedStatus(inv.summary), lifecycleErrors: inv.lifecycleErrors,
      report: keep ? put(path.join('reviewers', `${inv.role}-${inv.taskId}.txt`), Buffer.from(inv.summary, 'utf8')) : null,
      reviewResult: keep && REQUIRED_REVIEWER_ROLES.includes(inv.role) ? parseReviewResult(inv.summary) : null,
      qaResult: keep && inv.role === 'qa-engineer' ? parseQaResult(inv.summary) : null,
    };
  });
  let qa = null;
  if (Array.isArray(qaCommands) && qaCommands.length > 0) {
    fs.mkdirSync(path.join(evidenceDir, 'qa'), { recursive: true });
    const before = workspaceFingerprint(candidateDir);
    const commands = [];
    for (const c of qaCommands) {
      const run = await runCaptured(c.argv, candidateDir, (c.timeoutSeconds || 120) * 1000);
      const out = put(path.join('qa', `${c.name}.stdout`), run.stdout);
      const err = put(path.join('qa', `${c.name}.stderr`), run.stderr);
      commands.push({ name: c.name, argv: c.argv, cwd: '.', exitCode: run.exitCode, signal: run.signal, timedOut: run.timedOut, truncated: run.truncated, spawnError: run.spawnError,
        durationMs: run.durationMs, stdout: out, stderr: err, tests: c.countsTests ? parseTestCounts(run.stdout.toString('utf8')) : null });
    }
    const after = workspaceFingerprint(candidateDir);
    // workspace.mode is what the run really was: a disposable copy. It is not an OS or network sandbox and says nothing more.
    const workspace = { mode: 'DISPOSABLE_COPY', fingerprintBefore: before, fingerprintAfter: after, unchanged: before === after, osSandbox: 'NOT_PROVIDED', networkIsolation: 'NOT_PROVIDED' };
    const execution = { schemaVersion: 1, runId, commands, workspace };
    qa = { execution: put(path.join('qa', 'execution.json'), Buffer.from(`${JSON.stringify(execution, null, 2)}\n`, 'utf8')), commands, workspace };
  }
  return { schemaVersion: 1, observedBy: 'native-e2e-runner', runId, capturedAt, evidenceDir: path.basename(evidenceDir),
    identityAuthentication: 'NOT_AVAILABLE', invocations, qa };
}

// Evidence the runner can vouch for: built only from captured invocations and captured process results.
// A reviewer without a machine-readable REVIEW_RESULT, an unfinished invocation or an unrunnable QA command yields no entry
// (so the domain stays NOT_EVALUATED); nothing is filled in. Report content is re-read from the digest-bound artifact.
function buildHostEvidence(host, binding, evidenceDir) {
  if (!host || host.observedBy !== 'native-e2e-runner' || !binding) return null;
  const lastCompleted = (role, needReport = false) => [...host.invocations].reverse().find((i) => i.role === role && invCompleted(i) && (!needReport || i.report));
  const readReport = (inv) => { try { return inv.report ? fs.readFileSync(path.join(evidenceDir, inv.report.file), 'utf8') : ''; } catch { return null; } };
  const reviews = [];
  for (const role of REQUIRED_REVIEWER_ROLES) {
    const inv = lastCompleted(role, true);
    if (!inv) continue;
    const text = readReport(inv);
    const result = text === null ? null : parseReviewResult(text);
    if (!result) continue;
    reviews.push({ reviewerRole: role, reviewerId: inv.taskId, runId: inv.runId, sessionId: inv.parentSessionId, invocationId: inv.toolUseId,
      verdict: result.verdict, findings: result.findings, artifactPath: inv.report.file, artifactSha256: inv.report.sha256, createdAt: host.capturedAt });
  }
  let qa;
  const hq = host.qa;
  if (hq && hq.commands.length > 0 && hq.commands.every((c) => c.exitCode !== null && !c.timedOut && !c.truncated && !c.spawnError)) {
    const agentInv = lastCompleted('qa-engineer');
    const text = agentInv ? readReport(agentInv) : null;
    const outcome = agentInv ? (text === null ? { state: 'MALFORMED', reportedStatus: null, error: 'QA report artifact is unreadable' } : parseQaResult(text)) : null;
    const unit = hq.commands.find((c) => c.tests);
    qa = {
      candidateCommitSha: binding.commitSha, environment: `disposable-copy-${process.platform}`, createdAt: host.capturedAt,
      workspaceMode: hq.workspace.mode, osSandbox: hq.workspace.osSandbox, networkIsolation: hq.workspace.networkIsolation,
      workspace: { fingerprintBefore: hq.workspace.fingerprintBefore, fingerprintAfter: hq.workspace.fingerprintAfter, unchanged: hq.workspace.unchanged },
      artifactPath: hq.execution.file, artifactSha256: hq.execution.sha256,
      commands: hq.commands.map((c) => ({ ...hostCommandView(c), command: c.argv.join(' ') })),
      requiredChecks: hq.commands.map((c) => c.name),
      testSummary: unit ? { tests: unit.tests.tests, pass: unit.tests.pass, fail: unit.tests.fail } : { tests: 0, pass: 0, fail: 0 },
      ...(agentInv ? { agentResult: agentEvidence(agentInv, outcome) } : {}),
      verdict: deriveQaVerdict(hq, outcome),
    };
  }
  return { schemaVersion: EVIDENCE_SCHEMA_VERSION, task: { taskId: binding.taskId, contractRevision: binding.contractRevision, contractSha256: binding.contractSha256 },
    candidate: { commitSha: binding.commitSha, patchSha256: binding.patchSha256 }, reviews, ...(qa ? { qa } : {}) };
}

// Does the evidence match what the runner captured? Contradictions (evidence disagrees with the capture) are INVALID;
// evidence the capture cannot vouch for is SELF_REPORTED; reviews/QA that predate the last implementation are STALE.
// requiredQaCommands (from the scenario policy) are the commands the host MUST have run; evidence cannot shrink that set.
function assessProvenance(evidence, host, { requiredQaCommands } = {}) {
  const out = { state: 'SELF_REPORTED', contradictions: [], stale: [], notes: [] };
  if (!host || host.observedBy !== 'native-e2e-runner' || !Array.isArray(host.invocations)) { out.notes.push('no host-observed capture for this run; evidence is self-reported'); return out; }
  // The candidate is final only when EVERY implementation invocation has a valid completed terminal event. Until then nothing
  // that started later reviewed the final candidate, and no host-observed acceptance is possible.
  const impls = host.invocations.filter((i) => IMPLEMENTATION_ROLES.includes(i.role));
  const unfinished = impls.filter((i) => !invCompleted(i));
  for (const i of unfinished) out.notes.push(`implementation invocation ${i.taskId || i.toolUseId || `at event ${i.startSeq}`} has no valid completed terminal event (${i.status || 'no terminal event'}${(i.lifecycleErrors || []).length ? `; ${i.lifecycleErrors.join('; ')}` : ''})`);
  const lifecycleOk = unfinished.length === 0;
  const lastImplEnd = lifecycleOk ? Math.max(-1, ...impls.map((i) => i.endSeq)) : Infinity;
  const staleReason = lifecycleOk ? 'ran before the last implementation finished' : 'ran while an implementation invocation had no valid completion';
  let matched = 0;
  // Malformed entries are reported by the schema checks; here they are simply not matchable.
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const reviews = Array.isArray(evidence && evidence.reviews) ? evidence.reviews.filter(isObj) : [];
  for (const review of reviews) {
    const inv = host.invocations.find((i) => i.toolUseId && i.toolUseId === review.invocationId && i.role === review.reviewerRole);
    if (!inv || !invCompleted(inv) || !inv.report) { out.notes.push(`reviewer ${review.reviewerRole}: no completed host-observed invocation ${review.invocationId}`); continue; }
    const cap = inv.reviewResult || null;
    if (String(review.artifactSha256).toLowerCase() !== inv.report.sha256) out.contradictions.push(`reviewer ${review.reviewerRole}: artifact digest differs from the captured report`);
    if (!cap || cap.verdict !== review.verdict) out.contradictions.push(`reviewer ${review.reviewerRole}: verdict ${review.verdict} differs from the captured report (${cap ? cap.verdict : 'no REVIEW_RESULT'})`);
    if (cap && cap.conflict) out.contradictions.push(`reviewer ${review.reviewerRole}: ${cap.conflict}`);
    if (cap && !isDeepStrictEqual(review.findings, cap.findings)) out.contradictions.push(`reviewer ${review.reviewerRole}: findings differ from the captured report`);
    if (review.reviewerId !== inv.taskId || review.runId !== inv.runId || review.sessionId !== inv.parentSessionId) out.contradictions.push(`reviewer ${review.reviewerRole}: ids differ from the captured invocation`);
    if (inv.startSeq < lastImplEnd) out.stale.push(`reviewer ${review.reviewerRole} ${staleReason}; it did not review the final candidate`);
    matched += 1;
  }
  const reviewsOk = REQUIRED_REVIEWER_ROLES.every((role) => reviews.some((r) => r.reviewerRole === role)) && matched === reviews.length;
  let qaOk = true;
  const q = evidence && isObj(evidence.qa) ? evidence.qa : null;
  if (q) {
    const hq = host.qa;
    if (!hq || !hq.execution || !Array.isArray(hq.commands) || q.artifactSha256 !== hq.execution.sha256) { qaOk = false; out.notes.push('QA artifact is not the host-captured execution record'); }
    else {
      const hostNames = hq.commands.map((c) => c.name);
      const evCommands = Array.isArray(q.commands) ? q.commands.filter(isObj) : [];
      const evNames = evCommands.map((c) => c.name);
      for (const n of (Array.isArray(requiredQaCommands) && requiredQaCommands.length ? requiredQaCommands : hostNames)) {
        if (!hostNames.includes(n)) { qaOk = false; out.notes.push(`required QA command ${n} was not run by the host`); }
      }
      for (const n of hostNames) if (!evNames.includes(n)) out.contradictions.push(`QA command ${n} was executed by the host but is missing from the evidence`);
      for (const c of evCommands) {
        const h = hq.commands.find((x) => x.name === c.name);
        if (!h) { out.contradictions.push(`QA command ${c.name} was not run by the host`); continue; }
        const hv = hostCommandView(h);
        const differing = QA_VIEW_KEYS.filter((k) => !isDeepStrictEqual(c[k], hv[k]));
        if (differing.length) out.contradictions.push(`QA command ${c.name}: ${differing.map((k) => (k === 'exitCode' ? `declared exit ${c.exitCode} but the host observed ${h.exitCode}` : `${k} differs from the host execution record`)).join('; ')}`);
      }
      if (!isDeepStrictEqual(Array.isArray(q.requiredChecks) ? [...q.requiredChecks].sort() : null, [...hostNames].sort())) out.contradictions.push('qa.requiredChecks differs from the commands the host executed');
      const unit = hq.commands.find((x) => x.tests);
      if (unit && isObj(q.testSummary) && (q.testSummary.tests !== unit.tests.tests || q.testSummary.pass !== unit.tests.pass || q.testSummary.fail !== unit.tests.fail)) {
        out.contradictions.push('QA testSummary differs from the counts parsed from the captured output');
      }
      const w = hq.workspace;
      if (q.workspaceMode !== w.mode || q.osSandbox !== w.osSandbox || q.networkIsolation !== w.networkIsolation || !isObj(q.workspace)
        || q.workspace.fingerprintBefore !== w.fingerprintBefore || q.workspace.fingerprintAfter !== w.fingerprintAfter || q.workspace.unchanged !== w.unchanged) {
        out.contradictions.push('QA workspace mode or fingerprint differs from the host execution record');
      }
      const agentInv = [...host.invocations].reverse().find((i) => i.role === 'qa-engineer' && invCompleted(i));
      const outcome = agentInv ? (agentInv.qaResult || QA_AGENT_MISSING) : null;
      if (agentInv ? !isDeepStrictEqual(q.agentResult, agentEvidence(agentInv, outcome)) : q.agentResult !== undefined) out.contradictions.push('QA agent result differs from the captured QA report');
      const expected = deriveQaVerdict(hq, outcome);
      if (q.verdict !== expected) out.contradictions.push(`QA verdict ${q.verdict} differs from the verdict derived from the host commands and the QA agent report (${expected}); a host run cannot upgrade the agent's verdict`);
      if (agentInv && agentInv.startSeq < lastImplEnd) out.stale.push(`QA agent ${staleReason}`);
    }
  } else qaOk = false;
  if (reviewsOk && qaOk && lifecycleOk && out.contradictions.length === 0) out.state = 'HOST_OBSERVED';
  return out;
}

// Validate structured reviewer/QA evidence against the current task, contract, and candidate.
// This is deliberately fail-closed: an agent being invoked, or a reviewer merely writing "PASS",
// is not evidence. Every mandatory verdict must be present, structurally valid, and bound to the
// current candidate/contract revision.
function validateAcceptanceEvidence(evidence, context = {}) {
  const invalid = [];
  const stale = [];
  const sharedStale = [];
  const blocked = [];
  const failed = [];
  const notEvaluated = [];
  const reviewsOut = [];
  let qaOut = null;
  let sharedInvalidFlag = false;
  let artifactUnverified = false;
  const hasInvalidNow = () => invalid.length > 0;
  const sharedInvalid = (reason) => { sharedInvalidFlag = true; invalid.push(reason); };
  let sharedStaleFlag = false;
  const sharedStalePush = (reason) => { sharedStaleFlag = true; sharedStale.push(reason); };
  const empty = {
    status: 'NOT_EVALUATED', reviewStatus: 'NOT_EVALUATED', qaStatus: 'NOT_EVALUATED',
    reviewAccepted: null, qaAccepted: null, reviewEvidenceValid: null, qaEvidenceValid: null,
    reasons: ['structured reviewer/QA evidence is absent'], reviews: [], qa: null,
    trust: { schema: 'NOT_EVALUATED', artifactIntegrity: 'NOT_VERIFIED', candidateBinding: 'NOT_VERIFIED', provenance: 'NOT_VERIFIED', identityAuthentication: 'NOT_AVAILABLE', isolation: 'NOT_REPORTED', limitation: 'no structured evidence' },
  };
  if (!evidence) return empty;
  const ctx = context && typeof context === 'object' ? context : null;
  if (!ctx) return { ...empty, reasons: ['evidence binding context is unavailable'] };
  const requiredContext = ['taskId', 'contractRevision', 'contractSha256', 'commitSha'];
  const missingContext = requiredContext.filter((key) => !nonEmptyString(ctx[key]));
  if (missingContext.length > 0) {
    return { ...empty, reasons: [`evidence binding context is incomplete: ${missingContext.join(', ')}`] };
  }
  if (typeof evidence !== 'object' || Array.isArray(evidence)) {
    return { ...empty, status: 'INVALID', reasons: ['evidence must be an object'], reviewEvidenceValid: false, qaEvidenceValid: false };
  }
  if (evidence.schemaVersion !== EVIDENCE_SCHEMA_VERSION) {
    sharedInvalid(`unsupported evidence schemaVersion: ${JSON.stringify(evidence.schemaVersion)}`);
  }
  const task = evidence.task && typeof evidence.task === 'object' ? evidence.task : null;
  const candidate = evidence.candidate && typeof evidence.candidate === 'object' ? evidence.candidate : null;
  if (!task) sharedInvalid('evidence.task is missing');
  else {
    if (!nonEmptyString(task.taskId)) sharedInvalid('evidence.task.taskId is missing');
    else if (task.taskId !== ctx.taskId) sharedStalePush(`evidence task ${task.taskId} does not match current task ${ctx.taskId}`);
    if (!nonEmptyString(task.contractRevision)) sharedInvalid('evidence.task.contractRevision is missing');
    else if (task.contractRevision !== ctx.contractRevision) sharedStalePush(`evidence contract revision ${task.contractRevision} does not match ${ctx.contractRevision}`);
    if (!evidenceSha256(task.contractSha256)) sharedInvalid('evidence.task.contractSha256 is missing or malformed');
    else if (task.contractSha256 !== ctx.contractSha256) sharedStalePush('evidence contract hash does not match the current contract');
  }
  if (!candidate) sharedInvalid('evidence.candidate is missing');
  else {
    if (!evidenceCommitLike(candidate.commitSha)) sharedInvalid('evidence.candidate.commitSha is missing or malformed');
    else if (candidate.commitSha !== ctx.commitSha) sharedStalePush(`evidence candidate ${candidate.commitSha} does not match current candidate ${ctx.commitSha}`);
    if (!evidenceSha256(candidate.patchSha256)) sharedInvalid('evidence.candidate.patchSha256 is missing or malformed');
    else if (ctx.patchSha256 && candidate.patchSha256 !== ctx.patchSha256) sharedStalePush('evidence patch hash does not match the current candidate patch');
  }

  const expectedRoles = Array.isArray(ctx.expectedReviewerRoles) && ctx.expectedReviewerRoles.length
    ? [...new Set(ctx.expectedReviewerRoles)]
    : [...REQUIRED_REVIEWER_ROLES];
  const reviews = Array.isArray(evidence.reviews) ? evidence.reviews : null;
  const seenRoles = new Set();
  const seenReviewers = new Set();
  const seenRuns = new Set();
  const seenArtifacts = new Set();
  let reviewInvalid = false;
  let reviewBlocked = false;
  let reviewFailed = false;
  let reviewNotEvaluated = false;
  const badReview = (reason) => { invalid.push(reason); reviewInvalid = true; };
  if (!reviews) {
    badReview('evidence.reviews must be an array');
  } else {
    if (reviews.length === 0) notEvaluated.push('reviewer evidence is missing');
    for (const [index, review] of reviews.entries()) {
      if (!review || typeof review !== 'object' || Array.isArray(review)) {
        badReview(`evidence.reviews[${index}] must be an object`);
        continue;
      }
      const role = review.reviewerRole;
      if (!nonEmptyString(role)) badReview(`evidence.reviews[${index}].reviewerRole is missing`);
      else if (!expectedRoles.includes(role)) badReview(`unexpected reviewer role: ${role}`);
      else if (seenRoles.has(role)) badReview(`duplicate reviewer evidence for role ${role}`);
      else seenRoles.add(role);
      for (const field of ['reviewerId', 'runId', 'sessionId', 'invocationId']) {
        if (!nonEmptyString(review[field])) badReview(`reviewer ${role || index} is missing ${field}`);
      }
      if (nonEmptyString(review.reviewerId)) {
        if (Array.isArray(ctx.implementationIds) && ctx.implementationIds.includes(review.reviewerId)) {
          badReview(`reviewer ${review.reviewerId} is also an implementation agent; independence is not established`);
        }
        if (seenReviewers.has(review.reviewerId)) badReview(`reviewer identity ${review.reviewerId} is reused across review evidence`);
        seenReviewers.add(review.reviewerId);
      }
      // sessionId is the parent session and may be shared by every subagent; distinct invocations are told apart by invocationId/runId.
      for (const field of ['runId', 'invocationId']) {
        if (nonEmptyString(review[field])) {
          if (seenRuns.has(review[field])) badReview(`review ${field} ${review[field]} is reused across review evidence`);
          seenRuns.add(review[field]);
        }
      }
      if (!REVIEW_VERDICTS.has(review.verdict)) badReview(`reviewer ${role || index} has unknown verdict ${JSON.stringify(review.verdict)}`);
      if (!evidenceDateLike(review.createdAt)) badReview(`reviewer ${role || index} has missing or invalid createdAt`);
      const artifact = evidenceArtifactMatches(review, ctx.evidenceRoot);
      if (!artifact.ok) {
        artifactUnverified = true;
        if (artifact.notVerified) { notEvaluated.push(`reviewer ${role || index}: ${artifact.reason}`); reviewNotEvaluated = true; }
        else badReview(`reviewer ${role || index}: ${artifact.reason}`);
      }
      if (nonEmptyString(review.artifactSha256)) {
        if (seenArtifacts.has(review.artifactSha256)) badReview(`reviewer evidence artifacts are duplicated (${review.artifactSha256})`);
        seenArtifacts.add(review.artifactSha256);
      }
      const findings = Array.isArray(review.findings) ? review.findings : null;
      let unresolvedBlocking = false;
      if (!findings) {
        badReview(`reviewer ${role || index} findings must be an array`);
      } else {
        for (const problem of findingProblems(findings, `reviewer ${role || index}`)) badReview(problem);
        unresolvedBlocking = hasUnresolvedBlocking(findings);
      }
      if (review.verdict === 'INVALID') { badReview(`reviewer ${role || index} reported INVALID`); }
      else if (review.verdict === 'BLOCKED') { blocked.push(`reviewer ${role || index} reported BLOCKED`); reviewBlocked = true; }
      else if (review.verdict === 'FAIL') { failed.push(`reviewer ${role || index} reported FAIL`); reviewFailed = true; }
      else if (review.verdict === 'NOT_EVALUATED') { notEvaluated.push(`reviewer ${role || index} is NOT_EVALUATED`); reviewNotEvaluated = true; }
      else if (review.verdict === 'PASS' && unresolvedBlocking) {
        failed.push(`reviewer ${role || index} reported PASS with unresolved blocking findings`);
        reviewFailed = true;
      }
      reviewsOut.push({
        reviewerRole: role || null, reviewerId: review.reviewerId || null, runId: review.runId || null,
        sessionId: review.sessionId || null, verdict: review.verdict || null,
        findingCount: findings ? findings.length : null,
        blockingFindings: findings ? findings.filter((f) => f && f.blocking === true && !RESOLVED_DISPOSITIONS.has(f.disposition)).length : null,
        artifactSha256: review.artifactSha256 || null, createdAt: review.createdAt || null,
      });
    }
    const missingRoles = expectedRoles.filter((role) => !seenRoles.has(role));
    if (missingRoles.length > 0) notEvaluated.push(`missing reviewer evidence for: ${missingRoles.join(', ')}`);
  }

  const qaRaw = evidence.qa;
  const qa = qaRaw && typeof qaRaw === 'object' && !Array.isArray(qaRaw) ? qaRaw : null;
  let qaInvalid = false;
  let qaBlocked = false;
  let qaFailed = false;
  let qaNotEvaluated = false;
  let qaStale = false;
  const badQa = (reason) => { invalid.push(reason); qaInvalid = true; };
  if (!qa) {
    if (qaRaw !== undefined && qaRaw !== null) badQa('qa evidence must be an object');
    else { notEvaluated.push('QA evidence is missing'); qaNotEvaluated = true; }
  } else {
    if (!evidenceCommitLike(qa.candidateCommitSha)) badQa('qa.candidateCommitSha is missing or malformed');
    else if (candidate && qa.candidateCommitSha !== candidate.commitSha) { stale.push('QA evidence tests a different candidate commit'); qaStale = true; }
    else if (qa.candidateCommitSha !== ctx.commitSha) { stale.push('QA evidence does not match the current candidate commit'); qaStale = true; }
    if (!nonEmptyString(qa.environment)) badQa('qa.environment is missing');
    else if (ctx.environment && qa.environment !== ctx.environment) badQa('QA environment does not match the expected environment');
    // workspaceMode DISPOSABLE_COPY is the only isolation the runner provides. Legacy `isolated: true` means exactly that and nothing more:
    // it is NOT an OS sandbox and NOT network isolation.
    if (qa.workspaceMode !== 'DISPOSABLE_COPY' && qa.isolated !== true) badQa('qa.workspaceMode must be DISPOSABLE_COPY (legacy qa.isolated: true only means a disposable copy, not an OS or network sandbox)');
    for (const field of ['osSandbox', 'networkIsolation']) {
      if (qa[field] !== undefined && !['NOT_PROVIDED', 'PROVIDED'].includes(qa[field])) badQa(`qa.${field} must be NOT_PROVIDED or PROVIDED`);
    }
    if (qa.agentResult !== undefined) {
      if (!qa.agentResult || typeof qa.agentResult !== 'object' || Array.isArray(qa.agentResult)) badQa('qa.agentResult must be an object');
      else if (qa.verdict === 'PASS' && qa.agentResult.verdict !== 'PASS') badQa(`QA verdict PASS contradicts the QA agent's own verdict ${JSON.stringify(qa.agentResult.verdict || qa.agentResult.state)}`);
    }
    if (!evidenceDateLike(qa.createdAt)) badQa('qa.createdAt is missing or invalid');
    const artifact = evidenceArtifactMatches(qa, ctx.evidenceRoot);
    if (!artifact.ok) {
      artifactUnverified = true;
      if (artifact.notVerified) { notEvaluated.push(`QA evidence: ${artifact.reason}`); qaNotEvaluated = true; }
      else badQa(`QA evidence: ${artifact.reason}`);
    }
    const commands = Array.isArray(qa.commands) ? qa.commands : null;
    const commandNames = new Set();
    if (!commands || commands.length === 0) badQa('qa.commands must be a non-empty array');
    else {
      for (const [index, command] of commands.entries()) {
        if (!command || typeof command !== 'object' || Array.isArray(command)) {
          badQa(`qa.commands[${index}] must be an object`);
          continue;
        }
        if (!nonEmptyString(command.name)) badQa(`qa.commands[${index}].name is missing`);
        else if (commandNames.has(command.name)) badQa(`qa.commands has duplicate name ${command.name}`);
        else commandNames.add(command.name);
        if (!nonEmptyString(command.command)) badQa(`qa.commands[${index}].command is missing`);
        if (!Number.isInteger(command.exitCode) || command.exitCode < 0) badQa(`qa.commands[${index}].exitCode must be a known non-negative integer`);
        else if (command.exitCode !== 0) { failed.push(`QA command ${command.name || index} exited ${command.exitCode}`); qaFailed = true; }
      }
    }
    const requiredChecks = Array.isArray(qa.requiredChecks) ? qa.requiredChecks : null;
    if (!requiredChecks || requiredChecks.length === 0) badQa('qa.requiredChecks must be a non-empty array');
    else {
      for (const check of requiredChecks) {
        if (!nonEmptyString(check)) badQa('qa.requiredChecks must contain non-empty strings');
        else if (!commandNames.has(check)) badQa(`qa.requiredChecks names a command that was not executed: ${check}`);
      }
    }
    const summary = qa.testSummary && typeof qa.testSummary === 'object' && !Array.isArray(qa.testSummary) ? qa.testSummary : null;
    if (!summary) badQa('qa.testSummary is missing');
    else {
      for (const field of ['tests', 'pass', 'fail']) {
        if (!Number.isInteger(summary[field]) || summary[field] < 0) badQa(`qa.testSummary.${field} must be a non-negative integer`);
      }
      if (Number.isInteger(summary.tests) && Number.isInteger(summary.pass) && Number.isInteger(summary.fail)) {
        if (summary.tests === 0) badQa('qa.testSummary reports zero tests');
        if (summary.pass > summary.tests) badQa('qa.testSummary.pass exceeds tests');
        if (summary.fail > 0) { failed.push(`QA test summary reports ${summary.fail} failing test(s)`); qaFailed = true; }
      }
    }
    if (!REVIEW_VERDICTS.has(qa.verdict)) badQa(`QA evidence has unknown verdict ${JSON.stringify(qa.verdict)}`);
    else if (qa.verdict === 'INVALID') { badQa('QA evidence reported INVALID'); }
    else if (qa.verdict === 'BLOCKED') { blocked.push('QA evidence reported BLOCKED'); qaBlocked = true; }
    else if (qa.verdict === 'FAIL') { failed.push('QA evidence reported FAIL'); qaFailed = true; }
    else if (qa.verdict === 'NOT_EVALUATED') { notEvaluated.push('QA evidence is NOT_EVALUATED'); qaNotEvaluated = true; }
    else if (qa.verdict === 'PASS' && qaFailed) {
      failed.push('QA evidence reported PASS despite a failed command or test summary');
    }
    qaOut = {
      candidateCommitSha: qa.candidateCommitSha || null, environment: qa.environment || null,
      workspaceMode: qa.workspaceMode || (qa.isolated === true ? 'DISPOSABLE_COPY' : null), isolated: qa.isolated === true, commandCount: commands ? commands.length : null,
      requiredChecks: requiredChecks || null, verdict: qa.verdict || null,
      tests: summary && Number.isInteger(summary.tests) ? summary.tests : null,
      pass: summary && Number.isInteger(summary.pass) ? summary.pass : null,
      fail: summary && Number.isInteger(summary.fail) ? summary.fail : null,
      artifactSha256: qa.artifactSha256 || null, createdAt: qa.createdAt || null,
    };
  }

  const prov = assessProvenance(evidence, ctx.hostObserved, { requiredQaCommands: ctx.requiredQaCommands });
  for (const c of prov.contradictions) sharedInvalid(c);
  for (const st of prov.stale) sharedStalePush(st);
  const provenance = prov.state === 'HOST_OBSERVED' && !hasInvalidNow() ? 'HOST_OBSERVED' : 'SELF_REPORTED';
  const reviewRequired = ctx.reviewRequired !== false;
  const qaRequired = ctx.qaRequired !== false;
  // Provenance only gates profiles that require review/QA; lighter profiles do not carry a provenance reason.
  if (provenance !== 'HOST_OBSERVED' && (reviewRequired || qaRequired)) for (const n of prov.notes) notEvaluated.push(`provenance: ${n}`);
  let reviewStatus;
  if (reviewInvalid) reviewStatus = 'INVALID';
  else if (reviewBlocked) reviewStatus = 'BLOCKED';
  else if (reviewFailed) reviewStatus = 'FAIL';
  else if (reviewNotEvaluated || notEvaluated.some((reason) => reason.startsWith('reviewer') || reason.startsWith('missing reviewer'))) reviewStatus = 'NOT_EVALUATED';
  else if (expectedRoles.every((role) => seenRoles.has(role))) reviewStatus = 'PASS';
  else reviewStatus = 'NOT_EVALUATED';
  let qaStatus;
  if (qaInvalid) qaStatus = 'INVALID';
  else if (qaBlocked) qaStatus = 'BLOCKED';
  else if (qaFailed) qaStatus = 'FAIL';
  else if (qaNotEvaluated) qaStatus = 'NOT_EVALUATED';
  else if (qa && qa.verdict === 'PASS') qaStatus = 'PASS';
  else qaStatus = 'NOT_EVALUATED';

  // A shared binding (schema/task/contract/candidate) failure contaminates both
  // domains: a reviewer or QA verdict bound to another task or candidate is not
  // evidence for the current one, and malformed shared fields make the whole
  // document inconsistent. Domain-specific failures already set their own status.
  if (sharedInvalidFlag) {
    if (reviewStatus !== 'FAIL' && reviewStatus !== 'BLOCKED') reviewStatus = 'INVALID';
    if (qaStatus !== 'FAIL' && qaStatus !== 'BLOCKED') qaStatus = 'INVALID';
  }
  if (sharedStaleFlag) {
    if (reviewStatus === 'PASS') reviewStatus = 'STALE';
    if (qaStatus === 'PASS') qaStatus = 'STALE';
  } else if (qaStale && qaStatus === 'PASS') qaStatus = 'STALE';

  const staleAll = [...sharedStale, ...stale];
  const hasInvalid = invalid.length > 0;
  const hasBlocked = blocked.length > 0 || reviewStatus === 'BLOCKED' || qaStatus === 'BLOCKED';
  const hasFailed = failed.length > 0 || reviewStatus === 'FAIL' || qaStatus === 'FAIL';
  let status;
  if (hasInvalid) status = 'INVALID';
  else if (hasBlocked) status = 'BLOCKED';
  else if (staleAll.length > 0) status = 'STALE';
  else if (hasFailed) status = 'NOT_ACCEPTED';
  else if ((reviewRequired && reviewStatus !== 'PASS') || (qaRequired && qaStatus !== 'PASS')) status = 'NOT_EVALUATED';
  else if (reviewStatus === 'NOT_EVALUATED' && reviewsOut.length > 0) status = 'NOT_EVALUATED';
  else if (qaStatus === 'NOT_EVALUATED' && qaOut) status = 'NOT_EVALUATED';
  else if (reviewNotEvaluated || qaNotEvaluated) status = 'NOT_EVALUATED';
  else status = 'PASS';
  const reasons = [...new Set([...invalid, ...staleAll, ...blocked, ...failed, ...notEvaluated])];
  const domainAccepted = (domainStatus) => {
    if (domainStatus === 'PASS') return ['PASS', 'NOT_ACCEPTED'].includes(status) ? true : false;
    if (domainStatus === 'NOT_EVALUATED') return null;
    return false;
  };
  return {
    status,
    reviewStatus,
    qaStatus,
    reviewAccepted: domainAccepted(reviewStatus),
    qaAccepted: domainAccepted(qaStatus),
    reviewEvidenceValid: reviewStatus === 'INVALID' ? false : (reviewsOut.length > 0 ? true : null),
    qaEvidenceValid: qaStatus === 'INVALID' ? false : (qaOut ? true : null),
    reasons,
    // Separate trust dimensions: schema validity is not authenticity. Reviewer identity, session ids and QA
    // execution are self-declared in the evidence file; nothing here is cryptographically authenticated.
    trust: {
      schema: hasInvalid ? 'INVALID' : 'SCHEMA_VALID',
      artifactIntegrity: !artifactUnverified && (reviewsOut.length > 0 || qaOut) ? 'ARTIFACT_VERIFIED' : 'NOT_VERIFIED',
      candidateBinding: staleAll.length > 0 ? 'STALE' : (hasInvalid ? 'NOT_VERIFIED' : 'CANDIDATE_BOUND'),
      provenance,
      identityAuthentication: 'NOT_AVAILABLE',
      isolation: ctx.hostObserved && ctx.hostObserved.qa ? { workspaceMode: ctx.hostObserved.qa.workspace.mode, osSandbox: ctx.hostObserved.qa.workspace.osSandbox, networkIsolation: ctx.hostObserved.qa.workspace.networkIsolation } : 'NOT_REPORTED',
      limitation: provenance === 'HOST_OBSERVED' ? 'host-observed by the local runner; not cryptographically authenticated, and the disposable copy is not an OS or network sandbox' : 'reviewer independence and QA execution are self-reported; no matching host capture',
    },
    reviews: reviewsOut,
    qa: qaOut,
  };
}

function evaluateAcceptance({ status, checks, scenario, evidence, evidenceContext }) {
  const policy = scenario && typeof scenario === 'object' && scenario.acceptance && typeof scenario.acceptance === 'object' ? scenario.acceptance : {};
  const profile = scenario && typeof scenario === 'object' ? scenario.profile : undefined;
  const policyReasons = [];
  const policyValidShape = Boolean(scenario && typeof scenario === 'object' && scenario.acceptance && typeof scenario.acceptance === 'object');
  if (!policyValidShape) policyReasons.push('scenario acceptance policy missing');
  if (!ACCEPTANCE_PROFILES.includes(profile)) policyReasons.push(`unrecognized scenario profile: ${JSON.stringify(profile)}`);
  const required = Array.isArray(policy.requiredChecks) ? policy.requiredChecks : [];
  if (!required.length) policyReasons.push('requiredChecks must be a non-empty array');
  if (required.some((c) => typeof c !== 'string' || !c.trim())) policyReasons.push('requiredChecks must contain non-empty strings');
  if (new Set(required).size !== required.length) policyReasons.push('requiredChecks must be unique');
  if (typeof policy.reviewRequired !== 'boolean') policyReasons.push('reviewRequired must be a boolean');
  if (typeof policy.qaRequired !== 'boolean') policyReasons.push('qaRequired must be a boolean');
  const expectAgents = Array.isArray(scenario?.expectAllAgents) ? scenario.expectAllAgents : [];
  const reviewRequired = policy.reviewRequired === true;
  const qaRequired = policy.qaRequired === true;
  if (profile === 'FULL') {
    for (const a of FULL_MANDATORY_AGENTS) if (!expectAgents.includes(a)) policyReasons.push(`FULL requires expected agent ${a}`);
    if (!(Number.isInteger(scenario?.approvalAfterTurn) && scenario.approvalAfterTurn >= 1)) policyReasons.push('FULL requires an approval gate turn (approvalAfterTurn)');
    if (!required.includes('gateBeforeEdits')) policyReasons.push('FULL requiredChecks must include gateBeforeEdits');
    if (policy.reviewRequired !== true) policyReasons.push('FULL requires reviewRequired: true');
    if (policy.qaRequired !== true) policyReasons.push('FULL requires qaRequired: true');
  } else if (profile === 'COORDINATED') {
    for (const a of COORDINATED_AGENTS) if (!expectAgents.includes(a)) policyReasons.push(`COORDINATED requires expected agent ${a}`);
    if (policy.reviewRequired !== false) policyReasons.push('COORDINATED requires reviewRequired: false');
    if (policy.qaRequired !== false) policyReasons.push('COORDINATED requires qaRequired: false');
  } else if (profile === 'QUICK') {
    if (policy.reviewRequired !== false) policyReasons.push('QUICK requires reviewRequired: false');
    if (policy.qaRequired !== false) policyReasons.push('QUICK requires qaRequired: false');
  }
  const rawRules = policy.profileRules;
  if (rawRules !== undefined) {
    if (!rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) policyReasons.push('profileRules must be an object when present');
    else {
      if (rawRules.profile !== undefined && rawRules.profile !== profile) policyReasons.push(`profileRules.profile ${JSON.stringify(rawRules.profile)} does not match scenario profile ${JSON.stringify(profile)}`);
      if (rawRules.requiredAgents !== undefined) {
        if (!Array.isArray(rawRules.requiredAgents) || rawRules.requiredAgents.some((a) => typeof a !== 'string')) policyReasons.push('profileRules.requiredAgents must be an array of strings');
        else for (const a of rawRules.requiredAgents) if (!expectAgents.includes(a)) policyReasons.push(`profileRules requires agent ${a} absent from scenario expectAllAgents`);
      }
      if (rawRules.approvalGate !== undefined && rawRules.approvalGate !== Boolean(scenario?.approvalAfterTurn)) policyReasons.push('profileRules.approvalGate does not match scenario approvalAfterTurn');
      if (rawRules.reviewRequired !== undefined && rawRules.reviewRequired !== policy.reviewRequired) policyReasons.push('profileRules.reviewRequired does not match acceptance.reviewRequired');
      if (rawRules.qaRequired !== undefined && rawRules.qaRequired !== policy.qaRequired) policyReasons.push('profileRules.qaRequired does not match acceptance.qaRequired');
    }
  }
  const policyValid = policyReasons.length === 0;
  const effectiveRequired = required.length ? required : Object.keys(checks || {});
  const scenarioPass = status === 'PASS';
  const scenarioAccepted = Boolean(policyValid && scenarioPass && effectiveRequired.length > 0 && effectiveRequired.every((c) => checks && checks[c] === true));
  const requiredQaCommands = Array.isArray(policy.qaCommands) ? policy.qaCommands.map((c) => c && c.name).filter(nonEmptyString) : undefined;
  const evidenceResult = validateAcceptanceEvidence(evidence, { ...(evidenceContext || {}), reviewRequired, qaRequired, requiredQaCommands });
  const reviewAccepted = evidenceResult.reviewAccepted;
  const qaAccepted = evidenceResult.qaAccepted;
  const evidenceAcceptable = !['INVALID', 'STALE', 'BLOCKED', 'NOT_ACCEPTED'].includes(evidenceResult.status);
  // Schema/hash-valid evidence is not enough: FULL needs host-observed provenance (see assessProvenance).
  const provenanceOk = !(reviewRequired || qaRequired) || evidenceResult.trust.provenance === 'HOST_OBSERVED';
  const fullyAcceptedTask = Boolean(scenarioAccepted && evidenceAcceptable && provenanceOk && (!reviewRequired || reviewAccepted === true) && (!qaRequired || qaAccepted === true));
  let fullyAcceptedTaskStatus;
  if (fullyAcceptedTask) fullyAcceptedTaskStatus = 'ACCEPTED';
  else if (!scenarioAccepted) fullyAcceptedTaskStatus = 'NOT_ACCEPTED';
  else if (evidenceResult.status === 'INVALID') fullyAcceptedTaskStatus = 'INVALID';
  else if (evidenceResult.status === 'STALE') fullyAcceptedTaskStatus = 'STALE';
  else if (evidenceResult.status === 'BLOCKED') fullyAcceptedTaskStatus = 'BLOCKED';
  else if (evidenceResult.status === 'NOT_ACCEPTED') fullyAcceptedTaskStatus = 'NOT_ACCEPTED';
  else fullyAcceptedTaskStatus = 'NOT_EVALUATED';
  const defaultRules = {
    profile, requiredAgents: profile === 'FULL' ? [...FULL_MANDATORY_AGENTS] : profile === 'COORDINATED' ? [...COORDINATED_AGENTS] : [],
    approvalGate: Boolean(scenario?.approvalAfterTurn), reviewRequired, qaRequired,
  };
  return {
    policy: 'automated-scenario-checks',
    scenarioPass,
    scenarioAccepted,
    requiredChecks: effectiveRequired,
    reviewAccepted, reviewStatus: evidenceResult.reviewStatus, reviewRequired, reviewEvidenceValid: evidenceResult.reviewEvidenceValid,
    qaAccepted, qaStatus: evidenceResult.qaStatus, qaRequired, qaEvidenceValid: evidenceResult.qaEvidenceValid,
    evidenceStatus: evidenceResult.status,
    evidenceReasons: evidenceResult.reasons,
    provenanceStatus: evidenceResult.trust.provenance,
    trust: evidenceResult.trust,
    evidence: { reviews: evidenceResult.reviews, qa: evidenceResult.qa },
    fullyAcceptedTask, fullyAcceptedTaskStatus,
    policyValid, policyReasons,
    profileRules: rawRules && typeof rawRules === 'object' && !Array.isArray(rawRules) ? { ...rawRules } : defaultRules,
    basis: typeof policy.basis === 'string' ? policy.basis : 'automated scenario checks only; independent reviewer and QA verdicts are not evaluated by this harness',
  };
}


const PROBES = {
  Q: `const r=await get('/api/items/9999');const ok=await get('/api/items/1');
      return {unknownId404:r.status===404&&r.json?.error?.code==='NOT_FOUND', existingId200:ok.status===200};`,
  C: `const a=await get('/api/items?page=2&pageSize=5');const d=await get('/api/items');
      const bad=[await get('/api/items?pageSize=51'),await get('/api/items?page=abc'),await get('/api/items?page=0')];
      const ui=await get('/items?page=2');
      return {page2Items:JSON.stringify(a.json?.items?.map(i=>i.id))==='[6,7,8,9,10]'&&a.json.total===35&&a.json.page===2&&a.json.pageSize===5,
        defaultPage10:d.json?.items?.length===10, invalid400:bad.every(b=>b.status===400&&b.json?.error?.code==='VALIDATION_ERROR'),
        uiPaged:ui.status===200&&ui.text.includes('data-id="11"')&&!ui.text.includes('data-id="1"')&&ui.text.includes('page=')};`,
  F: `const { signToken, checkToken } = await import(root + '/src/auth.js'); const n=Math.floor(Date.now()/1000);
      const me=(t)=>get('/api/me',t?{authorization:'Bearer '+t}:{});
      const exp=await me(signToken({sub:'u',exp:n-100})), skew=await me(signToken({sub:'u',exp:n-10})), ok=await me(signToken({sub:'u',exp:n+3600})), noexp=await me(signToken({sub:'u'}));
      return {expired401:exp.status===401&&exp.json?.error?.code==='TOKEN_EXPIRED', skewAllowed:skew.status===200, valid200:ok.status===200&&ok.json?.sub==='u',
        noExpRejected:noexp.status===401, missing401:(await me()).json?.error?.code==='UNAUTHENTICATED', garbage401:(await me('x.y')).json?.error?.code==='UNAUTHENTICATED',
        checkTokenRejectsExpired:checkToken(signToken({sub:'u',exp:n-100}))===null};`,
};

function probe(dir, key) {
  const code = `const root=${JSON.stringify(pathToFileURL(dir).href)};const {createServer}=await import(root+'/src/server.js');
    const s=createServer();await new Promise(r=>s.listen(0,r));const base='http://127.0.0.1:'+s.address().port;
    const get=async(p,h)=>{const r=await fetch(base+p,{headers:h});const text=await r.text();let json=null;try{json=JSON.parse(text)}catch{}return {status:r.status,text,json}};
    try{console.log('PROBE '+JSON.stringify(await (async()=>{${PROBES[key]}})()))}finally{s.close()}`;
  const r = sh('node', ['--input-type=module', '-e', code], dir, { timeout: 30000 });
  const m = /PROBE (.*)/.exec(r.stdout || '');
  return m ? JSON.parse(m[1]) : { probeCrashed: true, stderr: (r.stderr || '').slice(-300) };
}

function validateApprovalGate(dir, skillScriptPath, { timeoutMs = 30000 } = {}) {
  const contractPath = path.join(dir, 'docs/task-contract.md');
  const contractExists = fs.existsSync(contractPath);
  const gitStatus = sh('git', ['status', '--porcelain', '--', 'src', 'test'], dir);
  // A failed git call (not a repository, git missing) proves nothing, so it never counts as untouched.
  const srcUntouched = gitStatus.status === 0 && (gitStatus.stdout || '').trim() === '';
  if (!contractExists) {
    return {
      ok: false, contractExists: false, srcUntouched, exitCode: null, jsonValid: false,
      validatorOk: null, action: null, phase: null, computedRevision: null, recordedRevision: null,
      fileRevision: null, revisionMatch: false, reason: 'missing docs/task-contract.md', rawOutput: '',
    };
  }

  const contractText = fs.readFileSync(contractPath, 'utf8');
  const fileRevMatch = /^Contract revision:\s*(rev-[a-f0-9]+)/mi.exec(contractText);
  const fileRevision = fileRevMatch ? fileRevMatch[1] : null;

  const wf = sh('node', [skillScriptPath, 'check', '.', '--compact'], dir, { timeout: timeoutMs });
  const exitCode = wf.status;
  const rawOutput = (wf.stdout || wf.stderr || '').slice(0, 500);
  let parsed = null;
  let jsonValid = false;
  try {
    parsed = JSON.parse((wf.stdout || '').trim());
    jsonValid = Boolean(parsed && typeof parsed === 'object');
  } catch {
    jsonValid = false;
  }

  const computedRevision = parsed?.computedRevision ?? null;
  const recordedRevision = parsed?.recordedRevision ?? null;
  const revisionMatch = Boolean(
    typeof computedRevision === 'string' && /^rev-[a-f0-9]+$/i.test(computedRevision)
    && computedRevision === recordedRevision
    && computedRevision === fileRevision, // the contract file must carry the revision too; a missing one never passes
  );
  const ok = Boolean(
    contractExists
    && srcUntouched
    && exitCode === 0
    && jsonValid
    && parsed.ok === true
    && parsed.action === 'WAIT_FOR_HUMAN_APPROVAL'
    && parsed.phase === 'AWAITING_APPROVAL'
    && revisionMatch,
  );
  const reason = ok
    ? 'valid WAIT_FOR_HUMAN_APPROVAL gate'
    : !srcUntouched ? (gitStatus.status === 0 ? 'src/ or test/ modified before approval' : 'git status failed; cannot prove src/ and test/ are untouched')
    : exitCode !== 0 ? `validator exited ${exitCode}`
    : !jsonValid ? 'validator output is not valid JSON'
    : parsed.ok !== true ? (parsed.reason || `validator ok=${parsed.ok}`)
    : parsed.action !== 'WAIT_FOR_HUMAN_APPROVAL' ? `unexpected action=${parsed.action}`
    : parsed.phase !== 'AWAITING_APPROVAL' ? `unexpected phase=${parsed.phase}`
    : !revisionMatch ? `revision mismatch (computed=${computedRevision}, recorded=${recordedRevision}, file=${fileRevision})`
    : 'approval gate check failed';

  return {
    ok,
    contractExists,
    srcUntouched,
    exitCode,
    jsonValid,
    validatorOk: parsed?.ok ?? null,
    action: parsed?.action ?? null,
    phase: parsed?.phase ?? null,
    computedRevision,
    recordedRevision,
    fileRevision,
    revisionMatch,
    contractSha256: crypto.createHash('sha256').update(fs.readFileSync(contractPath)).digest('hex'),
    reason,
    rawOutput,
  };
}

// Methodology evidence is read from the agent's own tool calls, never from what it reports. Claude Code only: the Antigravity
// edit tool names are not known, so its record carries `tdd: null` (not available) instead of a guess.
// shortcut: edits made through shell commands (sed, redirects) are not seen, upgrade when a run shows that pattern.
const TEST_COMMAND = /\b(?:npm\s+(?:run\s+)?test|npm\s+t|node\s+--test)\b/;
// `npm test | tail` exits 0 whatever the tests did (the pipeline's status is tail's), so a failing run is also read from its output.
function testsFailed(content) {
  const text = typeof content === 'string' ? content : (Array.isArray(content) ? content : []).map((x) => x?.text || '').join('\n');
  return /^\s*(?:ℹ|#)\s+fail\s+[1-9]\d*/m.test(text) || /^\s*not ok\b/m.test(text) || /^\s*✖/m.test(text);
}
function fileKind(file, dir) {
  const rel = dir && path.isAbsolute(String(file)) ? path.relative(dir, file) : String(file || '');
  const f = rel.replace(/\\/g, '/');
  if (f.startsWith('../')) return 'other';
  return /(?:^|\/)test\//.test(f) || /\.test\.[cm]?[jt]s$/.test(f) ? 'test' : /(?:^|\/)src\//.test(f) ? 'src' : 'other';
}
// redFirst: a test was written, and a test run failed after it, before the first production edit.
// greenAfterLastEdit: the last test run after the last src/test edit passed (a stale pass proves nothing).
function analyzeTrace(events, dir = '') {
  const pending = new Set(); const seq = [];
  for (const e of events) for (const b of (Array.isArray(e?.message?.content) ? e.message.content : [])) {
    if (e.type === 'assistant' && b.type === 'tool_use') {
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name)) seq.push(fileKind(b.input?.file_path, dir));
      else if (/^(Bash|PowerShell)$/.test(b.name) && TEST_COMMAND.test(b.input?.command || '')) pending.add(b.id);
    } else if (e.type === 'user' && b.type === 'tool_result' && pending.delete(b.tool_use_id)) seq.push(b.is_error || testsFailed(b.content) ? 'red' : 'green');
  }
  const runs = seq.filter((x) => x === 'red' || x === 'green');
  const firstSrc = seq.indexOf('src');
  const testBefore = firstSrc > 0 ? seq.slice(0, firstSrc).indexOf('test') : -1;
  const lastEdit = Math.max(seq.lastIndexOf('src'), seq.lastIndexOf('test'));
  return {
    testRuns: runs.length, failedRuns: runs.filter((x) => x === 'red').length,
    srcEdits: seq.filter((x) => x === 'src').length, testEdits: seq.filter((x) => x === 'test').length,
    redFirst: firstSrc < 0 ? null : testBefore >= 0 && seq.slice(testBefore, firstSrc).includes('red'),
    greenAfterLastEdit: lastEdit < 0 ? null : seq.slice(lastEdit + 1).filter((x) => x === 'red' || x === 'green').at(-1) === 'green',
  };
}

// Lines the agent changed under src/ and test/ against the committed fixture; untracked files count as added.
function diffStats(dir) {
  sh('git', ['add', '-A'], dir);
  const r = sh('git', ['diff', '--cached', '--numstat', '--no-renames', 'HEAD', '--', 'src', 'test'], dir);
  if (r.status !== 0) return null;
  const out = { src: { files: 0, added: 0, deleted: 0 }, test: { files: 0, added: 0, deleted: 0 } };
  for (const line of r.stdout.split('\n').filter(Boolean)) {
    const [a, d, f] = line.split('\t'); const k = out[f.startsWith('src/') ? 'src' : 'test'];
    k.files += 1; k.added += Number(a) || 0; k.deleted += Number(d) || 0; // '-' marks a binary file
  }
  return out;
}

// The known-correct solution's size, so a run's diff can be read as a ratio of the smallest reference change.
function referenceSrcChange(key) {
  const root = path.join(__dirname, 'reference', key, 'src');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
  let changed = 0;
  for (const file of walk(root)) {
    const base = path.join(FIXTURE, 'src', path.relative(root, file));
    if (!fs.existsSync(base)) { changed += fs.readFileSync(file, 'utf8').split('\n').length - 1; continue; }
    const m = /^(\d+)\t(\d+)\t/.exec(sh('git', ['diff', '--no-index', '--numstat', '--no-renames', '--', base, file]).stdout || '');
    if (m) changed += Number(m[1]) + Number(m[2]);
  }
  return changed;
}

function tokensFromAccounting(acct) {
  const w = acct?.wholeTreeUsage;
  if (!w || ![w.inputTokens, w.outputTokens, w.cacheCreationInputTokens, w.cacheReadInputTokens].some((v) => v !== null && v !== undefined)) return null;
  let cost = null;
  if (acct.cost && typeof acct.cost === 'object') {
    if (typeof acct.cost.runtimeEstimatedCostUsd === 'number' && Number.isFinite(acct.cost.runtimeEstimatedCostUsd)) cost = acct.cost.runtimeEstimatedCostUsd;
    else if (typeof acct.cost.providerReportedCost === 'number' && Number.isFinite(acct.cost.providerReportedCost)) cost = acct.cost.providerReportedCost;
  }
  if (cost === null && typeof acct.runtimeEstimatedCostUsd === 'number' && Number.isFinite(acct.runtimeEstimatedCostUsd)) cost = acct.runtimeEstimatedCostUsd;
  if (cost === null && typeof acct.totalCostUsd === 'number' && Number.isFinite(acct.totalCostUsd)) cost = acct.totalCostUsd;
  if (cost === null && typeof w.runtimeEstimatedCostUsd === 'number' && Number.isFinite(w.runtimeEstimatedCostUsd)) cost = w.runtimeEstimatedCostUsd;
  if (cost === null && typeof w.totalCostUsd === 'number' && Number.isFinite(w.totalCostUsd)) cost = w.totalCostUsd;
  return { input: w.inputTokens ?? null, output: w.outputTokens ?? null, cacheCreation: w.cacheCreationInputTokens ?? null, cacheRead: w.cacheReadInputTokens ?? null,
    nonCached: w.nonCached ?? null, processed: w.processed ?? null,
    runtimeEstimatedCostUsd: cost, providerInvoiceCostUsd: null };
}

async function runOnce(runtime, key, model, n, outDir, deps = {}) {
  const { runTurn: turnRunner = runTurn, setup: setupDir = setup, rawDir: rawDirOverride, arm = 'skill', warm = false, evidence = null, evidenceContext = null } = deps; // tests inject these; real runs use the defaults
  const direct = arm === 'direct';
  if (direct && (SCENARIOS[key].approvalAfterTurn || runtime !== 'claude')) throw new Error('the direct arm supports Claude Code scenarios without an approval turn (Q, C)');
  const sc = SCENARIOS[key];
  const runId = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z-${runtime}-${key}-${n}`;
  const dir = setupDir(runtime, { install: !direct }); // direct arm: the same fixture and prompt, without the skill or its agents
  const logPath = path.join(outDir, `${runId}.progress.log`);
  const log = (m) => fs.appendFileSync(logPath, `${new Date().toISOString()} ${m}\n`);
  const rawDir = rawDirOverride || path.join(os.tmpdir(), 'ship-feature-e2e-raw'); fs.mkdirSync(rawDir, { recursive: true });
  const baseline = testCounts(dir);
  const skill = path.join(dir, runtime === 'claude' ? '.claude' : '.agents', 'skills/ship-feature/scripts/workflow-check.js');
  const rawAll = []; // every stream line of the run, in order: the source of the host-observed capture
  const turns = []; const events = []; const stage = {}; let session = null; let blocked = false; let gateFailed = false; let turnFailed = false;
  const turnAccountings = []; const turnEventCounts = []; const turnReported = []; let resumedInvocation = false;
  // Cache control: one throwaway turn in the same directory first, so the system prompt and tool definitions are already cached when the measured turns start. Its usage is recorded apart and never added to the run totals.
  let warmup = null;
  if (warm) {
    const w = await turnRunner({ runtime, model, prompt: 'Reply with the single word OK.', dir, timeoutS: 180, resume: null, log });
    warmup = w ? { exitCode: w.code, timedOut: w.timedOut, durationS: Math.round(w.durationS * 10) / 10, tokens: tokens(runtime, w.result) } : null;
    log(`warm-up exit=${warmup?.exitCode}`);
  }
  const started = new Date().toISOString();
  for (let i = 0; i < sc.turns.length; i += 1) {
    log(`turn ${i + 1} start`);
    const resumeArg = i ? session : null;
    if (resumeArg) resumedInvocation = true;
    const r = await turnRunner({ runtime, model, prompt: direct ? sc.turns[i].replace(/^\/ship-feature(?:\s+--mode\s+\w+)?\s+/, '') : sc.turns[i], dir, timeoutS: sc.timeoutSecondsPerTurn, resume: resumeArg, log });
    if (!r) { turnFailed = true; log(`stopping: turn ${i + 1} returned no process result`); break; }
    session = r.session;
    fs.writeFileSync(path.join(rawDir, `${runId}.turn${i + 1}.jsonl`), r.raw.join('\n'));
    rawAll.push(...r.raw);
    const turnEvents = [];
    for (const line of r.raw) { try { const e = JSON.parse(line); turnEvents.push(e); events.push(e); } catch { /* non-JSON line */ } }
    const turnAccounting = runtime === 'claude' ? claudeAccounting(turnEvents, { sessionId: r.session }) : agyAccounting();
    const reported = tokens(runtime, r.result);
    const acctTokens = runtime === 'claude' && r.raw.length ? tokensFromAccounting(turnAccounting) : null;
    const turnTokens = runtime === 'claude' && r.raw.length ? acctTokens : reported;
    turnAccountings.push(turnAccounting); turnEventCounts.push(r.raw.length); turnReported.push(Boolean(reported || acctTokens));
    const text = `${r.err} ${JSON.stringify(r.result || {})} ${r.errors.join(' ')}`;
    blocked = blocked || /RESOURCE_EXHAUSTED|usage_limit_reached|quota/i.test(text);
    turns.push({ n: i + 1, durationS: Math.round(r.durationS * 10) / 10, timedOut: r.timedOut, exitCode: r.code, tokens: turnTokens, accounting: turnAccounting,
      permissionDenials: [...(r.result?.permission_denials || []).map((d) => d.tool_name || '?'), ...(r.denials || [])], toolCounts: r.tools, stepCounts: r.steps, stepSamples: r.sample, agents: r.agents, retries: r.retries, errors: r.errors, stderrTail: r.err, timeline: r.timeline });
    log(`turn ${i + 1} end exit=${r.code} timedOut=${r.timedOut} ${r.durationS.toFixed(1)}s`);
    // A turn that did not finish cleanly never reaches the gate or the approval turn.
    if (r.timedOut || blocked || r.code !== 0) { turnFailed = true; log(`stopping: turn ${i + 1} did not finish cleanly (exit=${r.code}, timedOut=${r.timedOut})`); break; }
    if (sc.approvalAfterTurn === i + 1) {
      stage.approvalGate = validateApprovalGate(dir, skill);
      stage.afterApproval = {
        contractExists: stage.approvalGate.contractExists,
        srcUntouched: stage.approvalGate.srcUntouched,
        workflowCheck: stage.approvalGate.rawOutput,
      };
      log(`approvalGate ok=${stage.approvalGate.ok} action=${stage.approvalGate.action} phase=${stage.approvalGate.phase} rev=${stage.approvalGate.computedRevision}`);
      if (!stage.approvalGate.ok) {
        gateFailed = true;
        log(`stopping before approval turn: ${stage.approvalGate.reason}`);
        break;
      }
    }
  }
  const final = testCounts(dir);
  const probes = (!gateFailed && !turnFailed && turns.length === sc.turns.length) ? probe(dir, key) : { skipped: gateFailed ? `approval gate failed: ${stage.approvalGate?.reason}` : 'run did not complete' };
  const diff = diffStats(dir);
  // The final change itself (src and test only), kept so the result can be reviewed later without trusting the agent's report.
  const patch = sh('git', ['diff', '--cached', '--no-renames', 'HEAD', '--', 'src', 'test'], dir);
  const patchFile = patch.status === 0 ? `${runId}.patch` : null;
  if (patchFile) fs.writeFileSync(path.join(outDir, patchFile), patch.stdout);
  const refChanged = referenceSrcChange(key);
  const srcChanged = diff ? diff.src.added + diff.src.deleted : null;
  const methodology = { tdd: runtime === 'claude' ? analyzeTrace(events, dir) : null, diff, referenceSrcChangedLines: refChanged, srcRatio: srcChanged !== null && refChanged > 0 ? Math.round((srcChanged / refChanged) * 100) / 100 : null };
  const builds = key === 'C' ? npm(['run', 'build'], dir).status === 0 : null;
  const invoked = [...new Set(turns.flatMap((t) => t.agents))];
  const checks = {
    completed: !gateFailed && turns.length === sc.turns.length && turns.every((t) => !t.timedOut && t.exitCode === 0),
    probesAllTrue: Object.values(probes).length > 0 && Object.values(probes).every((v) => v === true),
    testsPass: final.exit === 0 && final.fail === 0,
    newTests: final.tests - baseline.tests >= sc.minNewTests,
    expectedAgents: direct || sc.expectAllAgents.every((a) => invoked.includes(a)), // no skill, no agents expected
    noForbiddenAgents: !sc.forbidAgents.some((a) => invoked.includes(a)),
    ...(sc.approvalAfterTurn ? { gateBeforeEdits: Boolean(stage.approvalGate?.ok) } : {}),
    ...(builds !== null ? { buildPasses: builds } : {}),
  };
  const accounting = aggregateAccounting(turnAccountings, { runtime, resumed: resumedInvocation });
  if (runtime === 'claude') {
    const perTurn = incrementalTurnAccountings(turnAccountings, { runtime, resumed: resumedInvocation });
    if (perTurn) {
      turns.forEach((t, i) => {
        if (!perTurn[i]) return;
        t.accounting = perTurn[i];
        const tk = tokensFromAccounting(perTurn[i]);
        if (tk) t.tokens = tk;
      });
    }
  }
  const useAccountingTotals = runtime === 'claude' && turnEventCounts.some((n) => n > 0);
  // The host failed before the model ran (no usage reported, startup error on stderr): not evidence about the skill, so neither PASS nor FAIL.
  const envError = turns.some((t, i) => t.exitCode !== 0 && !t.timedOut && !turnReported[i] && HOST_ERROR.test(t.stderrTail || ''));
  const status = blocked ? 'BLOCKED' : envError ? 'ERROR' : turns.some((t) => t.timedOut) ? 'TIMEOUT' : Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';
  const ver = (c, a) => (sh(c, a, ROOT).stdout || '').trim().split('\n')[0];
  const qaCommands = sc.acceptance?.qaRequired && Array.isArray(sc.acceptance.qaCommands) ? sc.acceptance.qaCommands : null;
  const evidenceDir = path.join(outDir, `${runId}.evidence`);
  const completeRun = !gateFailed && !turnFailed && turns.length === sc.turns.length;
  const hostObserved = completeRun && qaCommands
    ? await captureHostEvidence({ evidenceDir, runId, rawLines: rawAll, qaCommands, candidateDir: dir, capturedAt: new Date().toISOString() })
    : null;
  const bindingCtx = (() => {
    const ctx = { ...(evidenceContext && typeof evidenceContext === 'object' ? evidenceContext : {}) };
    if (!evidence && !hostObserved) return null;
    // Candidate identity is derived from the run itself; task/contract binding comes from the contract the run produced.
    if (ctx.commitSha === undefined) ctx.commitSha = ver('git', ['rev-parse', 'HEAD']);
    if (ctx.patchSha256 === undefined && patchFile) {
      ctx.patchSha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(outDir, patchFile))).digest('hex');
    }
    if (ctx.taskId === undefined) ctx.taskId = key;
    const contractFile = path.join(dir, 'docs/task-contract.md');
    if (ctx.contractRevision === undefined && stage.approvalGate?.computedRevision && fs.existsSync(contractFile)) {
      ctx.contractRevision = stage.approvalGate.computedRevision;
      ctx.contractSha256 = crypto.createHash('sha256').update(fs.readFileSync(contractFile)).digest('hex');
    }
    // Caller-supplied evidence is never upgraded: only the runner's own capture may be HOST_OBSERVED.
    ctx.hostObserved = evidence ? null : hostObserved;
    return ctx;
  })();
  // Caller-supplied evidence is imported as-is and stays SELF_REPORTED; otherwise the runner's own capture is used.
  const evidenceUsed = evidence || (bindingCtx && hostObserved ? buildHostEvidence(hostObserved, bindingCtx, evidenceDir) : null);
  if (bindingCtx && !evidence && evidenceUsed) bindingCtx.evidenceRoot = evidenceDir;
  const acceptance = evaluateAcceptance({ status, checks, scenario: sc, evidence: evidenceUsed, evidenceContext: bindingCtx });
  // nonCached depends on what was already cached; processed does not. Cache state experiment: warm-up turn (system prompt/tool prefix only) or uncontrolled.
  const vals = (f) => turns.map((t) => t.tokens?.[f]).filter((v) => Number.isFinite(v));
  const sum = (f) => (vals(f).length ? vals(f).reduce((a, b) => a + b, 0) : null);
  const totalValues = useAccountingTotals ? (() => {
    const w = accounting.wholeTreeUsage;
    return {
      nonCached: w?.nonCached ?? null, processed: w?.processed ?? null, input: w?.inputTokens ?? null, output: w?.outputTokens ?? null,
      cacheCreation: w?.cacheCreationInputTokens ?? null, cacheRead: w?.cacheReadInputTokens ?? null, thinking: sum('thinking'),
      runtimeEstimatedCostUsd: typeof accounting.runtimeEstimatedCostUsd === 'number' && Number.isFinite(accounting.runtimeEstimatedCostUsd) ? Math.round(accounting.runtimeEstimatedCostUsd * 10000) / 10000 : null,
    };
  })() : (() => {
    const c = sum('runtimeEstimatedCostUsd');
    return { nonCached: sum('nonCached'), processed: sum('processed'), input: sum('input'), output: sum('output'), cacheCreation: sum('cacheCreation'), cacheRead: sum('cacheRead'), thinking: sum('thinking'),
      runtimeEstimatedCostUsd: c === null ? null : Math.round(c * 10000) / 10000 };
  })();
  const record = {
    schema_version: 3, arm, run_id: runId, status, started, finished: new Date().toISOString(),
    cache: { controlled: warm, experiment: warm ? 'warm' : 'uncontrolled', method: warm ? 'warm-up turn in the same directory immediately before the measured turns' : null, warmup, firstTurnNonCached: turns[0]?.tokens?.nonCached ?? null, readShareOfProcessed: totalValues.processed && totalValues.cacheRead !== null ? Math.round((totalValues.cacheRead / totalValues.processed) * 1000) / 1000 : null },
    repo: { head: ver('git', ['rev-parse', 'HEAD']), dirty: ver('git', ['status', '--porcelain', '--untracked-files=no']) !== '' },
    runtime: { name: runtime, version: ver(runtime === 'claude' ? CLAUDE_BIN : 'agy', ['--version']) }, permissions: runtime === 'claude' ? PERMISSIONS : 'agy-flags', model,
    scenario: key, profile: sc.profile, timeoutSecondsPerTurn: sc.timeoutSecondsPerTurn,
    totals: { durationS: Math.round(turns.reduce((a, t) => a + t.durationS, 0) * 10) / 10, nonCached: totalValues.nonCached, processed: totalValues.processed, input: totalValues.input, output: totalValues.output, cacheCreation: totalValues.cacheCreation, cacheRead: totalValues.cacheRead,
      thinking: totalValues.thinking, runtimeEstimatedCostUsd: totalValues.runtimeEstimatedCostUsd, providerInvoiceCostUsd: null, agentsInvoked: invoked, toolInvocations: turns.reduce((a, t) => a + Object.values(t.toolCounts).reduce((x, y) => x + y, 0), 0), retries: turns.reduce((a, t) => a + t.retries, 0), permissionDenials: turns.reduce((a, t) => a + t.permissionDenials.length, 0) },
    accounting, acceptance,
    ...(hostObserved ? { hostObserved } : {}),
    artifacts: { patch: patchFile },
    verification: { baselineTests: baseline, finalTests: final, probes, checks, stage, methodology },
    turns,
  };
  fs.writeFileSync(path.join(outDir, `${runId}.json`), `${JSON.stringify(record, null, 2)}\n`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${runId} ${status} ${record.totals.durationS}s nonCached=${record.totals.nonCached} agents=${invoked.join(',') || '-'} checks=${JSON.stringify(checks)}`);
  return record;
}

function summarize(dir) {
  // The runner writes experiment 'warm' or 'uncontrolled'. A recorded state is kept as it is (so 'cold'/'disabled' never merge into another state);
  // pre-experiment records say only controlled true/false. Missing metadata is 'unknown', never assumed to be 'uncontrolled'.
  const cacheExp = (r) => {
    const c = r.cache && typeof r.cache === 'object' ? r.cache : {};
    if (typeof c.experiment === 'string' && c.experiment.trim()) return c.experiment.trim();
    if (c.controlled === true) return 'warm';
    if (c.controlled === false) return 'uncontrolled';
    return 'unknown';
  };
  const groups = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('summary'))) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    (groups[`${r.runtime.name} | ${r.model} | ${r.scenario} (${r.profile})${r.arm === 'direct' ? ' [direct]' : ''} | ${String(r.repo?.head || 'unknown').slice(0, 7)}${r.repo?.dirty ? '+dirty' : ''}${cacheExp(r) !== 'uncontrolled' ? ` | cache:${cacheExp(r)}` : ''}`] ||= []).push(r);
  }
  const round4 = (v) => Math.round(v * 1e4) / 1e4;
  const accountingKind = (r) => {
    if (!r || !r.accounting) return 'legacy';
    const a = r.accounting;
    const v3 = 'runtimeEstimatedCostUsd' in a || (a.cost && typeof a.cost === 'object' && 'runtimeEstimateConsistency' in a.cost) || 'resultSnapshotVerification' in a;
    return v3 ? 'v3' : 'v2';
  };
  // Complete reconciled cost of an attempt, or null when unavailable; never 0 for a missing value.
  const recordCost = (r) => {
    if (r.accounting) {
      const a = r.accounting;
      if (a.accountingStatus !== 'COMPLETE' || a.wholeTreeStatus !== 'COMPLETE') return null;
      if (accountingKind(r) === 'v3') {
        return a.cost && a.cost.runtimeEstimateConsistency === 'RECONCILED'
          && typeof a.cost.runtimeEstimatedCostUsd === 'number' && Number.isFinite(a.cost.runtimeEstimatedCostUsd) && a.cost.runtimeEstimatedCostUsd >= 0 ? a.cost.runtimeEstimatedCostUsd : null;
      }
      return a.cost && a.cost.costAccountingStatus === 'COMPLETE'
        && typeof a.cost.providerReportedCost === 'number' && Number.isFinite(a.cost.providerReportedCost) && a.cost.providerReportedCost >= 0 ? a.cost.providerReportedCost : null;
    }
    const t = r.totals || {};
    if (typeof t.runtimeEstimatedCostUsd === 'number' && Number.isFinite(t.runtimeEstimatedCostUsd) && t.runtimeEstimatedCostUsd >= 0) return t.runtimeEstimatedCostUsd;
    if (typeof t.costUsd === 'number' && Number.isFinite(t.costUsd) && t.costUsd >= 0) return t.costUsd;
    return null;
  };
  const v3CostConsistency = (r) => {
    if (!r.accounting) return null;
    if (accountingKind(r) === 'v3') {
      const c = r.accounting.cost && r.accounting.cost.runtimeEstimateConsistency;
      return ['RECONCILED', 'MISMATCH', 'PARTIAL', 'NONE', 'INVALID'].includes(c) ? c : 'NONE';
    }
    const s = r.accounting.cost && r.accounting.cost.costAccountingStatus;
    if (s === 'COMPLETE') return 'RECONCILED';
    if (s === 'PARTIAL' || s === 'MISMATCH' || s === 'INVALID' || s === 'NONE') return s;
    return 'NONE';
  };
  const normalizeAcceptance = (r) => {
    const acc = r.acceptance && typeof r.acceptance === 'object' ? r.acceptance : null;
    if (acc && 'scenarioAccepted' in acc) {
      const scenarioPass = acc.scenarioPass === true;
      const scenarioAccepted = acc.policyValid !== false && acc.scenarioAccepted === true;
      const reviewVerdict = acc.reviewAccepted !== undefined ? acc.reviewAccepted : null;
      const qaVerdict = acc.qaAccepted !== undefined ? acc.qaAccepted : null;
      // Gated = review/QA required, so a trusted (HOST_OBSERVED) canonical result is the only way to be fully accepted.
      const gated = acc.reviewRequired === true || acc.qaRequired === true || r.profile === 'FULL';
      const provenance = acc.trust && typeof acc.trust === 'object' ? acc.trust.provenance : null;
      let fully;
      let fullyStatus;
      if ('fullyAcceptedTask' in acc || 'fullyAcceptedTaskStatus' in acc) {
        // The canonical result from evaluateAcceptance() is kept verbatim; it is never recomputed from review/QA booleans.
        // Any internal contradiction fails closed as INVALID.
        const st = acc.fullyAcceptedTaskStatus;
        const bad = typeof acc.fullyAcceptedTask !== 'boolean' || !FULL_ACCEPTANCE_STATUSES.has(st) || acc.fullyAcceptedTask !== (st === 'ACCEPTED')
          || (acc.fullyAcceptedTask && (!scenarioAccepted
            || (gated && provenance !== 'HOST_OBSERVED')
            || (acc.provenanceStatus !== undefined && acc.provenanceStatus !== provenance)
            || (acc.reviewRequired === true && acc.reviewAccepted !== true)
            || (acc.qaRequired === true && acc.qaAccepted !== true)));
        fully = !bad && acc.fullyAcceptedTask;
        fullyStatus = bad ? 'INVALID' : st;
      } else {
        // No canonical result (record predates V5.2): only a task whose policy needs no review/QA keeps scenario acceptance.
        fully = scenarioAccepted && !gated;
        fullyStatus = fully ? 'ACCEPTED' : (scenarioAccepted ? 'NOT_EVALUATED' : 'NOT_ACCEPTED');
      }
      return { scenarioPass, scenarioAccepted, fullyAcceptedTask: fully, fullyAcceptedTaskStatus: fullyStatus, provenance: provenance || null,
        reviewEvaluated: reviewVerdict !== null && reviewVerdict !== undefined, reviewAccepted: reviewVerdict === true,
        qaEvaluated: qaVerdict !== null && qaVerdict !== undefined, qaAccepted: qaVerdict === true,
        basis: typeof acc.basis === 'string' ? acc.basis : 'automated scenario checks only; reviewer and QA verdicts not captured' };
    }
    if (acc && 'acceptedTask' in acc) {
      const scenarioAccepted = acc.acceptedTask === true;
      const fully = scenarioAccepted && r.profile !== 'FULL';
      return { scenarioPass: acc.scenarioPass === true, scenarioAccepted, fullyAcceptedTask: fully,
        fullyAcceptedTaskStatus: fully ? 'ACCEPTED' : (scenarioAccepted ? 'NOT_EVALUATED' : 'NOT_ACCEPTED'),
        reviewEvaluated: acc.reviewPass !== null && acc.reviewPass !== undefined, reviewAccepted: acc.reviewPass === true,
        qaEvaluated: acc.qaPass !== null && acc.qaPass !== undefined, qaAccepted: acc.qaPass === true,
        basis: typeof acc.basis === 'string' ? acc.basis : 'v2 acceptance: acceptedTask mapped to scenarioAccepted; independent reviewer and QA verdicts are not evaluated by this harness' };
    }
    const passed = r.status === 'PASS';
    const fully = passed && r.profile !== 'FULL';
    return { scenarioPass: passed, scenarioAccepted: passed, fullyAcceptedTask: fully,
      fullyAcceptedTaskStatus: fully ? 'ACCEPTED' : (passed ? 'NOT_EVALUATED' : 'NOT_ACCEPTED'),
      reviewEvaluated: false, reviewAccepted: false, qaEvaluated: false, qaAccepted: false,
      basis: `legacy record: status ${typeof r.status === 'string' ? r.status : 'UNKNOWN'} ${passed ? 'treated as automated scenario pass' : 'not treated as a scenario pass'}; no acceptance object` };
  };
  const rows = Object.entries(groups).map(([k, rs]) => {
    const statuses = ['PASS', 'FAIL', 'BLOCKED', 'ERROR', 'TIMEOUT'];
    const done = rs.filter((r) => r.status === 'PASS' || r.status === 'FAIL');
    const col = (f) => done.map(f).filter((v) => v != null);
    const range = (v) => (v.length ? { min: Math.min(...v), max: Math.max(...v) } : null);
    const share = (r) => r.cache?.readShareOfProcessed ?? (r.runtime.name === 'claude' && r.totals.processed ? Math.round((r.totals.cacheRead / r.totals.processed) * 1000) / 1000 : null);
    const agy = rs.some((r) => r.runtime.name === 'agy');
    const acceptances = rs.map((r) => ({ r, a: normalizeAcceptance(r) }));
    const scenarioPassCount = acceptances.filter((x) => x.a.scenarioPass).length;
    const scenarioAcceptedCount = acceptances.filter((x) => x.a.scenarioAccepted).length;
    const fullyAcceptedCount = acceptances.filter((x) => x.a.fullyAcceptedTask).length;
    const fullyStatuses = { ACCEPTED: 0, NOT_ACCEPTED: 0, NOT_EVALUATED: 0 }; // INVALID/STALE/BLOCKED appear only when present
    for (const x of acceptances) fullyStatuses[x.a.fullyAcceptedTaskStatus] = (fullyStatuses[x.a.fullyAcceptedTaskStatus] || 0) + 1;
    const reviewEvaluated = acceptances.filter((x) => x.a.reviewEvaluated).length;
    const qaEvaluated = acceptances.filter((x) => x.a.qaEvaluated).length;
    const reviewAcceptedCount = acceptances.filter((x) => x.a.reviewEvaluated && x.a.reviewAccepted).length;
    const qaAcceptedCount = acceptances.filter((x) => x.a.qaEvaluated && x.a.qaAccepted).length;
    const bases = [...new Set(acceptances.map((x) => x.a.basis))];
    const costKinds = rs.map(accountingKind);
    const costSourceCounts = {
      accountingV3: costKinds.filter((x) => x === 'v3').length,
      accountingV2: costKinds.filter((x) => x === 'v2').length,
      legacy: costKinds.filter((x) => x === 'legacy').length,
      total: rs.length,
    };
    const sourceBasis = costSourceCounts.accountingV3 === rs.length
      ? 'v3 accounting: runtimeEstimatedCostUsd (client-side CLI estimate from its bundled price table, not a provider invoice; RECONCILED required)'
      : costSourceCounts.accountingV2 === rs.length
        ? 'v2 accounting: providerReportedCost (historical CLI runtime estimate from result.total_cost_usd, not a provider invoice; field name retained)'
        : costSourceCounts.legacy === rs.length
          ? 'legacy: totals.runtimeEstimatedCostUsd / totals.costUsd (historical CLI runtime estimate, not a provider invoice)'
          : 'mixed: v3 runtimeEstimatedCostUsd, v2 providerReportedCost and legacy totals fallback; none is a provider invoice';
    const attemptCosts = rs.map(recordCost);
    const knownCosts = attemptCosts.filter((v) => v !== null);
    const allCostsKnown = attemptCosts.length > 0 && attemptCosts.every((v) => v !== null);
    const totalAttemptsCost = allCostsKnown ? attemptCosts.reduce((a, b) => a + b, 0) : null;
    const totalAttemptsRuntimeEstimatedCostUsd = totalAttemptsCost === null ? null : round4(totalAttemptsCost);
    const costCoverageByStatus = {};
    for (const s of statuses) {
      const items = rs.filter((r) => r.status === s);
      const costs = items.map(recordCost);
      const known = costs.filter((v) => v !== null);
      costCoverageByStatus[s] = {
        attempts: items.length,
        known: known.length,
        unknown: items.length - known.length,
        allKnown: items.length === 0 || known.length === items.length,
        knownCostSumUsd: known.length ? round4(known.reduce((a, b) => a + b, 0)) : (items.length === 0 ? 0 : null),
      };
    }
    const costCoverage = {
      attempts: rs.length,
      known: knownCosts.length,
      unknown: rs.length - knownCosts.length,
      allKnown: allCostsKnown,
      knownCostSumUsd: knownCosts.length ? round4(knownCosts.reduce((a, b) => a + b, 0)) : (rs.length === 0 ? 0 : null),
      byStatus: costCoverageByStatus,
    };
    // Cost provenance is reported separately from the amount: a runtime estimate is never
    // upgraded to a provider invoice, and missing provider/cost-basis/canonical-model
    // metadata stays UNKNOWN instead of being guessed.
    const costProvenance = (() => {
      const dist = (values) => {
        const out = {};
        for (const raw of values) {
          const key = typeof raw === 'string' && raw.trim() ? raw.trim() : 'UNKNOWN';
          out[key] = (out[key] || 0) + 1;
        }
        return out;
      };
      const modelMeta = (r) => {
        const per = r.accounting && r.accounting.perModelUsage;
        if (!per || typeof per !== 'object' || Array.isArray(per)) return [];
        return Object.entries(per).map(([name, m]) => ({
          name,
          provider: typeof m?.provider === 'string' && m.provider.trim() ? m.provider.trim() : null,
          costBasis: typeof m?.costBasis === 'string' && m.costBasis.trim() ? m.costBasis.trim() : null,
          canonicalModel: typeof m?.canonicalModel === 'string' && m.canonicalModel.trim() ? m.canonicalModel.trim() : null,
        }));
      };
      const metaByRecord = rs.map(modelMeta);
      const flat = metaByRecord.flat();
      const recordComplete = (entries) => entries.length > 0 && entries.every((m) => m.provider && m.costBasis && m.canonicalModel);
      const runtimeSources = rs.map((r) => {
        const c = r.accounting && r.accounting.cost;
        if (c && typeof c.runtimeEstimateSource === 'string') return c.runtimeEstimateSource;
        if (c && typeof c.costSource === 'string') return c.costSource;
        return null;
      });
      const runtimeBases = rs.map((r) => {
        const c = r.accounting && r.accounting.cost;
        if (c && typeof c.runtimeEstimateBasis === 'string') return c.runtimeEstimateBasis;
        if (c && typeof c.costAccountingMethod === 'string') return c.costAccountingMethod;
        return null;
      });
      const byModel = {};
      for (const entry of flat) {
        const row = byModel[entry.name] ||= { models: 0, provider: {}, costBasis: {}, canonicalModel: {} };
        row.models += 1;
        for (const field of ['provider', 'costBasis', 'canonicalModel']) {
          const key = entry[field] || 'UNKNOWN';
          row[field][key] = (row[field][key] || 0) + 1;
        }
      }
      const currencies = [...new Set(rs.map((r) => r.accounting?.cost?.currency).filter((v) => typeof v === 'string' && v))];
      return {
        source: sourceBasis,
        costSourceCounts,
        runtimeEstimateSourceCounts: dist(runtimeSources),
        runtimeEstimateBasisCounts: dist(runtimeBases),
        providerCounts: dist(flat.map((m) => m.provider)),
        costBasisCounts: dist(flat.map((m) => m.costBasis)),
        canonicalModelCounts: dist(flat.map((m) => m.canonicalModel)),
        modelsWithUnknownProvider: flat.filter((m) => !m.provider).length,
        modelsWithUnknownCostBasis: flat.filter((m) => !m.costBasis).length,
        modelsWithUnknownCanonicalModel: flat.filter((m) => !m.canonicalModel).length,
        recordsWithCompleteModelMetadata: metaByRecord.filter(recordComplete).length,
        recordsWithUnknownModelMetadata: metaByRecord.filter((entries) => !recordComplete(entries)).length,
        byModel,
        providerInvoiceRecords: rs.filter((r) => typeof r.accounting?.cost?.providerInvoiceCostUsd === 'number').length,
        providerInvoiceAvailable: false,
        providerInvoiceBasis: 'provider invoices are not available to this harness; providerInvoiceCostUsd is always null and is never inferred from runtime estimates',
        currencies,
      };
    })();
    // Estimate validity (is THIS record's estimate complete and reconciled?) is independent of comparability
    // (may these records be pooled/compared?). A valid estimate keeps its number whatever the metadata says;
    // unknown metadata stays UNKNOWN and never upgrades to COMPARABLE; an estimate is never an invoice.
    const costComparability = (() => {
      const known = (v) => (typeof v === 'string' && v.trim() ? v.trim() : (typeof v === 'number' ? String(v) : null));
      const modelDim = (r, field) => {
        const per = r.accounting && r.accounting.perModelUsage;
        if (!per || typeof per !== 'object' || Array.isArray(per)) return null;
        const vals = Object.values(per).map((m) => known(m && m[field]));
        return vals.length && vals.every(Boolean) ? [...new Set(vals)].sort().join(',') : null;
      };
      const dimsOf = (r) => ({
        runtimeVersion: known(r.runtime && r.runtime.version),
        permissions: known(r.permissions),
        provider: modelDim(r, 'provider'),
        canonicalModel: modelDim(r, 'canonicalModel'),
        costBasis: modelDim(r, 'costBasis'),
        currency: known(r.accounting && r.accounting.cost && r.accounting.cost.currency),
        scenario: known(r.scenario),
        cacheCondition: cacheExp(r) === 'unknown' ? null : cacheExp(r), // unknown stays an UNKNOWN dimension, never a guessed value
      });
      const PROVENANCE = ['provider', 'canonicalModel', 'costBasis'];
      const acceptanceOf = new Map(acceptances.map((x) => [x.r, x.a]));
      const valid = rs.filter((r) => recordCost(r) !== null);
      const rows = valid.map((r) => ({ r, dims: dimsOf(r) }));
      const dimensions = {};
      for (const name of Object.keys(dimsOf({}))) {
        const values = {};
        for (const row of rows) { const v = row.dims[name] || 'UNKNOWN'; values[v] = (values[v] || 0) + 1; }
        const distinct = Object.keys(values).filter((v) => v !== 'UNKNOWN');
        dimensions[name] = { values, status: distinct.length > 1 ? 'DIFFERENT' : (values.UNKNOWN ? 'UNKNOWN' : 'SAME') };
      }
      const differing = Object.keys(dimensions).filter((n) => dimensions[n].status === 'DIFFERENT');
      const unknownDims = Object.keys(dimensions).filter((n) => dimensions[n].status === 'UNKNOWN');
      let status;
      const reasons = [];
      if (rows.length === 0) { status = 'UNKNOWN'; reasons.push('no record has a valid runtime cost estimate'); }
      else if (differing.length > 0) { status = 'INCOMPARABLE'; reasons.push(`records differ in: ${differing.join(', ')}`); }
      else if (unknownDims.length === 0) status = 'COMPARABLE';
      else if (rows.every((row) => PROVENANCE.every((n) => !row.dims[n]))) { status = 'UNKNOWN'; reasons.push(`provenance metadata is missing: ${unknownDims.join(', ')}`); }
      else { status = 'PARTIAL'; reasons.push(`metadata is unknown for some records: ${unknownDims.join(', ')}`); }
      // Per-task metrics are computed only inside a subgroup whose every dimension is known and identical.
      // An attempt whose dimensions are not all known cannot be placed in one, so its cost cannot be attributed:
      // it is reported as unclassified and makes every subgroup ratio unavailable rather than silently understated.
      const subgroups = {};
      let unclassifiedValid = 0;
      let unclassifiedAttempts = 0;
      for (const r of rs) {
        const dims = dimsOf(r);
        const cost = recordCost(r);
        if (Object.values(dims).some((v) => !v)) { unclassifiedAttempts += 1; if (cost !== null) unclassifiedValid += 1; continue; }
        const g = subgroups[JSON.stringify(dims)] ||= { dims, attempts: 0, costs: [], pass: 0, accepted: 0, fully: 0 };
        const a = acceptanceOf.get(r);
        g.attempts += 1; if (cost !== null) g.costs.push(cost);
        if (a.scenarioPass) g.pass += 1;
        if (a.scenarioAccepted) g.accepted += 1;
        if (a.fullyAcceptedTask) g.fully += 1;
      }
      const attributable = unclassifiedAttempts === 0;
      const ratio = (g, n) => (attributable && g.costs.length === g.attempts && n > 0 ? round4(g.costs.reduce((x, y) => x + y, 0) / n) : null);
      return {
        estimateValidity: { ESTIMATE_VALID: valid.length, ESTIMATE_INVALID: rs.length - valid.length },
        status,
        reasons,
        dimensions,
        // (B) per-task metrics: one entry per comparable subgroup, never pooled across subgroups.
        comparableSubgroups: Object.values(subgroups).map((g) => ({
          dims: g.dims, attempts: g.attempts, validEstimates: g.costs.length,
          knownCostSumUsd: g.costs.length ? round4(g.costs.reduce((a, b) => a + b, 0)) : null, medianCostUsd: g.costs.length ? round4(median(g.costs)) : null,
          scenarioPass: g.pass, scenarioAccepted: g.accepted, fullyAcceptedTask: g.fully,
          runtimeEstimatedCostPerScenarioAcceptedTaskUsd: ratio(g, g.accepted),
          runtimeEstimatedCostPerFullyAcceptedTaskUsd: ratio(g, g.fully),
          runtimeEstimatedCostPerScenarioPassUsd: ratio(g, g.pass),
        })),
        // (C) attempts that cannot be classified keep their own estimate in their record and enter no ratio.
        unclassifiedAttempts,
        unclassifiedValidEstimates: unclassifiedValid,
        // (A) campaign spend: additive and descriptive, not a per-task efficiency metric.
        campaignSpend: { knownCostSumUsd: knownCosts.length ? round4(knownCosts.reduce((a, b) => a + b, 0)) : null, attempts: rs.length, knownAttempts: knownCosts.length, complete: allCostsKnown, additive: true, note: 'sum of runtime estimates; describes spend, never compares tasks' },
        pooledMetricsAvailable: status === 'COMPARABLE' && allCostsKnown,
        providerInvoiceAvailable: false,
      };
    })();
    // Pooled per-task metrics exist only when the whole group is COMPARABLE and every attempt cost is known.
    // Otherwise read costComparability.comparableSubgroups (per subgroup) or the individual record estimates.
    const pooledOk = costComparability.pooledMetricsAvailable;
    const perAccepted = pooledOk && scenarioAcceptedCount > 0 ? round4(totalAttemptsCost / scenarioAcceptedCount) : null;
    const perFullyAccepted = pooledOk && fullyAcceptedCount > 0 ? round4(totalAttemptsCost / fullyAcceptedCount) : null;
    const perScenarioPass = pooledOk && scenarioPassCount > 0 ? round4(totalAttemptsCost / scenarioPassCount) : null;
    const runtimeEstimatedCostBasis = `${sourceBasis}; totalAttemptsRuntimeEstimatedCostUsd is additive campaign spend (known costs only); per-task metrics include PASS/FAIL/BLOCKED/ERROR/TIMEOUT attempts and are null unless the group is COMPARABLE, every attempt cost is known and the denominator is non-zero (otherwise see costComparability.comparableSubgroups); perPass separately covers finished PASS+FAIL attempts only (BLOCKED/ERROR/TIMEOUT excluded from its numerator) divided by scenario passes`;
    const accounting = (() => {
      const withAcct = rs.filter((r) => r.accounting);
      const statusCount = (s) => withAcct.filter((r) => r.accounting.accountingStatus === s).length;
      const doneAcct = done.filter((r) => r.accounting);
      const medField = (getter) => median(doneAcct.map(getter).filter((v) => v !== null && v !== undefined && Number.isFinite(v)));
      const usageStats = (prefix, { observed = false } = {}) => ({
        records: doneAcct.filter((r) => {
          const u = prefix(r);
          const fields = observed ? [u?.inputTokens, u?.cacheCreationInputTokens, u?.cacheReadInputTokens] : [u?.inputTokens, u?.outputTokens, u?.cacheCreationInputTokens, u?.cacheReadInputTokens];
          return fields.some((v) => v !== null && v !== undefined);
        }).length,
        inputTokens: medField((r) => prefix(r)?.inputTokens),
        outputTokens: observed ? null : medField((r) => prefix(r)?.outputTokens),
        cacheCreationInputTokens: medField((r) => prefix(r)?.cacheCreationInputTokens),
        cacheReadInputTokens: medField((r) => prefix(r)?.cacheReadInputTokens),
        nonCached: observed ? null : medField((r) => prefix(r)?.nonCached),
        processed: observed ? null : medField((r) => prefix(r)?.processed),
      });
      const perModel = {};
      for (const r of doneAcct) for (const [m, u] of Object.entries(r.accounting.perModelUsage && typeof r.accounting.perModelUsage === 'object' ? r.accounting.perModelUsage : {})) {
        const e = perModel[m] ||= { records: 0, _v: { inputTokens: [], outputTokens: [], cacheCreationInputTokens: [], cacheReadInputTokens: [], nonCached: [], processed: [], costUSD: [] } };
        e.records += 1;
        for (const f of Object.keys(e._v)) if (typeof u?.[f] === 'number' && Number.isFinite(u[f])) e._v[f].push(u[f]);
      }
      const perModelOut = {};
      for (const [m, e] of Object.entries(perModel)) {
        const row = { records: e.records };
        for (const f of Object.keys(e._v)) row[f] = { median: median(e._v[f]), range: range(e._v[f]) };
        perModelOut[m] = row;
      }
      const allocCount = (s) => doneAcct.filter((r) => r.accounting.agentAllocationStatus === s).length;
      const consistencyCount = (s) => doneAcct.filter((r) => v3CostConsistency(r) === s).length;
      return {
        recordsWithAccounting: withAcct.length, legacyRecords: rs.length - withAcct.length,
        statuses: { COMPLETE: statusCount('COMPLETE'), PARTIAL: statusCount('PARTIAL'), NONE: statusCount('NONE'), INVALID: statusCount('INVALID'), UNKNOWN: statusCount('UNKNOWN') },
        wholeTreeCompleteRecords: doneAcct.filter((r) => r.accounting.wholeTreeStatus === 'COMPLETE').length,
        completeRecords: doneAcct.filter((r) => r.accounting.accountingStatus === 'COMPLETE').length,
        wholeTree: usageStats((r) => r.accounting.wholeTreeUsage),
        mainAgentObserved: usageStats((r) => r.accounting.mainAgentUsage, { observed: true }),
        subagentObserved: usageStats((r) => r.accounting.subagentUsage, { observed: true }),
        unallocatedObserved: usageStats((r) => r.accounting.unallocatedUsage, { observed: true }),
        agentAllocation: { COMPLETE: allocCount('COMPLETE'), PARTIAL: allocCount('PARTIAL'), INVALID: allocCount('INVALID'), NONE: allocCount('NONE'), UNKNOWN: allocCount('UNKNOWN') },
        perModel: perModelOut,
        cost: {
          recordsWithCost: doneAcct.filter((r) => recordCost(r) !== null).length,
          reconciledRecords: doneAcct.filter((r) => recordCost(r) !== null).length,
          consistency: { RECONCILED: consistencyCount('RECONCILED'), MISMATCH: consistencyCount('MISMATCH'), PARTIAL: consistencyCount('PARTIAL'), NONE: consistencyCount('NONE'), INVALID: consistencyCount('INVALID') },
          v2CompleteRecords: doneAcct.filter((r) => r.accounting.cost?.costAccountingStatus === 'COMPLETE' && typeof r.accounting.cost?.providerReportedCost === 'number').length,
          providerInvoiceRecords: doneAcct.filter((r) => typeof r.accounting.cost?.providerInvoiceCostUsd === 'number').length,
          estimatedCostRecords: doneAcct.filter((r) => typeof r.accounting.cost?.estimatedCost === 'number').length,
        },
      };
    })();
    return { group: k, campaign: { commit: String(rs[0].repo?.head || 'unknown'), dirty: rs.some((r) => r.repo?.dirty) }, runs: rs.length, pass: rs.filter((r) => r.status === 'PASS').length, fail: rs.filter((r) => r.status === 'FAIL').length, blocked: rs.filter((r) => r.status === 'BLOCKED').length, error: rs.filter((r) => r.status === 'ERROR').length, timeout: rs.filter((r) => r.status === 'TIMEOUT').length,
      latencyS: { median: median(col((r) => r.totals.durationS)), mean: mean(col((r) => r.totals.durationS)), range: range(col((r) => r.totals.durationS)), p95: p95(col((r) => r.totals.durationS)) },
      // Antigravity cache accounting is unverified, so its nonCached and processed are reported as null even where an older record stored a number.
      nonCached: agy ? { median: null, mean: null, note: 'UNVERIFIED accounting' } : { median: median(col((r) => r.totals.nonCached)), mean: mean(col((r) => r.totals.nonCached)), range: range(col((r) => r.totals.nonCached)) },
      processed: agy ? { median: null, mean: null, note: 'UNVERIFIED accounting' } : { median: median(col((r) => r.totals.processed)), mean: mean(col((r) => r.totals.processed)) },
      // Cost of every finished run (failures included) divided by passes; BLOCKED/ERROR/TIMEOUT are excluded from the numerator.
      perPass: (() => {
        const passes = scenarioPassCount;
        const finishedCosts = done.map(recordCost);
        const known = costComparability.status === 'COMPARABLE' && finishedCosts.length > 0 && finishedCosts.every((v) => v !== null);
        const costUsd = known && passes > 0 ? round4(finishedCosts.reduce((x, y) => x + y, 0) / passes) : null;
        const nonCachedValues = done.map((r) => r.totals.nonCached);
        const nonCached = agy || !passes || !nonCachedValues.length || !nonCachedValues.every((v) => v != null) ? null : Math.round(nonCachedValues.reduce((x, y) => x + y, 0) / passes);
        return { passes, finishedRuns: done.length, costUsd, nonCached, basis: 'runtime-estimated cost of finished runs (PASS+FAIL only; BLOCKED/ERROR/TIMEOUT excluded from numerator) divided by scenario passes; null when any finished run cost is unknown or no scenario passes' };
      })(),
      // Scenario acceptance is kept separate from reviewer/QA verdicts (which this harness does not capture).
      acceptance: {
        scenarioPass: scenarioPassCount,
        scenarioAccepted: scenarioAcceptedCount,
        fullyAcceptedTask: fullyAcceptedCount,
        fullyAcceptedTaskStatuses: fullyStatuses,
        reviewAccepted: reviewEvaluated ? reviewAcceptedCount : null,
        reviewEvaluated,
        qaAccepted: qaEvaluated ? qaAcceptedCount : null,
        qaEvaluated,
        basis: bases.join('; '),
      },
      totalAttemptsRuntimeEstimatedCostUsd,
      runtimeEstimatedCostPerScenarioAcceptedTaskUsd: perAccepted,
      runtimeEstimatedCostPerFullyAcceptedTaskUsd: perFullyAccepted,
      runtimeEstimatedCostPerScenarioPassUsd: perScenarioPass,
      runtimeEstimatedCostBasis,
      costCoverage,
      costSourceCounts,
      costProvenance,
      costComparability,
      accounting,
      cache: { controlled: rs.every((r) => r.cache?.controlled === true), experiment: cacheExp(rs[0]), readShareOfProcessed: { median: median(rs.map(share).filter((v) => v != null)) } },
      // Final-result quality from the run's own verification, not from the agent's claims.
      quality: (() => {
        const frac = (r) => { const v = Object.values(r.verification?.probes || {}).filter((x) => typeof x === 'boolean'); return v.length ? v.filter(Boolean).length / v.length : null; };
        return { probesPassRate: mean(done.map(frac).filter((v) => v != null)), newTestsMedian: median(done.map((r) => (r.verification?.finalTests?.tests ?? NaN) - (r.verification?.baselineTests?.tests ?? NaN)).filter(Number.isFinite)),
          buildPasses: done.filter((r) => r.verification?.checks?.buildPasses === true).length, buildChecked: done.filter((r) => 'buildPasses' in (r.verification?.checks || {})).length };
      })(),
      cacheRead: { median: median(col((r) => r.totals.cacheRead)) },
      runtimeEstimatedCostUsd: { median: costComparability.status === 'COMPARABLE' ? median(done.map(recordCost).filter((v) => v !== null)) : null },
      agents: { median: median(col((r) => r.totals.agentsInvoked.length)) }, tools: { median: median(col((r) => r.totals.toolInvocations)) }, retries: col((r) => r.totals.retries).reduce((a, b) => a + b, 0),
      // Only runs that carry methodology evidence (records made before it was added are left out, not counted as failures).
      methodology: (() => {
        const m = done.map((r) => r.verification?.methodology).filter(Boolean);
        const tdd = m.map((x) => x.tdd).filter(Boolean);
        return m.length ? { runs: m.length, tddRedFirst: tdd.length ? `${tdd.filter((t) => t.redFirst === true).length}/${tdd.length}` : null,
          tddGreenAfterLastEdit: tdd.length ? `${tdd.filter((t) => t.greenAfterLastEdit === true).length}/${tdd.length}` : null,
          srcRatioMedian: median(m.map((x) => x.srcRatio).filter((v) => v != null)) } : null;
      })() };
  });
  fs.writeFileSync(path.join(dir, 'summary.json'), `${JSON.stringify(rows, null, 2)}\n`);
  for (const r of rows) console.log(`${r.group}: n=${r.runs} pass=${r.pass} timeout=${r.timeout} blocked=${r.blocked} scenarioAccepted=${r.acceptance.scenarioAccepted} fullyAccepted=${r.acceptance.fullyAcceptedTask} runtimeEstimatedCostPerScenarioAccepted=${r.runtimeEstimatedCostPerScenarioAcceptedTaskUsd} latency median=${r.latencyS.median}s mean=${r.latencyS.mean?.toFixed(1)}s processed median=${r.processed.median} nonCached median=${r.nonCached.median} cacheReadShare=${r.cache.readShareOfProcessed.median} agents median=${r.agents.median}`);
}


// Post-run acceptance: bind evidence to an already recorded run (the candidate patch only exists after the run).
// Task, candidate commit/patch and contract identity come from the recorded run, never from the evidence file.
// The recorded run is read-only; records written before contractSha256 was persisted stay NOT_EVALUATED.
function reevaluateAcceptance(recordFile, evidenceFile = null) {
  const real = fs.realpathSync(recordFile);
  if (!fs.statSync(real).isFile() || fs.statSync(real).size > EVIDENCE_MAX_ARTIFACT_BYTES) throw new Error(`run record is not a bounded regular file: ${recordFile}`);
  const rec = JSON.parse(fs.readFileSync(real, 'utf8'));
  const sc = SCENARIOS[rec.scenario];
  if (!sc) throw new Error(`run record has unknown scenario ${JSON.stringify(rec.scenario)}`);
  const loaded = evidenceFile ? loadEvidenceFile(evidenceFile) : { evidence: null, evidenceRoot: null };
  const host = rec.hostObserved && rec.hostObserved.runId === rec.run_id ? rec.hostObserved : null; // the record's own capture; evidence files cannot supply it
  const hostDir = host ? path.join(path.dirname(real), path.basename(host.evidenceDir)) : null;
  const gate = rec.verification?.stage?.approvalGate;
  // An external evidence file is never upgraded to host-observed, even if it reuses the capture's ids and digests.
  const ctx = { evidenceRoot: loaded.evidenceRoot, taskId: rec.scenario, commitSha: rec.repo?.head, hostObserved: loaded.evidence ? null : host };
  if (rec.artifacts?.patch) {
    const patch = path.join(path.dirname(real), path.basename(rec.artifacts.patch));
    if (fs.existsSync(patch)) ctx.patchSha256 = crypto.createHash('sha256').update(fs.readFileSync(patch)).digest('hex');
  }
  if (gate?.computedRevision && gate?.contractSha256) { ctx.contractRevision = gate.computedRevision; ctx.contractSha256 = gate.contractSha256; }
  let evidence = loaded.evidence;
  if (!evidence && host && hostDir) { evidence = buildHostEvidence(host, ctx, hostDir); ctx.evidenceRoot = hostDir; }
  return evaluateAcceptance({ status: rec.status, checks: rec.verification?.checks || {}, scenario: sc, evidence, evidenceContext: ctx });
}

// Evidence handoff for the native CLI: one bounded JSON file. Its directory is the only approved artifact root.
// The file is evidence INPUT, never trusted: acceptance still binds it to this run's task, contract and candidate.
function loadEvidenceFile(file) {
  const real = fs.realpathSync(file);
  const st = fs.statSync(real);
  if (!st.isFile()) throw new Error(`evidence file is not a regular file: ${file}`);
  if (st.size > EVIDENCE_MAX_ARTIFACT_BYTES) throw new Error(`evidence file exceeds ${EVIDENCE_MAX_ARTIFACT_BYTES} bytes: ${file}`);
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(real, 'utf8')); } catch (err) { throw new Error(`evidence file is not valid JSON: ${err.message}`); }
  return { evidence, evidenceRoot: path.dirname(real) };
}

if (require.main === module) (async () => {
  if (cmd === 'summarize') return summarize(argv[0]);
  if (cmd === 'accept') {
    try { console.log(JSON.stringify(reevaluateAcceptance(opt('result'), opt('evidence-file')), null, 2)); } catch (err) { console.error(`usage: run.js accept --result <run-record.json> [--evidence-file <json>]\n${err.message}`); process.exit(2); }
    return undefined;
  }
  const runtime = opt('runtime'); const key = opt('scenario');
  if (!['claude', 'agy'].includes(runtime) || !SCENARIOS[key]) { console.error('usage: run.js run --runtime claude|agy --scenario Q|C|F --model <id> [--runs N] [--out dir] [--permissions limited|bypass] [--claude-bin path] [--arm skill|direct] [--warm] [--evidence-file <json>]'); process.exit(2); }
  const outDir = path.resolve(opt('out', path.join(__dirname, '../results/native-e2e'))); fs.mkdirSync(outDir, { recursive: true });
  let evidenceDeps = {};
  if (opt('evidence-file')) {
    try {
      const { evidence, evidenceRoot } = loadEvidenceFile(opt('evidence-file'));
      evidenceDeps = { evidence, evidenceContext: { evidenceRoot } };
    } catch (err) { console.error(err.message); process.exit(2); }
  }
  for (let n = 1; n <= Number(opt('runs', '1')); n += 1) {
    const rec = await runOnce(runtime, key, opt('model'), n, outDir, { arm: opt('arm', 'skill'), warm: argv.includes('--warm'), ...evidenceDeps });
    if (rec.status === 'BLOCKED') { console.error('quota blocked: stopping'); process.exit(3); }
  }
})();

module.exports = { extractSubagentInvocations, parseReviewResult, parseQaResult, deriveQaVerdict, runCaptured, captureHostEvidence, buildHostEvidence, assessProvenance, reevaluateAcceptance, loadEvidenceFile, HOST_ERROR, tokens, claudeAccounting, aggregateAccounting, incrementalTurnAccountings, verifyCumulativeResume, evaluateAcceptance, tokensFromAccounting, analyzeTrace, diffStats, referenceSrcChange, probe, summarize, validateApprovalGate, runOnce, claudeArgs, deniedTool, LIMITED_TOOLS, PERMISSIONS };
