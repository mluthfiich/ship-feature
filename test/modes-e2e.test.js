const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const WF_SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const CP_SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'context-pack.js');
const QA_SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'qa-isolate.js');

const roots = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function runNode(script, args, cwd) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
}

function makeFixture(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sf-e2e-${name}-`));
  roots.push(dir);
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'exports.ok = () => true;\n', 'utf8');
  return dir;
}

function contractSections(extra = {}) {
  const s = [
    `## 1. Feature summary and goals\n${extra.summary || 'Implement feature.'}`,
    `## 2. In-scope / out-of-scope\n${extra.scope || 'In-scope: requested behavior. Out-of-scope: unrelated modules.'}`,
    '## 3. Existing architecture findings and conventions\nNode.js module in src/app.js.',
    '## 4. Assumptions and decisions\nMinimal diff following existing conventions.',
    '## 5. Edge cases and failure scenarios\nInvalid input returns 400.',
    '## 6. DB schema, constraints, indexes, migration and rollback\nNone.',
    `## 7. API contract\n${extra.api || 'POST /api/items -> 200 | 400.'}`,
    `## 8. Backend ownership + allowed paths\n${extra.bePaths || 'src/app.js'}`,
    `## 9. Frontend ownership + allowed paths\n${extra.fePaths || 'NOT_APPLICABLE'}`,
    `## 10. UI/UX and SEO requirements\n${extra.uxSeo || 'NOT_APPLICABLE'}`,
    '## 11. Shared files + one owner per file\nNone.',
    '## 12. Atomic tasks, dependencies, completion checks\nT1: Implement and verify.',
    `## 13. Acceptance criteria\n${extra.ac || 'AC-1: Valid input succeeds.\nAC-2: Invalid input returns 400.'}`,
    '## 14. Test strategy and commands\nnode -e "const a = require(\'./src/app.js\'); if (!a.ok()) process.exit(1);"',
    '## 15. Risks, open questions, and Workflow State\nRisks: low.',
  ];
  return s.join('\n\n') + '\n';
}

function writeContract(dir, body, stateLines) {
  const full = `${body}\n### Workflow State\n\n${stateLines.join('\n')}\n`;
  const file = path.join(dir, 'docs', 'task-contract.md');
  fs.writeFileSync(file, full, 'utf8');
  return file;
}

function numberedDoc(count, extra = '') {
  return Array.from({ length: count }, (_, i) => `## ${i + 1}. Section ${i + 1}\nDetails for section ${i + 1}.\n`).join('\n') + '\n' + extra;
}

