// V5.3 P1: runCaptured must end the WHOLE process tree on timeout/overflow and only then return. These tests start a real
// child that starts a real descendant (which would write a marker file later) and verify, on the real OS, that both are gone,
// the marker is never created, and the directory can be removed. Cleanup failures are NOT tolerated: a leaked process fails the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCaptured } = require('../benchmark/native-e2e/run.js');

const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function waitGone(pid, ms = 8000) { const end = Date.now() + ms; while (isAlive(pid) && Date.now() < end) await sleep(50); return !isAlive(pid); }
async function waitFor(file, ms = 8000) { const end = Date.now() + ms; while (!fs.existsSync(file) && Date.now() < end) await sleep(50); return fs.existsSync(file); }

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-tree-'));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  return dir;
}
const write = (dir, name, body) => fs.writeFileSync(path.join(dir, name), body);
const pidOf = (dir, name) => Number(fs.readFileSync(path.join(dir, name), 'utf8'));

const PARENT = `
const cp = require('node:child_process'); const fs = require('node:fs');
fs.writeFileSync('parent.pid', String(process.pid));
if (process.argv[2] === 'stubborn') process.on('SIGTERM', () => {}); // ignores the polite signal
cp.spawn(process.execPath, ['child.js', process.argv[2] || ''], { stdio: process.argv[2] === 'quiet' ? 'ignore' : 'inherit' });
setInterval(() => {}, 1000);
`;
const CHILD = `
const fs = require('node:fs');
fs.writeFileSync('child.pid', String(process.pid));
if (process.argv[2] === 'stubborn') process.on('SIGTERM', () => {});
setTimeout(() => fs.writeFileSync('marker.txt', 'the descendant survived'), 3000);
setInterval(() => {}, 1000);
`;

for (const mode of ['inherit', 'quiet', ...(WIN ? [] : ['stubborn'])]) {
  test(`process tree (${mode}): timeout kills the parent AND its descendant; no marker, no live process, directory removable`, async (t) => {
    const dir = tmp(t);
    write(dir, 'parent.js', PARENT); write(dir, 'child.js', CHILD);
    const started = Date.now();
    const argv = mode === 'inherit' ? ['node', 'parent.js'] : ['node', 'parent.js', mode];
    const r = await runCaptured(argv, dir, 1500, { graceMs: 300 });
    assert.equal(r.timedOut, true);
    assert.equal(r.exitCode, null, 'a killed process has no exit code');
    assert.equal(r.spawnError, null, `the tree was terminated and the result says so (${r.spawnError})`);
    assert.ok(Date.now() - started < 12000, 'timeout is enforced, not waited out');
    assert.ok(await waitFor(path.join(dir, 'child.pid')), 'the descendant really started');
    const [parent, child] = [pidOf(dir, 'parent.pid'), pidOf(dir, 'child.pid')];
    assert.ok(await waitGone(parent), 'parent process is gone');
    assert.ok(await waitGone(child), 'descendant process is gone');
    await sleep(3500); // longer than the descendant's delayed write
    assert.equal(fs.existsSync(path.join(dir, 'marker.txt')), false, 'the descendant never ran its delayed write');
    if (mode === 'stubborn') assert.equal(r.signal, 'SIGKILL', 'a SIGTERM-ignoring tree is escalated to SIGKILL');
    // Cleanup must succeed without tolerance for EBUSY/EPERM.
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    assert.equal(fs.existsSync(dir), false);
  });
}

test('process tree: ordinary exit 0 and non-zero exit report the exact exit code and captured output', async (t) => {
  const dir = tmp(t);
  write(dir, 'ok.js', "process.stdout.write('hello');process.stderr.write('warn')");
  write(dir, 'seven.js', 'process.exit(7)');
  const ok = await runCaptured(['node', 'ok.js'], dir, 20000);
  assert.deepEqual([ok.exitCode, ok.signal, ok.timedOut, ok.truncated, ok.spawnError], [0, null, false, false, null]);
  assert.equal(ok.stdout.toString(), 'hello'); assert.equal(ok.stderr.toString(), 'warn');
  const seven = await runCaptured(['node', 'seven.js'], dir, 20000);
  assert.deepEqual([seven.exitCode, seven.timedOut, seven.truncated, seven.spawnError], [7, false, false, null]);
});

test('process tree: a program that cannot start is a spawn error, never an exit code of success', async (t) => {
  const dir = tmp(t);
  const r = await runCaptured(['definitely-not-a-real-binary-xyz'], dir, 20000);
  assert.notEqual(r.exitCode, 0);
  if (!WIN) { assert.equal(r.spawnError, 'ENOENT'); assert.equal(r.exitCode, null); } // on Windows cmd.exe reports "not recognized" as exit 1
});

test('process tree: output over the 8 MiB limit is truncated at the limit, the process is killed, and there is no exit code', async (t) => {
  const dir = tmp(t);
  // Keeps the process alive after writing so only the kill can end it.
  write(dir, 'noisy.js', 'const b=Buffer.alloc(1024*1024,97);for(let i=0;i<10;i++)process.stdout.write(b);setInterval(()=>{},1000)');
  const t0 = Date.now();
  const r = await runCaptured(['node', 'noisy.js'], dir, 60000, { graceMs: 300 });
  assert.equal(r.truncated, true);
  assert.equal(r.exitCode, null);
  assert.equal(r.stdout.length, 8 * 1024 * 1024, 'captured bytes stop exactly at the limit');
  assert.ok(Date.now() - t0 < 30000, 'ended by the kill, not by the timeout');
  assert.equal(r.spawnError, null);
});

test('process tree: exactly the limit is not truncation', async (t) => {
  const dir = tmp(t);
  write(dir, 'exact.js', 'const b=Buffer.alloc(1024*1024,97);for(let i=0;i<8;i++)process.stdout.write(b)');
  const r = await runCaptured(['node', 'exact.js'], dir, 60000);
  assert.equal(r.truncated, false);
  assert.equal(r.exitCode, 0);
  assert.equal(r.stdout.length, 8 * 1024 * 1024);
});

test('process tree: death by signal has no exit code and is not reported as a timeout', { skip: WIN && 'POSIX signals' }, async (t) => {
  const dir = tmp(t);
  write(dir, 'die.js', "process.kill(process.pid, 'SIGKILL')");
  const r = await runCaptured(['node', 'die.js'], dir, 20000);
  assert.equal(r.exitCode, null);
  assert.equal(r.signal, 'SIGKILL');
  assert.equal(r.timedOut, false);
});

test('process tree: arguments are never interpreted by a shell', async (t) => {
  const dir = tmp(t);
  if (WIN) {
    const r = await runCaptured(['node', 'a b&c.js'], dir, 20000);
    assert.equal(r.spawnError, 'UNSAFE_ARGV', 'cmd.exe would split or interpret it, so it is refused');
    assert.equal(r.exitCode, null);
  } else {
    const r = await runCaptured(['node', '-e', 'process.stdout.write(process.argv[1])', 'a b; touch pwned #'], dir, 20000);
    assert.equal(r.stdout.toString(), 'a b; touch pwned #');
    assert.equal(fs.existsSync(path.join(dir, 'pwned')), false);
  }
});
