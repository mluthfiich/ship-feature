// `workflow-check.js timing --runtime`: where the time and tokens of the current session's last /ship-feature run went, read from
// the transcripts Claude Code keeps on this machine. Claude Code only: other runtimes write other formats, which are not parsed.
// Nothing is estimated: NOT AVAILABLE without a transcript, INVALID when it cannot be used, PARTIAL when some of it is missing or
// broken (see `problems`). The output holds numbers, agent names and ids only, never prompt text or paths. Node >= 18, no dependencies.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const wf = require('./workflow-check.js');
const { findInSession } = require('./contract-from-agent.js');

const COMMAND_RE = /<command-name>\/(?:ship-feature:)?ship-feature<\/command-name>/;
const TURN_END = ['end_turn', 'stop_sequence'];
// Only a script run by node counts: searches and edits often contain the words "context-pack.js build" too.
const PACK_BUILD_RE = /(?:^|[;&|\n])\s*(?:\w+=\S+\s+)*["']?(?:[^\s"']*[\\/])?node(?:\.exe)?["']?\s+(?:"[^"]*context-pack\.js"|'[^']*context-pack\.js'|[^\s"']*context-pack\.js)\s+build\b/;
const LIMITS = [
  'Time spent waiting for a permission prompt cannot be told apart from tool time.',
  'orchestratorOnlyMs is the time in which no agent ran and no user answer was awaited; it includes model, tool and host time.',
  'contextPacks covers packs built by the orchestrator; bytes are what the build commands printed, not tokens, and a read is counted only when the agent used the exact path.',
];

