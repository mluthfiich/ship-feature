'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const prep = require('../benchmark/blind-review/prepare.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const fsPath = (rel) => path.join(REPO_ROOT, ...rel.split('/'));

function listTree(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listTree(path.join(dir, entry.name), rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function dirDigests(relDir) {
  const dir = fsPath(relDir);
  return Object.fromEntries(listTree(dir).map((rel) => [rel, sha256(fs.readFileSync(path.join(dir, ...rel.split('/'))))]));
}

test('blind-review preparation: deterministic dataset, private mapping, null template, and NOT RUN status', () => {
  const sourceBefore = dirDigests(prep.SOURCE_DIR_REL);
  const a = prep.buildArtifacts();
  const b = prep.buildArtifacts();
  assert.deepStrictEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [rel, buffer] of a.files) {
    assert.ok(buffer.equals(b.files.get(rel)), `${rel} must be deterministic`);
  }

  const { manifest, mapping, preparation, scoreTemplate, files } = a;
  assert.strictEqual(manifest.schemaVersion, 1);
  assert.strictEqual(manifest.status, 'NOT RUN');
  assert.strictEqual(manifest.evaluatorRuns, 0);
  assert.strictEqual(manifest.scores, null);
  assert.strictEqual(manifest.source.recordCount, 20);
  assert.strictEqual(manifest.source.patchCount, 20);
  assert.strictEqual(manifest.source.baseHead, '70d6bb49c2ce8d14535b0fc4e4696b1bbf3fb2f4');
  assert.strictEqual(manifest.source.historicalRawUntouched, true);
  assert.strictEqual(manifest.implementations.length, 20);
  assert.deepStrictEqual(manifest.implementations.map((i) => i.implId),
    Array.from({ length: 20 }, (_, index) => `impl-${String(index + 1).padStart(2, '0')}`));
  const hashes = manifest.implementations.map((i) => i.sha256);
  assert.strictEqual(new Set(hashes).size, 20);
  assert.deepStrictEqual(hashes, [...hashes].sort());
  assert.ok(manifest.implementations.some((i) => i.bytes === 0));
  assert.ok(manifest.implementations.some((i) => i.bytes === 9456));
  for (const implementation of manifest.implementations) {
    const patchBuffer = files.get(`${prep.DATASET_REL}/${implementation.patch}`);
    assert.ok(patchBuffer, `missing patch file entry ${implementation.patch}`);
    assert.strictEqual(patchBuffer.length, implementation.bytes);
    assert.strictEqual(sha256(patchBuffer), implementation.sha256);
  }
  const publicManifestText = JSON.stringify(manifest);
  assert.ok(!publicManifestText.includes('"arm"'));
  assert.ok(!publicManifestText.includes('"direct"'));
  assert.ok(!publicManifestText.includes('"skill"'));
  assert.ok(!publicManifestText.includes('20261219T'));

  const scenarios = JSON.parse(fs.readFileSync(fsPath('benchmark/native-e2e/scenarios.json'), 'utf8'));
  const expectedTask = `${scenarios.C.turns[0].replace(/^\/ship-feature /, '')}\n`;
  assert.strictEqual(files.get(`${prep.DATASET_REL}/task.md`).toString('utf8'), expectedTask);
  assert.ok(!expectedTask.includes('/ship-feature'));
  assert.ok(files.get(`${prep.DATASET_REL}/rubric.md`)
    .equals(fs.readFileSync(fsPath('benchmark/evaluation/quality-rubric.md'))));
  for (const fixtureRel of listTree(fsPath('benchmark/native-e2e/fixture'))) {
    assert.ok(files.get(`${prep.DATASET_REL}/fixture/${fixtureRel}`)
      .equals(fs.readFileSync(fsPath(`benchmark/native-e2e/fixture/${fixtureRel}`))));
  }

  assert.strictEqual(preparation.blindReview.status, 'NOT RUN');
  assert.strictEqual(preparation.evaluatorRuns, 0);
  assert.strictEqual(preparation.scores, null);
  assert.strictEqual(preparation.dataset.implementationCount, 20);
  assert.strictEqual(preparation.dataset.manifestSha256, sha256(files.get(`${prep.DATASET_REL}/manifest.json`)));
  assert.deepStrictEqual(preparation.source.statusCounts, { PASS: 18, BLOCKED: 1, FAIL: 1 });
  assert.deepStrictEqual(preparation.source.armStatusCounts, {
    'direct:PASS': 10, 'skill:BLOCKED': 1, 'skill:PASS': 8, 'skill:FAIL': 1,
  });
  assert.match(preparation.source.warnings.join('\n'), /21 run records.*20 JSON run records and 20 patch files/);

  assert.strictEqual(scoreTemplate.status, 'NOT RUN');
  assert.strictEqual(scoreTemplate.evaluatorRuns, 0);
  assert.strictEqual(scoreTemplate.scores, null);
  assert.strictEqual(scoreTemplate.implementations.length, 20);
  const weightSum = Object.values(scoreTemplate.weights).reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9);
  for (const implementation of scoreTemplate.implementations) {
    assert.strictEqual(implementation.weightedScore, null);
    for (const value of Object.values(implementation.criteria)) assert.strictEqual(value, null);
  }
  assert.ok(files.get(prep.TEMPLATE_REL).equals(Buffer.from(`${JSON.stringify(scoreTemplate, null, 2)}\n`)));

  const entries = mapping.entries;
  assert.strictEqual(entries.length, 20);
  assert.deepStrictEqual(entries.map((e) => e.implId), manifest.implementations.map((i) => i.implId));
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    assert.strictEqual(entry.patchSha256, manifest.implementations[index].sha256);
    assert.strictEqual(sha256(files.get(entry.patch)), entry.patchSha256);
    assert.ok(fs.existsSync(fsPath(entry.sourceRecord)), `missing source record ${entry.sourceRecord}`);
    assert.strictEqual(sha256(fs.readFileSync(fsPath(entry.sourceRecord))), entry.sourceRecordSha256);
    assert.strictEqual(sha256(fs.readFileSync(fsPath(entry.sourcePatch))), entry.patchSha256);
    assert.ok(['direct', 'skill'].includes(entry.arm));
    assert.ok(['PASS', 'FAIL', 'BLOCKED'].includes(entry.status));
  }

  const after = dirDigests(prep.SOURCE_DIR_REL);
  assert.deepStrictEqual(after, sourceBefore, 'historical raw campaign files must not change');
});

