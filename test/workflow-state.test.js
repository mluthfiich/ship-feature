'use strict';
// `workflow-check.js state`: one call that edits Workflow State rows in place, stamps times and hashes, and prints the
// same decision as `check`. It must never touch the contract body, and never record an approval the gate would not allow.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');

const SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const roots = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

const BODY = [
  '1. Feature summary and goals', '2. In-scope / out-of-scope', '3. Existing architecture findings and conventions', '4. Assumptions and decisions',
  '5. Edge cases and failure scenarios', '6. DB schema, constraints, indexes, migration and rollback', '7. API contract', '8. Backend ownership + allowed paths',
  '9. Frontend ownership + allowed paths', '10. UI/UX and SEO requirements', '11. Shared files + one owner per file', '12. Atomic tasks, dependencies, completion checks',
  '13. Acceptance criteria', '14. Test strategy and commands', '15. Risks, open questions, and Workflow State',
].map((h) => `## ${h}\n${h.startsWith('13') ? 'AC-1: valid input succeeds.' : h.startsWith('8') ? 'src/app.js' : h.startsWith('9') || h.startsWith('10') ? 'NOT_APPLICABLE' : 'Details.'}`).join('\n\n');

const STATE = ['Phase: PHASE_1', 'Mode: lean', 'Contract revision: rev-00000000', 'Approval: pending',
  'Routing:', '- pm-architect | REQUIRED | always', '- researcher | NOT_APPLICABLE | none', '- ui-ux-designer | NOT_APPLICABLE | backend only', '- seo-specialist | NOT_APPLICABLE | backend only',
  '- backend-engineer | REQUIRED | fix', '- frontend-engineer | NOT_APPLICABLE | backend only', '- spec-compliance-reviewer | REQUIRED | always', '- quality-unslop-reviewer | REQUIRED | always', '- qa-engineer | REQUIRED | always',
  'Agents:', '- pm-architect | pm-1 | t0 | t1 | COMPLETED | native', '- researcher | - | - | - | NOT_APPLICABLE | native', '- ui-ux-designer | - | - | - | NOT_APPLICABLE | native',
  '- seo-specialist | - | - | - | NOT_APPLICABLE | native', '- pm-architect-pass-2 | - | - | - | NOT_APPLICABLE | native',
  'Artifacts:', '- research-report | NOT_APPLICABLE | none', '- ui-ux-spec | NOT_APPLICABLE | backend only', '- seo-spec | NOT_APPLICABLE | backend only',
  'Tasks:', '- T1 | backend-engineer | NOT_STARTED | src/app.js', 'Review findings: none', 'Token usage: NOT AVAILABLE FROM RUNTIME'];

function workspace({ state = STATE, eol = '\n', wrap = (s) => s } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-state-'));
  roots.push(dir);
  fs.mkdirSync(path.join(dir, 'docs'));
  const text = `${BODY}\n\n### Workflow State\n\n${wrap(state.join('\n'))}\n`;
  fs.writeFileSync(path.join(dir, 'docs', 'task-contract.md'), text.replace(/\n/g, eol));
  return dir;
}
const contractPath = (dir) => path.join(dir, 'docs', 'task-contract.md');
const read = (dir) => fs.readFileSync(contractPath(dir), 'utf8');
function run(dir, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, 'state', dir, ...args], { encoding: 'utf8' });
  assert.notEqual(r.status, null, `the process did not run: ${r.error || r.signal}`);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers */ }
  return { ...r, json };
}
const gateReady = () => { const d = workspace(); run(d, '--revision', '--phase', 'AWAITING_APPROVAL', '--approval', 'pending'); return d; };
const refused = (dir, args, code) => {
  const before = read(dir);
  const r = run(dir, ...args);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.written, false);
  assert.equal(r.json.errorCode, code, r.stdout);
  assert.equal(read(dir), before, 'a refused update must leave the file untouched');
};

test('one call records the revision, moves to the gate, and prints the check decision', () => {
  const dir = workspace();
  const before = read(dir);
  const r = run(dir, '--revision', '--phase', 'AWAITING_APPROVAL', '--approval', 'pending');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.written, true);
  assert.equal(r.json.action, 'WAIT_FOR_HUMAN_APPROVAL');
  assert.equal(r.json.recordedRevision, wf.computeContractRevision(before));
  assert.equal(r.json.computedRevision, r.json.recordedRevision);
  const cut = (s) => s.slice(0, s.indexOf('### Workflow State'));
  assert.equal(cut(read(dir)), cut(before), 'sections 1-14 stay byte-identical');
});

test('the printed decision equals a separate check call', () => {
  const dir = gateReady();
  const r = run(dir, '--task', 'T1 | NOT_STARTED');
  const check = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'check', dir, '--compact'], { encoding: 'utf8' }).stdout);
  const { written, changes, ...decision } = r.json;
  assert.deepEqual(decision, check);
});

