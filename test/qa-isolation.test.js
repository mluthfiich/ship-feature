const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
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

test('fingerprint ignores only orchestrator artifacts while detecting product drift anywhere else', () => {
  const { ws } = makeWorkspace();
  fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'docs', 'task-contract.md'), 'revision 1\n');
  fs.writeFileSync(path.join(ws, 'docs', 'research-report.md'), 'research 1\n');
  fs.writeFileSync(path.join(ws, 'docs', 'architecture.md'), 'product architecture\n');

  const before = qa.fingerprint(ws);
  const paths = Object.keys(before.entries);
  assert.ok(paths.includes('docs/task-contract.md'), 'orchestrator contract fingerprinted');
  assert.ok(paths.includes('docs/research-report.md'), 'orchestrator research fingerprinted');
  assert.ok(paths.includes('docs/architecture.md'), 'product docs included');

  fs.writeFileSync(path.join(ws, 'docs', 'task-contract.md'), 'revision 2\n');
  const docsOnly = qa.fingerprint(ws);
  assert.strictEqual(qa.compareFingerprints(before, docsOnly).ok, true, 'orchestrator-only change is not drift');

  fs.appendFileSync(path.join(ws, 'docs', 'architecture.md'), '# changed\n');
  const productDocChange = qa.fingerprint(ws);
  const docsDiff = qa.compareFingerprints(docsOnly, productDocChange);
  assert.strictEqual(docsDiff.ok, false, 'product docs change is drift');
  assert.ok(docsDiff.changes.some((c) => c.path === 'docs/architecture.md' && c.kind === 'modified'));

  fs.appendFileSync(path.join(ws, 'src', 'app.js'), '// changed\n');
  const productChange = qa.fingerprint(ws);
  const diff = qa.compareFingerprints(productDocChange, productChange);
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

test('Windows command shims such as npm run through the shell instead of failing with ENOENT', { skip: process.platform !== 'win32' }, async () => {
  const { ws, logDir } = makeWorkspace();
  fs.writeFileSync(path.join(ws, 'package.json'), '{"name":"shim-test","private":true}\n');
  const res = await qa.runIsolated(ws, 'npm', ['--version'], { logDir, timeoutMs: 60000 });
  assert.strictEqual(res.status, 'PASS');
  assert.strictEqual(res.exitCode, 0);
  assert.match(res.stdout.trim(), /^\d+\.\d+\.\d+/);
  assert.strictEqual(res.isolation.cleanedUp, true);
  assert.strictEqual(res.isolation.fingerprintMatch, true);
});

test('git metadata is never copied, including worktree files and nested repositories', () => {
  const { ws } = makeWorkspace();
  initGit(ws);
  fs.mkdirSync(path.join(ws, 'nested'));
  fs.writeFileSync(path.join(ws, 'nested', '.git'), 'gitdir: ../.git/worktrees/nested\n');
  fs.mkdirSync(path.join(ws, 'nested', 'repo', '.git'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'nested', 'repo', 'file.txt'), 'nested repo content\n');

  const res = qa.prepareCopy(ws);
  try {
    assert.ok(!fs.existsSync(path.join(res.copyDir, '.git')), 'root .git dir not copied');
    assert.ok(!fs.existsSync(path.join(res.copyDir, 'nested', '.git')), 'worktree .git file not copied');
    assert.ok(!fs.existsSync(path.join(res.copyDir, 'nested', 'repo', '.git')), 'nested .git dir not copied');
    assert.ok(fs.existsSync(path.join(res.copyDir, 'nested', 'repo', 'file.txt')), 'nested product file copied');
    assert.ok(res.skippedSensitiveFiles.some((s) => s.path === '.git' && s.reason === 'git metadata'));
    assert.ok(res.skippedSensitiveFiles.some((s) => s.path === 'nested/.git' && s.reason === 'git metadata'));
  } finally {
    qa.safeCleanup(res.copyDir);
  }
});

test('QA child gets an allowlist environment, not the parent secrets', async () => {
  const { ws, logDir } = makeWorkspace();
  const secretName = 'QA_ISOLATION_DUMMY_SECRET';
  const previous = process.env[secretName];
  process.env[secretName] = 'super-secret-value-123';
  try {
    const res = await qa.runIsolated(
      ws,
      process.execPath,
      ['-e', `console.log(JSON.stringify({secret: process.env.${secretName} || null, nodeEnv: process.env.NODE_ENV || null, marker: process.env.SHIP_FEATURE_QA_ISOLATED || null}));`],
      { logDir },
    );
    assert.strictEqual(res.status, 'PASS');
    const seen = JSON.parse(res.stdout.trim());
    assert.strictEqual(seen.secret, null, 'undeclared parent secret is not inherited');
    assert.strictEqual(seen.nodeEnv, process.env.NODE_ENV || null, 'allowlisted NODE_ENV is inherited');
    assert.strictEqual(seen.marker, '1', 'QA isolation marker is set');
    assert.strictEqual(res.isolation.envPolicy, 'allowlist');
    assert.ok(!res.isolation.envNames.includes(secretName), 'secret name absent from reported env names');
    assert.ok(!res.isolation.envNames.some((n) => /TOKEN|SECRET|PASSWORD|API_KEY/.test(n) && n !== secretName));
  } finally {
    if (previous === undefined) delete process.env[secretName];
    else process.env[secretName] = previous;
  }
});

