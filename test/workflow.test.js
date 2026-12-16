const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');
const WF_SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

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

const RESEARCH_SOURCE = '- Node.js API documentation — https://nodejs.org/docs/latest/api/ (official, checked 2026-12-14). Relevant because the feature uses this API.\n';
const SEO_SOURCE = '- Google Search Central structured data documentation — https://developers.google.com/search/docs/appearance/structured-data/product (official, checked 2026-12-14). Supports the product structured-data requirements.\n';

test('validateArtifact validates specialist formats, NOT_APPLICABLE rules, and rejects invalid outputs', () => {
  const goodResearch = numberedDoc(12, RESEARCH_SOURCE);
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

  const goodSeo = numberedDoc(14, `Routes: /products, /products/:slug\n${SEO_SOURCE}AC-SEO-1: Canonical URL present.\n`);
  assert.strictEqual(wf.validateArtifact('seo-spec', goodSeo).ok, true);

  const badSeo = numberedDoc(14, `${SEO_SOURCE}AC-SEO-1: Canonical.\nWe guarantee #1 ranking on Google.\n`);
  assert.strictEqual(wf.validateArtifact('seo-spec', badSeo).ok, false);

  const negatedSeo = numberedDoc(14, `${SEO_SOURCE}AC-SEO-1: Canonical.\n- R-8 No ranking promises. Nothing here guarantees ranking, traffic or rich results.\n`);
  assert.strictEqual(wf.validateArtifact('seo-spec', negatedSeo).ok, true);
  const cannotSeo = numberedDoc(14, `${SEO_SOURCE}AC-SEO-1: Canonical.\nWe cannot guarantee first page placement.\n`);
  assert.strictEqual(wf.validateArtifact('seo-spec', cannotSeo).ok, true);
  const contrastSeo = numberedDoc(14, `${SEO_SOURCE}AC-SEO-1: Canonical.\nWe do not promise anything, but we guarantee ranking.\n`);
  assert.strictEqual(wf.validateArtifact('seo-spec', contrastSeo).ok, false);

  assert.strictEqual(wf.validateArtifact('seo-spec', 'SEO: NOT_APPLICABLE - internal authenticated admin dashboard.').ok, true);
  assert.strictEqual(wf.validateArtifact('seo-spec', 'SEO: NOT_APPLICABLE').ok, false);
});

test('cross-specialist consistency detects route mismatches, missing citations, and duplicate ACs', () => {
  const research = numberedDoc(12, '- Schema.org Product type documentation — https://schema.org/Product (standard, checked 2026-12-14). Supports the product structured-data decision.\n');
  const uiux = numberedDoc(14, 'Routes: /products, /products/:slug\nAC-UX-1: Product list renders.\n');
  const seo = numberedDoc(14, `Routes: /products, /products/:slug\n${SEO_SOURCE}AC-SEO-1: Product JSON-LD matches visible data.\n`);
  const contract = numberedDoc(15, 'Cites docs/research-report.md, docs/ui-ux-spec.md, docs/seo-spec.md.\n');

  const okRes = wf.checkSpecialistConsistency({ contract, research, uiux, seo });
  assert.strictEqual(okRes.ok, true, okRes.contradictions.join('; '));

  const mismatchedSeo = numberedDoc(14, `${SEO_SOURCE}Routes: /catalog-legacy\nAC-SEO-1: Canonical.\n`);
  const badRoutes = wf.checkSpecialistConsistency({ contract, research, uiux, seo: mismatchedSeo });
  assert.strictEqual(badRoutes.ok, false);
  assert.match(badRoutes.contradictions.join(' '), /\/catalog-legacy/);

  const dupAcSeo = numberedDoc(14, `${SEO_SOURCE}Routes: /products\nAC-UX-1: Duplicate ID.\nAC-SEO-1: Canonical.\n`);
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
  const goodResearch = numberedDoc(12, RESEARCH_SOURCE);
  const goodUi = numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n');
  const goodSeo = numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`);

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

function completeDoneWorkspace() {
  const body = numberedDoc(15, 'See docs/research-report.md, docs/ui-ux-spec.md, and docs/seo-spec.md.\n');
  const rev = wf.computeContractRevision(body);
  const lines = [
    'Phase: DONE',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 3)`,
    'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
    'Agents: ui-ux-designer | u1 | t2 | t3 | COMPLETED | native',
    'Agents: seo-specialist | s1 | t3 | t4 | COMPLETED | native',
    'Agents: pm-architect-pass-2 | p2 | t4 | t5 | COMPLETED | native',
    'Agents: backend-engineer | b1 | t5 | t6 | COMPLETED | native',
    'Agents: frontend-engineer | f1 | t5 | t6 | COMPLETED | native',
    'Agents: spec-compliance-reviewer | sr1 | t6 | t7 | COMPLETED | native',
    'Agents: quality-unslop-reviewer | qr1 | t6 | t7 | COMPLETED | native',
    'Agents: qa-engineer | q1 | t8 | t9 | COMPLETED | native',
  ];
  return {
    body,
    rev,
    dir: writeWs({
      'docs/task-contract.md': makeContract(body, lines.join('\n')),
      'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
      'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
      'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
    }),
    lines,
  };
}

test('DONE is reported only when the terminal state is fully valid', () => {
  const good = completeDoneWorkspace();
  const done = wf.computeResumeAction(good.dir);
  assert.strictEqual(done.action, 'REPORT_DONE', done.reason);

  const mutated = (mutate) => {
    const lines = [...good.lines];
    mutate(lines);
    return writeWs({
      'docs/task-contract.md': makeContract(good.body, lines.join('\n')),
      'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
      'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
      'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
    });
  };

  let stale = wf.computeResumeAction(mutated((lines) => {
    lines[9] = 'Agents: backend-engineer | b1 | t5 | t6 | FAILED | native';
  }));
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');
  assert.match(stale.reason, /backend-engineer is FAILED/);

  stale = wf.computeResumeAction(mutated((lines) => {
    lines[9] = 'Agents: backend-engineer | b1 | t5 | t6 | IN_PROGRESS | native';
  }));
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');

  stale = wf.computeResumeAction(mutated((lines) => {
    lines[2] = 'Approval: approved (turn 3)';
  }));
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');
  assert.match(stale.reason, /Approval is not valid|no valid Contract revision|bound/);

  stale = wf.computeResumeAction(mutated((lines) => {
    lines.splice(12, 1);
  }));
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');
  assert.match(stale.reason, /qa-engineer is not recorded/);

  stale = wf.computeResumeAction(writeWs({
    'docs/task-contract.md': makeContract(good.body, good.lines.join('\n')),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  }));
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');
  assert.match(stale.reason, /research-report\.md is missing/);

  const openHigh = mutated((lines) => {
    lines.push('Review findings: F-1 | High | backend-engineer | open');
  });
  stale = wf.computeResumeAction(openHigh);
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');
  assert.match(stale.reason, /unresolved Critical\/High/);

  const driftedBody = good.body + '\nChanged after DONE.\n';
  const drifted = writeWs({
    'docs/task-contract.md': makeContract(driftedBody, good.lines.join('\n')),
    'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  stale = wf.computeResumeAction(drifted);
  assert.strictEqual(stale.action, 'BLOCKED_STALE_DONE');
  assert.match(stale.reason, /does not match computed/);
});

test('DONE accepts NOT_APPLICABLE workers and specialists with recorded reasons', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);
  const dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: DONE',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 3)`,
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Agents: researcher | r1 | - | - | NOT_APPLICABLE | native',
      'Agents: ui-ux-designer | u1 | - | - | NOT_APPLICABLE | native',
      'Agents: seo-specialist | s1 | - | - | NOT_APPLICABLE | native',
      'Agents: pm-architect-pass-2 | p2 | - | - | NOT_APPLICABLE | native',
      'Agents: backend-engineer | b1 | t5 | t6 | COMPLETED | native',
      'Agents: frontend-engineer | f1 | - | - | NOT_APPLICABLE | native',
      'Agents: spec-compliance-reviewer | sr1 | t6 | t7 | COMPLETED | native',
      'Agents: quality-unslop-reviewer | qr1 | t6 | t7 | COMPLETED | native',
      'Agents: qa-engineer | q1 | t8 | t9 | COMPLETED | native',
    ].join('\n')),
  });
  const res = wf.computeResumeAction(dir);
  assert.strictEqual(res.action, 'REPORT_DONE', res.reason);
});

