'use strict';
// Code Simplicity & Anti-Overengineering discipline: the canonical rules, the agent
// profiles that apply them, the orchestrator delegation, and generated-file integrity.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const RULES = read('skills', 'ship-feature', 'references', 'ponytail-rules.md');
const ROLES = read('skills', 'ship-feature', 'references', 'agent-roles.md');
const SKILL = read('skills', 'ship-feature', 'SKILL.md');

function section(text, heading) {
  const m = new RegExp(`^## ${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm').exec(text);
  assert.ok(m, `missing "## ${heading}"`);
  const rest = text.slice(m.index + m[0].length);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

test('ponytail rules hold every mandatory simplicity principle and keep the original rules', () => {
  for (const h of [
    'Necessity First (YAGNI)',
    'Reuse Before Rebuilding',
    'Simplest Correct Implementation',
    'Anti-Overengineering',
    'Readability Over Cleverness',
    'Root-Cause Fixing',
    'Dependency Discipline',
    'Non-Negotiable Safeguards',
    'Implementer Report (non-trivial changes)',
    // original rules preserved
    'Contract-First Boundary',
    'Strict Layer Separation',
    'Explicit Error Handling',
    'Atomic Small Diffs',
    'Verification',
  ]) section(RULES, h);

  assert.match(RULES, /Understand → Reuse → Simplify → Implement → Verify/);
  const hierarchy = section(RULES, 'Simplest Correct Implementation');
  for (const step of ['No code', 'existing implementation', 'standard library', 'native platform', 'already-installed dependency', 'small direct implementation', 'new abstraction or dependency']) {
    assert.match(hierarchy, new RegExp(step, 'i'), `hierarchy missing "${step}"`);
  }
  const safeguards = section(RULES, 'Non-Negotiable Safeguards');
  for (const s of ['input validation', 'authentication or authorization', 'security controls', 'database integrity', 'accessibility', 'backward compatibility', 'required tests']) {
    assert.match(safeguards, new RegExp(s, 'i'), `safeguards missing "${s}"`);
  }
  assert.match(RULES, /not minimum line count/i);
  assert.match(section(RULES, 'Anti-Overengineering'), /does not call|Do not call/i, 'must not punish legitimate complexity');
});

test('backend and frontend profiles enforce simplicity before implementation', () => {
  for (const heading of ['Backend engineer', 'Frontend engineer']) {
    const body = section(ROLES, heading);
    assert.match(body, /references\/ponytail-rules\.md/, `${heading} must read the canonical rules`);
    assert.match(body, /Understand → Reuse → Simplify → Implement → Verify/);
    assert.match(body, /Reuse existing|reuse existing/);
    assert.match(body, /DECISIONS/, `${heading} must report reuse and avoided complexity`);
  }
  assert.match(section(ROLES, 'Backend engineer'), /validation, authorization, data integrity/);
  assert.match(section(ROLES, 'Frontend engineer'), /accessibility behavior still ships/);
});

test('quality reviewer judges over-engineering and the opposite error, with evidence-based findings', () => {
  const body = section(ROLES, 'Quality, security, and audit reviewer');
  for (const s of ['unnecessary abstractions', 'duplicated logic', 'unnecessary dependencies', 'speculative architecture', 'missed reuse', 'weakens correctness']) {
    assert.match(body, new RegExp(s, 'i'), `reviewer missing "${s}"`);
  }
  assert.match(body, /smallest justified correction/);
  assert.match(body, /legitimate complexity is not a finding/i);
});

test('PM and architect must justify new layers and avoid speculative extensibility', () => {
  const body = section(ROLES, 'PM & Architect');
  assert.match(body, /references\/ponytail-rules\.md/);
  assert.match(body, /justification/i);
  assert.match(body, /speculative extensibility/i);
});

test('orchestrator delegates the canonical rules by reference, just-in-time', () => {
  assert.match(SKILL, /--refs references\/ponytail-rules\.md/, 'workers receive the rules path, not a copy');
  assert.match(SKILL, /Load references \*\*just-in-time\*\*/);
  assert.match(SKILL, /references\/ponytail-rules\.md` \(simplicity/);
  assert.doesNotMatch(SKILL, /Necessity First/, 'rules are referenced, never duplicated into SKILL.md');
  assert.doesNotMatch(ROLES, /Necessity First \(YAGNI\)/, 'rules are not duplicated into agent-roles.md');
});

test('generated Claude Code and Antigravity profiles carry the rules and match their canonical source', () => {
  const check = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-agents.js'), '--check'], { encoding: 'utf8' });
  assert.strictEqual(check.status, 0, `hand-edited or stale generated agent: ${check.stdout}${check.stderr}`);
  for (const dir of ['agents', 'agents-claude']) {
    for (const name of ['backend-engineer', 'frontend-engineer', 'quality-unslop-reviewer', 'pm-architect']) {
      const text = read(dir, `${name}.md`);
      assert.match(text, /Do not edit by hand/, `${dir}/${name}.md lacks the generated marker`);
      assert.match(text, /references\/ponytail-rules\.md/, `${dir}/${name}.md must reference the canonical rules`);
    }
  }
});

test('exactly nine agents remain in each generated set and the rules ship in the package', () => {
  for (const dir of ['agents', 'agents-claude']) {
    assert.strictEqual(fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.md')).length, 9, `${dir} must keep nine agents`);
  }
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.files.includes('skills/ship-feature'), 'references ship with the skill folder');
  assert.ok(fs.existsSync(path.join(root, 'skills', 'ship-feature', 'references', 'ponytail-rules.md')));
  assert.strictEqual(fs.existsSync(path.join(root, 'skills', 'ship-feature', 'references', 'simplicity-rules.md')), false, 'no competing rules file');
});

test('existing workflow safeguards stay in the orchestrator and profiles', () => {
  assert.match(SKILL, /Human Approval Gate/);
  assert.match(SKILL, /Two-Stage Review/);
  assert.match(SKILL, /Phase 4: QA/);
  assert.match(SKILL, /Ownership check/);
  assert.match(SKILL, /### Resume/);
  assert.match(read('skills', 'ship-feature', 'references', 'security-checklist.md'), /\S/);
  assert.match(section(ROLES, 'QA engineer'), /disposable copy/);
});