test('approval is recorded with the computed revision only when the gate is waiting for it', () => {
  const dir = gateReady();
  const r = run(dir, '--approval', 'approved', '--phase', 'PHASE_2');
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.json.approvalValid, true);
  assert.match(read(dir), new RegExp(`^Approval: approved \\(${r.json.computedRevision}, \\d{4}-\\d{2}-\\d{2}T[^)]+Z\\)$`, 'm'));
});

test('approval is refused before the gate, on a drifted contract, and together with --revision', () => {
  refused(workspace(), ['--approval', 'approved'], 'APPROVAL_NOT_ALLOWED');
  const drifted = gateReady();
  fs.writeFileSync(contractPath(drifted), read(drifted).replace('AC-1: valid', 'AC-2: added later.\nAC-1: valid'));
  refused(drifted, ['--approval', 'approved'], 'APPROVAL_NOT_ALLOWED');
  refused(drifted, ['--revision', '--approval', 'approved'], 'APPROVAL_NOT_ALLOWED');
  refused(gateReady(), ['--revision', '--approval', 'approved'], 'APPROVAL_NOT_ALLOWED');
});

test('invalidating an approval records the reason', () => {
  const dir = gateReady();
  run(dir, '--approval', 'approved');
  run(dir, '--approval', 'invalidated: scope changed');
  assert.match(read(dir), /^Approval: invalidated \(scope changed\)$/m);
});

test('an agent row is added, stamped, and later edited in place', () => {
  const dir = gateReady();
  run(dir, '--approval', 'approved', '--phase', 'PHASE_2');
  const first = run(dir, '--agent', 'backend-engineer | IN_PROGRESS | id=be-1 | mode=native', '--task', 'T1 | IN_PROGRESS');
  assert.equal(first.status, 0, first.stdout);
  let row = wf.parseWorkflowState(read(dir)).agents.find((a) => a.name === 'backend-engineer');
  assert.equal(row.id, 'be-1');
  assert.match(row.started, ISO);
  assert.equal(row.ended, '-');
  const { started } = row;
  run(dir, '--agent', 'backend-engineer | COMPLETED', '--task', 'T1 | COMPLETED', '--evidence', 'npm test -> PASS 12/12');
  const st = wf.parseWorkflowState(read(dir));
  const rows = st.agents.filter((a) => a.name === 'backend-engineer');
  assert.equal(rows.length, 1, 'the old row must not stay behind');
  [row] = rows;
  assert.equal(row.status, 'COMPLETED');
  assert.equal(row.started, started);
  assert.match(row.ended, ISO);
  assert.equal(row.mode, 'native');
  assert.equal(st.tasks[0].status, 'COMPLETED');
  assert.equal(st.tasks[0].scope, 'src/app.js');
  assert.match(read(dir), /^Evidence: npm test -> PASS 12\/12$/m);
});

test('a completed agent with no recorded start keeps the start unknown instead of inventing one', () => {
  const dir = gateReady();
  run(dir, '--agent', 'backend-engineer | COMPLETED');
  assert.equal(wf.parseWorkflowState(read(dir)).agents.find((a) => a.name === 'backend-engineer').started, '-');
});

test('starting an agent again clears the previous end time', () => {
  const dir = gateReady();
  run(dir, '--agent', 'backend-engineer | IN_PROGRESS');
  run(dir, '--agent', 'backend-engineer | COMPLETED');
  run(dir, '--agent', 'backend-engineer | IN_PROGRESS');
  const row = wf.parseWorkflowState(read(dir)).agents.find((a) => a.name === 'backend-engineer');
  assert.equal(row.ended, '-');
  assert.match(row.started, ISO);
});

test('"pm-architect (pass 2)" updates the pass-2 row, not pass 1', () => {
  const dir = workspace();
  run(dir, '--agent', 'pm-architect (pass 2) | COMPLETED');
  const st = wf.parseWorkflowState(read(dir));
  assert.equal(st.agents.filter((a) => a.name.startsWith('pm-architect')).length, 2);
  assert.equal(st.agents.find((a) => a.name === 'pm-architect-pass-2').status, 'COMPLETED');
  assert.equal(st.agents.find((a) => a.name === 'pm-architect').id, 'pm-1');
});

test('inline and repeated "Agents:" rows are edited in place too', () => {
  const dir = workspace({ state: ['Phase: PHASE_2', 'Agents: pm-architect | p | t0 | t1 | COMPLETED | native', 'Agents: backend-engineer | b | t1 | - | IN_PROGRESS | native', 'Tasks: T1 | backend-engineer | IN_PROGRESS | src'] });
  run(dir, '--agent', 'backend-engineer | COMPLETED', '--task', 't1 | COMPLETED');
  const st = wf.parseWorkflowState(read(dir));
  assert.deepEqual(st.agents.map((a) => [a.name, a.status]), [['pm-architect', 'COMPLETED'], ['backend-engineer', 'COMPLETED']]);
  assert.deepEqual(st.agentProblems, []);
  assert.deepEqual(st.tasks.map((t) => [t.id, t.status]), [['T1', 'COMPLETED']]);
});

