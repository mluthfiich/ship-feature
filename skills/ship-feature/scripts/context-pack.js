#!/usr/bin/env node
// Deterministic context-pack builder for /ship-feature. Zero dependencies.
// It reads the approved task contract and emits only the sections a role needs,
// keeps every acceptance criterion traceable, and never copies the repository,
// the PRD, or unrelated documents into the delegation brief.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROLE_SECTIONS = {
  backend: [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14],
  frontend: [1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14],
  reviewer: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  qa: [1, 2, 5, 7, 10, 12, 13, 14],
  specialist: [1, 2, 3, 4, 5],
};
const ROLES = Object.keys(ROLE_SECTIONS);
const USAGE = [
  'Usage: node context-pack.js build --role <backend|frontend|reviewer|qa|specialist> [options]',
  '  --contract <path>     Task contract to read (default: docs/task-contract.md)',
  '  --objective <text>    One-line feature objective (default: contract section 1)',
  '  --paths <a,b>         Allowed paths for this task (repeatable)',
  '  --refs <a,b>          Reference documents to name, not copy (repeatable)',
  '  --ac <AC-1,AC-2>      Focus acceptance criteria; must exist in the contract',
  '  --json                Emit structured JSON with markdown, UTF-8 bytes, and sha256',
  'Prints a markdown context pack to stdout by default. Workers, reviewers, and QA',
  'sections 10 and 13 for AC traceability; specialist packs include sections 1-5.',
  'Section 15 and sections outside the role map are excluded.',
].join('\n');

