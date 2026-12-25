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
  assert.deepEqual([j.contextPackBuilds, j.contextPacks.unknown], [0, 1], 'a build without a result is unknown, not a build');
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

const digest = (c) => `sha256:${c.repeat(64)}`;
const receipt = (out, extra = {}) => JSON.stringify({ ok: true, role: 'backend', out, bytes: 10, markdownDigest: digest('a'), ...extra });
const BUILD = 'node x/context-pack.js build --role backend';

// Runs the orchestrator's shell calls ([command, output, isError]; no output means no result event) and one worker per list of tool calls.
function packs(commands, workers = []) {
  const step = (s, name, input, content, isError = false) => {
    const id = `t${s}-${Math.random()}`;
    return [say(s, id, 'tool_use', 1, tool(name, id, input)),
      ...(content === undefined ? [] : [user(s, [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }])])];
  };
  const agents = Object.fromEntries(workers.map((calls, i) => [`w${i}`, {
    type: 'backend-engineer',
    entries: [user(100, 'brief'), ...calls.flatMap(([name, input, content = 'ok', isError]) => step(101, name, input, content === null ? undefined : content, isError)), say(110, 'end', 'end_turn', 1)],
  }]));
  const r = run([
    user(0, COMMAND), ...commands.flatMap(([command, output, isError], i) => step(1 + i, 'Bash', { command }, output, isError)),
    say(99, 'x', 'end_turn', 1), notified(120), say(121, 'y', 'end_turn', 1),
  ], Object.keys(agents).length ? agents : { w: agent('backend-engineer', 100, 110) });
  assert.equal(r.status, 0, r.stderr);
  return { ...r.json.contextPacks, stdout: r.stdout, run: r.json };
}

