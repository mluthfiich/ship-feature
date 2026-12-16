const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');
const cp = require('../skills/ship-feature/scripts/context-pack.js');
const { AGENTS } = require('../scripts/build-agents.js');

const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const cpCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'context-pack.js');
const root = path.join(__dirname, '..');

const roots = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function makeWs(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-route-test-'));
  roots.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function routePrompt(rawArgs, extra = {}) {
  const parsed = wf.parseInvocation(rawArgs);
  assert.strictEqual(parsed.ok, true, parsed.error);
  return { parsed, routed: wf.classifyAndRoute({ ...parsed, ...extra }) };
}

test('1-9: AUTO routing selects minimum necessary agents and profile across all canonical task types', () => {
  // 1. Simple backend bugfix -> Backend only, QUICK
  const s1 = routePrompt('Fix API validation null check in order handler');
  assert.strictEqual(s1.parsed.selectionMode, 'auto');
  assert.strictEqual(s1.routed.profile, 'QUICK');
  assert.deepStrictEqual(s1.routed.selectedAgents, ['backend-engineer']);
  assert.strictEqual(s1.routed.verification.approvalRequired, false);
  assert.strictEqual(s1.routed.verification.targetedChecksRequired, true);

  // 2. Simple frontend bugfix -> Frontend only, QUICK
  const s2 = routePrompt('Fix CSS button alignment on the profile card');
  assert.strictEqual(s2.routed.profile, 'QUICK');
  assert.deepStrictEqual(s2.routed.selectedAgents, ['frontend-engineer']);
  assert.strictEqual(s2.routed.verification.approvalRequired, false);

  // 3. Explain code -> read-only, 0 implementation agents, QUICK
  const s3 = routePrompt('Explain how workflow-check.js validates task ownership');
  assert.strictEqual(s3.routed.profile, 'QUICK');
  assert.strictEqual(s3.routed.category, 'ANALYSIS');
  assert.deepStrictEqual(s3.routed.selectedAgents, []);
  assert.strictEqual(s3.routed.directOrchestrator, 'read-only-inspection');

  // 4. Documentation-only -> no coding agents, QUICK
  const s4 = routePrompt('Update README documentation typo for installer flags');
  assert.strictEqual(s4.routed.profile, 'QUICK');
  assert.strictEqual(s4.routed.category, 'DOCUMENTATION');
  assert.deepStrictEqual(s4.routed.selectedAgents, []);
  assert.strictEqual(s4.routed.directOrchestrator, 'safe-doc-edit');

  // 5. SQL optimization -> Backend only by default, QUICK
  const s5 = routePrompt('Optimize SQL query for invoice lookup');
  assert.strictEqual(s5.routed.profile, 'QUICK');
  assert.strictEqual(s5.routed.category, 'DATABASE');
  assert.deepStrictEqual(s5.routed.selectedAgents, ['backend-engineer']);

  // 6. API + UI integration -> Backend + Frontend, COORDINATED
  const s6 = routePrompt('Add API pagination endpoint and integrate the frontend table page');
  assert.strictEqual(s6.routed.profile, 'COORDINATED');
  assert.deepStrictEqual(s6.routed.selectedAgents, ['backend-engineer', 'frontend-engineer']);
  assert.strictEqual(s6.routed.verification.formalContractRequired, false);

  // 7. UI redesign -> UI/UX + Frontend when required, COORDINATED
  const s7 = routePrompt('Implement material UI redesign for the settings layout');
  assert.strictEqual(s7.routed.profile, 'COORDINATED');
  assert.deepStrictEqual(s7.routed.selectedAgents, ['ui-ux-designer', 'frontend-engineer']);

  // 8. Security change -> Engineer + Quality Reviewer + independent QA, HIGH risk -> FULL/safeguards
  const s8 = routePrompt('Harden object-level authorization and JWT authentication checks');
  assert.strictEqual(s8.routed.risk, 'HIGH');
  assert.strictEqual(s8.routed.profile, 'FULL');
  assert.ok(s8.routed.selectedAgents.includes('backend-engineer'));
  assert.ok(s8.routed.selectedAgents.includes('quality-unslop-reviewer'));
  assert.ok(s8.routed.selectedAgents.includes('qa-engineer'));
  assert.strictEqual(s8.routed.verification.approvalRequired, true);

  // 9. Complex feature -> Full workflow
  const s9 = routePrompt('--mode full Build a complex multi-tenant billing platform @docs/prd.md');
  assert.strictEqual(s9.routed.profile, 'FULL');
  assert.ok(s9.routed.selectedAgents.includes('pm-architect'));
  assert.ok(s9.routed.selectedAgents.includes('spec-compliance-reviewer'));
  assert.ok(s9.routed.selectedAgents.includes('quality-unslop-reviewer'));
  assert.ok(s9.routed.selectedAgents.includes('qa-engineer'));
  assert.strictEqual(s9.routed.verification.formalContractRequired, true);
});

test('10-13 & 19: Manual agent selection, parser validation, conflicting flags, and --mode compatibility', () => {
  // 10. Manual single-agent selection -> exact requested agent for low-risk work
  const m1 = routePrompt('--agent backend-engineer Fix API validation');
  assert.strictEqual(m1.parsed.selectionMode, 'manual');
  assert.strictEqual(m1.parsed.selectionSource, '--agent');
  assert.deepStrictEqual(m1.routed.selectedAgents, ['backend-engineer']);
  assert.strictEqual(m1.routed.profile, 'QUICK');

  // 11. Manual multi-agent selection -> no duplicate or unrelated agents
  const m2 = routePrompt('--agents backend-engineer,qa-engineer Add API pagination');
  assert.strictEqual(m2.parsed.selectionMode, 'manual');
  assert.deepStrictEqual(m2.routed.selectedAgents, ['backend-engineer', 'qa-engineer']);
  assert.strictEqual(m2.routed.profile, 'COORDINATED');

  // Manual selection CANNOT bypass HIGH risk safeguards
  const mHigh = routePrompt('--agent backend-engineer Fix object-level authorization bypass');
  assert.strictEqual(mHigh.routed.risk, 'HIGH');
  assert.ok(mHigh.routed.selectedAgents.includes('backend-engineer'));
  assert.ok(mHigh.routed.selectedAgents.includes('quality-unslop-reviewer'));
  assert.ok(mHigh.routed.selectedAgents.includes('qa-engineer'));
  assert.strictEqual(mHigh.routed.verification.approvalRequired, true);

  // 12. Unknown manual agent -> clear parser error
  const badAgent = wf.parseInvocation('--agent nonexistent-agent Fix bug');
  assert.strictEqual(badAgent.ok, false);
  assert.match(badAgent.error, /Unknown agent id/);

  // 13. Conflicting flags & unknown options -> deterministic parser errors
  const conflict1 = wf.parseInvocation('--agent backend-engineer --agents frontend-engineer Fix bug');
  assert.strictEqual(conflict1.ok, false);
  assert.match(conflict1.error, /Conflicting agent selection/);

  const conflict2 = wf.parseInvocation('--agents backend-engineer,,qa-engineer Fix bug');
  assert.strictEqual(conflict2.ok, false);
  assert.match(conflict2.error, /Empty agent id/);

  const dupAgent = wf.parseInvocation('--agents backend-engineer,backend-engineer Fix bug');
  assert.strictEqual(dupAgent.ok, false);
  assert.match(dupAgent.error, /Duplicate agent id/);

  const unknownOpt = wf.parseInvocation('--unknown-flag Fix bug');
  assert.strictEqual(unknownOpt.ok, false);
  assert.match(unknownOpt.error, /Unknown option/);

  // 19. --mode compatibility & independence from agent selection
  const leanQuick = routePrompt('--mode lean --agent backend-engineer Fix API validation');
  assert.strictEqual(leanQuick.parsed.mode, 'lean');
  assert.strictEqual(leanQuick.parsed.selectionMode, 'manual');
  assert.strictEqual(leanQuick.routed.profile, 'QUICK');

  const stdQuick = routePrompt('--mode standard Fix null check');
  assert.strictEqual(stdQuick.parsed.mode, 'standard');
  assert.strictEqual(stdQuick.routed.profile, 'QUICK');

  const leanEscalated = routePrompt('--mode lean Fix JWT authentication bypass');
  assert.strictEqual(leanEscalated.parsed.mode, 'lean');
  assert.strictEqual(leanEscalated.routed.risk, 'HIGH');
  assert.strictEqual(leanEscalated.routed.profile, 'FULL');

  // CLI route subcommand works end-to-end
  const cliOk = spawnSync(process.execPath, [wfCli, 'route', '--', '--agent', 'backend-engineer', 'Fix validation'], { encoding: 'utf8' });
  assert.strictEqual(cliOk.status, 0, cliOk.stderr);
  const cliJson = JSON.parse(cliOk.stdout);
  assert.strictEqual(cliJson.selectionMode, 'manual');
  assert.deepStrictEqual(cliJson.selectedAgents, ['backend-engineer']);

  const cliErr = spawnSync(process.execPath, [wfCli, 'route', '--', '--agent', 'bogus', 'Fix validation'], { encoding: 'utf8' });
  assert.strictEqual(cliErr.status, 1);
});

test('14: Dynamic escalation adds only needed role and preserves completed work', () => {
  const esc = wf.planEscalation({
    profile: 'QUICK',
    risk: 'LOW',
    selectedAgents: ['backend-engineer'],
    completedAgents: ['backend-engineer'],
    neededAgent: 'frontend-engineer',
    reason: 'Backend discovered API DTO mismatch with client form',
  });
  assert.strictEqual(esc.ok, true);
  assert.strictEqual(esc.added, true);
  assert.deepStrictEqual(esc.addedAgents, ['frontend-engineer']);
  assert.deepStrictEqual(esc.preservedAgents, ['backend-engineer']);
  assert.strictEqual(esc.profile, 'COORDINATED');
  assert.strictEqual(esc.recheckOwnership, true);
  assert.strictEqual(esc.restartWorkflow, false);

  const cliEsc = spawnSync(process.execPath, [
    wfCli, 'escalate', '--agent', 'frontend-engineer',
    '--reason', 'DTO mismatch', '--profile', 'QUICK', '--risk', 'LOW',
    '--selected', 'backend-engineer', '--completed', 'backend-engineer',
  ], { encoding: 'utf8' });
  assert.strictEqual(cliEsc.status, 0);
  assert.strictEqual(JSON.parse(cliEsc.stdout).profile, 'COORDINATED');
});

test('15-18 & 22: Profile-aware validation, QUICK brief, legacy/FULL preservation, and invalid risk fail-safe', () => {
  // 17. QUICK contract-free daily brief works without 15-section contract
  const brief = cp.buildDailyBrief({
    task: 'Fix null check in src/orders.js',
    category: 'BUGFIX',
    profile: 'QUICK',
    risk: 'LOW',
    selectedAgents: ['backend-engineer'],
    relevantPaths: ['src/orders.js', 'test/orders.test.js'],
  });
  assert.strictEqual(brief.ok, true);
  assert.match(brief.markdown, /^TASK: Fix null check/m);
  assert.match(brief.markdown, /^PROFILE: QUICK/m);
  assert.match(brief.markdown, /^RISK: LOW/m);

  const briefCli = spawnSync(process.execPath, [
    cpCli, 'brief', '--task', 'Fix null check', '--category', 'BUGFIX',
    '--profile', 'QUICK', '--risk', 'LOW', '--agents', 'backend-engineer',
  ], { encoding: 'utf8' });
  assert.strictEqual(briefCli.status, 0);
  assert.match(briefCli.stdout, /^SELECTED AGENTS: backend-engineer/m);

  // 16 & 18. Legacy contract without Profile: retains FULL mandatory behavior
  const body = Array.from({ length: 14 }, (_, i) => `## ${i + 1}. Section ${i + 1}\nDetails.\n`).join('\n')
    + '\n## 15. Risks, open questions, and Workflow State\nNone.\n';
  const rev = wf.computeContractRevision(body);
  const legacyMissingQa = `${body}\n### Workflow State\nPhase: DONE\nMode: lean\nContract revision: ${rev}\nApproval: approved (${rev}, turn 2)\nAgents:\n- pm-architect | p1 | 2026-12-16T10:00:00Z | 2026-12-16T10:01:00Z | COMPLETED | native\n- researcher | - | - | - | NOT_APPLICABLE | native\n- ui-ux-designer | - | - | - | NOT_APPLICABLE | native\n- seo-specialist | - | - | - | NOT_APPLICABLE | native\n- backend-engineer | b1 | 2026-12-16T10:02:00Z | 2026-12-16T10:03:00Z | COMPLETED | native\n- frontend-engineer | - | - | - | NOT_APPLICABLE | native\n- spec-compliance-reviewer | sr | 2026-12-16T10:04:00Z | 2026-12-16T10:05:00Z | COMPLETED | native\n- quality-unslop-reviewer | qr | 2026-12-16T10:04:00Z | 2026-12-16T10:05:00Z | COMPLETED | native\n- qa-engineer | - | - | - | NOT_APPLICABLE | native\n`;
  const legacyDir = makeWs({ 'docs/task-contract.md': legacyMissingQa });
  assert.strictEqual(wf.computeResumeAction(legacyDir).action, 'BLOCKED_STALE_DONE', 'legacy contract without Profile keeps FULL mandatory QA');

  // QUICK profile with LOW risk permits DONE without PM/reviewers/QA
  const quickDone = `${body}\n### Workflow State\nPhase: DONE\nProfile: QUICK\nRisk: LOW\nSelection: AUTO\nMode: standard\nContract revision: ${rev}\nAgents:\n- backend-engineer | b1 | 2026-12-16T10:00:00Z | 2026-12-16T10:01:00Z | COMPLETED | native\n`;
  const quickDir = makeWs({ 'docs/task-contract.md': quickDone });
  assert.strictEqual(wf.computeResumeAction(quickDir).action, 'REPORT_DONE');

  // 22. Invalid risk classification fails safe (never silently QUICK)
  const badRiskRoute = wf.classifyAndRoute({ featurePrompt: 'Fix typo', riskOverride: 'EXTREME' });
  assert.strictEqual(badRiskRoute.ok, false);
  assert.match(badRiskRoute.error, /Invalid risk/);

  const badRiskState = `${body}\n### Workflow State\nPhase: PHASE_2\nProfile: QUICK\nRisk: BOGUS\nMode: standard\nContract revision: ${rev}\n`;
  const badRiskDir = makeWs({ 'docs/task-contract.md': badRiskState });
  assert.strictEqual(wf.computeResumeAction(badRiskDir).action, 'BLOCKED_UNKNOWN_RISK');
});

test('20-21: QA has no write/edit tools and reviewers remain strictly read-only', () => {
  for (const dir of ['agents', 'agents-claude']) {
    const qa = fs.readFileSync(path.join(root, dir, 'qa-engineer.md'), 'utf8');
    if (dir === 'agents') {
      assert.match(qa, /^tools:\s*\[read_file,\s*run_command,\s*send_message\]/m);
      assert.doesNotMatch(qa, /\b(?:write_file|edit_file)\b/);
    } else {
      assert.match(qa, /^disallowedTools:.*Write.*Edit/m);
    }
    for (const revName of ['spec-compliance-reviewer', 'quality-unslop-reviewer']) {
      const rev = fs.readFileSync(path.join(root, dir, `${revName}.md`), 'utf8');
      if (dir === 'agents') {
        assert.match(rev, /^tools:\s*\[read_file,\s*send_message\]/m);
      } else {
        assert.match(rev, /^tools:\s*Read,\s*Grep,\s*Glob$/m);
        assert.match(rev, /^disallowedTools:.*Bash.*Write.*Edit/m);
      }
    }
  }
  assert.strictEqual(AGENTS.length, 9, 'still exactly nine canonical agents');
});
