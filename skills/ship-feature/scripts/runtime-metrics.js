// `workflow-check.js timing --runtime`: where the time and tokens of the current session's last /ship-feature run went, read from
// the transcripts Claude Code keeps on this machine. Nothing is estimated: without a transcript the answer is NOT AVAILABLE.
// The output holds numbers, agent names and ids only, never prompt text or paths. Zero dependencies (Node >= 18).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const wf = require('./workflow-check.js');
const { findInSession } = require('./contract-from-agent.js');

const COMMAND_RE = /<command-name>\/(?:ship-feature:)?ship-feature<\/command-name>/;
const TURN_END = ['end_turn', 'stop_sequence'];
const LIMITS = [
  'Time spent waiting for a permission prompt cannot be told apart from tool time.',
  'orchestratorOnlyMs is the time in which no agent ran and no user answer was awaited; it includes model, tool and host time.',
];

function readEntries(file) {
  const entries = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    let entry = null;
    try { entry = line ? JSON.parse(line) : null; } catch { /* a line still being written */ }
    const at = entry ? wf.parseTimestampMs(entry.timestamp) : null;
    if (at !== null && ['user', 'assistant'].includes(entry.type) && entry.message) entries.push({ ...entry, at });
  }
  return entries;
}

const blocks = (e) => (Array.isArray(e.message.content) ? e.message.content : []);
const textOf = (e) => (typeof e.message.content === 'string' ? e.message.content
  : blocks(e).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
const isPrompt = (e) => e.type === 'user' && !blocks(e).some((b) => b.type === 'tool_result');
const isUserPrompt = (e) => isPrompt(e) && !e.isMeta && !(e.origin && e.origin.kind === 'task-notification')
  && !textOf(e).startsWith('<task-notification>');
const isTurnEnd = (e) => e.type === 'assistant' && TURN_END.includes(e.message.stop_reason);

// One response is written as several lines that repeat its id and usage, so only the last line of an id counts.
function sumTokens(entries) {
  const byId = new Map();
  for (const e of entries) if (e.type === 'assistant' && e.message.usage) byId.set(e.message.id || e.uuid || byId.size, e.message.usage);
  if (byId.size === 0) return null;
  const sum = (key) => [...byId.values()].reduce((n, u) => n + (Number.isInteger(u[key]) ? u[key] : 0), 0);
  return {
    responses: byId.size,
    input: sum('input_tokens'),
    output: sum('output_tokens'),
    cacheRead: sum('cache_read_input_tokens'),
    cacheWrite: sum('cache_creation_input_tokens'),
  };
}

// An agent works from each prompt it gets until its last entry before the next one; a resumed agent has several such spans.
function workSpans(entries) {
  const spans = [];
  for (const e of entries) {
    if (isPrompt(e) || spans.length === 0) spans.push({ startMs: e.at, endMs: e.at });
    else spans[spans.length - 1].endMs = Math.max(spans[spans.length - 1].endMs, e.at);
  }
  return spans;
}

// Spans in which the run stood still until the user answered: after a finished turn, or during AskUserQuestion.
function userWaits(entries) {
  const waits = [];
  const asked = new Map();
  let idleSince = null;
  for (const e of entries) {
    if (e.type === 'assistant') {
      idleSince = isTurnEnd(e) ? e.at : null;
      for (const b of blocks(e)) if (b.type === 'tool_use' && b.name === 'AskUserQuestion') asked.set(b.id, e.at);
    } else {
      if (idleSince !== null && isUserPrompt(e)) waits.push({ startMs: idleSince, endMs: e.at });
      for (const b of blocks(e)) if (asked.has(b.tool_use_id)) waits.push({ startMs: asked.get(b.tool_use_id), endMs: e.at });
    }
  }
  return waits;
}

const clip = (spans, from, to) => spans.map((s) => ({ ...s, startMs: Math.max(s.startMs, from), endMs: Math.min(s.endMs, to) })).filter((s) => s.startMs < s.endMs);

function readAgents(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^agent-.+\.jsonl$/.test(f)).map((f) => {
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch { /* type stays unknown */ }
    const entries = readEntries(path.join(dir, f));
    const last = entries.filter((e) => e.type === 'assistant').pop();
    const handedBack = Boolean(last) && blocks(last).some((b) => b.type === 'tool_use' && b.name === 'SubagentHandback');
    return {
      agent: String(meta.agentType || 'unknown').replace(/^ship-feature:/, ''),
      id: f.slice('agent-'.length, -'.jsonl'.length),
      finished: Boolean(last) && (isTurnEnd(last) || handedBack),
      entries,
      spans: workSpans(entries),
    };
  }).filter((a) => a.entries.length > 0);
}