test('findings are added and closed in place, and "none" is dropped', () => {
  const dir = workspace();
  run(dir, '--finding', 'F-1 | open | severity=High | owner=backend-engineer');
  assert.doesNotMatch(read(dir), /Review findings: none/);
  run(dir, '--finding', 'F-1 | fixed');
  assert.deepEqual(wf.parseWorkflowState(read(dir)).findings, [{ id: 'F-1', severity: 'High', owner: 'backend-engineer', status: 'fixed' }]);
});

test('a completed artifact gets the hash of the file on disk', () => {
  const dir = workspace();
  const file = path.join(dir, 'docs', 'research-report.md');
  fs.writeFileSync(file, 'report body\n');
  run(dir, '--artifact', 'research-report | COMPLETED');
  const want = spawnSync(process.execPath, [SCRIPT, 'hash', file], { encoding: 'utf8' }).stdout.trim();
  assert.ok(read(dir).includes(`- research-report | COMPLETED | ${want}`), read(dir));
  refused(dir, ['--artifact', 'ui-ux-spec | COMPLETED'], 'ARTIFACT_MISSING');
  refused(dir, ['--artifact', 'ui-ux-spec | NOT_APPLICABLE'], 'INVALID_VALUE');
});

test('new evidence for the same command replaces the old result', () => {
  const dir = workspace();
  run(dir, '--evidence', 'npm test -> FAIL 1 failing', '--evidence', 'npm run build -> PASS');
  run(dir, '--evidence', 'npm test -> PASS 12/12');
  const lines = read(dir).split('\n').filter((l) => l.includes(' -> '));
  assert.deepEqual(lines, ['Evidence: npm test -> PASS 12/12', 'Evidence: npm run build -> PASS']);
});

test('invalid input is refused and nothing is written', () => {
  const dir = workspace();
  const cases = [
    [[], 'NO_CHANGES'],
    [['--phase', 'PHASE_9'], 'INVALID_VALUE'],
    [['--phase'], 'USAGE'],
    [['--bogus', 'x'], 'USAGE'],
    [['--agent', 'backend-engineer | DONE'], 'INVALID_VALUE'],
    [['--agent', 'nobody | COMPLETED'], 'INVALID_VALUE'],
    [['--agent', 'backend-engineer | COMPLETED | color=red'], 'INVALID_VALUE'],
    [['--agent', 'backend-engineer | COMPLETED | id=a\nPhase: DONE'], 'INVALID_VALUE'],
    [['--agent', 'backend-engineer | IN_PROGRESS | started=yesterday'], 'INVALID_VALUE'],
    [['--task', 'T9 | COMPLETED'], 'INVALID_VALUE'],
    [['--finding', 'F-9 | open'], 'INVALID_VALUE'],
    [['--evidence', 'npm test passed'], 'INVALID_VALUE'],
    [['--evidence', 'npm test -> looks fine'], 'INVALID_VALUE'],
    [['--phase', 'PHASE_2', '--task', 'T9 | COMPLETED'], 'INVALID_VALUE'],
  ];
  for (const [args, code] of cases) refused(dir, args, code);
});

test('a missing contract or missing Workflow State is reported, not created', () => {
  const dir = workspace();
  fs.writeFileSync(contractPath(dir), `${BODY}\n`);
  refused(dir, ['--phase', 'PHASE_2'], 'NO_WORKFLOW_STATE');
  fs.rmSync(contractPath(dir));
  const r = run(dir, '--phase', 'PHASE_2');
  assert.equal(r.json.errorCode, 'NO_CONTRACT');
  assert.equal(fs.existsSync(contractPath(dir)), false);
});

test('CRLF files and a fenced state block keep their shape', () => {
  const dir = workspace({ eol: '\r\n', wrap: (s) => `\`\`\`\n${s}\n\`\`\`` });
  run(dir, '--revision', '--phase', 'AWAITING_APPROVAL', '--evidence', 'npm test -> PASS', '--agent', 'backend-engineer | NOT_STARTED');
  const text = read(dir);
  assert.equal(/[^\r]\n/.test(text), false, 'every line still ends in CRLF');
  assert.ok(text.trimEnd().endsWith('```'), 'rows stay inside the fence');
  const st = wf.parseWorkflowState(text);
  assert.equal(st.phase, 'AWAITING_APPROVAL');
  assert.equal(st.recordedRevision, st.computedRevision);
  assert.ok(st.agents.some((a) => a.name === 'backend-engineer'));
});

