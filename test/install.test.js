const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const script = path.join(__dirname, '..', 'bin', 'install.js');
const run = (cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ship-feature-'));
const skillFiles = [
  'SKILL.md',
  'references/ponytail-rules.md',
  'references/unslop-checklist.md',
  'references/security-checklist.md',
  'references/agent-roles.md',
];

test('installs both platforms into the current project', () => {
  const dir = tmp();
  const res = run(dir);
  assert.strictEqual(res.status, 0, res.stderr);
  for (const root of ['.claude', '.agents']) {
    for (const f of skillFiles) {
      assert.ok(fs.existsSync(path.join(dir, root, 'skills', 'ship-feature', f)), `${root}/${f}`);
    }
  }
});

test('refuses to overwrite without --force, overwrites with it', () => {
  const dir = tmp();
  run(dir);
  const marker = path.join(dir, '.claude', 'skills', 'ship-feature', 'SKILL.md');
  fs.writeFileSync(marker, 'edited');

  const skipped = run(dir);
  assert.strictEqual(skipped.status, 1);
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'edited');

  const forced = run(dir, '--force');
  assert.strictEqual(forced.status, 0, forced.stderr);
  assert.match(fs.readFileSync(marker, 'utf8'), /^---\r?\nname: ship-feature/);
});

test('--claude installs only Claude Code', () => {
  const dir = tmp();
  assert.strictEqual(run(dir, '--claude').status, 0);
  assert.ok(fs.existsSync(path.join(dir, '.claude', 'skills', 'ship-feature')));
  assert.ok(!fs.existsSync(path.join(dir, '.agents')));
});

test('rejects unknown options', () => {
  const res = run(tmp(), '--bogus');
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /--bogus/);
});
