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
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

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
function tokens(runtime, r) {
  if (!r || typeof r !== 'object') return null;
  const n = (x) => (Number.isInteger(x) && x >= 0 ? x : null);
  if (runtime === 'claude') {
    const models = r.modelUsage && typeof r.modelUsage === 'object' ? Object.values(r.modelUsage).filter((m) => m && typeof m === 'object') : [];
    let t;
    if (models.length) {
      const agg = (k) => { const v = models.map((m) => n(m[k])); return v.every((x) => x !== null) ? v.reduce((a, b) => a + b, 0) : null; };
      t = { input: agg('inputTokens'), output: agg('outputTokens'), cacheCreation: agg('cacheCreationInputTokens'), cacheRead: agg('cacheReadInputTokens') };
    } else if (r.usage && typeof r.usage === 'object') {
      const u = r.usage;
      t = { input: n(u.input_tokens), output: n(u.output_tokens), cacheCreation: n(u.cache_creation_input_tokens), cacheRead: n(u.cache_read_input_tokens) };
    } else return null;
    const all = Object.values(t).every((v) => v !== null);
    return { ...t, nonCached: all ? t.input + t.output + t.cacheCreation : null, processed: all ? t.input + t.output + t.cacheCreation + t.cacheRead : null, costUsd: typeof r.total_cost_usd === 'number' ? r.total_cost_usd : null };
  }
  const u = r.usage;
  if (!u || typeof u !== 'object') return null;
  return { input: n(u.input_tokens), output: n(u.output_tokens), thinking: n(u.thinking_tokens), cacheRead: n(u.cache_read_tokens), nonCached: null, processed: null, costUsd: null, accounting: 'UNVERIFIED' };
}

// ---- Whole-tree accounting, cost contract and acceptance ------------------------------------------------
// Contract: mainAgentUsage and subagentUsage are observed from deduped assistant.message.usage events; wholeTreeUsage,
// perModelUsage and provider cost come from the result event's cumulative modelUsage/total_cost_usd aggregate. The
// observed split is compared with the aggregate instead of being added to it. Missing/unverifiable values stay null.
const usageNull = () => ({ inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, nonCached: null, processed: null });
const usageFromParts = ({ inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens }) => {
  const all = [inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens].every((v) => v !== null);
  return { inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens,
    nonCached: all ? inputTokens + outputTokens + cacheCreationInputTokens : null,
    processed: all ? inputTokens + outputTokens + cacheCreationInputTokens + cacheReadInputTokens : null };
};
const zeroUsage = () => ({ inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, nonCached: 0, processed: 0 });
const unknownCost = (over = {}) => ({ providerReportedCost: null, estimatedCost: null, costScope: null, costAccountingStatus: 'UNKNOWN', costAccountingMethod: null, costSource: null, currency: 'USD', reasons: [], ...over });
const emptyAccounting = (runtime = 'claude') => ({
  scope: 'whole-tree', runtime, turnCount: null, sessionId: null, sessionIds: [], sessionIdentity: 'MISSING',
  accountingStatus: runtime === 'claude' ? 'NONE' : 'UNKNOWN',
  wholeTreeStatus: runtime === 'claude' ? 'NONE' : 'UNKNOWN',
  agentAllocationStatus: runtime === 'claude' ? 'NONE' : 'UNKNOWN',
  schemaValidity: runtime === 'claude' ? 'NONE' : 'UNKNOWN',
  accountingValidity: runtime === 'claude' ? 'NONE' : 'UNKNOWN',
  aggregationCompleteness: runtime === 'claude' ? 'NONE' : 'UNKNOWN',
  provenance: { tokens: null, split: null, cost: null },
  mainAgentUsage: usageNull(),
  mainAgent: { agentId: 'main', model: null, messages: 0, completeness: 'NONE', provenance: null, ...usageNull() },
  subagents: [], subagentUsage: usageNull(),
  wholeTreeUsage: { ...usageNull(), totalCostUsd: null }, totalCostUsd: null,
  perModelUsage: null, unallocatedUsage: { ...usageNull(), basis: null },
  cost: unknownCost(), dedupe: {}, reasons: [],
});

function agyAccounting() {
  const a = emptyAccounting('agy');
  a.provenance = { tokens: 'antigravity raw usage (cache-read and thinking semantics UNVERIFIED)', split: null, cost: null };
  a.cost = unknownCost({ costAccountingStatus: 'UNKNOWN', reasons: ['Antigravity cache/thinking semantics and whole-tree cost accounting are UNVERIFIED'] });
  a.reasons.push('Antigravity telemetry is UNVERIFIED: no verified whole-tree token aggregate or cost');
  return a;
}

