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
  assert.strictEqual(data['argument-hint'], '[--mode lean|standard|full] [--agent <id> | --agents a,b] [feature-prompt] [@path-to-prd.md]');
  assert.ok(src.split('\n').length < 500, 'body under 500 lines');
  assert.ok(Buffer.byteLength(src) < 24000, 'under the 24,000 byte preload limit');
  assert.ok(body.includes('$ARGUMENTS'));
});

test('SKILL.md routes context efficiency without weakening safeguards', () => {
  const src = text(skillDir, 'SKILL.md');
  assert.match(src, /Context efficiency \(no guardrail weakening\)/);
  assert.match(src, /one brief\/context pack per task or wave/);
  assert.match(src, /Route once per task/);
  assert.match(src, /run only affected targeted tests; run the full suite once at integration and once in isolated QA/);
  assert.match(src, /Never drop required reviewers, isolated QA, approval gates, security checks, or tests to reduce tokens/);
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
  assert.match(skill, /Audit the whole repository only if the request or PRD asks for it/);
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

const NINE = ['pm-architect', 'researcher', 'ui-ux-designer', 'seo-specialist', 'backend-engineer', 'frontend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];
const numbered = (body) => (body.match(/^ {2}\d+\. /gm) || []).length;

test('exactly nine agents, each with one canonical profile and no seventh review role', () => {
  assert.deepStrictEqual(AGENTS.map((a) => a.name), NINE);
  assert.strictEqual(new Set(AGENTS.map((a) => a.heading)).size, 9, 'headings are unique');
  for (const dir of ['agents', 'agents-claude']) {
    assert.strictEqual(fs.readdirSync(path.join(root, dir)).filter((n) => n.endsWith('.md')).length, 9, `${dir} holds nine files`);
  }
  assert.ok(!AGENTS.some((a) => /security|audit/i.test(a.name)), 'security and audit stay inside the quality reviewer');
});

test('the specialists return numbered reports with the sections and markers the workflow relies on', () => {
  const sec = sections(text(skillDir, 'references', 'agent-roles.md'));
  const researcher = sec['Researcher'];
  const ui = sec['UI/UX designer'];
  const seo = sec['SEO specialist'];
  assert.strictEqual(numbered(researcher), 12, 'research report has 12 sections');
  assert.strictEqual(numbered(ui), 14, 'UI/UX spec has 14 sections');
  assert.strictEqual(numbered(seo), 14, 'SEO spec has 14 sections');
  for (const [profile, artifact, marker] of [[researcher, 'docs/research-report.md', 'RESEARCH: NOT_APPLICABLE'], [ui, 'docs/ui-ux-spec.md', 'UI/UX: NOT_APPLICABLE'], [seo, 'docs/seo-spec.md', 'SEO: NOT_APPLICABLE']]) {
    assert.ok(profile.includes(artifact), `profile names ${artifact}`);
    assert.ok(profile.includes(marker), `profile defines ${marker}`);
    assert.match(profile, /no shell/i);
  }
  assert.match(researcher, /source title, direct URL, source type, publication or update date/i);
  assert.match(researcher, /NOT RUN/, 'unavailable web tools are disclosed, not hidden');
  assert.match(ui, /AC-UX-n/);
  assert.match(ui, /Do not invent a component or a token/);
  assert.match(ui, /not even as an example or a skeleton/);
  assert.match(seo, /AC-SEO-n/);
  assert.match(seo, /Never recommend making a private page public/);
  assert.match(seo, /Do not promise rankings/);
  assert.match(seo, /cite the official page \(title, direct URL, date you checked it\)/);
  assert.match(sec['PM & Architect'], /Pass 2 \(Phase 1E\)/, 'PM consolidates the specialist reports');
});

test('only the two web-research agents have web tools, and nobody else gains them', () => {
  for (const a of AGENTS) {
    const claude = frontmatter(text(root, 'agents-claude', `${a.name}.md`)).data.tools;
    const agy = frontmatter(text(root, 'agents', `${a.name}.md`)).data.tools;
    const web = /WebSearch|WebFetch/.test(claude) || agy.includes('search_web');
    assert.strictEqual(web, ['researcher', 'seo-specialist'].includes(a.name), `${a.name}: web tools`);
  }
});

test('the frontmatter description accurately describes the nine-agent workflow', () => {
  const { data } = frontmatter(text(skillDir, 'SKILL.md'));
  assert.match(data.description, /\bnine\b/i, 'mentions nine agents');
  for (const term of ['architecture', 'research', 'UI/UX', 'SEO', 'Backend', 'Frontend', 'review', 'security', 'QA', 'approval']) {
    assert.match(data.description, new RegExp(term, 'i'), `SKILL.md description covers ${term}`);
  }
  assert.doesNotMatch(data.description, /Orkestrasi end-to-end.*PM\/Architect, Backend, Frontend, Two-Stage Reviewer, dan QA/i, 'no stale six-agent description');
});

test('SKILL.md runs Phase 1 in order 1A to 1F and records every specialist decision', () => {
  const skill = text(skillDir, 'SKILL.md');
  for (const step of ['| 1A |', '| 1B |', '| 1C |', '| 1D |', '| 1E |', '| 1F |']) assert.ok(skill.includes(step), step);
  assert.ok(skill.indexOf('| 1A |') < skill.indexOf('| 1B |') && skill.indexOf('| 1D |') < skill.indexOf('| 1E |'));
  for (const marker of ['RESEARCH: NOT_APPLICABLE', 'UI/UX: NOT_APPLICABLE', 'SEO: NOT_APPLICABLE']) assert.ok(skill.includes(marker), marker);
  for (const artifact of ['docs/research-report.md', 'docs/ui-ux-spec.md', 'docs/seo-spec.md']) assert.ok(skill.includes(artifact), artifact);
  assert.match(skill, /never write a report yourself/, 'no invented report to satisfy a step');
  assert.match(skill, /never private, authenticated, or API-only/, 'SEO is not applied to private or API-only work');
  assert.match(skill, /If a required step has no agent or no valid report, set `Phase: BLOCKED`/);
  assert.match(skill, /If 1B to 1D were all not applicable, pass 1 is final/, 'backend-only features skip consolidation');
  // The 15 headings live in the PM profile, whose text is saved word for word (test/contract-from-agent.test.js).
  assert.match(skill, /the 15 headings of its profile/);
  const pm = sections(text(skillDir, 'references', 'agent-roles.md'))['PM & Architect'];
  assert.match(pm, /10\. UI\/UX and SEO requirements/);
  assert.match(pm, /15\. Risks and open questions/);
});

test('the gate covers every specialist file, a refusal starts nothing, and a changed contract is rechecked', () => {
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /research evidence and the recommendations that shape the work, UI\/UX design, SEO scope/);
  assert.match(skill, /If the user declines or asks for changes, start nothing, keep the state/);
  assert.match(skill, /If the contract changes after approval, recheck every specialist file/);
  assert.match(skill, /If a required specialist file is missing or not `COMPLETED`, start nothing and set `Phase: BLOCKED`/);
  assert.match(skill, /a missing file is never complete/);
  for (const status of ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'NOT_APPLICABLE', 'FAILED', 'INTERRUPTED']) assert.ok(skill.includes(status), status);
  assert.match(skill, /Contract revision:/, 'contract revision is tracked');
  assert.match(skill, /Approval invalidation/i, 'stale approval is invalidated on revision change');
});

test('Phase 2 to 4 rules: dependent work is serial, review blocks on Critical and High, QA covers UX and SEO', () => {
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /neither worker needs the other's output/);
  assert.match(skill, /no implementer reviews its own work/);
  assert.match(skill, /Critical and High must be fixed before QA; while one is unresolved, `Phase: BLOCKED`/);
  assert.match(skill, /AC-UX-n and AC-SEO-n/);
  assert.match(skill, /NOT APPLICABLE/);
  assert.match(skill, /A defect goes back to the owning agent; after the fix, rerun the relevant tests and reviews/);
  for (const word of ['all nine agents', 'research findings with their sources', 'UI/UX and SEO acceptance results', 'Git branch and commit', 'recommended next steps']) assert.ok(skill.includes(word), word);
});

test('one severity scale (Critical, High, Medium, Low) across the skill, roles, and checklists', () => {
  for (const file of [['SKILL.md'], ['references', 'agent-roles.md'], ['references', 'security-checklist.md'], ['references', 'audit-checklist.md']]) {
    const body = text(skillDir, ...file);
    assert.doesNotMatch(body, /\bMajor\b|\bMinor\b|\bInformational\b/, `${file.join('/')} still uses the old scale`);
  }
  for (const f of ['security-checklist.md', 'audit-checklist.md']) {
    const body = text(skillDir, 'references', f);
    for (const level of ['Critical', 'High', 'Medium', 'Low']) assert.match(body, new RegExp(`\\*\\*${level}[:*]`), `${f} defines ${level}`);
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
    const mcpDisabled = STRICT.includes(a.name) || a.name === 'qa-engineer';
    assert.strictEqual(data.inheritMcp, mcpDisabled ? 'false' : undefined,
      `${a.name}: inherited MCP tools are ${mcpDisabled ? 'disabled' : 'allowed'}`);
    if (STRICT.includes(a.name)) {
      const expected = ['read_file', 'send_message'];
      if (['researcher', 'seo-specialist'].includes(a.name)) expected.push('search_web');
      assert.deepStrictEqual([...data.tools].sort(), expected.sort(), `${a.name} is limited to read-only tools plus web search when required`);
      assert.ok(!data.commandExecutionPolicy, `${a.name}: a command policy means nothing without run_command and would suggest a protection that is not there`);
    }
  }
  const qaData = frontmatter(text(root, 'agents', 'qa-engineer.md')).data;
  const qa = qaData.tools;
  assert.ok(qa.includes('run_command') && !qa.includes('edit_file') && !qa.includes('write_file'), 'qa-engineer runs commands but has no edit or write tool');
  assert.strictEqual(qaData.commandExecutionPolicy, 'sandbox', 'qa-engineer sets OS terminal sandbox policy on Antigravity');
  assert.strictEqual(qaData.inheritMcp, 'false', 'qa-engineer does not inherit MCP tools that could mutate external systems');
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

test('the state is reconciled in place before DONE', () => {
  const skill = fs.readFileSync(path.join(root, 'skills/ship-feature/SKILL.md'), 'utf8');
  assert.match(skill, /Edit a row in place when its status changes; never append a newer line/);
  assert.match(skill, /Before `Phase: DONE`, reconcile every row: no task or agent may remain `NOT_STARTED` or `IN_PROGRESS`/);
});

test('SKILL.md records state and builds the snapshot through scripts, with the approval still bound to the user', () => {
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /workflow-check\.js state \./);
  assert.match(skill, /workflow-check\.js snapshot \. --note "TDD RED: /, 'an argument, because limited permissions deny a pipe into node');
  assert.match(skill, /never retype the diff/i);
  assert.match(skill, /`--approval approved` only after the user's explicit approval/);
});

// Found in a recorded FULL run: the PM invented an agent, workers and QA gave up after one denied compound command, and a fix was not reviewed again.
test('the PM profile names all nine agents for its routing rows', () => {
  const output = sections(text(skillDir, 'references', 'agent-roles.md'))['PM & Architect'].split('\n').find((l) => l.startsWith('- Output:'));
  for (const { name } of AGENTS) assert.ok(output.includes(`\`${name}\``), `${name} is named in the routing instruction`);
});

test('agents with a shell are told to run one plain command per call', () => {
  const shared = sections(text(skillDir, 'references', 'agent-roles.md'))['Shared bar (all roles)'];
  const rule = shared.split('\n').find((l) => /one plain command per call/.test(l));
  assert.ok(rule, 'the shared bar has the rule');
  assert.match(rule, /no `cd` or `Set-Location`/);
  assert.match(rule, /never work around a denial/);
});

test('QA runs project commands through qa-isolate.js run and never through a hand-made copy', () => {
  const qa = sections(text(skillDir, 'references', 'agent-roles.md'))['QA engineer'];
  assert.match(qa, /qa-isolate\.js run \. --compact -- npm test/);
  assert.match(qa, /Never build the copy by hand/);
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /qa-isolate\.js run \. --compact -- <command>/, 'the orchestrator passes the exact command');
});

test('SKILL.md requires a new review by both reviewers after a fix of any severity', () => {
  assert.match(text(skillDir, 'SKILL.md'), /After a fix of any severity, re-run tests, rebuild the snapshot, and have both reviewers review it again before QA/);
});

test('external research safety and search_web fallback are documented across roles and skill', () => {
  const roles = text(skillDir, 'references', 'agent-roles.md');
  assert.match(roles, /untrusted data/i);
  assert.match(roles, /Never send private source code, credentials/i);
  assert.match(roles, /search_web`-only environments/i);
  assert.match(roles, /mutating MCP tools/i);
  assert.match(roles, /inheritMcp: false/);
  const skill = text(skillDir, 'SKILL.md');
  assert.match(skill, /Cross-specialist consistency/i);
  assert.match(skill, /scripts\/qa-isolate\.js/);
  assert.match(skill, /scripts\/workflow-check\.js/);
  assert.match(skill, /scripts\/context-pack\.js/);
  assert.match(skill, /inheritMcp: false/);
});

test('execution modes, routing plan, context packs, and token awareness are wired across skill and references', () => {
  const skill = text(skillDir, 'SKILL.md');
  const modes = text(skillDir, 'references', 'execution-modes.md');
  const pack = text(skillDir, 'references', 'context-pack.md');
  const roles = text(skillDir, 'references', 'agent-roles.md');

  for (const token of ['--mode lean|standard|full', 'workflow-check.js mode', 'Mode:', 'Routing:', 'Token usage: NOT AVAILABLE FROM RUNTIME', 'sha256:', 'scripts/context-pack.js']) {
    assert.ok(skill.includes(token), `SKILL.md includes ${token}`);
  }
  for (const mode of ['`lean`', '`standard`', '`full`']) {
    assert.ok(modes.includes(mode), `execution-modes.md documents ${mode}`);
  }
  assert.match(modes, /never changes the approval gate/i);
  assert.match(modes, /Token usage: NOT AVAILABLE FROM RUNTIME/);
  for (const role of ['`backend`', '`frontend`', '`reviewer`', '`qa`', '`specialist`']) {
    assert.ok(pack.includes(role), `context-pack.md maps ${role}`);
  }
  assert.match(skill, /just-in-time/i, 'SKILL.md uses just-in-time reference loading');
  assert.match(skill, /PM Discovery Brief/i, 'SKILL.md defines PM Discovery Brief');
  assert.match(skill, /Never pass raw `\$ARGUMENTS`/i, 'SKILL.md forbids passing raw $ARGUMENTS after parsing');
  assert.match(skill, /BLOCKED_MISSING_ARTIFACT_HASH/, 'SKILL.md documents missing artifact hash blocker');
  assert.match(pack, /PM Discovery Brief/i, 'context-pack.md documents PM Discovery Brief boundary');
  assert.doesNotMatch(pack, /always includes contract section 13/i, 'context-pack.md accurately reflects specialist sections 1-5');
  assert.match(skill, /Wave 1/, 'SKILL.md defines Phase 1 Wave 1');
  assert.match(skill, /Wave 2/, 'SKILL.md defines Phase 1 Wave 2');
  assert.match(skill, /Parallel: NO/, 'SKILL.md documents automatic serial fallback');
  assert.match(skill, /no extra approval prompt/i, 'SKILL.md avoids extra approval round-trip for serial fallback');
  assert.match(skill, /contract-first parallel/i, 'SKILL.md documents contract-first parallel Phase 2');
  assert.match(skill, /scripts\/workflow-check\.js timing/, 'SKILL.md references actual timing helper');
  assert.match(roles, /STATUS/);
  assert.match(roles, /NEXT_ACTION/);
  assert.match(roles, /context pack/i);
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

test('SKILL.md says where the helper scripts live and forbids routing by hand when route cannot run', () => {
  const src = text(skillDir, 'SKILL.md');
  assert.match(src, /Script location:[^\n]*directory holding this SKILL\.md[^\n]*never to the user's project/);
  assert.match(src, /never route, classify risk, or skip the approval gate by hand/);
});

test('SKILL.md requires the written contract before the approval gate is presented', () => {
  const gate = text(skillDir, 'SKILL.md').split('## Human Approval Gate (1F)')[1];
  assert.match(gate, /^\s*Reach this gate only after 1A–1E are complete and `docs\/task-contract\.md` exists on disk/);
});

test('SKILL.md records the contract revision and validates it before the gate is presented', () => {
  const gate = text(skillDir, 'SKILL.md').split('## Human Approval Gate (1F)')[1].split('### Resume')[0];
  // `state` records the computed revision and prints the `check` decision (test/workflow-state.test.js).
  assert.match(gate, /scripts\/workflow-check\.js state \. --revision --phase AWAITING_APPROVAL --approval pending/);
  assert.match(gate, /Present the gate only when the result has `ok: true` and `action: WAIT_FOR_HUMAN_APPROVAL`/);
  assert.match(gate, /never ask for approval on a contract the validator rejects/);
});

test('the quality reviewer must trace callers, reproduce each finding, and group the list; shortcut markers are defined once', () => {
  for (const dir of ['agents', 'agents-claude']) {
    const body = text(root, dir, 'quality-unslop-reviewer.md');
    assert.match(body, /search its callers and dependencies/, `${dir}: correctness is traced beyond the diff`);
    assert.match(body, /concrete reproduction scenario/, `${dir}: every finding carries a reproduction`);
    assert.match(body, /MUST FIX[\s\S]*SHOULD FIX[\s\S]*NICE TO HAVE/, `${dir}: findings are grouped`);
    assert.match(body, /never recommend removing a validation/, `${dir}: no advice that drops a safeguard`);
  }
  assert.match(text(skillDir, 'references', 'ponytail-rules.md'), /`shortcut: <the limit>, <when to upgrade>`/);
  assert.match(text(skillDir, 'references', 'audit-checklist.md'), /list every marker as a debt row/);
});

test('the RED rule keeps the failing test output visible in the trace', () => {
  assert.match(text(skillDir, 'references', 'ponytail-rules.md'), /Do not pipe the run through a filter that can hide a failure \(`\| grep`, `\| head`\)/);
  const roles = text(skillDir, 'references', 'agent-roles.md');
  assert.match(roles, /run the test command so its failure output stays visible \(no `\| grep`\/`\| head` that can hide it/);
  for (const agent of ['backend-engineer', 'frontend-engineer']) {
    for (const dir of ['agents', 'agents-claude']) assert.match(text(root, dir, `${agent}.md`), /failure output stays visible/, `${dir}/${agent}`);
  }
});
