const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AGENTS } = require('../scripts/build-agents.js');
const { parseArgs } = require('../scripts/install.js');

const script = path.join(__dirname, '..', 'scripts', 'install.js');
const skillFiles = [
  'SKILL.md',
  'references/ponytail-rules.md',
  'references/unslop-checklist.md',
  'references/security-checklist.md',
  'references/agent-roles.md',
  'references/audit-checklist.md',
  'references/execution-modes.md',
  'references/context-pack.md',
  'scripts/context-pack.js',
  'scripts/contract-from-agent.js',
  'scripts/qa-isolate.js',
  'scripts/review-snapshot.js',
  'scripts/runtime-metrics.js',
  'scripts/safe-out.js',
  'scripts/workflow-state.js',
  'scripts/workflow-check.js',
  'scripts/package.json',
];
const agentFiles = AGENTS.map((a) => `${a.name}.md`);

// Every run gets its own project folder and its own fake home, so the real
// user folders are never read or written.
const roots = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-feature-'));
  roots.push(root);
  const cwd = path.join(root, 'project');
  const home = path.join(root, 'home');
  fs.mkdirSync(cwd);
  fs.mkdirSync(home);
  const run = (...args) => spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  return { root, cwd, home, run };
}

const exists = (...p) => fs.existsSync(path.join(...p));
function assertInstalled(skillRoot, agentRoot) {
  for (const f of skillFiles) assert.ok(exists(skillRoot, 'ship-feature', f), `${skillRoot}/${f}`);
  for (const f of agentFiles) assert.ok(exists(agentRoot, f), `${agentRoot}/${f}`);
}

test('default: both platforms into the project, nothing in the home folder', () => {
  const s = sandbox();
  const res = s.run();
  assert.strictEqual(res.status, 0, res.stderr);
  assertInstalled(path.join(s.cwd, '.claude', 'skills'), path.join(s.cwd, '.claude', 'agents'));
  assertInstalled(path.join(s.cwd, '.agents', 'skills'), path.join(s.cwd, '.agents', 'agents'));
  assert.deepStrictEqual(fs.readdirSync(s.home), []);
});

test('--claude installs only Claude Code', () => {
  const s = sandbox();
  assert.strictEqual(s.run('--claude').status, 0);
  assertInstalled(path.join(s.cwd, '.claude', 'skills'), path.join(s.cwd, '.claude', 'agents'));
  assert.ok(!exists(s.cwd, '.agents'));
});

test('--antigravity installs only Antigravity', () => {
  const s = sandbox();
  assert.strictEqual(s.run('--antigravity').status, 0);
  assertInstalled(path.join(s.cwd, '.agents', 'skills'), path.join(s.cwd, '.agents', 'agents'));
  assert.ok(!exists(s.cwd, '.claude'));
});

test('--claude --antigravity together mean both platforms', () => {
  const s = sandbox();
  const res = s.run('--claude', '--antigravity');
  assert.strictEqual(res.status, 0, res.stderr);
  assertInstalled(path.join(s.cwd, '.claude', 'skills'), path.join(s.cwd, '.claude', 'agents'));
  assertInstalled(path.join(s.cwd, '.agents', 'skills'), path.join(s.cwd, '.agents', 'agents'));
});

test('--global --claude installs under ~/.claude and leaves the project alone', () => {
  const s = sandbox();
  const res = s.run('--global', '--claude');
  assert.strictEqual(res.status, 0, res.stderr);
  assertInstalled(path.join(s.home, '.claude', 'skills'), path.join(s.home, '.claude', 'agents'));
  assert.deepStrictEqual(fs.readdirSync(s.cwd), []);
});

test('--global --antigravity installs under ~/.gemini/config only, not ~/.agents', () => {
  const s = sandbox();
  const res = s.run('--global', '--antigravity');
  assert.strictEqual(res.status, 0, res.stderr);
  assertInstalled(path.join(s.home, '.gemini', 'config', 'skills'), path.join(s.home, '.gemini', 'config', 'agents'));
  assert.ok(!exists(s.home, '.agents'), 'must not create a duplicate under ~/.agents');
  assert.deepStrictEqual(fs.readdirSync(s.cwd), []);
});