function claudeAccounting(events, { sessionId = null } = {}) {
  const acct = emptyAccounting('claude');
  const evs = Array.isArray(events) ? events : [];
  const dedupe = { assistantEvents: 0, uniqueAssistantMessages: 0, duplicateAssistantEvents: 0, unidentifiedAssistantEvents: 0, assistantUsageGaps: 0, assistantConflicts: 0, outOfScopeAssistantEvents: 0, untaggedAssistantEvents: 0, resultEvents: 0, aggregateResultEvents: 0, duplicateResultSnapshots: 0, conflictingResultSnapshots: 0, distinctResultSnapshots: 0, taskStartedSubagents: 0 };
  acct.dedupe = dedupe;
  const reasons = acct.reasons;
  const addReason = (m) => { if (m && reasons.length < 60 && !reasons.includes(m)) reasons.push(m); };
  if (!evs.length) return acct;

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

  // Observed split from deduped assistant messages, keyed by session + agent + message id.
  const groups = new Map();
  const addToGroup = (agentKey, parent, usage, model) => {
    let g = groups.get(agentKey);
    if (!g) { g = { agentKey, parentToolUseId: parent, messages: 0, missingUsage: 0, models: new Set(), inputTokens: [], outputTokens: [], cacheCreationInputTokens: [], cacheReadInputTokens: [] }; groups.set(agentKey, g); }
    g.messages += 1;
    if (model) g.models.add(model);
    let missing = false;
    for (const k of ['inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens']) { if (usage[k] === null) missing = true; g[k].push(usage[k]); }
    if (missing) g.missingUsage += 1;
  };
  const seen = new Map();
  let unidentified = 0;
  for (const e of assistantEvents) {
    dedupe.assistantEvents += 1;
    if (e.session_id && expectedSession && e.session_id !== expectedSession) { dedupe.outOfScopeAssistantEvents += 1; continue; }
    if (!e.session_id && sessionIds.size) dedupe.untaggedAssistantEvents += 1;
    const msg = e.message && typeof e.message === 'object' ? e.message : {};
    const id = typeof msg.id === 'string' && msg.id ? msg.id : null;
    const parent = typeof e.parent_tool_use_id === 'string' && e.parent_tool_use_id ? e.parent_tool_use_id : null;
    const agentKey = parent ? `subagent:${parent}` : 'main';
    const u = msg.usage && typeof msg.usage === 'object' ? msg.usage : null;
    const usage = { inputTokens: u ? (isCount(u.input_tokens) ? u.input_tokens : null) : null, outputTokens: u ? (isCount(u.output_tokens) ? u.output_tokens : null) : null,
      cacheCreationInputTokens: u ? (isCount(u.cache_creation_input_tokens) ? u.cache_creation_input_tokens : null) : null, cacheReadInputTokens: u ? (isCount(u.cache_read_input_tokens) ? u.cache_read_input_tokens : null) : null };
    const model = typeof msg.model === 'string' ? msg.model : null;
    if (!id) { unidentified += 1; addToGroup(agentKey, parent, usage, model); continue; }
    const key = `${e.session_id || ''}\u0000${agentKey}\u0000${id}`;
    if (seen.has(key)) {
      if (JSON.stringify(seen.get(key)) === JSON.stringify(usage)) { dedupe.duplicateAssistantEvents += 1; continue; }
      dedupe.assistantConflicts += 1;
      addReason(`assistant message conflict: ${id} appears with different usage within ${agentKey}`);
      continue;
    }
    seen.set(key, usage);
    addToGroup(agentKey, parent, usage, model);
  }
  dedupe.unidentifiedAssistantEvents = unidentified;
  if (unidentified) addReason(`unidentified assistant events without message.id: ${unidentified}; duplicates cannot be detected`);
  if (dedupe.outOfScopeAssistantEvents) addReason(`${dedupe.outOfScopeAssistantEvents} assistant events from another session were excluded from the observed split`);
  const sumList = (arr) => (arr.length && arr.every((v) => v !== null) ? arr.reduce((a, b) => a + b, 0) : null);
  const summarizeGroup = (g) => {
    if (!g) return { ...usageNull(), messages: 0, model: null, completeness: 'NONE' };
    const u = usageFromParts({ inputTokens: sumList(g.inputTokens), outputTokens: sumList(g.outputTokens), cacheCreationInputTokens: sumList(g.cacheCreationInputTokens), cacheReadInputTokens: sumList(g.cacheReadInputTokens) });
    return { ...u, messages: g.messages, model: [...g.models].sort().join(',') || null, completeness: g.missingUsage ? 'PARTIAL' : 'COMPLETE' };
  };
  const mainG = groups.get('main') || null;
  const mainSummary = summarizeGroup(mainG);
  if (mainG?.missingUsage) { dedupe.assistantUsageGaps += mainG.missingUsage; addReason(`assistant messages missing usage fields: ${mainG.missingUsage} in main`); }
  acct.mainAgentUsage = { ...mainSummary };
  acct.mainAgent = { agentId: 'main', ...mainSummary, provenance: 'assistant.message.usage (observed, deduped by session + message.id)' };
  dedupe.uniqueAssistantMessages += mainSummary.messages;

  const subagents = []; const usedParents = new Set();
  for (const [toolUseId, info] of taskStarted) {
    const g = groups.get(`subagent:${toolUseId}`) || null;
    const s = summarizeGroup(g);
    if (g?.missingUsage) dedupe.assistantUsageGaps += g.missingUsage;
    subagents.push({ agentId: info.subagentType || 'subagent', subagentType: info.subagentType || null, taskId: info.taskId, toolUseId, description: info.description,
      ...s, observed: Boolean(g), provenance: 'assistant.message.usage (observed, deduped by session + parent_tool_use_id + message.id)' });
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
    subagents.push({ agentId: 'unknown-subagent', subagentType: null, taskId: null, toolUseId, description: null, ...s, observed: true, provenance: 'assistant.message.usage (observed; no task_started mapping)' });
    dedupe.uniqueAssistantMessages += s.messages;
    addReason(`subagent usage group ${toolUseId || '?'} has no task_started mapping; agent type unknown`);
  }
  acct.subagents = subagents;
  if (subagents.length) {
    const subPart = (field) => { const vs = subagents.map((s) => s[field]); return vs.every((v) => v !== null) ? vs.reduce((a, b) => a + b, 0) : null; };
    acct.subagentUsage = usageFromParts({ inputTokens: subPart('inputTokens'), outputTokens: subPart('outputTokens'), cacheCreationInputTokens: subPart('cacheCreationInputTokens'), cacheReadInputTokens: subPart('cacheReadInputTokens') });
  } else acct.subagentUsage = usageNull();
  if (dedupe.assistantUsageGaps) addReason(`assistant usage gaps: ${dedupe.assistantUsageGaps} deduped message(s) missing usage fields`);

  // Result aggregates: validate every model, dedupe identical cumulative snapshots, never sum them.
  dedupe.resultEvents = resultEvents.length;
  const snapshots = new Map();
  const resultIssues = [];
  for (const r of resultEvents) {
    const mu = r.modelUsage;
    if (mu === undefined || mu === null) continue;
    if (typeof mu !== 'object' || Array.isArray(mu)) { resultIssues.push('result.modelUsage is not an object'); continue; }
    const names = Object.keys(mu);
    if (!names.length) continue;
    dedupe.aggregateResultEvents += 1;
    const models = {}; let invalid = false; let missing = false;
    for (const name of names) {
      const raw = mu[name];
      const m = { name, inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null, costUSD: null, provider: null, costBasis: null, canonicalModel: null };
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { invalid = true; resultIssues.push(`modelUsage[${name}] is not an object`); models[name] = m; continue; }
      const missingHere = [];
      for (const k of ['inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens']) {
        if (raw[k] === undefined || raw[k] === null) missingHere.push(k);
        else if (!isCount(raw[k])) { invalid = true; resultIssues.push(`modelUsage[${name}].${k} is not a non-negative integer: ${JSON.stringify(raw[k])}`); }
        else m[k] = raw[k];
      }
      if (missingHere.length) { missing = true; resultIssues.push(`modelUsage[${name}] missing token field(s): ${missingHere.join(', ')}`); }
      if (raw.costUSD !== undefined && raw.costUSD !== null) {
        if (isMoney(raw.costUSD)) m.costUSD = raw.costUSD; else { invalid = true; resultIssues.push(`modelUsage[${name}].costUSD is not a non-negative number: ${JSON.stringify(raw.costUSD)}`); }
      }
      if (typeof raw.provider === 'string') m.provider = raw.provider;
      if (typeof raw.costBasis === 'string') m.costBasis = raw.costBasis;
      if (typeof raw.canonicalModel === 'string') m.canonicalModel = raw.canonicalModel;
      models[name] = m;
    }
    const totalPresent = r.total_cost_usd !== undefined && r.total_cost_usd !== null;
    let totalCost = null;
    if (totalPresent) { if (isMoney(r.total_cost_usd)) totalCost = r.total_cost_usd; else { invalid = true; resultIssues.push(`result.total_cost_usd is not a non-negative number: ${JSON.stringify(r.total_cost_usd)}`); } }
    const signature = JSON.stringify({ models: [...names].sort().map((n) => [n, models[n].inputTokens, models[n].outputTokens, models[n].cacheCreationInputTokens, models[n].cacheReadInputTokens, models[n].costUSD]), totalPresent, totalCost });
    if (snapshots.has(signature)) { dedupe.duplicateResultSnapshots += 1; continue; }
    snapshots.set(signature, { models, names: [...names].sort(), totalCost, totalPresent, invalid, missing });
  }
  for (const issue of resultIssues) addReason(issue);
  const distinct = [...snapshots.values()];
  dedupe.distinctResultSnapshots = distinct.length;
  dedupe.conflictingResultSnapshots = distinct.length > 1 ? distinct.length - 1 : 0;
  acct.provenance = {
    tokens: distinct.length === 1 ? 'result.modelUsage[model] summed across all models (whole-tree CLI aggregate)' : null,
    split: 'assistant.message.usage deduped by session + parent_tool_use_id + message.id (observed; not guaranteed complete)',
    cost: null,
    dedupeKeys: ['assistant: session_id + parent_tool_use_id + message.id', 'result: canonical snapshot of modelUsage + total_cost_usd'],
    resultUsage: 'not used for whole-tree totals; result.usage covers only that result event\'s own calls',
  };

  const finishObserved = () => {
    // Reconcile the observed split with the whole-tree aggregate when the aggregate is usable.
    const wt = acct.wholeTreeUsage;
    const wtUsable = acct.wholeTreeStatus === 'COMPLETE' || acct.wholeTreeStatus === 'PARTIAL';
    const residualParts = { inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null };
    let allocationInvalid = dedupe.assistantConflicts > 0;
    let residualNonZero = false;
    if (wtUsable) {
      for (const k of Object.keys(residualParts)) {
        const subVal = subagents.length ? acct.subagentUsage[k] : 0;
        const mainVal = acct.mainAgentUsage[k];
        if (wt[k] === null || mainVal === null || subVal === null) continue;
        const diff = wt[k] - (mainVal + subVal);
        if (diff < 0) { allocationInvalid = true; addReason(`observed split exceeds whole-tree aggregate for ${k}: wholeTree=${wt[k]}, observed=${mainVal + subVal}`); }
        else { residualParts[k] = diff; if (diff !== 0) residualNonZero = true; }
      }
    }
    const residual = usageFromParts(residualParts);
    acct.unallocatedUsage = { ...residual, basis: wtUsable ? 'wholeTreeUsage - (observed mainAgentUsage + observed subagentUsage)' : null };
    if (!wtUsable) acct.agentAllocationStatus = (acct.mainAgentUsage.messages || subagents.length) ? 'PARTIAL' : 'NONE';
    else if (allocationInvalid) acct.agentAllocationStatus = 'INVALID';
    else if (residualNonZero || Object.values(residualParts).some((v) => v === null) || dedupe.assistantConflicts > 0) acct.agentAllocationStatus = 'PARTIAL';
    else if (!subagents.length) acct.agentAllocationStatus = 'PARTIAL';
    else acct.agentAllocationStatus = 'COMPLETE';
    if (subagents.length || acct.mainAgentUsage.messages) {
      if (acct.agentAllocationStatus === 'PARTIAL') {
        const gap = ['outputTokens', 'inputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens'].filter((k) => residualParts[k] > 0).map((k) => `${k}=${residualParts[k]}`);
        addReason(`agent allocation partial: observed main/sub split is not certified${gap.length ? `; unallocated ${gap.join(', ')}` : ''}${!subagents.length ? '; no subagent events observed (subagent usage not claimed zero)' : ''}`);
      }
    } else if (wtUsable) addReason('no assistant events observed: main/subagent split is unavailable');
    if (dedupe.unidentifiedAssistantEvents || dedupe.untaggedAssistantEvents || dedupe.assistantUsageGaps) {
      if (acct.agentAllocationStatus === 'COMPLETE') acct.agentAllocationStatus = 'PARTIAL';
    }
  };

  if (distinct.length > 1) {
    addReason(`conflicting result aggregates: ${distinct.length} distinct modelUsage/total_cost_usd snapshots; cumulative vs incremental scope is unproven, so no whole-tree total is claimed`);
    acct.wholeTreeStatus = 'UNKNOWN'; acct.aggregationCompleteness = 'UNKNOWN';
    acct.accountingStatus = 'UNKNOWN'; acct.accountingValidity = 'UNKNOWN';
    acct.schemaValidity = resultIssues.some((s) => /not an? |not a non-negative/.test(s)) ? 'INVALID' : 'VALID';
    acct.perModelUsage = null;
    acct.cost = unknownCost({ costScope: 'single-cli-invocation', reasons: ['conflicting result aggregate snapshots'] });
    acct.wholeTreeUsage = { ...usageNull(), totalCostUsd: null }; acct.totalCostUsd = null;
    finishObserved();
    return acct;
  }

  if (distinct.length === 0) {
    const malformed = resultIssues.length > 0;
    acct.schemaValidity = malformed ? 'INVALID' : (resultEvents.length ? 'VALID' : 'NONE');
    acct.wholeTreeStatus = 'NONE'; acct.aggregationCompleteness = 'NONE';
    acct.agentAllocationStatus = 'NONE';
    acct.accountingStatus = malformed ? 'INVALID' : (resultEvents.some((r) => r && r.usage && typeof r.usage === 'object') ? 'PARTIAL' : 'NONE');
    acct.accountingValidity = acct.accountingStatus === 'INVALID' ? 'INVALID' : acct.accountingStatus;
    acct.perModelUsage = null;
    acct.cost = unknownCost({ costScope: 'single-cli-invocation', costAccountingStatus: malformed ? 'INVALID' : 'NONE', reasons: [malformed ? 'malformed result.modelUsage' : 'result.modelUsage aggregate absent'] });
    acct.totalCostUsd = null;
    addReason('whole-tree usage unavailable: result.modelUsage aggregate missing; result.usage covers only the result event\'s own calls');
    finishObserved();
    return acct;
  }

  // Exactly one distinct cumulative aggregate snapshot.
  const snap = distinct[0];
  const modelList = snap.names.map((n) => snap.models[n]);
  const aggComp = (field) => { const vs = modelList.map((m) => m[field]); return vs.every((v) => v !== null) ? vs.reduce((a, b) => a + b, 0) : null; };
  const parts = { inputTokens: aggComp('inputTokens'), outputTokens: aggComp('outputTokens'), cacheCreationInputTokens: aggComp('cacheCreationInputTokens'), cacheReadInputTokens: aggComp('cacheReadInputTokens') };
  const wholeTree = usageFromParts(parts);
  acct.wholeTreeStatus = snap.invalid ? 'INVALID' : snap.missing ? 'PARTIAL' : 'COMPLETE';
  acct.aggregationCompleteness = acct.wholeTreeStatus;
  acct.schemaValidity = snap.invalid ? 'INVALID' : 'VALID';
  const perModel = {};
  for (const m of modelList) {
    const u = usageFromParts({ inputTokens: m.inputTokens, outputTokens: m.outputTokens, cacheCreationInputTokens: m.cacheCreationInputTokens, cacheReadInputTokens: m.cacheReadInputTokens });
    perModel[m.name] = { ...u, costUSD: m.costUSD, provider: m.provider, costBasis: m.costBasis, canonicalModel: m.canonicalModel };
  }
  acct.perModelUsage = perModel;

  const costReasons = [];
  const modelCostsComplete = modelList.every((m) => m.costUSD !== null);
  const modelCostSum = modelCostsComplete ? modelList.reduce((a, m) => a + m.costUSD, 0) : null;
  let cost;
  if (snap.totalPresent && snap.totalCost === null) {
    cost = { providerReportedCost: null, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'INVALID', costAccountingMethod: 'result.total_cost_usd', costSource: 'result.total_cost_usd', currency: 'USD', reasons: ['result.total_cost_usd has an invalid value'] };
  } else if (snap.totalCost !== null && modelCostSum !== null) {
    if (Math.abs(snap.totalCost - modelCostSum) <= 1e-6) {
      cost = { providerReportedCost: snap.totalCost, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'COMPLETE', costAccountingMethod: 'result.total_cost_usd reconciled with sum(result.modelUsage[].costUSD)', costSource: 'result.total_cost_usd', currency: 'USD', reasons: [] };
    } else {
      const msg = `provider cost mismatch: total_cost_usd=${snap.totalCost} vs sum(modelUsage[].costUSD)=${modelCostSum}`;
      costReasons.push(msg);
      cost = { providerReportedCost: null, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'INVALID', costAccountingMethod: 'result.total_cost_usd vs sum(result.modelUsage[].costUSD)', costSource: 'result.total_cost_usd + result.modelUsage[].costUSD', currency: 'USD', reasons: costReasons };
    }
  } else if (snap.totalCost !== null) {
    costReasons.push('per-model costUSD incomplete: total_cost_usd is provider-reported but unreconciled');
    cost = { providerReportedCost: snap.totalCost, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'PARTIAL', costAccountingMethod: 'result.total_cost_usd (model-level cost sum unavailable)', costSource: 'result.total_cost_usd', currency: 'USD', reasons: costReasons };
  } else if (modelCostSum !== null) {
    costReasons.push('result.total_cost_usd missing: provider cost taken from sum(modelUsage[].costUSD) without top-level cross-check');
    cost = { providerReportedCost: modelCostSum, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'PARTIAL', costAccountingMethod: 'sum(result.modelUsage[].costUSD) (result.total_cost_usd missing)', costSource: 'result.modelUsage[].costUSD', currency: 'USD', reasons: costReasons };
  } else {
    costReasons.push('cost missing: neither total_cost_usd nor per-model costUSD is available');
    cost = { providerReportedCost: null, estimatedCost: null, costScope: 'single-cli-invocation', costAccountingStatus: 'NONE', costAccountingMethod: null, costSource: null, currency: 'USD', reasons: costReasons };
  }
  acct.cost = cost;
  for (const m of costReasons) addReason(m);
  acct.wholeTreeUsage = { ...wholeTree, totalCostUsd: cost.providerReportedCost };
  acct.totalCostUsd = cost.providerReportedCost;
  acct.provenance.cost = cost.costSource;

  if (sessionMismatch) {
    acct.wholeTreeStatus = 'UNKNOWN'; acct.aggregationCompleteness = 'UNKNOWN';
    acct.accountingStatus = 'UNKNOWN'; acct.accountingValidity = 'UNKNOWN';
    acct.wholeTreeUsage = { ...usageNull(), totalCostUsd: null }; acct.totalCostUsd = null;
    acct.cost = unknownCost({ costScope: null, costAccountingStatus: 'UNKNOWN', reasons: ['session mismatch: aggregate scope is unproven'] });
    acct.perModelUsage = null;
    finishObserved();
    return acct;
  }
  const invalidCost = cost.costAccountingStatus === 'INVALID';
  if (snap.invalid || invalidCost) acct.accountingStatus = 'INVALID';
  else if (acct.wholeTreeStatus === 'COMPLETE' && cost.costAccountingStatus === 'COMPLETE' && acct.sessionIdentity === 'COMPLETE' && !untagged && !dedupe.untaggedAssistantEvents) acct.accountingStatus = 'COMPLETE';
  else acct.accountingStatus = 'PARTIAL';
  acct.accountingValidity = acct.accountingStatus === 'COMPLETE' ? 'VALID' : acct.accountingStatus;
  finishObserved();
  return acct;
}