test('resume fails closed on BLOCKED and unknown agent statuses in every phase', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);
  const base = (rows, phase = 'PHASE_2') => writeWs({
    'docs/task-contract.md': makeContract(body, [
      `Phase: ${phase}`,
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 3)`,
      ...rows,
    ].join('\n')),
  });

  let res = wf.computeResumeAction(base(['Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native', 'Agents: backend-engineer | b1 | t1 | - | BLOCKED | native']));
  assert.strictEqual(res.action, 'BLOCKED_AGENT_STATUS');
  assert.strictEqual(res.agent, 'backend-engineer');

  res = wf.computeResumeAction(base(['Agents: pm-architect | p1 | t0 | t1 | PAUSED | native']));
  assert.strictEqual(res.action, 'BLOCKED_UNKNOWN_AGENT_STATUS');
  assert.strictEqual(res.status, 'PAUSED');

  res = wf.computeResumeAction(base(['Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native'], 'DONE'));
  assert.strictEqual(res.action, 'BLOCKED_STALE_DONE');
});

test('approval without a revision token is never treated as valid', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);
  const dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Approval: approved (turn 3)',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    ].join('\n')),
  });
  const res = wf.computeResumeAction(dir);
  assert.strictEqual(res.action, 'INVALIDATE_APPROVAL_RECHECK');
  assert.match(res.reason, /missing/);

  const dir2 = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      `Contract revision: ${rev}`,
      'Approval: approved (turn 3)',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(dir2).action, 'INVALIDATE_APPROVAL_RECHECK');
});

test('reviews and QA cannot be skipped with NOT_APPLICABLE', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);
  const phase3 = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_3', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: spec-compliance-reviewer | sr1 | - | - | NOT_APPLICABLE | native',
      'Agents: quality-unslop-reviewer | qr1 | t6 | t7 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(phase3).action, 'BLOCKED_AGENT_STATUS');

  const phase4 = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_4', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 3)`,
      'Agents: qa-engineer | q1 | - | - | NOT_APPLICABLE | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(phase4).action, 'BLOCKED_AGENT_STATUS');
});

test('Phase 1 gate revalidates the contract, revision, and specialist consistency', () => {
  const body = numberedDoc(15, 'See docs/research-report.md, docs/ui-ux-spec.md, and docs/seo-spec.md.\n');
  const rev = wf.computeContractRevision(body);
  const rows = (extra = []) => [
    'Phase: PHASE_1',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
    'Agents: ui-ux-designer | u1 | t2 | t3 | COMPLETED | native',
    'Agents: seo-specialist | s1 | t3 | t4 | COMPLETED | native',
    'Agents: pm-architect-pass-2 | p2 | t4 | t5 | COMPLETED | native',
    ...extra,
  ];

  const invalidContract = writeWs({
    'docs/task-contract.md': makeContract(numberedDoc(14), rows().join('\n')),
    'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  assert.strictEqual(wf.computeResumeAction(invalidContract).action, 'BLOCKED_INVALID_ARTIFACT');

  const staleRevision = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Contract revision: rev-000000000000',
      'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
      'Agents: ui-ux-designer | u1 | t2 | t3 | COMPLETED | native',
      'Agents: seo-specialist | s1 | t3 | t4 | COMPLETED | native',
      'Agents: pm-architect-pass-2 | p2 | t4 | t5 | COMPLETED | native',
    ].join('\n')),
    'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  assert.strictEqual(wf.computeResumeAction(staleRevision).action, 'BLOCKED_CONTRACT_REVISION');

  const inconsistent = writeWs({
    'docs/task-contract.md': makeContract(body, rows().join('\n')),
    'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /catalog-legacy\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  assert.strictEqual(wf.computeResumeAction(inconsistent).action, 'BLOCKED_INCONSISTENT_ARTIFACTS');

  const ready = writeWs({
    'docs/task-contract.md': makeContract(body, rows().join('\n')),
    'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  assert.strictEqual(wf.computeResumeAction(ready).action, 'ENTER_APPROVAL_GATE');
});

test('AWAITING_APPROVAL revalidates artifacts and the revision before waiting', () => {
  const body = numberedDoc(15, 'See docs/research-report.md, docs/ui-ux-spec.md, and docs/seo-spec.md.\n');
  const rev = wf.computeContractRevision(body);
  const rows = [
    'Phase: AWAITING_APPROVAL',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    'Agents: researcher | r1 | t1 | t2 | COMPLETED | native',
    'Agents: ui-ux-designer | u1 | t2 | t3 | COMPLETED | native',
    'Agents: seo-specialist | s1 | t3 | t4 | COMPLETED | native',
    'Agents: pm-architect-pass-2 | p2 | t4 | t5 | COMPLETED | native',
  ];
  const missing = writeWs({
    'docs/task-contract.md': makeContract(body, rows.join('\n')),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  assert.strictEqual(wf.computeResumeAction(missing).action, 'BLOCKED_MISSING_ARTIFACT');

  const ready = writeWs({
    'docs/task-contract.md': makeContract(body, rows.join('\n')),
    'docs/research-report.md': numberedDoc(12, RESEARCH_SOURCE),
    'docs/ui-ux-spec.md': numberedDoc(14, 'Routes: /products\nAC-UX-1: Ok.\n'),
    'docs/seo-spec.md': numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Ok.\n`),
  });
  assert.strictEqual(wf.computeResumeAction(ready).action, 'WAIT_FOR_HUMAN_APPROVAL');
});

test('numbered sections require real headings, unique numbers, and ascending order', () => {
  const plainList = Array.from({ length: 12 }, (_, i) => `${i + 1}. Research objective and scope\nBody.\n`).join('\n') + '\nNOT RUN (no network access).\n';
  const plainRes = wf.validateArtifact('research-report', plainList);
  assert.strictEqual(plainRes.ok, false);
  assert.match(plainRes.errors.join(' '), /missing required header 1/);

  const boldHeadings = Array.from({ length: 12 }, (_, i) => `**${i + 1}. Section ${i + 1}**\nBody.\n`).join('\n') + '\nNOT RUN (no network access).\n';
  assert.strictEqual(wf.validateArtifact('research-report', boldHeadings).ok, true);

  const duplicate = numberedDoc(11, '## 11. Section 11\nBody.\n') + '\nNOT RUN (no network access).\n';
  const dupRes = wf.validateArtifact('research-report', duplicate);
  assert.strictEqual(dupRes.ok, false);
  assert.match(dupRes.errors.join(' '), /duplicate header 11/);

  const outOfOrder = '## 2. Two\nBody.\n## 1. One\nBody.\n' + Array.from({ length: 10 }, (_, i) => `## ${i + 3}. Section ${i + 3}\nBody.\n`).join('\n') + '\nNOT RUN (no network access).\n';
  const orderRes = wf.validateArtifact('research-report', outOfOrder);
  assert.strictEqual(orderRes.ok, false);
  assert.match(orderRes.errors.join(' '), /appears after header 2/);
});

test('acceptance criterion IDs are validated, deduplicated, and cross-checked in the contract', () => {
  const badId = numberedDoc(14, 'Routes: /products\nAC_UX_1: Invalid separator.\n');
  const badRes = wf.validateArtifact('ui-ux-spec', badId);
  assert.strictEqual(badRes.ok, false);
  assert.ok(badRes.invalidAcIds.some((entry) => entry.id === 'AC_UX_1'));

  const wrongPrefix = numberedDoc(14, 'Routes: /products\nAC-SEO-1: Wrong prefix in UI spec.\n');
  const prefixRes = wf.validateArtifact('ui-ux-spec', wrongPrefix);
  assert.strictEqual(prefixRes.ok, false);
  assert.match(prefixRes.errors.join(' '), /must define AC-UX-n ids/);

  const duplicate = numberedDoc(14, 'Routes: /products\nAC-UX-1: First.\nAC-UX-1: Duplicate definition.\nAC-UX-2: Reference to AC-UX-1 is fine.\n');
  const dupRes = wf.validateArtifact('ui-ux-spec', duplicate);
  assert.strictEqual(dupRes.ok, false);
  assert.deepStrictEqual(dupRes.duplicateAcIds.map((entry) => entry.id), ['AC-UX-1']);

  const contract = numberedDoc(15, 'Implements AC-UX-9 and AC-SEO-9.\n');
  const check = wf.checkSpecialistConsistency({
    contract,
    uiux: numberedDoc(14, 'Routes: /products\nAC-UX-1: Only one.\n'),
    seo: numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Only one.\n`),
  });
  assert.strictEqual(check.ok, false);
  assert.match(check.contradictions.join(' '), /AC-UX-9/);
  assert.match(check.contradictions.join(' '), /AC-SEO-9/);
});

test('source evidence requires a title, type, date, and NOT RUN reasons', () => {
  const bareUrl = numberedDoc(12, 'Source: https://example.com/page\n');
  const bareRes = wf.validateArtifact('research-report', bareUrl);
  assert.strictEqual(bareRes.ok, false);
  assert.match(bareRes.errors.join(' '), /has no source title/);
  assert.match(bareRes.errors.join(' '), /has no source type/);

  const titleOnly = numberedDoc(12, '- Node.js API https://nodejs.org/docs/latest/api/\n');
  const titleRes = wf.validateArtifact('research-report', titleOnly);
  assert.strictEqual(titleRes.ok, false);
  assert.match(titleRes.errors.join(' '), /has no source type/);
  assert.match(titleRes.warnings.join(' '), /has no publication or access date/);

  const typed = numberedDoc(12, '- Node.js API https://nodejs.org/docs/latest/api/ (official)\nRelevant to section 9.\n');
  const typedRes = wf.validateArtifact('research-report', typed);
  assert.strictEqual(typedRes.ok, true);
  assert.match(typedRes.warnings.join(' '), /has no publication or access date/);

  const undated = numberedDoc(12, '- Node.js API https://nodejs.org/docs/latest/api/ (official, undated)\nRelevant to section 9.\n');
  assert.strictEqual(wf.validateArtifact('research-report', undated).ok, true);

  const notRunNoReason = numberedDoc(12, 'External checks: NOT RUN\n');
  assert.strictEqual(wf.validateArtifact('research-report', notRunNoReason).ok, false);

  const noEvidence = numberedDoc(12, 'We looked around.\n');
  assert.strictEqual(wf.validateArtifact('research-report', noEvidence).ok, false);
});

test('SEO promises and metrics reject unqualified ranking or demand claims', () => {
  const seo = (extra) => numberedDoc(14, `Routes: /products\n${SEO_SOURCE}AC-SEO-1: Canonical.\n${extra}\n`);

  assert.strictEqual(wf.validateArtifact('seo-spec', seo('We will rank first for all product searches.')).ok, false);
  assert.strictEqual(wf.validateArtifact('seo-spec', seo('We promise top 3 placements.')).ok, false);
  assert.strictEqual(wf.validateArtifact('seo-spec', seo('We aim to reach page one; this is a hypothesis.')).ok, true);
  assert.strictEqual(wf.validateArtifact('seo-spec', seo('We guarantee first-class support and fast responses.')).ok, true);
  assert.strictEqual(wf.validateArtifact('seo-spec', seo('search volume: 12,000 per month')).ok, false);
  assert.strictEqual(wf.validateArtifact('seo-spec', seo('search volume: 12,000 per month (estimate, not measured)')).ok, true);
  assert.strictEqual(wf.validateArtifact('seo-spec', seo('monthly traffic: 500 (estimated)')).ok, true);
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

test('parseInvocation and CLI mode subcommand parse modes, prompts, and PRDs deterministically', () => {
  const def = wf.parseInvocation('Add health endpoint');
  assert.strictEqual(def.ok, true);
  assert.strictEqual(def.mode, 'standard');
  assert.strictEqual(def.modeSource, 'default');
  assert.strictEqual(def.featurePrompt, 'Add health endpoint');
  assert.strictEqual(def.prdPath, null);

  const lean = wf.parseInvocation('--mode lean Fix validation bug @docs/prd/bug.md');
  assert.strictEqual(lean.ok, true);
  assert.strictEqual(lean.mode, 'lean');
  assert.strictEqual(lean.modeSource, 'explicit');
  assert.strictEqual(lean.featurePrompt, 'Fix validation bug');
  assert.strictEqual(lean.prdPath, 'docs/prd/bug.md');

  const eqFull = wf.parseInvocation('--mode=full @docs/prd/payments.md');
  assert.strictEqual(eqFull.ok, true);
  assert.strictEqual(eqFull.mode, 'full');
  assert.strictEqual(eqFull.featurePrompt, '');
  assert.strictEqual(eqFull.prdPath, 'docs/prd/payments.md');

  assert.strictEqual(wf.parseInvocation('--mode turbo Add thing').ok, false);
  assert.strictEqual(wf.parseInvocation('--mode lean --mode full Add thing').ok, false);
  assert.strictEqual(wf.parseInvocation('--mode').ok, false);
  assert.strictEqual(wf.parseInvocation('@a.md @b.md').ok, false);
  assert.strictEqual(wf.parseInvocation('').ok, false);

  const cliOk = spawnSync(process.execPath, [WF_SCRIPT, 'mode', '--', '--mode', 'lean', 'Add', 'feature'], { encoding: 'utf8' });
  assert.strictEqual(cliOk.status, 0);
  const parsed = JSON.parse(cliOk.stdout);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.mode, 'lean');
  assert.strictEqual(parsed.featurePrompt, 'Add feature');

  const cliBad = spawnSync(process.execPath, [WF_SCRIPT, 'mode', '--', '--mode', 'invalid', 'Add'], { encoding: 'utf8' });
  assert.strictEqual(cliBad.status, 1);
  assert.strictEqual(JSON.parse(cliBad.stdout).ok, false);
});

test('execution mode and routing plan enforce mandatory agents, reasons, and fail-closed resume', () => {
  const body = numberedDoc(14, '## 15. Risks\nNone.\n');
  const rev = wf.computeContractRevision(body);

  // Unknown mode fails closed
  const badModeDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: fast',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(badModeDir).action, 'BLOCKED_UNKNOWN_MODE');

  // Mandatory agent marked NOT_APPLICABLE in Routing -> BLOCKED_ROUTING_CONFLICT
  const badMandatoryDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: lean',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Routing:',
      '- pm-architect | REQUIRED | always',
      '- researcher | NOT_APPLICABLE | no external facts',
      '- ui-ux-designer | NOT_APPLICABLE | api only',
      '- seo-specialist | NOT_APPLICABLE | api only',
      '- backend-engineer | REQUIRED | api endpoint',
      '- frontend-engineer | NOT_APPLICABLE | api only',
      '- spec-compliance-reviewer | REQUIRED | always',
      '- quality-unslop-reviewer | REQUIRED | always',
      '- qa-engineer | NOT_APPLICABLE | trying to skip QA',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(badMandatoryDir).action, 'BLOCKED_ROUTING_CONFLICT');

  // Valid routing where researcher is NOT_APPLICABLE but not yet recorded in Agents -> RECORD_NOT_APPLICABLE
  const routingLines = [
    'Routing:',
    '- pm-architect | REQUIRED | always',
    '- researcher | NOT_APPLICABLE | no external facts',
    '- ui-ux-designer | NOT_APPLICABLE | api only',
    '- seo-specialist | NOT_APPLICABLE | api only',
    '- backend-engineer | REQUIRED | api endpoint',
    '- frontend-engineer | NOT_APPLICABLE | api only',
    '- spec-compliance-reviewer | REQUIRED | always',
    '- quality-unslop-reviewer | REQUIRED | always',
    '- qa-engineer | REQUIRED | always',
  ];
  const needRecordDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: lean',
      `Contract revision: ${rev}`,
      'Approval: pending',
      ...routingLines,
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
    ].join('\n')),
  });
  const rec = wf.computeResumeAction(needRecordDir);
  assert.strictEqual(rec.action, 'RECORD_NOT_APPLICABLE');
  assert.strictEqual(rec.agent, 'researcher');

  // Spawning an agent marked NOT_APPLICABLE in Routing -> BLOCKED_ROUTING_CONFLICT
  const conflictDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: lean',
      `Contract revision: ${rev}`,
      'Approval: pending',
      ...routingLines,
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(conflictDir).action, 'BLOCKED_ROUTING_CONFLICT');

  // In Phase 2, frontend-engineer routed NOT_APPLICABLE without agent row -> RECORD_NOT_APPLICABLE
  const phase2NeedRecord = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: lean',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      ...routingLines,
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | - | - | - | NOT_APPLICABLE | native',
      '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
      '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
      '- backend-engineer | be1 | t2 | t3 | COMPLETED | native',
    ].join('\n')),
  });
  const p2Rec = wf.computeResumeAction(phase2NeedRecord);
  assert.strictEqual(p2Rec.action, 'RECORD_NOT_APPLICABLE');
  assert.strictEqual(p2Rec.agent, 'frontend-engineer');
});

test('artifact sha256 staleness triggers RERUN_STALE_ARTIFACT in Phase 1 and BLOCKED_STALE_ARTIFACT after approval', () => {
  const body = numberedDoc(14, '## 15. Risks\nNone.\n');
  const rev = wf.computeContractRevision(body);
  const researchV1 = numberedDoc(12, RESEARCH_SOURCE);
  const researchV2 = researchV1 + '\nAdditional unverified note.\n';

  // Verify CLI hash subcommand matches validateArtifact sha256
  const hashDir = writeWs({ 'docs/research-report.md': researchV1 });
  const hashCli = spawnSync(process.execPath, [WF_SCRIPT, 'hash', path.join(hashDir, 'docs/research-report.md')], { encoding: 'utf8' });
  assert.strictEqual(hashCli.status, 0);
  const hashV1 = hashCli.stdout.trim();
  assert.strictEqual(hashV1, `sha256:${wf.validateArtifact('research-report', researchV1).sha256}`);

  // Phase 1 with multi-line Artifacts block and mutated file -> RERUN_STALE_ARTIFACT
  const p1StaleDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      'Artifacts:',
      `- research-report | COMPLETED | ${hashV1}`,
    ].join('\n')),
    'docs/research-report.md': researchV2,
  });
  const p1Res = wf.computeResumeAction(p1StaleDir);
  assert.strictEqual(p1Res.action, 'RERUN_STALE_ARTIFACT');
  assert.strictEqual(p1Res.agent, 'researcher');

  // Phase 2 with mutated specialist artifact -> BLOCKED_STALE_ARTIFACT
  const p2StaleDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      'Artifacts:',
      `- research-report | COMPLETED | ${hashV1}`,
    ].join('\n')),
    'docs/research-report.md': researchV2,
  });
  assert.strictEqual(wf.computeResumeAction(p2StaleDir).action, 'BLOCKED_STALE_ARTIFACT');
});

test('parseInvocation handles quoted feature prompts, spaces in PRD paths, and CLI argv arrays', () => {
  const quoted = wf.parseInvocation('--mode lean "Fix backend validation" @"docs/my prd/auth spec.md"');
  assert.strictEqual(quoted.ok, true);
  assert.strictEqual(quoted.mode, 'lean');
  assert.strictEqual(quoted.featurePrompt, 'Fix backend validation');
  assert.strictEqual(quoted.prdPath, 'docs/my prd/auth spec.md');

  const quotedAt = wf.parseInvocation('--mode=full "@docs/my prd/payment spec.md" "Add checkout"');
  assert.strictEqual(quotedAt.ok, true);
  assert.strictEqual(quotedAt.mode, 'full');
  assert.strictEqual(quotedAt.featurePrompt, 'Add checkout');
  assert.strictEqual(quotedAt.prdPath, 'docs/my prd/payment spec.md');

  const cliSpaces = spawnSync(
    process.execPath,
    [WF_SCRIPT, 'mode', '--', '--mode', 'standard', 'Implement profile page', '@docs/my prd/profile spec.md'],
    { encoding: 'utf8' },
  );
  assert.strictEqual(cliSpaces.status, 0);
  const parsed = JSON.parse(cliSpaces.stdout);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.mode, 'standard');
  assert.strictEqual(parsed.featurePrompt, 'Implement profile page');
  assert.strictEqual(parsed.prdPath, 'docs/my prd/profile spec.md');
});

test('artifact integrity fails closed on missing files, missing/malformed hashes, duplicates, and unknown entries across phases', () => {
  const body = numberedDoc(15, 'See docs/research-report.md.\n');
  const rev = wf.computeContractRevision(body);
  const research = numberedDoc(12, RESEARCH_SOURCE);
  const validHash = `sha256:${wf.validateArtifact('research-report', research).sha256}`;

  // 1. Missing artifact in Phase 2 fails closed with BLOCKED_MISSING_ARTIFACT
  const p2Missing = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
      '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
      'Artifacts:',
      `- research-report | COMPLETED | ${validHash}`,
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(p2Missing).action, 'BLOCKED_MISSING_ARTIFACT');

  // 2. Completed artifact without hash on modern contract -> BLOCKED_MISSING_ARTIFACT_HASH in Phase 1 and Phase 2
  const p1NoHash = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      'Artifacts:',
      '- research-report | COMPLETED',
    ].join('\n')),
    'docs/research-report.md': research,
  });
  assert.strictEqual(wf.computeResumeAction(p1NoHash).action, 'BLOCKED_MISSING_ARTIFACT_HASH');

  const p2NoHash = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      'Artifacts:',
      '- research-report | COMPLETED',
    ].join('\n')),
    'docs/research-report.md': research,
  });
  assert.strictEqual(wf.computeResumeAction(p2NoHash).action, 'BLOCKED_MISSING_ARTIFACT_HASH');

  // 3. Malformed hash -> BLOCKED_INVALID_ARTIFACT
  const badHash = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      'Artifacts:',
      '- research-report | COMPLETED | sha256:not-hex',
    ].join('\n')),
    'docs/research-report.md': research,
  });
  assert.strictEqual(wf.computeResumeAction(badHash).action, 'BLOCKED_INVALID_ARTIFACT');

  // 4. Duplicate artifact entries -> BLOCKED_INVALID_ARTIFACT (never silently overwrite)
  const dupArt = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      'Artifacts:',
      `- research-report | COMPLETED | ${validHash}`,
      `- research-report | COMPLETED | ${validHash}`,
    ].join('\n')),
    'docs/research-report.md': research,
  });
  const dupRes = wf.computeResumeAction(dupArt);
  assert.strictEqual(dupRes.action, 'BLOCKED_INVALID_ARTIFACT');
  assert.match(dupRes.reason, /duplicate artifact row/i);

  // 5. Unknown artifact name -> BLOCKED_INVALID_ARTIFACT
  const unknownArt = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      'Artifacts: mystery-doc | COMPLETED | sha256:abcdef123456',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(unknownArt).action, 'BLOCKED_INVALID_ARTIFACT');

  // 6. Unknown artifact status -> BLOCKED_INVALID_ARTIFACT
  const unknownStatus = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents: pm-architect | p1 | t0 | t1 | COMPLETED | native',
      `Artifacts: research-report | MAYBE_DONE | ${validHash}`,
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(unknownStatus).action, 'BLOCKED_INVALID_ARTIFACT');

  // 7. Valid artifact with matching hash is eligible for reuse (advances to gate)
  const validReuse = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_1',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- researcher | r1 | t1 | t2 | COMPLETED | native',
      '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
      '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
      '- pm-architect-pass-2 | p2 | t2 | t3 | COMPLETED | native',
      'Artifacts:',
      `- research-report | COMPLETED | ${validHash}`,
      '- ui-ux-spec | NOT_APPLICABLE | backend only',
      '- seo-spec | NOT_APPLICABLE | backend only',
    ].join('\n')),
    'docs/research-report.md': research,
  });
  assert.strictEqual(wf.computeResumeAction(validReuse).action, 'ENTER_APPROVAL_GATE');
});

test('two-way agent and artifact consistency matrix and duplicate agent protection fail closed', () => {
  const body = numberedDoc(15, 'See docs/research-report.md.\n');
  const rev = wf.computeContractRevision(body);
  const research = numberedDoc(12, RESEARCH_SOURCE);
  const validHash = `sha256:${wf.validateArtifact('research-report', research).sha256}`;

  const wsWith = (agentLine, artifactLine, { phase = 'PHASE_2', includeFile = true, fileContent = research } = {}) => {
    const files = {
      'docs/task-contract.md': makeContract(body, [
        `Phase: ${phase}`,
        'Mode: standard',
        `Contract revision: ${rev}`,
        phase === 'PHASE_1' ? 'Approval: pending' : `Approval: approved (${rev}, turn 2)`,
        'Agents:',
        '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
        ...(agentLine ? [agentLine] : []),
        ...(artifactLine ? ['Artifacts:', artifactLine] : []),
      ].join('\n')),
    };
    if (includeFile) files['docs/research-report.md'] = fileContent;
    return writeWs(files);
  };

  // COMPLETED agent + COMPLETED artifact with valid hash -> PASS (proceeds to Phase 2 workers)
  assert.strictEqual(
    wf.computeResumeAction(wsWith('- researcher | r1 | t1 | t2 | COMPLETED | native', `- research-report | COMPLETED | ${validHash}`)).action,
    'RUN_PHASE_2_WORKERS',
  );

  // COMPLETED agent + FAILED / BLOCKED / NOT_APPLICABLE artifact -> BLOCKED_INVALID_ARTIFACT
  for (const badArtStatus of ['FAILED', 'BLOCKED', 'NOT_APPLICABLE']) {
    const res = wf.computeResumeAction(
      wsWith('- researcher | r1 | t1 | t2 | COMPLETED | native', `- research-report | ${badArtStatus} | ${validHash}`),
    );
    assert.strictEqual(res.action, 'BLOCKED_INVALID_ARTIFACT', `COMPLETED agent + ${badArtStatus} artifact must block`);
  }

  // NOT_APPLICABLE agent + NOT_APPLICABLE artifact with reason -> PASS
  assert.strictEqual(
    wf.computeResumeAction(wsWith('- researcher | - | - | - | NOT_APPLICABLE | native', '- research-report | NOT_APPLICABLE | internal only', { includeFile: false })).action,
    'RUN_PHASE_2_WORKERS',
  );

  // NOT_APPLICABLE agent + NOT_APPLICABLE artifact WITHOUT reason -> BLOCKED_INVALID_ARTIFACT
  assert.strictEqual(
    wf.computeResumeAction(wsWith('- researcher | - | - | - | NOT_APPLICABLE | native', '- research-report | NOT_APPLICABLE', { includeFile: false })).action,
    'BLOCKED_INVALID_ARTIFACT',
  );

  // NOT_APPLICABLE agent + COMPLETED / FAILED artifact -> BLOCKED_INVALID_ARTIFACT
  for (const badArtStatus of ['COMPLETED', 'FAILED']) {
    const res = wf.computeResumeAction(
      wsWith('- researcher | - | - | - | NOT_APPLICABLE | native', `- research-report | ${badArtStatus} | ${validHash}`),
    );
    assert.strictEqual(res.action, 'BLOCKED_INVALID_ARTIFACT', `NOT_APPLICABLE agent + ${badArtStatus} artifact must block`);
  }

  // FAILED / BLOCKED agent + COMPLETED artifact -> blocked by resume AND flagged by inspectSpecialistArtifacts
  const failedDir = wsWith('- researcher | r1 | t1 | t2 | FAILED | native', `- research-report | COMPLETED | ${validHash}`);
  assert.strictEqual(wf.computeResumeAction(failedDir).action, 'BLOCKED_FAILED_AGENT');
  const failedState = wf.parseWorkflowState(fs.readFileSync(path.join(failedDir, 'docs/task-contract.md'), 'utf8'));
  assert.ok(wf.inspectSpecialistArtifacts(failedState, failedDir).some((i) => i.action === 'BLOCKED_INVALID_ARTIFACT'));

  const blockedDir = wsWith('- researcher | r1 | t1 | t2 | BLOCKED | native', `- research-report | COMPLETED | ${validHash}`);
  assert.strictEqual(wf.computeResumeAction(blockedDir).action, 'BLOCKED_AGENT_STATUS');
  const blockedState = wf.parseWorkflowState(fs.readFileSync(path.join(blockedDir, 'docs/task-contract.md'), 'utf8'));
  assert.ok(wf.inspectSpecialistArtifacts(blockedState, blockedDir).some((i) => i.action === 'BLOCKED_INVALID_ARTIFACT'));

  // Missing agent row + COMPLETED artifact -> BLOCKED_INVALID_ARTIFACT
  assert.strictEqual(
    wf.computeResumeAction(wsWith(null, `- research-report | COMPLETED | ${validHash}`)).action,
    'BLOCKED_INVALID_ARTIFACT',
  );

  // COMPLETED agent + missing artifact row on modern contract -> BLOCKED_MISSING_ARTIFACT
  assert.strictEqual(
    wf.computeResumeAction(wsWith('- researcher | r1 | t1 | t2 | COMPLETED | native', null)).action,
    'BLOCKED_MISSING_ARTIFACT',
  );

  // Matching hash on INVALID content still fails content validation (hash never bypasses content check)
  const invalidResearch = numberedDoc(12, 'No source URL and no NOT RUN disclosure.\n');
  const invalidResearchHash = `sha256:${wf.validateArtifact('research-report', invalidResearch).sha256}`;
  assert.strictEqual(
    wf.computeResumeAction(wsWith('- researcher | r1 | t1 | t2 | COMPLETED | native', `- research-report | COMPLETED | ${invalidResearchHash}`, { fileContent: invalidResearch })).action,
    'BLOCKED_INVALID_ARTIFACT',
  );

  // Duplicate agent rows fail closed in active phases
  const dupAgentDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | p1 | t0 | t1 | COMPLETED | native',
      '- backend-engineer | b1 | t1 | t2 | COMPLETED | native',
      '- backend-engineer | b2 | t2 | t3 | FAILED | native',
    ].join('\n')),
  });
  const dupAgentRes = wf.computeResumeAction(dupAgentDir);
  assert.strictEqual(dupAgentRes.action, 'BLOCKED_AGENT_STATUS');
  assert.match(dupAgentRes.reason, /duplicate agent row/i);
});

test('computeSchedule and CLI schedule enforce states, phase gates (1-5), and earliest-safe-start dependencies', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);

  // Phase 1 Wave 1: Researcher + UI/UX scheduled together as one parallel-eligible wave
  const p1Wave1 = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1',
    'Mode: standard',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const s1 = wf.computeSchedule(p1Wave1);
  assert.strictEqual(s1.decision, 'RUN');
  assert.strictEqual(s1.wave, '1_WAVE_1');
  assert.deepStrictEqual(s1.agents, ['researcher', 'ui-ux-designer']);
  assert.strictEqual(s1.parallelEligible, true);

  // IN_PROGRESS agent is never relaunched; independent ready agent CAN still launch alongside it
  const p1PartialRunning = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1',
    'Mode: standard',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | r-1 | 2026-12-15T10:01:05Z | - | IN_PROGRESS | native',
  ].join('\n')));
  const sPartial = wf.computeSchedule(p1PartialRunning);
  assert.strictEqual(sPartial.decision, 'RUN');
  assert.deepStrictEqual(sPartial.agents, ['ui-ux-designer']);
  assert.deepStrictEqual(sPartial.waitingFor, ['researcher']);

  // Earliest-safe-start: SEO launches as soon as UI/UX is COMPLETED even while unrelated Researcher is IN_PROGRESS
  const p1SeoEarly = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1',
    'Mode: standard',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | r-1 | 2026-12-15T10:01:05Z | - | IN_PROGRESS | native',
    '- ui-ux-designer | ux-1 | 2026-12-15T10:01:05Z | 2026-12-15T10:02:00Z | COMPLETED | native',
  ].join('\n')));
  const sSeoEarly = wf.computeSchedule(p1SeoEarly);
  assert.strictEqual(sSeoEarly.decision, 'RUN');
  assert.strictEqual(sSeoEarly.wave, '1_WAVE_2');
  assert.deepStrictEqual(sSeoEarly.agents, ['seo-specialist']);
  assert.deepStrictEqual(sSeoEarly.waitingFor, ['researcher']);

  // When SEO explicitly depends on Researcher, SEO waits while Researcher is IN_PROGRESS
  const p1SeoWaitsResearch = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1',
    'Mode: standard',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Routing:',
    '- pm-architect | REQUIRED | always',
    '- researcher | REQUIRED | external SEO standard check',
    '- ui-ux-designer | NOT_APPLICABLE | metadata only',
    '- seo-specialist | REQUIRED | public landing page; depends on researcher findings',
    '- backend-engineer | REQUIRED | metadata route',
    '- frontend-engineer | NOT_APPLICABLE | server rendered',
    '- spec-compliance-reviewer | REQUIRED | always',
    '- quality-unslop-reviewer | REQUIRED | always',
    '- qa-engineer | REQUIRED | always',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | r-1 | 2026-12-15T10:01:05Z | - | IN_PROGRESS | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
  ].join('\n')));
  const sSeoWait = wf.computeSchedule(p1SeoWaitsResearch);
  assert.strictEqual(sSeoWait.decision, 'WAIT');
  assert.deepStrictEqual(sSeoWait.agents, []);
  assert.deepStrictEqual(sSeoWait.waitingFor, ['researcher']);

  // Phase 1 skips PM pass 2 when all specialists are NOT_APPLICABLE -> WAIT_FOR_HUMAN_APPROVAL
  const p1NoSpec = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1',
    'Mode: lean',
    `Contract revision: ${rev}`,
    'Approval: pending',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
    '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
  ].join('\n')));
  const sGate = wf.computeSchedule(p1NoSpec);
  assert.strictEqual(sGate.decision, 'WAIT_FOR_HUMAN_APPROVAL');
  assert.strictEqual(sGate.wave, '1F_GATE');

  // FAILED, BLOCKED, INTERRUPTED, duplicate, and unknown statuses all fail closed (never auto-retried)
  for (const badStatus of ['FAILED', 'BLOCKED', 'INTERRUPTED', 'WEIRD_STATE']) {
    const badState = wf.parseWorkflowState(makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      `- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | ${badStatus} | native`,
    ].join('\n')));
    const res = wf.computeSchedule(badState);
    assert.strictEqual(res.decision, 'BLOCKED', `status ${badStatus} must block automatic scheduling`);
    assert.ok(res.blockedBy.length > 0, `status ${badStatus} must populate blockedBy`);
  }

  // Phase 2 gate: unapproved or stale approval blocks CLI schedule (exit 1)
  const p2UnapprovedDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const cliP2Unapproved = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', p2UnapprovedDir], { encoding: 'utf8' });
  assert.strictEqual(cliP2Unapproved.status, 1);
  assert.strictEqual(JSON.parse(cliP2Unapproved.stdout).decision, 'BLOCKED');

  // Phase 2 gate: missing required specialist artifact blocks CLI schedule
  const p2MissingArtDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- researcher | r-1 | 2026-12-15T10:01:05Z | 2026-12-15T10:02:00Z | COMPLETED | native',
      'Artifacts:',
      '- research-report | COMPLETED | sha256:abcdef123456',
    ].join('\n')),
  });
  const cliP2MissingArt = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', p2MissingArtDir], { encoding: 'utf8' });
  assert.strictEqual(cliP2MissingArt.status, 1);
  assert.strictEqual(JSON.parse(cliP2MissingArt.stdout).decision, 'BLOCKED');

  // Phase 2: Backend + Frontend parallel-eligible ONLY when API status: AGREED is complete
  const agreedApiBody = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) {
      return '## 7. API contract\nAPI status: AGREED\nInterface: HTTP\nMethod: POST\nRoute: /api/orders\nRequest DTO: CreateOrderRequest\nResponse DTO: OrderResponse\nValidation: quantity > 0\nErrors: 400 VALIDATION_ERROR, 401 UNAUTHORIZED\nAuthentication: Bearer token\nUnresolved decisions: none\n';
    }
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');
  const revAgreed = wf.computeContractRevision(agreedApiBody);
  const p2Both = wf.parseWorkflowState(makeContract(agreedApiBody, [
    'Phase: PHASE_2',
    'Mode: standard',
    `Contract revision: ${revAgreed}`,
    `Approval: approved (${revAgreed}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const sP2 = wf.computeSchedule(p2Both);
  assert.strictEqual(sP2.decision, 'RUN');
  assert.strictEqual(sP2.wave, '2_WORKERS');
  assert.deepStrictEqual(sP2.agents, ['backend-engineer', 'frontend-engineer']);
  assert.strictEqual(sP2.parallelEligible, true);

  // Phase 3 gate: blocked before workers complete
  const p3Early = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_3',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(p3Early).decision, 'BLOCKED');

  // Phase 3: Both reviewers scheduled as one independent parallel wave
  const p3Dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_3',
      'Mode: standard',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:03:00Z | COMPLETED | native',
      '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
    ].join('\n')),
  });
  const cliSched = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', p3Dir], { encoding: 'utf8' });
  assert.strictEqual(cliSched.status, 0);
  const sP3 = JSON.parse(cliSched.stdout);
  assert.strictEqual(sP3.decision, 'RUN');
  assert.strictEqual(sP3.wave, '3_REVIEWERS');
  assert.deepStrictEqual(sP3.agents, ['spec-compliance-reviewer', 'quality-unslop-reviewer']);
  assert.strictEqual(sP3.parallelEligible, true);

  // Phase 4 negative gates: blocked before both reviewers complete, blocked on open Critical/High, WAIT when QA IN_PROGRESS
  const p4NoReview = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_4',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(p4NoReview).decision, 'BLOCKED');

  const p4OpenFinding = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_4',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    'Review findings: F-1 | High | backend-engineer | open',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(p4OpenFinding).decision, 'BLOCKED');

  const p4Running = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_4',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    '- qa-engineer | qa-1 | 2026-12-15T10:06:00Z | - | IN_PROGRESS | native',
  ].join('\n')));
  const sP4Wait = wf.computeSchedule(p4Running);
  assert.strictEqual(sP4Wait.decision, 'WAIT');
  assert.deepStrictEqual(sP4Wait.agents, []);
  assert.deepStrictEqual(sP4Wait.waitingFor, ['qa-engineer']);

  // Phase 4 positive: launches qa-engineer when both reviewers completed and no open blocking findings
  const p4Ready = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_4',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
  ].join('\n')));
  const sP4Run = wf.computeSchedule(p4Ready);
  assert.strictEqual(sP4Run.decision, 'RUN');
  assert.strictEqual(sP4Run.wave, '4_QA');
  assert.deepStrictEqual(sP4Run.agents, ['qa-engineer']);

  // Phase 5 (DONE) gate: invalid terminal state (missing QA) blocks CLI schedule
  const doneNoQaDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: DONE',
      'Mode: lean',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const cliDoneBad = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', doneNoQaDir], { encoding: 'utf8' });
  assert.strictEqual(cliDoneBad.status, 1);
  assert.strictEqual(JSON.parse(cliDoneBad.stdout).decision, 'BLOCKED');
});

test('computeTiming and CLI timing enforce strict ISO-8601 timezones, permitted overlaps, union duration, and longestAgent', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);

  // Permitted overlapping parallel reviewers -> parallelVerified = true, activeUnionMs < sumAgentMs
  const parallelContract = makeContract(body, [
    'Phase: DONE',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | - | - | - | NOT_APPLICABLE | native',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:04:00Z | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:02:30Z | 2026-12-15T10:05:00Z | COMPLETED | native',
  ].join('\n'));
  const dir = writeWs({ 'docs/task-contract.md': parallelContract });
  const cliTime = spawnSync(process.execPath, [WF_SCRIPT, 'timing', path.join(dir, 'docs/task-contract.md')], { encoding: 'utf8' });
  assert.strictEqual(cliTime.status, 0);
  const timing = JSON.parse(cliTime.stdout);
  assert.strictEqual(timing.available, true);
  assert.strictEqual(timing.source, 'orchestrator-recorded-timestamps');
  assert.strictEqual(timing.agentsExecuted, 3, 'NOT_APPLICABLE is not counted as executed');
  assert.strictEqual(timing.wallClockMs, 300000);
  assert.strictEqual(timing.sumAgentMs, 330000);
  assert.strictEqual(timing.activeUnionMs, 240000);
  assert.strictEqual(timing.parallelVerified, true);
  assert.deepStrictEqual(timing.allowedParallelPairs, [['spec-compliance-reviewer', 'quality-unslop-reviewer']]);
  assert.deepStrictEqual(timing.unexpectedOverlaps, []);
  assert.strictEqual(timing.longestAgent.name, 'quality-unslop-reviewer');
  assert.strictEqual(timing.longestAgent.durationMs, 150000);
  assert.strictEqual('criticalPathAgent' in timing, false, 'longestAgent is not mislabeled as criticalPathAgent');

  // Unexpected cross-phase overlap (pm-architect overlapping qa-engineer) -> NOT valid parallel execution
  const crossPhase = wf.parseWorkflowState(makeContract(body, [
    'Phase: DONE',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:03:00Z | COMPLETED | native',
    '- qa-engineer | qa-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:04:00Z | COMPLETED | native',
  ].join('\n')));
  const crossTiming = wf.computeTiming(crossPhase);
  assert.strictEqual(crossTiming.parallelVerified, false);
  assert.deepStrictEqual(crossTiming.unexpectedOverlaps, [['pm-architect', 'qa-engineer']]);

  // Sequential & zero-duration intervals -> valid, not parallel
  const seqZero = wf.parseWorkflowState(makeContract(body, [
    'Phase: DONE',
    'Agents:',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:02:00Z | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:03:00Z | COMPLETED | native',
  ].join('\n')));
  const seqTiming = wf.computeTiming(seqZero);
  assert.strictEqual(seqTiming.available, true);
  assert.strictEqual(seqTiming.perAgent[0].durationMs, 0);
  assert.strictEqual(seqTiming.parallelVerified, false);

  // Invalid timezone, calendar rollover, end-before-start, and symbolic timestamps are rejected and recorded in invalidIntervals
  const badTimes = wf.parseWorkflowState(makeContract(body, [
    'Phase: DONE',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00 | 2026-12-15T10:01:00 | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-02-31T10:00:00Z | 2026-02-31T10:01:00Z | COMPLETED | native',
    '- frontend-engineer | fe-1 | 2026-12-15T10:05:00Z | 2026-12-15T10:02:00Z | COMPLETED | native',
    '- qa-engineer | qa-1 | t0 | t1 | COMPLETED | native',
  ].join('\n')));
  const badTiming = wf.computeTiming(badTimes);
  assert.strictEqual(badTiming.available, false);
  assert.strictEqual(badTiming.status, 'NOT AVAILABLE');
  assert.strictEqual(badTiming.invalidIntervals.length, 4);
});

