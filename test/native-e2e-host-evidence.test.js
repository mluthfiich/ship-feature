// V5.2/V5.3: reviewer invocations and QA execution are captured by the runner itself. Caller-supplied JSON can be
// schema-valid and hash-valid and still never reaches FULL ACCEPTED. These tests exercise the real capture code
// (real subprocesses for QA, real stream-json event shapes for reviewers); only the model output is synthetic.
// V5.3: the QA agent's own QA_RESULT verdict is never upgraded by the host's commands, an unfinished implementation blocks
// provenance, and every structured field must equal what was captured.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const run = require('../benchmark/native-e2e/run.js');
const SCENARIOS = require('../benchmark/native-e2e/scenarios.json');

const { captureHostEvidence, buildHostEvidence, evaluateAcceptance, extractSubagentInvocations, parseReviewResult, parseQaResult, reevaluateAcceptance } = run;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const HEAD = 'a'.repeat(40);
const CONTRACT = 'c'.repeat(64);
const PATCH = 'diff --git a/src/a.js b/src/a.js\n+changed\n';
const FINDING = { id: 'F-1', severity: 'LOW', description: 'naming nit', blocking: false, disposition: 'OPEN' };
const reviewReport = (verdict = 'PASS', findings = [], status = 'COMPLETED', who = 'a') => `STATUS: ${status}\nSUMMARY: reviewed by ${who}\nREVIEW_RESULT: ${JSON.stringify({ verdict, findings })}`;
const PASS_REPORT = (who) => reviewReport('PASS', [], 'COMPLETED', who); // reports differ per reviewer, so their digests do too
const QA_PASS = { verdict: 'PASS', checks: [{ id: 'AC-1', status: 'PASS', evidence: 'GET /api/me returned 200' }], findings: [] };
const qaReport = (result = QA_PASS, status = 'COMPLETED') => `STATUS: ${status}\nSUMMARY: ran\nQA_RESULT: ${JSON.stringify(result)}`;
const ev = (subtype, o) => JSON.stringify({ type: 'system', subtype, session_id: 'sess-parent', ...o });
const started = (taskId, role, over = {}) => ev('task_started', { task_id: taskId, run_id: `run-${taskId}`, tool_use_id: `toolu-${taskId}`, subagent_type: role, ...over });
const finished = (taskId, summary, status = 'completed', over = {}) => ev('task_notification', { task_id: taskId, run_id: `run-${taskId}`, tool_use_id: `toolu-${taskId}`, status, summary, ...over });

// A realistic order: implementation first, then both reviewers and QA see the final candidate.
const goodStream = (over = {}) => {
  const reports = { spec: PASS_REPORT('spec'), quality: PASS_REPORT('quality'), qa: qaReport(), ...over };
  return [
    started('impl', 'backend-engineer'), finished('impl', 'STATUS: COMPLETED'),
    started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'),
    finished('spec', reports.spec), finished('quality', reports.quality),
    started('qa', 'qa-engineer'), finished('qa', reports.qa),
  ];
};

