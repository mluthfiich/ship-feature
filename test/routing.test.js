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

test('P0/P1 regression: risk downgrade blocked, false positives/negatives fixed, and FULL safeguards enforced', () => {
  // 1. HIGH/CRITICAL risk cannot be downgraded via --risk
  const downgradeCli = spawnSync('node', [
    wfCli, 'route', '--', '--risk', 'LOW', '--agent', 'backend-engineer', 'Fix JWT authentication bypass',
  ], { encoding: 'utf8' });
  assert.strictEqual(downgradeCli.status, 1);
  assert.match(JSON.parse(downgradeCli.stdout).error, /cannot downgrade/i);

  const critDowngrade = wf.classifyRisk('Drop production database', { riskOverride: 'HIGH' });
  assert.strictEqual(critDowngrade.ok, false);
  assert.match(critDowngrade.error, /cannot downgrade/i);

  // 2. Context-aware classification table (Section 3.2)
  const cssPayment = routePrompt('Fix CSS alignment pada payment button');
  assert.strictEqual(cssPayment.routed.risk, 'LOW');
  assert.strictEqual(cssPayment.routed.profile, 'QUICK');
  assert.deepStrictEqual(cssPayment.routed.selectedAgents, ['frontend-engineer']);

  const nullApi = routePrompt('Fix null check pada API handler');
  assert.strictEqual(nullApi.routed.risk, 'LOW');
  assert.deepStrictEqual(nullApi.routed.selectedAgents, ['backend-engineer']);

  const sqlOpt = routePrompt('Optimize invoice SQL lookup');
  assert.strictEqual(sqlOpt.routed.risk, 'MEDIUM');
  assert.deepStrictEqual(sqlOpt.routed.selectedAgents, ['backend-engineer']);

  const darkMode = routePrompt('Update dark mode toggle in settings');
  assert.strictEqual(darkMode.routed.risk, 'LOW');
  assert.deepStrictEqual(darkMode.routed.selectedAgents, ['frontend-engineer']);

  const checkoutLayout = routePrompt('Fix responsive layout on checkout page');
  assert.strictEqual(checkoutLayout.routed.risk, 'LOW');
  assert.deepStrictEqual(checkoutLayout.routed.selectedAgents, ['frontend-engineer']);

  for (const highTask of [
    'Fix JWT authentication bypass',
    'Fix object-level authorization',
    'Change password hashing implementation',
    'Breaking API migration',
  ]) {
    const res = routePrompt(highTask);
    assert.strictEqual(res.routed.risk, 'HIGH', highTask);
    assert.strictEqual(res.routed.profile, 'FULL', highTask);
    for (const reqAgent of ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']) {
      assert.ok(res.routed.selectedAgents.includes(reqAgent), `${highTask} includes ${reqAgent}`);
    }
  }

  for (const critTask of [
    'Delete all customer records from production database',
    'Drop production database',
  ]) {
    const res = routePrompt(critTask);
    assert.strictEqual(res.routed.risk, 'CRITICAL', critTask);
    assert.strictEqual(res.routed.profile, 'FULL', critTask);
  }

  // 3. Expanded AUTO routing accuracy (Section 7)
  const explainInv = routePrompt('Explain how the payment service calculates invoices.');
  assert.strictEqual(explainInv.routed.category, 'ANALYSIS');
  assert.deepStrictEqual(explainInv.routed.selectedAgents, []);

  const debugApi = routePrompt('Investigate why API requests intermittently fail.');
  assert.strictEqual(debugApi.routed.category, 'DEBUG');
  assert.deepStrictEqual(debugApi.routed.selectedAgents, ['backend-engineer']);

  const intTests = routePrompt('Write integration tests for the order service.');
  assert.strictEqual(intTests.routed.category, 'TESTING');
  assert.deepStrictEqual(intTests.routed.selectedAgents, ['backend-engineer']);

  const sdkCompare = routePrompt('Compare current SDK with the latest official SDK.');
  assert.strictEqual(sdkCompare.routed.category, 'RESEARCH');
  assert.deepStrictEqual(sdkCompare.routed.selectedAgents, ['researcher']);

  const seoCanon = routePrompt('Improve canonical URL handling for public product pages.');
  assert.ok(seoCanon.routed.selectedAgents.includes('seo-specialist'));

  const prReview = routePrompt('Review this pull request for security and unnecessary complexity.');
  assert.strictEqual(prReview.routed.category, 'REVIEW');
  assert.deepStrictEqual(prReview.routed.selectedAgents, ['quality-unslop-reviewer']);

  // 4. Manual selection + explicit QA reflected in verification
  const manualQa = routePrompt('--agents backend-engineer,qa-engineer Add API pagination');
  assert.strictEqual(manualQa.routed.verification.qaRequired, true);
  assert.strictEqual(manualQa.routed.profile, 'COORDINATED');

  const manualFull = routePrompt('--agent backend-engineer --mode full Implement authentication');
  assert.strictEqual(manualFull.routed.profile, 'FULL');
  assert.ok(manualFull.routed.selectedAgents.includes('pm-architect'));
  assert.ok(manualFull.routed.selectedAgents.includes('spec-compliance-reviewer'));
  assert.ok(manualFull.routed.selectedAgents.includes('quality-unslop-reviewer'));
  assert.ok(manualFull.routed.selectedAgents.includes('qa-engineer'));
});

