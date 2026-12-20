// V5.2: reviewer invocations and QA execution are captured by the runner itself. Caller-supplied JSON can be
// schema-valid and hash-valid and still never reaches FULL ACCEPTED. These tests exercise the real capture code
// (real subprocesses for QA, real stream-json event shapes for reviewers); only the model output is synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const run = require('../benchmark/native-e2e/run.js');
const SCENARIOS = require('../benchmark/native-e2e/scenarios.json');

const { captureHostEvidence, buildHostEvidence, evaluateAcceptance, extractSubagentInvocations, parseReviewResult, reevaluateAcceptance } = run;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const HEAD = 'a'.repeat(40);
const CONTRACT = 'c'.repeat(64);
const PATCH = 'diff --git a/src/a.js b/src/a.js\n+changed\n';
const PASS_REPORT = (who = 'a') => `STATUS: COMPLETED\nSUMMARY: reviewed by ${who}\nREVIEW_RESULT: {"verdict":"PASS","findings":[]}`;
const ev = (subtype, o) => JSON.stringify({ type: 'system', subtype, session_id: 'sess-parent', ...o });
const started = (taskId, role) => ev('task_started', { task_id: taskId, run_id: `run-${taskId}`, tool_use_id: `toolu-${taskId}`, subagent_type: role });
const finished = (taskId, summary, status = 'completed') => ev('task_notification', { task_id: taskId, run_id: `run-${taskId}`, tool_use_id: `toolu-${taskId}`, status, summary });

// A realistic order: implementation first, then both reviewers and QA see the final candidate.
const goodStream = (over = {}) => {
  const reports = { spec: PASS_REPORT('spec'), quality: PASS_REPORT('quality'), qa: 'STATUS: COMPLETED\nSUMMARY: ran', ...over };
  return [
    started('impl', 'backend-engineer'), finished('impl', 'STATUS: COMPLETED'),
    started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'),
    finished('spec', reports.spec), finished('quality', reports.quality),
    started('qa', 'qa-engineer'), finished('qa', reports.qa),
  ];
};

function fixture(t, { script = "console.log('ℹ tests 5');console.log('ℹ pass 5');console.log('ℹ fail 0');", qaOver = {}, lines = goodStream() } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-host-'));
  // On Windows a timed-out command is run through cmd.exe: the shell is killed but its child can outlive it and hold the
  // directory, so cleanup retries until that short-lived orphan exits.
  // If it still cannot be removed on Windows (EBUSY/EPERM), the OS temp cleaner owns it; the assertions above are unaffected.
  t.after(() => {
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 }); } catch (err) {
      if (!(process.platform === 'win32' && ['EBUSY', 'EPERM'].includes(err.code))) throw err;
    }
  });
  const cand = path.join(root, 'cand');
  fs.mkdirSync(path.join(cand, 'src'), { recursive: true }); fs.mkdirSync(path.join(cand, 'test'));
  fs.writeFileSync(path.join(cand, 'package.json'), '{"name":"x"}');
  fs.writeFileSync(path.join(cand, 'src', 'a.js'), 'one\n');
  fs.writeFileSync(path.join(cand, 'count.js'), script);
  const evidenceDir = path.join(root, 'out', 'run-1.evidence');
  const qaCommands = [{ name: 'unit', argv: ['node', 'count.js'], countsTests: true, timeoutSeconds: 20, ...qaOver }];
  const host = captureHostEvidence({ evidenceDir, runId: 'run-1', rawLines: lines, qaCommands, candidateDir: cand, capturedAt: '2026-12-20T00:00:00Z' });
  const binding = { taskId: 'F', contractRevision: 'rev-abc123', contractSha256: CONTRACT, commitSha: HEAD, patchSha256: sha(PATCH), evidenceRoot: evidenceDir, hostObserved: host };
  return { root, cand, evidenceDir, host, binding };
}
const checksF = Object.fromEntries(SCENARIOS.F.acceptance.requiredChecks.map((c) => [c, true]));
const accept = (evidence, binding) => evaluateAcceptance({ status: 'PASS', checks: checksF, scenario: SCENARIOS.F, evidence, evidenceContext: binding });