test('explicit --env opt-in passes one named variable and redacts its value from output and logs', async () => {
  const { ws, logDir } = makeWorkspace();
  const secretName = 'QA_CUSTOM_SETTING';
  const secretValue = 'opt-in-value-456';
  const previous = process.env[secretName];
  process.env[secretName] = secretValue;
  try {
    const res = await qa.runIsolated(
      ws,
      process.execPath,
      ['-e', `console.log("value:", process.env.${secretName}); console.error("err-value:", process.env.${secretName});`],
      { logDir, extraEnvNames: [secretName] },
    );
    assert.strictEqual(res.status, 'PASS');
    assert.ok(res.stdout.includes('[REDACTED]'), `stdout redacted: ${res.stdout}`);
    assert.ok(!res.stdout.includes(secretValue), 'secret value absent from returned stdout');
    assert.ok(res.stderr.includes('[REDACTED]'), `stderr redacted: ${res.stderr}`);
    assert.ok(!res.stderr.includes(secretValue), 'secret value absent from returned stderr');
    const logText = fs.readFileSync(res.logFile, 'utf8');
    assert.ok(!logText.includes(secretValue), 'secret value absent from log');
    assert.ok(logText.includes('[REDACTED]'), 'redaction marker present in log');
  } finally {
    if (previous === undefined) delete process.env[secretName];
    else process.env[secretName] = previous;
  }
});

test('credential files and directories are excluded from the disposable copy', () => {
  const { ws } = makeWorkspace();
  fs.writeFileSync(path.join(ws, '.env'), 'DATABASE_URL=postgres://user:pass@example/db\n');
  fs.writeFileSync(path.join(ws, '.env.local'), 'PRIVATE_KEY=abcdef\n');
  fs.writeFileSync(path.join(ws, '.env.example'), 'DATABASE_URL=\n');
  fs.writeFileSync(path.join(ws, '.npmrc'), '//registry.npmjs.org/:_authToken=npm_secret_token\n');
  fs.mkdirSync(path.join(ws, '.ssh'));
  fs.writeFileSync(path.join(ws, '.ssh', 'id_rsa'), '-----BEGIN PRIVATE KEY-----\n');
  fs.writeFileSync(path.join(ws, 'src', '.env.example'), 'SAFE=1\n');

  const res = qa.prepareCopy(ws);
  try {
    assert.ok(!fs.existsSync(path.join(res.copyDir, '.env')), '.env excluded');
    assert.ok(!fs.existsSync(path.join(res.copyDir, '.env.local')), '.env.local excluded');
    assert.ok(!fs.existsSync(path.join(res.copyDir, '.npmrc')), 'credential .npmrc excluded');
    assert.ok(!fs.existsSync(path.join(res.copyDir, '.ssh')), '.ssh excluded');
    assert.ok(fs.existsSync(path.join(res.copyDir, '.env.example')), '.env.example kept');
    assert.ok(fs.existsSync(path.join(res.copyDir, 'src', '.env.example')), 'nested .env.example kept');
    assert.ok(res.skippedSensitiveFiles.some((s) => s.path === '.env'));
    assert.ok(res.skippedSensitiveFiles.some((s) => s.path === '.ssh'));
    assert.ok(res.skippedSensitiveFiles.some((s) => s.path === '.npmrc' && s.reason === 'credential configuration'));
  } finally {
    qa.safeCleanup(res.copyDir);
  }
});

test('qa-isolate.js run fails closed on unknown flags, missing flag values, invalid timeout, and missing workspace', () => {
  const { ws, logDir } = makeWorkspace();
  const qaCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'qa-isolate.js');

  const unknownFlag = spawnSync(process.execPath, [qaCli, 'run', '--workspace', ws, '--', process.execPath, '-e', 'process.exit(0)'], { encoding: 'utf8' });
  assert.strictEqual(unknownFlag.status, 1);
  assert.match(unknownFlag.stderr, /Unknown option for run: --workspace/);

  const missingVal = spawnSync(process.execPath, [qaCli, 'run', ws, '--log-dir', '--', process.execPath, '-e', 'process.exit(0)'], { encoding: 'utf8' });
  assert.strictEqual(missingVal.status, 1);
  assert.match(missingVal.stderr, /Missing value for --log-dir/);

  const badTimeout = spawnSync(process.execPath, [qaCli, 'run', ws, '--timeout', 'abc', '--', process.execPath, '-e', 'process.exit(0)'], { encoding: 'utf8' });
  assert.strictEqual(badTimeout.status, 1);
  assert.match(badTimeout.stderr, /Invalid --timeout value/);

  const extraPos = spawnSync(process.execPath, [qaCli, 'run', ws, ws, '--', process.execPath, '-e', 'process.exit(0)'], { encoding: 'utf8' });
  assert.strictEqual(extraPos.status, 1);
  assert.match(extraPos.stderr, /Unexpected extra positional argument/);

  const missingDir = spawnSync(process.execPath, [qaCli, 'run', path.join(ws, 'does-not-exist'), '--', process.execPath, '-e', 'process.exit(0)'], { encoding: 'utf8' });
  assert.strictEqual(missingDir.status, 1);
  assert.match(missingDir.stderr, /Workspace directory does not exist/);

  // Missing <workspaceDir> argument MUST fail closed (never silently default to process.cwd()).
  const omittedWs = spawnSync(process.execPath, [qaCli, 'run', '--', process.execPath, '-e', 'process.exit(0)'], { encoding: 'utf8', cwd: ws });
  assert.strictEqual(omittedWs.status, 1);
  assert.match(omittedWs.stderr, /Missing required <workspaceDir>/);

  // --compact outputs concise summary on PASS and full diagnostics on FAIL.
  const compactPass = spawnSync(process.execPath, [qaCli, 'run', ws, '--compact', '--log-dir', logDir, '--', process.execPath, '-e', 'console.log("ok")'], { encoding: 'utf8' });
  assert.strictEqual(compactPass.status, 0);
  const cpJson = JSON.parse(compactPass.stdout);
  assert.strictEqual(cpJson.status, 'PASS');
  assert.strictEqual(cpJson.fingerprintMatch, true);
  assert.strictEqual(cpJson.stdout, undefined, 'routine stdout elided in --compact PASS');

  const compactFail = spawnSync(process.execPath, [qaCli, 'run', ws, '--compact', '--log-dir', logDir, '--', process.execPath, '-e', 'console.error("BOOM_DIAG"); process.exit(2)'], { encoding: 'utf8' });
  assert.strictEqual(compactFail.status, 1);
  const cfJson = JSON.parse(compactFail.stdout);
  assert.strictEqual(cfJson.status, 'FAIL');
  assert.match(cfJson.stderr, /BOOM_DIAG/, 'full diagnostics preserved on error even with --compact');
});


