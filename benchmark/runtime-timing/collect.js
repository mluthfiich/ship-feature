// Summarises past /ship-feature runs from the Claude Code transcripts on this machine with the same code as
// `workflow-check.js timing --runtime`. No model calls. Writes numbers only: no session ids, prompts or paths.
// Usage: node benchmark/runtime-timing/collect.js <projects dir> <project name filter> <min agents> > result.json
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { measureRun, readEntries, readAgents } = require('../../skills/ship-feature/scripts/runtime-metrics.js');

const [root, filter, minAgents] = process.argv.slice(2);
if (!root || !filter || !Number.isInteger(Number(minAgents))) {
  console.error('Usage: node collect.js <projects dir> <project name filter> <min agents>');
  process.exit(1);
}
const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? null : (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

const runs = [];
const skipped = [];
for (const project of fs.readdirSync(root).filter((p) => p.includes(filter))) {
  for (const file of fs.readdirSync(path.join(root, project)).filter((f) => f.endsWith('.jsonl'))) {
    const main = path.join(root, project, file);
    const stats = {};
    const agents = readAgents(path.join(main.slice(0, -'.jsonl'.length), 'subagents'), stats);
    if (agents.length < Number(minAgents)) continue;
    const entries = readEntries(main, stats);
    const r = measureRun(entries, agents, stats);
    const date = new Date(entries[0].at).toISOString().slice(0, 10);
    if (r.status !== 'AVAILABLE') { skipped.push({ date, status: r.status, reason: r.reason || r.problems.join('; ') }); continue; }
    const { gaps, limits, source, available, unfinishedAgents, capabilities, problems, ...rest } = r;
    runs.push({
      date,
      ...rest,
      agents: rest.agents.map(({ id, ...a }) => a),
      handoffGapsMs: gaps.filter((g) => g.after && g.before).map((g) => g.orchestratorMs),
    });
  }
}
runs.sort((a, b) => a.date.localeCompare(b.date) || a.wallClockMs - b.wallClockMs);

const share = (key) => median(runs.map((r) => r[key] / (r.wallClockMs - r.userWaitMs)));
const agentTokens = (r, key) => r.agents.reduce((n, a) => n + (a.tokens ? a.tokens[key] : 0), 0);
console.log(JSON.stringify({
  schemaVersion: 1,
  source: 'claude-code-transcript',
  minAgents: Number(minAgents),
  node: process.version,
  runsMeasured: runs.length,
  runsSkipped: skipped,
  runsThatBuiltAPack: runs.filter((r) => r.contextPacks.toFile + r.contextPacks.inline > 0).length,
  runsWithUnverifiedPackUse: runs.filter((r) => r.contextPacks.status !== 'AVAILABLE').length,
  medians: {
    workMs: median(runs.map((r) => r.wallClockMs - r.userWaitMs)),
    agentActiveMs: median(runs.map((r) => r.agentActiveMs)),
    orchestratorOnlyMs: median(runs.map((r) => r.orchestratorOnlyMs)),
    orchestratorOnlyShare: share('orchestratorOnlyMs'),
    handoffGapMs: median(runs.flatMap((r) => r.handoffGapsMs)),
    orchestratorOutputTokens: median(runs.map((r) => r.orchestratorTokens.output)),
    agentOutputTokens: median(runs.map((r) => agentTokens(r, 'output'))),
    orchestratorCacheReadShare: median(runs.map((r) => r.orchestratorTokens.cacheRead / (r.orchestratorTokens.cacheRead + agentTokens(r, 'cacheRead')))),
  },
  runs,
}, null, 2));
