'use strict';
// The benchmark's pass/fail oracle must reject the untouched fixture and accept a known-correct solution,
// otherwise PASS/FAIL in benchmark/native-e2e runs would mean nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { probe } = require('../benchmark/native-e2e/run.js');
const SCENARIOS = require('../benchmark/native-e2e/scenarios.json');

const E2E = path.join(__dirname, '..', 'benchmark', 'native-e2e');

function fixtureCopy(overlayKey) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-probe-'));
  fs.cpSync(path.join(E2E, 'fixture'), dir, { recursive: true });
  if (overlayKey) fs.cpSync(path.join(E2E, 'reference', overlayKey), dir, { recursive: true });
  return dir;
}

for (const key of ['Q', 'C', 'F']) {
  test(`scenario ${key}: probe rejects the untouched fixture`, () => {
    const dir = fixtureCopy();
    try {
      const res = probe(dir, key);
      assert.ok(res.probeCrashed || Object.values(res).some((v) => v !== true), JSON.stringify(res));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`scenario ${key}: probe accepts the reference solution`, () => {
    const dir = fixtureCopy(key);
    try {
      const res = probe(dir, key);
      assert.ok(!res.probeCrashed, JSON.stringify(res));
      assert.deepStrictEqual(Object.values(res).filter((v) => v !== true), [], JSON.stringify(res));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// The real router must accept each scenario prompt and pick the profile the scenario measures; otherwise the run
// would measure the ambiguity gate (or a hand-routed fallback) instead of that profile.
for (const [key, sc] of Object.entries(SCENARIOS)) {
  test(`scenario ${key}: the first prompt routes to ${sc.profile} without a clarification stop`, () => {
    const prompt = sc.turns[0].replace(/^\/ship-feature /, '');
    const cli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
    const out = JSON.parse(cp.spawnSync(process.execPath, [cli, 'route', '--brief', '--compact', '--', prompt], { encoding: 'utf8' }).stdout);
    assert.strictEqual(out.requiresClarification, undefined, out.clarificationQuestion);
    assert.strictEqual(out.profile, sc.profile);
    for (const a of sc.expectAllAgents) assert.ok(out.selectedAgents.includes(a) || sc.profile === 'FULL', `${a} selected`);
  });
}