const USAGE_FIELDS = ['inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens'];

function combineTurnObserved(list) {
  const main = {}; const sub = {};
  const anySub = list.some((a) => Array.isArray(a.subagents) && a.subagents.length > 0);
  for (const f of USAGE_FIELDS) {
    const mainVals = list.map((a) => a.mainAgentUsage?.[f] ?? null);
    main[f] = mainVals.every((v) => v !== null) ? mainVals.reduce((a, b) => a + b, 0) : null;
    if (!anySub) sub[f] = null;
    else {
      const subVals = list.map((a) => (Array.isArray(a.subagents) && a.subagents.length ? (a.subagentUsage?.[f] ?? null) : 0));
      sub[f] = subVals.every((v) => v !== null) ? subVals.reduce((a, b) => a + b, 0) : null;
    }
  }
  return { main, sub, anySub };
}

function verifyCumulativeResume(list, resumed) {
  if (!resumed || list.length < 2) return null;
  for (const a of list) {
    if (!a || a.accountingStatus !== 'COMPLETE' || a.wholeTreeStatus !== 'COMPLETE' || a.sessionIdentity !== 'COMPLETE' || !a.sessionId) return null;
    if (a.cost?.costAccountingStatus !== 'COMPLETE' || typeof a.totalCostUsd !== 'number') return null;
    if (!Array.isArray(a.sessionIds) || a.sessionIds.length !== 1 || a.sessionIds[0] !== a.sessionId) return null;
    for (const f of USAGE_FIELDS) if (!Number.isInteger(a.wholeTreeUsage?.[f]) || a.wholeTreeUsage[f] < 0) return null;
  }
  const sid = list[0].sessionId;
  if (!list.every((a) => a.sessionId === sid)) return null;
  for (let i = 1; i < list.length; i += 1) {
    for (const f of USAGE_FIELDS) if (list[i].wholeTreeUsage[f] < list[i - 1].wholeTreeUsage[f]) return null;
    if (list[i].totalCostUsd < list[i - 1].totalCostUsd) return null;
  }
  const obs = combineTurnObserved(list);
  const lastWhole = list[list.length - 1].wholeTreeUsage;
  for (const f of USAGE_FIELDS) {
    if (obs.main[f] === null || (obs.anySub && obs.sub[f] === null)) return null;
    const combined = obs.main[f] + (obs.anySub ? obs.sub[f] : 0);
    if (lastWhole[f] < combined) return null;
  }
  return { obs, last: list[list.length - 1] };
}

