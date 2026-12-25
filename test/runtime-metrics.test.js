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
    const write = (file, entries) => fs.writeFileSync(file, `${entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}\n{"half`);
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
  assert.deepEqual([j.capabilities.timing, j.capabilities.tokens], ['PARTIAL', 'PARTIAL']);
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

test('timing --runtime: a runtime without a Claude Code session gets NOT AVAILABLE with the reason, never an estimate', () => {
  const { CLAUDE_CODE_SESSION_ID, ...env } = process.env;
  const r = spawnSync(process.execPath, [SCRIPT, 'timing', '--runtime', '--compact'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(j), ['available', 'status', 'source', 'reason'], 'no numbers at all');
  assert.equal(j.status, 'NOT AVAILABLE');
  assert.match(j.reason, /not a Claude Code session.*Antigravity/);
});

test('timing --runtime: an unusable transcript is INVALID, a damaged line makes the run PARTIAL', () => {
  const invalid = run(['not json', '{"type":"user"}']).json;
  assert.deepEqual([invalid.available, invalid.status], [false, 'INVALID']);

  const agents = { pm: agent('pm-architect', 1, 5) };
  const whole = [user(0, COMMAND), say(1, 'a', 'end_turn', 1), notified(5), say(6, 'b', 'end_turn', 1)];
  assert.deepEqual(run(whole, agents).json.capabilities, { timing: 'AVAILABLE', tokens: 'AVAILABLE', cacheTokens: 'AVAILABLE', cost: 'NOT AVAILABLE' });
  const damaged = run([...whole.slice(0, 2), '{"type":"assis', ...whole.slice(2)], agents).json;
  assert.equal(damaged.status, 'PARTIAL');
  assert.deepEqual(damaged.capabilities, { timing: 'PARTIAL', tokens: 'PARTIAL', cacheTokens: 'PARTIAL', cost: 'NOT AVAILABLE' });
  assert.match(damaged.problems.join(), /1 transcript line/);
});

test('timing --runtime: invalid or missing token counts give null and a status, not a smaller total', () => {
  const measure = (change) => {
    const broken = agent('pm-architect', 1, 5);
    change(broken.entries[1].message);
    return run([user(0, COMMAND), say(1, 'a', 'end_turn', 3), notified(5), say(6, 'b', 'end_turn', 4)], { pm: broken }).json;
  };
  for (const bad of [-1, 1.5, '7']) {
    const j = measure((m) => { m.usage.output_tokens = bad; });
    assert.equal(j.capabilities.tokens, 'INVALID', String(bad));
    assert.equal(byName(j, 'pm-architect').tokens, null);
    assert.equal(j.orchestratorTokens.output, 7, 'valid counts of others are kept');
    assert.deepEqual([j.status, j.capabilities.timing], ['PARTIAL', 'AVAILABLE']);
  }
  const missing = measure((m) => { delete m.usage; });
  assert.deepEqual([missing.capabilities.tokens, byName(missing, 'pm-architect').tokens], ['PARTIAL', null]);
  const noCacheFields = measure((m) => { delete m.usage.cache_read_input_tokens; m.usage.cache_creation_input_tokens = null; });
  assert.equal(noCacheFields.status, 'AVAILABLE');
  assert.equal(byName(noCacheFields, 'pm-architect').tokens.cacheRead, 0);
});

test('timing --runtime: reports what became of each context pack without its path or text', () => {
  const build = (s, id) => say(s, `m${id}`, 'tool_use', 1, tool('Bash', id, { command: 'node x/context-pack.js build --role backend' }));
  const answer = (s, id, content, isError = false) => user(s, [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }]);
  const receipt = (out) => JSON.stringify({ ok: true, role: 'backend', out, bytes: 10, markdownDigest: 'sha256:same' });
  const read = (s, file) => say(s, `r${s}`, 'tool_use', 1, tool('Read', `r${s}`, { file_path: file }));
  const worker = (type, from, files) => ({ type, entries: [user(from, 'brief'), ...files.map((f, i) => read(from + 1 + i, f)), say(from + 5, `e-${type}`, 'end_turn', 1)] });
  const r = run([
    user(0, COMMAND),
    build(1, 'p1'), answer(3, 'p1', receipt('/tmp/one.md')),
    build(4, 'p2'), answer(5, 'p2', [{ type: 'text', text: receipt('/tmp/two.md') }]),
    build(6, 'p3'), answer(7, 'p3', '# Context pack: é'),
    build(8, 'p4'), answer(9, 'p4', 'Unknown role', true),
    say(9, 'g', 'tool_use', 1, tool('Bash', 'p5', { command: 'grep -rn "node context-pack.js build" docs' })), answer(9, 'p5', '# Context pack mentioned'),
    say(9, 'h', 'tool_use', 1, tool('Bash', 'p6', { command: 'cd a && X=1 node "a b/context-pack.js" build --role qa > x.md' })), answer(9, 'p6', ''),
    say(10, 'x', 'end_turn', 1), notified(40), say(41, 'y', 'end_turn', 1),
  ], { be: worker('backend-engineer', 11, ['/tmp/one.md', '/tmp/one.md']), fe: worker('frontend-engineer', 20, ['/tmp/one.md']) });
  assert.deepEqual(r.json.contextPacks, {
    builds: 5, toFile: 2, inline: 1, failed: 1, unknown: 1,
    outputBytes: Buffer.byteLength(receipt('/tmp/one.md') + receipt('/tmp/two.md') + '# Context pack: é' + 'Unknown role'),
    buildMs: 5000, identicalRebuilds: 1, filesNeverRead: 1, filesSharedByAgents: 1, repeatedReadsByOneAgent: 1,
  });
  assert.equal(r.json.contextPackBuilds, 5, 'a search for the words is not a build');
  assert.ok(!/\/tmp|Context pack:|Unknown role/.test(r.stdout));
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