test('prepareCopy creates an ownership marker and safeCleanup removes both copy and marker', () => {
  const { ws } = makeWorkspace();
  const copy = qa.prepareCopy(ws);
  const tmpReal = fs.realpathSync(os.tmpdir());
  const markerPath = path.join(tmpReal, `.${path.basename(copy.copyDir)}.owner.json`);
  try {
    assert.ok(fs.existsSync(copy.copyDir), 'copy exists');
    assert.ok(fs.existsSync(markerPath), 'ownership marker exists beside copy');
    const record = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    assert.strictEqual(record.version, 1);
    assert.strictEqual(record.copyDir, copy.copyDir);
    assert.ok(record.token.length >= 16);
    assert.strictEqual(qa.safeCleanup(copy.copyDir), true);
    assert.ok(!fs.existsSync(copy.copyDir), 'copy removed');
    assert.ok(!fs.existsSync(markerPath), 'ownership marker removed');
  } finally {
    fs.rmSync(copy.copyDir, { recursive: true, force: true });
    fs.rmSync(markerPath, { force: true });
  }
});

test('safeCleanup requires a matching ownership marker and leaves unowned prefix directories untouched', () => {
  const tmpReal = fs.realpathSync(os.tmpdir());
  const fakeDir = fs.mkdtempSync(path.join(tmpReal, qa.COPY_PREFIX));
  const markerPath = path.join(tmpReal, `.${path.basename(fakeDir)}.owner.json`);
  try {
    fs.writeFileSync(path.join(fakeDir, 'keep.txt'), 'do not delete\n');
    assert.throws(() => qa.safeCleanup(fakeDir), /ownership marker is missing/);
    assert.strictEqual(fs.readFileSync(path.join(fakeDir, 'keep.txt'), 'utf8'), 'do not delete\n');

    fs.writeFileSync(markerPath, JSON.stringify({ version: 1, token: 'short', copyDir: fakeDir }));
    assert.throws(() => qa.safeCleanup(fakeDir), /ownership marker does not match/);
    assert.ok(fs.existsSync(fakeDir), 'tampered marker still refuses cleanup');
    assert.ok(fs.existsSync(path.join(fakeDir, 'keep.txt')), 'unowned files remain');
  } finally {
    fs.rmSync(markerPath, { force: true });
    fs.rmSync(fakeDir, { recursive: true, force: true });
  }
});

test('timeout terminates the QA child process tree, including a background grandchild', async () => {
  const { base, ws, logDir } = makeWorkspace();
  const heartbeat = path.join(base, 'heartbeat.txt');
  const pidFile = path.join(base, 'grandchild.pid');
  const grandchildScript = path.join(base, 'grandchild.js');
  const parentScript = path.join(base, 'parent.js');
  fs.writeFileSync(grandchildScript, [
    "const fs = require('node:fs');",
    `const hb = ${JSON.stringify(heartbeat)};`,
    `const pidFile = ${JSON.stringify(pidFile)};`,
    "fs.writeFileSync(pidFile, String(process.pid));",
    "fs.appendFileSync(hb, 'x');",
    "setInterval(() => fs.appendFileSync(hb, 'x'), 40);",
  ].join('\n'));
  fs.writeFileSync(parentScript, [
    "const { spawn } = require('node:child_process');",
    `spawn(process.execPath, [${JSON.stringify(grandchildScript)}], { stdio: 'ignore' });`,
    'setInterval(() => {}, 1000);',
  ].join('\n'));

  try {
    // Generous timeout so cold Node startup for parent + grandchild cannot race the kill on loaded CI runners.
    const timeoutMs = 5000;
    const res = await qa.runIsolated(ws, process.execPath, [parentScript], { logDir, timeoutMs });
    assert.strictEqual(res.status, 'INTERRUPTED');
    assert.strictEqual(res.timedOut, true);
    assert.strictEqual(res.isolation.cleanedUp, true);
    assert.ok(fs.existsSync(pidFile), 'grandchild started');
    assert.ok(fs.statSync(heartbeat).size > 0, 'grandchild wrote a heartbeat');
    const sizeAtStop = fs.statSync(heartbeat).size;
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.strictEqual(fs.statSync(heartbeat).size, sizeAtStop, 'heartbeat stopped after process-tree kill');
  } finally {
    try {
      const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 0) process.kill(pid, 'SIGKILL');
    } catch { /* already terminated */ }
  }
});