test('a section missing from the state is created', () => {
  const dir = workspace({ state: ['Phase: PHASE_2', 'Approval: pending', '', 'Token usage: NOT AVAILABLE FROM RUNTIME'] });
  run(dir, '--revision', '--agent', 'backend-engineer | IN_PROGRESS', '--agent', 'qa-engineer | NOT_STARTED', '--task', 'T1 | IN_PROGRESS | owner=backend-engineer | scope=src/app.js');
  const st = wf.parseWorkflowState(read(dir));
  assert.deepEqual(st.agents.map((a) => a.name), ['backend-engineer', 'qa-engineer']);
  assert.deepEqual(st.tasks, [{ id: 'T1', owner: 'backend-engineer', status: 'IN_PROGRESS', scope: 'src/app.js' }]);
  assert.equal(st.recordedRevision, st.computedRevision);
});

test('a symlinked contract is not written through', { skip: process.platform === 'win32' && 'needs symlink rights' }, () => {
  const dir = workspace();
  const real = path.join(dir, 'elsewhere.md');
  fs.renameSync(contractPath(dir), real);
  fs.symlinkSync(real, contractPath(dir));
  const before = fs.readFileSync(real, 'utf8');
  assert.equal(run(dir, '--phase', 'PHASE_2').json.errorCode, 'UNSAFE_TARGET');
  assert.equal(fs.readFileSync(real, 'utf8'), before);
});

test('a whole FULL run can be recorded with state calls alone and ends in REPORT_DONE', () => {
  const dir = gateReady();
  const step = (...args) => { const r = run(dir, ...args); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stdout}`); return r.json; };
  assert.equal(step('--approval', 'approved', '--phase', 'PHASE_2').approvalValid, true);
  step('--agent', 'backend-engineer | IN_PROGRESS | id=be-1 | mode=native', '--task', 'T1 | IN_PROGRESS');
  step('--agent', 'backend-engineer | COMPLETED', '--task', 'T1 | COMPLETED', '--evidence', 'npm test -> PASS 12/12', '--phase', 'PHASE_3');
  step('--agent', 'spec-compliance-reviewer | IN_PROGRESS | id=s-1 | mode=native', '--agent', 'quality-unslop-reviewer | IN_PROGRESS | id=q-1 | mode=native');
  const open = run(dir, '--agent', 'spec-compliance-reviewer | COMPLETED', '--agent', 'quality-unslop-reviewer | COMPLETED', '--finding', 'F-1 | open | severity=High | owner=backend-engineer');
  assert.equal(open.json.written, true, 'a blocking finding is saved');
  assert.equal(open.json.action, 'BLOCKED_REMEDIATION_REQUIRED');
  const early = run(dir, '--phase', 'DONE');
  assert.equal(early.status, 1, 'an open High finding must still block DONE');
  assert.equal(early.json.ok, false);
  step('--finding', 'F-1 | fixed', '--phase', 'PHASE_3');
  step('--phase', 'PHASE_4', '--agent', 'qa-engineer | IN_PROGRESS | id=qa-1 | mode=native');
  step('--agent', 'qa-engineer | COMPLETED', '--agent', 'frontend-engineer | NOT_APPLICABLE');
  assert.equal(step('--phase', 'DONE').action, 'REPORT_DONE');
});

test('an agent this run just started means "wait", while check and resume still ask before a relaunch', () => {
  const check = (dir) => JSON.parse(spawnSync(process.execPath, [SCRIPT, 'check', dir, '--compact'], { encoding: 'utf8' }).stdout);
  const qa = workspace({ state: STATE.map((l) => l.replace('Phase: PHASE_1', 'Phase: AWAITING_APPROVAL')) });
  run(qa, '--revision');
  run(qa, '--approval', 'approved', '--phase', 'PHASE_4', '--task', 'T1 | COMPLETED', '--agent', 'backend-engineer | COMPLETED',
    '--agent', 'spec-compliance-reviewer | COMPLETED', '--agent', 'quality-unslop-reviewer | COMPLETED');
  const started = run(qa, '--agent', 'qa-engineer | IN_PROGRESS');
  assert.equal(started.status, 0, started.stdout);
  assert.equal(started.json.ok, true);
  assert.equal(started.json.action, 'WAIT_FOR_AGENT');
  assert.deepEqual(started.json.waitingFor, ['qa-engineer']);
  assert.match(started.json.reason, /never relaunch/);
  assert.equal(check(qa).action, 'BLOCKED_ASK_USER_QA_RESUME', 'a resumed session must still ask');

  const interrupted = run(qa, '--agent', 'qa-engineer | INTERRUPTED');
  assert.equal(interrupted.status, 1);
  assert.equal(interrupted.json.action, 'BLOCKED_ASK_USER_QA_RESUME', 'an interrupted agent is a question for the user');
});
