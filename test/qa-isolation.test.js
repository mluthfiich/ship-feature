const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const qa = require('../skills/ship-feature/scripts/qa-isolate.js');

const cleanupRoots = [];
after(() => {
  for (const r of cleanupRoots) {
    fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

function makeWorkspace(name = 'workspace') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-qa-test-'));
  cleanupRoots.push(base);
  const ws = path.join(base, name);
  fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'src', 'app.js'), 'module.exports = () => "ok";\n');
  fs.writeFileSync(path.join(ws, 'untracked-note.txt'), 'keep me untouched\n');
  const logDir = path.join(base, 'logs');
  return { base, ws, logDir };
}

function initGit(ws) {
  const run = (args) => spawnSync('git', args, { cwd: ws, encoding: 'utf8', shell: false });
  if (run(['init']).status !== 0) return false;
  run(['config', 'user.email', 'test@example.com']);
  run(['config', 'user.name', 'Test User']);
  run(['add', 'src/app.js']);
  run(['commit', '-m', 'init']);
  return true;
}

test('successful QA execution in disposable copy preserves logs, cleans up copy, and leaves workspace unchanged', async () => {
  const { ws, logDir } = makeWorkspace();
  initGit(ws);

  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', 'const fs=require("fs"); fs.writeFileSync("qa-scratch.txt","temp"); console.log(require("./src/app.js")());'],
    { logDir },
  );

  assert.strictEqual(res.status, 'PASS');
  assert.strictEqual(res.exitCode, 0);
  assert.strictEqual(res.stdout.trim(), 'ok');
  assert.strictEqual(res.isolation.cleanedUp, true);
  assert.strictEqual(res.isolation.fingerprintMatch, true);
  assert.deepStrictEqual(res.isolation.workspaceChanges, []);
  assert.ok(!fs.existsSync(res.isolation.copyDir), 'disposable copy was removed');
  assert.ok(!fs.existsSync(path.join(ws, '.git', 'qa-scratch.txt')));
  assert.ok(!fs.existsSync(path.join(ws, 'qa-scratch.txt')), 'scratch file never touched source workspace');
  assert.ok(res.generatedArtifacts.some((a) => a.path === 'qa-scratch.txt' && a.action === 'created'), 'generated artifact reported');
  assert.ok(fs.existsSync(res.logFile), 'log file preserved outside deleted copy');
  assert.strictEqual(fs.readFileSync(path.join(ws, 'untracked-note.txt'), 'utf8'), 'keep me untouched\n');
});

test('failed QA execution still cleans up disposable copy and preserves error logs', async () => {
  const { ws, logDir } = makeWorkspace();
  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', 'console.error("assertion failed"); process.exit(2);'],
    { logDir },
  );
  assert.strictEqual(res.status, 'FAIL');
  assert.strictEqual(res.exitCode, 2);
  assert.strictEqual(res.isolation.cleanedUp, true);
  assert.strictEqual(res.isolation.fingerprintMatch, true);
  assert.ok(!fs.existsSync(res.isolation.copyDir));
  assert.match(fs.readFileSync(res.logFile, 'utf8'), /assertion failed/);
});

test('timeout interrupts QA command, cleans up disposable copy, and preserves workspace', async () => {
  const { ws, logDir } = makeWorkspace();
  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', 'setTimeout(() => console.log("too late"), 15000);'],
    { logDir, timeoutMs: 250 },
  );
  assert.strictEqual(res.status, 'INTERRUPTED');
  assert.strictEqual(res.timedOut, true);
  assert.strictEqual(res.isolation.cleanedUp, true);
  assert.strictEqual(res.isolation.fingerprintMatch, true);
  assert.ok(!fs.existsSync(res.isolation.copyDir));
});

test('interrupted QA process killed by signal reports INTERRUPTED and cleans up', async () => {
  const { ws, logDir } = makeWorkspace();
  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', 'process.kill(process.pid, "SIGTERM");'],
    { logDir },
  );
  assert.ok(['INTERRUPTED', 'FAIL'].includes(res.status), `got ${res.status}`);
  assert.strictEqual(res.isolation.cleanedUp, true);
  assert.strictEqual(res.isolation.fingerprintMatch, true);
  assert.ok(!fs.existsSync(res.isolation.copyDir));
});