test('runIsolated returns structured BLOCKED when ownership-marker cleanup refusal occurs', async () => {
  const { ws, logDir } = makeWorkspace();
  const script = [
    "const fs = require('node:fs');",
    "const os = require('node:os');",
    "const path = require('node:path');",
    "const marker = path.join(fs.realpathSync(os.tmpdir()), '.' + path.basename(process.cwd()) + '.owner.json');",
    'fs.unlinkSync(marker);',
    'console.log("marker removed");',
  ].join('\n');
  let res;
  try {
    res = await qa.runIsolated(ws, process.execPath, ['-e', script], { logDir });
    assert.strictEqual(res.status, 'BLOCKED');
    assert.strictEqual(res.isolation.cleanedUp, false);
    assert.match(res.cleanupError, /ownership marker is missing/);
    assert.ok(fs.existsSync(res.isolation.copyDir), 'copy retained when cleanup guard refuses deletion');
    assert.ok(fs.existsSync(res.logFile), 'log preserved for diagnosis');
    assert.ok(fs.readFileSync(res.logFile, 'utf8').includes('cleanupError: Refusing unsafe cleanup'), 'cleanup error recorded in log');
  } finally {
    if (res && res.isolation && res.isolation.copyDir) {
      fs.rmSync(res.isolation.copyDir, { recursive: true, force: true });
    }
  }
});

test('runIsolated returns structured BLOCKED when the post-run workspace fingerprint fails', async () => {
  const { ws, logDir } = makeWorkspace();
  const script = `require('node:fs').rmSync(${JSON.stringify(ws)}, { recursive: true, force: true });`;
  let res;
  try {
    res = await qa.runIsolated(ws, process.execPath, ['-e', script], { logDir });
    assert.strictEqual(res.status, 'BLOCKED');
    assert.strictEqual(res.isolation.fingerprintMatch, false);
    assert.match(res.fingerprintError, /Workspace does not exist or is not a directory/);
    assert.strictEqual(res.isolation.cleanedUp, true);
    assert.ok(res.isolation.workspaceChanges.some((c) => c.kind === 'fingerprint_error'));
    assert.ok(fs.existsSync(res.logFile), 'log preserved when fingerprinting fails');
  } finally {
    if (res && res.isolation && res.isolation.copyDir) {
      fs.rmSync(res.isolation.copyDir, { recursive: true, force: true });
    }
  }
});

test('concurrent QA runs allocate distinct log files even with a fixed clock', async () => {
  const { ws, logDir } = makeWorkspace();
  const realNow = Date.now;
  Date.now = () => 1700000000000;
  try {
    const [a, b] = await Promise.all([
      qa.runIsolated(ws, process.execPath, ['-e', 'console.log("run A")'], { logDir }),
      qa.runIsolated(ws, process.execPath, ['-e', 'console.log("run B")'], { logDir }),
    ]);
    assert.strictEqual(a.status, 'PASS');
    assert.strictEqual(b.status, 'PASS');
    assert.notStrictEqual(a.logFile, b.logFile, 'same-millisecond runs do not collide');
    assert.ok(fs.existsSync(a.logFile) && fs.existsSync(b.logFile));
    assert.match(fs.readFileSync(a.logFile, 'utf8'), /run A/);
    assert.match(fs.readFileSync(b.logFile, 'utf8'), /run B/);
  } finally {
    Date.now = realNow;
  }
});

test('qa-isolate.js CLI fails closed on missing or invalid fingerprint, verify, prepare, and cleanup arguments', () => {
  const qaCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'qa-isolate.js');
  const missingA = path.join(os.tmpdir(), `sf-missing-${process.pid}-a.json`);
  const missingB = path.join(os.tmpdir(), `sf-missing-${process.pid}-b.json`);
  const cases = [
    { args: ['fingerprint'], pattern: /Usage: fingerprint/ },
    { args: ['fingerprint', path.join(os.tmpdir(), `sf-missing-ws-${process.pid}`)], pattern: /Workspace does not exist/ },
    { args: ['verify'], pattern: /Usage: verify/ },
    { args: ['verify', missingA, missingB], pattern: /Fingerprint file not found/ },
    { args: ['prepare'], pattern: /Usage: prepare/ },
    { args: ['prepare', path.join(os.tmpdir(), `sf-missing-ws-${process.pid}`)], pattern: /Workspace does not exist/ },
    { args: ['cleanup'], pattern: /Usage: cleanup/ },
    { args: ['cleanup', '/not-a-qa-temp-prefix'], pattern: /Refusing unsafe cleanup/ },
  ];
  for (const c of cases) {
    const res = spawnSync(process.execPath, [qaCli, ...c.args], { encoding: 'utf8' });
    assert.strictEqual(res.status, 1, `${c.args.join(' ')} should exit 1`);
    assert.strictEqual(res.stdout, '', `${c.args.join(' ')} should not print partial JSON`);
    assert.match(res.stderr, c.pattern, `${c.args.join(' ')} stderr`);
    assert.doesNotMatch(res.stderr, /at Object\.|at Module\.|TypeError \[|ENOENT:/, `${c.args.join(' ')} must not leak a stack trace`);
  }
});


test('runIsolated returns structured BLOCKED when the QA command cannot be spawned', async () => {
  const { ws, logDir } = makeWorkspace();
  const res = await qa.runIsolated(ws, 'sf-nonexistent-qa-binary-xyz', [], { logDir });
  assert.strictEqual(res.status, 'BLOCKED');
  assert.strictEqual(res.exitCode, null);
  assert.ok(res.isolation.cleanedUp, 'copy cleaned up after spawn failure');
  assert.strictEqual(res.isolation.fingerprintMatch, true);
  assert.ok(fs.existsSync(res.logFile), 'failure log preserved');
  assert.match(fs.readFileSync(res.logFile, 'utf8'), /--- ERROR ---/);
  assert.ok(res.stderr.includes('ENOENT') || fs.readFileSync(res.logFile, 'utf8').includes('ENOENT'), 'spawn error captured');
});