function measureRun(mainEntries, allAgents) {
  const none = (reason) => ({ available: false, status: 'NOT AVAILABLE', source: 'claude-code-transcript', reason });
  if (allAgents.length === 0) return none('no agent ran in this session');
  const firstAgentAt = Math.min(...allAgents.map((a) => a.spans[0].startMs));
  const command = mainEntries.filter((e) => e.type === 'user' && COMMAND_RE.test(textOf(e))).pop();
  const start = command || mainEntries.filter((e) => isUserPrompt(e) && e.at <= firstAgentAt).pop();
  if (!start) return none('no prompt that started the run was found');

  const from = start.at;
  const agents = allAgents.filter((a) => a.spans.some((s) => s.endMs > from));
  if (agents.length === 0) return none('no agent ran since the last /ship-feature command');
  const lastWorkAt = Math.max(...agents.flatMap((a) => a.spans.map((s) => s.endMs)));
  const after = mainEntries.filter((e) => e.at >= lastWorkAt);
  // Later, unrelated work in the same session does not belong to the run: it ends with the turn that follows the last agent.
  const end = after.find(isTurnEnd) || after[after.length - 1];
  const to = end ? end.at : lastWorkAt;
  const inRun = (e) => e.at >= from && e.at <= to;

  const work = clip(agents.flatMap((a) => a.spans.map((s) => ({ ...s, agent: a.agent }))), from, to).sort((a, b) => a.startMs - b.startMs);
  const waits = clip(userWaits(mainEntries), from, to);
  const agentActiveMs = wf.computeActiveUnionMs(work);
  const userWaitMs = wf.computeActiveUnionMs([...work, ...waits]) - agentActiveMs;
  const wallClockMs = to - from;

  // Every stretch in which no agent ran, split into waiting for the user and the orchestrator's own time.
  const gaps = [];
  let cursor = { at: from, agent: null };
  for (const next of [...work, { startMs: to, endMs: to, agent: null }]) {
    if (next.startMs > cursor.at) {
      const waited = wf.computeActiveUnionMs(clip(waits, cursor.at, next.startMs));
      gaps.push({ after: cursor.agent, before: next.agent, orchestratorMs: next.startMs - cursor.at - waited, userWaitMs: waited });
    }
    if (next.endMs >= cursor.at) cursor = { at: next.endMs, agent: next.agent };
  }

  const packBuilds = mainEntries.filter(inRun).flatMap(blocks)
    .filter((b) => b.type === 'tool_use' && b.input && /context-pack\.js["']?\s+build\b/.test(String(b.input.command || ''))).length;
  const unfinished = agents.filter((a) => !a.finished).map((a) => a.agent);
  return {
    available: true,
    status: unfinished.length > 0 ? 'PARTIAL' : 'AVAILABLE',
    source: 'claude-code-transcript',
    wallClockMs,
    agentActiveMs,
    userWaitMs,
    orchestratorOnlyMs: wallClockMs - agentActiveMs - userWaitMs,
    sumAgentMs: work.reduce((n, s) => n + s.endMs - s.startMs, 0),
    contextPackBuilds: packBuilds,
    unfinishedAgents: unfinished,
    orchestratorTokens: sumTokens(mainEntries.filter(inRun)),
    agents: agents.map((a) => ({
      agent: a.agent,
      id: a.id,
      activeMs: clip(a.spans, from, to).reduce((n, s) => n + s.endMs - s.startMs, 0),
      finished: a.finished,
      tokens: sumTokens(a.entries.filter(inRun)),
    })),
    gaps,
    limits: LIMITS,
  };
}

function runtimeTiming() {
  const main = findInSession('.jsonl');
  if (!main) {
    return { available: false, status: 'NOT AVAILABLE', source: 'claude-code-transcript', reason: 'this host keeps no readable transcript for the session' };
  }
  return measureRun(readEntries(main), readAgents(path.join(main.slice(0, -'.jsonl'.length), 'subagents')));
}

module.exports = { measureRun, readEntries, readAgents, runtimeTiming };