function deriveResidual(whole, main, sub, hasSubagents, baseInvalid = false) {
  const residualParts = { inputTokens: null, outputTokens: null, cacheCreationInputTokens: null, cacheReadInputTokens: null };
  let invalid = baseInvalid;
  let residualNonZero = false;
  for (const f of USAGE_FIELDS) {
    const subVal = hasSubagents ? sub?.[f] : 0;
    if (whole?.[f] === null || whole?.[f] === undefined || main?.[f] === null || main?.[f] === undefined || subVal === null || subVal === undefined) continue;
    const diff = whole[f] - (main[f] + subVal);
    if (diff < 0) invalid = true;
    else { residualParts[f] = diff; if (diff !== 0) residualNonZero = true; }
  }
  const residual = usageFromParts(residualParts);
  const status = invalid ? 'INVALID' : (residualNonZero || Object.values(residualParts).some((v) => v === null) || !hasSubagents ? 'PARTIAL' : 'COMPLETE');
  return { residual, residualParts, status, invalid };
}

function incrementalTurnAccountings(turnAccountings, { runtime = 'claude', resumed = false } = {}) {
  if (runtime !== 'claude') return null;
  const list = (Array.isArray(turnAccountings) ? turnAccountings : []).filter(Boolean);
  if (!verifyCumulativeResume(list, resumed)) return null;
  const out = list.map((a) => ({ ...a }));
  out[0] = { ...list[0], turnCount: 1, aggregationMode: 'initial-turn' };
  for (let i = 1; i < list.length; i += 1) {
    const prev = list[i - 1]; const cur = list[i];
    const parts = {};
    for (const f of USAGE_FIELDS) parts[f] = cur.wholeTreeUsage[f] - prev.wholeTreeUsage[f];
    const deltaWhole = usageFromParts(parts);
    const deltaCost = Math.round((cur.totalCostUsd - prev.totalCostUsd) * 1e9) / 1e9; // float noise only, 1e-9 USD
    const perModel = {};
    for (const [name, cm] of Object.entries(cur.perModelUsage || {})) {
      const pm = prev.perModelUsage?.[name] || null;
      const dm = { ...cm };
      for (const f of USAGE_FIELDS) dm[f] = pm && cm[f] !== null && pm[f] !== null ? cm[f] - pm[f] : (pm ? null : cm[f]);
      Object.assign(dm, usageFromParts({ inputTokens: dm.inputTokens, outputTokens: dm.outputTokens, cacheCreationInputTokens: dm.cacheCreationInputTokens, cacheReadInputTokens: dm.cacheReadInputTokens }));
      if (typeof cm.costUSD === 'number') {
        if (pm && typeof pm.costUSD === 'number') { const d = cm.costUSD - pm.costUSD; dm.costUSD = d >= 0 ? d : null; }
        else if (!pm) dm.costUSD = cm.costUSD;
      }
      perModel[name] = dm;
    }
    const hasSub = Array.isArray(cur.subagents) && cur.subagents.length > 0;
    const alloc = deriveResidual(deltaWhole, cur.mainAgentUsage, cur.subagentUsage, hasSub, cur.agentAllocationStatus === 'INVALID' || (cur.dedupe?.assistantConflicts || 0) > 0);
    const reasons = [...(cur.reasons || []).filter((r) => !/multi-turn|cumulative|not summed/i.test(r)), 'per-turn usage derived as delta of cumulative resume snapshots'];
    if (alloc.status === 'PARTIAL' && !hasSub) reasons.push('agent allocation partial: no subagent events observed (subagent usage not claimed zero)');
    out[i] = {
      ...cur, turnCount: 1, aggregationMode: 'incremental-resume-delta',
      wholeTreeUsage: { ...deltaWhole, totalCostUsd: deltaCost }, totalCostUsd: deltaCost, perModelUsage: perModel,
      cost: { ...cur.cost, providerReportedCost: deltaCost, estimatedCost: null, costAccountingMethod: 'cumulative resume delta: current snapshot minus previous snapshot', reasons: [] },
      unallocatedUsage: { ...alloc.residual, basis: 'per-turn delta wholeTreeUsage - observed turn mainAgentUsage/subagentUsage' },
      agentAllocationStatus: alloc.status, accountingStatus: 'COMPLETE', accountingValidity: 'VALID', aggregationCompleteness: 'COMPLETE',
      provenance: { ...(cur.provenance || {}), tokens: 'delta of cumulative result.modelUsage snapshots (turn N minus turn N-1)', cost: 'delta of cumulative result.total_cost_usd' },
      reasons: [...new Set(reasons)],
      dedupe: { ...(cur.dedupe || {}), multiTurn: 'incremental-resume-delta' },
    };
  }
  return out;
}