test('runIsolated returns structured BLOCKED when writing the QA log fails', async () => {
  const { ws, logDir } = makeWorkspace();
  const script = `require('node:fs').rmSync(${JSON.stringify(logDir)}, { recursive: true, force: true });`;
  const res = await qa.runIsolated(ws, process.execPath, ['-e', script], { logDir });
  assert.strictEqual(res.status, 'BLOCKED');
  assert.strictEqual(res.exitCode, 0);
  assert.ok(res.isolation.cleanedUp, 'copy still cleaned up when log write fails');
  assert.strictEqual(res.isolation.fingerprintMatch, true);
  assert.ok(res.logWriteError, 'logWriteError is reported');
  assert.ok(!fs.existsSync(res.logFile), 'log file was not created');
});

test('encodeWindowsArg quotes only when needed and escapes percent signs', () => {
  assert.strictEqual(qa.encodeWindowsArg('plain'), 'plain');
  assert.strictEqual(qa.encodeWindowsArg(''), '""');
  assert.strictEqual(qa.encodeWindowsArg('a b'), '"a b"');
  assert.strictEqual(qa.encodeWindowsArg('a&b'), '"a&b"');
  assert.strictEqual(qa.encodeWindowsArg('100%'), '"100"^%');
  assert.strictEqual(qa.encodeWindowsArg('%PATH%'), '^%"PATH"^%');
  assert.strictEqual(qa.encodeWindowsArg('x"y'), '"x""y"');
});

test('resolveWindowsComspec fails closed when no space-free cmd.exe exists', { skip: process.platform !== 'win32' }, () => {
  assert.ok(!/\s/.test(qa.resolveWindowsComspec()), 'resolved comspec has no spaces');
  const originalExistsSync = fs.existsSync;
  fs.existsSync = () => false;
  try {
    assert.throws(() => qa.resolveWindowsComspec(), /space-free cmd\.exe/);
  } finally {
    fs.existsSync = originalExistsSync;
  }
});

test('encodeWindowsArg round-trips nasty arguments through cmd.exe verbatim spawn', { skip: process.platform !== 'win32' }, () => {
  const probe = 'process.stdout.write(JSON.stringify(process.argv.slice(1)))';
  const nasty = [
    'a&b', 'a|b', '%PATH%', 'x"y', 'a b', 'trail\\', 'he said "hi"', '100%',
    'a\\"b', 'json {"a":"b"}', 'a%b', 'tab\there', 'pipe | & redirect >',
    '(x)', 'a=b', 'unicode é 中文', 'cmd & echo INJECTED', '"starts with quote',
  ];
  for (const value of nasty) {
    const commandLine = ['node', '-e', probe, value].map(qa.encodeWindowsArg).join(' ');
    const res = spawnSync(qa.resolveWindowsComspec(), ['/d', '/s', '/V:OFF', '/c', `"${commandLine}"`], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      shell: false,
    });
    assert.strictEqual(res.status, 0, `exit for ${JSON.stringify(value)}: ${res.stderr}`);
    assert.deepStrictEqual(JSON.parse(res.stdout), [value], `round-trip for ${JSON.stringify(value)}`);
  }
});

test('runIsolated spawns without shell:true and uses the hardened cmd.exe path for shell commands', async () => {
  const childProcess = require('node:child_process');
  const qaPath = require.resolve('../skills/ship-feature/scripts/qa-isolate.js');
  const originalSpawn = childProcess.spawn;
  const captured = [];
  childProcess.spawn = (...spawnArgs) => {
    captured.push(spawnArgs);
    return originalSpawn(...spawnArgs);
  };
  try {
    delete require.cache[qaPath];
    const freshQa = require(qaPath);
    const { ws, logDir } = makeWorkspace();
    const exeRun = await freshQa.runIsolated(ws, process.execPath, ['-e', 'console.log("exe")'], { logDir });
    assert.strictEqual(exeRun.status, 'PASS');
    const shellCmd = process.platform === 'win32' ? 'npm' : 'npm';
    const shimRun = await freshQa.runIsolated(ws, shellCmd, ['--version'], { logDir, timeoutMs: 60000 });
    assert.strictEqual(shimRun.status, 'PASS', shimRun.stderr);
    assert.match(shimRun.stdout.trim(), /^\d+\.\d+\.\d+/);
  } finally {
    childProcess.spawn = originalSpawn;
    delete require.cache[qaPath];
  }
  assert.strictEqual(captured.length, 2, 'exactly one spawn per runIsolated');
  const [exeFile, , exeOptions] = captured[0];
  assert.strictEqual(exeOptions.shell, false, 'direct exe spawn never uses shell:true');
  assert.strictEqual(exeFile, process.execPath);
  const [shellFile, shellArgs, shellOptions] = captured[1];
  assert.strictEqual(shellOptions.shell, false, 'shell spawn never uses shell:true');
  if (process.platform === 'win32') {
    assert.strictEqual(shellFile, qa.resolveWindowsComspec());
    assert.strictEqual(shellOptions.windowsVerbatimArguments, true);
    assert.deepStrictEqual(shellArgs.slice(0, 4), ['/d', '/s', '/V:OFF', '/c']);
    assert.ok(shellArgs[4].startsWith('"') && shellArgs[4].endsWith('"'), 'command line wrapped in quotes');
    assert.ok(!/\s/.test(shellFile), 'comspec path is space-free for verbatim spawn');
  } else {
    assert.strictEqual(shellFile, 'npm');
  }
});

