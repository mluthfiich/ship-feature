'use strict';
// `workflow-check.js snapshot`: writes docs/review-snapshot.md from git, so the diff is exact and nobody retypes it.
// Whatever is left out (secrets, binaries, huge files) must be named, never silently dropped.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
const roots = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

const git = (dir, ...a) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const put = (dir, rel, content) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };
function repo(files = { 'src/a.js': 'const a = 1;\n' }, { commit = true } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-snap-')));
  roots.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const [f, c] of Object.entries(files)) put(dir, f, c);
  if (commit) { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base'); }
  return dir;
}
function snap(dir, args = [], input) {
  const r = spawnSync(process.execPath, [SCRIPT, 'snapshot', dir, ...args], { encoding: 'utf8', input });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers */ }
  const file = path.join(dir, 'docs', 'review-snapshot.md');
  return { ...r, json, text: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null };
}

test('the snapshot holds the exact diff, new files, evidence and notes, and prints only a receipt', () => {
  const dir = repo();
  put(dir, 'src/a.js', 'const a = 2;\n');
  put(dir, 'src/new file.js', 'module.exports = "fresh";\n');
  put(dir, 'docs/task-contract.md', '# C\n\n### Workflow State\n\nPhase: PHASE_3\nEvidence: npm test -> PASS 12/12\n');
  const r = snap(dir, ['--notes', '-'], 'TDD RED: 1 failing. TDD GREEN: 12 passing.\n');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.text.includes(git(dir, 'diff', 'HEAD', '--', 'src/a.js').trimEnd()), r.text);
  assert.ok(r.text.includes('src/new file.js'));
  assert.ok(r.text.includes('module.exports = "fresh";'));
  assert.ok(r.text.includes('npm test -> PASS 12/12'));
  assert.ok(r.text.includes('TDD RED: 1 failing.'));
  assert.match(r.text, /Contract revision: rev-[a-f0-9]{12}/);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.out, 'docs/review-snapshot.md');
  assert.equal(r.json.changedFiles, 1);
  assert.equal(r.json.newFiles, 1);
  assert.equal(r.json.evidenceRows, 1);
  assert.match(r.json.sha256, /^[a-f0-9]{64}$/);
  assert.ok(!r.stdout.includes('const a = 2'), 'the diff must not go through the orchestrator');
});