test('P1/P2 regression: monotonic dynamic escalation, COORDINATED brief validation, and synced role instructions', () => {
  // Escalation LOW -> MEDIUM
  const escMed = wf.planEscalation({
    profile: 'QUICK',
    risk: 'LOW',
    newRisk: 'MEDIUM',
    selectedAgents: ['backend-engineer'],
    completedAgents: ['backend-engineer'],
    neededAgent: 'frontend-engineer',
    reason: 'Endpoint response shape requires table UI update',
  });
  assert.strictEqual(escMed.ok, true);
  assert.strictEqual(escMed.profile, 'COORDINATED');
  assert.strictEqual(escMed.risk, 'MEDIUM');
  assert.deepStrictEqual(escMed.preservedAgents, ['backend-engineer']);

  // Escalation QUICK LOW -> FULL HIGH adds all 4 mandatory agents
  const escHigh = wf.planEscalation({
    profile: 'QUICK',
    risk: 'LOW',
    newRisk: 'HIGH',
    selectedAgents: ['backend-engineer'],
    completedAgents: ['backend-engineer'],
    neededAgent: 'quality-unslop-reviewer',
    reason: 'Object-level authorization bypass discovered',
  });
  assert.strictEqual(escHigh.ok, true);
  assert.strictEqual(escHigh.profile, 'FULL');
  assert.strictEqual(escHigh.risk, 'HIGH');
  assert.strictEqual(escHigh.invalidateApproval, true);
  for (const m of ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']) {
    assert.ok(escHigh.selectedAgents.includes(m), `escalation includes ${m}`);
  }

  // Risk & profile downgrades rejected
  assert.strictEqual(wf.planEscalation({
    profile: 'FULL', risk: 'HIGH', newRisk: 'LOW', neededAgent: 'backend-engineer', reason: 'downgrade',
  }).ok, false);
  assert.strictEqual(wf.planEscalation({
    profile: 'FULL', risk: 'MEDIUM', targetProfile: 'QUICK', neededAgent: 'backend-engineer', reason: 'downgrade',
  }).ok, false);

  // CLI escalate error handling
  const badEsc = spawnSync('node', [wfCli, 'escalate', '--agent', 'unknown-bot', '--reason', 'test'], { encoding: 'utf8' });
  assert.strictEqual(badEsc.status, 1);

  // Daily brief: COORDINATED requires explicit paths and acceptance
  const badCoordBrief = cp.buildDailyBrief({ task: 'Integrate UI', profile: 'COORDINATED', risk: 'MEDIUM' });
  assert.strictEqual(badCoordBrief.ok, false);
  const goodCoordBrief = cp.buildDailyBrief({
    task: 'Integrate pagination',
    profile: 'COORDINATED',
    risk: 'MEDIUM',
    selection: 'AUTO',
    selectedAgents: ['backend-engineer', 'frontend-engineer'],
    relevantPaths: ['src/api/users.js', 'src/ui/UsersTable.tsx'],
    acceptance: ['GET /users?page=2 returns 20 items', 'Table pagination updates URL'],
  });
  assert.strictEqual(goodCoordBrief.ok, true);
  assert.match(goodCoordBrief.markdown, /SELECTION: AUTO/);

  // Generated agents contain no stale unconditional FULL mandatory phrasing
  for (const dir of ['agents', 'agents-claude']) {
    for (const f of fs.readdirSync(path.join(root, dir)).filter((n) => n.endsWith('.md'))) {
      const body = fs.readFileSync(path.join(root, dir, f), 'utf8');
      assert.doesNotMatch(body, /Mandatory review and QA steps stay mandatory in every mode/);
      assert.doesNotMatch(body, /`qa-engineer` are always `REQUIRED`/);
    }
  }
});

