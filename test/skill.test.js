const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { AGENTS, build, sections } = require('../scripts/build-agents.js');

const root = path.join(__dirname, '..');
const skillDir = path.join(root, 'skills', 'ship-feature');
const lf = (s) => s.replace(/\r\n/g, '\n');
const text = (...p) => lf(fs.readFileSync(path.join(...p), 'utf8'));

// Minimal frontmatter reader: `key: value`, quoted strings, and [a, b] lists.
function frontmatter(source) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(source);
  assert.ok(m, 'file starts with a --- frontmatter block');
  const out = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z$][\w$-]*):\s*(.*)$/.exec(line);
    assert.ok(kv, `frontmatter line "${line}" is "key: value"`);
    let v = kv[2];
    if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    else if (v.startsWith('"')) v = JSON.parse(v);
    out[kv[1]] = v;
  }
  return { data: out, body: source.slice(m[0].length) };
}

const READ_ONLY = new Set(['spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']);
const CLAUDE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'PowerShell', 'NotebookEdit']);
const CLAUDE_FORBIDDEN_IN_PLUGINS = ['hooks', 'mcpServers', 'permissionMode'];
const AGY_TOOLS = new Set(['read_file', 'edit_file', 'write_file', 'run_command', 'send_message', 'search_web']);
const AGY_MODELS = new Set(['inherit', 'flash', 'pro', 'flash_lite']);
const AGY_POLICIES = new Set(['off', 'auto', 'eager', 'sandbox']);

test('SKILL.md frontmatter and size limits', () => {
  const src = text(skillDir, 'SKILL.md');
  const { data, body } = frontmatter(src);
  assert.strictEqual(data.name, 'ship-feature');
  assert.ok(data.name.length <= 64);
  assert.ok(data.description && data.description.length <= 1024, 'description present and within 1024 characters');
  assert.strictEqual(data['argument-hint'], '[prompt-fitur] [@path-ke-prd.md]');
  assert.ok(src.split('\n').length < 500, 'body under 500 lines');
  assert.ok(Buffer.byteLength(src) < 24000, 'under the 24,000 byte preload limit');
  assert.ok(body.includes('$ARGUMENTS'));
});

test('every reference SKILL.md names exists, and no reference is orphaned', () => {
  const src = text(skillDir, 'SKILL.md');
  const named = new Set([...src.matchAll(/references\/([\w.-]+\.md)/g)].map((m) => m[1]));
  const onDisk = new Set(fs.readdirSync(path.join(skillDir, 'references')));
  for (const n of named) assert.ok(onDisk.has(n), `SKILL.md names references/${n}, which is missing`);
  for (const f of onDisk) assert.ok(named.has(f), `references/${f} is never mentioned by SKILL.md`);
});

test('SKILL.md delegates to all six agents by name and keeps the four phases and the gate', () => {
  const src = text(skillDir, 'SKILL.md');
  for (const a of AGENTS) assert.ok(src.includes(`\`${a.name}\``), `SKILL.md names ${a.name}`);
  for (const heading of ['## Phase 1', '## Human Approval Gate', '## Phase 2', '## Phase 3', '## Phase 4', '## Final report']) {
    assert.ok(src.includes(heading), heading);
  }
  for (const state of ['PHASE_1', 'AWAITING_APPROVAL', 'PHASE_2', 'PHASE_3', 'PHASE_4', 'DONE', 'BLOCKED']) {
    assert.ok(src.includes(state), `state ${state}`);
  }
  for (const word of ['lanjut', 'continue', 'proceed', 'approved']) assert.ok(src.includes(word), `approval word ${word}`);
  assert.match(src, /never approval/);
});

test('audit is part of the one review pass: skill, reviewer profile, and checklist agree', () => {
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /code review, security review, and audit in one pass/);
  assert.match(skill, /category `audit`/);
  assert.match(skill, /pre-existing/);
  assert.match(skill, /whole repository only if the user/);
  const checklist = text(skillDir, 'references', 'audit-checklist.md');
  for (const area of ['Scope', 'What to look for', 'Report each finding', 'Severity', 'What happens to a finding']) {
    assert.ok(checklist.includes(`## ${area}`), `audit checklist has "${area}"`);
  }
  for (const platformDir of ['agents', 'agents-claude']) {
    const body = text(root, platformDir, 'quality-unslop-reviewer.md');
    assert.match(body, /audit-checklist\.md/, `${platformDir}: reviewer walks the audit checklist`);
    assert.match(body, /pre-existing/, `${platformDir}: reviewer marks pre-existing findings`);
  }
  assert.strictEqual(AGENTS.length, 6, 'audit is folded into the reviewer, not a seventh agent');
});

