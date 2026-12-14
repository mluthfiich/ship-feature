#!/usr/bin/env node
// Installs the ship-feature skill and its nine native agents for Claude Code
// and/or Antigravity. Nothing outside the exact destinations is touched.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PACKAGE_ROOT = path.join(__dirname, '..');
const SKILL = 'ship-feature';

const HELP = `Usage: npx github:mluthfiich/ship-feature [options]

Installs the ship-feature skill and its nine agents. With no options it installs
into the current project for both Claude Code and Antigravity.

Options:
  --claude         Claude Code only
  --antigravity    Antigravity only
                   (--claude --antigravity together mean both, same as the default)
  --global         install into your user folders instead of the current project
  --force          replace an existing installation
  -h, --help       show this help

Destinations
  Claude Code, project:  .claude/skills/ship-feature/   .claude/agents/
  Claude Code, global:   ~/.claude/skills/ship-feature/ ~/.claude/agents/
  Antigravity, project:  .agents/skills/ship-feature/   .agents/agents/
  Antigravity, global:   ~/.gemini/config/skills/ship-feature/  ~/.gemini/config/agents/

Use either this installer or a plugin install, not both: the plugin namespaces
the agents (ship-feature:backend-engineer), the installer does not.

Exit code: 0 when every requested platform was installed, 1 otherwise.`;

const FLAGS = new Set(['--global', '--claude', '--antigravity', '--force', '-h', '--help']);

function parseArgs(argv) {
  const unknown = argv.filter((a) => !FLAGS.has(a));
  const has = (f) => argv.includes(f);
  const picked = [has('--claude') && 'claude', has('--antigravity') && 'antigravity'].filter(Boolean);
  return {
    unknown,
    help: has('-h') || has('--help'),
    global: has('--global'),
    force: has('--force'),
    platforms: picked.length ? picked : ['claude', 'antigravity'],
  };
}

function listMarkdown(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort() : [];
}

function validateSource() {
  const problems = [];
  if (!fs.existsSync(path.join(PACKAGE_ROOT, 'skills', SKILL, 'SKILL.md'))) problems.push(`skills/${SKILL}/SKILL.md`);
  for (const dir of ['agents', 'agents-claude']) {
    if (listMarkdown(path.join(PACKAGE_ROOT, dir)).length === 0) problems.push(`${dir}/*.md`);
  }
  return problems;
}

// Each plan is one platform: a skill folder plus one file per agent.
function buildPlan(platform, { global: isGlobal, home, cwd }) {
  const skillSrc = path.join(PACKAGE_ROOT, 'skills', SKILL);
  const agentDir = platform === 'claude' ? 'agents-claude' : 'agents';
  const root = platform === 'claude'
    ? path.join(isGlobal ? home : cwd, '.claude')
    : (isGlobal ? path.join(home, '.gemini', 'config') : path.join(cwd, '.agents'));
  const items = [{ src: skillSrc, dest: path.join(root, 'skills', SKILL), dir: true }];
  for (const f of listMarkdown(path.join(PACKAGE_ROOT, agentDir))) {
    items.push({ src: path.join(PACKAGE_ROOT, agentDir, f), dest: path.join(root, 'agents', f), dir: false });
  }
  return { label: platform === 'claude' ? 'Claude Code' : 'Antigravity', items };
}

// Copy to a temporary sibling first. An existing target is moved aside, not
// deleted, until the whole platform is in place; on any error it is restored.
function installPlan(plan, force) {
  const conflicts = plan.items.filter((i) => fs.existsSync(i.dest) || isLink(i.dest));
  if (conflicts.length && !force) return { status: 'skipped', conflicts: conflicts.map((i) => i.dest) };

  const installRoot = path.dirname(path.dirname(plan.items[0].dest));
  for (const i of plan.items) {
    const escaping = findEscapingSymlinkAncestor(installRoot, path.dirname(i.dest));
    if (escaping) {
      return { status: 'failed', error: `Refusing to write through symlinked directory ${escaping}` };
    }
  }

  const suffix = `.${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const staged = [];
  const moved = [];
  const placed = [];
  try {
    for (const i of plan.items) {
      const tmp = `${i.dest}.tmp${suffix}`;
      fs.mkdirSync(path.dirname(i.dest), { recursive: true });
      if (i.dir) fs.cpSync(i.src, tmp, { recursive: true });
      else fs.copyFileSync(i.src, tmp);
      staged.push(tmp);
    }
    for (const i of conflicts) {
      const bak = `${i.dest}.bak${suffix}`;
      renameRetry(i.dest, bak);
      moved.push([i.dest, bak]);
    }
    plan.items.forEach((i, n) => { renameRetry(staged[n], i.dest); placed.push(i.dest); });
  } catch (err) {
    for (const p of placed) fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    for (const [dest, bak] of moved) renameRetry(bak, dest);
    for (const t of staged) fs.rmSync(t, { recursive: true, force: true });
    return { status: 'failed', error: err.message };
  }
  for (const [, bak] of moved) fs.rmSync(bak, { recursive: true, force: true });
  return { status: 'installed', count: plan.items.length };
}

function isLink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

// Reject symlinked ancestor directories at or below installRoot so an attacker
// cannot redirect writes outside the target platform folder.
function findEscapingSymlinkAncestor(installRoot, targetDir) {
  const rootAbs = path.resolve(installRoot);
  const dirs = [];
  let cur = path.resolve(targetDir);
  while (true) {
    dirs.unshift(cur);
    if (cur === rootAbs) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const d of dirs) {
    if (isLink(d)) return d;
  }
  return null;
}

// On Windows a scanner or indexer can briefly hold a freshly copied folder, so
// rename fails with EPERM/EBUSY/EACCES for a moment. Retry with a short backoff.
function renameRetry(from, to) {
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  for (let attempt = 0; ; attempt += 1) {
    try { return fs.renameSync(from, to); } catch (err) {
      const transient = ['EPERM', 'EBUSY', 'EACCES'].includes(err.code);
      if (!transient || attempt >= 10) throw err;
      sleep(20 * (attempt + 1));
    }
  }
}

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.unknown.length) {
    console.error(`Unknown option: ${opts.unknown.join(' ')}\n\n${HELP}`);
    return 1;
  }
  if (opts.help) { console.log(HELP); return 0; }

  const missing = validateSource();
  if (missing.length) {
    console.error(`This package is incomplete, missing: ${missing.join(', ')}. Reinstall it and try again.`);
    return 1;
  }
  const home = os.homedir();
  if (opts.global && !home) {
    console.error('Cannot find your home folder. Set HOME (or USERPROFILE on Windows) and try again.');
    return 1;
  }

  let ok = true;
  for (const platform of opts.platforms) {
    const plan = buildPlan(platform, { global: opts.global, home, cwd: process.cwd() });
    const res = installPlan(plan, opts.force);
    if (res.status === 'installed') {
      console.log(`Installed for ${plan.label}: skill and ${res.count - 1} agents under ${path.dirname(path.dirname(plan.items[0].dest))}`);
    } else if (res.status === 'skipped') {
      ok = false;
      console.error(`Skipped ${plan.label}: already installed (${res.conflicts.join(', ')}). Use --force to replace it.`);
    } else {
      ok = false;
      console.error(`Failed for ${plan.label}: ${res.error}. Nothing was left half-installed.`);
    }
  }
  if (ok) console.log('\nNext: start a new Claude Code session, or run "Developer: Reload Window" in VS Code, then type /ship-feature.');
  return ok ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, buildPlan, installPlan, main };