test('timing --runtime: reports what became of each context pack without its path or text', () => {
  const read = (file) => ['Read', { file_path: file }];
  const out = [receipt('/tmp/one.md'), receipt('/tmp/two.md'), '# Context pack: é', 'Unknown role'];
  const r = packs([
    [BUILD, out[0]], [BUILD, [{ type: 'text', text: out[1] }]], [BUILD, out[2]], [BUILD, out[3], true],
    ['cd a && X=1 node "a b/context-pack.js" build --role qa > x.md', ''],
  ], [[read('/tmp/one.md'), read('/tmp/one.md')], [read('/tmp/one.md')]]);
  const { stdout, run: json, ...metrics } = r;
  assert.deepEqual(metrics, {
    status: 'PARTIAL', builds: 4, toFile: 2, inline: 1, failed: 1, unknown: 1,
    outputBytes: Buffer.byteLength(out.join('')), buildMs: 0, identicalRebuilds: 1,
    filesNeverRead: 1, filesReadUnverified: 0, filesSharedByAgents: 1, repeatedReadsByOneAgent: 1,
  });
  assert.equal(json.contextPackBuilds, 4);
  assert.equal(json.status, 'AVAILABLE', 'an unknown pack does not make time or tokens incomplete');
  assert.ok(!/\/tmp|Context pack:|Unknown role|"t\d+-/.test(stdout));
});

test('timing --runtime: a pack build counts only when the command surely ran it and its result shows the outcome', () => {
  const ok = receipt('/tmp/one.md');
  const cases = [
    // command, output, is_error, [builds, toFile, failed, unknown]
    ['run directly', BUILD, ok, false, [1, 1, 0, 0]],
    ['continued line, quoted path', `cd a && \\\n  node "$S/scripts/context-pack.js" build \\\n  --role qa 2>&1`, ok, false, [1, 1, 0, 0]],
    ['Windows path', '"C:\\Program Files\\nodejs\\node.exe" "C:\\s k\\context-pack.js" build --role qa', ok, false, [1, 1, 0, 0]],
    ['failed', BUILD, 'boom', true, [1, 0, 1, 0]],
    ['a later command failed, the receipt proves the build', `${BUILD}; false`, `${ok}\n`, true, [1, 1, 0, 0]],
    ['no result event', BUILD, undefined, false, [0, 0, 0, 1]],
    ['output does not show it', BUILD, '', false, [0, 0, 0, 1]],
    ['receipt without a real digest', BUILD, receipt('/tmp/one.md', { markdownDigest: 'sha256:x' }), false, [0, 0, 0, 1]],
    ['receipt that is not ok', BUILD, receipt('/tmp/one.md', { ok: false }), false, [0, 0, 0, 1]],
    ['two builds in one command', `${BUILD} && ${BUILD}`, `${ok}\n${receipt('/tmp/two.md', { markdownDigest: digest('b') })}`, false, [2, 2, 0, 0]],
    ['two builds, one of them failed', `${BUILD}; ${BUILD}`, ok, true, [1, 1, 0, 1]],
    ['a loop', `for r in a b; do ${BUILD}; done`, `${ok}\n${receipt('/tmp/two.md', { markdownDigest: digest('b') })}`, false, [2, 2, 0, 0]],
    ['search', `grep -rn "${BUILD}" docs 2>&1 | head -5`, '# Context pack: x', false, [0, 0, 0, 0]],
    ['search after a separator inside the quotes', `rg "a; ${BUILD}"`, ok, false, [0, 0, 0, 0]],
    ['commit message', `git commit -m "docs\n${BUILD}\n"`, ok, false, [0, 0, 0, 0]],
    ['comment', `ls # then; ${BUILD}`, ok, false, [0, 0, 0, 0]],
    ['documentation in a heredoc', `cat > a.md <<'EOF'\nRun \`it\`:\n${BUILD}\nEOF`, ok, false, [0, 0, 0, 0]],
    ['only the path', 'ls -la x/context-pack.js', 'x/context-pack.js', false, [0, 0, 0, 0]],
    ['heredoc fed to a shell', `bash <<EOF\n${BUILD}\nEOF`, ok, false, [0, 0, 0, 1]],
    ['heredoc piped to a shell', `cat <<'EOF' | sh\n${BUILD}\nEOF`, ok, false, [0, 0, 0, 1]],
    ['build after a heredoc', `cat > a.md <<EOF\ntext\nEOF\n${BUILD}`, ok, false, [1, 1, 0, 0]],
    ['build after an empty heredoc', `cat > a.md <<EOF\nEOF\n${BUILD}`, ok, false, [1, 1, 0, 0]],
    ['text run by another shell', `bash -c "${BUILD}"`, ok, false, [0, 0, 0, 1]],
    ['command substitution', `echo "$(${BUILD})"`, ok, false, [0, 0, 0, 1]],
    ['unknown launcher', 'npx tsx x/context-pack.js build --role qa', ok, false, [0, 0, 0, 1]],
  ];
  for (const [name, command, output, isError, expected] of cases) {
    const p = packs([[command, output, isError]]);
    assert.deepEqual([p.builds, p.toFile, p.failed, p.unknown], expected, name);
    assert.equal(p.status, expected[3] ? 'PARTIAL' : 'AVAILABLE', name);
  }
});

test('timing --runtime: understands what the real context-pack.js prints', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-rt-pack-'));
  try {
    const contract = path.join(__dirname, '..', 'benchmark', 'local-cache', 'fixture', 'contract.md');
    const build = (...args) => spawnSync(process.execPath, [path.join(path.dirname(SCRIPT), 'context-pack.js'), 'build', '--role', 'backend', '--contract', contract, ...args], { encoding: 'utf8' });
    const file = build('--out-dir', dir).stdout;
    const p = packs([[BUILD, file], [BUILD, build().stdout], [`${BUILD} --json`, build('--json').stdout]], [[['Read', { file_path: JSON.parse(file).out }]]]);
    assert.deepEqual([p.status, p.builds, p.toFile, p.inline, p.filesNeverRead], ['AVAILABLE', 3, 1, 2, 0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('timing --runtime: a receipt shown twice is one file, and only equal role and digest is an identical rebuild', () => {
  const one = receipt('/tmp/one.md');
  const count = (...outputs) => { const p = packs(outputs.map((o) => [BUILD, o])); return [p.toFile, p.identicalRebuilds]; };
  assert.deepEqual(count(`${one}\n${one}`), [1, 0]);
  assert.deepEqual(count(one, receipt('/tmp/two.md', { role: 'frontend' })), [2, 0]);
  assert.deepEqual(count(one, receipt('/tmp/two.md', { markdownDigest: digest('b') })), [2, 0]);
  assert.deepEqual(count(one, receipt('/tmp/two.md')), [2, 1]);
});

test('timing --runtime: a pack counts as read only when a known read operation succeeded on that exact path', () => {
  const P = '/tmp/one.md';
  const sh = (command, ...rest) => ['Bash', { command }, ...rest];
  const cases = [
    ['Read', ['Read', { file_path: P }], 'read'],
    ['Read of another file', ['Read', { file_path: '/tmp/one.md.bak' }], 'no'],
    ['Read that failed', ['Read', { file_path: P }, 'File does not exist', true], 'no'],
    ['Read without a result', ['Read', { file_path: P }, null], 'unverified'],
    ['Grep', ['Grep', { pattern: 'x', path: P }], 'no'],
    ['Glob', ['Glob', { pattern: P }], 'no'],
    ['Write', ['Write', { file_path: P, content: 'x' }], 'no'],
    ['Edit', ['Edit', { file_path: P, old_string: 'a', new_string: 'b' }], 'no'],
    ['Write that mentions it', ['Write', { file_path: '/tmp/x', content: `see ${P}` }], 'no'],
    ['cat', sh(`cat ${P}`), 'read'],
    ['cat, quoted, after cd', sh(`cd /x && cat "${P}" 2>/dev/null | head -50`), 'read'],
    ['sed -n', sh(`sed -n '1,40p' '${P}'`), 'read'],
    ['cat of another file', sh(`cat ${P}.bak`), 'no'],
    ['cat that failed', sh(`cat ${P}`, 'No such file', true), 'unverified'],
    ['cat into another file', sh(`cat ${P} > /tmp/x`), 'no'],
    ['cat over it', sh(`cat > ${P} <<EOF\nx\nEOF`), 'no'],
    ['ls', sh(`ls -l ${P}`), 'no'],
    ['grep', sh(`grep -n x ${P}`), 'no'],
    ['echo of a cat command', sh(`echo "x; cat ${P}"`), 'no'],
    ['script that may read it', sh(`python3 -c "print(open('${P}').read())"`), 'unverified'],
    ['copy', sh(`cp ${P} /tmp/x`), 'unverified'],
    ['through a variable', sh(`F=${P}; cat "$F"`), 'unverified'],
    ['unknown tool', ['mcp__files__open', { target: { uri: P } }], 'unverified'],
    ['never mentioned', sh('npm test'), 'no'],
  ];
  for (const [name, call, expected] of cases) {
    const p = packs([[BUILD, receipt(P)]], [[call, call]]);
    assert.deepEqual([p.repeatedReadsByOneAgent, p.filesNeverRead, p.filesReadUnverified],
      { read: [1, 0, 0], no: [0, 1, 0], unverified: [0, 0, 1] }[expected], name);
    assert.equal(p.status, expected === 'unverified' ? 'PARTIAL' : 'AVAILABLE', name);
  }
  const windows = 'C:\\Temp\\one.md';
  assert.equal(packs([[BUILD, receipt(windows)]], [[['Read', { file_path: 'C:/Temp/one.md' }]]]).filesNeverRead, 0);
});

test('timing --runtime: one response written twice counts once, and a missing required count is not taken as zero', () => {
  const twice = { type: 'pm-architect', entries: [user(1, 'brief'), say(3, 'm', 'tool_use', 9), say(4, 'm', 'end_turn', 9)] };
  const main = [user(0, COMMAND), say(1, 'a', 'end_turn', 3), notified(5), say(6, 'b', 'end_turn', 4)];
  assert.deepEqual(run(main, { pm: twice }).json.agents[0].tokens, { responses: 1, input: 1, output: 9, cacheRead: 100, cacheWrite: 10 });
  for (const field of ['input_tokens', 'output_tokens']) {
    const broken = agent('pm-architect', 1, 5);
    delete broken.entries[1].message.usage[field];
    const j = run(main, { pm: broken }).json;
    assert.deepEqual([j.capabilities.tokens, j.agents[0].tokens], ['INVALID', null], field);
  }
});

test('timing --runtime: damaged or empty agent transcripts are reported, not left out of the run', () => {
  const main = [user(0, COMMAND), say(1, 'a', 'end_turn', 3), notified(5), say(6, 'b', 'end_turn', 4)];
  const pm = agent('pm-architect', 1, 5);
  const noTime = say(3, 'z', 'tool_use', 50);
  delete noTime.timestamp;
  for (const [name, agents, problem] of [
    ['broken line', { pm: { ...pm, entries: [pm.entries[0], '{"type":"assis', pm.entries[1]] } }, /1 transcript line/],
    ['response without a time', { pm: { ...pm, entries: [pm.entries[0], noTime, pm.entries[1]] } }, /1 transcript line/],
    ['empty transcript', { pm, be: { type: 'backend-engineer', entries: [] } }, /1 agent transcript/],
  ]) {
    const j = run(main, agents).json;
    assert.deepEqual([j.status, j.capabilities.timing, j.capabilities.tokens, j.contextPacks.status], ['PARTIAL', 'PARTIAL', 'PARTIAL', 'PARTIAL'], name);
    assert.match(j.problems.join(), problem, name);
  }
  const none = run(main, { be: { type: 'backend-engineer', entries: [] } }).json;
  assert.deepEqual([none.available, none.status], [false, 'INVALID']);
  assert.equal(run([]).json.status, 'INVALID', 'empty main transcript');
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