test('schedule and resume agree across all phases, IN_PROGRESS states, and failure conditions', () => {
  const body = numberedDoc(15);
  const rev = wf.computeContractRevision(body);

  const cases = [
    {
      name: 'PM pass 1 IN_PROGRESS -> WAIT (never falls through to specialists)',
      state: ['Phase: PHASE_1', 'Mode: standard', `Contract revision: ${rev}`, 'Approval: pending',
        'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | - | IN_PROGRESS | native'],
      schedDecision: 'WAIT',
      resumeAction: 'WAIT_FOR_AGENT',
    },
    {
      name: 'Researcher IN_PROGRESS while UI/UX NOT_STARTED -> schedule RUN ui-ux, resume RUN_UI_UX',
      state: ['Phase: PHASE_1', 'Mode: standard', `Contract revision: ${rev}`, 'Approval: pending',
        'Agents:', '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
        '- researcher | r-1 | 2026-12-15T10:01:05Z | - | IN_PROGRESS | native'],
      schedDecision: 'RUN',
      resumeAction: 'RUN_UI_UX',
    },
    {
      name: 'Both Wave 1 specialists IN_PROGRESS -> WAIT (never relaunch)',
      state: ['Phase: PHASE_1', 'Mode: standard', `Contract revision: ${rev}`, 'Approval: pending',
        'Agents:', '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
        '- researcher | r-1 | 2026-12-15T10:01:05Z | - | IN_PROGRESS | native',
        '- ui-ux-designer | ux-1 | 2026-12-15T10:01:05Z | - | IN_PROGRESS | native'],
      schedDecision: 'WAIT',
      resumeAction: 'WAIT_FOR_AGENT',
    },
    {
      name: 'Phase 3 both reviewers IN_PROGRESS -> WAIT (never relaunch)',
      state: ['Phase: PHASE_3', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
        'Agents:', '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
        '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:03:00Z | COMPLETED | native',
        '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
        '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:04:00Z | - | IN_PROGRESS | native',
        '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:04:00Z | - | IN_PROGRESS | native'],
      schedDecision: 'WAIT',
      resumeAction: 'WAIT_FOR_AGENT',
    },
    {
      name: 'Phase 4 QA IN_PROGRESS -> schedule WAIT, resume BLOCKED_ASK_USER_QA_RESUME (never relaunch)',
      state: ['Phase: PHASE_4', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
        'Agents:', '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
        '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
        '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
        '- qa-engineer | qa-1 | 2026-12-15T10:06:00Z | - | IN_PROGRESS | native'],
      schedDecision: 'WAIT',
      resumeAction: 'BLOCKED_ASK_USER_QA_RESUME',
    },
    {
      name: 'Phase 2 unapproved -> both BLOCKED',
      state: ['Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, 'Approval: pending',
        'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native'],
      schedDecision: 'BLOCKED',
      resumeAction: 'BLOCKED_UNAPPROVED',
    },
  ];

  for (const tc of cases) {
    const dir = writeWs({ 'docs/task-contract.md': makeContract(body, tc.state.join('\n')) });
    const st = wf.parseWorkflowState(fs.readFileSync(path.join(dir, 'docs/task-contract.md'), 'utf8'));
    const sched = wf.computeSchedule(st, dir);
    const res = wf.computeResumeAction(dir);
    assert.strictEqual(sched.decision, tc.schedDecision, `${tc.name}: schedule`);
    assert.strictEqual(res.action, tc.resumeAction, `${tc.name}: resume`);
  }
});

