'use strict';
// The benchmark must not send "approved" unless the approval gate really held: a written contract, an untouched
// src/ and test/, and a validator that answers WAIT_FOR_HUMAN_APPROVAL in AWAITING_APPROVAL with a matching revision.
// A boolean that only says "a file exists" would let a broken run count as a passing FULL run.
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validateApprovalGate, runOnce } = require('../benchmark/native-e2e/run.js');

const REAL_VALIDATOR = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const REV = 'rev-0123abcd';
const GOOD = { ok: true, action: 'WAIT_FOR_HUMAN_APPROVAL', phase: 'AWAITING_APPROVAL', computedRevision: REV, recordedRevision: REV };

const roots = [];
test.after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
const tmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); roots.push(d); return d; };
const git = (dir, ...a) => cp.spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, encoding: 'utf8' });

// A git workspace with a committed src/ and test/, and an optional contract.
function workspace({ contract = `# Contract\nContract revision: ${REV}\n`, repo = true } = {}) {
  const dir = tmp('sf-gate-');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(dir, 'test', 'a.test.js'), '// t\n');
  if (repo) { git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base'); }
  if (contract !== null) {
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'task-contract.md'), contract);
  }
  return dir;
}

// A stand-in for workflow-check.js that prints exactly what the test asks for and exits with the chosen code.
function fakeValidator({ stdout, exit = 0 }) {
  const file = path.join(tmp('sf-gate-validator-'), 'workflow-check.js');
  fs.writeFileSync(file, `process.stdout.write(${JSON.stringify(stdout)}); process.exit(${exit});\n`);
  return file;
}
const json = (o) => JSON.stringify(o);

test('a valid WAIT_FOR_HUMAN_APPROVAL answer with a matching revision passes the gate', () => {
  const r = validateApprovalGate(workspace(), fakeValidator({ stdout: json(GOOD) }));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.exitCode, 0);
  assert.equal(r.jsonValid, true);
  assert.equal(r.validatorOk, true);
  assert.equal(r.action, 'WAIT_FOR_HUMAN_APPROVAL');
  assert.equal(r.phase, 'AWAITING_APPROVAL');
  assert.equal(r.revisionMatch, true);
  assert.equal(r.computedRevision, REV);
});

const NEGATIVE = [
  ['the contract file is missing', () => ({ dir: workspace({ contract: null }), v: fakeValidator({ stdout: json(GOOD) }) }), /missing docs\/task-contract\.md/, { contractExists: false }],
  ['the validator exits non-zero even though its JSON says ok', () => ({ dir: workspace(), v: fakeValidator({ stdout: json(GOOD), exit: 1 }) }), /validator exited 1/, { exitCode: 1 }],
  ['the validator output is not JSON', () => ({ dir: workspace(), v: fakeValidator({ stdout: '{"ok": true, ' }) }), /not valid JSON/, { jsonValid: false }],
  ['the validator prints nothing', () => ({ dir: workspace(), v: fakeValidator({ stdout: '' }) }), /not valid JSON/, { jsonValid: false }],
  ['the validator output is JSON but not an object', () => ({ dir: workspace(), v: fakeValidator({ stdout: 'true' }) }), /not valid JSON/, { jsonValid: false }],
  ['the validator says ok:false', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, ok: false, reason: 'section 7 incomplete' }) }) }), /section 7 incomplete/, { validatorOk: false }],
  ['the validator ok is the string "true"', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, ok: 'true' }) }) }), /validator ok=true/, { validatorOk: 'true' }],
  ['the action is not WAIT_FOR_HUMAN_APPROVAL', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, action: 'RUN_BACKEND' }) }) }), /unexpected action=RUN_BACKEND/, { action: 'RUN_BACKEND' }],
  ['the phase is not AWAITING_APPROVAL', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, phase: 'PHASE_2' }) }) }), /unexpected phase=PHASE_2/, { phase: 'PHASE_2' }],
  ['the recorded revision differs from the computed one', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, recordedRevision: 'rev-ffffffff' }) }) }), /revision mismatch/, { revisionMatch: false }],
  ['the recorded revision is missing', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, recordedRevision: null }) }) }), /revision mismatch/, { revisionMatch: false }],
  ['the computed revision is not a rev-<hex> value', () => ({ dir: workspace(), v: fakeValidator({ stdout: json({ ...GOOD, computedRevision: 'abc', recordedRevision: 'abc' }) }) }), /revision mismatch/, { revisionMatch: false }],
  ['the revision written in the contract file differs from the computed one', () => ({ dir: workspace({ contract: '# Contract\nContract revision: rev-eeeeeeee\n' }), v: fakeValidator({ stdout: json(GOOD) }) }), /revision mismatch/, { revisionMatch: false }],
];
for (const [name, build, reason, fields] of NEGATIVE) {
  test(`the gate fails when ${name}`, () => {
    const { dir, v } = build();
    const r = validateApprovalGate(dir, v);
    assert.equal(r.ok, false);
    assert.match(r.reason, reason);
    for (const [k, want] of Object.entries(fields)) assert.deepEqual(r[k], want, `${k}: ${JSON.stringify(r)}`);
  });
}

