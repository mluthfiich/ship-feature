const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { AGENTS } = require('../scripts/build-agents.js');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const json = (...p) => JSON.parse(read(...p));
const exists = (...p) => fs.existsSync(path.join(root, ...p));

const pkg = json('package.json');
const claudePlugin = json('.claude-plugin', 'plugin.json');
const claudeMarket = json('.claude-plugin', 'marketplace.json');
const agyPlugin = json('.antigravity-plugin', 'plugin.json');
const agyMarket = json('.agents', 'plugins', 'marketplace.json');

const REPO = 'https://github.com/mluthfiich/ship-feature';
// Keys allowed by the Antigravity plugin schema (additionalProperties is false).
const AGY_KEYS = ['$schema', 'name', 'displayName', 'description', 'version', 'disabled', 'logo',
  'suggestedPrompts', 'skills', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions'];

test('every manifest is valid JSON with the same name and version', () => {
  const entry = claudeMarket.plugins.find((p) => p.name === 'ship-feature');
  assert.ok(entry, 'marketplace lists the plugin');
  for (const [where, v] of [['package.json', pkg.version], ['.claude-plugin/plugin.json', claudePlugin.version],
    ['claude marketplace entry', entry.version], ['.antigravity-plugin/plugin.json', agyPlugin.version]]) {
    assert.match(v, /^\d+\.\d+\.\d+$/, `${where} has a semver version`);
    assert.strictEqual(v, pkg.version, `${where} matches package.json`);
  }
  for (const n of [pkg.name, claudePlugin.name, agyPlugin.name]) assert.strictEqual(n, 'ship-feature');
});

test('metadata points at the real repository and declares the license', () => {
  assert.strictEqual(pkg.license, 'MIT');
  assert.strictEqual(claudePlugin.license, 'MIT');
  assert.strictEqual(agyPlugin.license, 'MIT');
  assert.strictEqual(claudePlugin.repository, REPO);
  assert.strictEqual(agyPlugin.repository, REPO);
  assert.strictEqual(claudePlugin.homepage, REPO);
  assert.strictEqual(agyPlugin.homepage, REPO);
  assert.ok(claudePlugin.author && claudePlugin.author.name, 'Claude plugin has an author');
  assert.ok(agyPlugin.author, 'Antigravity plugin has an author');
  assert.ok(exists('LICENSE'));
});

test('Claude plugin declares exactly the nine agents and every path resolves', () => {
  assert.ok(Array.isArray(claudePlugin.agents));
  const names = claudePlugin.agents.map((p) => {
    assert.ok(p.startsWith('./'), `${p} must start with ./`);
    assert.ok(p.endsWith('.md'), `${p} must be a .md file, not a directory`);
    assert.ok(exists(p), `${p} exists`);
    return path.basename(p, '.md');
  });
  assert.deepStrictEqual([...names].sort(), AGENTS.map((a) => a.name).sort());
  assert.strictEqual(new Set(names).size, names.length, 'agent names are unique');
  assert.ok(exists('skills', 'ship-feature', 'SKILL.md'), 'default skills/ folder holds the skill');
});

test('Claude marketplace has the required fields and a resolvable source', () => {
  assert.ok(claudeMarket.name && claudeMarket.owner && claudeMarket.owner.name);
  const entry = claudeMarket.plugins[0];
  assert.ok(entry.name && entry.source);
  assert.ok(entry.source.startsWith('./'));
  assert.ok(exists('.claude-plugin', 'plugin.json'), 'the source folder holds the plugin manifest');
});

test('Antigravity plugin uses only schema keys, a valid name, and finds its components', () => {
  for (const k of Object.keys(agyPlugin)) assert.ok(AGY_KEYS.includes(k), `unknown key "${k}" (schema is closed)`);
  assert.match(agyPlugin.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.strictEqual(agyPlugin.$schema, 'https://antigravity.google/schemas/v1/plugin.json');
  assert.ok(agyPlugin.displayName && agyPlugin.description);
  assert.ok(exists('skills', 'ship-feature', 'SKILL.md'));
  const found = fs.readdirSync(path.join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => path.basename(f, '.md'));
  assert.deepStrictEqual(found.sort(), AGENTS.map((a) => a.name).sort(), 'agents/ holds exactly the nine agents');
});

test('Antigravity marketplace file parses and lists this plugin', () => {
  // The format of this file is not documented by Antigravity; this only checks structure.
  assert.ok(Array.isArray(agyMarket.plugins));
  assert.ok(agyMarket.plugins.some((p) => p.name === agyPlugin.name));
});

test('package.json: bin target and shipped files exist, installer can find its sources', () => {
  assert.strictEqual(pkg.bin['ship-feature'], 'scripts/install.js');
  assert.ok(!exists('bin'), 'no bin/ folder: Claude Code would treat it as plugin executables');
  for (const f of pkg.files) assert.ok(exists(f), `files entry ${f} exists`);
  for (const needed of ['scripts/install.js', 'skills/ship-feature', 'agents', 'agents-claude']) {
    assert.ok(pkg.files.includes(needed), `files ships ${needed}`);
  }
  assert.match(pkg.engines.node, />=18/);
});

test('every description, the installer help, and the README agree on nine agents', () => {
  const claudeMarket = json('.claude-plugin', 'marketplace.json');
  const texts = {
    'package.json': pkg.description,
    '.claude-plugin/plugin.json': claudePlugin.description,
    '.claude-plugin/marketplace.json': claudeMarket.plugins[0].description,
    '.antigravity-plugin/plugin.json': json('.antigravity-plugin', 'plugin.json').description,
    'skills/ship-feature/SKILL.md': read('skills', 'ship-feature', 'SKILL.md').split('\n').slice(0, 6).join('\n'),
    'scripts/install.js': read('scripts', 'install.js'),
    'README.md': read('README.md'),
  };
  for (const [where, body] of Object.entries(texts)) {
    assert.match(body, /\bnine\b/i, `${where} says nine agents`);
    assert.doesNotMatch(body, /\b(six|seven|eight) (native |specialist )?(sub-)?agents\b/i, `${where} still names an old agent count`);
  }
  const readme = read('README.md');
  for (const a of AGENTS) assert.ok(readme.includes(`\`${a.name}\``), `README lists ${a.name}`);
});

test('CI runs the tests on pushes to main and on pull requests across OSes and Node versions', () => {
  const ci = read('.github', 'workflows', 'ci.yml');
  assert.match(ci, /push:\s*\n\s*branches: \[main\]/);
  assert.match(ci, /pull_request:/);
  assert.match(ci, /cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/);
  assert.match(ci, /timeout-minutes:\s*10/);
  assert.match(ci, /\$\{\{\s*github\.sha\s*\}\}/, 'traceability log must use expression syntax so Windows PowerShell prints SHA');
  assert.match(ci, /\$\{\{\s*runner\.os\s*\}\}/, 'traceability log must use expression syntax so Windows PowerShell prints OS');
  assert.doesNotMatch(ci, /\$GITHUB_SHA|\$RUNNER_OS/, 'avoid bash-only env syntax that expands empty in Windows PowerShell');
  assert.match(ci, /run: npm test/);
  assert.match(ci, /build-agents\.js --check/);
  for (const os of ['ubuntu-latest', 'windows-latest', 'macos-latest']) assert.ok(ci.includes(os), os);
  assert.match(ci, /node: \[18,/);
  assert.match(ci, /permissions:\s*\n\s*contents: read/, 'workflow token is read-only');
  for (const m of ci.matchAll(/uses: (actions\/[\w-]+)@v(\d+)/g)) {
    assert.ok(Number(m[2]) >= 7, `${m[1]}@v${m[2]} runs on the deprecated Node 20 runtime; use v7 or newer`);
  }
  assert.ok(!/uses: (?!actions\/)/.test(ci), 'only first-party actions');

  // Lightweight CI matrix <-> documentation drift check: keep 7-job count synchronized with actual matrix.
  const osList = (ci.match(/os:\s*\[([^\]]+)\]/) || [, ''])[1].split(',').filter((s) => s.trim());
  const nodeList = (ci.match(/node:\s*\[([^\]]+)\]/) || [, ''])[1].split(',').filter((s) => s.trim());
  const includeEntries = (ci.match(/-\s*os:\s*[\w-]+/g) || []).length;
  const actualJobs = (osList.length * nodeList.length) + includeEntries;
  assert.strictEqual(actualJobs, 7, 'CI matrix job count');
  for (const docRel of ['docs/release-evidence.md', 'README.md']) {
    const docText = read(...docRel.split('/'));
    assert.match(docText, /\b7[\s-]jobs?\b|\*\*7 jobs\*\*|7\/7/i, `${docRel} must reflect actual ${actualJobs}-job CI matrix`);
  }
});

test('npm pack includes the installer, skill, and both agent folders', () => {
  const res = process.platform === 'win32'
    ? spawnSync('npm pack --dry-run --json --ignore-scripts', { cwd: root, encoding: 'utf8', shell: true })
    : spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', shell: false });
  assert.strictEqual(res.status, 0, res.stderr);
  const files = JSON.parse(res.stdout)[0].files.map((f) => f.path.replace(/\\/g, '/'));
  for (const a of AGENTS) {
    assert.ok(files.includes(`agents/${a.name}.md`), `agents/${a.name}.md`);
    assert.ok(files.includes(`agents-claude/${a.name}.md`), `agents-claude/${a.name}.md`);
  }
  for (const f of [
    'scripts/install.js',
    'skills/ship-feature/SKILL.md',
    'skills/ship-feature/references/agent-roles.md',
    'skills/ship-feature/scripts/contract-from-agent.js',
    'skills/ship-feature/scripts/qa-isolate.js',
    'skills/ship-feature/scripts/review-snapshot.js',
    'skills/ship-feature/scripts/runtime-metrics.js',
    'skills/ship-feature/scripts/safe-out.js',
    'skills/ship-feature/scripts/workflow-state.js',
    'skills/ship-feature/scripts/workflow-check.js',
  ]) {
    assert.ok(files.includes(f), f);
  }
  const allowed = /^(agents|agents-claude)\/[\w-]+\.md$|^skills\/ship-feature\/(SKILL\.md|(references\/[\w-]+\.md|scripts\/([\w-]+\.js|package\.json)))$|^(scripts\/install\.js|package\.json|README\.md|LICENSE)$/;
  const unexpected = files.filter((f) => !allowed.test(f));
  assert.deepStrictEqual(unexpected, [], 'the package ships only the installer, the skill, the agents, and the standard files');
});

test('documentation and evidence files do not label historical commits as current HEAD or stale 4-run counts', () => {
  const docsToCheck = [
    'README.md',
    'docs/improvement-audit.md',
    'docs/optimization-report.md',
    'docs/runtime-reliability-report.md',
    'docs/security-hardening-report.md',
    'docs/reviewer-evaluation.md',
    'benchmark/results/benchmark-report.md',
    'benchmark/results/post-improvement-results.json',
  ];
  const staleHeadPattern = /(?:4405056|64df22d|39311f2|8c2dae2)[^\n]{0,60}\bHEAD\b|\bcurrent_repository_head"\s*:\s*"(?:4405056|64df22d|39311f2|8c2dae2)/i;
  const staleFourRunPattern = /\b(four Antigravity runs|four recorded runs|24\/28|16\/24)\b/i;

  for (const rel of docsToCheck) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(!staleHeadPattern.test(text), `${rel} must not label a historical commit as current HEAD`);
    assert.ok(!staleFourRunPattern.test(text), `${rel} must not contain stale 4-run reviewer metrics`);
  }

  const readJsonFile = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  const evalStatus = readJsonFile('benchmark/reviewer-ground-truth/evaluation-status.json');
  const postResults = readJsonFile('benchmark/results/post-improvement-results.json');
  assert.strictEqual(evalStatus.runs.length, 12, 'evaluation-status.json should record 12 reviewer runs');
  assert.strictEqual(
    postResults.current_hardening_verification.native_reviewer_evaluation.runs,
    evalStatus.runs.length,
    'post-improvement-results.json reviewer run count must match evaluation-status.json'
  );

  const corpus = readJsonFile('test/fixtures/windows-arg-corpus.json');
  assert.ok(Array.isArray(corpus.cases) && corpus.cases.length === 62, 'windows-arg-corpus.json must contain 62 cases');
  assert.strictEqual(new Set(corpus.cases.map((c) => c.id)).size, 62, 'windows-arg-corpus.json case IDs must be unique');

  // Verify CHANGELOG.md exists and documents current package version.
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## [${pkg.version}]`), `CHANGELOG.md must document version ${pkg.version}`);

  // Verify installer docs never reference a nonexistent package name `ship-feature-skill`.
  for (const rel of ['README.md', 'docs/operations-guide.md', 'scripts/install.js']) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(content, /\bnpx\s+ship-feature-skill\b/, `${rel} must use npx github:mluthfiich/ship-feature`);
  }

  // Verify logo SVG and marketplace base64 logo URIs decode to valid SVG.
  assert.ok(fs.existsSync(path.join(root, 'assets', 'ship-feature-logo.svg')), 'assets/ship-feature-logo.svg must exist');
  for (const marketEntry of [claudeMarket.plugins[0], agyMarket.plugins[0]]) {
    assert.match(marketEntry.logo, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/, 'marketplace logo must be valid SVG base64 data URI');
    const decoded = Buffer.from(marketEntry.logo.split(',')[1], 'base64').toString('utf8');
    assert.match(decoded.trim(), /^<svg\b[\s\S]*<\/svg>$/, 'decoded marketplace logo must be valid SVG markup');
  }
});
