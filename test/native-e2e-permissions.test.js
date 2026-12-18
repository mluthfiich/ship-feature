'use strict';
// The benchmark runs a real agent CLI. By default it must run with limited permissions; turning permission checks
// off is allowed only when someone asks for it by name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { claudeArgs, deniedTool, LIMITED_TOOLS, PERMISSIONS } = require('../benchmark/native-e2e/run.js');

const base = { prompt: '/ship-feature x', model: 'm' };

test('the default permission mode is limited', () => {
  assert.equal(PERMISSIONS, 'limited');
  assert.ok(!claudeArgs(base).includes('--dangerously-skip-permissions'));
});

test('limited mode uses acceptEdits and an explicit allowlist, never the bypass flag', () => {
  const a = claudeArgs({ ...base, permissions: 'limited' });
  assert.ok(!a.includes('--dangerously-skip-permissions'));
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'acceptEdits');
  const i = a.indexOf('--allowedTools');
  assert.ok(i > 0);
  assert.deepEqual(a.slice(i + 1, i + 1 + LIMITED_TOOLS.length), LIMITED_TOOLS);
});

test('the allowlist never grants an unscoped shell or the network', () => {
  for (const t of LIMITED_TOOLS) {
    assert.doesNotMatch(t, /^(Bash|PowerShell)$/, `${t} is an unscoped shell`);
    assert.doesNotMatch(t, /^(Bash|PowerShell)\(\*\)$/, `${t} allows every command`);
    assert.doesNotMatch(t, /^(WebFetch|WebSearch)/, `${t} opens the network`);
  }
  for (const banned of ['rm ', 'sudo', 'chmod', 'Remove-Item', 'Invoke-WebRequest', 'Stop-Process']) {
    assert.ok(!LIMITED_TOOLS.some((t) => t.includes(banned)), `${banned} must not be allowed`);
  }
  assert.ok(LIMITED_TOOLS.includes('Agent'), 'sub-agents are the thing under test');
});

test('bypass is used only when it is asked for by name', () => {
  const a = claudeArgs({ ...base, permissions: 'bypass' });
  assert.ok(a.includes('--dangerously-skip-permissions'));
  assert.ok(!a.includes('--allowedTools'));
});

test('a resumed turn keeps the same permission flags', () => {
  const a = claudeArgs({ ...base, resume: 'sess-1', permissions: 'limited' });
  assert.equal(a[a.indexOf('--resume') + 1], 'sess-1');
  assert.ok(!a.includes('--dangerously-skip-permissions'));
  assert.ok(a.includes('--allowedTools'));
});

test('a permission error names the tool that was denied; other errors name none', () => {
  assert.equal(deniedTool('Permission to use Edit has been denied. IMPORTANT: You may attempt another tool'), 'Edit');
  assert.equal(deniedTool("Claude requested permissions to use Bash, but you haven't granted it yet."), 'Bash');
  assert.equal(deniedTool('Error: ENOENT: no such file'), null);
  assert.equal(deniedTool(''), null);
});