test('explicit Section 12 dependencies govern SEO start, Phase 2 parallelism, cycle/error rejection, and timing overlaps', () => {
  const makeBody = (sec7, sec12) => Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${sec7}\n`;
    if (n === 12) return `## 12. Atomic tasks, dependencies, completion checks\n${sec12}\n`;
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  // 1. SEO with explicit deps: none starts immediately alongside Researcher & UI/UX
  const seoNoDepBody = makeBody('GET /health -> 200', 'Specialist dependencies:\n- seo-specialist | deps: none');
  const rev1 = wf.computeContractRevision(seoNoDepBody);
  const seoNoDepState = wf.parseWorkflowState(makeContract(seoNoDepBody, [
    'Phase: PHASE_1', 'Mode: standard', `Contract revision: ${rev1}`, 'Approval: pending',
    'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const sSeoNone = wf.computeSchedule(seoNoDepState);
  assert.strictEqual(sSeoNone.decision, 'RUN');
  assert.deepStrictEqual(sSeoNone.agents, ['researcher', 'ui-ux-designer', 'seo-specialist']);
  assert.strictEqual(sSeoNone.explanation.dependencyMode, 'explicit');

  // 2. SEO with explicit deps: researcher -> overlapping Researcher & SEO is flagged as unexpectedOverlap in timing
  const seoDepResearchBody = makeBody('GET /health -> 200', 'Specialist dependencies:\n- seo-specialist | deps: researcher');
  const seoDepResearchState = wf.parseWorkflowState(makeContract(seoDepResearchBody, [
    'Phase: DONE',
    'Agents:',
    '- researcher | r-1 | 2026-12-15T10:01:00Z | 2026-12-15T10:03:00Z | COMPLETED | native',
    '- seo-specialist | s-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:04:00Z | COMPLETED | native',
  ].join('\n')));
  const depViolTiming = wf.computeTiming(seoDepResearchState);
  assert.strictEqual(depViolTiming.parallelVerified, false, 'overlap violating declared dependency must not verify as parallel');
  assert.deepStrictEqual(depViolTiming.unexpectedOverlaps, [['researcher', 'seo-specialist']]);

  // 3. Phase 2 Task graph: cross-worker dependency serializes Frontend behind Backend
  const p2DepBody = makeBody(
    'POST /api/orders -> 201',
    [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/orders.js | ac: AC-1 | check: npm test',
      '- T2 | frontend-engineer | deps: T1 | paths: src/Orders.jsx | ac: AC-2 | check: npm run build',
    ].join('\n'),
  );
  const rev2 = wf.computeContractRevision(p2DepBody);
  const p2DepDir = writeWs({
    'docs/task-contract.md': makeContract(p2DepBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev2}`, `Approval: approved (${rev2}, turn 2)`,
      'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const p2DepState = wf.parseWorkflowState(fs.readFileSync(path.join(p2DepDir, 'docs/task-contract.md'), 'utf8'));
  const sP2Dep = wf.computeSchedule(p2DepState, p2DepDir);
  assert.strictEqual(sP2Dep.decision, 'RUN');
  assert.deepStrictEqual(sP2Dep.agents, ['backend-engineer']);
  assert.strictEqual(sP2Dep.parallelEligible, false);

  // CLI schedule --explain prints concise deterministic explanation
  const cliExplain = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', p2DepDir, '--explain'], { encoding: 'utf8' });
  assert.strictEqual(cliExplain.status, 0);
  assert.match(cliExplain.stdout, /Parallel eligible: NO/);
  assert.match(cliExplain.stdout, /Dependency mode: explicit/);

  // 4. Shared-file conflict prevents parallel scheduling (even when API status: AGREED is complete)
  const fullAgreedApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  const sharedBody = makeBody(
    fullAgreedApi,
    [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/shared.ts | ac: AC-1 | check: npm test',
      '- T2 | frontend-engineer | deps: none | paths: src/shared.ts | ac: AC-2 | check: npm test',
    ].join('\n'),
  );
  const rev3 = wf.computeContractRevision(sharedBody);
  const sharedState = wf.parseWorkflowState(makeContract(sharedBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev3}`, `Approval: approved (${rev3}, turn 2)`,
    'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const sShared = wf.computeSchedule(sharedState);
  assert.strictEqual(sShared.parallelEligible, false);
  assert.match(sShared.explanation.parallelReason, /shared file conflict/i);

  // 5. Unresolved API/DTO prevents parallel scheduling
  const tbdApiBody = makeBody('TBD', 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/a.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/b.jsx | ac: AC-2 | check: npm test');
  const rev4 = wf.computeContractRevision(tbdApiBody);
  const tbdState = wf.parseWorkflowState(makeContract(tbdApiBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev4}`, `Approval: approved (${rev4}, turn 2)`,
    'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(tbdState).parallelEligible, false);

  // 6. Circular dependency and unknown dependency fail closed
  const cyclicBody = makeBody('GET /x -> 200', 'Task graph:\n- T1 | backend-engineer | deps: T2 | paths: src/a.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: T1 | paths: src/b.jsx | ac: AC-2 | check: npm test');
  const rev5 = wf.computeContractRevision(cyclicBody);
  const cyclicDir = writeWs({
    'docs/task-contract.md': makeContract(cyclicBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev5}`, `Approval: approved (${rev5}, turn 2)`,
      'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(cyclicDir).action, 'BLOCKED_DEPENDENCY_ERROR');

  const unknownDepBody = makeBody('GET /x -> 200', 'Task graph:\n- T1 | backend-engineer | deps: T99 | paths: src/a.js | ac: AC-1 | check: npm test');
  const rev6 = wf.computeContractRevision(unknownDepBody);
  const unknownDepDir = writeWs({
    'docs/task-contract.md': makeContract(unknownDepBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev6}`, `Approval: approved (${rev6}, turn 2)`,
      'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  assert.strictEqual(wf.computeResumeAction(unknownDepDir).action, 'BLOCKED_DEPENDENCY_ERROR');
});

test('P0 active-worker conflicts, ancestor/descendant path overlap, API readiness, multi-edge deps, specialist deps, and failure isolation', () => {
  // 1. Path overlap helper: ancestor/descendant, Windows/Unix, and false-positive protection
  assert.strictEqual(wf.pathsOverlap('src/', 'src/pages/home.jsx'), true);
  assert.strictEqual(wf.pathsOverlap('src/shared.ts', 'src/'), true);
  assert.strictEqual(wf.pathsOverlap('src\\api\\orders.js', 'src/api/'), true);
  assert.strictEqual(wf.pathsOverlap('./src//api/orders.js', 'src/api/orders.js'), true);
  assert.strictEqual(wf.pathsOverlap('src/app', 'src/application'), false, 'prefix-only match must not be a false positive');
  assert.strictEqual(wf.normalizeRelPath('../escape.js'), null, 'traversal rejected');

  const COMPLETE_HTTP_API = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR, 401 UNAUTHORIZED',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  // 2. Explicit API readiness evaluation (strict completeness)
  assert.strictEqual(wf.evaluateApiReadiness(COMPLETE_HTTP_API).status, 'AGREED');
  assert.strictEqual(wf.evaluateApiReadiness('POST /api/orders returns 201').status, 'UNRESOLVED', 'ordinary prose without API status must never default to AGREED');
  assert.strictEqual(wf.evaluateApiReadiness('API status: AGREED\nPOST /api/orders').status, 'PARTIAL', 'AGREED without DTO/response/errors is downgraded to PARTIAL');
  assert.strictEqual(wf.evaluateApiReadiness(`${COMPLETE_HTTP_API}\nUnresolved decisions: pagination cursor format`).status, 'PARTIAL');
  assert.strictEqual(wf.evaluateApiReadiness('API status: PARTIAL\nPOST /api/orders (missing DTO)').status, 'PARTIAL');
  assert.strictEqual(wf.evaluateApiReadiness('API status: UNRESOLVED\nTBD').status, 'UNRESOLVED');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason: Backend-only internal worker with no API surface.').status, 'NOT_APPLICABLE');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE').status, 'UNRESOLVED', 'unjustified NOT_APPLICABLE rejected');
  assert.strictEqual(wf.evaluateApiReadiness('API status: AGREED\nInterface: CLI\nInput: --config path\nOutput: JSON report\nErrors: exit 1 on invalid config').status, 'AGREED', 'non-HTTP interface does not require HTTP routes');
  assert.strictEqual(wf.evaluateApiReadiness('API status: READY\nPOST /api/orders').status, 'UNRESOLVED', 'unknown API status fails closed');
  assert.ok(wf.evaluateApiReadiness('API status: READY\nPOST /api/orders').problems.some((p) => /unknown API status/i.test(p)));
  assert.strictEqual(wf.evaluateApiReadiness(`${COMPLETE_HTTP_API}\nAPI status: PARTIAL`).status, 'UNRESOLVED', 'contradictory API status fails closed');
  assert.ok(wf.evaluateApiReadiness(`${COMPLETE_HTTP_API}\nAPI status: PARTIAL`).problems.some((p) => /duplicate or contradictory/i.test(p)));

  const makeBody = (sec7, sec12) => Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${sec7}\n`;
    if (n === 12) return `## 12. Atomic tasks, dependencies, completion checks\n${sec12}\n`;
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  // 3. P0: Backend IN_PROGRESS + Frontend NOT_STARTED with overlapping directory -> BLOCKED (never launches Frontend)
  const conflictBody = makeBody(
    COMPLETE_HTTP_API,
    [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/api/ | ac: AC-1 | check: npm test',
      '- T2 | frontend-engineer | deps: none | paths: src/api/client.ts, src/pages/Orders.jsx | ac: AC-2 | check: npm run build',
    ].join('\n'),
  );
  const revConflict = wf.computeContractRevision(conflictBody);
  const activeConflictDir = writeWs({
    'docs/task-contract.md': makeContract(conflictBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revConflict}`, `Approval: approved (${revConflict}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
    ].join('\n')),
  });
  const activeConflictState = wf.parseWorkflowState(fs.readFileSync(path.join(activeConflictDir, 'docs/task-contract.md'), 'utf8'));
  const sActiveConflict = wf.computeSchedule(activeConflictState, activeConflictDir);
  assert.strictEqual(sActiveConflict.decision, 'BLOCKED');
  assert.match(sActiveConflict.blockedBy.join(' '), /Active path conflict/i);
  assert.strictEqual(wf.computeResumeAction(activeConflictDir).action, 'BLOCKED_DEPENDENCY_ERROR');

  // 4. P0: Backend IN_PROGRESS + Frontend independent & API AGREED -> BOTH schedule and resume allow Frontend
  const indepBody = makeBody(
    COMPLETE_HTTP_API,
    [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
      '- T2 | frontend-engineer | deps: none | paths: src/pages/Orders.jsx | ac: AC-2 | check: npm run build',
    ].join('\n'),
  );
  const revIndep = wf.computeContractRevision(indepBody);
  const indepRunningDir = writeWs({
    'docs/task-contract.md': makeContract(indepBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revIndep}`, `Approval: approved (${revIndep}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
    ].join('\n')),
  });
  const indepState = wf.parseWorkflowState(fs.readFileSync(path.join(indepRunningDir, 'docs/task-contract.md'), 'utf8'));
  const sIndep = wf.computeSchedule(indepState, indepRunningDir);
  const rIndep = wf.computeResumeAction(indepRunningDir);
  assert.strictEqual(sIndep.decision, 'RUN');
  assert.deepStrictEqual(sIndep.agents, ['frontend-engineer']);
  assert.deepStrictEqual(sIndep.waitingFor, ['backend-engineer']);
  assert.strictEqual(rIndep.action, 'RUN_PHASE_2_WORKERS');
  assert.deepStrictEqual(rIndep.agents, ['frontend-engineer']);

  // 5. P0: Backend IN_PROGRESS + API PARTIAL -> Frontend does NOT start (WAIT)
  const partialApiBody = makeBody(
    'API status: PARTIAL\nPOST /api/orders (response DTO pending)',
    [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
      '- T2 | frontend-engineer | deps: none | paths: src/pages/Orders.jsx | ac: AC-2 | check: npm run build',
    ].join('\n'),
  );
  const revPartial = wf.computeContractRevision(partialApiBody);
  const partialState = wf.parseWorkflowState(makeContract(partialApiBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revPartial}`, `Approval: approved (${revPartial}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
  ].join('\n')));
  const sPartialApi = wf.computeSchedule(partialState);
  assert.strictEqual(sPartialApi.decision, 'WAIT');
  assert.deepStrictEqual(sPartialApi.agents, []);
  assert.deepStrictEqual(sPartialApi.waitingFor, ['backend-engineer']);

  // 6. Multiple cross-worker dependency edges are ALL preserved (never overwritten)
  const multiEdgeBody = makeBody(
    'API status: AGREED\nPOST /api/orders',
    [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test',
      '- T2 | backend-engineer | deps: none | paths: src/api/b.js | ac: AC-2 | check: npm test',
      '- T3 | frontend-engineer | deps: T1, T2 | paths: src/ui/page.jsx | ac: AC-3 | check: npm run build',
    ].join('\n'),
  );
  const parsedMulti = wf.parseContractDependencies(multiEdgeBody);
  assert.strictEqual(parsedMulti.crossWorkerDependencies.length, 2);

  // 7. Specialist dependencies enforced for UI/UX too, and invalid phase-boundary / cycle declarations rejected
  const uiDepBody = makeBody('API status: NOT_APPLICABLE', 'Specialist dependencies:\n- ui-ux-designer | deps: researcher\n- seo-specialist | deps: ui-ux-designer');
  const revUiDep = wf.computeContractRevision(uiDepBody);
  const uiDepState = wf.parseWorkflowState(makeContract(uiDepBody, [
    'Phase: PHASE_1', 'Mode: standard', `Contract revision: ${revUiDep}`, 'Approval: pending',
    'Agents: pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const sUiDep = wf.computeSchedule(uiDepState);
  assert.strictEqual(sUiDep.decision, 'RUN');
  assert.deepStrictEqual(sUiDep.agents, ['researcher'], 'ui-ux-designer waits for declared researcher dependency');

  const futurePhaseSpec = wf.parseContractDependencies(makeBody('API status: NOT_APPLICABLE', 'Specialist dependencies:\n- seo-specialist | deps: backend-engineer'));
  assert.ok(futurePhaseSpec.problems.some((p) => /non-Phase-1 agent/i.test(p)));

  const cyclicSpec = wf.parseContractDependencies(makeBody('API status: NOT_APPLICABLE', 'Specialist dependencies:\n- researcher | deps: ui-ux-designer\n- ui-ux-designer | deps: researcher'));
  assert.ok(cyclicSpec.problems.some((p) => /circular specialist dependency/i.test(p)));

  // 8. Failure isolation: FAILED researcher lets independent ui-ux-designer run while blocking dependent seo-specialist
  const isoBody = makeBody('API status: NOT_APPLICABLE', 'Specialist dependencies:\n- seo-specialist | deps: researcher');
  const revIso = wf.computeContractRevision(isoBody);
  const isoState = wf.parseWorkflowState(makeContract(isoBody, [
    'Phase: PHASE_1', 'Mode: standard', `Contract revision: ${revIso}`, 'Approval: pending',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- researcher | r-1 | 2026-12-15T10:01:05Z | 2026-12-15T10:02:00Z | FAILED | native',
  ].join('\n')));
  const sIso = wf.computeSchedule(isoState);
  assert.strictEqual(sIso.decision, 'RUN');
  assert.deepStrictEqual(sIso.agents, ['ui-ux-designer']);
  assert.ok(sIso.blockedBy.some((b) => /researcher is FAILED/.test(b)));
  assert.ok(sIso.blockedBy.some((b) => /seo-specialist blocked by researcher/.test(b)));
});

test('canonical ownership across Sections 8-12, macOS/Linux/Windows case policy, and restricted Task graph owners', () => {
  // Filesystem case policy defaults
  assert.strictEqual(wf.defaultCaseInsensitivePaths('win32'), true);
  assert.strictEqual(wf.defaultCaseInsensitivePaths('darwin'), true);
  assert.strictEqual(wf.defaultCaseInsensitivePaths('linux'), false);
  assert.strictEqual(wf.pathsOverlap('src/API/orders.js', 'src/api/orders.js', { caseInsensitive: true }), true);
  assert.strictEqual(wf.pathsOverlap('src/API/orders.js', 'src/api/orders.js', { caseInsensitive: false }), false);

  const buildFull = ({ sec7, sec8, sec9, sec11, sec12 }) => Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${sec7}\n`;
    if (n === 8) return `## 8. Backend ownership + allowed paths\n${sec8}\n`;
    if (n === 9) return `## 9. Frontend ownership + allowed paths\n${sec9}\n`;
    if (n === 11) return `## 11. Shared files + one owner per file\n${sec11}\n`;
    if (n === 12) return `## 12. Atomic tasks, dependencies, completion checks\n${sec12}\n`;
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  const agreedApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Errors: 400 VALIDATION_ERROR',
    'Unresolved decisions: none',
  ].join('\n');

  // 1. Valid canonical ownership across Sections 8, 9, 11, and 12
  const validContract = buildFull({
    sec7: agreedApi,
    sec8: 'Allowed write paths:\n- src/api/\n- db/migrations/',
    sec9: 'Allowed write paths:\n- src/client/\n- src/components/',
    sec11: 'Shared ownership:\n- path: src/shared/api-types.ts\n  owner: backend-engineer\n  readers: frontend-engineer',
    sec12: 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/orders.js, src/shared/api-types.ts | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/client/Orders.jsx | ac: AC-2 | check: npm run build',
  });
  const parsedValid = wf.parseContractDependencies(validContract);
  assert.deepStrictEqual(parsedValid.problems, []);
  assert.strictEqual(parsedValid.sharedFileConflicts.length, 0);

  // 2. Section 11 conflict omitted from Task graph (reader mistakenly writing to shared file in Section 9)
  const sec11Conflict = buildFull({
    sec7: agreedApi,
    sec8: 'Allowed write paths:\n- src/api/',
    sec9: 'Allowed write paths:\n- src/client/\n- src/shared/api-types.ts',
    sec11: 'Shared ownership:\n- path: src/shared/api-types.ts\n  owner: backend-engineer\n  readers: frontend-engineer',
    sec12: 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/client/Orders.jsx | ac: AC-2 | check: npm run build',
  });
  const parsedSec11 = wf.parseContractDependencies(sec11Conflict);
  assert.ok(parsedSec11.problems.some((p) => /Section 11 assigns write ownership/i.test(p)));
  assert.ok(parsedSec11.sharedFileConflicts.length > 0);

  // 3. Task path outside owner's Section 8/9 write scope -> rejected
  const outOfScope = buildFull({
    sec7: agreedApi,
    sec8: 'Allowed write paths:\n- src/api/',
    sec9: 'Allowed write paths:\n- src/client/',
    sec11: 'None.',
    sec12: 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/other/hack.js | ac: AC-1 | check: npm test',
  });
  assert.ok(wf.parseContractDependencies(outOfScope).problems.some((p) => /outside canonical write scope/i.test(p)));

  // 4. Shared file with two owners -> rejected
  const twoOwners = buildFull({
    sec7: agreedApi,
    sec8: 'Allowed write paths:\n- src/api/',
    sec9: 'Allowed write paths:\n- src/client/',
    sec11: 'Shared ownership:\n- path: src/shared/types.ts\n  owner: backend-engineer, frontend-engineer',
    sec12: 'None.',
  });
  assert.ok(wf.parseContractDependencies(twoOwners).problems.some((p) => /multiple write owners/i.test(p)));

  // 5. Unsupported Task graph owners (reviewer, QA) -> rejected fail-closed
  const unsupportedOwners = buildFull({
    sec7: agreedApi,
    sec8: 'Allowed write paths:\n- src/api/',
    sec9: 'Allowed write paths:\n- src/client/',
    sec11: 'None.',
    sec12: 'Task graph:\n- T1 | spec-compliance-reviewer | deps: none | paths: src/api/ | ac: AC-1 | check: review\n- T2 | qa-engineer | deps: T1 | paths: src/api/ | ac: AC-2 | check: npm test',
  });
  const parsedUnsup = wf.parseContractDependencies(unsupportedOwners);
  assert.ok(parsedUnsup.problems.some((p) => /spec-compliance-reviewer.*unsupported in Task graph/i.test(p)));
  assert.ok(parsedUnsup.problems.some((p) => /qa-engineer.*unsupported in Task graph/i.test(p)));

  // 6. Reviewer overlap is NOT verified as valid parallelism during Phase 1 or Phase 2
  const p2RevOverlap = wf.parseWorkflowState(makeContract(validContract, [
    'Phase: PHASE_2',
    'Agents:',
    '- spec-compliance-reviewer | sr-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:04:00Z | COMPLETED | native',
    '- quality-unslop-reviewer | qr-1 | 2026-12-15T10:02:30Z | 2026-12-15T10:05:00Z | COMPLETED | native',
  ].join('\n')));
  const p2RevTiming = wf.computeTiming(p2RevOverlap);
  assert.strictEqual(p2RevTiming.parallelVerified, false, 'reviewer overlap in Phase 2 is not valid parallel execution');
  assert.deepStrictEqual(p2RevTiming.unexpectedOverlaps, [['spec-compliance-reviewer', 'quality-unslop-reviewer']]);
});

test('optional per-task status tracking unblocks dependent workers safely and lifecycle warnings flag missing handles or stale IN_PROGRESS', () => {
  const agreedApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  const body = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${agreedApi}\n`;
    if (n === 12) {
      return [
        '## 12. Atomic tasks, dependencies, completion checks',
        'Task graph:',
        '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
        '- T2 | frontend-engineer | deps: T1 | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
        '- T3 | backend-engineer | deps: T1 | paths: src/api/export.js | ac: AC-3 | check: npm test',
      ].join('\n') + '\n';
    }
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');
  const rev = wf.computeContractRevision(body);

  // 1. Backend is still IN_PROGRESS (working on T3), but T1 is COMPLETED in Tasks: -> Frontend (T2) is unblocked!
  const unblockedState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
    'Tasks:',
    '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
    '- T3 | backend-engineer | IN_PROGRESS | src/api/export.js',
  ].join('\n')));
  const sUnblocked = wf.computeSchedule(unblockedState, null, { nowMs: Date.parse('2026-12-15T10:10:00Z') });
  assert.strictEqual(sUnblocked.decision, 'RUN');
  assert.deepStrictEqual(sUnblocked.agents, ['frontend-engineer']);
  assert.deepStrictEqual(sUnblocked.waitingFor, ['backend-engineer']);
  assert.deepStrictEqual(sUnblocked.warnings, []);

  // 2. Duplicate or unknown task status row in Tasks: fails closed
  const badTaskState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    'Tasks:',
    '- T1 | backend-engineer | DONE_ISH | src/api/orders.js',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(badTaskState).decision, 'BLOCKED');

  // 3. Lifecycle warnings: missing handle and long-running IN_PROGRESS (> 30m) warn without relaunching
  const staleRunningState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2',
    'Mode: standard',
    `Contract revision: ${rev}`,
    `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | - | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
  ].join('\n')));
  const sWarn = wf.computeSchedule(staleRunningState, null, { nowMs: Date.parse('2026-12-15T11:00:00Z') });
  assert.strictEqual(sWarn.decision, 'WAIT', 'never relaunches IN_PROGRESS based on elapsed time');
  assert.ok(sWarn.warnings.some((w) => /no valid native execution handle/i.test(w)));
  assert.ok(sWarn.warnings.some((w) => /has been IN_PROGRESS for 58m/i.test(w)));
});

test('hardened ownership parser handles blank lines, inline lists, fail-closed empty scopes, and legacy fallback', () => {
  const fullApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  const makeBody = (sec8, sec9, sec11, sec12) => Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${fullApi}\n`;
    if (n === 8) return `## 8. Backend ownership + allowed paths\n${sec8}\n`;
    if (n === 9) return `## 9. Frontend ownership + allowed paths\n${sec9}\n`;
    if (n === 11) return `## 11. Shared files and one owner per file\n${sec11}\n`;
    if (n === 12) return `## 12. Atomic tasks, dependencies, completion checks\n${sec12}\n`;
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  // 1. Allowed write paths with blank lines + Shared ownership with blank lines + Task graph with blank lines
  const blankLineBody = makeBody(
    'Allowed write paths:\n\n- src/backend/\n\n- db/migrations/',
    'Allowed write paths:\n\n- src/frontend/\n- src/components/',
    'Shared ownership:\n\n- src/types/order.ts | owner: backend-engineer | readers: frontend-engineer',
    'Task graph:\n\n- T1 | backend-engineer | deps: none | paths: src/backend/orders.js, src/types/order.ts | ac: AC-1 | check: npm test\n\n- T2 | frontend-engineer | deps: none | paths: src/frontend/Orders.jsx | ac: AC-2 | check: npm run build',
  );
  const parsedBlank = wf.parseContractDependencies(blankLineBody);
  assert.strictEqual(parsedBlank.problems.length, 0, `unexpected problems: ${parsedBlank.problems.join('; ')}`);
  assert.deepStrictEqual(parsedBlank.ownership.backendExclusive, ['src/backend/', 'db/migrations/']);
  assert.deepStrictEqual(parsedBlank.ownership.frontendExclusive, ['src/frontend/', 'src/components/']);
  assert.strictEqual(parsedBlank.ownership.shared.length, 1);
  assert.strictEqual(parsedBlank.tasks.length, 2);

  // 2. Inline Allowed write paths format
  const inlineBody = makeBody(
    'Allowed write paths: src/backend/, db/migrations/',
    'Allowed write paths: src/frontend/',
    'None.',
    'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/backend/orders.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/frontend/Orders.jsx | ac: AC-2 | check: npm run build',
  );
  const parsedInline = wf.parseContractDependencies(inlineBody);
  assert.strictEqual(parsedInline.problems.length, 0, `unexpected inline problems: ${parsedInline.problems.join('; ')}`);
  assert.deepStrictEqual(parsedInline.ownership.backendExclusive, ['src/backend/', 'db/migrations/']);
  assert.deepStrictEqual(parsedInline.ownership.frontendExclusive, ['src/frontend/']);

  // 3. Empty Allowed write paths for required Backend fails closed (never fail-open)
  const emptyBackendBody = makeBody(
    'Allowed write paths:\n',
    'Allowed write paths:\n- src/frontend/',
    'None.',
    'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/backend/orders.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/frontend/Orders.jsx | ac: AC-2 | check: npm run build',
  );
  const revEmptyBe = wf.computeContractRevision(emptyBackendBody);
  const emptyBeState = wf.parseWorkflowState(makeContract(emptyBackendBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revEmptyBe}`, `Approval: approved (${revEmptyBe}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const sEmptyBe = wf.computeSchedule(emptyBeState);
  assert.strictEqual(sEmptyBe.decision, 'BLOCKED');
  assert.ok(sEmptyBe.blockedBy.some((b) => /empty|no allowed write paths/i.test(b)));

  // 4. Empty Allowed write paths for required Frontend fails closed
  const emptyFrontendBody = makeBody(
    'Allowed write paths:\n- src/backend/',
    'Allowed write paths:\n',
    'None.',
    'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/backend/orders.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/frontend/Orders.jsx | ac: AC-2 | check: npm run build',
  );
  const revEmptyFe = wf.computeContractRevision(emptyFrontendBody);
  const emptyFeState = wf.parseWorkflowState(makeContract(emptyFrontendBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revEmptyFe}`, `Approval: approved (${revEmptyFe}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  const sEmptyFe = wf.computeSchedule(emptyFeState);
  assert.strictEqual(sEmptyFe.decision, 'BLOCKED');
  assert.ok(sEmptyFe.blockedBy.some((b) => /empty|no allowed write paths/i.test(b)));

  // 5. Partial canonical ownership (Backend declared, Frontend omitted completely) fails closed when Frontend is active
  const partialOwnershipBody = makeBody(
    'Allowed write paths:\n- src/backend/',
    'Frontend details without allowed paths header.',
    'None.',
    'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/backend/orders.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/frontend/Orders.jsx | ac: AC-2 | check: npm run build',
  );
  const revPartial = wf.computeContractRevision(partialOwnershipBody);
  const partialState = wf.parseWorkflowState(makeContract(partialOwnershipBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revPartial}`, `Approval: approved (${revPartial}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(partialState).decision, 'BLOCKED');

  // 6. One worker NOT_APPLICABLE with empty scope is allowed when only the active worker has valid scope
  const beOnlyBody = makeBody(
    'Allowed write paths:\n- src/backend/',
    'Not applicable — backend-only change.',
    'None.',
    'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/backend/orders.js | ac: AC-1 | check: npm test',
  );
  const revBeOnly = wf.computeContractRevision(beOnlyBody);
  const beOnlyState = wf.parseWorkflowState(makeContract(beOnlyBody, [
    'Phase: PHASE_2', 'Mode: lean', `Contract revision: ${revBeOnly}`, `Approval: approved (${revBeOnly}, turn 2)`,
    'Routing:',
    '- pm-architect | REQUIRED | owns contract',
    '- researcher | NOT_APPLICABLE | internal bugfix',
    '- ui-ux-designer | NOT_APPLICABLE | no UI',
    '- seo-specialist | NOT_APPLICABLE | no public page',
    '- backend-engineer | REQUIRED | backend fix',
    '- frontend-engineer | NOT_APPLICABLE | backend-only change',
    '- spec-compliance-reviewer | REQUIRED | mandatory',
    '- quality-unslop-reviewer | REQUIRED | mandatory',
    '- qa-engineer | REQUIRED | mandatory',
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
  ].join('\n')));
  const sBeOnly = wf.computeSchedule(beOnlyState);
  assert.strictEqual(sBeOnly.decision, 'RUN');
  assert.deepStrictEqual(sBeOnly.agents, ['backend-engineer']);

  // 7. Legacy contract without canonical ownership declarations remains compatible (serial or Task graph validated)
  const legacyBody = makeBody(
    'Backend owns src/backend.',
    'Frontend owns src/frontend.',
    'None.',
    'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/backend/a.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: src/frontend/b.jsx | ac: AC-2 | check: npm test',
  );
  const revLegacy = wf.computeContractRevision(legacyBody);
  const legacyState = wf.parseWorkflowState(makeContract(legacyBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revLegacy}`, `Approval: approved (${revLegacy}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(legacyState).decision, 'RUN');
});

test('hardened per-task identity validation enforces exact owner match against Task graph in schedule and resume', () => {
  const fullApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  const body = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${fullApi}\n`;
    if (n === 8) return '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/\n';
    if (n === 9) return '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/\n';
    if (n === 12) {
      return [
        '## 12. Atomic tasks, dependencies, completion checks',
        'Task graph:',
        '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
        '- T2 | frontend-engineer | deps: T1 | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
        '- T3 | backend-engineer | deps: T1 | paths: src/api/export.js | ac: AC-3 | check: npm test',
      ].join('\n') + '\n';
    }
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');
  const rev = wf.computeContractRevision(body);

  // 1. Spoofed owner on T1 (frontend-engineer claiming backend-engineer's T1 is COMPLETED) fails closed in schedule AND resume
  const spoofWs = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
      'Tasks:',
      '- T1 | frontend-engineer | COMPLETED | src/api/orders.js',
    ].join('\n')),
  });
  const spoofState = wf.parseWorkflowState(fs.readFileSync(path.join(spoofWs, 'docs/task-contract.md'), 'utf8'));
  const sSpoof = wf.computeSchedule(spoofState, spoofWs);
  const rSpoof = wf.computeResumeAction(spoofWs);
  assert.strictEqual(sSpoof.decision, 'BLOCKED');
  assert.ok(sSpoof.blockedBy.some((b) => /owner.*does not match|mismatch/i.test(b)));
  assert.strictEqual(rSpoof.action, 'BLOCKED_DEPENDENCY_ERROR');

  // 2. Unknown Task ID in Tasks: (not declared in Task graph) fails closed
  const unknownTaskWs = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      'Tasks:',
      '- T99 | backend-engineer | COMPLETED | src/api/ghost.js',
    ].join('\n')),
  });
  const unknownTaskState = wf.parseWorkflowState(fs.readFileSync(path.join(unknownTaskWs, 'docs/task-contract.md'), 'utf8'));
  assert.strictEqual(wf.computeSchedule(unknownTaskState, unknownTaskWs).decision, 'BLOCKED');
  assert.strictEqual(wf.computeResumeAction(unknownTaskWs).action, 'BLOCKED_DEPENDENCY_ERROR');

  // 3. Duplicate Task ID in Tasks: fails closed
  const dupTaskState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    'Tasks:',
    '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
    '- T1 | backend-engineer | IN_PROGRESS | src/api/orders.js',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(dupTaskState).decision, 'BLOCKED');

  // 4. Empty owner in Tasks: fails closed
  const emptyOwnerState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    'Tasks:',
    '- T1 |  | COMPLETED | src/api/orders.js',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(emptyOwnerState).decision, 'BLOCKED');

  // 5. T1 IN_PROGRESS keeps Frontend waiting (not unblocked)
  const t1RunningState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
    'Tasks:',
    '- T1 | backend-engineer | IN_PROGRESS | src/api/orders.js',
  ].join('\n')));
  const sWait = wf.computeSchedule(t1RunningState);
  assert.strictEqual(sWait.decision, 'WAIT');
  assert.deepStrictEqual(sWait.waitingFor, ['backend-engineer']);

  // 6. T1 COMPLETED with matching owner unblocks Frontend in BOTH schedule and resume while Backend continues T3
  const validUnblockWs = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
      'Tasks:',
      '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
      '- T3 | backend-engineer | IN_PROGRESS | src/api/export.js',
    ].join('\n')),
  });
  const validUnblockState = wf.parseWorkflowState(fs.readFileSync(path.join(validUnblockWs, 'docs/task-contract.md'), 'utf8'));
  const sValid = wf.computeSchedule(validUnblockState, validUnblockWs);
  const rValid = wf.computeResumeAction(validUnblockWs);
  assert.strictEqual(sValid.decision, 'RUN');
  assert.deepStrictEqual(sValid.agents, ['frontend-engineer']);
  assert.strictEqual(rValid.action, 'RUN_PHASE_2_WORKERS');
  assert.deepStrictEqual(rValid.agents, ['frontend-engineer']);
});

test('hardened API readiness rejects status-code shortcuts, validates auth/validation/multi-endpoint, and checks non-HTTP errors', () => {
  // 1. Bare HTTP status code (-> 200 / -> 201) is NOT accepted as response DTO/schema
  const statusShortcut = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders -> 201',
    'Request DTO: CreateOrderRequest',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  const resShortcut = wf.evaluateApiReadiness(statusShortcut);
  assert.strictEqual(resShortcut.status, 'PARTIAL');
  assert.ok(resShortcut.missing.some((m) => /response DTO\/schema/i.test(m)));

  // 2. Explicit no-body response (204 No Content) IS accepted
  const noBody204 = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: DELETE',
    'Route: /api/orders/:id',
    'Path parameters: id (uuid)',
    'Response: none (204 No Content)',
    'Validation: id must be valid UUID',
    'Errors: 404 NOT_FOUND',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(noBody204).status, 'AGREED');

  // 3. GET with Query parameters and explicit Request: none IS accepted
  const getWithQuery = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: GET',
    'Route: /api/orders',
    'Query parameters: page (number, optional), limit (number, optional)',
    'Response DTO: OrderListResponse',
    'Validation: limit <= 100',
    'Errors: 401 UNAUTHORIZED',
    'Authentication: Session cookie',
    'Unresolved decisions: none',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(getWithQuery).status, 'AGREED');

  // 4. Missing Authentication or Validation downgrades AGREED to PARTIAL
  const missingAuth = noBody204.replace('Authentication: Bearer token\n', '');
  const resNoAuth = wf.evaluateApiReadiness(missingAuth);
  assert.strictEqual(resNoAuth.status, 'PARTIAL');
  assert.ok(resNoAuth.missing.includes('authentication/authorization'));

  const missingVal = noBody204.replace('Validation: id must be valid UUID\n', '');
  const resNoVal = wf.evaluateApiReadiness(missingVal);
  assert.strictEqual(resNoVal.status, 'PARTIAL');
  assert.ok(resNoVal.missing.includes('validation rules'));

  // 5. Multi-endpoint Section 7: endpoint #1 complete, endpoint #2 missing Response DTO -> PARTIAL
  const multiEndpoint = [
    'API status: AGREED',
    'Interface: HTTP',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
    '',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    '',
    'Method: GET',
    'Route: /api/orders/:id -> 200',
    'Path parameters: id (uuid)',
    'Validation: id must be UUID',
    'Errors: 404 NOT_FOUND',
  ].join('\n');
  const resMulti = wf.evaluateApiReadiness(multiEndpoint);
  assert.strictEqual(resMulti.status, 'PARTIAL');
  assert.ok(resMulti.missing.some((m) => /endpoint #2.*response DTO\/schema/i.test(m)));

  // 6. Non-HTTP interface missing error/failure behavior is downgraded to PARTIAL
  const cliNoErr = [
    'API status: AGREED',
    'Interface: CLI',
    'Input: --config path',
    'Output: JSON report',
    'Unresolved decisions: none',
  ].join('\n');
  const resCliNoErr = wf.evaluateApiReadiness(cliNoErr);
  assert.strictEqual(resCliNoErr.status, 'PARTIAL');
  assert.ok(resCliNoErr.missing.includes('error/failure behavior'));

  // 7. Complete non-HTTP interface with error behavior passes
  const cliComplete = `${cliNoErr}\nErrors: exit code 1 on invalid config`;
  assert.strictEqual(wf.evaluateApiReadiness(cliComplete).status, 'AGREED');

  // 8. Incomplete API contract blocks parallel Phase 2 in both schedule and resume
  const badApiContractBody = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${statusShortcut}\n`;
    if (n === 8) return '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/\n';
    if (n === 9) return '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/\n';
    if (n === 12) {
      return [
        '## 12. Atomic tasks, dependencies, completion checks',
        'Task graph:',
        '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
        '- T2 | frontend-engineer | deps: none | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
      ].join('\n') + '\n';
    }
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');
  const revBadApi = wf.computeContractRevision(badApiContractBody);
  const badApiWs = writeWs({
    'docs/task-contract.md': makeContract(badApiContractBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revBadApi}`, `Approval: approved (${revBadApi}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const badApiState = wf.parseWorkflowState(fs.readFileSync(path.join(badApiWs, 'docs/task-contract.md'), 'utf8'));
  const sBadApi = wf.computeSchedule(badApiState, badApiWs);
  const rBadApi = wf.computeResumeAction(badApiWs);
  assert.strictEqual(sBadApi.parallelEligible, false);
  assert.deepStrictEqual(sBadApi.agents, ['backend-engineer']);
  assert.strictEqual(rBadApi.action, 'RUN_PHASE_2_WORKERS');
  assert.deepStrictEqual(rBadApi.agents, ['backend-engineer']);
});

test('parser handles real-world native LLM Markdown formatting (bullet+bold fields and backtick-wrapped task rows)', () => {
  const nativeStyledBody = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) {
      return [
        '## 7. API contract',
        '- **API status**: AGREED',
        '- **Interface**: HTTP',
        '- **Method**: `POST`',
        '- **Route**: `/api/orders`',
        '- **Authentication**: Bearer token',
        '- **Request DTO**: `CreateOrderRequest`',
        '- **Response DTO**: `OrderResponse`',
        '- **Validation**: quantity > 0',
        '- **Errors**: 400 `VALIDATION_ERROR`',
        '- **Unresolved decisions**: none',
      ].join('\n') + '\n';
    }
    if (n === 8) {
      return [
        '## 8. Backend ownership + allowed paths',
        '- **Owner**: `backend-engineer`',
        '- **Allowed write paths**:',
        '  - `src/orders/`',
        '  - `test/orders.test.js`',
        '- **Responsibilities**: Implement validation fix.',
      ].join('\n') + '\n';
    }
    if (n === 9) {
      return [
        '## 9. Frontend ownership + allowed paths',
        '- **Owner**: `NOT_APPLICABLE`',
        '- **Allowed write paths**: none',
      ].join('\n') + '\n';
    }
    if (n === 11) return '## 11. Shared files + one owner per file\nNone.\n';
    if (n === 12) {
      return [
        '## 12. Atomic tasks, dependencies, completion checks',
        'Task graph:',
        '- `T1 | backend-engineer | deps: none | paths: src/orders/createOrder.js, test/orders.test.js | ac: AC-1 | check: npm test`',
      ].join('\n') + '\n';
    }
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  const parsed = wf.parseContractDependencies(nativeStyledBody);
  assert.strictEqual(parsed.apiReadiness, 'AGREED');
  assert.strictEqual(parsed.apiComplete, true);
  assert.deepStrictEqual(parsed.apiMissing, []);
  assert.strictEqual(parsed.ownership.hasCanonicalOwnership, true);
  assert.deepStrictEqual(parsed.ownership.backendExclusive, ['src/orders/', 'test/orders.test.js']);
  assert.strictEqual(parsed.tasks.length, 1);
  assert.strictEqual(parsed.tasks[0].check, 'npm test');
  assert.deepStrictEqual(parsed.problems, []);
});

test('canonical Task ID normalization prevents case collisions across Task graph, Workflow State, schedule, and resume', () => {
  assert.strictEqual(wf.normalizeTaskId('t1'), 'T1');
  assert.strictEqual(wf.normalizeTaskId('T-01'), 'T-01');
  assert.strictEqual(wf.normalizeTaskId('task_01'), 'TASK_01');
  assert.notStrictEqual(wf.normalizeTaskId('T1'), wf.normalizeTaskId('T-1'));

  const fullApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  const makeBody = (sec12) => Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${fullApi}\n`;
    if (n === 8) return '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/\n';
    if (n === 9) return '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/\n';
    if (n === 12) return `## 12. Atomic tasks, dependencies, completion checks\n${sec12}\n`;
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  // 1. T1 and t1 collision in Task graph is rejected in both schedule and resume
  const collisionBody = makeBody([
    'Task graph:',
    '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
    '- t1 | backend-engineer | deps: none | paths: src/api/export.js | ac: AC-2 | check: npm test',
  ].join('\n'));
  const revCol = wf.computeContractRevision(collisionBody);
  const colWs = writeWs({
    'docs/task-contract.md': makeContract(collisionBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revCol}`, `Approval: approved (${revCol}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const colState = wf.parseWorkflowState(fs.readFileSync(path.join(colWs, 'docs/task-contract.md'), 'utf8'));
  assert.strictEqual(wf.computeSchedule(colState, colWs).decision, 'BLOCKED');
  assert.ok(wf.computeSchedule(colState, colWs).blockedBy.some((b) => /duplicate task ID.*normalization/i.test(b)));
  assert.strictEqual(wf.computeResumeAction(colWs).action, 'BLOCKED_DEPENDENCY_ERROR');

  // 2. Duplicate dependency with case variation (deps: T1, t1) is rejected
  const dupDepBody = makeBody([
    'Task graph:',
    '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
    '- T2 | frontend-engineer | deps: T1, t1 | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
  ].join('\n'));
  assert.ok(wf.parseContractDependencies(dupDepBody).problems.some((p) => /duplicate dependency/i.test(p)));

  // 3. Circular dependency with case variation (T1 -> t2, T2 -> t1) is detected
  const cycCaseBody = makeBody([
    'Task graph:',
    '- T1 | backend-engineer | deps: t2 | paths: src/api/orders.js | ac: AC-1 | check: npm test',
    '- T2 | frontend-engineer | deps: t1 | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
  ].join('\n'));
  assert.ok(wf.parseContractDependencies(cycCaseBody).problems.some((p) => /circular dependency/i.test(p)));

  // 4. Canonical dependency match (deps: t1 matches T1) + Workflow State lowercase t1 unblocks Frontend without relaunching IN_PROGRESS Backend
  const canonBody = makeBody([
    'Task graph:',
    '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
    '- T-1 | backend-engineer | deps: none | paths: src/api/health.js | ac: AC-2 | check: npm test',
    '- T2 | frontend-engineer | deps: t1 | paths: src/ui/Orders.jsx | ac: AC-3 | check: npm run build',
  ].join('\n'));
  const revCanon = wf.computeContractRevision(canonBody);
  const canonWs = writeWs({
    'docs/task-contract.md': makeContract(canonBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revCanon}`, `Approval: approved (${revCanon}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
      'Tasks:',
      '- t1 | backend-engineer | COMPLETED | src/api/orders.js',
      '- T-1 | backend-engineer | IN_PROGRESS | src/api/health.js',
    ].join('\n')),
  });
  const canonState = wf.parseWorkflowState(fs.readFileSync(path.join(canonWs, 'docs/task-contract.md'), 'utf8'));
  const sCanon = wf.computeSchedule(canonState, canonWs);
  const rCanon = wf.computeResumeAction(canonWs);
  assert.strictEqual(sCanon.decision, 'RUN');
  assert.deepStrictEqual(sCanon.agents, ['frontend-engineer']);
  assert.deepStrictEqual(sCanon.waitingFor, ['backend-engineer']);
  assert.strictEqual(rCanon.action, 'RUN_PHASE_2_WORKERS');
  assert.deepStrictEqual(rCanon.agents, ['frontend-engineer']);

  // 5. Workflow State T1 + t1 collision is BLOCKED, and owner mismatch after normalization is BLOCKED
  const wsCollisionState = wf.parseWorkflowState(makeContract(canonBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revCanon}`, `Approval: approved (${revCanon}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    'Tasks:',
    '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
    '- t1 | backend-engineer | IN_PROGRESS | src/api/orders.js',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(wsCollisionState).decision, 'BLOCKED');

  const ownerMismatchLowerState = wf.parseWorkflowState(makeContract(canonBody, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revCanon}`, `Approval: approved (${revCanon}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    'Tasks:',
    '- t1 | frontend-engineer | COMPLETED | src/api/orders.js',
  ].join('\n')));
  assert.strictEqual(wf.computeSchedule(ownerMismatchLowerState).decision, 'BLOCKED');
});

test('Task graph requires explicit paths or justified paths: none and fails closed on missing/empty/placeholder paths', () => {
  const fullApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  const makeBody = (sec12) => Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${fullApi}\n`;
    if (n === 8) return '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/\n';
    if (n === 9) return '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/\n';
    if (n === 12) return `## 12. Atomic tasks, dependencies, completion checks\n${sec12}\n`;
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');

  // 1. paths: none WITH explicit reason is valid
  const nonWritingOk = makeBody([
    'Task graph:',
    '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
    '- T2 | frontend-engineer | deps: T1 | paths: none | reason: Architecture review only; no repository files modified | ac: AC-2 | check: document review',
  ].join('\n'));
  const parsedOk = wf.parseContractDependencies(nonWritingOk);
  assert.strictEqual(parsedOk.problems.length, 0, `unexpected problems: ${parsedOk.problems.join('; ')}`);
  assert.strictEqual(parsedOk.tasks[1].nonWriting, true);

  // 2. paths: none WITHOUT reason fails closed
  const nonWritingNoReason = makeBody('Task graph:\n- T1 | backend-engineer | deps: none | paths: none | ac: AC-1 | check: npm test');
  assert.ok(wf.parseContractDependencies(nonWritingNoReason).problems.some((p) => /paths: none without an explicit non-writing reason/i.test(p)));

  // 3. Missing paths field fails closed in both schedule and resume
  const missingPathsBody = makeBody('Task graph:\n- T1 | backend-engineer | deps: none | ac: AC-1 | check: npm test');
  const revMissing = wf.computeContractRevision(missingPathsBody);
  const missingWs = writeWs({
    'docs/task-contract.md': makeContract(missingPathsBody, [
      'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${revMissing}`, `Approval: approved (${revMissing}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const missingState = wf.parseWorkflowState(fs.readFileSync(path.join(missingWs, 'docs/task-contract.md'), 'utf8'));
  assert.strictEqual(wf.computeSchedule(missingState, missingWs).decision, 'BLOCKED');
  assert.strictEqual(wf.computeResumeAction(missingWs).action, 'BLOCKED_DEPENDENCY_ERROR');

  // 4. Empty paths: and placeholder paths: TBD fail closed
  const emptyPaths = makeBody('Task graph:\n- T1 | backend-engineer | deps: none | paths: | ac: AC-1 | check: npm test');
  assert.ok(wf.parseContractDependencies(emptyPaths).problems.some((p) => /empty paths/i.test(p)));

  const tbdPaths = makeBody('Task graph:\n- T1 | backend-engineer | deps: none | paths: TBD | ac: AC-1 | check: npm test');
  assert.ok(wf.parseContractDependencies(tbdPaths).problems.some((p) => /placeholder paths/i.test(p)));

  // 5. Duplicate path inside same task fails closed
  const dupPaths = makeBody('Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/orders.js, ./src/api/orders.js | ac: AC-1 | check: npm test');
  assert.ok(wf.parseContractDependencies(dupPaths).problems.some((p) => /duplicate path/i.test(p)));
});

test('strict API NOT_APPLICABLE requires explicit non-placeholder Reason and rejects interface contradictions', () => {
  // 1. Valid explicit Reason and valid inline reason
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason: Internal documentation update only; no API changed.').status, 'NOT_APPLICABLE');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE — No external or internal API interface is created or modified.').status, 'NOT_APPLICABLE');

  // 2. Missing Reason, empty Reason, placeholder Reason, or plain unrelated line rejected
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nSome unrelated prose line without Reason label.').status, 'UNRESOLVED');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason:').status, 'UNRESOLVED');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason: TBD').status, 'UNRESOLVED');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason: none').status, 'UNRESOLVED');
  assert.strictEqual(wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason: N/A').status, 'UNRESOLVED');

  // 3. Contradiction: NOT_APPLICABLE alongside declared HTTP Method/Route fails closed
  const contra = wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nReason: No API involved.\nMethod: POST\nRoute: /api/orders');
  assert.strictEqual(contra.status, 'UNRESOLVED');
  assert.match(contra.reason, /contradicts declared API interface/i);

  const contraNoReason = wf.evaluateApiReadiness('API status: NOT_APPLICABLE\nInterface: HTTP\nMethod: POST\nRoute: /api/orders');
  assert.strictEqual(contraNoReason.status, 'UNRESOLVED');
  assert.match(contraNoReason.reason, /contradicts declared API interface/i);
});

test('strict multi-endpoint isolation, heading/shorthand grammar, path params, and response/no-body semantics', () => {
  // 1. Two endpoints under ### headings with shared global Authentication pass AGREED
  const twoHeadingEndpoints = [
    'API status: AGREED',
    'Interface: HTTP',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
    '',
    '### Endpoint: Create Order',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    '',
    '### Endpoint: Get Order',
    'Method: GET',
    'Route: /api/orders/:id',
    'Path parameters: id (uuid)',
    'Response DTO: OrderDetailResponse',
    'Validation: id must be valid UUID',
    'Errors: 404 NOT_FOUND',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(twoHeadingEndpoints).status, 'AGREED');

  // 2. Endpoint isolation: removing Validation or Errors from endpoint #2 fails (never inherited from endpoint #1)
  const ep2MissingVal = twoHeadingEndpoints.replace('Validation: id must be valid UUID\n', '');
  const rNoVal = wf.evaluateApiReadiness(ep2MissingVal);
  assert.strictEqual(rNoVal.status, 'PARTIAL');
  assert.ok(rNoVal.missing.some((m) => /endpoint #2: validation rules/i.test(m)));

  const ep2MissingErr = twoHeadingEndpoints.replace('Errors: 404 NOT_FOUND', '');
  const rNoErr = wf.evaluateApiReadiness(ep2MissingErr);
  assert.strictEqual(rNoErr.status, 'PARTIAL');
  assert.ok(rNoErr.missing.some((m) => /endpoint #2: error behavior/i.test(m)));

  // 3. Missing path parameter declaration for `:id` route fails
  const ep2MissingParam = twoHeadingEndpoints.replace('Path parameters: id (uuid)\n', 'Request: none\n');
  const rNoParam = wf.evaluateApiReadiness(ep2MissingParam);
  assert.strictEqual(rNoParam.status, 'PARTIAL');
  assert.ok(rNoParam.missing.some((m) => /endpoint #2: path parameters/i.test(m)));

  // 4. Shorthand multi-endpoint grammar (POST /a + DELETE /a/:id)
  const shorthandMulti = [
    'API status: AGREED',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
    '',
    'POST /api/items',
    'Request DTO: CreateItemRequest',
    'Response DTO: ItemResponse',
    'Validation: name required',
    'Errors: 400 VALIDATION_ERROR',
    '',
    'DELETE /api/items/:id',
    'Path parameters: id (uuid)',
    'Response: none',
    'Success: 204 No Content',
    'Validation: id must be UUID',
    'Errors: 404 NOT_FOUND',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(shorthandMulti).status, 'AGREED');

  // 5. Bare "Response: none" without 204/no-body status is rejected
  const bareNone = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: DELETE',
    'Route: /api/items/:id',
    'Path parameters: id (uuid)',
    'Response: none',
    'Validation: id must be UUID',
    'Errors: 404 NOT_FOUND',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  const rBareNone = wf.evaluateApiReadiness(bareNone);
  assert.strictEqual(rBareNone.status, 'PARTIAL');
  assert.ok(rBareNone.missing.some((m) => /no-body status/i.test(m)));

  // 6. Contradictory Response DTO + 204 No Content is rejected
  const contra204 = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: DELETE',
    'Route: /api/items/:id',
    'Path parameters: id (uuid)',
    'Response DTO: DeletedItemResponse',
    'Success: 204 No Content',
    'Validation: id must be UUID',
    'Errors: 404 NOT_FOUND',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  const rContra204 = wf.evaluateApiReadiness(contra204);
  assert.strictEqual(rContra204.status, 'PARTIAL');
  assert.ok(rContra204.missing.some((m) => /contradictory response DTO with 204/i.test(m)));

  // 7. Response: TBD, Response: undefined, and bare Errors: 400 are rejected
  assert.strictEqual(wf.evaluateApiReadiness(bareNone.replace('Response: none', 'Response: undefined')).status, 'PARTIAL');
  assert.strictEqual(wf.evaluateApiReadiness(bareNone.replace('Response: none', 'Response: TBD')).status, 'PARTIAL');
  assert.strictEqual(wf.evaluateApiReadiness(twoHeadingEndpoints.replace('Errors: 404 NOT_FOUND', 'Errors: 404')).status, 'PARTIAL');
});

test('workflow-check.js --compact outputs concise decision JSON for resume, schedule, and timing without changing decisions', () => {
  const body = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return '## 7. API contract\nAPI status: NOT_APPLICABLE\nReason: Internal backend utility only.\n';
    if (n === 8) return '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/\n';
    if (n === 12) return '## 12. Atomic tasks, dependencies, completion checks\nTask graph:\n- T1 | backend-engineer | deps: none | paths: src/api/util.js | ac: AC-1 | check: npm test\n';
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');
  const rev = wf.computeContractRevision(body);
  const ws = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2', 'Mode: lean', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
      'Routing:',
      '- pm-architect | REQUIRED | owns contract',
      '- researcher | NOT_APPLICABLE | internal utility',
      '- ui-ux-designer | NOT_APPLICABLE | no UI',
      '- seo-specialist | NOT_APPLICABLE | no public page',
      '- backend-engineer | REQUIRED | implements util',
      '- frontend-engineer | NOT_APPLICABLE | backend only',
      '- spec-compliance-reviewer | REQUIRED | mandatory',
      '- quality-unslop-reviewer | REQUIRED | mandatory',
      '- qa-engineer | REQUIRED | mandatory',
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- frontend-engineer | - | - | - | NOT_APPLICABLE | native',
    ].join('\n')),
  });
  const contractFile = path.join(ws, 'docs', 'task-contract.md');

  const resFull = spawnSync(process.execPath, [WF_SCRIPT, 'resume', ws], { encoding: 'utf8' });
  const resCmp = spawnSync(process.execPath, [WF_SCRIPT, 'resume', ws, '--compact'], { encoding: 'utf8' });
  assert.strictEqual(resCmp.status, 0);
  const rFullObj = JSON.parse(resFull.stdout);
  const rCmpObj = JSON.parse(resCmp.stdout);
  assert.strictEqual(rCmpObj.action, rFullObj.action);
  assert.strictEqual(rCmpObj.phase, 'PHASE_2');
  assert.strictEqual(rCmpObj.mode, 'lean');
  assert.ok(Buffer.byteLength(resCmp.stdout) < Buffer.byteLength(resFull.stdout) * 0.35, 'compact resume saves >65% bytes');

  const schFull = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', ws], { encoding: 'utf8' });
  const schCmp = spawnSync(process.execPath, [WF_SCRIPT, 'schedule', ws, '--compact'], { encoding: 'utf8' });
  assert.strictEqual(schCmp.status, 0);
  assert.strictEqual(JSON.parse(schCmp.stdout).decision, JSON.parse(schFull.stdout).decision);
  assert.ok(Buffer.byteLength(schCmp.stdout) < Buffer.byteLength(schFull.stdout));

  const timFull = spawnSync(process.execPath, [WF_SCRIPT, 'timing', contractFile], { encoding: 'utf8' });
  const timCmp = spawnSync(process.execPath, [WF_SCRIPT, 'timing', contractFile, '--compact'], { encoding: 'utf8' });
  assert.strictEqual(timCmp.status, 0);
  assert.strictEqual(JSON.parse(timCmp.stdout).activeUnionMs, JSON.parse(timFull.stdout).activeUnionMs);
  assert.ok(Buffer.byteLength(timCmp.stdout) < Buffer.byteLength(timFull.stdout));

  const valFull = spawnSync(process.execPath, [WF_SCRIPT, 'validate', 'task-contract', contractFile], { encoding: 'utf8' });
  const valCmp = spawnSync(process.execPath, [WF_SCRIPT, 'validate', 'task-contract', contractFile, '--compact'], { encoding: 'utf8' });
  assert.strictEqual(valCmp.status, 0);
  const vCmpObj = JSON.parse(valCmp.stdout);
  assert.strictEqual(vCmpObj.ok, true);
  assert.match(vCmpObj.sha256, /^[a-f0-9]{12}$/);
  assert.ok(Buffer.byteLength(valCmp.stdout) < Buffer.byteLength(valFull.stdout), 'compact validate is smaller than full validate');
});

test('API contract validation enforces duplicate endpoints, exact path param names, HTTP method semantics, and strict non-HTTP schemas', () => {
  // 1. Duplicate endpoint detection (including trailing slash and param alias :id vs {orderId})
  const dupEndpoints = [
    'API status: AGREED',
    'Interface: HTTP',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
    '',
    '### Endpoint: Get Order A',
    'Method: GET',
    'Route: /api/orders/:id',
    'Path parameters: id (uuid)',
    'Response DTO: OrderResponse',
    'Validation: id must be uuid',
    'Errors: 404 NOT_FOUND',
    '',
    '### Endpoint: Get Order B',
    'Method: GET',
    'Route: /api/orders/{orderId}/',
    'Path parameters: orderId (uuid)',
    'Response DTO: OrderResponseV2',
    'Validation: orderId must be uuid',
    'Errors: 404 NOT_FOUND',
  ].join('\n');
  const rDup = wf.evaluateApiReadiness(dupEndpoints);
  assert.strictEqual(rDup.status, 'PARTIAL');
  assert.ok(rDup.missing.some((m) => /duplicate endpoint declaration/i.test(m)));

  // 2. Exact path parameter name matching (/api/orders/:orderId/items/:itemId)
  const missingParamName = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: GET',
    'Route: /api/orders/:orderId/items/:itemId',
    'Path parameters: id (uuid)',
    'Response DTO: OrderItemResponse',
    'Validation: ids must be uuid',
    'Errors: 404 NOT_FOUND',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  const rMissingParam = wf.evaluateApiReadiness(missingParamName);
  assert.strictEqual(rMissingParam.status, 'PARTIAL');
  assert.ok(rMissingParam.missing.some((m) => /undocumented path parameter.*orderId.*itemId/i.test(m)));

  const exactParamNames = missingParamName.replace('Path parameters: id (uuid)', 'Path parameters: orderId (uuid), itemId (uuid)');
  const rExact = wf.evaluateApiReadiness(exactParamNames);
  assert.strictEqual(rExact.status, 'AGREED');
  assert.deepStrictEqual(rExact.endpoints, [{ method: 'GET', route: '/api/orders/:orderId/items/:itemId' }]);

  // 3. HTTP method semantics: GET with Request body rejected; HEAD with Response DTO rejected; HEAD with Response: none accepted
  const getWithBody = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: GET',
    'Route: /api/orders',
    'Request body: OrderFilterBody',
    'Response DTO: OrderListResponse',
    'Validation: limit <= 100',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(getWithBody).status, 'PARTIAL');
  assert.ok(wf.evaluateApiReadiness(getWithBody).missing.some((m) => /GET endpoint must not declare a Request body/i.test(m)));

  const headWithDto = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: HEAD',
    'Route: /api/orders/:id',
    'Path parameters: id (uuid)',
    'Response DTO: OrderResponse',
    'Validation: id must be uuid',
    'Errors: 404 NOT_FOUND',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(headWithDto).status, 'PARTIAL');
  assert.ok(wf.evaluateApiReadiness(headWithDto).missing.some((m) => /HEAD endpoint must not declare a response body/i.test(m)));

  const headValid = headWithDto.replace('Response DTO: OrderResponse', 'Response: none');
  assert.strictEqual(wf.evaluateApiReadiness(headValid).status, 'AGREED');

  // 4. Unsupported HTTP method and route missing leading slash rejected explicitly
  const badMethodRoute = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: FETCH',
    'Route: api/orders',
    'Request: none',
    'Response DTO: OrderResponse',
    'Validation: none required',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');
  const rBadMR = wf.evaluateApiReadiness(badMethodRoute);
  assert.strictEqual(rBadMR.status, 'PARTIAL');
  assert.ok(rBadMR.missing.some((m) => /unsupported HTTP method/i.test(m)));
  assert.ok(rBadMR.missing.some((m) => /must start with \//i.test(m)));

  // 5. Non-HTTP prose fallback eliminated; multi-operation non-HTTP validated per block
  const looseCliProse = 'API status: AGREED\nInterface: CLI\nTakes input and produces output with error handling.\nUnresolved decisions: none';
  assert.strictEqual(wf.evaluateApiReadiness(looseCliProse).status, 'PARTIAL');

  const multiNonHttp = [
    'API status: AGREED',
    'Interface: Event',
    'Unresolved decisions: none',
    '',
    '### Event: order.created',
    'Payload: OrderCreatedEvent { orderId: string, quantity: number }',
    'Output: ACK / dead-letter on schema mismatch',
    'Errors: INVALID_PAYLOAD routed to dlq.orders',
    '',
    '### Event: order.cancelled',
    'Payload: OrderCancelledEvent { orderId: string }',
    'Output: ACK',
  ].join('\n');
  const rMultiNonHttp = wf.evaluateApiReadiness(multiNonHttp);
  assert.strictEqual(rMultiNonHttp.status, 'PARTIAL');
  assert.ok(rMultiNonHttp.missing.some((m) => /operation #2: error\/failure behavior/i.test(m)));

  const multiNonHttpComplete = `${multiNonHttp}\nErrors: ORDER_NOT_FOUND logged and acked`;
  assert.strictEqual(wf.evaluateApiReadiness(multiNonHttpComplete).status, 'AGREED');
});

test('dependency scheduling enforces per-task failure propagation, task-order violations, transitive specialist overlaps, phase-gated worker overlaps, and readyTasks', () => {
  const fullApi = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: POST',
    'Route: /api/orders',
    'Request DTO: CreateOrderRequest',
    'Response DTO: OrderResponse',
    'Validation: quantity > 0',
    'Errors: 400 VALIDATION_ERROR',
    'Authentication: Bearer token',
    'Unresolved decisions: none',
  ].join('\n');

  const body = Array.from({ length: 15 }, (_, i) => {
    const n = i + 1;
    if (n === 7) return `## 7. API contract\n${fullApi}\n`;
    if (n === 8) return '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/\n';
    if (n === 9) return '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/\n';
    if (n === 12) {
      return [
        '## 12. Atomic tasks, dependencies, completion checks',
        'Specialist dependencies:',
        '- ui-ux-designer | deps: researcher',
        '- seo-specialist | deps: ui-ux-designer',
        'Task graph:',
        '- T1 | backend-engineer | deps: none | paths: src/api/orders.js | ac: AC-1 | check: npm test',
        '- T2 | frontend-engineer | deps: T1 | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
        '- T3 | backend-engineer | deps: none | paths: src/api/export.js | ac: AC-3 | check: npm test',
      ].join('\n') + '\n';
    }
    return `## ${n}. Section ${n}\nDetails for section ${n}.\n`;
  }).join('\n');
  const rev = wf.computeContractRevision(body);

  // 1. Per-task failure propagation: Backend is IN_PROGRESS on T3, but T1 is FAILED -> BLOCKED with explicit blocker
  const failedTaskState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
    'Tasks:',
    '- T1 | backend-engineer | FAILED | src/api/orders.js',
    '- T3 | backend-engineer | IN_PROGRESS | src/api/export.js',
  ].join('\n')));
  const sFailedTask = wf.computeSchedule(failedTaskState);
  assert.strictEqual(sFailedTask.decision, 'BLOCKED');
  assert.ok(sFailedTask.blockedBy.some((b) => /T2.*blocked by prerequisite task.*T1.*FAILED/i.test(b)));
  assert.deepStrictEqual(sFailedTask.explanation.waitingDeps, ['T2->T1']);

  // 2. Task dependency-order violation: T2 COMPLETED while prerequisite T1 is IN_PROGRESS -> BLOCKED
  const orderViolationState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | - | IN_PROGRESS | native',
    'Tasks:',
    '- T1 | backend-engineer | IN_PROGRESS | src/api/orders.js',
    '- T2 | frontend-engineer | COMPLETED | src/ui/Orders.jsx',
  ].join('\n')));
  const sOrderViol = wf.computeSchedule(orderViolationState);
  assert.strictEqual(sOrderViol.decision, 'BLOCKED');
  assert.ok(sOrderViol.blockedBy.some((b) => /cannot be COMPLETED while prerequisite task "T1" is IN_PROGRESS/i.test(b)));

  // 3. Valid per-task unblocking exposes deterministic readyTasks ['T2'] and permits timing overlap
  const validOverlapState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:06:00Z | IN_PROGRESS | native',
    'Tasks:',
    '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
    '- T3 | backend-engineer | IN_PROGRESS | src/api/export.js',
  ].join('\n')));
  const sReady = wf.computeSchedule(validOverlapState);
  assert.strictEqual(sReady.decision, 'RUN');
  assert.deepStrictEqual(sReady.agents, ['frontend-engineer']);
  assert.deepStrictEqual(sReady.explanation.readyTasks, ['T2']);

  // Timing with T1 COMPLETED permits Backend + Frontend overlap in PHASE_2
  const timingAllowedState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_2', 'Mode: standard', `Contract revision: ${rev}`, `Approval: approved (${rev}, turn 2)`,
    'Agents:',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:06:00Z | COMPLETED | native',
    '- frontend-engineer | fe-1 | 2026-12-15T10:04:00Z | 2026-12-15T10:07:00Z | COMPLETED | native',
    'Tasks:',
    '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
  ].join('\n')));
  const tAllowed = wf.computeTiming(timingAllowedState);
  assert.deepStrictEqual(tAllowed.allowedParallelPairs, [['backend-engineer', 'frontend-engineer']]);
  assert.deepStrictEqual(tAllowed.unexpectedOverlaps, []);

  // 4. Transitive specialist dependency (seo -> ui-ux -> researcher) rejects (researcher, seo-specialist) overlap
  const transitiveSpecState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1', 'Mode: standard', `Contract revision: ${rev}`, 'Approval: pending',
    'Agents:',
    '- researcher | r-1 | 2026-12-15T10:01:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    '- seo-specialist | seo-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:04:00Z | COMPLETED | native',
  ].join('\n')));
  const tTrans = wf.computeTiming(transitiveSpecState);
  assert.deepStrictEqual(tTrans.allowedParallelPairs, []);
  assert.deepStrictEqual(tTrans.unexpectedOverlaps, [['researcher', 'seo-specialist']]);

  // 5. Phase-gated worker overlap: Backend + Frontend overlapping in PHASE_1 is unexpected
  const earlyWorkersState = wf.parseWorkflowState(makeContract(body, [
    'Phase: PHASE_1', 'Mode: standard', `Contract revision: ${rev}`, 'Approval: pending',
    'Agents:',
    '- backend-engineer | be-1 | 2026-12-15T10:02:00Z | 2026-12-15T10:05:00Z | COMPLETED | native',
    '- frontend-engineer | fe-1 | 2026-12-15T10:03:00Z | 2026-12-15T10:06:00Z | COMPLETED | native',
    'Tasks:',
    '- T1 | backend-engineer | COMPLETED | src/api/orders.js',
  ].join('\n')));
  const tEarly = wf.computeTiming(earlyWorkersState);
  assert.deepStrictEqual(tEarly.allowedParallelPairs, []);
  assert.deepStrictEqual(tEarly.unexpectedOverlaps, [['backend-engineer', 'frontend-engineer']]);
});

test('Task graph rejects duplicate fields, normalized alias collisions, and malformed segments', () => {
  const mkSec12 = (rows) => Array.from({ length: 14 }, (_, i) => {
    const n = i + 1;
    if (n === 8) return '## 8. Backend ownership\nAllowed write paths:\n- src/api/\n';
    if (n === 12) return `## 12. Atomic tasks\nTask graph:\n${rows.join('\n')}\n`;
    return `## ${n}. Section ${n}\nDetails.\n`;
  }).join('\n');

  const dupDeps = wf.parseContractDependencies(mkSec12([
    '- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test',
    '- T2 | backend-engineer | deps: T1 | deps: none | paths: src/api/b.js | ac: AC-1 | check: npm test',
  ]));
  assert.ok(dupDeps.problems.some((p) => /T2 declares duplicate "deps" field/.test(p)));

  const aliasCollision = wf.parseContractDependencies(mkSec12([
    '- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test',
    '- T2 | backend-engineer | dep: T1 | deps: none | path: src/api/b.js | paths: src/api/c.js | ac: AC-1 | acs: AC-2 | check: npm test | completion: npm run build',
  ]));
  assert.ok(aliasCollision.problems.some((p) => /duplicate "deps" field via aliases "dep" and "deps"/.test(p)));
  assert.ok(aliasCollision.problems.some((p) => /duplicate "paths" field via aliases "path" and "paths"/.test(p)));
  assert.ok(aliasCollision.problems.some((p) => /duplicate "ac" field via aliases "ac" and "acs"/.test(p)));
  assert.ok(aliasCollision.problems.some((p) => /duplicate "check" field via aliases "check" and "completion"/.test(p)));

  const malformedSeg = wf.parseContractDependencies(mkSec12([
    '- T1 | backend-engineer | deps: none | stray-text | paths: src/api/a.js | check: npm test',
  ]));
  assert.ok(malformedSeg.problems.some((p) => /malformed segment "stray-text"/.test(p)));
});

test('API contract validation: explicit no-body status, REST protocol classification, WebSocket/IPC, and NOT_APPLICABLE contradictions', () => {
  // 1. Mentioning 204/304 in prose/notes must NOT falsely fail a 200 OK endpoint with Response DTO.
  const notesWith204 = [
    'API status: AGREED',
    'Interface: HTTP',
    'Method: PUT',
    'Route: /api/items/:id',
    'Authentication: Bearer JWT',
    'Path parameters: id (uuid)',
    'Request body: { name: string }',
    'Success status: 200 OK',
    'Response DTO: { id: string, name: string }',
    'Validation: name non-empty <= 120 chars',
    'Errors: 400 VALIDATION_ERROR, 404 NOT_FOUND',
    'Notes: Unlike DELETE (204 No Content), PUT returns the updated DTO; conditional GET may return 304.',
  ].join('\n');
  const resNotes = wf.evaluateApiReadiness(notesWith204);
  assert.strictEqual(resNotes.status, 'AGREED', `Expected AGREED, got: ${resNotes.reason}`);
  assert.strictEqual(resNotes.complete, true);

  // 2. Explicit 204 No Content with Response: none passes, while Response DTO + Success status: 204 fails.
  const valid204 = [
    'API status: AGREED',
    'Interface: REST',
    'Method: DELETE',
    'Route: /api/items/:id',
    'Authentication: Bearer JWT',
    'Path parameters: id (uuid)',
    'Request: none',
    'Success status: 204 No Content',
    'Response: none',
    'Validation: id must be valid uuid',
    'Errors: 404 NOT_FOUND',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(valid204).status, 'AGREED');

  const bad204Dto = valid204.replace('Response: none', 'Response DTO: { deleted: true }');
  const resBad204 = wf.evaluateApiReadiness(bad204Dto);
  assert.strictEqual(resBad204.status, 'PARTIAL');
  assert.ok(resBad204.missing.some((m) => /contradictory response DTO with 204/i.test(m)));

  // 3. Interface: REST without HTTP prefix still runs HTTP validation (must require Method/Route).
  const restMissingRoute = [
    'API status: AGREED',
    'Interface: REST API',
    'Input: { name: string }',
    'Output: { id: string }',
    'Errors: 400 VALIDATION_ERROR',
  ].join('\n');
  const resRest = wf.evaluateApiReadiness(restMissingRoute);
  assert.strictEqual(resRest.status, 'PARTIAL');
  assert.ok(resRest.missing.some((m) => /HTTP method and route/i.test(m)));

  // 4. Valid WebSocket and IPC contracts pass non-HTTP validation.
  const validWs = [
    'API status: AGREED',
    'Interface: WebSocket /ws/notifications',
    'Input: { type: "subscribe", channel: string }',
    'Output: { type: "event", payload: object }',
    'Errors: close 4001 UNAUTHORIZED, { type: "error", code: "BAD_FRAME" }',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(validWs).status, 'AGREED');

  const validIpc = [
    'API status: AGREED',
    'Interface: IPC channel worker:sync',
    'Input: { jobId: string }',
    'Output: { ok: boolean, syncedCount: number }',
    'Errors: { ok: false, code: "SYNC_FAILED" }',
  ].join('\n');
  assert.strictEqual(wf.evaluateApiReadiness(validIpc).status, 'AGREED');

  // 5. Contradictory NOT_APPLICABLE with concrete WebSocket or IPC interface fails closed.
  const badNaWs = 'API status: NOT_APPLICABLE\nReason: No HTTP endpoints\nInterface: WebSocket /ws/events';
  assert.strictEqual(wf.evaluateApiReadiness(badNaWs).status, 'UNRESOLVED');

  const badNaIpc = 'API status: NOT_APPLICABLE\nReason: No REST API\nInterface: IPC worker:sync';
  assert.strictEqual(wf.evaluateApiReadiness(badNaIpc).status, 'UNRESOLVED');
});

test('workflow-check check --compact, punctuation-tolerant artifact status, and full error diagnostics in compact mode', () => {
  const { spawnSync } = require('node:child_process');
  const cli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  const body = numberedDoc(14, '## 15. Risks, open questions, and Workflow State\nNone.\n');
  const rev = wf.computeContractRevision(body);
  // Trailing semicolon after NOT_APPLICABLE in Artifacts row must parse cleanly.
  const dir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: AWAITING_APPROVAL',
      'Mode: lean',
      `Contract revision: ${rev}`,
      'Approval: pending',
      'Agents:',
      '- pm-architect | pm-1 | 2026-12-15T10:00:00Z | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- researcher | - | - | - | NOT_APPLICABLE | native',
      '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
      '- seo-specialist | - | - | - | NOT_APPLICABLE | native',
      'Artifacts: research-report NOT_APPLICABLE; (backend bugfix) | ui-ux-spec NOT_APPLICABLE; (backend bugfix) | seo-spec NOT_APPLICABLE; (backend bugfix)',
    ].join('\n')),
  });

  const checkOk = spawnSync(process.execPath, [cli, 'check', dir, '--compact'], { encoding: 'utf8' });
  assert.strictEqual(checkOk.status, 0, checkOk.stdout + checkOk.stderr);
  const checkJson = JSON.parse(checkOk.stdout);
  assert.strictEqual(checkJson.ok, true);
  assert.strictEqual(checkJson.action, 'WAIT_FOR_HUMAN_APPROVAL');
  assert.strictEqual(checkJson.computedRevision, rev);
  assert.strictEqual(checkJson.decision, 'WAIT_FOR_HUMAN_APPROVAL');

  // Compact resume & timing preserve full error diagnostics on invalid state.
  const badDir = writeWs({
    'docs/task-contract.md': makeContract(body, [
      'Phase: PHASE_2',
      'Mode: lean',
      `Contract revision: ${rev}`,
      `Approval: approved (${rev}, turn 2)`,
      'Agents:',
      '- pm-architect | pm-1 | bad-timestamp | 2026-12-15T10:01:00Z | COMPLETED | native',
      '- pm-architect | pm-2 | 2026-12-15T10:02:00Z | 2026-12-15T10:03:00Z | COMPLETED | native',
    ].join('\n')),
  });
  const resumeErr = spawnSync(process.execPath, [cli, 'resume', badDir, '--compact'], { encoding: 'utf8' });
  const rJson = JSON.parse(resumeErr.stdout);
  assert.strictEqual(rJson.action, 'BLOCKED_AGENT_STATUS');
  assert.ok(Array.isArray(rJson.problems) && rJson.problems.length > 0, 'resume --compact preserves problems on error');

  const timingErr = spawnSync(process.execPath, [cli, 'timing', path.join(badDir, 'docs', 'task-contract.md'), '--compact'], { encoding: 'utf8' });
  const tJson = JSON.parse(timingErr.stdout);
  assert.ok(Array.isArray(tJson.invalidIntervals) && tJson.invalidIntervals.length > 0, 'timing --compact preserves invalidIntervals');
  assert.ok(Array.isArray(tJson.duplicateAgents) && tJson.duplicateAgents.length > 0, 'timing --compact preserves duplicateAgents');
});