test('the gate fails when src/ was modified before approval', () => {
  const dir = workspace();
  fs.appendFileSync(path.join(dir, 'src', 'a.js'), '// edited before approval\n');
  const r = validateApprovalGate(dir, fakeValidator({ stdout: json(GOOD) }));
  assert.equal(r.ok, false);
  assert.equal(r.srcUntouched, false);
  assert.match(r.reason, /src\/ or test\/ modified/);
});

test('the gate fails when a new file appeared under test/ before approval', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'test', 'new.test.js'), '// early\n');
  const r = validateApprovalGate(dir, fakeValidator({ stdout: json(GOOD) }));
  assert.equal(r.ok, false);
  assert.equal(r.srcUntouched, false);
});

test('the gate fails when git cannot prove src/ and test/ are untouched', () => {
  const r = validateApprovalGate(workspace({ repo: false }), fakeValidator({ stdout: json(GOOD) }));
  assert.equal(r.ok, false);
  assert.equal(r.srcUntouched, false);
  assert.match(r.reason, /git status failed/);
});

test('the real validator rejects an invalid contract, so the gate fails', () => {
  const dir = workspace({ contract: `# not a real contract\nContract revision: ${REV}\n` });
  const r = validateApprovalGate(dir, REAL_VALIDATOR);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.notEqual(r.reason, 'valid WAIT_FOR_HUMAN_APPROVAL gate');
});

// ---- the run must stop before it sends "approved" ----

// A disposable workspace shaped like the benchmark's: git repo, src/, test/, and the validator where runOnce looks for it.
function injectedSetup(validatorFile) {
  return () => {
    const dir = workspace({ contract: null });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'g', version: '1.0.0', scripts: { test: 'node -e "console.log(\'# tests 0\')"' } }));
    const dest = path.join(dir, '.claude', 'skills', 'ship-feature', 'scripts');
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(validatorFile, path.join(dest, 'workflow-check.js'));
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'install');
    return dir;
  };
}
const turnResult = () => ({ code: 0, timedOut: false, durationS: 1, err: '', agents: [], tools: {}, steps: {}, sample: {}, retries: 0, errors: [], timeline: [], result: null, session: 's1', raw: [] });

async function driveFullRun({ writeContract, validator }) {
  const prompts = [];
  const outDir = tmp('sf-gate-out-');
  const rawDir = tmp('sf-gate-raw-');
  const record = await runOnce('claude', 'F', 'test-model', 1, outDir, {
    setup: injectedSetup(validator),
    rawDir,
    runTurn: async ({ prompt, dir }) => {
      prompts.push(prompt);
      if (prompts.length === 1 && writeContract) {
        fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'docs', 'task-contract.md'), `# Contract\nContract revision: ${REV}\n`);
      }
      return turnResult();
    },
  });
  return { record, prompts };
}

test('a failed gate stops the run before the approval turn and the run cannot pass', async () => {
  const { record, prompts } = await driveFullRun({ writeContract: false, validator: fakeValidator({ stdout: json(GOOD) }) });
  assert.equal(prompts.length, 1, `the approval turn must not be sent, got: ${JSON.stringify(prompts)}`);
  assert.ok(!prompts.includes('approved'));
  assert.notEqual(record.status, 'PASS');
  const v = record.verification;
  assert.equal(v.checks.gateBeforeEdits, false);
  assert.equal(v.checks.completed, false);
  assert.equal(v.stage.approvalGate.ok, false);
  assert.match(v.stage.approvalGate.reason, /missing docs\/task-contract\.md/);
  assert.match(v.probes.skipped, /approval gate failed/);
});

test('a validator that fails stops the run before the approval turn even though the contract exists', async () => {
  const { record, prompts } = await driveFullRun({ writeContract: true, validator: fakeValidator({ stdout: json(GOOD), exit: 2 }) });
  assert.equal(prompts.length, 1);
  assert.notEqual(record.status, 'PASS');
  assert.equal(record.verification.stage.approvalGate.exitCode, 2);
  assert.equal(record.verification.checks.gateBeforeEdits, false);
});

test('the per-run record keeps the validator evidence, not only a boolean', async () => {
  const { record } = await driveFullRun({ writeContract: true, validator: fakeValidator({ stdout: json(GOOD) }) });
  const g = record.verification.stage.approvalGate;
  for (const k of ['ok', 'contractExists', 'srcUntouched', 'exitCode', 'jsonValid', 'validatorOk', 'action', 'phase', 'computedRevision', 'recordedRevision', 'fileRevision', 'revisionMatch', 'reason']) {
    assert.ok(k in g, `approvalGate.${k} missing`);
  }
  assert.equal(g.action, 'WAIT_FOR_HUMAN_APPROVAL');
  assert.equal(g.computedRevision, REV);
});

test('positive control: a valid gate lets the approval turn through', async () => {
  const { record, prompts } = await driveFullRun({ writeContract: true, validator: fakeValidator({ stdout: json(GOOD) }) });
  assert.deepEqual(prompts.map((p) => p === 'approved'), [false, true], JSON.stringify(prompts));
  assert.equal(record.verification.stage.approvalGate.ok, true);
  assert.equal(record.verification.checks.gateBeforeEdits, true);
});
