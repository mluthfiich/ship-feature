'use strict';
// Ponytail shortcut debt ledger: scans comment markers and flags missing
// upgrade triggers (no-trigger) and malformed markers (no limit/text).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');

const root = path.join(__dirname, '..');
const WF_SCRIPT = path.join(root, 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const C = '/' + '/';
const H = '#';
const M = 'shortcut:';
const OLD = 'ponytail:';
const dirs = [];

after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-debt-test-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function sample() {
  return makeRepo({
    '.gitignore': 'ignored.js\n',
    'ignored.js': `${C} ${M} ignored shortcut, never should show\n`,
    'README.md': `A ${M} note in prose is not a comment marker.\n`,
    'src/cache.js': `const lock = 1; ${C} ${M} one global lock, per-account lock when contention is measured\n`,
    'src/legacy.js': `${C} ${OLD} fixed retry count\n`,
    'src/empty.js': `${C} ${M}\n`,
    'src/style.css': `/* ${M} single theme, split when a second theme ships */\n`,
    'src/config.py': `${H} ${M} in-memory cache, add a shared cache when a second instance is required\n`,
  });
}

test('scanShortcutDebt finds comment markers, ignores prose and gitignored files, and flags incomplete debt', () => {
  const dir = sample();
  const result = wf.scanShortcutDebt(dir);
  assert.strictEqual(result.ok, true, result.error);
  assert.strictEqual(result.count, 5, JSON.stringify(result.markers));
  assert.strictEqual(result.noTriggerCount, 2);
  assert.strictEqual(result.malformedCount, 1);
  const byFile = Object.fromEntries(result.markers.map((m) => [m.file, m]));
  assert.deepStrictEqual(Object.keys(byFile).sort(), ['src/cache.js', 'src/config.py', 'src/empty.js', 'src/legacy.js', 'src/style.css']);

  assert.deepStrictEqual(byFile['src/cache.js'], {
    file: 'src/cache.js',
    line: 1,
    marker: 'shortcut',
    ceiling: 'one global lock',
    upgrade: 'per-account lock when contention is measured',
    noTrigger: false,
    malformed: false,
  });
  assert.deepStrictEqual(byFile['src/style.css'], {
    file: 'src/style.css',
    line: 1,
    marker: 'shortcut',
    ceiling: 'single theme',
    upgrade: 'split when a second theme ships',
    noTrigger: false,
    malformed: false,
  });
  assert.strictEqual(byFile['src/config.py'].marker, 'shortcut');
  assert.strictEqual(byFile['src/config.py'].noTrigger, false);
  assert.strictEqual(byFile['src/legacy.js'].marker, 'ponytail');
  assert.strictEqual(byFile['src/legacy.js'].ceiling, 'fixed retry count');
  assert.strictEqual(byFile['src/legacy.js'].upgrade, '');
  assert.strictEqual(byFile['src/legacy.js'].noTrigger, true);
  assert.strictEqual(byFile['src/legacy.js'].malformed, false);
  assert.strictEqual(byFile['src/empty.js'].malformed, true);
  assert.strictEqual(byFile['src/empty.js'].noTrigger, true);
});

test('scanShortcutDebt returns an empty clean ledger when no marker exists', () => {
  const dir = makeRepo({ 'src/app.js': 'const x = 1;\n' });
  const result = wf.scanShortcutDebt(dir);
  assert.strictEqual(result.ok, true, result.error);
  assert.strictEqual(result.count, 0);
  assert.strictEqual(result.noTriggerCount, 0);
  assert.strictEqual(result.malformedCount, 0);
  assert.deepStrictEqual(result.markers, []);
});

test('scanShortcutDebt fails clearly for a missing directory', () => {
  const result = wf.scanShortcutDebt(path.join(os.tmpdir(), 'sf-debt-does-not-exist-xyz'));
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /not a directory|does not exist|ENOENT/i);
});

for (const flag of [[], ['--compact']]) {
  test(`debt CLI ${flag.join(' ') || '(full)'} prints the ledger JSON and exits 0`, () => {
    const dir = sample();
    const run = spawnSync(process.execPath, [WF_SCRIPT, 'debt', dir, ...flag], { encoding: 'utf8' });
    assert.strictEqual(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.count, 5);
    assert.strictEqual(out.noTriggerCount, 2);
    assert.strictEqual(out.malformedCount, 1);
    assert.strictEqual(out.markers.length, 5);
    if (flag.length === 0) assert.ok(path.isAbsolute(out.root), 'resolved root directory');
  });
}

test('debt CLI defaults to the current directory and rejects unknown flags', () => {
  const dir = makeRepo({ 'a.js': `${C} ${M} one lock, move to per-account lock when contention is measured\n` });
  const ok = spawnSync(process.execPath, [WF_SCRIPT, 'debt', '--compact'], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(JSON.parse(ok.stdout).count, 1);

  const bad = spawnSync(process.execPath, [WF_SCRIPT, 'debt', '--nope'], { encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /Unknown option for debt/i);
});

test('debt CLI reports a non-directory target without throwing', () => {
  const dir = makeRepo({ 'file.txt': 'x\n' });
  const run = spawnSync(process.execPath, [WF_SCRIPT, 'debt', path.join(dir, 'file.txt')], { encoding: 'utf8' });
  assert.strictEqual(run.status, 1);
  const out = JSON.parse(run.stdout);
  assert.strictEqual(out.ok, false);
  assert.match(out.error, /not a directory/i);
});

test('debt ledger on this repository finds shortcut markers with file and line evidence', () => {
  const result = wf.scanShortcutDebt(root);
  assert.strictEqual(result.ok, true, result.error);
  const runJs = result.markers.find((m) => m.file === 'benchmark/native-e2e/run.js' && m.line === 39);
  assert.ok(runJs, 'the p95 shortcut marker in run.js is detected');
  assert.strictEqual(runJs.noTrigger, false);
  assert.strictEqual(runJs.malformed, false);
  for (const m of result.markers) {
    assert.ok(typeof m.file === 'string' && m.file.length > 0);
    assert.ok(Number.isInteger(m.line) && m.line > 0);
    assert.ok(m.marker === 'shortcut' || m.marker === 'ponytail');
  }
});