function lf(value) {
  return String(value || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function splitContract(markdown) {
  const lines = lf(markdown).split('\n');
  const headings = [];
  lines.forEach((line, index) => {
    let match = /^##\s+(\d{1,2})[.)]?\s+(.+?)\s*$/.exec(line);
    if (!match) match = /^\s{0,3}(?:\*\*|__)(\d{1,2})[.)]\s+(.+?)(?:\*\*|__)\s*$/.exec(line);
    if (match) headings.push({ number: Number(match[1]), title: match[2].trim(), line: index });
  });
  const sections = new Map();
  headings.forEach((heading, index) => {
    const end = index + 1 < headings.length ? headings[index + 1].line : lines.length;
    sections.set(heading.number, {
      number: heading.number,
      title: heading.title,
      body: lines.slice(heading.line + 1, end).join('\n').trim(),
    });
  });
  return sections;
}

function stateSummary(contractText) {
  const fields = {};
  for (const key of ['Mode', 'Contract revision', 'Approval', 'Discovery', 'Token usage']) {
    const match = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(lf(contractText));
    if (match) fields[key] = match[1].trim();
  }
  return fields;
}

function acDefinitions(text) {
  const definitions = new Map();
  for (const line of lf(text).split('\n')) {
    for (const match of line.matchAll(/\bAC-(?:(?:UX|SEO)-)?\d+\b/g)) {
      if (!definitions.has(match[0])) definitions.set(match[0], line.trim());
    }
  }
  return definitions;
}

function firstMeaningfulLine(text) {
  const line = lf(text).split('\n').map((entry) => entry.trim()).find((entry) => entry && !/^[-*]\s*$/.test(entry));
  return line ? line.replace(/^[-*]\s+/, '') : '(see contract section 1)';
}

function listOption(values) {
  return values
    .flatMap((value) => String(value).split(/[;,]/))
    .map((value) => value.trim())
    .filter(Boolean);
}

function buildContextPack({
  role,
  contractText,
  contractPath = 'docs/task-contract.md',
  objective = '',
  paths = [],
  refs = [],
  focus = [],
}) {
  if (!ROLES.includes(role)) {
    return { ok: false, error: `Unknown role "${role || ''}". Use ${ROLES.join(', ')}.` };
  }
  const sections = splitContract(contractText);
  if (sections.size < 15) {
    return { ok: false, error: `Contract must have 15 numbered sections; found ${sections.size}.` };
  }
  const wanted = ROLE_SECTIONS[role];
  const missing = wanted.filter((number) => !sections.has(number));
  if (missing.length > 0) {
    return { ok: false, error: `Contract is missing section(s) ${missing.join(', ')} required for role ${role}.` };
  }

  const state = stateSummary(contractText);
  const criteriaText = [
    sections.has(13) ? sections.get(13).body : '',
    sections.has(10) ? sections.get(10).body : '',
  ].join('\n');
  const criteria = acDefinitions(criteriaText);
  const focusIds = listOption(focus).map((id) => id.toUpperCase());
  const missingFocus = focusIds.filter((id) => !criteria.has(id));
  if (missingFocus.length > 0) {
    return { ok: false, error: `Focus acceptance criteria not found in contract sections 10 and 13: ${missingFocus.join(', ')}` };
  }

  const output = [];
  output.push(`# Context pack: ${role}`);
  output.push('');
  output.push(`Source: ${contractPath}`);
  output.push(`Sections included: ${wanted.join(', ')}`);
  if (state.Mode) output.push(`Mode: ${state.Mode}`);
  if (state['Contract revision']) output.push(`Contract revision: ${state['Contract revision']}`);
  if (state.Approval) output.push(`Approval: ${state.Approval}`);
  output.push(`Objective: ${objective || firstMeaningfulLine(sections.get(1).body)}`);
  output.push('');
  output.push('## Allowed paths');
  output.push(paths.length > 0
    ? paths.map((entry) => `- ${entry}`).join('\n')
    : '- (none declared; stop and report NEXT_ACTION instead of guessing)');
  output.push('');
  output.push('## Reference documents');
  output.push(refs.length > 0
    ? refs.map((entry) => `- ${entry}`).join('\n')
    : '- (none)');
  output.push('');
  output.push('## Contract context');
  for (const number of wanted) {
    const section = sections.get(number);
    output.push(`### ${number}. ${section.title}`);
    output.push(section.body || '(empty)');
    output.push('');
  }
  output.push('## Acceptance criteria traceability');
  output.push(wanted.includes(13)
    ? 'Every AC-n definition from contract section 13 is included above; section 10 carries the AC-UX-n and AC-SEO-n requirements.'
    : 'Contract section 13 is outside the specialist slice; cite contract sections 1-5 and define specialist AC IDs in your report.');
  output.push(focusIds.length > 0 ? `Focus: ${focusIds.join(', ')}` : 'Focus: all acceptance criteria in the included sections.');
  output.push('');
  output.push('## Output');
  output.push('Use the compact report format defined in the agent profile. Do not restate this pack; cite contract sections and acceptance-criterion IDs.');
  output.push('');
  const markdown = output.join('\n');
  const bytes = Buffer.byteLength(markdown, 'utf8');
  const sha256 = crypto.createHash('sha256').update(markdown, 'utf8').digest('hex').slice(0, 12);
  return { ok: true, markdown, bytes, sha256, role, sections: wanted, focus: focusIds };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { command, role: null, contract: 'docs/task-contract.md', objective: '', paths: [], refs: [], focus: [], json: false };
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    const value = rest[index + 1];
    if (token === '--role' && value) { options.role = value; index += 1; }
    else if (token === '--contract' && value) { options.contract = value; index += 1; }
    else if (token === '--objective' && value) { options.objective = value; index += 1; }
    else if (token === '--paths' && value) { options.paths.push(value); index += 1; }
    else if (token === '--refs' && value) { options.refs.push(value); index += 1; }
    else if (token === '--ac' && value) { options.focus.push(value); index += 1; }
    else if (token === '--json') { options.json = true; }
    else if (token === '-h' || token === '--help') { options.help = true; }
    else { options.unknown = token; break; }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!options.command || options.command === '-h' || options.command === '--help' || options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.command !== 'build') {
    console.error(`Unknown command: ${options.command}\n\n${USAGE}`);
    return 1;
  }
  if (options.unknown) {
    console.error(`Unknown option: ${options.unknown}\n\n${USAGE}`);
    return 1;
  }
  if (!options.role) {
    console.error(`Missing --role.\n\n${USAGE}`);
    return 1;
  }
  const contractFull = path.resolve(options.contract);
  if (!fs.existsSync(contractFull)) {
    console.error(`Contract not found: ${options.contract}`);
    return 1;
  }
  const result = buildContextPack({
    role: options.role,
    contractText: fs.readFileSync(contractFull, 'utf8'),
    contractPath: options.contract,
    objective: options.objective,
    paths: listOption(options.paths),
    refs: listOption(options.refs),
    focus: options.focus,
  });
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    process.stdout.write(result.markdown);
  }
  return 0;
}

module.exports = { ROLE_SECTIONS, splitContract, buildContextPack };

if (require.main === module) process.exit(main(process.argv.slice(2)));