// Limited permissions deny a pipe into node, so a FULL run lost its TDD evidence with `--notes -` alone.
test('--note takes the text as an argument, and every note reaches the reviewers', () => {
  const dir = repo();
  put(dir, 'src/a.js', 'const a = 2;\n');
  const r = snap(dir, ['--note', 'TDD RED: npm test -> 1 failing', '--note', 'TDD GREEN: npm test -> 12 passing']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.text, /## Notes from the orchestrator\n\nTDD RED: npm test -> 1 failing\n\nTDD GREEN: npm test -> 12 passing/);
  assert.deepEqual(r.json.warnings, []);
});

test('staged, unstaged, deleted and renamed files are all covered', () => {
  const body = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') + '\n';
  const dir = repo({ 'staged.js': '1\n', 'unstaged.js': '1\n', 'gone.js': 'bye\n', 'old.js': body });
  put(dir, 'staged.js', '2\n'); git(dir, 'add', 'staged.js');
  put(dir, 'unstaged.js', '3\n');
  fs.rmSync(path.join(dir, 'gone.js'));
  git(dir, 'mv', 'old.js', 'renamed.js');
  const { text } = snap(dir);
  for (const want of ['+2', '+3', '-bye', 'rename from old.js', 'rename to renamed.js']) assert.ok(text.includes(want), want);
});

test('the orchestrator docs are left out, other docs are not', () => {
  const dir = repo();
  put(dir, 'docs/task-contract.md', 'CONTRACT-BODY\n');
  put(dir, 'docs/guide.md', 'GUIDE-BODY\n');
  const first = snap(dir);
  assert.ok(!first.text.includes('CONTRACT-BODY'));
  assert.ok(first.text.includes('GUIDE-BODY'));
  assert.equal(snap(dir).json.sha256, first.json.sha256, 'a second run must not include the first snapshot');
});

test('secrets never reach the snapshot but are named', () => {
  const dir = repo({ '.env': 'KEY=old-secret\n', 'src/a.js': '1\n' });
  put(dir, '.env', 'KEY=new-secret\n');
  put(dir, 'config/.env.local', 'KEY=other-secret\n');
  put(dir, '.npmrc', '//registry/:_authToken=npm-secret\n');
  put(dir, 'keys/id_rsa', 'PRIVATE-secret\n');
  put(dir, '.aws/credentials', 'aws-secret\n');
  put(dir, 'src/a.js', '2\n');
  const r = snap(dir);
  assert.doesNotMatch(r.text, /secret\b/);
  assert.deepEqual(r.json.omitted.map((o) => o.path).sort(), ['.aws/credentials', '.env', '.npmrc', 'config/.env.local', 'keys/id_rsa']);
  for (const o of r.json.omitted) { assert.match(o.reason, /sensitive/); assert.ok(r.text.includes(o.path)); }
  assert.ok(r.text.includes('+2'));
});

test('binary and oversized files are named with a reason, not embedded', () => {
  const dir = repo({ 'src/a.js': '1\n', 'big.txt': 'x\n' });
  put(dir, 'logo.bin', Buffer.from([0, 1, 2, 3, 0]));
  put(dir, 'huge.txt', 'UNTRACKED\n'.repeat(20000));
  put(dir, 'big.txt', 'TRACKED\n'.repeat(20000));
  const r = snap(dir);
  assert.deepEqual(Object.fromEntries(r.json.omitted.map((o) => [o.path, /binary|too large/.exec(o.reason)[0]])), { 'big.txt': 'too large', 'huge.txt': 'too large', 'logo.bin': 'binary' });
  assert.ok(r.text.length < 20000);
  for (const f of ['big.txt', 'huge.txt', 'logo.bin']) assert.ok(r.text.includes(f));
});

test('a code fence inside a changed file cannot break out of the snapshot fence', () => {
  const dir = repo();
  put(dir, 'notes.md', 'before\n`````\nafter\n');
  const { text } = snap(dir);
  assert.ok(/^`{6,}/m.test(text), 'the fence is longer than any run inside');
});

test('it works before the first commit and from a subdirectory of the repository', () => {
  const fresh = repo({ 'a.js': 'first\n' }, { commit: false });
  git(fresh, 'add', 'a.js');
  assert.ok(snap(fresh).text.includes('+first'));
  const mono = repo({ 'app/src/a.js': '1\n', 'lib/b.js': '1\n' });
  put(mono, 'app/src/a.js', '2\n');
  put(mono, 'lib/b.js', 'outside\n');
  put(mono, 'app/docs/task-contract.md', 'CONTRACT-BODY\n');
  const r = snap(path.join(mono, 'app'));
  assert.ok(r.text.includes('app/src/a.js'));
  assert.ok(r.text.includes('+outside'), 'a change outside the workspace must be visible to the reviewers');
  assert.ok(!r.text.includes('CONTRACT-BODY'));
});

test('missing evidence is warned about', () => {
  const dir = repo();
  put(dir, 'src/a.js', '2\n');
  assert.ok(snap(dir).json.warnings.some((w) => /evidence/i.test(w)));
});

test('nothing to review, no git, and bad options fail without writing', () => {
  const clean = repo();
  let r = snap(clean);
  assert.equal(r.status, 1);
  assert.equal(r.json.errorCode, 'NOTHING_TO_REVIEW');
  assert.equal(r.text, null);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-snap-'));
  roots.push(plain);
  r = snap(plain);
  assert.equal(r.status, 1);
  assert.equal(r.json.errorCode, 'NOT_A_GIT_REPOSITORY');
  put(clean, 'src/a.js', '2\n');
  for (const args of [['--bogus'], ['--note'], ['--note', '--compact'], ['--notes'], ['--notes', path.join(clean, 'nope.txt')]]) {
    r = snap(clean, args);
    assert.equal(r.status, 1, args.join(' '));
    assert.equal(r.text, null);
  }
});

test('symlinks are not followed, neither as a new file nor as the output', { skip: process.platform === 'win32' && 'needs symlink rights' }, () => {
  const dir = repo();
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-snap-')), 'o.txt');
  roots.push(path.dirname(outside));
  fs.writeFileSync(outside, 'OUTSIDE-BODY\n');
  fs.symlinkSync(outside, path.join(dir, 'link.txt'));
  const r = snap(dir);
  assert.ok(!r.text.includes('OUTSIDE-BODY'));
  assert.ok(r.json.omitted.some((o) => o.path === 'link.txt' && /symbolic link/.test(o.reason)));
  fs.rmSync(path.join(dir, 'docs', 'review-snapshot.md'));
  fs.symlinkSync(outside, path.join(dir, 'docs', 'review-snapshot.md'));
  assert.equal(snap(dir).json.errorCode, 'UNSAFE_TARGET');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'OUTSIDE-BODY\n');
});

test('an oversized change in a file whose name git quotes is still named', { skip: process.platform === 'win32' && 'the name is not legal on Windows' }, () => {
  const dir = repo({ 'we"ird.txt': 'x\n' });
  put(dir, 'we"ird.txt', 'y\n'.repeat(80000));
  const r = snap(dir);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.json.omitted.length, 1);
  assert.match(r.json.omitted[0].path, /ird\.txt/);
});

test('a docs/ folder that links out of the workspace is refused', () => {
  const dir = repo();
  put(dir, 'src/a.js', '2\n');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-snap-'));
  roots.push(outside);
  fs.symlinkSync(outside, path.join(dir, 'docs'), 'junction');
  const r = snap(dir);
  assert.equal(r.json.errorCode, 'UNSAFE_TARGET', r.stdout);
  assert.deepEqual(fs.readdirSync(outside), []);
});