test('runIsolated passes nasty arguments intact through a spaced .cmd shim', { skip: process.platform !== 'win32' }, async () => {
  const { base, ws, logDir } = makeWorkspace();
  const shimDir = path.join(base, 'shim with spaces');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.writeFileSync(path.join(shimDir, 'echo-args.cmd'), '@echo off\r\nnode "%~dp0echo-args.js" %*\r\n');
  fs.writeFileSync(path.join(shimDir, 'echo-args.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
  const values = ['a&b', '%PATH%', 'x"y', 'trail\\', 'a b', 'he said "hi"', '100%', 'cmd & echo INJECTED'];
  const res = await qa.runIsolated(ws, path.join(shimDir, 'echo-args.cmd'), values, { logDir, timeoutMs: 60000 });
  assert.strictEqual(res.status, 'PASS', `stderr: ${res.stderr}`);
  assert.deepStrictEqual(JSON.parse(res.stdout), values, 'arguments survive the cmd.exe shim unchanged');
});

test('timeout terminates a .cmd shim process tree, including a background grandchild', { skip: process.platform !== 'win32' }, async () => {
  const { base, ws, logDir } = makeWorkspace();
  const shimDir = path.join(base, 'tree shim');
  fs.mkdirSync(shimDir, { recursive: true });
  const heartbeat = path.join(base, 'heartbeat-shim.txt');
  const pidFile = path.join(base, 'grandchild-shim.pid');
  fs.writeFileSync(path.join(shimDir, 'grandchild.js'), [
    "const fs = require('node:fs');",
    `const hb = ${JSON.stringify(heartbeat)};`,
    `const pidFile = ${JSON.stringify(pidFile)};`,
    "fs.writeFileSync(pidFile, String(process.pid));",
    "fs.appendFileSync(hb, 'x');",
    "setInterval(() => fs.appendFileSync(hb, 'x'), 40);",
  ].join('\n'));
  fs.writeFileSync(path.join(shimDir, 'parent.js'), [
    "const { spawn } = require('node:child_process');",
    `spawn(process.execPath, [${JSON.stringify(path.join(shimDir, 'grandchild.js'))}], { stdio: 'ignore' });`,
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  fs.writeFileSync(path.join(shimDir, 'run tree.cmd'), '@echo off\r\nnode "%~dp0parent.js" %*\r\n');

  try {
    const res = await qa.runIsolated(ws, path.join(shimDir, 'run tree.cmd'), [], { logDir, timeoutMs: 5000 });
    assert.strictEqual(res.status, 'INTERRUPTED');
    assert.strictEqual(res.timedOut, true);
    assert.strictEqual(res.isolation.cleanedUp, true);
    assert.ok(fs.existsSync(pidFile), 'grandchild started through the cmd shim');
    assert.ok(fs.statSync(heartbeat).size > 0, 'grandchild wrote a heartbeat');
    const sizeAtStop = fs.statSync(heartbeat).size;
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.strictEqual(fs.statSync(heartbeat).size, sizeAtStop, 'heartbeat stopped after taskkill tree kill');
  } finally {
    try {
      const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 0) process.kill(pid, 'SIGKILL');
    } catch { /* already terminated */ }
  }
});

test('reproducible 62-case Windows argument corpus has unique IDs and round-trips through hardened cmd.exe without sentinel injection', () => {
  const corpusPath = path.join(__dirname, 'fixtures', 'windows-arg-corpus.json');
  const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
  assert.strictEqual(corpus.cases.length, 62, 'corpus must contain all 62 deterministic cases');
  const ids = new Set(corpus.cases.map((c) => c.id));
  assert.strictEqual(ids.size, 62, 'all 62 corpus case IDs must be unique');
  for (const c of corpus.cases) {
    assert.strictEqual(typeof c.value, 'string', `${c.id} value is string`);
    assert.strictEqual(typeof qa.encodeWindowsArg(c.value), 'string', `${c.id} encodes cleanly`);
  }
  if (process.platform !== 'win32') return;

  const { base } = makeWorkspace();
  const sentinelDir = path.join(base, 'sentinel-check');
  fs.mkdirSync(sentinelDir, { recursive: true });
  const sentinelFile = path.join(sentinelDir, 'sentinel.txt');
  const probe = 'process.stdout.write(JSON.stringify(process.argv.slice(1)))';

  for (const c of corpus.cases) {
    const commandLine = [process.execPath, '-e', probe, c.value].map(qa.encodeWindowsArg).join(' ');
    const res = spawnSync(qa.resolveWindowsComspec(), ['/d', '/s', '/V:OFF', '/c', `"${commandLine}"`], {
      cwd: sentinelDir,
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      shell: false,
    });
    assert.strictEqual(res.status, 0, `${c.id} (${c.category}) exit: ${res.stderr}`);
    assert.deepStrictEqual(JSON.parse(res.stdout), [c.value], `${c.id} (${c.category}) exact argv round-trip`);
    assert.strictEqual(fs.existsSync(sentinelFile), false, `${c.id} must not execute injected command or create sentinel`);
  }
});

test('runIsolated executes direct .exe without cmd.exe and resists sentinel injection through a spaced .cmd shim', { skip: process.platform !== 'win32' }, async () => {
  const { base, ws, logDir } = makeWorkspace();
  const shimDir = path.join(base, 'spaced tools');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.writeFileSync(path.join(shimDir, 'dump.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  fs.writeFileSync(path.join(shimDir, 'echo shim.cmd'), '@echo off\r\nnode "%~dp0dump.js" %*\r\n');

  // Direct .exe execution passes arguments verbatim without cmd.exe
  const exeArgs = ['a&b', '%PATH%', '!ComSpec!', 'x"y', 'trail\\', 'cmd & type nul > sentinel.txt'];
  const exeRes = await qa.runIsolated(ws, process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...exeArgs], { logDir });
  assert.strictEqual(exeRes.status, 'PASS');
  assert.deepStrictEqual(JSON.parse(exeRes.stdout), exeArgs);
  assert.strictEqual(fs.existsSync(path.join(ws, 'sentinel.txt')), false);

  // Spaced .cmd shim execution routes through hardened cmd.exe and preserves injection payloads as literal data
  const corpus = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'windows-arg-corpus.json'), 'utf8'));
  const injectionValues = corpus.cases.filter((c) => ['injection', 'percent', 'metachars', 'unicode'].includes(c.category)).map((c) => c.value);
  const shimRes = await qa.runIsolated(ws, path.join(shimDir, 'echo shim.cmd'), injectionValues, { logDir });
  assert.strictEqual(shimRes.status, 'PASS', `shim stderr: ${shimRes.stderr}`);
  assert.deepStrictEqual(JSON.parse(shimRes.stdout), injectionValues, 'all injection/percent/metachar/unicode args survive spaced .cmd shim unchanged');
  assert.strictEqual(fs.existsSync(path.join(ws, 'sentinel.txt')), false, 'no sentinel created in workspace');
});

test('qa-isolate reports honest disposable_workspace_isolation boundaries without claiming OS or network sandboxing', async () => {
  const { ws, logDir } = makeWorkspace();
  const res = await qa.runIsolated(ws, process.execPath, ['-e', 'process.exit(0)'], { logDir });
  assert.strictEqual(res.status, 'PASS');
  assert.strictEqual(res.isolation.isolationModel, 'disposable_workspace_isolation');
  assert.deepStrictEqual(res.isolation.enforcedBoundaries, {
    filesystemWorkspaceCopy: true,
    credentialExclusion: true,
    envAllowlist: true,
    symlinkEscapeBlocking: true,
    processGroupTreeCleanup: true,
    osFilesystemSandbox: false,
    networkIsolation: false,
  });
  assert.match(res.isolation.limitationNote, /Disposable workspace isolation/i);
  assert.match(res.isolation.limitationNote, /Not an OS-level filesystem or network sandbox/i);
  assert.match(res.isolation.limitationNote, /untrusted repositories/i);
});

const QA_CLI = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'qa-isolate.js');
const runQa = (...args) => spawnSync(process.execPath, [QA_CLI, ...args], { encoding: 'utf8' });