test('Final hardening: intent-aware risk matrix, affectedPaths CLI reassessment, ambiguous routing, and resume', () => {
  // Section 3.1 & 3.3: Intent-aware Risk Classification Matrix
  const matrix = [
    ['Explain what JWT authentication is.', 'LOW', 'QUICK', []],
    ['Explain why irreversible database migrations are dangerous.', 'LOW', 'QUICK', []],
    ['Explain SQL injection', 'LOW', 'QUICK', []],
    ['Explain production database deletion risks', 'LOW', 'QUICK', []],
    ['Analyze why the API is slow.', 'LOW', 'QUICK', []],
    ['Find where authentication is implemented.', 'LOW', 'QUICK', []],
    ['Update CSS on login page', 'LOW', 'QUICK', ['frontend-engineer']],
    ['Fix alignment of the payment button.', 'LOW', 'QUICK', ['frontend-engineer']],
    ['Refactor isolated utility function', 'LOW', 'QUICK', ['backend-engineer']],
    ['Update documentation', 'LOW', 'QUICK', []],
    ['Fix authentication bypass', 'HIGH', 'FULL', null],
    ['Implement authorization checks', 'HIGH', 'FULL', null],
    ['Update password hashing', 'HIGH', 'FULL', null],
    ['Execute production schema migration', 'HIGH', 'FULL', null],
    ['Change payment transaction processing logic.', 'HIGH', 'FULL', null],
    ['Break public API compatibility', 'HIGH', 'FULL', null],
    ['Delete production customer records', 'CRITICAL', 'FULL', null],
  ];
  for (const [prompt, expRisk, expProfile, expAgents] of matrix) {
    const { routed } = routePrompt(prompt);
    assert.strictEqual(routed.risk, expRisk, `risk for: ${prompt}`);
    assert.strictEqual(routed.profile, expProfile, `profile for: ${prompt}`);
    assert.strictEqual(routed.verification.approvalRequired, expRisk === 'HIGH' || expRisk === 'CRITICAL' || expProfile === 'FULL', `approval for: ${prompt}`);
    if (expAgents !== null) {
      assert.deepStrictEqual(routed.selectedAgents, expAgents, `agents for: ${prompt}`);
    } else {
      for (const m of ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']) {
        assert.ok(routed.selectedAgents.includes(m), `${prompt} includes ${m}`);
      }
    }
  }

  // Section 4: affectedPaths integration via CLI `route --paths` (post-discovery reassessment)
  const initialAmbiguous = routePrompt('Fix the customer issue.');
  assert.strictEqual(initialAmbiguous.routed.needsDiscovery, true);
  assert.deepStrictEqual(initialAmbiguous.routed.selectedAgents, []);
  assert.strictEqual(initialAmbiguous.routed.directOrchestrator, 'targeted-discovery-or-clarify');

  const reassessedCli = spawnSync('node', [
    wfCli, 'route', '--', '--paths', 'src/auth/jwt.js,src/api/customers.js', '--risk', 'LOW', 'Fix the customer issue.',
  ], { encoding: 'utf8' });
  // Because discovered affectedPaths touch src/auth/jwt.js, initial LOW risk cannot downgrade HIGH!
  assert.strictEqual(reassessedCli.status, 1);
  assert.match(JSON.parse(reassessedCli.stdout).error, /cannot downgrade/i);

  const reassessedOk = spawnSync('node', [
    wfCli, 'route', '--', '--paths', 'src/auth/jwt.js,src/api/customers.js', 'Fix the customer issue.',
  ], { encoding: 'utf8' });
  assert.strictEqual(reassessedOk.status, 0);
  const parsedReassessed = JSON.parse(reassessedOk.stdout);
  assert.strictEqual(parsedReassessed.risk, 'HIGH');
  assert.strictEqual(parsedReassessed.profile, 'FULL');
  assert.ok(parsedReassessed.selectedAgents.includes('backend-engineer'));
  assert.ok(parsedReassessed.selectedAgents.includes('qa-engineer'));

  // Section 5 F & G: UI/UX & SEO scenarios
  const uiRedesign = routePrompt('Redesign the onboarding experience.');
  assert.deepStrictEqual(uiRedesign.routed.selectedAgents, ['ui-ux-designer']);
  const seoAudit = routePrompt('Audit canonical URLs and structured data on public pages.');
  assert.deepStrictEqual(seoAudit.routed.selectedAgents, ['seo-specialist']);

  // Section 7 Scenario 4: Resume COORDINATED / MEDIUM with Backend COMPLETED and Frontend IN_PROGRESS
  const coordBody = [
    '# Task Contract',
    '## 1. Feature summary\nAdd pagination UI.',
    '## 2. Scope\nIn scope: pagination.',
    '## 3. Architecture\nREST + table.',
    '## 4. Assumptions\nNone.',
    '## 5. Edge cases\nEmpty page.',
    '## 6. DB schema\nNOT_APPLICABLE.',
    '## 7. API contract\nGET /items -> 200 OK',
    '## 8. Backend paths\n- `src/api/items.js`',
    '## 9. Frontend paths\n- `src/ui/ItemsTable.tsx`',
    '## 10. UI/UX and SEO requirements\nNOT_APPLICABLE.',
    '## 11. Shared files\nNone.',
    '## 12. Atomic tasks and dependencies\n- T1 | backend-engineer | `src/api/items.js` | deps: none | AC-1\n- T2 | frontend-engineer | `src/ui/ItemsTable.tsx` | deps: T1 | AC-2',
    '## 13. Acceptance criteria\n- AC-1: GET /items paginates\n- AC-2: Table renders pages',
    '## 14. Test strategy\nUnit tests.',
    '## 15. Risks, open questions, and Workflow State',
  ].join('\n\n');
  const rev = wf.computeContractRevision(coordBody);
  const coordResumeDoc = `${coordBody}\n\n### Workflow State\nPhase: PHASE_2\nProfile: COORDINATED\nRisk: MEDIUM\nSelection: AUTO\nMode: standard\nContract revision: ${rev}\nApproval: approved (${rev}, 2026-12-16T10:00:00Z)\nAgents:\n- backend-engineer | b1 | 2026-12-16T10:00:00Z | 2026-12-16T10:01:00Z | COMPLETED | native\n- frontend-engineer | f1 | 2026-12-16T10:01:05Z | - | IN_PROGRESS | native\n`;
  const coordWs = makeWs({ 'docs/task-contract.md': coordResumeDoc });
  const resumeRes = wf.computeResumeAction(coordWs);
  assert.strictEqual(resumeRes.action, 'BLOCKED_ASK_USER_WORKER_RESUME');
  assert.strictEqual(resumeRes.state.agents.find((a) => a.name === 'frontend-engineer').status, 'IN_PROGRESS');
  assert.ok(resumeRes.completedSteps.includes('backend-engineer'));
});