test('--global with no platform flag installs both global locations', () => {
  const s = sandbox();
  const res = s.run('--global');
  assert.strictEqual(res.status, 0, res.stderr);
  assertInstalled(path.join(s.home, '.claude', 'skills'), path.join(s.home, '.claude', 'agents'));
  assertInstalled(path.join(s.home, '.gemini', 'config', 'skills'), path.join(s.home, '.gemini', 'config', 'agents'));
});

// An older release shipped six agents. Upgrading must not leave a half-new install
// and must not touch an agent file the user wrote.
test('upgrading from the six-agent release needs --force, then installs all nine and keeps user files', () => {
  const s = sandbox();
  const skillRoot = path.join(s.cwd, '.claude', 'skills', 'ship-feature');
  const agentRoot = path.join(s.cwd, '.claude', 'agents');
  fs.mkdirSync(skillRoot, { recursive: true });
  fs.mkdirSync(agentRoot, { recursive: true });
  fs.writeFileSync(path.join(skillRoot, 'SKILL.md'), 'old six-agent skill');
  const oldSix = ['pm-architect', 'backend-engineer', 'frontend-engineer', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];
  for (const n of oldSix) fs.writeFileSync(path.join(agentRoot, `${n}.md`), 'old agent');
  fs.writeFileSync(path.join(agentRoot, 'mine.md'), 'my own agent');

  const blocked = s.run('--claude');
  assert.strictEqual(blocked.status, 1);
  assert.strictEqual(fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8'), 'old six-agent skill', 'nothing was changed');
  for (const n of ['researcher', 'ui-ux-designer', 'seo-specialist']) assert.ok(!exists(agentRoot, `${n}.md`), `${n} was not half-installed`);

  const upgraded = s.run('--claude', '--force');
  assert.strictEqual(upgraded.status, 0, upgraded.stderr);
  assertInstalled(path.join(s.cwd, '.claude', 'skills'), agentRoot);
  assert.strictEqual(AGENTS.length, 9);
  assert.strictEqual(fs.readFileSync(path.join(agentRoot, 'mine.md'), 'utf8'), 'my own agent');
  assert.notStrictEqual(fs.readFileSync(path.join(agentRoot, 'pm-architect.md'), 'utf8'), 'old agent');
});

test('parseArgs: platform selection and flags', () => {
  assert.deepStrictEqual(parseArgs([]).platforms, ['claude', 'antigravity']);
  assert.deepStrictEqual(parseArgs(['--claude']).platforms, ['claude']);
  assert.deepStrictEqual(parseArgs(['--antigravity']).platforms, ['antigravity']);
  assert.deepStrictEqual(parseArgs(['--antigravity', '--claude']).platforms, ['claude', 'antigravity']);
  const p = parseArgs(['--global', '--force', '--bogus']);
  assert.ok(p.global && p.force);
  assert.deepStrictEqual(p.unknown, ['--bogus']);
});

test('rejects unknown options with usage and exit 1', () => {
  const s = sandbox();
  const res = s.run('--bogus');
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /--bogus/);
  assert.match(res.stderr, /Usage/);
  assert.deepStrictEqual(fs.readdirSync(s.cwd), []);
});

test('--help exits 0 and documents every flag and destination', () => {
  const res = sandbox().run('--help');
  assert.strictEqual(res.status, 0);
  for (const needle of ['--claude', '--antigravity', '--global', '--force', '.gemini/config/skills']) {
    assert.ok(res.stdout.includes(needle), needle);
  }
});

test('an existing installation is protected without --force, and the exit code says so', () => {
  const s = sandbox();
  s.run('--claude');
  const marker = path.join(s.cwd, '.claude', 'skills', 'ship-feature', 'SKILL.md');
  fs.writeFileSync(marker, 'edited');

  const res = s.run();
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /--force/);
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'edited');
  assertInstalled(path.join(s.cwd, '.agents', 'skills'), path.join(s.cwd, '.agents', 'agents'));
});

test('--force replaces the installation and keeps unrelated user files', () => {
  const s = sandbox();
  s.run('--claude');
  const marker = path.join(s.cwd, '.claude', 'skills', 'ship-feature', 'SKILL.md');
  fs.writeFileSync(marker, 'edited');
  const mine = path.join(s.cwd, '.claude', 'agents', 'my-own-agent.md');
  fs.writeFileSync(mine, 'mine');
  fs.mkdirSync(path.join(s.cwd, '.claude', 'skills', 'other-skill'));

  const res = s.run('--claude', '--force');
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(fs.readFileSync(marker, 'utf8'), /^---\r?\nname: ship-feature/);
  assert.strictEqual(fs.readFileSync(mine, 'utf8'), 'mine');
  assert.ok(exists(s.cwd, '.claude', 'skills', 'other-skill'));
  const leftovers = fs.readdirSync(path.join(s.cwd, '.claude', 'skills')).filter((n) => /\.(tmp|bak)/.test(n));
  assert.deepStrictEqual(leftovers, []);
});

