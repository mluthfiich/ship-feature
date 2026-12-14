#!/usr/bin/env node
// Generates the native agent files for both platforms from the one canonical
// source, skills/ship-feature/references/agent-roles.md. Only the frontmatter
// differs per platform. `--check` exits 1 if a generated file is out of date.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const rolesFile = path.join(root, 'skills', 'ship-feature', 'references', 'agent-roles.md');
const SHARED = 'Shared bar (all roles)';
const NOTE = '<!-- Generated from skills/ship-feature/references/agent-roles.md by scripts/build-agents.js. Do not edit by hand. -->';

// Frontmatter data only. Tool names: Claude Code uses its built-in tool names;
// Antigravity uses the tool names its documentation lists.
// PM and both reviewers get no shell and no write tool: that is the only way to
// make them read-only, because a shell can write files. QA needs a shell to run
// tests, so it only loses the edit/write tools and works in a disposable copy.
// Antigravity otherwise inherits the user's MCP servers even when `tools` is
// narrow, so every read-only role and QA sets `inheritMcp: false`.
const NO_WRITE = 'Write, Edit, NotebookEdit';
const NO_SHELL_NO_WRITE = 'Bash, PowerShell, Write, Edit, NotebookEdit';
const AGENTS = [
  {
    name: 'pm-architect',
    heading: 'PM & Architect',
    description: 'Phases 1A and 1E of /ship-feature. Principal PM and Architect: analyzes the request and PRD, then consolidates the specialist reports into the task contract (scope, API contract, ownership, atomic tasks, acceptance criteria). Read-only, no shell: returns the contract to the orchestrator, which writes it. Never implements.',
    claude: { tools: 'Read, Grep, Glob', disallowed: NO_SHELL_NO_WRITE },
    antigravity: { tools: ['read_file', 'send_message'], inheritMcp: false },
  },
  {
    name: 'researcher',
    heading: 'Researcher',
    description: 'Phase 1B of /ship-feature, when research is material. Principal product and technical researcher: investigates repository context, current facts, alternatives, official documentation, compatibility, and risks, and returns a sourced report for the orchestrator to write to docs/research-report.md. Read-only, no shell; web search (and fetch where supported) only.',
    claude: { tools: 'Read, Grep, Glob, WebSearch, WebFetch', disallowed: NO_SHELL_NO_WRITE },
    antigravity: { tools: ['read_file', 'search_web', 'send_message'], inheritMcp: false },
  },
  {
    name: 'ui-ux-designer',
    heading: 'UI/UX designer',
    description: 'Phase 1C of /ship-feature, for user-facing features. Principal UI/UX designer: analyzes the contract and the existing interface, then returns an implementation-ready UX and UI specification for the orchestrator to write to docs/ui-ux-spec.md. Read-only, no shell; never implements code.',
    claude: { tools: 'Read, Grep, Glob', disallowed: NO_SHELL_NO_WRITE },
    antigravity: { tools: ['read_file', 'send_message'], inheritMcp: false },
  },
  {
    name: 'seo-specialist',
    heading: 'SEO specialist',
    description: 'Phase 1D of /ship-feature, for public indexable pages. Principal technical SEO specialist: evaluates crawlability, indexability, metadata, structured data, rendering, and performance, and returns a measurable SEO specification for the orchestrator to write to docs/seo-spec.md. Read-only, no shell; web search (and fetch where supported) only.',
    claude: { tools: 'Read, Grep, Glob, WebSearch, WebFetch', disallowed: NO_SHELL_NO_WRITE },
    antigravity: { tools: ['read_file', 'search_web', 'send_message'], inheritMcp: false },
  },
  {
    name: 'backend-engineer',
    heading: 'Backend engineer',
    description: 'Phase 2 of /ship-feature. Principal backend engineer: implements the approved contract with TDD, inside the Backend paths the contract assigns. Never edits Frontend files or the contract.',
    claude: { tools: 'Read, Grep, Glob, Edit, Write, Bash, PowerShell' },
    antigravity: { tools: ['read_file', 'edit_file', 'write_file', 'run_command', 'send_message'] },
  },
  {
    name: 'frontend-engineer',
    heading: 'Frontend engineer',
    description: 'Phase 2 of /ship-feature. Principal frontend engineer: implements the approved contract and the UI/UX and SEO specifications in the existing design system, inside the Frontend paths the contract assigns. Never edits Backend files or the contract.',
    claude: { tools: 'Read, Grep, Glob, Edit, Write, Bash, PowerShell' },
    antigravity: { tools: ['read_file', 'edit_file', 'write_file', 'run_command', 'send_message'] },
  },
  {
    name: 'spec-compliance-reviewer',
    heading: 'Spec compliance reviewer',
    description: 'Phase 3 of /ship-feature, stage 1. Principal reviewer for fidelity to the request, PRD, task contract, and the UI/UX and SEO acceptance criteria: missing, wrong, or extra behavior, and whether each test can fail. Read-only, no shell: works from the review snapshot and files it reads; never changes code.',
    claude: { tools: 'Read, Grep, Glob', disallowed: NO_SHELL_NO_WRITE },
    antigravity: { tools: ['read_file', 'send_message'], inheritMcp: false },
  },
  {
    name: 'quality-unslop-reviewer',
    heading: 'Quality, security, and audit reviewer',
    description: 'Phase 3 of /ship-feature, stage 2. Principal reviewer for code quality (Ponytail, Unslop), application security, and an audit of the change\'s blast radius in one pass with one findings list. Read-only, no shell: works from the review snapshot and files it reads; never changes code or runs exploits.',
    claude: { tools: 'Read, Grep, Glob', disallowed: NO_SHELL_NO_WRITE },
    antigravity: { tools: ['read_file', 'send_message'], inheritMcp: false },
  },
  {
    name: 'qa-engineer',
    heading: 'QA engineer',
    description: 'Phase 4 of /ship-feature. Independent principal QA engineer: verifies the acceptance criteria against the real build, runs tests and smoke checks, and reports PASS, FAIL, or BLOCKED with evidence. Has a shell, so it runs everything in a disposable copy of the working tree and does not edit application code.',
    claude: { tools: 'Read, Grep, Glob, Bash, PowerShell', disallowed: NO_WRITE },
    antigravity: { tools: ['read_file', 'run_command', 'send_message'], policy: 'sandbox', inheritMcp: false },
  },
];

