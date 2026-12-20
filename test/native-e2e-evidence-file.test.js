const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadEvidenceFile } = require('../benchmark/native-e2e/run.js');

test('loadEvidenceFile: bounded regular JSON file, its directory is the evidence root', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-evfile-'));
  try {
    const good = path.join(dir, 'evidence.json');
    fs.writeFileSync(good, '{"schemaVersion":1}');
    const r = loadEvidenceFile(good);
    assert.deepEqual(r.evidence, { schemaVersion: 1 });
    assert.equal(r.evidenceRoot, fs.realpathSync(dir));
    fs.writeFileSync(path.join(dir, 'bad.json'), '{nope');
    assert.throws(() => loadEvidenceFile(path.join(dir, 'bad.json')), /not valid JSON/);
    assert.throws(() => loadEvidenceFile(path.join(dir, 'missing.json')), /ENOENT/);
    assert.throws(() => loadEvidenceFile(dir), /not a regular file/);
    fs.writeFileSync(path.join(dir, 'big.json'), Buffer.alloc(8 * 1024 * 1024 + 1, 32));
    assert.throws(() => loadEvidenceFile(path.join(dir, 'big.json')), /exceeds/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const crypto = require('node:crypto');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');
const { reevaluateAcceptance } = require('../benchmark/native-e2e/run.js');
const SCENARIOS = require('../benchmark/native-e2e/scenarios.json');

test('RECOVERY_STATE_INCOMPLETE: only a state that can reconstruct the intent may be written', () => {
  for (const bad of [null, undefined, {}, { orderedOperations: [], unresolvedOperations: [] },
    { orderedOperations: [{ kind: 'ambiguous', clause: 'x' }], unresolvedOperations: [] }]) {
    assert.equal(wf.incompleteRecoveryStateError(bad).errorCode, 'RECOVERY_STATE_INCOMPLETE');
  }
  const real = wf.classifyAndRoute({ featurePrompt: 'Handle the payment endpoint.' }).recoveryState;
  assert.equal(wf.incompleteRecoveryStateError(real), null);
});

test('accept: evidence is bound post-run to the recorded task, candidate patch and contract', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-accept-'));
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  try {
    const patch = 'diff --git a/src/a.js b/src/a.js\n+changed\n';
    fs.writeFileSync(path.join(dir, 'run.patch'), patch);
    const art = (name) => { fs.writeFileSync(path.join(dir, name), `${name}\n`); return { artifactPath: name, artifactSha256: sha(`${name}\n`) }; };
    const HEAD = 'a'.repeat(40);
    const CONTRACT = 'c'.repeat(64);
    const record = (over = {}) => ({
      scenario: 'F', status: 'PASS', repo: { head: HEAD },
      artifacts: { patch: 'run.patch' },
      verification: {
        checks: Object.fromEntries(SCENARIOS.F.acceptance.requiredChecks.map((c) => [c, true])),
        stage: { approvalGate: { computedRevision: 'rev-abc123', contractSha256: CONTRACT, ...over } },
      },
    });
    const evidence = (over = {}) => ({
      schemaVersion: 1,
      task: { taskId: 'F', contractRevision: 'rev-abc123', contractSha256: CONTRACT },
      candidate: { commitSha: HEAD, patchSha256: sha(patch), ...over },
      reviews: [
        { reviewerRole: 'spec-compliance-reviewer', reviewerId: 'r-spec', runId: 'run-1', sessionId: 's-1', invocationId: 'toolu-1', verdict: 'PASS', ...art('r1.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
        { reviewerRole: 'quality-unslop-reviewer', reviewerId: 'r-qual', runId: 'run-2', sessionId: 's-2', invocationId: 'toolu-2', verdict: 'PASS', ...art('r2.md'), createdAt: '2026-12-20T00:00:00Z', findings: [] },
      ],
      qa: { candidateCommitSha: HEAD, environment: 'disposable-copy', isolated: true, createdAt: '2026-12-20T00:00:00Z', ...art('qa.txt'),
        commands: [{ name: 'unit', command: 'npm test', exitCode: 0 }], requiredChecks: ['unit'], testSummary: { tests: 5, pass: 5, fail: 0 }, verdict: 'PASS' },
    });
    const run = (rec, ev) => {
      fs.writeFileSync(path.join(dir, 'rec.json'), JSON.stringify(rec));
      fs.writeFileSync(path.join(dir, 'ev.json'), JSON.stringify(ev));
      return reevaluateAcceptance(path.join(dir, 'rec.json'), path.join(dir, 'ev.json'));
    };
    const ok = run(record(), evidence());
    // Schema, artifact integrity and candidate/contract binding hold, but nothing proves who ran the reviewers or QA:
    // self-declared evidence is never FULL ACCEPTED (provenance is separate from validity).
    assert.equal(ok.evidenceStatus, 'PASS');
    assert.equal(ok.trust.provenance, 'SELF_REPORTED');
    assert.equal(ok.trust.identityAuthentication, 'NOT_AVAILABLE');
    assert.equal(ok.fullyAcceptedTask, false);
    assert.equal(ok.fullyAcceptedTaskStatus, 'NOT_EVALUATED');
    assert.match(ok.evidenceReasons.join('\n'), /no host-observed capture/);
    // Evidence for another candidate patch is STALE, never accepted.
    const stale = run(record(), evidence({ patchSha256: 'b'.repeat(64) }));
    assert.equal(stale.evidenceStatus, 'STALE');
    assert.equal(stale.fullyAcceptedTask, false);
    // A record without the persisted contract digest cannot bind the contract: NOT_EVALUATED.
    const old = run(record({ contractSha256: undefined }), evidence());
    assert.equal(old.evidenceStatus, 'NOT_EVALUATED');
    assert.equal(old.fullyAcceptedTask, false);
    assert.throws(() => reevaluateAcceptance(path.join(dir, 'nope.json'), path.join(dir, 'ev.json')), /ENOENT/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