function aggregateAccounting(turnAccountings, { runtime = 'claude', resumed = false } = {}) {
  if (runtime !== 'claude') return agyAccounting();
  const list = (Array.isArray(turnAccountings) ? turnAccountings : []).filter(Boolean);
  if (!list.length) return emptyAccounting('claude');
  if (list.length === 1) return { ...list[0], turnCount: 1, aggregationMode: 'single-invocation' };
  const verified = verifyCumulativeResume(list, resumed);
  if (verified) {
    const last = verified.last; const hasSub = verified.obs.anySub;
    const mainUsage = usageFromParts({ inputTokens: verified.obs.main.inputTokens, outputTokens: verified.obs.main.outputTokens, cacheCreationInputTokens: verified.obs.main.cacheCreationInputTokens, cacheReadInputTokens: verified.obs.main.cacheReadInputTokens });
    const subUsage = hasSub ? usageFromParts({ inputTokens: verified.obs.sub.inputTokens, outputTokens: verified.obs.sub.outputTokens, cacheCreationInputTokens: verified.obs.sub.cacheCreationInputTokens, cacheReadInputTokens: verified.obs.sub.cacheReadInputTokens }) : usageNull();
    const subagents = list.flatMap((a, idx) => (Array.isArray(a.subagents) ? a.subagents : []).map((s) => ({ ...s, turn: idx + 1 })));
    const alloc = deriveResidual(last.wholeTreeUsage, mainUsage, hasSub ? subUsage : usageNull(), hasSub, list.some((a) => (a.dedupe?.assistantConflicts || 0) > 0) || last.agentAllocationStatus === 'INVALID');
    const models = [...new Set(list.flatMap((a) => (a.mainAgent?.model ? String(a.mainAgent.model).split(', ') : [])))].filter(Boolean).sort();
    const reasons = [...new Set([
      ...list.flatMap((a) => a.reasons || []).filter((r) => /declared subagent|missing|conflict|unidentified|session|gap/i.test(r)),
      ...(alloc.status === 'PARTIAL' && !hasSub ? ['agent allocation partial: no subagent events observed (subagent usage not claimed zero)'] : []),
      ...(alloc.status === 'INVALID' ? ['observed combined split exceeds the cumulative whole-tree aggregate'] : []),
    ])];
    return {
      ...last, turnCount: list.length, aggregationMode: 'cumulative-resume',
      mainAgentUsage: mainUsage,
      mainAgent: { agentId: 'main', ...mainUsage, messages: list.reduce((s, a) => s + (a.mainAgent?.messages || 0), 0), model: models.length ? models.join(', ') : null, completeness: list.every((a) => a.mainAgent?.completeness === 'COMPLETE') ? 'COMPLETE' : 'PARTIAL', provenance: 'combined observed assistant.message.usage across turns (deduped per session + parent_tool_use_id + message.id)' },
      subagents, subagentUsage: subUsage,
      unallocatedUsage: { ...alloc.residual, basis: 'cumulative final wholeTreeUsage - combined observed mainAgentUsage/subagentUsage' },
      agentAllocationStatus: alloc.status,
      cost: { ...last.cost, reasons: [] },
      provenance: { ...(last.provenance || {}), tokens: 'final cumulative result.modelUsage[model] summed across all models (resumed conversation; earlier turns included)', split: 'combined observed assistant.message.usage across turns', cost: 'final cumulative result.total_cost_usd reconciled with sum(modelUsage[].costUSD)', multiTurn: 'cumulative-resume: final snapshot includes earlier turns; per-turn deltas derived, not summed' },
      dedupe: { ...(last.dedupe || {}), turnCount: list.length, turnAccountingStatuses: list.map((a) => a.accountingStatus), multiTurn: 'cumulative-resume', cumulativeVerified: true },
      reasons,
    };
  }
  const base = emptyAccounting('claude');
  base.turnCount = list.length;
  base.aggregationMode = 'withheld-unverified';
  base.sessionIds = [...new Set(list.flatMap((a) => (Array.isArray(a.sessionIds) && a.sessionIds.length ? a.sessionIds : (a.sessionId ? [a.sessionId] : []))))].sort();
  base.sessionId = list[0].sessionId || base.sessionIds[0] || null;
  base.sessionIdentity = list.every((a) => a.sessionIdentity === 'COMPLETE') ? 'COMPLETE' : 'PARTIAL';
  base.accountingStatus = 'UNKNOWN';
  base.wholeTreeStatus = 'UNKNOWN';
  base.agentAllocationStatus = 'UNKNOWN';
  base.aggregationCompleteness = 'UNKNOWN';
  base.accountingValidity = 'UNKNOWN';
  base.schemaValidity = list.every((a) => a.schemaValidity === 'VALID') ? 'VALID' : (list.some((a) => a.schemaValidity === 'INVALID') ? 'INVALID' : 'UNKNOWN');
  base.provenance = { tokens: 'per-turn result.modelUsage kept in turns[].accounting', split: 'per-turn assistant.message.usage kept in turns[].accounting', cost: 'per-turn result.total_cost_usd kept in turns[].accounting', multiTurn: 'withheld: cumulative resume scope is not verified' };
  base.cost = unknownCost({ costScope: null, costAccountingStatus: 'UNKNOWN', reasons: ['multi-turn aggregation withheld'] });
  base.dedupe = { turnCount: list.length, turnAccountingStatuses: list.map((a) => a.accountingStatus), multiTurn: 'withheld-unverified' };
  base.reasons = ['multiple CLI invocations (resumed/multi-turn): resume cumulative scope is not verified (same session, monotonic snapshots, combined observed within final snapshot), so per-turn values are kept in turns[].accounting and are not summed'];
  return base;
}