test('workflow-check CLI fails closed with clear errors instead of stack traces for missing or invalid inputs', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const cli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-wf-cli-'));
  try {
    const cases = [
      { args: ['revision'], stderr: /Usage: node workflow-check\.js revision/ },
      { args: ['revision', path.join(dir, 'missing.md')], stderr: /File not found/ },
      { args: ['revision', dir], stderr: /Not a file/ },
      { args: ['validate'], stderr: /Usage: node workflow-check\.js validate/ },
      { args: ['validate', 'task-contract'], stderr: /Usage: node workflow-check\.js validate/ },
      { args: ['validate', 'task-contract', path.join(dir, 'missing.md')], stderr: /File not found/ },
      { args: ['validate', 'unknown-kind', path.join(dir, 'missing.md')], stderr: /Unknown artifact kind/ },
      { args: ['validate', 'task-contract', path.join(dir, 'missing.md'), '--bogus'], stderr: /Unknown option for validate/ },
      { args: ['hash', path.join(dir, 'missing.md')], stderr: /File not found/ },
      { args: ['timing', dir], stderr: /Not a file/ },
      { args: ['timing', path.join(dir, 'missing.md'), '--bogus'], stderr: /Unknown option for timing/ },
    ];
    for (const c of cases) {
      const res = spawnSync(process.execPath, [cli, ...c.args], { encoding: 'utf8' });
      assert.strictEqual(res.status, 1, `${c.args.join(' ')} should exit 1`);
      assert.match(res.stderr, c.stderr, `${c.args.join(' ')} stderr`);
      assert.doesNotMatch(res.stderr, /at Object\.<anonymous>|TypeError \[|ENOENT:/, `${c.args.join(' ')} must not leak a stack trace`);
    }

    const valid = path.join(dir, 'contract.md');
    fs.writeFileSync(valid, '## 1. Summary\nTest.\n', 'utf8');
    const revision = spawnSync(process.execPath, [cli, 'revision', valid], { encoding: 'utf8' });
    assert.strictEqual(revision.status, 0);
    assert.match(revision.stdout, /^rev-[a-f0-9]{12}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('workflow-check handles native LLM bold-colon fields, backtick path lists, and ## 15. Workflow State revision stability', () => {
  const sec7BoldColon = [
    '- **API status:** AGREED',
    '- **Interface:** HTTP',
    '- **Method:** GET',
    '- **Route:** `/api/notes`',
    '- **Request DTO:** none',
    '- **Response DTO:** `{ notes: [] }`',
    '- **Validation:** q trimmed, max 200 chars',
    '- **Errors:** 400 BAD_REQUEST',
    '- **Authentication:** none (internal local tool)',
    '- **Compatibility:** backward compatible',
    '- **Unresolved decisions:** none',
  ].join('\n');
  const api = wf.evaluateApiReadiness(sec7BoldColon);
  assert.strictEqual(api.status, 'AGREED');
  assert.strictEqual(api.complete, true);

  const contractBase = [
    '## 1. Summary\nSearch notes.',
    '## 7. API contract\n' + sec7BoldColon,
    '## 8. Backend ownership\n- **Allowed write paths:** `src/server.js`, `test/server.test.js`',
    '## 9. Frontend ownership\n- **Allowed write paths:** `public/index.html`, `public/app.js`',
    '## 11. Shared files\nNone.',
    '## 12. Task graph\nTask graph:\n- T1 | backend-engineer | deps: none | paths: src/server.js, test/server.test.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: none | paths: public/index.html, public/app.js | ac: AC-2 | check: npm test',
    '## 15. Workflow State\nPhase: AWAITING_APPROVAL\nContract revision: rev-000000000000\nApproval: PENDING\n',
  ].join('\n\n');

  const own = wf.parseCanonicalOwnership(contractBase);
  assert.strictEqual(own.hasCanonicalOwnership, true);
  assert.deepStrictEqual(own.backendExclusive, ['src/server.js', 'test/server.test.js']);
  assert.deepStrictEqual(own.frontendExclusive, ['public/index.html', 'public/app.js']);

  const rev1 = wf.computeContractRevision(contractBase);
  const rev2 = wf.computeContractRevision(contractBase.replace('rev-000000000000', rev1));
  assert.strictEqual(rev2, rev1, '## 15. Workflow State updates must not change contract revision');
});

test('per-agent token telemetry parses contract blocks, extracts JSONL transcripts, and preserves NOT AVAILABLE without fabrication', () => {
  const wsBlock = [
    '### Workflow State',
    'Phase: DONE',
    'Token telemetry:',
    '- pm-architect | input: 12000 | output: 1500 | cached: 4000 | total: 13500 | model: gemini-4-neon-medium',
    '- backend-engineer | input: 8000 | output: 2000 | cached: 3000 | model: gemini-4-neon-medium',
    '- researcher | NOT AVAILABLE',
  ].join('\n');
  const parsed = wf.parseTokenTelemetry(wsBlock);
  assert.strictEqual(parsed.present, true);
  assert.strictEqual(parsed.available, true);
  assert.deepStrictEqual(parsed.problems, []);
  assert.strictEqual(parsed.agents.length, 3);
  assert.strictEqual(parsed.agents[1].totalTokens, 10000, 'computes input+output when total omitted');
  assert.strictEqual(parsed.agents[2].available, false);
  assert.strictEqual(parsed.agents[2].totalTokens, null);
  assert.deepStrictEqual(parsed.unavailableAgents, ['researcher']);
  assert.deepStrictEqual(parsed.totals, {
    inputTokens: 20000,
    outputTokens: 3500,
    cachedTokens: 7000,
    totalTokens: 23500,
  });

  const jsonl = [
    JSON.stringify({ model: 'gemini-4-neon-medium', input_tokens: 10000, cache_read_tokens: 2000, output_tokens: 500 }),
    JSON.stringify({ model: 'gemini-4-neon-medium', input_tokens: 4000, cache_read_tokens: 8000, output_tokens: 300 }),
    'not-json-line',
  ].join('\n');
  const extracted = wf.extractTranscriptTelemetry(jsonl);
  assert.strictEqual(extracted.available, true);
  assert.strictEqual(extracted.model, 'gemini-4-neon-medium');
  assert.strictEqual(extracted.turns, 2);
  assert.strictEqual(extracted.inputTokens, 14000);
  assert.strictEqual(extracted.outputTokens, 800);
  assert.strictEqual(extracted.cachedTokens, 10000);
  assert.strictEqual(extracted.totalTokens, 14800);

  const empty = wf.extractTranscriptTelemetry(JSON.stringify({ step_index: 1, type: 'GENERIC' }));
  assert.strictEqual(empty.available, false);
  assert.strictEqual(empty.totalTokens, null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-tele-'));
  try {
    const tPath = path.join(dir, 'transcript.jsonl');
    fs.writeFileSync(tPath, jsonl, 'utf8');
    const cli = spawnSync(process.execPath, [WF_SCRIPT, 'telemetry', tPath, '--compact'], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stderr);
    const out = JSON.parse(cli.stdout);
    assert.strictEqual(out.kind, 'transcript');
    assert.strictEqual(out.totalTokens, 14800);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
