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
// Tool names of Claude Code. Any other tool that gets the path of a pack may have read it or not: NOT VERIFIED, never assumed.
const READ_TOOLS = { Read: 'file_path' };
const NOT_A_READ = ['Grep', 'Glob', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'TodoWrite', 'SubagentHandback'];
const SHOWS_FILE = /^(?:cat|head|tail|nl|less|more|sed\s+-n|Get-Content)\s/i;
// Commands that never run the text they are given. Everything else might.
const HANDLES_TEXT = /^(?:cat|head|tail|nl|less|more|sed\s+-n|Get-Content|cd|ls|[ef]?grep|rg|echo|printf|git|gh|wc|stat|test|touch|tee|rm|mkdir)(?:\s|$)/i;
const HEREDOC_RE = /(?<!<)<<-?[ \t]*(["']?)([A-Za-z_]\w*)\1([^\n]*)((?:\n(?![ \t]*\2[ \t]*(?:\n|$))[^\n]*)*)(?:\n[ \t]*\2[ \t]*(?=\n|$))?/g;
const SUBSTITUTION_RE = /\$\(|`/;
const PACK_BUILD_RE = /^(?:\S*[\\/])?node(?:\.exe)?\s+(?:\S*[\\/])?context-pack\.js\s+build(?:\s|$)/;
const PACK_MENTION_RE = /context-pack\.js\S*\s+build\b/;
const LIMITS = [
  'Time spent waiting for a permission prompt cannot be told apart from tool time.',
  'orchestratorOnlyMs is the time in which no agent ran and no user answer was awaited; it includes model, tool and host time.',
  'contextPacks covers packs built by the orchestrator; bytes are what the build commands printed, not tokens, and unknown and filesReadUnverified are events the transcript does not prove, and a read counts only for a known read of the exact path.',
];

// `stats.badLines` counts lines that cannot be parsed, except the last one, which may still be being written, and messages without a
// usable time or content: leaving them out unseen would make the run look shorter and cheaper.
function readEntries(file, stats = {}) {
  const entries = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (const [i, line] of lines.entries()) {
    let entry = null;
    try { entry = line ? JSON.parse(line) : null; } catch { if (i < lines.length - 1) stats.badLines = (stats.badLines || 0) + 1; }
    const at = entry ? wf.parseTimestampMs(entry.timestamp) : null;
    if (!entry || !['user', 'assistant'].includes(entry.type)) continue;
    if (at !== null && entry.message) entries.push({ ...entry, at });
    else stats.badLines = (stats.badLines || 0) + 1;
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

// The simple commands of a shell line, without the text they carry (heredoc bodies, quoted arguments, comments). Not a shell parser:
// it only has to be right when it says that something ran. `quoted` returns what to keep of a quoted argument.
function shellSegments(command, quoted) {
  let substitution = false;
  const code = command
    .replace(HEREDOC_RE, (_, quote, tag, rest, body) => { substitution ||= !quote && SUBSTITUTION_RE.test(body); return `<< ${rest}`; })
    .replace(/\\\r?\n/g, ' ')
    .replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, (q) => { substitution ||= q[0] === '"' && SUBSTITUTION_RE.test(q); return quoted(q.slice(1, -1)) || "''"; })
    .replace(/(^|\s)#[^\n]*/g, '$1')
    .replace(/\d*>&\d+|\b2>>?\s*\S+/g, '')
    .replace(/&>/g, '>');
  const segments = code.split(/[;&|\n]+/).map((s) => s.replace(/^(?:[({!\s]|(?:do|then|else|time)\s|\w+=\S*\s)+/, '').trim()).filter(Boolean);
  return substitution || SUBSTITUTION_RE.test(code) ? [...segments, '$(...)'] : segments;
}

// How many pack builds a command surely starts (`runs`), or that it might start one in a way that cannot be told (`maybe`).
function packCommand(command) {
  if (!PACK_MENTION_RE.test(command)) return { runs: 0, maybe: false };
  const segments = shellSegments(command, (q) => (/(?:^|[\\/])(context-pack\.js|node(?:\.exe)?)$/.exec(q) || [])[1]);
  const runs = segments.filter((s) => PACK_BUILD_RE.test(s)).length;
  return { runs, maybe: runs === 0 && !segments.every((s) => HANDLES_TEXT.test(s)) };
}

// 'read' needs a known read operation on exactly this file that succeeded; 'unverified' means the path was used in a way that may be one.
function packRead(use, result, file) {
  const names = [file, file.replace(/\\/g, '/')];
  const input = JSON.stringify(use.input);
  if (!names.some((n) => input.includes(JSON.stringify(n).slice(1, -1)))) return 'no';
  const parameter = READ_TOOLS[use.name];
  if (parameter) {
    if (!names.includes(use.input[parameter])) return 'no';
    return !result ? 'unverified' : result.is_error ? 'no' : 'read';
  }
  if (NOT_A_READ.includes(use.name)) return 'no';
  if (typeof use.input.command !== 'string') return 'unverified';
  const mark = '\u0001';
  const segments = shellSegments(names.reduce((c, n) => c.split(n).join(mark), use.input.command), (q) => (q === mark ? mark : ''));
  const shown = segments.some((s) => SHOWS_FILE.test(s) && !s.includes('>') && s.split(/\s+/).includes(mark));
  if (shown) return result && !result.is_error ? 'read' : 'unverified';
  return segments.every((s) => HANDLES_TEXT.test(s)) ? 'no' : 'unverified';
}

const isReceipt = (r) => Boolean(r) && r.ok === true && [r.out, r.role].every((v) => typeof v === 'string' && v !== '')
  && Number.isInteger(r.bytes) && /^sha256:[0-9a-f]{64}$/.test(r.markdownDigest);

// What became of the packs the orchestrator built: how many went to a file or inline, and which agents opened the files.
// Only what a command's own result proves is counted; the rest is `unknown`.
function packUse(entries, agents, incomplete) {
  const uses = (list) => list.flatMap((e) => blocks(e).filter((b) => b.type === 'tool_use' && b.input).map((b) => ({ ...b, at: e.at })));
  const resultsOf = (list) => new Map(list.flatMap((e) => blocks(e).filter((b) => b.type === 'tool_result').map((b) => [b.tool_use_id, { ...b, at: e.at }])));
  const results = resultsOf(entries);
  const files = new Map(); // by path: a receipt that is printed twice is still one file
  const n = { inline: 0, failed: 0, unknown: 0, outputBytes: 0, buildMs: 0 };
  for (const b of uses(entries)) {
    const { runs, maybe } = packCommand(String(b.input.command || ''));
    const result = results.get(b.id);
    if (runs === 0 || !result) { n.unknown += runs || Number(maybe); continue; }
    const text = typeof result.content === 'string' ? result.content
      : (Array.isArray(result.content) ? result.content : []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const receipts = new Map();
    for (const line of text.split('\n')) {
      try { const r = JSON.parse(line); if (isReceipt(r)) receipts.set(r.out, r); } catch { /* not the receipt line */ }
    }
    for (const [out, r] of receipts) files.set(out, r);
    const rest = Math.max(0, runs - receipts.size);
    const inline = result.is_error ? 0 : Math.min(rest, (text.match(/(?:^|\n|")# Context pack: /g) || []).length);
    const failed = Number(result.is_error === true && runs === 1 && rest === 1); // with several builds it is not known which one failed
    n.inline += inline;
    n.failed += failed;
    n.unknown += rest - inline - failed;
    if (receipts.size + inline + failed > 0) { n.outputBytes += Buffer.byteLength(text); n.buildMs += result.at - b.at; }
  }
  const workers = agents.map((a) => ({ uses: uses(a.entries), results: resultsOf(a.entries) }));
  const reads = [...files.keys()].map((file) => {
    const seen = workers.map((w) => w.uses.map((b) => packRead(b, w.results.get(b.id), file)));
    return { perAgent: seen.map((s) => s.filter((r) => r === 'read').length).filter((c) => c > 0), unverified: seen.flat().includes('unverified') };
  });
  const packs = [...files.values()];
  return {
    status: incomplete || n.unknown > 0 || reads.some((r) => r.unverified) ? 'PARTIAL' : 'AVAILABLE',
    builds: files.size + n.inline + n.failed,
    toFile: files.size,
    inline: n.inline,
    failed: n.failed,
    unknown: n.unknown,
    outputBytes: n.outputBytes,
    buildMs: n.buildMs,
    identicalRebuilds: files.size - new Set(packs.map((f) => `${f.role} ${f.markdownDigest}`)).size,
    filesNeverRead: reads.filter((r) => r.perAgent.length === 0 && !r.unverified).length,
    filesReadUnverified: reads.filter((r) => r.perAgent.length === 0 && r.unverified).length,
    filesSharedByAgents: reads.filter((r) => r.perAgent.length > 1).length,
    repeatedReadsByOneAgent: reads.flatMap((r) => r.perAgent).reduce((sum, c) => sum + c - 1, 0),
  };
}

function readAgents(dir, stats = {}) {
  if (!fs.existsSync(dir)) return [];
  const agents = fs.readdirSync(dir).filter((f) => /^agent-.+\.jsonl$/.test(f)).map((f) => {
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
  });
  const usable = agents.filter((a) => a.entries.length > 0);
  stats.emptyAgents = agents.length - usable.length;
  return usable;
}

function measureRun(mainEntries, allAgents, stats = {}) {
  const none = (reason) => ({ available: false, status: 'NOT AVAILABLE', source: 'claude-code-transcript', reason });
  const emptyAgents = stats.emptyAgents || 0;
  if (allAgents.length === 0 && emptyAgents > 0) return { ...none('no agent transcript has a usable entry'), status: 'INVALID' };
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

  const unfinished = agents.filter((a) => !a.finished).map((a) => a.agent);
  const mainUsage = sumTokens(mainEntries.filter(inRun));
  const usage = new Map(agents.map((a) => [a, sumTokens(a.entries.filter(inRun))]));
  const usageStates = [mainUsage, ...usage.values()].map((u) => u.status);
  const badLines = stats.badLines || 0;
  const incomplete = unfinished.length > 0 || badLines > 0 || emptyAgents > 0;
  const contextPacks = packUse(mainEntries.filter(inRun), agents.map((a) => ({ entries: a.entries.filter(inRun) })), incomplete);
  let tokenStatus = usageStates.every((s) => s === usageStates[0]) ? usageStates[0] : 'PARTIAL';
  if (usageStates.includes('INVALID')) tokenStatus = 'INVALID';
  else if (tokenStatus === 'AVAILABLE' && incomplete) tokenStatus = 'PARTIAL';
  const problems = [
    ...(unfinished.length > 0 ? [`agents that have not finished: ${unfinished.join(', ')}`] : []),
    ...(badLines > 0 ? [`${badLines} transcript line(s) cannot be used`] : []),
    ...(emptyAgents > 0 ? [`${emptyAgents} agent transcript(s) without a usable entry`] : []),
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