function evaluateAcceptance({ status, checks, scenario }) {
  const policy = scenario && typeof scenario === 'object' && scenario.acceptance && typeof scenario.acceptance === 'object' ? scenario.acceptance : {};
  const required = Array.isArray(policy.requiredChecks) && policy.requiredChecks.length ? policy.requiredChecks : Object.keys(checks || {});
  const reviewRequired = policy.reviewRequired === true;
  const qaRequired = policy.qaRequired === true;
  const reviewPass = null; const qaPass = null;
  const scenarioPass = status === 'PASS';
  const acceptedTask = Boolean(scenarioPass && required.every((c) => checks && checks[c] === true)
    && (!reviewRequired || reviewPass === true) && (!qaRequired || qaPass === true));
  return {
    policy: 'automated-scenario-checks', scenarioPass, acceptedTask, requiredChecks: required,
    reviewPass, reviewStatus: 'NOT_EVALUATED', reviewRequired,
    qaPass, qaStatus: 'NOT_EVALUATED', qaRequired,
    basis: typeof policy.basis === 'string' ? policy.basis : 'automated scenario checks only; independent reviewer and QA verdicts are not captured',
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
  if (!w || ![w.inputTokens, w.outputTokens, w.cacheCreationInputTokens, w.cacheReadInputTokens].some((v) => v !== null)) return null;
  return { input: w.inputTokens, output: w.outputTokens, cacheCreation: w.cacheCreationInputTokens, cacheRead: w.cacheReadInputTokens,
    nonCached: w.nonCached, processed: w.processed, costUsd: typeof acct.cost?.providerReportedCost === 'number' ? acct.cost.providerReportedCost : null };
}

async function runOnce(runtime, key, model, n, outDir, deps = {}) {
  const { runTurn: turnRunner = runTurn, setup: setupDir = setup, rawDir: rawDirOverride, arm = 'skill', warm = false } = deps; // tests inject these; real runs use the defaults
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
  const acceptance = evaluateAcceptance({ status, checks, scenario: sc });
  // nonCached depends on what was already cached; processed does not. Cache state experiment: warm-up turn (system prompt/tool prefix only) or uncontrolled.
  const ver = (c, a) => (sh(c, a, ROOT).stdout || '').trim().split('\n')[0];
  const vals = (f) => turns.map((t) => t.tokens?.[f]).filter((v) => Number.isFinite(v));
  const sum = (f) => (vals(f).length ? vals(f).reduce((a, b) => a + b, 0) : null);
  const totalValues = useAccountingTotals ? (() => {
    const w = accounting.wholeTreeUsage;
    return {
      nonCached: w?.nonCached ?? null, processed: w?.processed ?? null, input: w?.inputTokens ?? null, output: w?.outputTokens ?? null,
      cacheCreation: w?.cacheCreationInputTokens ?? null, cacheRead: w?.cacheReadInputTokens ?? null, thinking: sum('thinking'),
      costUsd: typeof accounting.totalCostUsd === 'number' ? Math.round(accounting.totalCostUsd * 10000) / 10000 : null,
    };
  })() : (() => {
    const c = sum('costUsd');
    return { nonCached: sum('nonCached'), processed: sum('processed'), input: sum('input'), output: sum('output'), cacheCreation: sum('cacheCreation'), cacheRead: sum('cacheRead'), thinking: sum('thinking'),
      costUsd: c === null ? null : Math.round(c * 10000) / 10000 };
  })();
  const record = {
    schema_version: 2, arm, run_id: runId, status, started, finished: new Date().toISOString(),
    cache: { controlled: warm, experiment: warm ? 'warm' : 'uncontrolled', method: warm ? 'warm-up turn in the same directory immediately before the measured turns' : null, warmup, firstTurnNonCached: turns[0]?.tokens?.nonCached ?? null, readShareOfProcessed: totalValues.processed && totalValues.cacheRead !== null ? Math.round((totalValues.cacheRead / totalValues.processed) * 1000) / 1000 : null },
    repo: { head: ver('git', ['rev-parse', 'HEAD']), dirty: ver('git', ['status', '--porcelain', '--untracked-files=no']) !== '' },
    runtime: { name: runtime, version: ver(runtime === 'claude' ? CLAUDE_BIN : 'agy', ['--version']) }, permissions: runtime === 'claude' ? PERMISSIONS : 'agy-flags', model,
    scenario: key, profile: sc.profile, timeoutSecondsPerTurn: sc.timeoutSecondsPerTurn,
    totals: { durationS: Math.round(turns.reduce((a, t) => a + t.durationS, 0) * 10) / 10, nonCached: totalValues.nonCached, processed: totalValues.processed, input: totalValues.input, output: totalValues.output, cacheCreation: totalValues.cacheCreation, cacheRead: totalValues.cacheRead,
      thinking: totalValues.thinking, costUsd: totalValues.costUsd, agentsInvoked: invoked, toolInvocations: turns.reduce((a, t) => a + Object.values(t.toolCounts).reduce((x, y) => x + y, 0), 0), retries: turns.reduce((a, t) => a + t.retries, 0), permissionDenials: turns.reduce((a, t) => a + t.permissionDenials.length, 0) },
    accounting, acceptance,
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
  const cacheExp = (r) => (r.cache?.experiment === 'warm' || (!r.cache?.experiment && r.cache?.controlled === true) ? 'warm' : 'uncontrolled');
  const groups = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('summary'))) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    (groups[`${r.runtime.name} | ${r.model} | ${r.scenario} (${r.profile})${r.arm === 'direct' ? ' [direct]' : ''} | ${String(r.repo?.head || 'unknown').slice(0, 7)}${r.repo?.dirty ? '+dirty' : ''}${cacheExp(r) === 'warm' ? ' | cache:warm' : ''}`] ||= []).push(r);
  }
  const rows = Object.entries(groups).map(([k, rs]) => {
    const done = rs.filter((r) => r.status === 'PASS' || r.status === 'FAIL');
    const col = (f) => done.map(f).filter((v) => v != null);
    const range = (v) => (v.length ? { min: Math.min(...v), max: Math.max(...v) } : null);
    const share = (r) => r.cache?.readShareOfProcessed ?? (r.runtime.name === 'claude' && r.totals.processed ? Math.round((r.totals.cacheRead / r.totals.processed) * 1000) / 1000 : null);
    const agy = rs.some((r) => r.runtime.name === 'agy');
    const hasAcc = (r) => Boolean(r.acceptance && typeof r.acceptance === 'object');
    const scenarioPassed = (r) => (hasAcc(r) ? r.acceptance.scenarioPass === true : r.status === 'PASS');
    const acceptedTask = (r) => (hasAcc(r) ? r.acceptance.acceptedTask === true : r.status === 'PASS');
    const reviewEval = rs.filter((r) => hasAcc(r) && r.acceptance.reviewPass !== null && r.acceptance.reviewPass !== undefined);
    const qaEval = rs.filter((r) => hasAcc(r) && r.acceptance.qaPass !== null && r.acceptance.qaPass !== undefined);
    const acceptedCount = rs.filter(acceptedTask).length;
    const bases = [...new Set(rs.map((r) => (hasAcc(r) ? r.acceptance.basis : 'legacy record: status PASS treated as automated scenario pass; no acceptance object')))];
    // New records must have complete, reconciled whole-tree accounting; legacy records keep their provider-reported totals.costUsd and are labelled as legacy.
    const recordCost = (r) => {
      if (r.accounting) {
        const a = r.accounting;
        return a.accountingStatus === 'COMPLETE' && a.wholeTreeStatus === 'COMPLETE' && a.cost?.costAccountingStatus === 'COMPLETE' && typeof a.cost.providerReportedCost === 'number'
          ? a.cost.providerReportedCost : null;
      }
      return typeof r.totals?.costUsd === 'number' && Number.isFinite(r.totals.costUsd) ? r.totals.costUsd : null;
    };
    const anyAccounting = rs.some((r) => r.accounting);
    const anyLegacy = rs.some((r) => !r.accounting);
    const attemptCosts = rs.map(recordCost);
    const allCostsKnown = attemptCosts.length > 0 && attemptCosts.every((v) => v !== null);
    const totalAttemptsCostUsd = allCostsKnown ? Math.round(attemptCosts.reduce((a, b) => a + b, 0) * 1e4) / 1e4 : null;
    const costPerAcceptedTaskUsd = acceptedCount > 0 && allCostsKnown ? Math.round((attemptCosts.reduce((a, b) => a + b, 0) / acceptedCount) * 1e4) / 1e4 : null;
    const costBasis = anyAccounting && !anyLegacy ? 'accounting: provider-reported cost (result.total_cost_usd reconciled with result.modelUsage) of all attempts / accepted tasks'
      : !anyAccounting ? 'legacy: totals.costUsd (provider-reported total_cost_usd) of all attempts / accepted tasks; no accounting object on these records'
      : 'mixed: accounting records require COMPLETE provider cost; legacy records fall back to totals.costUsd';
    const accounting = (() => {
      const withAcct = rs.filter((r) => r.accounting);
      const statusCount = (s) => withAcct.filter((r) => r.accounting.accountingStatus === s).length;
      const doneAcct = done.filter((r) => r.accounting);
      const medField = (getter) => median(doneAcct.map(getter).filter((v) => v !== null && v !== undefined && Number.isFinite(v)));
      const usageStats = (prefix) => ({
        records: doneAcct.filter((r) => { const u = prefix(r); return u && [u.inputTokens, u.outputTokens, u.cacheCreationInputTokens, u.cacheReadInputTokens].some((v) => v !== null && v !== undefined); }).length,
        inputTokens: medField((r) => prefix(r)?.inputTokens), outputTokens: medField((r) => prefix(r)?.outputTokens),
        cacheCreationInputTokens: medField((r) => prefix(r)?.cacheCreationInputTokens), cacheReadInputTokens: medField((r) => prefix(r)?.cacheReadInputTokens),
        nonCached: medField((r) => prefix(r)?.nonCached), processed: medField((r) => prefix(r)?.processed),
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
      return {
        recordsWithAccounting: withAcct.length, legacyRecords: rs.length - withAcct.length,
        statuses: { COMPLETE: statusCount('COMPLETE'), PARTIAL: statusCount('PARTIAL'), NONE: statusCount('NONE'), INVALID: statusCount('INVALID'), UNKNOWN: statusCount('UNKNOWN') },
        wholeTreeCompleteRecords: doneAcct.filter((r) => r.accounting.wholeTreeStatus === 'COMPLETE').length,
        completeRecords: doneAcct.filter((r) => r.accounting.accountingStatus === 'COMPLETE').length,
        wholeTree: usageStats((r) => r.accounting.wholeTreeUsage),
        mainAgentObserved: usageStats((r) => r.accounting.mainAgentUsage),
        subagentObserved: usageStats((r) => r.accounting.subagentUsage),
        unallocatedObserved: usageStats((r) => r.accounting.unallocatedUsage),
        agentAllocation: { COMPLETE: allocCount('COMPLETE'), PARTIAL: allocCount('PARTIAL'), INVALID: allocCount('INVALID'), NONE: allocCount('NONE'), UNKNOWN: allocCount('UNKNOWN') },
        perModel: perModelOut,
        cost: { providerReportedRecords: doneAcct.filter((r) => typeof r.accounting.cost?.providerReportedCost === 'number').length,
          completeRecords: doneAcct.filter((r) => r.accounting.cost?.costAccountingStatus === 'COMPLETE').length,
          estimatedCostRecords: doneAcct.filter((r) => typeof r.accounting.cost?.estimatedCost === 'number').length },
      };
    })();
    return { group: k, campaign: { commit: String(rs[0].repo?.head || 'unknown'), dirty: rs.some((r) => r.repo?.dirty) }, runs: rs.length, pass: rs.filter((r) => r.status === 'PASS').length, fail: rs.filter((r) => r.status === 'FAIL').length, blocked: rs.filter((r) => r.status === 'BLOCKED').length, error: rs.filter((r) => r.status === 'ERROR').length, timeout: rs.filter((r) => r.status === 'TIMEOUT').length,
      latencyS: { median: median(col((r) => r.totals.durationS)), mean: mean(col((r) => r.totals.durationS)), range: range(col((r) => r.totals.durationS)), p95: p95(col((r) => r.totals.durationS)) },
      // Antigravity cache accounting is unverified, so its nonCached and processed are reported as null even where an older record stored a number.
      nonCached: agy ? { median: null, mean: null, note: 'UNVERIFIED accounting' } : { median: median(col((r) => r.totals.nonCached)), mean: mean(col((r) => r.totals.nonCached)), range: range(col((r) => r.totals.nonCached)) },
      processed: agy ? { median: null, mean: null, note: 'UNVERIFIED accounting' } : { median: median(col((r) => r.totals.processed)), mean: mean(col((r) => r.totals.processed)) },
      // Cost of every finished run (failures included) divided by passes. null when a finished run lacks the value or nothing passed.
      perPass: (() => {
        const passes = done.filter((r) => r.status === 'PASS').length;
        const per = (f) => { const v = done.map(f); return passes && v.length && v.every((x) => x != null) ? Math.round(v.reduce((x, y) => x + y, 0) / passes) : null; };
        return { passes, costUsd: (() => { const v = done.map((r) => r.totals.costUsd); return passes && v.length && v.every((x) => x != null) ? Math.round((v.reduce((x, y) => x + y, 0) / passes) * 1e4) / 1e4 : null; })(), nonCached: agy ? null : per((r) => r.totals.nonCached) };
      })(),
      // Scenario acceptance is kept separate from reviewer/QA verdicts (which this harness does not capture).
      acceptance: { scenarioPass: rs.filter(scenarioPassed).length, acceptedTask: acceptedCount, reviewPass: reviewEval.length ? reviewEval.filter((r) => r.acceptance.reviewPass === true).length : null, reviewEvaluated: reviewEval.length,
        qaPass: qaEval.length ? qaEval.filter((r) => r.acceptance.qaPass === true).length : null, qaEvaluated: qaEval.length, basis: bases.join('; ') },
      costPerAcceptedTaskUsd, totalAttemptsCostUsd, costPerAcceptedTaskBasis: costBasis,
      accounting,
      cache: { controlled: rs.every((r) => r.cache?.controlled === true), experiment: cacheExp(rs[0]), readShareOfProcessed: { median: median(rs.map(share).filter((v) => v != null)) } },
      // Final-result quality from the run's own verification, not from the agent's claims.
      quality: (() => {
        const frac = (r) => { const v = Object.values(r.verification?.probes || {}).filter((x) => typeof x === 'boolean'); return v.length ? v.filter(Boolean).length / v.length : null; };
        return { probesPassRate: mean(done.map(frac).filter((v) => v != null)), newTestsMedian: median(done.map((r) => (r.verification?.finalTests?.tests ?? NaN) - (r.verification?.baselineTests?.tests ?? NaN)).filter(Number.isFinite)),
          buildPasses: done.filter((r) => r.verification?.checks?.buildPasses === true).length, buildChecked: done.filter((r) => 'buildPasses' in (r.verification?.checks || {})).length };
      })(),
      cacheRead: { median: median(col((r) => r.totals.cacheRead)) }, costUsd: { median: median(col((r) => r.totals.costUsd)) },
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
  for (const r of rows) console.log(`${r.group}: n=${r.runs} pass=${r.pass} timeout=${r.timeout} blocked=${r.blocked} accepted=${r.acceptance.acceptedTask} costPerAccepted=${r.costPerAcceptedTaskUsd} latency median=${r.latencyS.median}s mean=${r.latencyS.mean?.toFixed(1)}s processed median=${r.processed.median} nonCached median=${r.nonCached.median} cacheReadShare=${r.cache.readShareOfProcessed.median} agents median=${r.agents.median}`);
}

if (require.main === module) (async () => {
  if (cmd === 'summarize') return summarize(argv[0]);
  const runtime = opt('runtime'); const key = opt('scenario');
  if (!['claude', 'agy'].includes(runtime) || !SCENARIOS[key]) { console.error('usage: run.js run --runtime claude|agy --scenario Q|C|F --model <id> [--runs N] [--out dir] [--permissions limited|bypass] [--claude-bin path] [--arm skill|direct] [--warm]'); process.exit(2); }
  const outDir = path.resolve(opt('out', path.join(__dirname, '../results/native-e2e'))); fs.mkdirSync(outDir, { recursive: true });
  for (let n = 1; n <= Number(opt('runs', '1')); n += 1) {
    const rec = await runOnce(runtime, key, opt('model'), n, outDir, { arm: opt('arm', 'skill'), warm: argv.includes('--warm') });
    if (rec.status === 'BLOCKED') { console.error('quota blocked: stopping'); process.exit(3); }
  }
})();

module.exports = { HOST_ERROR, tokens, claudeAccounting, aggregateAccounting, incrementalTurnAccountings, evaluateAcceptance, tokensFromAccounting, analyzeTrace, diffStats, referenceSrcChange, probe, summarize, validateApprovalGate, runOnce, claudeArgs, deniedTool, LIMITED_TOOLS, PERMISSIONS };
