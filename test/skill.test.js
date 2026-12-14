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

// No shell and no write tool: a shell can write files, so these are the only truly read-only roles.
const STRICT = ['pm-architect', 'researcher', 'ui-ux-designer', 'seo-specialist', 'spec-compliance-reviewer', 'quality-unslop-reviewer'];
const SHELL = ['Bash', 'PowerShell'];
const WRITE = ['Edit', 'Write', 'NotebookEdit'];
const CLAUDE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'PowerShell', 'NotebookEdit', 'WebSearch', 'WebFetch']);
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

test('SKILL.md delegates to all nine agents by name and keeps the four phases and the gate', () => {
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
  assert.strictEqual(AGENTS.length, 9, 'Researcher, UI/UX, and SEO are dedicated specialists; audit remains folded into the quality reviewer');
});

test('agent-roles.md holds the shared bar and one section per agent', () => {
  const roleSource = text(skillDir, 'references', 'agent-roles.md');
  const headings = [...roleSource.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.strictEqual(new Set(headings).size, headings.length, 'role headings must be unique');
  const sec = sections(roleSource);
  assert.ok(sec['Shared bar (all roles)']);
  for (const a of AGENTS) {
    assert.ok(sec[a.heading], `section "${a.heading}"`);
    assert.match(sec[a.heading], /Boundary:/, `${a.name} states its boundary`);
  }
});

test('UI/UX designer is a read-only pre-approval specialist with a Frontend handoff', () => {
  const sec = sections(text(skillDir, 'references', 'agent-roles.md'));
  const profile = sec['UI/UX designer'];
  assert.ok(profile, 'canonical UI/UX designer profile exists');
  assert.match(profile, /read-only/i);
  assert.match(profile, /no shell/i);
  assert.ok(profile.includes('docs/ui-ux-spec.md'));
  assert.match(profile, /NOT_APPLICABLE/);
  assert.match(profile, /12\. Frontend handoff/);

  const skill = text(skillDir, 'SKILL.md');
  assert.ok(skill.includes('Phase 1B: UI/UX Designer'));
  assert.ok(skill.includes('docs/ui-ux-spec.md'));
  assert.ok(skill.includes('No application implementation starts in this step'));
  assert.ok(skill.includes('implements `docs/ui-ux-spec.md` and Frontend-assigned `docs/seo-spec.md` items when present'));

  for (const dir of ['agents', 'agents-claude']) {
    const { data } = frontmatter(text(root, dir, 'ui-ux-designer.md'));
    assert.strictEqual(data.name, 'ui-ux-designer');
    if (dir === 'agents') {
      assert.deepStrictEqual(data.tools, ['read_file', 'send_message']);
      assert.strictEqual(data.subagent, 'true');
    } else {
      assert.deepStrictEqual(data.tools.split(',').map(s => s.trim()), ['Read', 'Grep', 'Glob']);
      assert.ok(data.disallowedTools.includes('Bash'));
      assert.ok(data.disallowedTools.includes('Write'));
    }
  }
});

test('Researcher and SEO specialist are read-only web-research agents with explicit applicability', () => {
  const sec = sections(text(skillDir, 'references', 'agent-roles.md'));
  for (const [name, artifact] of [['Researcher', 'docs/research-brief.md'], ['SEO specialist', 'docs/seo-spec.md']]) {
    const profile = sec[name];
    assert.ok(profile, `${name} canonical profile exists`);
    assert.match(profile, /read-only/i);
    assert.match(profile, /no shell/i);
    assert.ok(profile.includes(artifact));
  }
  assert.match(sec['Researcher'], /publication\/update date/i);
  assert.match(sec['SEO specialist'], /structured data/i);
  assert.match(sec['SEO specialist'], /Never promise search ranking/i);
  const skill = text(skillDir, 'SKILL.md');
  for (const phase of ['Phase 1A: Researcher', 'Phase 1B: UI/UX Designer', 'Phase 1C: SEO specialist']) assert.ok(skill.includes(phase));
  for (const artifact of ['docs/research-brief.md', 'docs/ui-ux-spec.md', 'docs/seo-spec.md']) assert.ok(skill.includes(artifact));
  for (const dir of ['agents', 'agents-claude']) for (const name of ['researcher', 'seo-specialist']) {
    const { data } = frontmatter(text(root, dir, `${name}.md`));
    assert.strictEqual(data.name, name);
    if (dir === 'agents') {
      assert.ok(data.tools.includes('search_web') && data.tools.includes('read_file'));
      assert.ok(!data.tools.includes('run_command') && !data.tools.includes('write_file'));
    } else {
      assert.ok(data.tools.includes('WebSearch') && data.tools.includes('WebFetch'));
      assert.ok(!data.tools.includes('Bash') && !data.tools.includes('Write'));
    }
  }
});

test('generated agent files are in sync with agent-roles.md', () => {
  for (const f of build()) {
    assert.strictEqual(text(root, f.path), f.content, `${f.path} is stale: run node scripts/build-agents.js`);
  }
});

for (const [platform, dir] of [['Claude Code', 'agents-claude'], ['Antigravity', 'agents']]) {
  test(`${platform}: nine agents with unique names, real descriptions, and role text`, () => {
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

test('Claude Code agents: valid tools, no plugin-ignored fields, strict roles have no shell and no write', () => {
  for (const a of AGENTS) {
    const { data } = frontmatter(text(root, 'agents-claude', `${a.name}.md`));
    const tools = data.tools.split(',').map((s) => s.trim());
    for (const t of tools) assert.ok(CLAUDE_TOOLS.has(t), `${a.name}: unknown tool ${t}`);
    for (const k of CLAUDE_FORBIDDEN_IN_PLUGINS) assert.ok(!(k in data), `${a.name}: ${k} is ignored for plugin agents`);
    const denied = (data.disallowedTools || '').split(',').map((s) => s.trim());
    if (STRICT.includes(a.name)) {
      const expected = ['Read', 'Grep', 'Glob'];
      if (['researcher', 'seo-specialist'].includes(a.name)) expected.push('WebSearch', 'WebFetch');
      assert.deepStrictEqual(tools, expected, `${a.name} is limited to read and permitted web-research tools`);
      for (const w of [...SHELL, ...WRITE]) assert.ok(denied.includes(w), `${a.name} also disallows ${w}`);
    }
  }
  const qa = frontmatter(text(root, 'agents-claude', 'qa-engineer.md')).data;
  for (const w of WRITE) assert.ok(!qa.tools.includes(w) && qa.disallowedTools.includes(w), `qa-engineer has no ${w}`);
  assert.ok(SHELL.some((t) => qa.tools.includes(t)), 'qa-engineer keeps a shell to run tests');
});

test('Antigravity agents: valid fields and tools, worker-only, strict roles have no shell and no write', () => {
  for (const a of AGENTS) {
    const { data } = frontmatter(text(root, 'agents', `${a.name}.md`));
    assert.strictEqual(data.subagent, 'true', `${a.name}: subagent`);
    assert.strictEqual(data.mainAgent, 'false', `${a.name}: worker-only`);
    assert.ok(AGY_MODELS.has(data.model), `${a.name}: model ${data.model}`);
    assert.ok(Array.isArray(data.tools) && data.tools.length, `${a.name}: tools is a list`);
    for (const t of data.tools) assert.ok(AGY_TOOLS.has(t), `${a.name}: tool "${t}" is not a documented name (a wrong name can hang the sub-agent)`);
    if (data.commandExecutionPolicy) assert.ok(AGY_POLICIES.has(data.commandExecutionPolicy));
    if (STRICT.includes(a.name)) {
      const expected = ['read_file', 'send_message'];
      if (['researcher', 'seo-specialist'].includes(a.name)) expected.push('search_web');
      assert.deepStrictEqual([...data.tools].sort(), expected.sort(), `${a.name} is limited to read-only tools plus web search when required`);
      assert.ok(!data.commandExecutionPolicy, `${a.name}: a command policy means nothing without run_command and would suggest a protection that is not there`);
    }
  }
  const qa = frontmatter(text(root, 'agents', 'qa-engineer.md')).data.tools;
  assert.ok(qa.includes('run_command') && !qa.includes('edit_file') && !qa.includes('write_file'), 'qa-engineer runs commands but has no edit or write tool');
});

test('only the two implementation workers can edit files or run a shell with write power', () => {
  const canEdit = AGENTS.filter((a) => {
    const agy = frontmatter(text(root, 'agents', `${a.name}.md`)).data.tools;
    const claude = frontmatter(text(root, 'agents-claude', `${a.name}.md`)).data.tools;
    return agy.includes('edit_file') || agy.includes('write_file') || WRITE.some((w) => claude.includes(w));
  }).map((a) => a.name).sort();
  assert.deepStrictEqual(canEdit, ['backend-engineer', 'frontend-engineer']);
});

test('QA does not claim to be read-only, and its profile says how it is isolated', () => {
  const sec = sections(text(skillDir, 'references', 'agent-roles.md'));
  assert.match(sec['QA engineer'], /disposable copy/);
  assert.match(sec['QA engineer'], /nothing technical stops you/);
  for (const dir of ['agents', 'agents-claude']) {
    assert.doesNotMatch(text(root, dir, 'qa-engineer.md').split('\n').slice(0, 6).join('\n'), /\bRead-only\b/, `${dir}: QA description must not say read-only`);
  }
});

test('SKILL.md ties each boundary to a check the orchestrator runs', () => {
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /\*\*baseline\*\*/, 'preflight records a baseline');
  assert.match(skill, /\*\*Ownership check\*\*/, 'Phase 2 ownership check');
  assert.match(skill, /docs\/review-snapshot\.md/, 'Phase 3 review snapshot');
  assert.match(skill, /same snapshot/, 'both reviewers get the same input');
  assert.match(skill, /\*\*workspace fingerprint\*\*/, 'Phase 4 fingerprint');
  assert.match(skill, /A finding without file-and-line or diff evidence is invalid/);
  assert.match(skill, /not a technical block/, 'QA isolation is described honestly');
  assert.match(skill, /Never reset, clean, or delete a change yourself/);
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