test('agent-roles.md holds the shared bar and one section per agent', () => {
  const sec = sections(text(skillDir, 'references', 'agent-roles.md'));
  assert.ok(sec['Shared bar (all roles)']);
  for (const a of AGENTS) {
    assert.ok(sec[a.heading], `section "${a.heading}"`);
    assert.match(sec[a.heading], /Boundary:/, `${a.name} states its boundary`);
  }
});

test('generated agent files are in sync with agent-roles.md', () => {
  for (const f of build()) {
    assert.strictEqual(text(root, f.path), f.content, `${f.path} is stale: run node scripts/build-agents.js`);
  }
});

for (const [platform, dir] of [['Claude Code', 'agents-claude'], ['Antigravity', 'agents']]) {
  test(`${platform}: six agents with unique names, real descriptions, and role text`, () => {
    const files = fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.md')).sort();
    assert.deepStrictEqual(files, AGENTS.map((a) => `${a.name}.md`).sort());
    const names = new Set();
    for (const f of files) {
      const { data, body } = frontmatter(text(root, dir, f));
      assert.strictEqual(data.name, path.basename(f, '.md'), `${f}: name matches file name`);
      assert.ok(!names.has(data.name), `duplicate name ${data.name}`);
      names.add(data.name);
      assert.ok(data.description.length >= 60, `${f}: description is meaningful`);
      assert.match(body, /principal/i, `${f}: carries the principal-level profile`);
      assert.match(body, /Boundary:/, `${f}: carries its boundary`);
      assert.match(body, /Shared bar/, `${f}: carries the shared bar`);
    }
  });
}

test('Claude Code agents: valid tools, no plugin-ignored fields, read-only roles cannot write', () => {
  for (const a of AGENTS) {
    const { data } = frontmatter(text(root, 'agents-claude', `${a.name}.md`));
    const tools = data.tools.split(',').map((s) => s.trim());
    for (const t of tools) assert.ok(CLAUDE_TOOLS.has(t), `${a.name}: unknown tool ${t}`);
    for (const k of CLAUDE_FORBIDDEN_IN_PLUGINS) assert.ok(!(k in data), `${a.name}: ${k} is ignored for plugin agents`);
    if (READ_ONLY.has(a.name)) {
      for (const w of ['Edit', 'Write', 'NotebookEdit']) assert.ok(!tools.includes(w), `${a.name} must not have ${w}`);
      for (const w of ['Edit', 'Write']) assert.ok(data.disallowedTools.includes(w), `${a.name} disallows ${w}`);
    }
  }
  const pm = frontmatter(text(root, 'agents-claude', 'pm-architect.md')).data.tools;
  assert.ok(!/Bash|PowerShell/.test(pm), 'PM & Architect has no shell');
});

test('Antigravity agents: valid fields and tools, worker-only, read-only roles cannot edit', () => {
  for (const a of AGENTS) {
    const { data } = frontmatter(text(root, 'agents', `${a.name}.md`));
    assert.strictEqual(data.subagent, 'true', `${a.name}: subagent`);
    assert.strictEqual(data.mainAgent, 'false', `${a.name}: worker-only`);
    assert.ok(AGY_MODELS.has(data.model), `${a.name}: model ${data.model}`);
    assert.ok(Array.isArray(data.tools) && data.tools.length, `${a.name}: tools is a list`);
    for (const t of data.tools) assert.ok(AGY_TOOLS.has(t), `${a.name}: tool "${t}" is not a documented name (a wrong name can hang the sub-agent)`);
    if (data.commandExecutionPolicy) assert.ok(AGY_POLICIES.has(data.commandExecutionPolicy));
    if (READ_ONLY.has(a.name)) {
      for (const w of ['edit_file', 'write_file']) assert.ok(!data.tools.includes(w), `${a.name} must not have ${w}`);
    }
  }
});

test('only the workers that implement code can edit files', () => {
  const canEdit = AGENTS.filter((a) => {
    const { data } = frontmatter(text(root, 'agents', `${a.name}.md`));
    return data.tools.includes('edit_file') || data.tools.includes('write_file');
  }).map((a) => a.name).sort();
  assert.deepStrictEqual(canEdit, ['backend-engineer', 'frontend-engineer', 'pm-architect']);
});

test('local links in README.md and the skill point at files that exist', () => {
  const docs = [path.join(root, 'README.md'), path.join(skillDir, 'SKILL.md'), ...fs.readdirSync(path.join(skillDir, 'references')).map((f) => path.join(skillDir, 'references', f))];
  for (const file of docs) {
    for (const m of text(file).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1].split('#')[0];
      if (!target || /^[a-z]+:/i.test(target)) continue;
      assert.ok(fs.existsSync(path.resolve(path.dirname(file), target)), `${path.basename(file)} links to missing ${target}`);
    }
  }
});