test('escaping symlinks are blocked from disposable copy while in-workspace symlinks stay confined', async () => {
  const { base, ws, logDir } = makeWorkspace();
  const secretFile = path.join(base, 'outside-secret.txt');
  fs.writeFileSync(secretFile, 'TOP_SECRET_OUTSIDE\n');

  let symlinksSupported = true;
  try {
    fs.symlinkSync(secretFile, path.join(ws, 'escape-link.txt'));
    fs.symlinkSync(path.join('src', 'app.js'), path.join(ws, 'local-link.js'));
  } catch {
    symlinksSupported = false;
  }
  if (!symlinksSupported) return; // Windows without developer symlink privilege

  const fp = qa.fingerprint(ws);
  assert.strictEqual(fp.escapingSymlinks.length, 1);
  assert.strictEqual(fp.escapingSymlinks[0].path, 'escape-link.txt');

  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', 'const fs=require("fs"); if (fs.existsSync("escape-link.txt")) process.exit(99); console.log(fs.existsSync("local-link.js"));'],
    { logDir },
  );
  assert.strictEqual(res.status, 'PASS');
  assert.strictEqual(res.stdout.trim(), 'true');
  assert.ok(res.isolation.blockedSymlinks.some((s) => s.path === 'escape-link.txt'), 'escaping symlink reported as blocked');
  assert.strictEqual(fs.readFileSync(secretFile, 'utf8'), 'TOP_SECRET_OUTSIDE\n');
});

test('fingerprint excludes orchestrator docs while still detecting product drift', () => {
  const { ws } = makeWorkspace();
  fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'docs', 'task-contract.md'), 'revision 1\n');

  const before = qa.fingerprint(ws);
  assert.ok(!Object.keys(before.entries).some((p) => p === 'docs' || p.startsWith('docs/')), 'docs/ excluded from entries');

  fs.writeFileSync(path.join(ws, 'docs', 'task-contract.md'), 'revision 2\n');
  const docsOnly = qa.fingerprint(ws);
  assert.strictEqual(qa.compareFingerprints(before, docsOnly).ok, true, 'docs-only change is not drift');

  fs.appendFileSync(path.join(ws, 'src', 'app.js'), '// changed\n');
  const productChange = qa.fingerprint(ws);
  const diff = qa.compareFingerprints(docsOnly, productChange);
  assert.strictEqual(diff.ok, false);
  assert.ok(diff.changes.some((c) => c.path === 'src/app.js' && c.kind === 'modified'));
});

test('compareFingerprints ignores docs entries in older fingerprints', () => {
  const before = {
    git: null,
    entries: {
      'docs/task-contract.md': { type: 'file', sha256: 'aaa' },
      'src/app.js': { type: 'file', sha256: 'bbb' },
    },
  };
  const after = {
    git: null,
    entries: {
      'docs/task-contract.md': { type: 'file', sha256: 'ccc' },
      'src/app.js': { type: 'file', sha256: 'bbb' },
    },
  };
  assert.strictEqual(qa.compareFingerprints(before, after).ok, true);
});

test('workspace tampering during QA is detected by fingerprint verification and sets BLOCKED', async () => {
  const { ws, logDir } = makeWorkspace();
  initGit(ws);
  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', `require("fs").appendFileSync(${JSON.stringify(path.join(ws, 'src', 'app.js'))}, "// tampered\\n");`],
    { logDir },
  );
  assert.strictEqual(res.status, 'BLOCKED');
  assert.strictEqual(res.isolation.fingerprintMatch, false);
  assert.ok(res.isolation.workspaceChanges.some((c) => c.path === 'src/app.js' && c.kind === 'modified'));
});

test('paths containing spaces and Windows-style relative paths work safely', async () => {
  const { ws, logDir } = makeWorkspace('my project with spaces');
  fs.mkdirSync(path.join(ws, 'sub dir'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'sub dir', 'file name.txt'), 'spaced content');

  const res = await qa.runIsolated(
    ws,
    process.execPath,
    ['-e', 'console.log(require("fs").readFileSync(require("path").join("sub dir", "file name.txt"), "utf8"));'],
    { logDir },
  );
  assert.strictEqual(res.status, 'PASS');
  assert.strictEqual(res.stdout.trim(), 'spaced content');
  assert.strictEqual(res.isolation.cleanedUp, true);
  assert.strictEqual(res.isolation.fingerprintMatch, true);
});

test('safeCleanup refuses to delete paths outside the QA temp prefix', () => {
  const { ws } = makeWorkspace();
  assert.throws(() => qa.safeCleanup(ws), /Refusing unsafe cleanup/);
  assert.throws(() => qa.safeCleanup(os.tmpdir()), /Refusing unsafe cleanup/);
  assert.ok(fs.existsSync(path.join(ws, 'src', 'app.js')), 'workspace untouched');
});
