#!/usr/bin/env node
// Deterministic workflow state, specialist output, approval-revision, and
// resume validator for /ship-feature. Zero dependencies (Node >= 18).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VALID_PHASES = new Set([
  'PHASE_1', 'AWAITING_APPROVAL', 'PHASE_2', 'PHASE_3', 'PHASE_4', 'DONE', 'BLOCKED',
]);
const VALID_STATUSES = new Set([
  'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'NOT_APPLICABLE', 'FAILED', 'INTERRUPTED',
]);

function lf(s) {
  return String(s || '').replace(/\r\n/g, '\n');
}

// Compute a deterministic revision token over the contract body (sections 1-14,
// excluding the mutable Workflow State block so status updates do not self-invalidate).
function computeContractRevision(contractMarkdown) {
  const src = lf(contractMarkdown);
  const cut = src.search(/^###\s+Workflow State\b/m);
  const stableBody = (cut === -1 ? src : src.slice(0, cut)).trim();
  const digest = crypto.createHash('sha256').update(stableBody, 'utf8').digest('hex').slice(0, 12);
  return `rev-${digest}`;
}

function sha256Short(text) {
  return crypto.createHash('sha256').update(lf(text).trim(), 'utf8').digest('hex').slice(0, 12);
}

function countNumberedSections(markdown) {
  const src = lf(markdown);
  const found = new Set();
  for (const m of src.matchAll(/^(?:#{1,4}\s+)?(\d{1,2})\.\s+\S/gm)) {
    found.add(Number(m[1]));
  }
  return found;
}

function extractRoutes(markdown) {
  const src = lf(markdown);
  const routes = new Set();
  for (const m of src.matchAll(/(?:^|[\s`(])(\/[a-z0-9][a-z0-9/_:-]*)(?=[\s`),.;:]|$)/gim)) {
    const r = m[1].replace(/\/+$/, '') || '/';
    if (/^\/(docs|src|app|api|assets|images|static)\b/i.test(r)) continue;
    if (/\.(md|js|ts|tsx|jsx|css|json|svg|png|html)$/i.test(r)) continue;
    routes.add(r);
  }
  return [...routes].sort();
}

function extractAcIds(markdown) {
  const src = lf(markdown);
  const ids = [];
  for (const m of src.matchAll(/\b(AC(?:-(?:UX|SEO))?-\d+)\b/g)) {
    ids.push(m[1]);
  }
  return [...new Set(ids)];
}

// A negative disclaimer ("Nothing here guarantees ranking") is not a promise.
// Look at the clause before each match and ignore clear negations, unless a
// contrast word ("but", "however", "yet") flips the polarity back.
function seoPromisesRanking(text) {
  const re = /\bguarantee(?:d|s)?\s+(?:#?1|top\s+rank|first\s+page|ranking)/gi;
  for (const match of text.matchAll(re)) {
    const before = text.slice(Math.max(0, match.index - 80), match.index);
    const clause = before.split(/[.;:\n]/).pop();
    const negated = /\b(?:no|not|never|cannot|can't|nothing|none|without|isn't|aren't|doesn't|don't|won't)\b/i.test(clause)
      && !/\b(?:no doubt|not only)\b/i.test(clause);
    const contrast = /\b(?:but|however|yet)\b/i.test(clause);
    if (!negated || contrast) return true;
  }
  return false;
}

function validateArtifact(kind, markdown) {
  const src = lf(markdown).trim();
  const errors = [];
  const warnings = [];

  if (!src) {
    return { ok: false, notApplicable: false, errors: [`${kind} is empty`], warnings };
  }

  const naMarkers = {
    'research-report': /^RESEARCH:\s*NOT_APPLICABLE\b/m,
    'ui-ux-spec': /^UI\/UX:\s*NOT_APPLICABLE\b/m,
    'seo-spec': /^SEO:\s*NOT_APPLICABLE\b/m,
  };
  if (naMarkers[kind] && naMarkers[kind].test(src)) {
    const line = src.split('\n').find((l) => naMarkers[kind].test(l)) || '';
    const afterMarker = line.replace(naMarkers[kind], '').replace(/^[\s:—-]+/, '').trim();
    const hasReason = afterMarker.length > 0 || src.split('\n').filter((l) => l.trim()).length > 1;
    if (!hasReason) errors.push(`${kind} marked NOT_APPLICABLE without a reason`);
    return { ok: errors.length === 0, notApplicable: true, errors, warnings };
  }

  const expectedCounts = { 'research-report': 12, 'ui-ux-spec': 14, 'seo-spec': 14, 'task-contract': 15 };
  const expected = expectedCounts[kind];
  if (expected) {
    const nums = countNumberedSections(src);
    for (let i = 1; i <= expected; i += 1) {
      if (!nums.has(i)) errors.push(`${kind} missing required section ${i}`);
    }
  }

  if (kind === 'research-report') {
    const hasUrl = /https?:\/\/[^\s)]+/.test(src);
    const hasNotRun = /\bNOT RUN\b/.test(src);
    if (!hasUrl && !hasNotRun) {
      errors.push('research-report must include direct source URLs or an explicit NOT RUN disclosure');
    }
  }

  if (kind === 'ui-ux-spec') {
    if (!/\bAC-UX-\d+\b/.test(src)) {
      errors.push('ui-ux-spec missing measurable AC-UX-n acceptance criteria');
    }
    const codeFenceHit = /```(?:html|css|scss|jsx|tsx|vue|svelte)\b/i.test(src);
    const rawHtmlHit = /<(?:div|span|section|article|header|footer|main|nav|button|form|input|style|script)\b[^>]*>/i.test(src);
    const componentHit = /\bexport\s+(?:default\s+)?function\s+[A-Z]\w*\s*\(/.test(src);
    if (codeFenceHit || rawHtmlHit || componentHit) {
      errors.push('ui-ux-spec must not contain HTML, CSS, or frontend component code');
    }
  }

  if (kind === 'seo-spec') {
    if (!/\bAC-SEO-\d+\b/.test(src)) {
      errors.push('seo-spec missing measurable AC-SEO-n acceptance criteria');
    }
    const hasUrl = /https?:\/\/[^\s)]+/.test(src);
    const hasNotRun = /\bNOT RUN\b/.test(src);
    if (!hasUrl && !hasNotRun) {
      errors.push('seo-spec must cite official source URLs or mark checks NOT RUN');
    }
    if (seoPromisesRanking(src)) {
      errors.push('seo-spec must not promise or guarantee rankings');
    }
    if (/\b(?:search volume|monthly searches|keyword difficulty)\s*[:=]\s*\d/i.test(src)
      && !/\b(?:estimate|estimated|unknown|not available|not measured)\b/i.test(src)) {
      errors.push('seo-spec contains unattributed numeric keyword metrics without estimate/source qualification');
    }
  }

  return {
    ok: errors.length === 0,
    notApplicable: false,
    errors,
    warnings,
    sha256: sha256Short(src),
    routes: extractRoutes(src),
    acIds: extractAcIds(src),
  };
}

function parseWorkflowState(contractMarkdown) {
  const src = lf(contractMarkdown);
  const idx = src.search(/^###\s+Workflow State\b/m);
  const block = idx === -1 ? src : src.slice(idx);

  const getField = (name) => {
    const m = new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(block);
    return m ? m[1].trim() : null;
  };

  const phase = getField('Phase');
  const contractRevision = getField('Contract revision');
  const approvalRaw = getField('Approval');
  const platform = getField('Platform');

  const agents = [];
  const findings = [];
  const artifacts = {};
  let activeList = null;

  function pushAgentRow(rawRow) {
    const parts = rawRow.split('|').map((s) => s.trim());
    if (parts.length < 5) return;
    const rawName = parts[0].replace(/^[-*]\s+/, '').replace(/^`|`$/g, '').trim();
    if (/^<name>$/i.test(rawName)) return;
    const passMatch = /\(\s*pass\s*(\d+)\s*\)/i.exec(rawName);
    const baseName = rawName
      .replace(/^ship-feature:/i, '')
      .replace(/\s*\(\s*pass\s*\d+\s*\)\s*/i, '')
      .trim();
    const normName = passMatch && passMatch[1] === '2' ? `${baseName}-pass-2` : baseName;
    agents.push({
      name: normName,
      id: parts[1],
      started: parts[2],
      ended: parts[3],
      status: parts[4].split(/\s+/)[0],
      mode: parts[5] || 'unknown',
    });
  }

  function pushFindingRow(rawRow) {
    const parts = rawRow.split('|').map((s) => s.trim());
    if (parts.length < 4) return;
    const id = parts[0].replace(/^[-*]\s+/, '').trim();
    if (/^<id>$/i.test(id)) return;
    findings.push({ id, severity: parts[1], owner: parts[2], status: parts[3] });
  }

  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (!line || line === '```') { activeList = null; continue; }
    let m;
    if ((m = /^Agents?:\s*(.*)$/i.exec(line))) {
      activeList = 'agents';
      if (m[1] && m[1].includes('|')) pushAgentRow(m[1]);
      continue;
    }
    if ((m = /^Review findings?:\s*(.*)$/i.exec(line))) {
      activeList = 'findings';
      if (m[1] && m[1].includes('|')) pushFindingRow(m[1]);
      continue;
    }
    if ((m = /^Artifacts?:\s*(.*)$/i.exec(line))) {
      activeList = 'artifacts';
      const rest = m[1].trim();
      if (rest && !rest.includes('<status>')) {
        const segs = rest.split('|').map((s) => s.trim()).filter(Boolean);
        if (segs.length >= 2 && /^(research-report|ui-ux-spec|seo-spec)$/i.test(segs[0])) {
          artifacts[segs[0].toLowerCase()] = { status: segs[1].split(/\s+/)[0], detail: segs.slice(1).join(' | ') };
        } else {
          for (const seg of segs) {
            const kv = /^(research-report|ui-ux-spec|seo-spec)\s*[:=]?\s*(.+)$/i.exec(seg);
            if (kv) artifacts[kv[1].toLowerCase()] = { status: kv[2].split(/\s+/)[0], detail: kv[2] };
          }
        }
      }
      continue;
    }
    if (/^[A-Z][A-Za-z /]+:\s*/.test(line)) {
      activeList = null;
      continue;
    }
    if (activeList === 'agents' && line.includes('|')) pushAgentRow(line);
    else if (activeList === 'findings' && line.includes('|')) pushFindingRow(line);
  }

  const computedRevision = computeContractRevision(src);
  let approval = { state: 'pending', approvedRevision: null, raw: approvalRaw };
  if (approvalRaw) {
    if (/^approved\b/i.test(approvalRaw)) {
      const revMatch = /\b(rev-[a-f0-9]{6,12})\b/i.exec(approvalRaw);
      approval = {
        state: 'approved',
        approvedRevision: revMatch ? revMatch[1].toLowerCase() : null,
        raw: approvalRaw,
      };
    } else if (/^invalidated\b/i.test(approvalRaw)) {
      approval = { state: 'invalidated', approvedRevision: null, raw: approvalRaw };
    }
  }

  const revisionMismatch = Boolean(
    approval.state === 'approved'
    && approval.approvedRevision
    && approval.approvedRevision !== computedRevision
  );
  const recordedRevMatch = contractRevision ? /\b(rev-[a-f0-9]{6,12})\b/i.exec(contractRevision) : null;
  const recordedRevision = recordedRevMatch ? recordedRevMatch[1].toLowerCase() : null;
  const contractDrifted = Boolean(recordedRevision && recordedRevision !== computedRevision);

  return {
    phase,
    phaseValid: VALID_PHASES.has(phase),
    platform,
    recordedRevision,
    computedRevision,
    contractDrifted,
    approval,
    approvalValidForCurrentRevision: approval.state === 'approved' && !revisionMismatch && !contractDrifted,
    revisionMismatch,
    agents,
    artifacts,
    findings,
  };
}

function checkSpecialistConsistency({ contract, research, uiux, seo }) {
  const contradictions = [];
  const validations = {};

  if (research !== undefined && research !== null) {
    validations.research = validateArtifact('research-report', research);
    if (!validations.research.ok) contradictions.push(...validations.research.errors);
  }
  if (uiux !== undefined && uiux !== null) {
    validations.uiux = validateArtifact('ui-ux-spec', uiux);
    if (!validations.uiux.ok) contradictions.push(...validations.uiux.errors);
  }
  if (seo !== undefined && seo !== null) {
    validations.seo = validateArtifact('seo-spec', seo);
    if (!validations.seo.ok) contradictions.push(...validations.seo.errors);
  }

  // Route alignment when both UI/UX and SEO are active (not NOT_APPLICABLE).
  if (validations.uiux && !validations.uiux.notApplicable && validations.seo && !validations.seo.notApplicable) {
    const uiRoutes = new Set(validations.uiux.routes || []);
    for (const seoRoute of validations.seo.routes || []) {
      if (uiRoutes.size > 0 && !uiRoutes.has(seoRoute)) {
        contradictions.push(`SEO public route "${seoRoute}" is missing from UI/UX spec routes (${[...uiRoutes].join(', ')})`);
      }
    }
  }

  // Contract must cite active specialist specs and not duplicate AC IDs across specs.
  if (contract) {
    const src = lf(contract);
    if (validations.research && !validations.research.notApplicable && !src.includes('docs/research-report.md')) {
      contradictions.push('task-contract.md does not cite active docs/research-report.md');
    }
    if (validations.uiux && !validations.uiux.notApplicable && !src.includes('docs/ui-ux-spec.md')) {
      contradictions.push('task-contract.md does not cite active docs/ui-ux-spec.md');
    }
    if (validations.seo && !validations.seo.notApplicable && !src.includes('docs/seo-spec.md')) {
      contradictions.push('task-contract.md does not cite active docs/seo-spec.md');
    }
  }

  // Duplicate AC IDs across distinct specialist files.
  const seenAc = new Map();
  for (const [label, v] of Object.entries(validations)) {
    for (const id of v.acIds || []) {
      if (seenAc.has(id)) {
        contradictions.push(`Duplicate acceptance criterion ID ${id} in ${seenAc.get(id)} and ${label}`);
      } else {
        seenAc.set(id, label);
      }
    }
  }

  return { ok: contradictions.length === 0, contradictions, validations };
}

function findAgent(state, name) {
  return state.agents.find((a) => a.name === name) || null;
}

function computeResumeAction(workspaceDir) {
  const contractPath = path.join(workspaceDir, 'docs', 'task-contract.md');
  if (!fs.existsSync(contractPath)) {
    return { action: 'START_FRESH', reason: 'docs/task-contract.md does not exist', completedSteps: [] };
  }
  const contractText = fs.readFileSync(contractPath, 'utf8');
  const state = parseWorkflowState(contractText);
  const completedSteps = state.agents.filter((a) => a.status === 'COMPLETED').map((a) => a.name);

  const readIf = (rel) => {
    const p = path.join(workspaceDir, rel);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  };

  if (state.phase === 'DONE') {
    return { action: 'REPORT_DONE', reason: 'Workflow already completed', completedSteps, state };
  }

  // Any explicit FAILED or BLOCKED agent blocks dependent phases.
  const failed = state.agents.find((a) => a.status === 'FAILED');
  if (failed) {
    return {
      action: 'BLOCKED_FAILED_AGENT',
      reason: `Agent ${failed.name} is FAILED; dependent phases cannot start until resolved`,
      agent: failed.name,
      completedSteps,
      state,
    };
  }

  // Approval invalidation check whenever contract drifted after approval.
  if (state.revisionMismatch || (state.approval.state === 'approved' && state.contractDrifted)) {
    return {
      action: 'INVALIDATE_APPROVAL_RECHECK',
      reason: `Contract revision changed (${state.approval.approvedRevision || state.recordedRevision} -> ${state.computedRevision}); recheck specialists and require new human approval`,
      completedSteps,
      state,
    };
  }

  if (state.phase === 'PHASE_1') {
    const pm1 = findAgent(state, 'pm-architect');
    if (!pm1 || pm1.status === 'NOT_STARTED' || pm1.status === 'INTERRUPTED') {
      return { action: 'RUN_PM_PASS_1', reason: 'PM pass 1 not completed', completedSteps, state };
    }
    const specialists = [
      ['researcher', 'docs/research-report.md', 'RUN_RESEARCHER'],
      ['ui-ux-designer', 'docs/ui-ux-spec.md', 'RUN_UI_UX'],
      ['seo-specialist', 'docs/seo-spec.md', 'RUN_SEO'],
    ];
    let anySpecialistProduced = false;
    for (const [agentName, filePath, nextAct] of specialists) {
      const row = findAgent(state, agentName);
      if (row && row.status === 'NOT_APPLICABLE') continue;
      const content = readIf(filePath);
      if (row && row.status === 'COMPLETED') {
        if (!content) {
          return { action: 'BLOCKED_MISSING_ARTIFACT', reason: `${agentName} marked COMPLETED but ${filePath} is missing`, completedSteps, state };
        }
        anySpecialistProduced = true;
        continue;
      }
      return { action: nextAct, reason: `${agentName} is ${row ? row.status : 'NOT_STARTED'}`, completedSteps, state };
    }
    const pm2 = findAgent(state, 'pm-architect-pass-2') || state.agents.filter((a) => a.name === 'pm-architect')[1];
    if (anySpecialistProduced && (!pm2 || pm2.status !== 'COMPLETED')) {
      return { action: 'RUN_PM_PASS_2', reason: 'Consolidate specialist reports into final contract', completedSteps, state };
    }
    return { action: 'ENTER_APPROVAL_GATE', reason: 'Phase 1 artifacts ready for Human Approval Gate', completedSteps, state };
  }

  if (state.phase === 'AWAITING_APPROVAL') {
    return { action: 'WAIT_FOR_HUMAN_APPROVAL', reason: 'Human approval required before Phase 2', completedSteps, state };
  }

  if (state.phase === 'PHASE_2') {
    if (!state.approvalValidForCurrentRevision) {
      return { action: 'BLOCKED_UNAPPROVED', reason: 'Phase 2 cannot proceed without valid approval for current contract revision', completedSteps, state };
    }
    for (const worker of ['backend-engineer', 'frontend-engineer']) {
      const row = findAgent(state, worker);
      if (row && (row.status === 'IN_PROGRESS' || row.status === 'INTERRUPTED')) {
        return {
          action: 'BLOCKED_ASK_USER_WORKER_RESUME',
          reason: `${worker} is ${row.status}; verify existing diff and ask user before re-spawning`,
          agent: worker,
          completedSteps,
          state,
        };
      }
    }
    const backend = findAgent(state, 'backend-engineer');
    const frontend = findAgent(state, 'frontend-engineer');
    const backendDone = backend && (backend.status === 'COMPLETED' || backend.status === 'NOT_APPLICABLE');
    const frontendDone = frontend && (frontend.status === 'COMPLETED' || frontend.status === 'NOT_APPLICABLE');
    if (backendDone && frontendDone) {
      return { action: 'ENTER_PHASE_3_REVIEW', reason: 'Phase 2 workers completed', completedSteps, state };
    }
    return { action: 'RUN_PHASE_2_WORKERS', reason: 'Approved contract ready for remaining Phase 2 workers', completedSteps, state };
  }

  if (state.phase === 'PHASE_3') {
    const openBlocking = state.findings.filter(
      (f) => /^(Critical|High)$/i.test(f.severity) && !/^(closed|fixed|resolved|pre-existing|accepted)$/i.test(f.status)
    );
    if (openBlocking.length > 0) {
      return {
        action: 'BLOCKED_REMEDIATION_REQUIRED',
        reason: `${openBlocking.length} unresolved Critical/High review finding(s) block QA`,
        findings: openBlocking,
        completedSteps,
        state,
      };
    }
    const r1 = findAgent(state, 'spec-compliance-reviewer');
    const r2 = findAgent(state, 'quality-unslop-reviewer');
    if (r1 && r1.status === 'COMPLETED' && r2 && r2.status === 'COMPLETED') {
      return { action: 'ENTER_PHASE_4_QA', reason: 'Both reviews completed with no open Critical/High findings', completedSteps, state };
    }
    return { action: 'RUN_PHASE_3_REVIEWERS', reason: 'Complete independent reviewers on review snapshot', completedSteps, state };
  }

  if (state.phase === 'PHASE_4') {
    const qa = findAgent(state, 'qa-engineer');
    if (qa && (qa.status === 'IN_PROGRESS' || qa.status === 'INTERRUPTED')) {
      return { action: 'BLOCKED_ASK_USER_QA_RESUME', reason: `qa-engineer is ${qa.status}; verify workspace fingerprint and ask user before re-running QA`, completedSteps, state };
    }
    if (qa && qa.status === 'COMPLETED') {
      return { action: 'ENTER_PHASE_5_REPORT', reason: 'QA completed', completedSteps, state };
    }
    return { action: 'RUN_PHASE_4_QA', reason: 'Run QA in isolated disposable copy', completedSteps, state };
  }

  return { action: 'BLOCKED_ASK_USER', reason: `Workflow is ${state.phase || 'UNKNOWN'}`, completedSteps, state };
}

function main(argv) {
  const [cmd, target] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log([
      'Usage: node workflow-check.js <command> <path>',
      '  revision <task-contract.md>      Print deterministic revision id of sections 1-14',
      '  validate <kind> <file.md>        Validate research-report | ui-ux-spec | seo-spec | task-contract',
      '  resume <workspaceDir>            Inspect docs/task-contract.md and print next resume action JSON',
    ].join('\n'));
    return 0;
  }
  if (cmd === 'revision') {
    console.log(computeContractRevision(fs.readFileSync(target, 'utf8')));
    return 0;
  }
  if (cmd === 'validate') {
    const kind = target;
    const file = argv[2];
    const res = validateArtifact(kind, fs.readFileSync(file, 'utf8'));
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (cmd === 'resume') {
    const res = computeResumeAction(target || process.cwd());
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  console.error(`Unknown command: ${cmd}`);
  return 1;
}

module.exports = {
  VALID_PHASES,
  VALID_STATUSES,
  computeContractRevision,
  validateArtifact,
  parseWorkflowState,
  checkSpecialistConsistency,
  computeResumeAction,
};

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}
