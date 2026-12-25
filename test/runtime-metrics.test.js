'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const T = (s) => new Date(Date.UTC(2026, 11, 25, 8, 0, s)).toISOString();
const COMMAND = '<command-name>/ship-feature</command-name>';
const user = (s, content, extra = {}) => ({ type: 'user', timestamp: T(s), message: { role: 'user', content }, ...extra });
const notified = (s) => user(s, '<task-notification>done', { origin: { kind: 'task-notification' } });
const result = (s, id) => user(s, [{ type: 'tool_result', tool_use_id: id, content: 'ok' }]);
const say = (s, id, stop, output, content = [{ type: 'text', text: 'SECRET-TEXT' }]) => ({
  type: 'assistant', timestamp: T(s),
  message: { id, stop_reason: stop, content, usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 } },
});
const tool = (name, id, input = {}) => [{ type: 'tool_use', name, id, input }];

function run(main, agents = {}, { args = [], env = {} } = {}) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-rt-'));
  try {
    const project = path.join(config, 'projects', 'p');
    const dir = path.join(project, 's-1', 'subagents');
    fs.mkdirSync(dir, { recursive: true });
    const write = (file, entries) => fs.writeFileSync(file, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n{"half`);
    if (main) write(path.join(project, 's-1.jsonl'), main);
    for (const [id, a] of Object.entries(agents)) {
      write(path.join(dir, `agent-${id}.jsonl`), a.entries);
      fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType: a.type }));
    }
    const r = spawnSync(process.execPath, [SCRIPT, 'timing', '--runtime', ...args], {
      encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 's-1', ...env },
    });
    return { ...r, json: r.stdout ? JSON.parse(r.stdout) : null };
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
}

const agent = (type, from, to) => ({ type, entries: [user(from, 'brief'), say(to, `m-${type}`, 'end_turn', 7)] });
const byName = (json, name) => json.agents.find((a) => a.agent === name);

test('timing --runtime: splits a run into agent, orchestrator and user-wait time that add up to the wall clock', () => {
  const r = run([
    say(0, 'old', 'end_turn', 999),
    user(10, COMMAND),
    say(12, 'a', 'tool_use', 5, tool('Bash', 't1', { command: 'node x/context-pack.js build --role backend' })),
    say(13, 'a', 'tool_use', 5, tool('Agent', 't2')), // same response written twice: usage counts once
    say(14, 'b', 'end_turn', 5),
    notified(30),
    say(32, 'c', 'end_turn', 5),
    user(92, 'approved'),
    say(94, 'd', 'tool_use', 5, tool('Agent', 't3')),
    notified(125),
    say(130, 'e', 'end_turn', 5),
    user(500, 'unrelated later work'),
    say(510, 'f', 'end_turn', 999),
  ], {
    pm: agent('ship-feature:pm-architect', 13, 30),
    be: agent('backend-engineer', 95, 115),
    fe: agent('frontend-engineer', 100, 125),
  });
  assert.equal(r.status, 0, r.stderr);
  const j = r.json;
  assert.equal(j.status, 'AVAILABLE');
  assert.equal(j.wallClockMs, 120000);
  assert.equal(j.agentActiveMs, 47000, 'overlapping agents count once');
  assert.equal(j.sumAgentMs, 62000);
  assert.equal(j.userWaitMs, 60000);
  assert.equal(j.orchestratorOnlyMs, 13000);
  assert.deepEqual(j.gaps.map((g) => [g.after, g.before, g.orchestratorMs, g.userWaitMs]), [
    [null, 'pm-architect', 3000, 0], ['pm-architect', 'backend-engineer', 5000, 60000], ['frontend-engineer', null, 5000, 0],
  ]);
  assert.equal(j.contextPackBuilds, 1);
  assert.deepEqual(j.orchestratorTokens, { responses: 5, input: 5, output: 25, cacheRead: 500, cacheWrite: 50 });
  assert.equal(byName(j, 'pm-architect').tokens.output, 7);
  assert.ok(!r.stdout.includes('SECRET-TEXT') && !r.stdout.includes('projects'), 'no transcript text or paths in the output');
});

test('timing --runtime: a resumed agent is idle between its prompts, and a user prompt while an agent runs is not a wait', () => {
  const j = run([
    user(0, COMMAND), say(2, 'a', 'end_turn', 1), user(10, 'how is it going?'), say(11, 'b', 'end_turn', 1), notified(20), say(60, 'c', 'end_turn', 1),
  ], {
    be: { type: 'backend-engineer', entries: [user(2, 'brief'), say(20, 'x', 'end_turn', 1), user(40, 'fix it'), say(50, 'y', 'end_turn', 1)] },
  }).json;
  assert.equal(byName(j, 'backend-engineer').activeMs, 28000);
  assert.equal(j.userWaitMs, 0);
  assert.equal(j.orchestratorOnlyMs, 32000);
});

test('timing --runtime: AskUserQuestion counts as waiting for the user', () => {
  const j = run([
    user(0, COMMAND), say(1, 'a', 'tool_use', 1, tool('AskUserQuestion', 'q')), result(41, 'q'), say(42, 'b', 'end_turn', 1), notified(50), say(51, 'c', 'end_turn', 1),
  ], { pm: agent('pm-architect', 42, 50) }).json;
  assert.equal(j.userWaitMs, 40000);
  assert.equal(j.orchestratorOnlyMs, 3000);
});

test('timing --runtime: an unfinished agent makes the result PARTIAL and only the last /ship-feature run counts', () => {
  const j = run([
    user(0, COMMAND), say(1, 'a', 'end_turn', 1), notified(5), say(6, 'b', 'end_turn', 1),
    user(100, COMMAND), say(101, 'c', 'end_turn', 1),
  ], {
    pm: agent('pm-architect', 1, 5),
    be: { type: 'backend-engineer', entries: [user(101, 'brief'), say(110, 'x', 'tool_use', 1)] },
  }).json;
  assert.equal(j.status, 'PARTIAL');
  assert.deepEqual(j.unfinishedAgents, ['backend-engineer']);
  assert.deepEqual(j.agents.map((a) => a.agent), ['backend-engineer']);
  assert.equal(j.wallClockMs, 10000);
});

test('timing --runtime: says NOT AVAILABLE instead of guessing, and rejects unknown arguments', () => {
  assert.equal(run(null).json.status, 'NOT AVAILABLE');
  assert.equal(run([user(0, COMMAND), say(1, 'a', 'end_turn', 1)]).json.reason, 'no agent ran in this session');
  assert.equal(run([user(0, COMMAND)], {}, { env: { CLAUDE_CODE_SESSION_ID: '../s-1' } }).json.available, false);
  const bad = run([user(0, COMMAND)], {}, { args: ['docs/task-contract.md'] });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /timing --runtime \[--compact\]/);
});

test('recorded runtime evidence is consistent and holds no ids, text or paths', () => {
  const dir = path.join(__dirname, '..', 'benchmark', 'results', 'runtime-timing-20261225');
  const raw = fs.readFileSync(path.join(dir, 'result.json'), 'utf8');
  const record = JSON.parse(raw);
  assert.equal(record.runs.length, 21);
  assert.equal(record.runsThatBuiltAPack, record.runs.filter((r) => r.contextPackBuilds > 0).length);
  for (const r of record.runs) assert.equal(r.agentActiveMs + r.userWaitMs + r.orchestratorOnlyMs, r.wallClockMs);
  assert.ok(!/[\\/]|sessionId|"id"/.test(raw), 'numbers and agent names only');
});
