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
    'Systematic Debugging',
    'Test-First (TDD)',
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

  const tdd = section(RULES, 'Test-First (TDD)');
  for (const s of ['RED', 'GREEN', 'REFACTOR', 'TDD RED', 'TDD GREEN', 'state the reason', 'never claim test-first']) {
    assert.match(tdd, new RegExp(s, 'i'), `TDD section missing "${s}"`);
  }
  const debugging = section(RULES, 'Systematic Debugging');
  for (const s of ['Reproduce', 'failing regression test', 'root cause', 'three attempted fixes', 'stop', 'ask the orchestrator']) {
    assert.match(debugging, new RegExp(s, 'i'), `debugging section missing "${s}"`);
  }
  const markers = section(RULES, 'Shortcut Markers');
  assert.match(markers, /no-trigger/, 'markers without an upgrade trigger are flagged');
  assert.match(markers, /malformed/, 'markers with no limit or text are malformed, not accepted debt');

  const verification = section(RULES, 'Verification');
  for (const label of ['PASS', 'FAIL', 'BLOCKED', 'NOT RUN', 'NOT APPLICABLE', 'PARTIALLY VERIFIED']) {
    assert.match(verification, new RegExp(label), `verification labels missing ${label}`);
  }
  assert.match(verification, /stale/i, 'verification evidence must be fresh');
});