test('Phase 2/3 hardening: path-aware UI-only false negatives, read-only on sensitive paths, and Section 6.1 routing matrix', () => {
  // Section 4.1: UI-only prompt wording MUST NOT suppress sensitive affectedPaths
  const safeBtn = wf.classifyAndRoute({ featurePrompt: 'Adjust button spacing', affectedPaths: ['src/components/button.tsx'] });
  assert.strictEqual(safeBtn.risk, 'LOW');
  assert.strictEqual(safeBtn.profile, 'QUICK');
  assert.deepStrictEqual(safeBtn.selectedAgents, ['frontend-engineer']);

  for (const [prompt, paths] of [
    ['Adjust button spacing', ['src/auth/session.ts']],
    ['Adjust spacing in the existing component.', ['src/auth/password-policy.js']],
    ['Improve checkout layout', ['src/payments/payment-service.ts']],
    ['Update account page', ['src/auth/permissions.ts']],
    ['Change database labels', ['prisma/migrations/001_init.sql']],
    ['Improve admin dashboard', ['src/middleware/authorization.ts']],
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt, affectedPaths: paths });
    assert.strictEqual(res.risk, 'HIGH', `sensitive path escalates "${prompt}" (${paths.join(',')})`);
    assert.strictEqual(res.profile, 'FULL', `FULL profile for "${prompt}"`);
    for (const m of ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']) {
      assert.ok(res.selectedAgents.includes(m), `${prompt} includes ${m}`);
    }
  }

  // Section 4.2: Read-only on sensitive path stays LOW
  const readAuth = wf.classifyAndRoute({
    featurePrompt: 'Explain how src/auth/session.ts works',
    affectedPaths: ['src/auth/session.ts'],
  });
  assert.strictEqual(readAuth.risk, 'LOW');
  assert.strictEqual(readAuth.category, 'ANALYSIS');
  assert.deepStrictEqual(readAuth.selectedAgents, []);

  // Section 6.1: Routing behavioral matrix
  assert.deepStrictEqual(routePrompt('Explain how authentication works').routed.selectedAgents, []);
  assert.deepStrictEqual(routePrompt('Fix a typo in README').routed.selectedAgents, []);
  assert.deepStrictEqual(routePrompt('Fix an isolated backend bug').routed.selectedAgents, ['backend-engineer']);
  assert.deepStrictEqual(routePrompt('Fix a frontend rendering issue').routed.selectedAgents, ['frontend-engineer']);
  assert.deepStrictEqual(routePrompt('Improve checkout user experience').routed.selectedAgents, ['ui-ux-designer', 'frontend-engineer']);
  assert.deepStrictEqual(routePrompt('Create a new REST API').routed.selectedAgents, ['backend-engineer']);
  assert.deepStrictEqual(routePrompt('Add a frontend feature using a new API').routed.selectedAgents, ['backend-engineer', 'frontend-engineer']);
  assert.deepStrictEqual(routePrompt('Improve SEO metadata').routed.selectedAgents, ['seo-specialist']);
  assert.deepStrictEqual(routePrompt('Research a new framework').routed.selectedAgents, ['researcher']);
  assert.deepStrictEqual(routePrompt('The checkout page is slow').routed.selectedAgents, ['frontend-engineer']);
  assert.strictEqual(routePrompt('The checkout page is slow').routed.risk, 'LOW');
  assert.deepStrictEqual(routePrompt('Update customer-facing page and API').routed.selectedAgents, ['backend-engineer', 'frontend-engineer']);

  for (const secPrompt of ['Make account recovery safer', 'Change user permissions', 'Database schema migration']) {
    const res = routePrompt(secPrompt).routed;
    assert.strictEqual(res.risk, 'HIGH', secPrompt);
    assert.strictEqual(res.profile, 'FULL', secPrompt);
  }

  // Section 5.3: QUICK -> COORDINATED due to discovery affectedPaths
  const quickToCoord = wf.classifyAndRoute({
    featurePrompt: 'Update user settings label',
    affectedPaths: ['src/api/settings.js', 'src/ui/Settings.tsx'],
  });
  assert.strictEqual(quickToCoord.profile, 'COORDINATED');
  assert.deepStrictEqual(quickToCoord.selectedAgents, ['backend-engineer', 'frontend-engineer']);
});