test('Scenario A (Lean Mode): backend validation bug skips inapplicable specialists, keeps gate/reviewers/QA mandatory', () => {
  const dir = makeFixture('lean');

  // 1. Parse normalized invocation
  const modeRes = runNode(WF_SCRIPT, ['mode', '--', '--mode', 'lean', 'Fix a backend input validation bug.'], dir);
  assert.strictEqual(modeRes.status, 0);
  const parsed = JSON.parse(modeRes.stdout);
  assert.strictEqual(parsed.mode, 'lean');
  assert.strictEqual(parsed.modeSource, 'explicit');
  assert.strictEqual(parsed.featurePrompt, 'Fix a backend input validation bug.');
  assert.strictEqual(parsed.prdPath, null);

  // 2. Write Phase 1 contract with Lean routing (only backend + mandatory agents)
  const body = contractSections({ summary: parsed.featurePrompt });
  const contractFile = writeContract(dir, body, ['Phase: PHASE_1', 'Mode: lean']);
  const revRes = runNode(WF_SCRIPT, ['revision', contractFile], dir);
  assert.strictEqual(revRes.status, 0);
  const rev = revRes.stdout.trim();

  const routing = [
    'Routing:',
    '- pm-architect | REQUIRED | always',
    '- researcher | NOT_APPLICABLE | no external uncertainty',
    '- ui-ux-designer | NOT_APPLICABLE | backend validation only',
    '- seo-specialist | NOT_APPLICABLE | backend validation only',
    '- backend-engineer | REQUIRED | input validation fix',
    '- frontend-engineer | NOT_APPLICABLE | backend validation only',
    '- spec-compliance-reviewer | REQUIRED | always',
    '- quality-unslop-reviewer | REQUIRED | always',
    '- qa-engineer | REQUIRED | always',
  ];

  writeContract(dir, body, [
    'Phase: AWAITING_APPROVAL',
    'Mode: lean',
    `Contract revision: ${rev}`,
    'Approval: pending',
    ...routing,
    'Agents:',
    '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
    '- pm-architect-pass-2 | - | - | - | NOT_APPLICABLE | native',
    'Artifacts:',
    '- research-report | NOT_APPLICABLE | no external uncertainty',
    '- ui-ux-spec | NOT_APPLICABLE | backend validation only',
    '- seo-spec | NOT_APPLICABLE | backend validation only',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ]);
  const gate = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(gate.action, 'WAIT_FOR_HUMAN_APPROVAL');

  // 3. Approve and generate focused backend context pack
  writeContract(dir, body, [
    'Phase: PHASE_2',
    'Mode: lean',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    ...routing,
    'Agents:',
    '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
    '- pm-architect-pass-2 | - | - | - | NOT_APPLICABLE | native',
    '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ]);
  const p2 = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(p2.action, 'RUN_PHASE_2_WORKERS');

  const cpRes = runNode(CP_SCRIPT, ['build', '--role', 'backend', '--contract', contractFile, '--paths', 'src/app.js', '--ac', 'AC-1,AC-2'], dir);
  assert.strictEqual(cpRes.status, 0);
  assert.match(cpRes.stdout, /Mode: lean/);
  assert.match(cpRes.stdout, /Focus: AC-1, AC-2/);
  assert.doesNotMatch(cpRes.stdout, /### 9\. Frontend ownership/);

  // 4. Isolated QA fingerprint + run + verify (store fingerprint files outside workspace), then DONE
  const fpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-e2e-fp-'));
  roots.push(fpDir);
  const fpBefore = path.join(fpDir, 'fp-before.json');
  const fpAfter = path.join(fpDir, 'fp-after.json');
  const beforeRes = runNode(QA_SCRIPT, ['fingerprint', dir], dir);
  assert.strictEqual(beforeRes.status, 0);
  fs.writeFileSync(fpBefore, beforeRes.stdout, 'utf8');
  const qaRun = runNode(QA_SCRIPT, ['run', dir, '--log-dir', path.join(fpDir, 'qa-logs'), '--', process.execPath, '-e', 'const a = require("./src/app.js"); if (!a.ok()) process.exit(1);'], dir);
  assert.strictEqual(qaRun.status, 0, qaRun.stderr || qaRun.stdout);
  const afterRes = runNode(QA_SCRIPT, ['fingerprint', dir], dir);
  assert.strictEqual(afterRes.status, 0);
  fs.writeFileSync(fpAfter, afterRes.stdout, 'utf8');
  assert.strictEqual(runNode(QA_SCRIPT, ['verify', fpBefore, fpAfter], dir).status, 0);

  writeContract(dir, body, [
    'Phase: DONE',
    'Mode: lean',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    ...routing,
    'Agents:',
    '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
    '- pm-architect-pass-2 | - | - | - | NOT_APPLICABLE | native',
    '- backend-engineer | be-1 | t2 | t3 | COMPLETED | native',
    '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
    '- spec-compliance-reviewer | sr-1 | t4 | t5 | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | t4 | t5 | COMPLETED | native',
    '- qa-engineer | qa-1 | t6 | t7 | COMPLETED | native',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ]);
  const done = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(done.action, 'REPORT_DONE', done.reason);
});

test('Scenario B (Standard Mode): private user profile page runs UI/UX + Backend + Frontend, skips SEO, verifies hash', () => {
  const dir = makeFixture('standard');

  // Default mode is standard
  const modeRes = runNode(WF_SCRIPT, ['mode', '--', 'Add a user profile page with backend API integration.'], dir);
  assert.strictEqual(modeRes.status, 0);
  const parsed = JSON.parse(modeRes.stdout);
  assert.strictEqual(parsed.mode, 'standard');
  assert.strictEqual(parsed.modeSource, 'default');

  const uiSpec = numberedDoc(14, 'Routes: /account/profile\nAC-UX-1: Profile form displays loading, error, and saved states.\n');
  const uiFile = path.join(dir, 'docs', 'ui-ux-spec.md');
  fs.writeFileSync(uiFile, uiSpec, 'utf8');
  assert.strictEqual(runNode(WF_SCRIPT, ['validate', 'ui-ux-spec', uiFile], dir).status, 0);
  const uiHash = runNode(WF_SCRIPT, ['hash', uiFile], dir).stdout.trim();

  const body = contractSections({
    summary: parsed.featurePrompt,
    bePaths: 'src/profile-api.js',
    fePaths: 'src/ProfilePage.jsx',
    uxSeo: 'UI/UX: see docs/ui-ux-spec.md (AC-UX-1). SEO: NOT_APPLICABLE (private authenticated page).',
    ac: 'AC-1: GET /api/profile returns user profile.\nAC-2: Profile page renders AC-UX-1.',
  });
  const contractFile = writeContract(dir, body, ['Phase: PHASE_1', 'Mode: standard']);
  const rev = runNode(WF_SCRIPT, ['revision', contractFile], dir).stdout.trim();

  const routing = [
    'Routing:',
    '- pm-architect | REQUIRED | always',
    '- researcher | NOT_APPLICABLE | internal conventions only',
    '- ui-ux-designer | REQUIRED | new user-facing profile page',
    '- seo-specialist | NOT_APPLICABLE | private authenticated page',
    '- backend-engineer | REQUIRED | profile API endpoint',
    '- frontend-engineer | REQUIRED | profile page UI',
    '- spec-compliance-reviewer | REQUIRED | always',
    '- quality-unslop-reviewer | REQUIRED | always',
    '- qa-engineer | REQUIRED | always',
  ];

  writeContract(dir, body, [
    'Phase: DONE',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    ...routing,
    'Agents:',
    '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- ui-ux-designer | ux-1 | t1 | t2 | COMPLETED | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
    '- pm-architect-pass-2 | pm-2 | t2 | t3 | COMPLETED | native',
    '- backend-engineer | be-1 | t3 | t4 | COMPLETED | native',
    '- frontend-engineer | fe-1 | t4 | t5 | COMPLETED | native',
    '- spec-compliance-reviewer | sr-1 | t5 | t6 | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | t5 | t6 | COMPLETED | native',
    '- qa-engineer | qa-1 | t6 | t7 | COMPLETED | native',
    'Artifacts:',
    '- research-report | NOT_APPLICABLE | internal conventions only',
    `- ui-ux-spec | COMPLETED | ${uiHash}`,
    '- seo-spec | NOT_APPLICABLE | private authenticated page',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ]);

  // Verify frontend context pack includes UI/UX AC traceability and excludes DB schema
  const fePack = runNode(CP_SCRIPT, ['build', '--role', 'frontend', '--contract', contractFile, '--paths', 'src/ProfilePage.jsx', '--refs', 'docs/ui-ux-spec.md', '--ac', 'AC-UX-1'], dir);
  assert.strictEqual(fePack.status, 0);
  assert.match(fePack.stdout, /Focus: AC-UX-1/);
  assert.doesNotMatch(fePack.stdout, /### 6\. DB schema/);

  const done = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(done.action, 'REPORT_DONE', done.reason);
});

test('Scenario C (Full Mode): payment architecture invokes Researcher + Backend, enforces hash integrity after approval', () => {
  const dir = makeFixture('full');

  const modeRes = runNode(WF_SCRIPT, ['mode', '--', '--mode', 'full', 'Introduce a new payment architecture with external provider integration.'], dir);
  assert.strictEqual(modeRes.status, 0);
  const parsed = JSON.parse(modeRes.stdout);
  assert.strictEqual(parsed.mode, 'full');
  assert.strictEqual(parsed.modeSource, 'explicit');

  const research = numberedDoc(
    12,
    '- Payment provider webhook verification docs — https://docs.example-pay.invalid/webhooks (official, checked 2026-12-15). Defines HMAC signature verification and idempotency keys.\n',
  );
  const researchFile = path.join(dir, 'docs', 'research-report.md');
  fs.writeFileSync(researchFile, research, 'utf8');
  assert.strictEqual(runNode(WF_SCRIPT, ['validate', 'research-report', researchFile], dir).status, 0);
  const researchHash = runNode(WF_SCRIPT, ['hash', researchFile], dir).stdout.trim();

  const body = contractSections({
    summary: parsed.featurePrompt,
    bePaths: 'src/payments/gateway.js',
    uxSeo: 'See docs/research-report.md. UI/UX and SEO: NOT_APPLICABLE (backend payment service).',
    ac: 'AC-1: Webhook signature verification rejects invalid signatures with 401.\nAC-2: Duplicate webhook events are idempotent.',
  });
  const contractFile = writeContract(dir, body, ['Phase: PHASE_1', 'Mode: full']);
  const rev = runNode(WF_SCRIPT, ['revision', contractFile], dir).stdout.trim();

  const routing = [
    'Routing:',
    '- pm-architect | REQUIRED | always',
    '- researcher | REQUIRED | external payment provider API and webhook verification',
    '- ui-ux-designer | NOT_APPLICABLE | backend payment architecture only',
    '- seo-specialist | NOT_APPLICABLE | backend payment architecture only',
    '- backend-engineer | REQUIRED | payment gateway and webhook handler',
    '- frontend-engineer | NOT_APPLICABLE | backend payment architecture only',
    '- spec-compliance-reviewer | REQUIRED | always',
    '- quality-unslop-reviewer | REQUIRED | always',
    '- qa-engineer | REQUIRED | always',
  ];

  // Phase 2 with valid research hash -> proceeds
  writeContract(dir, body, [
    'Phase: PHASE_2',
    'Mode: full',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    ...routing,
    'Agents:',
    '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    '- researcher | r-1 | t1 | t2 | COMPLETED | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
    '- pm-architect-pass-2 | pm-2 | t2 | t3 | COMPLETED | native',
    '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
    'Artifacts:',
    `- research-report | COMPLETED | ${researchHash}`,
    '- ui-ux-spec | NOT_APPLICABLE | backend payment architecture only',
    '- seo-spec | NOT_APPLICABLE | backend payment architecture only',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ]);
  const p2Ok = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(p2Ok.action, 'RUN_PHASE_2_WORKERS');

  // Mutating the research report after approval immediately blocks with BLOCKED_STALE_ARTIFACT
  fs.writeFileSync(researchFile, research + '\nUnverified tamper.\n', 'utf8');
  const p2Stale = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(p2Stale.action, 'BLOCKED_STALE_ARTIFACT');

  // Restoring the verified artifact and completing all mandatory agents -> REPORT_DONE
  fs.writeFileSync(researchFile, research, 'utf8');
  writeContract(dir, body, [
    'Phase: DONE',
    'Mode: full',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    ...routing,
    'Agents:',
    '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    '- researcher | r-1 | t1 | t2 | COMPLETED | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
    '- pm-architect-pass-2 | pm-2 | t2 | t3 | COMPLETED | native',
    '- backend-engineer | be-1 | t3 | t4 | COMPLETED | native',
    '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
    '- spec-compliance-reviewer | sr-1 | t4 | t5 | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | t4 | t5 | COMPLETED | native',
    '- qa-engineer | qa-1 | t5 | t6 | COMPLETED | native',
    'Artifacts:',
    `- research-report | COMPLETED | ${researchHash}`,
    '- ui-ux-spec | NOT_APPLICABLE | backend payment architecture only',
    '- seo-spec | NOT_APPLICABLE | backend payment architecture only',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ]);
  const done = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  assert.strictEqual(done.action, 'REPORT_DONE', done.reason);
});

test('PM Discovery Brief receives normalized arguments across invocation forms without duplicating full PRDs to specialists', () => {
  const dir = makeFixture('pm-brief');
  const prdRel = 'docs/my prd/feature spec.md';
  const prdFull = path.join(dir, ...prdRel.split('/'));
  fs.mkdirSync(path.dirname(prdFull), { recursive: true });
  fs.writeFileSync(prdFull, '# Full PRD\nUNIQUE_FULL_PRD_BODY_DO_NOT_COPY_TO_EVERY_SPECIALIST\n', 'utf8');

  const cases = [
    { argv: ['mode', '--', '--mode', 'lean', 'Fix backend validation'], mode: 'lean', prompt: 'Fix backend validation', prd: null },
    { argv: ['mode', '--', '--mode=standard', `@${prdRel}`], mode: 'standard', prompt: '', prd: prdRel },
    { argv: ['mode', '--', '--mode', 'full', '"Add checkout flow"', `@${prdRel}`], mode: 'full', prompt: 'Add checkout flow', prd: prdRel },
  ];

  for (const tc of cases) {
    const res = runNode(WF_SCRIPT, tc.argv, dir);
    assert.strictEqual(res.status, 0);
    const parsed = JSON.parse(res.stdout);
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.mode, tc.mode);
    assert.strictEqual(parsed.featurePrompt, tc.prompt);
    assert.strictEqual(parsed.prdPath, tc.prd);
    assert.doesNotMatch(parsed.featurePrompt, /--mode/, 'mode flag never leaks into featurePrompt');

    // Construct the compact PM Discovery Brief from normalized parser output
    const brief = [
      'PM DISCOVERY BRIEF',
      `EXECUTION MODE: ${parsed.mode}`,
      `FEATURE REQUEST: ${parsed.featurePrompt || '(see PRD)'}`,
      `PRD: ${parsed.prdPath || 'NOT PROVIDED'}`,
      'PROJECT TYPE: Node.js',
      'PROJECT INSTRUCTIONS: README.md',
      'ARCHITECTURE: Single module src/app.js',
      'AFFECTED AREAS: src/app.js',
      'DEPENDENCIES: node built-ins only',
      'CONSTRAINTS: Fail-closed validation, no secrets in logs',
      'UNCERTAINTIES: None',
      'EXPECTED OUTPUT: Draft contract (sections 1-14) and nine-agent routing plan',
    ].join('\n');
    assert.match(brief, new RegExp(`EXECUTION MODE: ${tc.mode}`));
    assert.doesNotMatch(brief, /--mode/);
    assert.doesNotMatch(brief, /UNIQUE_FULL_PRD_BODY_DO_NOT_COPY_TO_EVERY_SPECIALIST/);
  }

  // Specialist context pack references the PRD by name instead of pasting full PRD content,
  // while preserving architecture & security constraints from sections 1-5.
  const body = contractSections({
    summary: 'Add checkout flow with fail-closed input validation.',
    scope: 'In-scope: checkout endpoint. Constraints: no secrets in logs.',
  });
  const contractFile = writeContract(dir, body, ['Phase: PHASE_1', 'Mode: full']);
  const specPack = runNode(
    CP_SCRIPT,
    ['build', '--role', 'specialist', '--contract', contractFile, '--paths', 'src/app.js', '--refs', prdRel],
    dir,
  );
  assert.strictEqual(specPack.status, 0);
  assert.match(specPack.stdout, /Constraints: no secrets in logs/);
  assert.match(specPack.stdout, /docs\/my prd\/feature spec\.md/);
  assert.doesNotMatch(specPack.stdout, /UNIQUE_FULL_PRD_BODY_DO_NOT_COPY_TO_EVERY_SPECIALIST/);
});

test('Brownfield project without PRD, with nested AGENTS.md and dirty user file, resumes cleanly without touching user changes', () => {
  const dir = makeFixture('brownfield');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Root rules\nKeep existing Express architecture.\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'src', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'billing', 'AGENTS.md'), '# Billing module rules\nNever mutate ledger rows.\n', 'utf8');
  const dirtyUserFile = path.join(dir, 'src', 'user-wip.js');
  fs.writeFileSync(dirtyUserFile, '// User uncommitted WIP\nexports.wip = 1;\n', 'utf8');

  // Invoke without PRD (brownfield bug fix)
  const modeRes = runNode(WF_SCRIPT, ['mode', '--', '--mode', 'lean', 'Fix rounding bug in src/billing'], dir);
  assert.strictEqual(modeRes.status, 0);
  const parsed = JSON.parse(modeRes.stdout);
  assert.strictEqual(parsed.mode, 'lean');
  assert.strictEqual(parsed.prdPath, null);
  assert.strictEqual(parsed.featurePrompt, 'Fix rounding bug in src/billing');

  // Seed existing contract at AWAITING_APPROVAL and verify resume + schedule agree
  const body = contractSections({
    summary: parsed.featurePrompt,
    bePaths: 'src/billing/rounding.js',
  });
  const contractFile = writeContract(dir, body, ['Phase: AWAITING_APPROVAL', 'Mode: lean']);
  const rev = runNode(WF_SCRIPT, ['revision', contractFile], dir).stdout.trim();
  writeContract(dir, body, [
    'Phase: AWAITING_APPROVAL',
    'Mode: lean',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
  ]);
  const res = JSON.parse(runNode(WF_SCRIPT, ['resume', dir], dir).stdout);
  const sched = JSON.parse(runNode(WF_SCRIPT, ['schedule', dir], dir).stdout);
  assert.strictEqual(res.action, 'WAIT_FOR_HUMAN_APPROVAL');
  assert.strictEqual(sched.decision, 'WAIT_FOR_HUMAN_APPROVAL');

  // User's uncommitted file remains completely untouched
  assert.strictEqual(fs.readFileSync(dirtyUserFile, 'utf8'), '// User uncommitted WIP\nexports.wip = 1;\n');
});