// `stats.badLines` counts lines that cannot be parsed, except the last one, which may still be being written.
function readEntries(file, stats = {}) {
  const entries = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (const [i, line] of lines.entries()) {
    let entry = null;
    try { entry = line ? JSON.parse(line) : null; } catch { if (i < lines.length - 1) stats.badLines = (stats.badLines || 0) + 1; }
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
// A sum is given only when every response has valid counts: a total that silently skips some would look like a saving.
function sumTokens(entries) {
  const byId = new Map();
  for (const e of entries) if (e.type === 'assistant') byId.set(e.message.id || e.uuid || byId.size, e.message.usage);
  const usages = [...byId.values()];
  if (!usages.some(Boolean)) return { status: 'NOT AVAILABLE', tokens: null };
  if (!usages.every(Boolean)) return { status: 'PARTIAL', tokens: null };
  const count = (v) => Number.isInteger(v) && v >= 0;
  const cacheCount = (v) => v === undefined || v === null || count(v); // absent means the response used no cache
  if (!usages.every((u) => count(u.input_tokens) && count(u.output_tokens)
    && cacheCount(u.cache_read_input_tokens) && cacheCount(u.cache_creation_input_tokens))) return { status: 'INVALID', tokens: null };
  const sum = (key) => usages.reduce((n, u) => n + (u[key] || 0), 0);
  return {
    status: 'AVAILABLE',
    tokens: {
      responses: usages.length,
      input: sum('input_tokens'),
      output: sum('output_tokens'),
      cacheRead: sum('cache_read_input_tokens'),
      cacheWrite: sum('cache_creation_input_tokens'),
    },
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

// What became of the packs the orchestrator built: how many went to a file or inline, and which agents opened the files.
function packUse(entries, agents) {
  const uses = (list) => list.flatMap((e) => blocks(e).filter((b) => b.type === 'tool_use' && b.input).map((b) => ({ ...b, at: e.at })));
  const results = new Map(entries.flatMap((e) => blocks(e).filter((b) => b.type === 'tool_result').map((b) => [b.tool_use_id, { ...b, at: e.at }])));
  const builds = uses(entries).filter((b) => PACK_BUILD_RE.test(String(b.input.command || ''))).map((b) => {
    const result = results.get(b.id);
    if (!result) return { state: 'unknown' };
    const text = typeof result.content === 'string' ? result.content
      : (Array.isArray(result.content) ? result.content : []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    let receipt = null;
    for (const line of text.split('\n')) {
      try { const r = JSON.parse(line); if (r && r.ok === true && r.out && r.markdownDigest) receipt = r; } catch { /* not the receipt line */ }
    }
    const state = result.is_error ? 'failed' : receipt ? 'file' : text.includes('# Context pack') ? 'inline' : 'unknown';
    return { state, receipt, bytes: Buffer.byteLength(text), ms: result.at - b.at };
  });
  const known = builds.filter((b) => b.state !== 'unknown');
  const files = known.filter((b) => b.state === 'file').map((b) => b.receipt);
  // Reads of each file, one count per agent that opened it at least once.
  const reads = files.map((f) => agents.map((a) => uses(a.entries).filter((b) => Object.values(b.input).some((v) => typeof v === 'string' && v.includes(f.out))).length).filter((n) => n > 0));
  const count = (state) => known.filter((b) => b.state === state).length;
  const total = (key) => known.reduce((n, b) => n + (b[key] || 0), 0);
  return {
    builds: builds.length,
    toFile: count('file'),
    inline: count('inline'),
    failed: count('failed'),
    unknown: builds.length - known.length,
    outputBytes: total('bytes'),
    buildMs: total('ms'),
    identicalRebuilds: files.length - new Set(files.map((f) => `${f.role} ${f.markdownDigest}`)).size,
    filesNeverRead: reads.filter((r) => r.length === 0).length,
    filesSharedByAgents: reads.filter((r) => r.length > 1).length,
    repeatedReadsByOneAgent: reads.flat().reduce((n, r) => n + r - 1, 0),
  };
}

function readAgents(dir, stats = {}) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^agent-.+\.jsonl$/.test(f)).map((f) => {
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch { /* type stays unknown */ }
    const entries = readEntries(path.join(dir, f), stats);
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

function measureRun(mainEntries, allAgents, stats = {}) {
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

  const contextPacks = packUse(mainEntries.filter(inRun), agents.map((a) => ({ entries: a.entries.filter(inRun) })));
  const unfinished = agents.filter((a) => !a.finished).map((a) => a.agent);
  const mainUsage = sumTokens(mainEntries.filter(inRun));
  const usage = new Map(agents.map((a) => [a, sumTokens(a.entries.filter(inRun))]));
  const usageStates = [mainUsage, ...usage.values()].map((u) => u.status);
  const badLines = stats.badLines || 0;
  const incomplete = unfinished.length > 0 || badLines > 0;
  let tokenStatus = usageStates.every((s) => s === usageStates[0]) ? usageStates[0] : 'PARTIAL';
  if (usageStates.includes('INVALID')) tokenStatus = 'INVALID';
  else if (tokenStatus === 'AVAILABLE' && incomplete) tokenStatus = 'PARTIAL';
  const problems = [
    ...(unfinished.length > 0 ? [`agents that have not finished: ${unfinished.join(', ')}`] : []),
    ...(badLines > 0 ? [`${badLines} transcript line(s) cannot be parsed`] : []),
    ...(usageStates.some((s) => s !== 'AVAILABLE') ? ['token counts are missing or invalid for part of the run; the affected totals are null'] : []),
  ];
  return {
    available: true,
    status: problems.length > 0 ? 'PARTIAL' : 'AVAILABLE',
    source: 'claude-code-transcript',
    // The transcript carries no price, so cost is never reported here.
    capabilities: { timing: incomplete ? 'PARTIAL' : 'AVAILABLE', tokens: tokenStatus, cacheTokens: tokenStatus, cost: 'NOT AVAILABLE' },
    problems,
    wallClockMs,
    agentActiveMs,
    userWaitMs,
    orchestratorOnlyMs: wallClockMs - agentActiveMs - userWaitMs,
    sumAgentMs: work.reduce((n, s) => n + s.endMs - s.startMs, 0),
    contextPackBuilds: contextPacks.builds,
    contextPacks,
    unfinishedAgents: unfinished,
    orchestratorTokens: mainUsage.tokens,
    agents: agents.map((a) => ({
      agent: a.agent,
      id: a.id,
      activeMs: clip(a.spans, from, to).reduce((n, s) => n + s.endMs - s.startMs, 0),
      finished: a.finished,
      tokens: usage.get(a).tokens,
    })),
    gaps,
    limits: LIMITS,
  };
}

function runtimeTiming() {
  const unusable = (status, reason) => ({ available: false, status, source: 'claude-code-transcript', reason });
  if (!process.env.CLAUDE_CODE_SESSION_ID) {
    return unusable('NOT AVAILABLE', 'not a Claude Code session (CLAUDE_CODE_SESSION_ID is not set); other runtimes, Antigravity included, are not supported here');
  }
  const main = findInSession('.jsonl');
  if (!main) return unusable('NOT AVAILABLE', 'Claude Code keeps no transcript for this session');
  const stats = {};
  try {
    const entries = readEntries(main, stats);
    if (entries.length === 0) return unusable('INVALID', 'the session transcript has no usable entry');
    return measureRun(entries, readAgents(path.join(main.slice(0, -'.jsonl'.length), 'subagents'), stats), stats);
  } catch (error) {
    if (!error.code) throw error; // a defect, not an unreadable file
    return unusable('INVALID', `the session transcript cannot be read (${error.code})`);
  }
}

module.exports = { measureRun, readEntries, readAgents, runtimeTiming };