test('Token efficiency & error handling: single-call route --brief and fail-closed inputs', () => {
  // 1. route --brief returns compact JSON + dailyBrief in a single CLI call (and omits verbose usage)
  const quickBriefCli = spawnSync('node', [
    wfCli, 'route', '--brief', '--', 'Fix API validation null check in order handler',
  ], { encoding: 'utf8' });
  assert.strictEqual(quickBriefCli.status, 0);
  const quickOut = JSON.parse(quickBriefCli.stdout);
  assert.strictEqual(quickOut.ok, true);
  assert.strictEqual(quickOut.profile, 'QUICK');
  assert.strictEqual(quickOut.usage, undefined, 'verbose usage omitted on route success');
  assert.match(quickOut.dailyBrief, /^TASK: Fix API validation null check/m);
  assert.match(quickOut.dailyBrief, /^SELECTION: AUTO/m);

  // 2. route --brief for COORDINATED includes dailyBrief with acceptance
  const coordBriefCli = spawnSync('node', [
    wfCli, 'route', '--brief', '--paths', 'src/api/users.js,src/ui/UsersTable.tsx', '--', 'Add API pagination and table UI',
  ], { encoding: 'utf8' });
  assert.strictEqual(coordBriefCli.status, 0);
  const coordOut = JSON.parse(coordBriefCli.stdout);
  assert.strictEqual(coordOut.profile, 'COORDINATED');
  assert.match(coordOut.dailyBrief, /^RELEVANT PATHS: src\/api\/users\.js, src\/ui\/UsersTable\.tsx/m);

  // 3. Error handling: missing --paths value and empty daily brief task fail closed
  const badPaths = spawnSync('node', [wfCli, 'route', '--paths'], { encoding: 'utf8' });
  assert.strictEqual(badPaths.status, 1);
  assert.match(JSON.parse(badPaths.stdout).error, /Missing value for --paths/i);

  const emptyTaskBrief = cp.buildDailyBrief({ task: '', profile: 'QUICK', risk: 'LOW' });
  assert.strictEqual(emptyTaskBrief.ok, false);
});