test('backend and frontend profiles enforce simplicity before implementation', () => {
  for (const heading of ['Backend engineer', 'Frontend engineer']) {
    const body = section(ROLES, heading);
    assert.match(body, /references\/ponytail-rules\.md/, `${heading} must read the canonical rules`);
    assert.match(body, /Understand → Reuse → Simplify → Implement → Verify/);
    assert.match(body, /Reuse existing|reuse existing/);
    assert.match(body, /DECISIONS/, `${heading} must report reuse and avoided complexity`);
    assert.match(body, /Test first \(RED → GREEN → REFACTOR/, `${heading} must work test-first`);
    assert.match(body, /TDD RED/, `${heading} must report the RED failure`);
    assert.match(body, /TDD GREEN/, `${heading} must report the GREEN pass`);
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
  assert.match(body, /five dimensions/i);
  for (const dim of ['Correctness', 'Security and data integrity', 'Reliability and scalability', 'Test quality', 'Simplicity']) {
    assert.match(body, new RegExp(dim, 'i'), `reviewer missing dimension "${dim}"`);
  }
  assert.match(body, /recommended owner/i, 'every finding names a recommended owner');
  assert.match(body, /clean dimension|State each dimension that is clean/i, 'clean dimensions are stated, not padded');
});

test('PM and architect must justify new layers and avoid speculative extensibility', () => {
  const body = section(ROLES, 'PM & Architect');
  assert.match(body, /references\/ponytail-rules\.md/);
  assert.match(body, /justification/i);
  assert.match(body, /speculative extensibility/i);
  assert.match(body, /alternatives/i, 'material decisions compare alternatives');
  assert.match(body, /rejected/i, 'the PM says why alternatives lost');
});

test('orchestrator delegates the canonical rules by reference, just-in-time', () => {
  assert.match(SKILL, /Give each worker the contract path, its task ids, its paths, and `references\/ponytail-rules\.md`/, 'workers receive the rules path, not a copy');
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

test('orchestrator enforces fresh verification labels, honest model choice, and the debt ledger hook', () => {
  assert.match(SKILL, /stale output is not evidence/i);
  for (const label of ['PASS', 'FAIL', 'BLOCKED', 'NOT RUN', 'NOT APPLICABLE', 'PARTIALLY VERIFIED']) {
    assert.ok(SKILL.includes(label), `SKILL.md names verification label ${label}`);
  }
  assert.match(SKILL, /runtime exposes model choice/i);
  assert.match(SKILL, /smallest capable model/i);
  assert.match(SKILL, /scripts\/workflow-check\.js debt/, 'whole-repo audit uses the shortcut debt ledger');
  assert.match(SKILL, /review dimension/i, 'review findings name the five-dimension area');
  const shared = section(ROLES, 'Shared bar (all roles)');
  assert.match(shared, /fresh|stale/i, 'shared bar rejects stale evidence');
  assert.ok(section(ROLES, 'Shared bar (all roles)'), 'shared bar section exists');
  const format = ROLES.slice(ROLES.indexOf('### Report format (all roles)'), ROLES.indexOf('## PM & Architect'));
  assert.ok(format.includes('Report format (all roles)'), 'report format section exists');
  assert.match(format, /TDD RED/, 'implementer reports carry RED/GREEN evidence');
  assert.match(section(ROLES, 'QA engineer'), /PARTIALLY VERIFIED/);
  assert.match(section(ROLES, 'Quality, security, and audit reviewer'), /workflow-check\.js debt/);
});

test('systematic debugging and test-first are shared by implementer profiles and generated agents', () => {
  const shared = section(ROLES, 'Shared bar (all roles)');
  assert.match(shared, /Test-First \(RED → GREEN → REFACTOR\)/);
  assert.match(shared, /Systematic Debugging/);
  assert.match(shared, /RED failure and GREEN pass/i);
  for (const dir of ['agents', 'agents-claude']) {
    for (const name of ['backend-engineer', 'frontend-engineer']) {
      const text = read(dir, `${name}.md`);
      assert.match(text, /TDD RED/);
      assert.match(text, /TDD GREEN/);
    }
  }
});

test('audit checklist covers dependencies, architecture, verified dead-code evidence, and the debt tool', () => {
  const audit = read('skills', 'ship-feature', 'references', 'audit-checklist.md');
  assert.match(audit, /workflow-check\.js debt/);
  assert.match(audit, /Dependencies/);
  assert.match(audit, /Architecture complexity/i);
  assert.match(audit, /whole tree/i);
  assert.match(audit, /no-trigger/i);
  assert.match(audit, /malformed/i);
  assert.match(audit, /expected load/i);
});

test('DRY, WET, and SOLID have operational rules; the reviewer tags principles and keeps SOLID contextual', () => {
  const dry = section(RULES, 'DRY and WET');
  for (const s of ['duplicated knowledge', 'duplicated implementation', 'source of truth', 'prompt to evaluate reuse', 'not an order to abstract', 'A shared invariant alone is not enough', 'does not remove enforcement', 'trust boundary', 'Keep intentional duplication', 'never excuses']) {
    assert.match(dry, new RegExp(s, 'i'), `DRY/WET missing "${s}"`);
  }
  const solid = section(RULES, 'SOLID as a Design Lens');
  for (const s of ['single responsibility', 'open/closed', 'Liskov', 'interface segregation', 'dependency inversion', 'NOT APPLICABLE', 'never a mandate']) {
    assert.match(solid, new RegExp(s, 'i'), `SOLID missing "${s}"`);
  }
  assert.match(section(RULES, 'Reuse Before Rebuilding'), /Forced reuse/);
  assert.match(section(RULES, 'Necessity First (YAGNI)'), /extension point/);

  const checklist = read('skills', 'ship-feature', 'references', 'unslop-checklist.md');
  const principles = ['YAGNI', 'KISS', 'DRY', 'WET', 'SOLID', 'REUSE', 'ANTI_OVERENGINEERING'];
  for (const p of principles) assert.ok(checklist.includes(`${p}:`), `checklist has a ${p} line`);

  for (const dir of ['agents', 'agents-claude']) {
    const body = read(dir, 'quality-unslop-reviewer.md');
    for (const p of principles) assert.ok(body.includes(`\`${p}\``), `${dir}: reviewer category names ${p}`);
    assert.match(body, /premature abstraction from legitimate abstraction/);
    assert.match(body, /duplicated knowledge .* from duplicated implementation/);
    assert.match(body, /NOT APPLICABLE otherwise/);
  }
});