test('qa-isolate.js fingerprint --out writes new files that verify accepts and prints one receipt matching the file', () => {
  const { base, ws } = makeWorkspace();
  const [before, after] = ['before.json', 'after.json'].map((name) => path.join(base, 'fp', name));
  const out = runQa('fingerprint', ws, '--out', before);
  assert.strictEqual(out.status, 0, out.stderr);
  assert.strictEqual(out.stdout.trim().split('\n').length, 1);
  const receipt = JSON.parse(out.stdout);
  const onDisk = fs.readFileSync(before);
  assert.deepStrictEqual(receipt, {
    ok: true, out: before, fileCount: 2, bytes: onDisk.length, sha256: crypto.createHash('sha256').update(onDisk).digest('hex'),
  });
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(before).mode & 0o777, 0o600);
  assert.strictEqual(runQa('fingerprint', ws, '--out', after).status, 0);
  assert.strictEqual(runQa('verify', before, after).status, 0);
  fs.writeFileSync(path.join(ws, 'src', 'app.js'), 'tampered\n');
  const drifted = path.join(base, 'fp', 'after-drift.json');
  assert.strictEqual(runQa('fingerprint', ws, '--out', drifted).status, 0);
  assert.strictEqual(runQa('verify', before, drifted).status, 1, 'drift is still detected');
  assert.deepStrictEqual(fs.readdirSync(path.dirname(before)).sort(), ['after-drift.json', 'after.json', 'before.json'], 'no temp file is left behind');
});

test('qa-isolate.js fingerprint --out never replaces a file: unrelated JSON, an earlier fingerprint, or a lookalike', () => {
  const { base, ws } = makeWorkspace();
  const unrelated = path.join(base, 'notes.json');
  fs.writeFileSync(unrelated, '{"mine":true}', 'utf8');
  const lookalike = path.join(base, 'lookalike.json');
  fs.writeFileSync(lookalike, JSON.stringify({ workspaceRoot: 'x', entries: [], mine: true }), 'utf8');
  const before = path.join(base, 'before.json');
  assert.strictEqual(runQa('fingerprint', ws, '--out', before).status, 0);
  const beforeText = fs.readFileSync(before, 'utf8');
  for (const target of [unrelated, lookalike, before]) {
    const snapshot = fs.readFileSync(target, 'utf8');
    const res = runQa('fingerprint', ws, '--out', target);
    assert.strictEqual(res.status, 1, target);
    assert.strictEqual(res.stdout, '');
    assert.match(res.stderr, /Refusing to overwrite/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), snapshot);
  }
  assert.strictEqual(fs.readFileSync(before, 'utf8'), beforeText, 'the before fingerprint survives a second run until verification is done');
});

test('qa-isolate.js fingerprint --out refuses symlink destinations and leaves their targets alone', (t) => {
  const { base, ws } = makeWorkspace();
  const victim = path.join(base, 'victim.json');
  fs.writeFileSync(victim, '{"keep":1}', 'utf8');
  const link = path.join(base, 'link.json');
  const dangling = path.join(base, 'dangling.json');
  try {
    fs.symlinkSync(victim, link);
    fs.symlinkSync(path.join(base, 'nowhere.json'), dangling);
  } catch (error) {
    t.skip(`symlinks unavailable: ${error.code}`);
    return;
  }
  for (const target of [link, dangling]) {
    const res = runQa('fingerprint', ws, '--out', target);
    assert.strictEqual(res.status, 1, target);
    assert.match(res.stderr, /symbolic link/);
  }
  assert.strictEqual(fs.readFileSync(victim, 'utf8'), '{"keep":1}');
  assert.strictEqual(fs.existsSync(path.join(base, 'nowhere.json')), false);
});