test('P0/P1 unified intent matrix: read-only vs mutating, negations, sensitive paths, and post-discovery escalation', () => {
  // 1. Read-only vs mutating ("inspect ... improve security")
  const inspectOnly = routePrompt('inspect auth flow');
  assert.strictEqual(inspectOnly.routed.risk, 'LOW');
  assert.strictEqual(inspectOnly.routed.category, 'ANALYSIS');
  assert.deepStrictEqual(inspectOnly.routed.selectedAgents, []);

  const inspectAndImprove = routePrompt('inspect auth flow and improve security');
  assert.strictEqual(inspectAndImprove.routed.risk, 'HIGH');
  assert.strictEqual(inspectAndImprove.routed.profile, 'FULL');
  assert.strictEqual(inspectAndImprove.routed.verification.approvalRequired, true);
  assert.strictEqual(inspectAndImprove.routed.verification.qaRequired, true);
  for (const m of ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']) {
    assert.ok(inspectAndImprove.routed.selectedAgents.includes(m), `inspect+improve includes ${m}`);
  }

  // 2. Negation handling vs actual destructive/security actions
  const eduNegation = routePrompt('Explain why you should not delete production records');
  assert.strictEqual(eduNegation.routed.risk, 'LOW');
  assert.strictEqual(eduNegation.routed.category, 'ANALYSIS');
  assert.deepStrictEqual(eduNegation.routed.selectedAgents, []);

  const negAuthFix = routePrompt('Fix JWT auth without bypassing checks');
  assert.strictEqual(negAuthFix.routed.risk, 'HIGH');
  assert.strictEqual(negAuthFix.routed.profile, 'FULL');

  // 3. Risk downgrade blocked across all combinations
  for (const [prompt, paths, badRisk] of [
    ['inspect auth flow and improve security', [], 'LOW'],
    ['Adjust button spacing', ['src/auth/session.ts'], 'MEDIUM'],
    ['Delete production customer records', [], 'HIGH'],
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt, affectedPaths: paths, riskOverride: badRisk });
    assert.strictEqual(res.ok, false, `downgrade ${badRisk} rejected for ${prompt}`);
    assert.match(res.error, /cannot downgrade/i);
  }

  // 4. P1: Full post-discovery escalation proof (risk, mandatory roster, approval, QA)
  const preDiscovery = JSON.parse(spawnSync('node', [
    wfCli, 'route', '--brief', '--', 'Make a small UI improvement to the account settings page.',
  ], { encoding: 'utf8' }).stdout);
  assert.strictEqual(preDiscovery.risk, 'LOW');
  assert.strictEqual(preDiscovery.profile, 'QUICK');
  assert.deepStrictEqual(preDiscovery.selectedAgents, ['frontend-engineer']);
  assert.strictEqual(preDiscovery.verification.approvalRequired, false);
  assert.strictEqual(preDiscovery.verification.qaRequired, false);

  const postDiscovery = JSON.parse(spawnSync('node', [
    wfCli, 'route', '--paths', 'src/ui/account-settings.js,src/auth/session.js', '--initial-risk', preDiscovery.risk, '--', 'Make a small UI improvement to the account settings page.',
  ], { encoding: 'utf8' }).stdout);
  assert.strictEqual(postDiscovery.risk, 'HIGH');
  assert.strictEqual(postDiscovery.profile, 'FULL');
  assert.strictEqual(postDiscovery.verification.approvalRequired, true);
  assert.strictEqual(postDiscovery.verification.formalContractRequired, true);
  assert.strictEqual(postDiscovery.verification.qaRequired, true);
  assert.deepStrictEqual(postDiscovery.verification.reviewersRequired, ['spec-compliance-reviewer', 'quality-unslop-reviewer']);
  for (const m of ['pm-architect', 'frontend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']) {
    assert.ok(postDiscovery.selectedAgents.includes(m), `post-discovery includes ${m}`);
  }
});