const COUNTS = "console.log('ℹ tests 5');console.log('ℹ pass 5');console.log('ℹ fail 0');";
// Scenario F requires BOTH `unit` and `build` to be executed by the host.
async function fixture(t, { script = COUNTS, buildScript = 'process.exit(0)', qaOver = {}, buildOver = {}, only = null, lines = goodStream() } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-host-'));
  // Strict cleanup: a leaked QA process that still holds the directory must FAIL the test, not be tolerated.
  t.after(() => { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  const cand = path.join(root, 'cand');
  fs.mkdirSync(path.join(cand, 'src'), { recursive: true }); fs.mkdirSync(path.join(cand, 'test'));
  fs.writeFileSync(path.join(cand, 'package.json'), '{"name":"x"}');
  fs.writeFileSync(path.join(cand, 'src', 'a.js'), 'one\n');
  fs.writeFileSync(path.join(cand, 'count.js'), script);
  fs.writeFileSync(path.join(cand, 'build.js'), buildScript);
  const evidenceDir = path.join(root, 'out', 'run-1.evidence');
  const all = [
    { name: 'unit', argv: ['node', 'count.js'], countsTests: true, timeoutSeconds: 20, ...qaOver },
    { name: 'build', argv: ['node', 'build.js'], timeoutSeconds: 20, ...buildOver },
  ];
  const qaCommands = only ? all.filter((c) => only.includes(c.name)) : all;
  const host = await captureHostEvidence({ evidenceDir, runId: 'run-1', rawLines: lines, qaCommands, candidateDir: cand, capturedAt: '2026-12-20T00:00:00Z' });
  const binding = { taskId: 'F', contractRevision: 'rev-abc123', contractSha256: CONTRACT, commitSha: HEAD, patchSha256: sha(PATCH), evidenceRoot: evidenceDir, hostObserved: host };
  return { root, cand, evidenceDir, host, binding };
}
const checksF = Object.fromEntries(SCENARIOS.F.acceptance.requiredChecks.map((c) => [c, true]));
const accept = (evidence, binding) => evaluateAcceptance({ status: 'PASS', checks: checksF, scenario: SCENARIOS.F, evidence, evidenceContext: binding });
const outcome = async (t, opts) => { const f = await fixture(t, opts); const e = buildHostEvidence(f.host, f.binding, f.evidenceDir); return { f, e, r: accept(e, f.binding) }; };

test('host capture: runner-built evidence is HOST_OBSERVED and can reach ACCEPTED, with honest isolation fields', async (t) => {
  const f = await fixture(t);
  const evidence = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  const r = accept(evidence, f.binding);
  assert.equal(r.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.equal(r.trust.provenance, 'HOST_OBSERVED');
  assert.equal(r.trust.identityAuthentication, 'NOT_AVAILABLE');
  assert.deepEqual(r.trust.isolation, { workspaceMode: 'DISPOSABLE_COPY', osSandbox: 'NOT_PROVIDED', networkIsolation: 'NOT_PROVIDED' });
  // The evidence says what the run was: a disposable copy. It no longer carries a bare `isolated: true`.
  assert.equal(evidence.qa.workspaceMode, 'DISPOSABLE_COPY');
  assert.equal(evidence.qa.osSandbox, 'NOT_PROVIDED');
  assert.equal(evidence.qa.networkIsolation, 'NOT_PROVIDED');
  assert.equal('isolated' in evidence.qa, false);
  // Runtime-owned fields come from the runner's capture; the shared parent session id is NOT made unique.
  const [spec, quality] = evidence.reviews;
  assert.equal(spec.sessionId, 'sess-parent'); assert.equal(quality.sessionId, 'sess-parent');
  assert.notEqual(spec.invocationId, quality.invocationId);
  assert.equal(spec.invocationId, 'toolu-spec'); assert.equal(spec.reviewerId, 'spec'); assert.equal(spec.runId, 'run-spec');
  // Exit code, counts and digests come from the real process and raw bytes.
  const exec = JSON.parse(fs.readFileSync(path.join(f.evidenceDir, f.host.qa.execution.file), 'utf8'));
  assert.equal(exec.commands[0].exitCode, 0);
  assert.deepEqual(exec.commands[0].argv, ['node', 'count.js']);
  assert.deepEqual(f.host.qa.commands[0].tests, { tests: 5, pass: 5, fail: 0 });
  assert.equal(exec.commands[0].stdout.sha256, sha(fs.readFileSync(path.join(f.evidenceDir, exec.commands[0].stdout.file))));
  assert.equal(exec.workspace.unchanged, true);
  assert.deepEqual(evidence.qa.commands.map((c) => c.name), ['unit', 'build']);
  assert.equal(evidence.qa.agentResult.verdict, 'PASS');
});

test('host capture: schema-valid, hash-valid, self-declared evidence is NEVER fully accepted', async (t) => {
  const f = await fixture(t);
  // A caller writes its own artifacts, hashes them correctly and declares everything as green.
  const own = path.join(f.root, 'forged'); fs.mkdirSync(own);
  const art = (name) => { fs.writeFileSync(path.join(own, name), `${name}\n`); return { artifactPath: name, artifactSha256: sha(`${name}\n`) }; };
  const forged = {
    schemaVersion: 1,
    task: { taskId: 'F', contractRevision: 'rev-abc123', contractSha256: CONTRACT },
    candidate: { commitSha: HEAD, patchSha256: sha(PATCH) },
    reviews: [
      { reviewerRole: 'spec-compliance-reviewer', reviewerId: 'r1', runId: 'x1', sessionId: 's1', invocationId: 'i1', verdict: 'PASS', ...art('a.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
      { reviewerRole: 'quality-unslop-reviewer', reviewerId: 'r2', runId: 'x2', sessionId: 's2', invocationId: 'i2', verdict: 'PASS', ...art('b.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
    ],
    // `isolated: true` is the legacy field: it means a disposable copy and nothing more (no OS or network sandbox).
    qa: { candidateCommitSha: HEAD, environment: 'anything', isolated: true, createdAt: '2026-12-20T00:00:00Z', ...art('qa.txt'),
      commands: [{ name: 'unit', command: 'npm test', exitCode: 0 }], requiredChecks: ['unit'], testSummary: { tests: 9, pass: 9, fail: 0 }, verdict: 'PASS' },
  };
  for (const [label, host] of [['no capture', undefined], ['capture that does not know these invocations', f.host]]) {
    const r = accept(forged, { ...f.binding, evidenceRoot: own, hostObserved: host });
    assert.equal(r.evidenceStatus, 'PASS', `${label}: schema/artifact/binding are fine`);
    assert.equal(r.trust.provenance, 'SELF_REPORTED', label);
    assert.equal(r.fullyAcceptedTask, false, label);
    assert.equal(r.fullyAcceptedTaskStatus, 'NOT_EVALUATED', label);
    assert.equal(r.trust.identityAuthentication, 'NOT_AVAILABLE');
  }
});

test('host capture: evidence that reuses the runner ids but is not the runner-built evidence cannot be upgraded via accept', async (t) => {
  const f = await fixture(t);
  const built = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  const dir = path.join(f.root, 'rec'); fs.mkdirSync(dir);
  fs.cpSync(f.evidenceDir, path.join(dir, 'run-1.evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.patch'), PATCH);
  const record = {
    scenario: 'F', status: 'PASS', run_id: 'run-1', repo: { head: HEAD }, artifacts: { patch: 'run.patch' },
    verification: { checks: checksF, stage: { approvalGate: { computedRevision: 'rev-abc123', contractSha256: CONTRACT } } },
    hostObserved: JSON.parse(JSON.stringify(f.host)),
  };
  const recFile = path.join(dir, 'rec.json');
  fs.writeFileSync(recFile, JSON.stringify(record));
  const before = fs.readFileSync(recFile);

  const fromRecord = reevaluateAcceptance(recFile);
  assert.equal(fromRecord.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.equal(fromRecord.trust.provenance, 'HOST_OBSERVED');

  // Even an exact copy of the runner-built evidence, handed in as an external file, stays self-reported.
  const evFile = path.join(dir, 'run-1.evidence', 'ev.json');
  fs.writeFileSync(evFile, JSON.stringify(built));
  const external = reevaluateAcceptance(recFile, evFile);
  assert.equal(external.trust.provenance, 'SELF_REPORTED');
  assert.equal(external.fullyAcceptedTask, false);
  assert.equal(external.fullyAcceptedTaskStatus, 'NOT_EVALUATED');

  // A record without a capture and without evidence has nothing to accept.
  const bare = { ...record }; delete bare.hostObserved;
  fs.writeFileSync(path.join(dir, 'bare.json'), JSON.stringify(bare));
  assert.equal(reevaluateAcceptance(path.join(dir, 'bare.json')).fullyAcceptedTaskStatus, 'NOT_EVALUATED');
  assert.deepEqual(fs.readFileSync(recFile), before, 'accept never rewrites the record');
});

test('reconciliation: every material mismatch between structured evidence and the capture fails closed (INVALID)', async (t) => {
  const f = await fixture(t, { lines: goodStream({ spec: reviewReport('PASS', [FINDING]) }) });
  const mutate = (fn) => { const e = buildHostEvidence(f.host, f.binding, f.evidenceDir); fn(e); return accept(e, f.binding); };
  assert.equal(accept(buildHostEvidence(f.host, f.binding, f.evidenceDir), f.binding).fullyAcceptedTaskStatus, 'ACCEPTED', 'unmutated baseline with a reviewer finding is accepted');
  const cases = [
    ['reviewer finding removed', (e) => { e.reviews[0].findings = []; }, /findings differ from the captured report/],
    ['reviewer finding modified', (e) => { e.reviews[0].findings[0].severity = 'HIGH'; }, /findings differ from the captured report/],
    ['reviewer finding added', (e) => { e.reviews[1].findings.push({ ...FINDING, id: 'F-9' }); }, /findings differ from the captured report/],
    ['reviewer verdict changed', (e) => { e.reviews[0].verdict = 'BLOCKED'; }, /differs from the captured report/],
    ['reviewer id differs from the invocation', (e) => { e.reviews[0].reviewerId = 'someone-else'; }, /ids differ from the captured invocation/],
    ['reviewer artifact digest differs from the captured report', (e) => { fs.writeFileSync(path.join(f.evidenceDir, 'alt.txt'), 'alt'); e.reviews[0].artifactPath = 'alt.txt'; e.reviews[0].artifactSha256 = sha('alt'); }, /artifact digest differs/],
    ['host command omitted (commands and requiredChecks)', (e) => { e.qa.commands = e.qa.commands.filter((c) => c.name !== 'build'); e.qa.requiredChecks = ['unit']; }, /build was executed by the host but is missing/],
    ['required check omitted only from requiredChecks', (e) => { e.qa.requiredChecks = ['unit']; }, /requiredChecks differs from the commands the host executed/],
    ['unexecuted command added', (e) => { e.qa.commands.push({ name: 'evil', command: 'rm -rf /', exitCode: 0 }); e.qa.requiredChecks.push('evil'); }, /QA command evil was not run by the host/],
    ['declared exit differs from observed', (e) => { e.qa.commands[0].exitCode = 1; }, /declared exit 1 but the host observed 0/],
    ['argv differs', (e) => { e.qa.commands[0].argv = ['node', 'other.js']; }, /argv differs from the host execution record/],
    ['timeout flag differs', (e) => { e.qa.commands[1].timedOut = true; }, /timedOut differs/],
    ['truncation flag differs', (e) => { e.qa.commands[1].truncated = true; }, /truncated differs/],
    ['spawn error differs', (e) => { e.qa.commands[1].spawnError = 'ENOENT'; }, /spawnError differs/],
    ['output digest differs', (e) => { e.qa.commands[0].stdoutSha256 = 'f'.repeat(64); }, /stdoutSha256 differs/],
    ['declared test counts differ from parsed output', (e) => { e.qa.testSummary = { tests: 50, pass: 50, fail: 0 }; }, /testSummary differs/],
    ['workspace fingerprint differs', (e) => { e.qa.workspace.fingerprintAfter = 'e'.repeat(64); }, /workspace mode or fingerprint differs/],
    ['isolation metadata overstated', (e) => { e.qa.osSandbox = 'PROVIDED'; }, /workspace mode or fingerprint differs/],
    ['QA verdict modified, old artifact digest kept', (e) => { e.qa.verdict = 'FAIL'; }, /QA verdict FAIL differs from the verdict derived/],
    ['QA agent verdict modified', (e) => { e.qa.agentResult.verdict = 'FAIL'; }, /QA agent result differs from the captured QA report/],
    ['QA agent check modified', (e) => { e.qa.agentResult.checks[0].status = 'NOT_RUN'; }, /QA agent result differs/],
    ['QA agent result omitted', (e) => { delete e.qa.agentResult; }, /QA agent result differs/],
  ];
  for (const [label, fn, pattern] of cases) {
    const r = mutate(fn);
    assert.equal(r.evidenceStatus, 'INVALID', label);
    assert.equal(r.fullyAcceptedTask, false, label);
    assert.notEqual(r.trust.provenance, 'HOST_OBSERVED', label);
    assert.match(r.evidenceReasons.join('\n'), pattern, label);
  }
});

test('reconciliation: a command the scenario requires but the host never ran cannot be bypassed by a reduced requiredChecks', async (t) => {
  const f = await fixture(t, { only: ['unit'] });
  const e = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  assert.deepEqual(e.qa.requiredChecks, ['unit'], 'the evidence is internally consistent, but the policy still requires build');
  const r = accept(e, f.binding);
  assert.equal(r.fullyAcceptedTask, false);
  assert.equal(r.trust.provenance, 'SELF_REPORTED');
  assert.match(r.evidenceReasons.join('\n'), /required QA command build was not run by the host/);
});

test('QA verdict integrity: the QA agent verdict is never upgraded by successful host commands', async (t) => {
  const cases = [
    ['QA agent FAIL', qaReport({ verdict: 'FAIL', checks: [{ id: 'AC-1', status: 'FAIL', evidence: 'GET /api/me returned 500' }], findings: [] }), 'FAIL'],
    ['QA agent BLOCKED', qaReport({ verdict: 'BLOCKED', checks: [{ id: 'AC-1', status: 'BLOCKED' }], findings: [] }), 'BLOCKED'],
    ['QA agent NOT_EVALUATED', qaReport({ verdict: 'NOT_EVALUATED', checks: [{ id: 'AC-1', status: 'NOT_RUN' }], findings: [] }), 'NOT_EVALUATED'],
    ['QA agent partial: PARTIALLY VERIFIED maps to NOT_EVALUATED', qaReport({ verdict: 'NOT_EVALUATED', checks: [{ id: 'AC-1', status: 'PASS' }, { id: 'AC-2', status: 'NOT_RUN' }], findings: [] }), 'NOT_EVALUATED'],
    ['QA result missing (report has only STATUS)', 'STATUS: COMPLETED\nSUMMARY: all good, PASS', 'NOT_EVALUATED'],
    ['old STATUS-only format reporting BLOCKED stays BLOCKED', 'STATUS: BLOCKED\nSUMMARY: Bash was denied', 'BLOCKED'],
    ['old STATUS-only format reporting FAILED stays FAIL', 'STATUS: FAILED\nSUMMARY: login broken', 'FAIL'],
    ['QA result malformed JSON', 'STATUS: COMPLETED\nQA_RESULT: {"verdict":"PASS",}', 'INVALID'],
    ['QA result is not an object on one line', 'STATUS: COMPLETED\nQA_RESULT: PASS', 'INVALID'],
    ['QA result appears twice', `${qaReport(QA_PASS)}\nQA_RESULT: ${JSON.stringify({ verdict: 'FAIL', checks: [], findings: [] })}`, 'INVALID'],
    ['QA result unknown verdict', qaReport({ verdict: 'MAYBE', checks: [], findings: [] }), 'INVALID'],
    ['QA result PASS with a failed acceptance criterion', qaReport({ verdict: 'PASS', checks: [{ id: 'AC-1', status: 'PASS' }, { id: 'AC-2', status: 'FAIL' }], findings: [] }), 'INVALID'],
    ['QA result PASS with a criterion NOT_RUN', qaReport({ verdict: 'PASS', checks: [{ id: 'AC-1', status: 'NOT_RUN' }], findings: [] }), 'INVALID'],
    ['QA result PASS with no checked criterion', qaReport({ verdict: 'PASS', checks: [], findings: [] }), 'INVALID'],
    ['QA result PASS with an unresolved blocking finding', qaReport({ verdict: 'PASS', checks: [{ id: 'AC-1', status: 'PASS' }], findings: [{ ...FINDING, blocking: true }] }), 'INVALID'],
    ['QA report STATUS BLOCKED with a PASS result', qaReport(QA_PASS, 'BLOCKED'), 'INVALID'],
    ['QA report STATUS FAILED with a PASS result', qaReport(QA_PASS, 'FAILED'), 'INVALID'],
  ];
  for (const [label, report, expected] of cases) {
    const { e, r } = await outcome(t, { lines: goodStream({ qa: report }) });
    assert.equal(e.qa.verdict, expected, `${label}: evidence verdict`);
    assert.equal(r.qaStatus, expected, `${label}: qaStatus`);
    assert.equal(r.fullyAcceptedTask, false, label);
    assert.notEqual(r.fullyAcceptedTaskStatus, 'ACCEPTED', label);
  }
  // Without any QA agent invocation the host run alone is never a PASS.
  const noAgent = await outcome(t, { lines: goodStream().filter((l) => !l.includes('"qa"')) });
  assert.equal(noAgent.e.qa.verdict, 'NOT_EVALUATED');
  assert.equal(noAgent.r.fullyAcceptedTask, false);
  assert.equal(parseQaResult('STATUS: COMPLETED').state, 'MISSING');
});

test('QA verdict integrity: a passing QA agent cannot override failing host commands or a changed workspace', async (t) => {
  const failingUnit = await outcome(t, { script: "console.log('ℹ tests 5');console.log('ℹ pass 3');console.log('ℹ fail 2');process.exit(1)" });
  assert.equal(failingUnit.f.host.qa.commands[0].exitCode, 1);
  assert.equal(failingUnit.e.qa.agentResult.verdict, 'PASS', 'the agent said PASS; the host run still fails it');
  assert.equal(failingUnit.e.qa.verdict, 'FAIL');
  assert.equal(failingUnit.r.qaStatus, 'FAIL');
  assert.equal(failingUnit.r.fullyAcceptedTask, false);

  const failingBuild = await outcome(t, { buildScript: 'process.exit(2)' });
  assert.equal(failingBuild.e.qa.verdict, 'FAIL');
  assert.equal(failingBuild.r.qaStatus, 'FAIL');
  assert.equal(failingBuild.r.fullyAcceptedTask, false);

  const edits = await outcome(t, { script: `require('fs').writeFileSync('src/a.js','tampered\\n');${COUNTS}` });
  assert.equal(edits.f.host.qa.workspace.unchanged, false);
  assert.equal(edits.e.qa.verdict, 'FAIL');
  assert.equal(edits.r.fullyAcceptedTask, false);

  const noTests = await outcome(t, { script: "console.log('ℹ tests 0');console.log('ℹ pass 0');console.log('ℹ fail 0')" });
  assert.equal(noTests.e.qa.verdict, 'FAIL', 'zero tests is not a pass');
  assert.equal(noTests.r.fullyAcceptedTask, false);
});

test('reviewer integrity: a report that says BLOCKED or FAILED is not accepted because its REVIEW_RESULT says PASS', async (t) => {
  for (const status of ['BLOCKED', 'FAILED', 'NOT_APPLICABLE']) {
    const { r } = await outcome(t, { lines: goodStream({ spec: reviewReport('PASS', [], status) }) });
    assert.equal(r.evidenceStatus, 'INVALID', status);
    assert.equal(r.fullyAcceptedTask, false, status);
    assert.match(r.evidenceReasons.join('\n'), new RegExp(`report STATUS ${status} contradicts REVIEW_RESULT PASS`), status);
  }
  const noStatus = await outcome(t, { lines: goodStream({ spec: 'SUMMARY: fine\nREVIEW_RESULT: {"verdict":"PASS","findings":[]}' }) });
  assert.equal(noStatus.r.fullyAcceptedTask, false);
  // A genuine BLOCKED / FAIL verdict is preserved, not softened.
  assert.equal((await outcome(t, { lines: goodStream({ spec: reviewReport('BLOCKED', [], 'COMPLETED') }) })).r.reviewStatus, 'BLOCKED');
  assert.equal((await outcome(t, { lines: goodStream({ spec: reviewReport('FAIL', [{ ...FINDING, blocking: true }], 'COMPLETED') }) })).r.reviewStatus, 'FAIL');
  assert.equal(parseReviewResult(reviewReport('PASS', [], 'BLOCKED')).verdict, 'INVALID');
});

test('lifecycle: an implementation without a valid terminal event never yields HOST_OBSERVED acceptance', async (t) => {
  const impl = (id = 'impl', role = 'backend-engineer') => [started(id, role)];
  const reviewersAndQa = [
    started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'),
    finished('spec', PASS_REPORT('spec')), finished('quality', PASS_REPORT('quality')),
    started('qa', 'qa-engineer'), finished('qa', qaReport()),
  ];
  const blocked = [
    ['implementation starts and never finishes', [...impl(), ...reviewersAndQa], /no valid completed terminal event \(no terminal event\)/],
    ['reviewers start while the implementation is still running', [...impl(), started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'), finished('impl', 'STATUS: COMPLETED'),
      finished('spec', PASS_REPORT('spec')), finished('quality', PASS_REPORT('quality')), started('qa', 'qa-engineer'), finished('qa', qaReport())], /ran before the last implementation finished/],
    ['implementation reports failed', [...impl(), finished('impl', 'STATUS: FAILED', 'failed'), ...reviewersAndQa], /\(failed\)/],
    ['implementation was stopped', [...impl(), finished('impl', '', 'stopped'), ...reviewersAndQa], /\(stopped\)/],
    ['terminal event has a mismatched tool_use_id', [...impl(), finished('impl', 'STATUS: COMPLETED', 'completed', { tool_use_id: 'toolu-unrelated' }), ...reviewersAndQa], /task_notification ids differ from task_started/],
    ['terminal event has a mismatched run_id', [...impl(), finished('impl', 'STATUS: COMPLETED', 'completed', { run_id: 'run-unrelated' }), ...reviewersAndQa], /task_notification ids differ from task_started/],
    ['duplicate terminal event', [...impl(), finished('impl', 'STATUS: COMPLETED'), finished('impl', 'STATUS: COMPLETED'), ...reviewersAndQa], /duplicate terminal event/],
    ['task started twice', [...impl(), ...impl(), finished('impl', 'STATUS: COMPLETED'), ...reviewersAndQa], /was started more than once/],
    ['task_started without a task_id', [ev('task_started', { subagent_type: 'backend-engineer', tool_use_id: 'toolu-x' }), ...reviewersAndQa], /task_started has no task_id/],
    ['one of two implementers never finishes', [...impl('be'), ...impl('fe', 'frontend-engineer'), finished('be', 'STATUS: COMPLETED'), ...reviewersAndQa], /implementation invocation fe/],
    ['a notification for another task does not complete this one', [...impl(), finished('other', 'STATUS: COMPLETED'), ...reviewersAndQa], /no terminal event/],
  ];
  for (const [label, lines, pattern] of blocked) {
    const { r } = await outcome(t, { lines });
    assert.equal(r.fullyAcceptedTask, false, label);
    // Provenance is origin, freshness is separate: either it is not host-observed, or the evidence is STALE. Never both fresh and observed.
    assert.ok(r.trust.provenance !== 'HOST_OBSERVED' || r.evidenceStatus === 'STALE', label);
    assert.match([...r.evidenceReasons, ...(r.trust.limitation ? [r.trust.limitation] : [])].join('\n'), pattern, label);
  }
  // The same implementer resumed for a fix: accepted when each start has its own end and the reviews follow the last one.
  const resumed = [...impl(), finished('impl', 'STATUS: COMPLETED'), ...impl(), finished('impl', 'STATUS: COMPLETED')];
  assert.equal((await outcome(t, { lines: [...resumed, ...reviewersAndQa] })).r.fullyAcceptedTaskStatus, 'ACCEPTED');
  const early = await outcome(t, { lines: [...resumed.slice(0, 2), ...reviewersAndQa, ...resumed.slice(2)] });
  assert.equal(early.r.evidenceStatus, 'STALE', 'reviews from before the resumed fix are stale');
  // Every implementer finishes before reviewers and QA start: accepted.
  const both = await outcome(t, { lines: [started('be', 'backend-engineer'), started('fe', 'frontend-engineer'), finished('fe', 'STATUS: COMPLETED'), finished('be', 'STATUS: COMPLETED'), ...reviewersAndQa] });
  assert.equal(both.r.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.equal(both.r.trust.provenance, 'HOST_OBSERVED');
});

test('lifecycle: an incomplete implementation marks later reviewers and QA STALE; unfinished reviewers have no evidence', async (t) => {
  const lines = [started('impl', 'backend-engineer'), started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'),
    finished('spec', PASS_REPORT('spec')), finished('quality', PASS_REPORT('quality')), started('qa', 'qa-engineer'), finished('qa', qaReport())];
  const { r } = await outcome(t, { lines });
  assert.equal(r.evidenceStatus, 'STALE');
  assert.match(r.evidenceReasons.join('\n'), /ran while an implementation invocation had no valid completion/);
  const unfinishedReviewer = goodStream().filter((l) => !l.includes('"task_notification"') || !l.includes('"toolu-spec"'));
  const u = await outcome(t, { lines: unfinishedReviewer });
  assert.deepEqual(u.e.reviews.map((x) => x.reviewerRole), ['quality-unslop-reviewer']);
  assert.equal(u.r.fullyAcceptedTask, false);
});

test('host capture: reviewers or QA that ran before the last implementation are STALE, never accepted', async (t) => {
  const lines = [
    started('impl1', 'backend-engineer'), finished('impl1', 'STATUS: COMPLETED'),
    started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'),
    started('impl2', 'backend-engineer'), // a later fix lands while reviewers are still looking at the old candidate
    finished('spec', PASS_REPORT('spec')), finished('quality', PASS_REPORT('quality')), finished('impl2', 'STATUS: COMPLETED'),
    started('qa', 'qa-engineer'), finished('qa', qaReport()),
  ];
  const { r } = await outcome(t, { lines });
  assert.equal(r.evidenceStatus, 'STALE');
  assert.equal(r.fullyAcceptedTask, false);
  assert.match(r.evidenceReasons.join('\n'), /ran before the last implementation finished/);
});

test('host capture: a reviewer without a machine-readable REVIEW_RESULT yields no review entry (NOT_EVALUATED)', async (t) => {
  const f = await fixture(t, { lines: goodStream({ spec: 'STATUS: COMPLETED\nSUMMARY: looks fine to me, PASS' }) });
  const e = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  assert.deepEqual(e.reviews.map((r) => r.reviewerRole), ['quality-unslop-reviewer']);
  const r = accept(e, f.binding);
  assert.equal(r.fullyAcceptedTask, false);
  assert.equal(r.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
  assert.equal(parseReviewResult('REVIEW_RESULT: {"verdict":"MAYBE","findings":[]}'), null);
  assert.equal(parseReviewResult('REVIEW_RESULT: {not json'), null);
  assert.equal(parseReviewResult('REVIEW_RESULT: {"verdict":"PASS"}'), null);
});

test('host capture: real process outcomes — timeout, cannot start, oversize are NOT_EVALUATED and never evidence', async (t) => {
  const slow = await outcome(t, { script: 'setTimeout(()=>{}, 4000)', qaOver: { timeoutSeconds: 1 } });
  assert.equal(slow.f.host.qa.commands[0].timedOut, true);
  assert.equal(slow.f.host.qa.commands[0].exitCode, null, 'a killed process has no exit code to vouch for');
  assert.equal(slow.e.qa, undefined);
  assert.equal(slow.r.qaStatus, 'NOT_EVALUATED');
  assert.equal(slow.r.fullyAcceptedTask, false);

  const missing = await outcome(t, { qaOver: { argv: ['definitely-not-a-real-binary-xyz'] } });
  assert.ok(missing.f.host.qa.commands[0].spawnError || missing.f.host.qa.commands[0].exitCode !== 0);
  assert.equal(missing.r.fullyAcceptedTask, false);
  if (missing.f.host.qa.commands[0].exitCode === null) {
    assert.equal(missing.e.qa, undefined, 'no exit code, no QA entry');
    assert.equal(missing.r.qaStatus, 'NOT_EVALUATED');
  }

  const noisy = await outcome(t, { script: "const b=Buffer.alloc(1024*1024,97);for(let i=0;i<10;i++)process.stdout.write(b)" });
  assert.equal(noisy.f.host.qa.commands[0].truncated, true);
  assert.equal(noisy.e.qa, undefined, 'truncated output is not evidence');
  assert.equal(noisy.r.fullyAcceptedTask, false);
});

test('host capture: evidence JSON cannot request commands; only the scenario policy runs', async (t) => {
  const f = await fixture(t);
  const marker = path.join(f.root, 'injected.txt');
  const e = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  e.qa.commands.push({ name: 'evil', command: `node -e "require('fs').writeFileSync(${JSON.stringify(marker)},'x')"`, exitCode: 0 });
  e.qa.requiredChecks.push('evil');
  const r = accept(e, f.binding);
  assert.equal(fs.existsSync(marker), false);
  assert.equal(r.fullyAcceptedTask, false, 'a command the host never ran cannot be vouched for');
  // The only commands the scenario allows are declared in scenarios.json.
  assert.deepEqual(SCENARIOS.F.acceptance.qaCommands.map((c) => c.argv.join(' ')), ['npm test', 'npm run build']);
});

test('host capture: invocations are read from the real stream-json task events', () => {
  const inv = extractSubagentInvocations(goodStream());
  assert.deepEqual(inv.map((i) => i.role), ['backend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer']);
  assert.equal(new Set(inv.map((i) => i.toolUseId)).size, 4, 'tool_use ids are distinct');
  assert.equal(new Set(inv.map((i) => i.parentSessionId)).size, 1, 'the parent session is shared and not fabricated');
  assert.ok(inv.every((i) => i.status === 'completed' && i.endSeq > i.startSeq && i.lifecycleErrors.length === 0));
  // An invocation that never reports back has no summary and cannot be evidence.
  const open = extractSubagentInvocations([started('x', 'spec-compliance-reviewer')]);
  assert.equal(open[0].summary, null);
  assert.equal(open[0].endSeq, null);
  // Missing ids stay null; nothing is invented.
  const bare = extractSubagentInvocations([ev('task_started', { task_id: 't', subagent_type: 'backend-engineer' })]);
  assert.deepEqual([bare[0].toolUseId, bare[0].runId, bare[0].parentSessionId === 'sess-parent'], [null, null, true]);
});