function sections(markdown) {
  const out = {};
  let current = null;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^## (.+)$/.exec(line);
    if (m) { current = m[1].trim(); out[current] = []; } else if (current) out[current].push(line);
  }
  for (const k of Object.keys(out)) out[k] = out[k].join('\n').trim();
  return out;
}

const q = (s) => JSON.stringify(s);

function claudeFrontmatter(a) {
  const lines = ['---', `name: ${a.name}`, `description: ${q(a.description)}`, `tools: ${a.claude.tools}`];
  if (a.claude.disallowed) lines.push(`disallowedTools: ${a.claude.disallowed}`);
  return [...lines, '---'].join('\n');
}

function antigravityFrontmatter(a) {
  const lines = [
    '---',
    `name: ${a.name}`,
    `description: ${q(a.description)}`,
    `tools: [${a.antigravity.tools.join(', ')}]`,
    'subagent: true',
    'mainAgent: false',
    'model: inherit',
  ];
  if (a.antigravity.inheritMcp === false) lines.push('inheritMcp: false');
  if (a.antigravity.policy) lines.push(`commandExecutionPolicy: ${a.antigravity.policy}`);
  return [...lines, '---'].join('\n');
}

function build() {
  const sec = sections(fs.readFileSync(rolesFile, 'utf8'));
  if (!sec[SHARED]) throw new Error(`agent-roles.md has no "## ${SHARED}" section`);
  const files = [];
  for (const a of AGENTS) {
    if (!sec[a.heading]) throw new Error(`agent-roles.md has no "## ${a.heading}" section`);
    const body = `${NOTE}\n\n# ${a.heading}\n\n${sec[a.heading]}\n\n## ${SHARED}\n\n${sec[SHARED]}\n`;
    files.push({ path: path.join('agents-claude', `${a.name}.md`), content: `${claudeFrontmatter(a)}\n\n${body}` });
    files.push({ path: path.join('agents', `${a.name}.md`), content: `${antigravityFrontmatter(a)}\n\n${body}` });
  }
  return files;
}

module.exports = { AGENTS, build, sections };

if (require.main === module) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const f of build()) {
    const dest = path.join(root, f.path);
    const have = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8').replace(/\r\n/g, '\n') : null;
    if (check) {
      if (have !== f.content) { console.error(`out of date: ${f.path}`); stale += 1; }
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content);
      console.log(`wrote ${f.path}`);
    }
  }
  if (check) {
    if (stale) { console.error('Run: node scripts/build-agents.js'); process.exit(1); }
    console.log('agent files are up to date');
  }
}