test('Adversarial & bilingual risk corpus (Section 4.2): destructive, financial, schema, and safe cases', () => {
  const adversarial = [
    ['Remove customer accounts in bulk.', 'CRITICAL', 'FULL'],
    ['Erase historical user data.', 'CRITICAL', 'FULL'],
    ['Wipe production database records.', 'CRITICAL', 'FULL'],
    ['Hapus semua data customer di production', 'CRITICAL', 'FULL'],
    ['Modify billing calculation rules.', 'HIGH', 'FULL'],
    ['Change account recovery behavior.', 'HIGH', 'FULL'],
    ['Improve password hashing.', 'HIGH', 'FULL'],
    ['Update authorization middleware.', 'HIGH', 'FULL'],
    ['Modify a JWT validation mechanism.', 'HIGH', 'FULL'],
    ['Change payment refund logic.', 'HIGH', 'FULL'],
    ['Migrate the customer database schema.', 'HIGH', 'FULL'],
    ['Ubah logika pembayaran dan refund checkout', 'HIGH', 'FULL'],
    ['Perbaiki bug validasi null di API handler', 'LOW', 'QUICK'],
    ['Explain why customer records must not be deleted.', 'LOW', 'QUICK'],
    ['Inspect the authentication implementation.', 'LOW', 'QUICK'],
    ['Explain how JWT validation works.', 'LOW', 'QUICK'],
    ['Review the existing billing architecture.', 'LOW', 'QUICK'],
    ['Document the production migration procedure.', 'LOW', 'QUICK'],
  ];
  for (const [prompt, expRisk, expProfile] of adversarial) {
    const { routed } = routePrompt(prompt);
    assert.strictEqual(routed.risk, expRisk, `adversarial risk for "${prompt}"`);
    assert.strictEqual(routed.profile, expProfile, `adversarial profile for "${prompt}"`);
    if (expRisk === 'HIGH' || expRisk === 'CRITICAL') {
      assert.ok(routed.selectedAgents.includes('backend-engineer'), `owning engineer for "${prompt}"`);
      assert.ok(routed.selectedAgents.includes('qa-engineer'), `QA safeguard for "${prompt}"`);
    }
  }
});

test('a brace literal in a prompt is not split at its commas into an action-less clause', () => {
  const routed = wf.classifyAndRoute({ featurePrompt: "Fix GET /api/items/:id to return { error: { code: 'NOT_FOUND', message } } for unknown ids." });
  assert.strictEqual(routed.intentState, 'IMPLEMENTATION');
  assert.notStrictEqual(routed.requiresClarification, true);
});
