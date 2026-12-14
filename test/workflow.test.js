const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');

const roots = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function numberedDoc(count, extra = '') {
  return Array.from({ length: count }, (_, i) => `## ${i + 1}. Section ${i + 1}\nDetails for section ${i + 1}.\n`).join('\n') + '\n' + extra;
}

function makeContract(body, workflowStateBlock) {
  return `${body}\n### Workflow State\n\n${workflowStateBlock}\n`;
}

function writeWs(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-wf-test-'));
  roots.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

test('validateArtifact validates specialist formats, NOT_APPLICABLE rules, and rejects invalid outputs', () => {
  const goodResearch = numberedDoc(12, 'Source: https://nodejs.org/docs/latest/api/ (official, checked 2026-12-14)\n');
  assert.strictEqual(wf.validateArtifact('research-report', goodResearch).ok, true);

  const noSourceResearch = numberedDoc(12, 'No URL and no disclosure.\n');
  assert.strictEqual(wf.validateArtifact('research-report', noSourceResearch).ok, false);

  const notRunResearch = numberedDoc(12, 'External web checks: NOT RUN (web tools unavailable).\n');
  assert.strictEqual(wf.validateArtifact('research-report', notRunResearch).ok, true);

  const goodUi = numberedDoc(14, 'Routes: /products, /products/:slug\nAC-UX-1: Keyboard accessible product cards.\n');
  assert.strictEqual(wf.validateArtifact('ui-ux-spec', goodUi).ok, true);

  const htmlUi = numberedDoc(14, 'AC-UX-1: Cards.\n```html\n<div class="card">Product</div>\n```\n');
  const htmlRes = wf.validateArtifact('ui-ux-spec', htmlUi);
  assert.strictEqual(htmlRes.ok, false);
  assert.match(htmlRes.errors.join(' '), /must not contain HTML/i);

  const goodSeo = numberedDoc(14, 'Routes: /products, /products/:slug\nSource: https://developers.google.com/search/docs/appearance/structured-data/product (checked 2026-12-14)\nAC-SEO-1: Canonical URL present.\n');
  assert.strictEqual(wf.validateArtifact('seo-spec', goodSeo).ok, true);

  const badSeo = numberedDoc(14, 'Source: https://example.com\nAC-SEO-1: Canonical.\nWe guarantee #1 ranking on Google.\n');
  assert.strictEqual(wf.validateArtifact('seo-spec', badSeo).ok, false);

  const negatedSeo = numberedDoc(14, 'Source: https://example.com\nAC-SEO-1: Canonical.\n- R-8 No ranking promises. Nothing here guarantees ranking, traffic or rich results.\n');
  assert.strictEqual(wf.validateArtifact('seo-spec', negatedSeo).ok, true);
  const cannotSeo = numberedDoc(14, 'Source: https://example.com\nAC-SEO-1: Canonical.\nWe cannot guarantee first page placement.\n');
  assert.strictEqual(wf.validateArtifact('seo-spec', cannotSeo).ok, true);
  const contrastSeo = numberedDoc(14, 'Source: https://example.com\nAC-SEO-1: Canonical.\nWe do not promise anything, but we guarantee ranking.\n');
  assert.strictEqual(wf.validateArtifact('seo-spec', contrastSeo).ok, false);

  assert.strictEqual(wf.validateArtifact('seo-spec', 'SEO: NOT_APPLICABLE - internal authenticated admin dashboard.').ok, true);
  assert.strictEqual(wf.validateArtifact('seo-spec', 'SEO: NOT_APPLICABLE').ok, false);
});

test('cross-specialist consistency detects route mismatches, missing citations, and duplicate ACs', () => {
  const research = numberedDoc(12, 'Source: https://schema.org/Product\n');
  const uiux = numberedDoc(14, 'Routes: /products, /products/:slug\nAC-UX-1: Product list renders.\n');
  const seo = numberedDoc(14, 'Routes: /products, /products/:slug\nSource: https://developers.google.com/search/docs\nAC-SEO-1: Product JSON-LD matches visible data.\n');
  const contract = numberedDoc(15, 'Cites docs/research-report.md, docs/ui-ux-spec.md, docs/seo-spec.md.\n');

  const okRes = wf.checkSpecialistConsistency({ contract, research, uiux, seo });
  assert.strictEqual(okRes.ok, true, okRes.contradictions.join('; '));

  const mismatchedSeo = numberedDoc(14, 'Routes: /products, /catalog-legacy\nSource: https://developers.google.com/search/docs\nAC-SEO-1: Canonical.\n');
  const badRoutes = wf.checkSpecialistConsistency({ contract, research, uiux, seo: mismatchedSeo });
  assert.strictEqual(badRoutes.ok, false);
  assert.match(badRoutes.contradictions.join(' '), /\/catalog-legacy/);

  const dupAcSeo = numberedDoc(14, 'Routes: /products\nSource: https://developers.google.com/search/docs\nAC-UX-1: Duplicate ID.\nAC-SEO-1: Canonical.\n');
  const dupRes = wf.checkSpecialistConsistency({ contract, research, uiux, seo: dupAcSeo });
  assert.strictEqual(dupRes.ok, false);
  assert.match(dupRes.contradictions.join(' '), /Duplicate acceptance criterion ID AC-UX-1/);
});

test('approval binds to contract revision and invalidates when sections 1-14 change', () => {
  const bodyV1 = numberedDoc(14, '## 15. Risks\nNone.\n');
  const rev1 = wf.computeContractRevision(bodyV1);
  const c1 = makeContract(bodyV1, [
    'Phase: PHASE_2',
    `Contract revision: ${rev1}`,
    `Approval: approved (${rev1}, turn 2)`,
    'Agents: pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
  ].join('\n'));
  const s1 = wf.parseWorkflowState(c1);
  assert.strictEqual(s1.approvalValidForCurrentRevision, true);

  // Updating only Workflow State does NOT invalidate approval.
  const c1StateUpdated = makeContract(bodyV1, [
    'Phase: PHASE_2',
    `Contract revision: ${rev1}`,
    `Approval: approved (${rev1}, turn 2)`,
    'Agents: pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
    'Agents: backend-engineer | be-1 | t2 | t3 | COMPLETED | native',
  ].join('\n'));
  assert.strictEqual(wf.parseWorkflowState(c1StateUpdated).approvalValidForCurrentRevision, true);

  // Changing contract body invalidates approval and blocks Phase 2 on resume.
  const bodyV2 = bodyV1 + '\nChanged API response field.\n';
  const c2 = makeContract(bodyV2, [
    'Phase: PHASE_2',
    `Contract revision: ${rev1}`,
    `Approval: approved (${rev1}, turn 2)`,
    'Agents: pm-architect | pm-1 | t0 | t1 | COMPLETED | native',
  ].join('\n'));
  const s2 = wf.parseWorkflowState(c2);
  assert.strictEqual(s2.approvalValidForCurrentRevision, false);
  assert.strictEqual(s2.revisionMismatch, true);

  const dir = writeWs({ 'docs/task-contract.md': c2 });
  const resume = wf.computeResumeAction(dir);
  assert.strictEqual(resume.action, 'INVALIDATE_APPROVAL_RECHECK');
});

test('resume handles all nine workflow recovery checkpoints without duplicating completed work', () => {
  const body = numberedDoc(14, '## 15. Risks\nNone.\n');
  const rev = wf.computeContractRevision(body);
  const goodResearch = numberedDoc(12, 'Source: https://example.com\n');
  const goodUi = numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n');
  const goodSeo = numberedDoc(14, 'Routes: /products\nSource: https://example.com\nAC-SEO-1: Ok.\n');

  // 1. After PM pass 1 -> Researcher
  let dir = writeWs({
    'docs/task-contract.md': makeContract(body, `Phase: PHASE_1\nContract revision: ${rev}\nApproval: pending\nAgents: pm-architect | p1 | t0 | t1 | COMPLETED | native`),
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'RUN_RESEARCHER');

  // 2. After Researcher -> UI/UX
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1', `Contract revision: ${rev}`, 'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
    ].join('\n')),
    'docs/research-report.md': goodResearch,
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'RUN_UI_UX');

  // 3. After UI/UX -> SEO
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1', `Contract revision: ${rev}`, 'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
      'Agents: ui-ux-designer | u1 | t2 | t3 | COMPLETED | native',
    ].join('\n')),
    'docs/research-report.md': goodResearch,
    'docs/ui-ux-spec.md': goodUi,
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'RUN_SEO');

  // 4. After SEO -> PM Pass 2
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1', `Contract revision: ${rev}`, 'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
      'Agents: ui-ux-designer | u1 | t2 | t3 | COMPLETED | native',
      'Agents: seo-specialist | s1 | t3 | t4 | COMPLETED | native',
    ].join('\n')),
    'docs/research-report.md': goodResearch,
    'docs/ui-ux-spec.md': goodUi,
    'docs/seo-spec.md': goodSeo,
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'RUN_PM_PASS_2');

  // Missing artifact when marked COMPLETED -> BLOCKED
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1', `Contract revision: ${rev}`, 'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'BLOCKED_MISSING_ARTIFACT');

  // 5. After approval -> Phase 2 workers
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'RUN_PHASE_2_WORKERS');

  // 6. During Backend execution (INTERRUPTED) -> asks user, never auto-re-spawns
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: backend-engineer | b1 | t4 | - | INTERRUPTED | native',
    ].join('\n')),
  });
  let res = wf.computeResumeAction(dir);
  assert.strictEqual(res.action, 'BLOCKED_ASK_USER_WORKER_RESUME');
  assert.strictEqual(res.agent, 'backend-engineer');

  // 7. During Frontend execution (IN_PROGRESS) -> asks user
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: backend-engineer | b1 | t4 | t5 | COMPLETED | native',
      'Agents: frontend-engineer | f1 | t5 | - | IN_PROGRESS | native',
    ].join('\n')),
  });
  res = wf.computeResumeAction(dir);
  assert.strictEqual(res.action, 'BLOCKED_ASK_USER_WORKER_RESUME');
  assert.strictEqual(res.agent, 'frontend-engineer');

  // 8. After Critical/High reviewer finding -> blocks QA
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_3', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: spec-compliance-reviewer | sr1 | t6 | t7 | COMPLETED | native',
      'Agents: quality-unslop-reviewer | qr1 | t6 | t7 | COMPLETED | native',
      'Review findings: F-1 | High | backend-engineer | open',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'BLOCKED_REMEDIATION_REQUIRED');

  // 9. After QA failure -> blocks DONE
  dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_4', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: qa-engineer | q1 | t8 | t9 | FAILED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'BLOCKED_FAILED_AGENT');
});

test('parseWorkflowState handles real-world bulleted agent rows and pipe-separated artifacts', () => {
  const body = numberedDoc(14, '## 15. Risks\nNone.\n');
  const rev = wf.computeContractRevision(body);
  const c = makeContract(body, [
    'Phase: PHASE_1',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents:',
    '- ship-feature:pm-architect (pass 1) | a1 | t0 | t1 | COMPLETED | native',
    '- researcher | pending | - | - | NOT_STARTED | native',
    'Artifacts: research-report | NOT_STARTED | NEEDED: external docs',
    'Artifacts: ui-ux-spec | NOT_STARTED | NEEDED: public UI',
  ].join('\n'));
  const st = wf.parseWorkflowState(c);
  assert.strictEqual(st.agents.length, 2);
  assert.strictEqual(st.agents[0].name, 'pm-architect');
  assert.strictEqual(st.agents[0].status, 'COMPLETED');
  assert.strictEqual(st.artifacts['research-report'].status, 'NOT_STARTED');
  assert.strictEqual(st.artifacts['ui-ux-spec'].status, 'NOT_STARTED');
  const dir = writeWs({ 'docs/task-contract.md': c });
  assert.strictEqual(wf.computeResumeAction(dir).action, 'RUN_RESEARCHER');
});
