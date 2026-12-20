const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');

const CLI = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const cls = wf.classifyClarificationReply;
const AMBIG = 'Handle the payment endpoint.';

function ambiguousState(prompt = AMBIG, extra = {}) {
  const r = wf.classifyAndRoute({ featurePrompt: prompt, ...extra });
  assert.strictEqual(r.requiresClarification, true, prompt);
  return r.recoveryState;
}

test('classifier: one class per reply, normalized, no substring matching', () => {
  const table = {
    WAIT: ['wait', 'wait!', 'WAIT', '  Pause. ', 'hold on', 'not now', 'later', 'maybe later!', 'come back later', 'resume later',
      'nanti', 'nanti saja.', 'nanti dulu', 'tunda', 'tunda dulu!', 'tunggu dulu', 'jangan dulu', 'jangan sekarang', 'belum sekarang',
      'lanjut nanti', 'saya lanjut nanti', 'wait   now'.replace('   now', '')],
    RESUME: ['resume', 'continue', 'continue now', 'proceed', 'lanjut', 'lanjutkan', 'teruskan', 'mulai lagi', 'Continue!'],
    STILL_AMBIGUOUS: ['yes', 'okay', 'sure', 'ya', 'iya', 'terserah', 'belum yakin', 'either', 'both?', 'OK.'],
    EXPLICIT_CLARIFICATION: ['document only', 'implement the backend endpoint', 'explain only', 'both', 'skip it', 'kode dan dokumentasi'],
    UNRECOGNIZED: ['', '   ', 'banana', 'wait, but explain the current behavior', 'Something about the invoice module.'],
  };
  for (const [expected, replies] of Object.entries(table)) {
    for (const r of replies) assert.strictEqual(cls(r), expected, JSON.stringify(r));
  }
  assert.strictEqual(cls(undefined), 'UNRECOGNIZED');
});

test('transitions: AMBIGUOUS -> WAIT -> DEFERRED, no dispatch, state preserved', () => {
  const start = ambiguousState(AMBIG, { initialRisk: 'HIGH' });
  const waited = wf.resumeAfterClarification(start, 'wait!');
  assert.strictEqual(waited.status, 'DEFERRED');
  assert.strictEqual(waited.requiresClarification, true);
  assert.deepStrictEqual(waited.selectedAgents, []);
  assert.strictEqual(waited.directOrchestrator, 'clarification-required');
  assert.strictEqual(waited.risk, 'HIGH');
  const d = waited.recoveryState;
  assert.deepStrictEqual([d.status, d.resumeRequired, d.originalIntentPreserved, d.ambiguityPending], ['DEFERRED', true, true, true]);
  assert.deepStrictEqual(d.orderedOperations, start.orderedOperations);
  assert.deepStrictEqual(d.unresolvedOperations, start.unresolvedOperations);
  assert.strictEqual(d.riskFloor, 'HIGH');
});

test('transitions: DEFERRED stays DEFERRED on WAIT/unknown, RESUME reopens AMBIGUOUS (never implementation)', () => {
  const start = ambiguousState();
  let st = wf.resumeAfterClarification(start, 'tunda dulu').recoveryState;
  for (const reply of ['nanti', 'banana', 'later']) {
    const r = wf.resumeAfterClarification(st, reply);
    assert.strictEqual(r.status, 'DEFERRED', reply);
    assert.deepStrictEqual(r.selectedAgents, [], reply);
    assert.deepStrictEqual(r.recoveryState.orderedOperations, start.orderedOperations, reply);
    st = r.recoveryState;
  }
  const resumed = wf.resumeAfterClarification(st, 'lanjutkan');
  assert.strictEqual(resumed.status, 'AMBIGUOUS');
  assert.strictEqual(resumed.requiresClarification, true);
  assert.deepStrictEqual(resumed.selectedAgents, []);
  assert.ok(resumed.clarificationQuestion);
  assert.strictEqual(resumed.recoveryState.resumeRequired, undefined);
  // explicit clarification after a defer/resume cycle resolves the original operation
  const done = wf.resumeAfterClarification(st, 'document only');
  assert.strictEqual(done.requiresClarification, false);
  assert.strictEqual(done.intentState, 'DOCUMENTATION');
});

test('transitions: bare confirmation keeps AMBIGUOUS, risk floor and order; WAIT on RESOLVED is a no-op', () => {
  const start = ambiguousState(AMBIG, { initialRisk: 'HIGH' });
  const r = wf.resumeAfterClarification(start, 'yes');
  assert.strictEqual(r.status, 'AMBIGUOUS');
  assert.strictEqual(r.risk, 'HIGH');
  assert.deepStrictEqual(r.recoveryState.orderedOperations, start.orderedOperations);
  const resolved = { selectionMode: 'auto', mode: 'standard', profile: 'QUICK', riskFloor: 'LOW',
    orderedOperations: [{ kind: 'affirmative', clause: 'Fix null check in API handler' }], unresolvedOperations: [], preservedIntent: {} };
  const w = wf.resumeAfterClarification(resolved, 'wait');
  assert.strictEqual(w.status, 'RESOLVED');
  assert.strictEqual(w.requiresClarification, false);
  assert.deepStrictEqual(w.selectedAgents, []);
});

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: r.status, json: JSON.parse(r.stdout || '{}') };
}

test('state file: DEFERRED persists, RESUME restores, --cleanup never removes unresolved/deferred work', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-defer-'));
  const file = path.join(dir, 'state.json');
  try {
    assert.strictEqual(cli(['route', '--write-state', file, '--compact', '--', AMBIG]).status, 0);
    const original = JSON.parse(fs.readFileSync(file, 'utf8')).recoveryState;
    const wait = cli(['clarify', '--state-file', file, '--cleanup', '--compact', '--', 'nanti saja']);
    assert.strictEqual(wait.json.status, 'DEFERRED');
    assert.ok(fs.existsSync(file), 'cleanup must not delete deferred work');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).recoveryState;
    assert.strictEqual(saved.status, 'DEFERRED');
    assert.deepStrictEqual(saved.orderedOperations, original.orderedOperations);
    const resume = cli(['clarify', '--state-file', file, '--cleanup', '--compact', '--', 'resume']);
    assert.strictEqual(resume.json.status, 'AMBIGUOUS');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).recoveryState.status, 'AMBIGUOUS');
    cli(['clarify', '--state-file', file, '--cleanup', '--compact', '--', 'document only']);
    assert.ok(!fs.existsSync(file), 'explicit resolution + --cleanup removes the managed file');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('contract artifact hash prefixes: 6-64 hex accepted, <6 / >64 / non-hex rejected', () => {
  const problems = (hash) => wf.parseWorkflowState([
    'Phase: PHASE_1', 'Mode: lean', 'Artifacts: ui-ux-spec | COMPLETED | sha256:' + hash,
  ].join('\n')).artifactProblems;
  for (const h of ['abcde', 'g'.repeat(8), 'a'.repeat(65)]) assert.match(problems(h).join(' '), /malformed sha256/, h);
  for (const h of ['abcdef', 'a'.repeat(12), 'a'.repeat(63), 'a'.repeat(64), 'A'.repeat(64)]) assert.deepStrictEqual(problems(h), [], h);
});