test('blind-review preparation: --check passes on the prepared tree and detects mismatches', () => {
  const cli = path.resolve(__dirname, '..', 'benchmark', 'blind-review', 'prepare.js');
  const before = dirDigests(prep.SOURCE_DIR_REL);
  const check = spawnSync(process.execPath, [cli, '--check'], { encoding: 'utf8' });
  assert.strictEqual(check.status, 0, check.stderr);
  assert.match(check.stdout, /preparation check: PASS \(20 implementations, status NOT RUN\)/);
  assert.deepStrictEqual(dirDigests(prep.SOURCE_DIR_REL), before);

  const artifacts = prep.buildArtifacts();
  const key = `${prep.DATASET_REL}/manifest.json`;
  const tampered = new Map(artifacts.files);
  tampered.set(key, Buffer.from('{}\n'));
  const mismatches = prep.compareWithDisk(tampered);
  assert.ok(mismatches.some((issue) => issue.includes('content mismatch') && issue.includes('dataset/manifest.json')));

  const missing = new Map(artifacts.files);
  missing.delete(`${prep.DATASET_REL}/impl-01.patch`);
  const missingIssues = prep.compareWithDisk(missing);
  assert.ok(missingIssues.some((issue) => issue.includes('unexpected file') && issue.includes('dataset/impl-01.patch')));
});
