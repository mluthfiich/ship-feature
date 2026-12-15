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
      ['-e', `console.log("value:", process.env.${secretName});`],
      { logDir, extraEnvNames: [secretName] },
    );
    assert.strictEqual(res.status, 'PASS');
    assert.ok(res.stdout.includes('[REDACTED]'), `stdout redacted: ${res.stdout}`);
    assert.ok(!res.stdout.includes(secretValue), 'secret value absent from returned stdout');
    assert.ok(!fs.readFileSync(res.logFile, 'utf8').includes(secretValue), 'secret value absent from log');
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
  const { ws } = makeWorkspace();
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
  const compactPass = spawnSync(process.execPath, [qaCli, 'run', ws, '--compact', '--', process.execPath, '-e', 'console.log("ok")'], { encoding: 'utf8' });
  assert.strictEqual(compactPass.status, 0);
  const cpJson = JSON.parse(compactPass.stdout);
  assert.strictEqual(cpJson.status, 'PASS');
  assert.strictEqual(cpJson.fingerprintMatch, true);
  assert.strictEqual(cpJson.stdout, undefined, 'routine stdout elided in --compact PASS');

  const compactFail = spawnSync(process.execPath, [qaCli, 'run', ws, '--compact', '--', process.execPath, '-e', 'console.error("BOOM_DIAG"); process.exit(2)'], { encoding: 'utf8' });
  assert.strictEqual(compactFail.status, 1);
  const cfJson = JSON.parse(compactFail.stdout);
  assert.strictEqual(cfJson.status, 'FAIL');
  assert.match(cfJson.stderr, /BOOM_DIAG/, 'full diagnostics preserved on error even with --compact');
});