test('host capture: runner-built evidence is HOST_OBSERVED and can reach ACCEPTED, with honest isolation fields', (t) => {
  const f = fixture(t);
  const evidence = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  const r = accept(evidence, f.binding);
  assert.equal(r.fullyAcceptedTaskStatus, 'ACCEPTED');
  assert.equal(r.trust.provenance, 'HOST_OBSERVED');
  assert.equal(r.trust.identityAuthentication, 'NOT_AVAILABLE');
  assert.deepEqual(r.trust.isolation, { workspaceMode: 'DISPOSABLE_COPY', osSandbox: 'NOT_PROVIDED', networkIsolation: 'NOT_PROVIDED' });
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
});

test('host capture: schema-valid, hash-valid, self-declared evidence is NEVER fully accepted', (t) => {
  const f = fixture(t);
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

test('host capture: evidence that reuses the runner ids but is not the runner-built evidence cannot be upgraded via accept', (t) => {
  const f = fixture(t);
  const built = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  const dir = path.join(f.root, 'rec'); fs.mkdirSync(dir);
  fs.cpSync(f.evidenceDir, path.join(dir, 'run-1.evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.patch'), PATCH);
  const record = {
    scenario: 'F', status: 'PASS', run_id: 'run-1', repo: { head: HEAD }, artifacts: { patch: 'run.patch' },
    verification: { checks: checksF, stage: { approvalGate: { computedRevision: 'rev-abc123', contractSha256: CONTRACT } } },
    hostObserved: f.host,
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

test('host capture: contradictions between evidence and capture are INVALID', (t) => {
  const f = fixture(t);
  const mutate = (fn) => { const e = buildHostEvidence(f.host, f.binding, f.evidenceDir); fn(e); return accept(e, f.binding); };
  const cases = [
    ['declared exit differs from observed', (e) => { e.qa.commands[0].exitCode = 1; }, /declared exit 1 but the host observed 0/],
    ['declared test counts differ from parsed output', (e) => { e.qa.testSummary = { tests: 50, pass: 50, fail: 0 }; }, /testSummary differs/],
    ['reviewer verdict differs from the captured report', (e) => { e.reviews[0].verdict = 'BLOCKED'; }, /differs from the captured report/],
    ['reviewer id differs from the invocation', (e) => { e.reviews[0].reviewerId = 'someone-else'; }, /ids differ from the captured invocation/],
    ['reviewer artifact digest differs from the captured report', (e) => { fs.writeFileSync(path.join(f.evidenceDir, 'alt.txt'), 'alt'); e.reviews[0].artifactPath = 'alt.txt'; e.reviews[0].artifactSha256 = sha('alt'); }, /artifact digest differs/],
  ];
  for (const [label, fn, pattern] of cases) {
    const r = mutate(fn);
    assert.equal(r.evidenceStatus, 'INVALID', label);
    assert.equal(r.fullyAcceptedTask, false, label);
    assert.match(r.evidenceReasons.join('\n'), pattern, label);
  }
});

test('host capture: reviewers or QA that ran before the last implementation are STALE, never accepted', (t) => {
  const lines = [
    started('impl1', 'backend-engineer'), finished('impl1', 'STATUS: COMPLETED'),
    started('spec', 'spec-compliance-reviewer'), started('quality', 'quality-unslop-reviewer'),
    started('impl2', 'backend-engineer'), // a later fix lands while reviewers are still looking at the old candidate
    finished('spec', PASS_REPORT('spec')), finished('quality', PASS_REPORT('quality')), finished('impl2', 'STATUS: COMPLETED'),
    started('qa', 'qa-engineer'), finished('qa', 'STATUS: COMPLETED'),
  ];
  const f = fixture(t, { lines });
  const r = accept(buildHostEvidence(f.host, f.binding, f.evidenceDir), f.binding);
  assert.equal(r.evidenceStatus, 'STALE');
  assert.equal(r.fullyAcceptedTask, false);
  assert.match(r.evidenceReasons.join('\n'), /ran before the last implementation finished/);
});

test('host capture: a reviewer without a machine-readable REVIEW_RESULT yields no review entry (NOT_EVALUATED)', (t) => {
  const f = fixture(t, { lines: goodStream({ spec: 'STATUS: COMPLETED\nSUMMARY: looks fine to me, PASS' }) });
  const e = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  assert.deepEqual(e.reviews.map((r) => r.reviewerRole), ['quality-unslop-reviewer']);
  const r = accept(e, f.binding);
  assert.equal(r.fullyAcceptedTask, false);
  assert.equal(r.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
  assert.equal(parseReviewResult('REVIEW_RESULT: {"verdict":"MAYBE","findings":[]}'), null);
  assert.equal(parseReviewResult('REVIEW_RESULT: {not json'), null);
  assert.equal(parseReviewResult('REVIEW_RESULT: {"verdict":"PASS"}'), null);
});

test('host capture: a QA agent that reported BLOCKED is never converted to PASS by the host run', (t) => {
  const f = fixture(t, { lines: goodStream({ qa: 'STATUS: BLOCKED\nSUMMARY: Bash was denied' }) });
  const e = buildHostEvidence(f.host, f.binding, f.evidenceDir);
  assert.equal(e.qa.verdict, 'BLOCKED');
  const r = accept(e, f.binding);
  assert.equal(r.fullyAcceptedTask, false);
  assert.equal(r.qaStatus, 'BLOCKED');
  // Overriding the verdict in the evidence is a contradiction with the captured agent report.
  e.qa.verdict = 'PASS';
  assert.equal(accept(e, f.binding).evidenceStatus, 'INVALID');
});

test('host capture: real process outcomes — non-zero exit, timeout, cannot start, oversize, workspace edit', (t) => {
  const outcome = (opts) => {
    const f = fixture(t, opts);
    const e = buildHostEvidence(f.host, f.binding, f.evidenceDir);
    return { f, e, r: accept(e, f.binding) };
  };
  const failing = outcome({ script: "console.log('ℹ tests 5');console.log('ℹ pass 3');console.log('ℹ fail 2');process.exit(1)" });
  assert.equal(failing.f.host.qa.commands[0].exitCode, 1);
  assert.deepEqual(failing.f.host.qa.commands[0].tests, { tests: 5, pass: 3, fail: 2 });
  assert.equal(failing.e.qa.verdict, 'FAIL');
  assert.equal(failing.r.fullyAcceptedTask, false);
  assert.equal(failing.r.qaStatus, 'FAIL');

  const slow = outcome({ script: 'setTimeout(()=>{}, 4000)', qaOver: { timeoutSeconds: 1 } });
  assert.equal(slow.f.host.qa.commands[0].timedOut, true);
  assert.equal(slow.f.host.qa.commands[0].exitCode, null, 'a killed process has no exit code to vouch for');
  assert.equal(slow.e.qa, undefined);
  assert.equal(slow.r.qaStatus, 'NOT_EVALUATED');
  assert.equal(slow.r.fullyAcceptedTask, false);

  const missing = outcome({ qaOver: { argv: ['definitely-not-a-real-binary-xyz'] } });
  assert.ok(missing.f.host.qa.commands[0].spawnError || missing.f.host.qa.commands[0].exitCode !== 0);
  assert.equal(missing.r.fullyAcceptedTask, false);
  if (missing.f.host.qa.commands[0].exitCode === null) {
    assert.equal(missing.e.qa, undefined, 'no exit code, no QA entry');
    assert.equal(missing.r.qaStatus, 'NOT_EVALUATED');
  }

  const noisy = outcome({ script: "const b=Buffer.alloc(1024*1024,97);for(let i=0;i<10;i++)process.stdout.write(b)" });
  assert.equal(noisy.f.host.qa.commands[0].truncated, true);
  assert.equal(noisy.e.qa, undefined, 'truncated output is not evidence');
  assert.equal(noisy.r.fullyAcceptedTask, false);

  const edits = outcome({ script: "require('fs').writeFileSync('src/a.js','tampered\\n');console.log('ℹ tests 5');console.log('ℹ pass 5');console.log('ℹ fail 0')" });
  assert.equal(edits.f.host.qa.workspace.unchanged, false);
  assert.equal(edits.e.qa.verdict, 'FAIL');
  assert.equal(edits.r.fullyAcceptedTask, false);
});

test('host capture: evidence JSON cannot request commands; only the scenario policy runs', (t) => {
  const f = fixture(t);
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
  assert.ok(inv.every((i) => i.status === 'completed' && i.endSeq > i.startSeq));
  // An invocation that never reports back has no summary and cannot be evidence.
  const open = extractSubagentInvocations([started('x', 'spec-compliance-reviewer')]);
  assert.equal(open[0].summary, null);
});