test("a user's own agent with the same name blocks the platform without --force, and nothing is half-installed", () => {
  const s = sandbox();
  fs.mkdirSync(path.join(s.cwd, '.claude', 'agents'), { recursive: true });
  const theirs = path.join(s.cwd, '.claude', 'agents', 'backend-engineer.md');
  fs.writeFileSync(theirs, 'theirs');

  const res = s.run('--claude');
  assert.strictEqual(res.status, 1);
  assert.strictEqual(fs.readFileSync(theirs, 'utf8'), 'theirs');
  assert.ok(!exists(s.cwd, '.claude', 'skills', 'ship-feature'));
});

test('a failure part-way rolls back and restores the previous installation', () => {
  const s = sandbox();
  s.run('--claude');
  const marker = path.join(s.cwd, '.claude', 'skills', 'ship-feature', 'SKILL.md');
  fs.writeFileSync(marker, 'edited');
  // Block the agents destination: a file where a folder is needed.
  fs.rmSync(path.join(s.cwd, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(s.cwd, '.claude', 'agents'), 'not a folder');

  const res = s.run('--claude', '--force');
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /Failed for Claude Code/);
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'edited');
  assert.strictEqual(fs.readFileSync(path.join(s.cwd, '.claude', 'agents'), 'utf8'), 'not a folder');
  const leftovers = fs.readdirSync(path.join(s.cwd, '.claude', 'skills')).filter((n) => /\.(tmp|bak)/.test(n));
  assert.deepStrictEqual(leftovers, []);
});

test('a fresh install that fails leaves no skill folder and the other platform still installs', () => {
  const s = sandbox();
  fs.mkdirSync(path.join(s.cwd, '.claude'));
  fs.writeFileSync(path.join(s.cwd, '.claude', 'agents'), 'not a folder');

  const res = s.run();
  assert.strictEqual(res.status, 1);
  assert.ok(!exists(s.cwd, '.claude', 'skills', 'ship-feature'));
  assertInstalled(path.join(s.cwd, '.agents', 'skills'), path.join(s.cwd, '.agents', 'agents'));
});

test('an incomplete package is refused with a clear message and writes nothing', () => {
  const s = sandbox();
  const pkg = path.join(s.root, 'pkg');
  fs.mkdirSync(path.join(pkg, 'scripts'), { recursive: true });
  fs.copyFileSync(script, path.join(pkg, 'scripts', 'install.js'));

  const res = spawnSync(process.execPath, [path.join(pkg, 'scripts', 'install.js')], {
    cwd: s.cwd,
    encoding: 'utf8',
    env: { ...process.env, HOME: s.home, USERPROFILE: s.home },
  });
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /incomplete/);
  assert.match(res.stderr, /SKILL\.md/);
  assert.deepStrictEqual(fs.readdirSync(s.cwd), []);
});

test('refuses to write through a symlinked platform directory escaping the project', () => {
  const s = sandbox();
  const outside = path.join(s.root, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(path.join(s.cwd, '.claude'), { recursive: true });
  const linkedAgents = path.join(s.cwd, '.claude', 'agents');
  try {
    fs.symlinkSync(outside, linkedAgents, process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    return; // Skip if host disallows creating directory symlinks/junctions
  }
  const res = s.run('--claude', '--force');
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /symlinked directory/i);
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'nothing was written outside the project');
});

test('installed scripts still run as CommonJS inside a project that sets "type": "module"', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.cwd, 'package.json'), '{ "type": "module" }\n');
  assert.strictEqual(s.run('--claude').status, 0);
  const installed = path.join(s.cwd, '.claude', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');
  const res = spawnSync(process.execPath, [installed, 'route', '--compact', '--', 'Fix the typo in the README'], { cwd: s.cwd, encoding: 'utf8' });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(JSON.parse(res.stdout).ok, true);
});