test('qa-isolate.js fingerprint --out and --out-dir stay outside the workspace and fail closed on bad arguments or write errors', () => {
  const { base, ws } = makeWorkspace();
  const blocker = path.join(base, 'a-file');
  fs.writeFileSync(blocker, 'x', 'utf8');
  for (const [args, pattern] of [
    [[ws, '--out', path.join(ws, 'fp.json')], /outside the workspace/],
    [[ws, '--out-dir', path.join(ws, 'new-dir')], /outside the workspace/],
    [[ws, '--out'], /Missing value for --out/],
    [[ws, '--out-dir'], /Missing value for --out-dir/],
    [[ws, '--bogus'], /Unknown option for fingerprint/],
    [[ws, '--out', path.join(base, 'a.json'), 'extra'], /Unexpected extra argument/],
    [[ws, '--out', path.join(blocker, 'fp.json')], /Cannot (write|inspect)/],
  ]) {
    const res = runQa('fingerprint', ...args);
    assert.strictEqual(res.status, 1, args.join(' '));
    assert.strictEqual(res.stdout, '');
    assert.match(res.stderr, pattern);
  }
  assert.deepStrictEqual(fs.readdirSync(ws).sort(), ['src', 'untracked-note.txt'], 'the workspace gained no file');
  assert.strictEqual(fs.existsSync(path.join(ws, 'new-dir')), false);
  assert.strictEqual(fs.existsSync(path.join(base, 'a.json')), false);
});

test('qa-isolate.js fingerprint --out-dir creates a unique file each time, verify accepts them, and cleanup removes only those', () => {
  const { base, ws } = makeWorkspace();
  const dir = path.join(base, 'fps');
  const first = JSON.parse(runQa('fingerprint', ws, '--out-dir', dir).stdout);
  const second = JSON.parse(runQa('fingerprint', ws, '--out-dir', dir).stdout);
  assert.notStrictEqual(first.out, second.out);
  assert.match(path.basename(first.out), /^fingerprint-workspace-[0-9a-f]{8}\.json$/);
  assert.strictEqual(runQa('verify', first.out, second.out).status, 0);
  const bystander = path.join(dir, 'user-file.txt');
  fs.writeFileSync(bystander, 'not ours', 'utf8');
  for (const own of [first.out, second.out]) fs.unlinkSync(own);
  assert.deepStrictEqual(fs.readdirSync(dir), ['user-file.txt'], 'only the two own files were removed');
});

test('safe-out: a workspace folder named ..x is inside, and the no-hard-link fallback never replaces or leaves a partial file', (t) => {
  const safeOut = require('../skills/ship-feature/scripts/safe-out.js');
  const { base, ws } = makeWorkspace();
  fs.mkdirSync(path.join(ws, '..packs'));
  const res = runQa('fingerprint', ws, '--out-dir', path.join(ws, '..packs'));
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /outside the workspace/);
  assert.deepStrictEqual(fs.readdirSync(path.join(ws, '..packs')), []);

  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('no links'), { code: 'EPERM' }); });
  const dest = path.join(base, 'fallback', 'a.txt');
  assert.deepStrictEqual(safeOut.createFile(dest, 'one'), { ok: true, file: dest, bytes: 3, sha256: safeOut.sha256Hex(Buffer.from('one')) });
  assert.strictEqual(safeOut.createFile(dest, 'two').code, 'EEXIST');
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'one');

  const realWrite = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (target, ...rest) => {
    if (typeof target === 'number') { fs.writeSync(target, 'par'); throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); }
    return realWrite(target, ...rest);
  });
  assert.strictEqual(safeOut.createFile(path.join(base, 'fallback', 'b.txt'), 'partial').code, 'ENOSPC');
  assert.deepStrictEqual(fs.readdirSync(path.join(base, 'fallback')), ['a.txt']);
});

test('safe-out: a file that does not read back as written is removed and gets no receipt, with and without hard links', (t) => {
  const safeOut = require('../skills/ship-feature/scripts/safe-out.js');
  const { base } = makeWorkspace();
  const dir = path.join(base, 'verify');
  const realRead = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => (String(file).startsWith(dir) ? Buffer.from('two') : realRead(file, ...rest)));
  const attempt = () => {
    const res = safeOut.createFile(path.join(dir, 'a.txt'), 'one');
    assert.deepStrictEqual([res.ok, res.code, res.sha256], [false, 'EVERIFY', undefined]);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  };
  attempt();
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('no links'), { code: 'ENOTSUP' }); });
  attempt();
});

test('qa-isolate.js fingerprint --temp needs no path: each call writes one file in its own private temp folder', (t) => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-fp-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  fs.writeFileSync(path.join(ws, 'a.txt'), 'a');
  const [first, second] = [1, 2].map(() => {
    const r = runQa('fingerprint', ws, '--temp');
    assert.strictEqual(r.status, 0, r.stderr);
    const { out } = JSON.parse(r.stdout);
    t.after(() => fs.rmSync(path.dirname(out), { recursive: true, force: true }));
    return out;
  });
  assert.notStrictEqual(path.dirname(first), path.dirname(second));
  assert.ok(!first.startsWith(fs.realpathSync(ws)));
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.dirname(first)).mode & 0o777, 0o700);
  assert.strictEqual(runQa('verify', first, second).status, 0);
  assert.match(runQa('fingerprint', ws, '--temp', 'x').stderr, /Unexpected extra argument/);
});
