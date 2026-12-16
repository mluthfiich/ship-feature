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
const ROLE_ALIASES = {
  'backend-engineer': 'backend',
  'frontend-engineer': 'frontend',
  'spec-compliance-reviewer': 'reviewer',
  'quality-unslop-reviewer': 'reviewer',
  'qa-engineer': 'qa',
  researcher: 'specialist',
  'ui-ux-designer': 'specialist',
  'seo-specialist': 'specialist',
};
const DEFAULT_ROLE_MAX_BYTES = {
  backend: 24000,
  frontend: 24000,
  reviewer: 28000,
  qa: 16000,
  specialist: 12000,
};
const AGENT_HEADINGS = {
  'pm-architect': 'PM & Architect',
  researcher: 'Researcher',
  'ui-ux-designer': 'UI/UX designer',
  'seo-specialist': 'SEO specialist',
  'backend-engineer': 'Backend engineer',
  'frontend-engineer': 'Frontend engineer',
  'spec-compliance-reviewer': 'Spec compliance reviewer',
  'quality-unslop-reviewer': 'Quality, security, and audit reviewer',
  'qa-engineer': 'QA engineer',
};
const USAGE = [
  'Usage:',
  '  node context-pack.js build --role <backend|frontend|reviewer|qa|specialist> [options]',
  '  node context-pack.js brief --task <text> --category <cat> --profile <QUICK|COORDINATED|FULL> --risk <LOW|MEDIUM|HIGH|CRITICAL> [options]',
  '  node context-pack.js profile --agent <agent-name> [--roles-file <path>] [--json]',
  '',
  'Build options:',
  '  --contract <path>     Task contract to read (default: docs/task-contract.md)',
  '  --objective <text>    One-line feature objective (default: contract section 1)',
  '  --paths <a,b>         Allowed paths for this task (repeatable)',
  '  --refs <a,b>          Reference documents to name, not copy (repeatable)',
  '  --ac <AC-1,AC-2>      Focus acceptance criteria; must exist in the contract',
  '  --task <T1,T2>        Adaptive task filter: include only these tasks, their transitive deps, paths, and ACs',
  '  --workspace <dir>     Optional workspace root to verify valid specialist artifact hashes for context reuse',
  '  --mode <lean|standard|full> Auto-enable --compact in lean mode (defaults to contract Mode:)',
  '  --compact             Elide NOT_APPLICABLE/None sections, normalize blank lines, and filter Task graph to role tasks',
  '  --max-bytes <N>       Soft byte budget; defaults to role budget and reports budgetExceeded/budgetStatus in --json output',
  '  --cache-dir <dir>     Optional revision-keyed cache directory to reuse unchanged context packs without re-parsing',
  '  --json                Emit structured JSON with markdown, UTF-8 bytes, bytesSaved, budgetBytes, cacheHit, and sha256',
  'Prints a markdown context pack to stdout by default. Workers, reviewers, and QA',
  'keep sections 10 and 13 for AC traceability; specialist packs include sections 1-5.',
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
  const seen = new Set();
  const out = [];
  for (const raw of values) {
    for (const part of String(raw).split(/[;,]/)) {
      const item = part.trim().replace(/^`([^`]+)`$/, '$1').trim();
      if (!item || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function normalizeRole(role) {
  const raw = String(role || '').trim().toLowerCase().replace(/^ship-feature:/, '');
  if (ROLES.includes(raw)) return raw;
  return ROLE_ALIASES[raw] || '';
}

function isPurelyNotApplicable(body) {
  const clean = lf(body || '').trim();
  if (!clean) return true;
  if (/\bAC-(?:(?:UX|SEO)-)?\d+\b/.test(clean)) return false;
  if (/^API status:\s*(?:AGREED|PARTIAL|UNRESOLVED)\b/im.test(clean)) return false;
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  if (lines.length === 1 && /^(?:[-*]\s+)?(?:\*\*)?(?:none|n\/a|not[_\s-]?applicable)(?:\*\*)?\.?$/i.test(lines[0])) {
    return true;
  }
  const first = lines[0].replace(/^[-*]\s+/, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
  if (/^(?:(?:UI\/UX|SEO|Owner|DB|Database|Shared|Frontend|Backend)\s*:\s*)?(?:NOT[_\s-]?APPLICABLE|None\b)/i.test(first)) {
    const hasSubstantiveOther = lines.slice(1).some((l) => {
      const t = l.replace(/^[-*]\s+/, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
      return !/^(?:(?:UI\/UX|SEO|Rollback|Allowed write paths|Owner|Reason)\s*:\s*)?(?:NOT[_\s-]?APPLICABLE|None\b|Revert\b)/i.test(t);
    });
    return !hasSubstantiveOther;
  }
  return false;
}

const VALID_MODES = new Set(['lean', 'standard', 'full']);

function filterTaskGraphForRole(sectionBody, role, requestedTasks = []) {
  const owner = role === 'backend' ? 'backend-engineer' : (role === 'frontend' ? 'frontend-engineer' : null);
  const reqIds = [...new Set(listOption(requestedTasks).map((id) => id.toUpperCase()))];
  if (!owner && reqIds.length === 0) {
    return { ok: true, text: sectionBody, selectedTasks: [], dependencyTasks: [], taskPaths: [], taskAcs: [], unknownDependencies: [] };
  }
  const lines = lf(sectionBody || '').split('\n');
  const taskRows = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^[-*]\s+/.test(trimmed) && trimmed.includes('|')) {
      const clean = trimmed.replace(/^[-*]\s+/, '').replace(/^`+|`+$/g, '').trim();
      const parts = clean.split('|').map((s) => s.trim());
      if (parts.length >= 3) {
        const id = parts[0].replace(/^`|`$/g, '').trim().toUpperCase();
        const rowOwner = parts[1].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
        const depSeg = parts.slice(2).find((p) => /^deps?\s*:/i.test(p)) || '';
        const deps = depSeg
          .replace(/^deps?\s*:/i, '')
          .split(/[;,]/)
          .map((s) => s.replace(/^`|`$/g, '').trim().toUpperCase())
          .filter((s) => s && s !== 'NONE' && s !== 'N/A' && s !== '-');
        const pathSeg = parts.slice(2).find((p) => /^paths?\s*:/i.test(p)) || '';
        const paths = pathSeg
          .replace(/^paths?\s*:/i, '')
          .split(/[;,]/)
          .map((s) => s.replace(/^`|`$/g, '').trim())
          .filter((s) => s && !/^(?:none|n\/a|-)$/i.test(s));
        const acSeg = parts.slice(2).find((p) => /^acs?\s*:/i.test(p)) || '';
        const acs = [...acSeg.matchAll(/\bAC-(?:(?:UX|SEO)-)?\d+\b/gi)].map((m) => m[0].toUpperCase());
        taskRows.push({ line, id, owner: rowOwner, deps, paths, acs });
      }
    }
  }
  if (taskRows.length === 0) {
    if (reqIds.length > 0) {
      return { ok: false, error: `Requested task(s) not found in section 12 Task graph: ${reqIds.join(', ')}` };
    }
    return { ok: true, text: sectionBody, selectedTasks: [], dependencyTasks: [], taskPaths: [], taskAcs: [], unknownDependencies: [] };
  }

  const byId = new Map(taskRows.map((row) => [row.id, row]));
  const keepIds = new Set();
  const seedIds = new Set();
  const queue = [];

  if (reqIds.length > 0) {
    const missingReq = reqIds.filter((id) => !byId.has(id));
    if (missingReq.length > 0) {
      return { ok: false, error: `Requested task(s) not found in section 12 Task graph: ${missingReq.join(', ')}` };
    }
    for (const id of reqIds) {
      seedIds.add(id);
      keepIds.add(id);
      queue.push(id);
    }
  } else {
    for (const row of taskRows) {
      if (row.owner === owner) {
        seedIds.add(row.id);
        keepIds.add(row.id);
        queue.push(row.id);
      }
    }
  }

  // Compute full transitive dependency closure with cycle guard and detect unknown dependencies.
  const unknownDependencies = [];
  const seenUnknown = new Set();
  const visited = new Set(queue);
  while (queue.length > 0) {
    const curId = queue.shift();
    const cur = byId.get(curId);
    if (!cur) continue;
    for (const depId of cur.deps) {
      if (!byId.has(depId)) {
        const key = `${curId}->${depId}`;
        if (!seenUnknown.has(key)) {
          seenUnknown.add(key);
          unknownDependencies.push({ taskId: curId, dependencyId: depId });
        }
        continue;
      }
      keepIds.add(depId);
      if (!visited.has(depId)) {
        visited.add(depId);
        queue.push(depId);
      }
    }
  }

  if (unknownDependencies.length > 0) {
    const desc = unknownDependencies.map((u) => `${u.taskId}->${u.dependencyId}`).join(', ');
    return {
      ok: false,
      error: `Section 12 Task graph references unknown dependency: ${desc}`,
      unknownDependencies,
    };
  }

  const selectedTasks = [...seedIds];
  const dependencyTasks = [...keepIds].filter((id) => !seedIds.has(id));
  const taskPaths = listOption(selectedTasks.flatMap((id) => (byId.get(id)?.paths || [])));
  const taskAcs = [...new Set(selectedTasks.flatMap((id) => (byId.get(id)?.acs || [])))];

  if (keepIds.size === taskRows.length) {
    return { ok: true, text: sectionBody, selectedTasks, dependencyTasks, taskPaths, taskAcs, unknownDependencies: [] };
  }
  const keptLines = [];
  let omitted = 0;
  for (const line of lines) {
    const row = taskRows.find((r) => r.line === line);
    if (!row) keptLines.push(line);
    else if (keepIds.has(row.id)) keptLines.push(line);
    else omitted += 1;
  }
  if (omitted > 0) keptLines.push(`- (${omitted} unrelated task(s) omitted; see contract section 12)`);
  return { ok: true, text: keptLines.join('\n').trim(), selectedTasks, dependencyTasks, taskPaths, taskAcs, unknownDependencies: [] };
}

function filterAcceptanceCriteria(section13Body, targetAcIds, contractPath) {
  const wanted = new Set(targetAcIds.map((id) => id.toUpperCase()));
  if (wanted.size === 0) return { text: section13Body, omittedCount: 0 };
  const lines = lf(section13Body || '').split('\n');
  const kept = [];
  let omittedCount = 0;
  for (const line of lines) {
    const ids = [...line.matchAll(/\bAC-(?:(?:UX|SEO)-)?\d+\b/gi)].map((m) => m[0].toUpperCase());
    if (ids.length === 0) {
      if (line.trim()) kept.push(line);
      continue;
    }
    if (ids.some((id) => wanted.has(id))) kept.push(line);
    else omittedCount += 1;
  }
  if (omittedCount > 0) {
    kept.push(`- (${omittedCount} out-of-scope AC(s) omitted; full list in ${contractPath} §13)`);
  }
  return { text: kept.join('\n').trim(), omittedCount };
}

function extractReusableArtifacts(contractText, workspaceDir = '') {
  const src = lf(contractText || '');
  const wsCut = src.search(/^(?:###\s+Workflow State|##\s+15\.\s+Workflow State)\b/im);
  if (wsCut === -1) return { reused: [], stale: [] };
  const wsLines = src.slice(wsCut).split('\n');
  let inArtifacts = false;
  const reused = [];
  const stale = [];
  for (const raw of wsLines) {
    const line = raw.trim();
    if (!inArtifacts) {
      if (/^Artifacts:\s*$/i.test(line)) inArtifacts = true;
      continue;
    }
    if (!line) continue;
    if (/^[A-Za-z][A-Za-z0-9 _-]*:\s*/.test(line) && !/^[-*]/.test(line)) break;
    if (!/^[-*]/.test(line)) continue;
    const parts = line.replace(/^[-*]\s+/, '').split('|').map((s) => s.trim());
    if (parts.length < 3) continue;
    const kind = parts[0].replace(/^`|`$/g, '').trim();
    const status = parts[1].toUpperCase();
    const hashMatch = /^sha256:([a-f0-9]{12})$/i.exec(parts[2]);
    if (status !== 'COMPLETED' || !hashMatch) continue;
    const recordedHash = hashMatch[1].toLowerCase();
    const relPath = `docs/${kind}.md`;
    if (workspaceDir) {
      const fullPath = path.join(path.resolve(workspaceDir), relPath);
      if (!fs.existsSync(fullPath)) {
        stale.push({ kind, path: relPath, reason: 'missing on disk' });
        continue;
      }
      const actualHash = crypto.createHash('sha256').update(lf(fs.readFileSync(fullPath, 'utf8')).trim(), 'utf8').digest('hex').slice(0, 12);
      if (actualHash !== recordedHash) {
        stale.push({ kind, path: relPath, recordedHash, actualHash, reason: 'sha256 mismatch' });
        continue;
      }
    }
    reused.push({ kind, path: relPath, sha256: recordedHash });
  }
  return { reused, stale };
}

function extractAgentProfile({ agent, rolesFile = path.join(__dirname, '..', 'references', 'agent-roles.md') }) {
  const key = String(agent || '').replace(/^ship-feature:/i, '').trim().toLowerCase();
  const heading = AGENT_HEADINGS[key];
  if (!heading) {
    return { ok: false, error: `Unknown agent "${agent || ''}". Use: ${Object.keys(AGENT_HEADINGS).join(', ')}.` };
  }
  if (!fs.existsSync(rolesFile)) {
    return { ok: false, error: `Agent roles file not found: ${rolesFile}` };
  }
  const fullText = lf(fs.readFileSync(rolesFile, 'utf8'));
  const lines = fullText.split('\n');
  const secStarts = [];
  lines.forEach((line, idx) => {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) secStarts.push({ title: m[1].trim(), line: idx });
  });
  const byTitle = new Map();
  secStarts.forEach((entry, idx) => {
    const end = idx + 1 < secStarts.length ? secStarts[idx + 1].line : lines.length;
    byTitle.set(entry.title, lines.slice(entry.line, end).join('\n').trim());
  });
  const shared = byTitle.get('Shared bar (all roles)');
  const profile = byTitle.get(heading);
  if (!shared || !profile) {
    return { ok: false, error: `Could not locate profile section "${heading}" in ${rolesFile}.` };
  }
  const markdown = `${shared}\n\n${profile}\n`;
  const bytes = Buffer.byteLength(markdown, 'utf8');
  const fullBytes = Buffer.byteLength(fullText, 'utf8');
  const sha256 = crypto.createHash('sha256').update(markdown, 'utf8').digest('hex').slice(0, 12);
  return {
    ok: true,
    agent: key,
    heading,
    markdown,
    bytes,
    fullRolesBytes: fullBytes,
    bytesSaved: Math.max(0, fullBytes - bytes),
    sha256,
  };
}

// Compact trailing whitespace and excessive blank lines outside fenced code blocks,
// preserving exact formatting inside ``` or ~~~ code fences.
function compactWhitespace(text) {
  const lines = lf(text || '').split('\n');
  const out = [];
  let fence = null;
  let blankRun = 0;
  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!fence) {
      const open = /^(`{3,}|~{3,})/.exec(trimmedStart);
      if (open) {
        fence = { ch: open[1][0], len: open[1].length };
        blankRun = 0;
        out.push(line.replace(/[ \t]+$/g, ''));
        continue;
      }
      const cleaned = line.replace(/[ \t]+$/g, '');
      if (cleaned === '') {
        blankRun += 1;
        if (blankRun <= 1) out.push('');
      } else {
        blankRun = 0;
        out.push(cleaned);
      }
    } else {
      out.push(line);
      const closeRe = new RegExp(`^\\s*${fence.ch}{${fence.len},}\\s*$`);
      if (closeRe.test(line)) fence = null;
    }
  }
  while (out.length > 0 && out[0] === '') out.shift();
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

function buildContextPack({
  role,
  contractText,
  contractPath = 'docs/task-contract.md',
  objective = '',
  paths = [],
  refs = [],
  focus = [],
  tasks = [],
  workspaceDir = '',
  mode = '',
  compact = undefined,
  maxBytes = 0,
  cacheDir = '',
}) {
  const resolvedRole = normalizeRole(role);
  if (!resolvedRole) {
    return { ok: false, error: `Unknown role "${role || ''}". Use ${ROLES.join(', ')}.` };
  }
  role = resolvedRole;
  const dedupedPaths = listOption(paths);
  const dedupedRefs = listOption(refs);
  const requestedTasks = [...new Set(listOption(tasks).map((id) => id.toUpperCase()))];
  const effectiveBudget = maxBytes > 0 ? maxBytes : (DEFAULT_ROLE_MAX_BYTES[role] || 24000);
  const reuseInfo = extractReusableArtifacts(contractText, workspaceDir);
  let cacheFile = '';
  if (cacheDir) {
    const cacheKey = crypto.createHash('sha256').update(JSON.stringify({
      role,
      contractText: lf(contractText || ''),
      contractPath,
      objective,
      paths: dedupedPaths,
      refs: dedupedRefs,
      focus: [...new Set(listOption(focus).map((id) => id.toUpperCase()))],
      tasks: requestedTasks,
      reused: reuseInfo.reused,
      stale: reuseInfo.stale,
      mode: String(mode || '').trim().toLowerCase(),
      compact: compact === undefined ? 'auto' : Boolean(compact),
      effectiveBudget,
    }), 'utf8').digest('hex').slice(0, 16);
    cacheFile = path.join(path.resolve(cacheDir), `cp-${role}-${cacheKey}.json`);
    if (fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (cached && cached.ok === true && typeof cached.markdown === 'string') {
          return { ...cached, cacheHit: true };
        }
      } catch {
        // Corrupt cache entry: rebuild deterministically.
      }
    }
  }
  if (mode !== '' && mode !== undefined && mode !== null) {
    const normArgMode = String(mode).trim().toLowerCase();
    if (!VALID_MODES.has(normArgMode)) {
      return { ok: false, error: `Invalid mode "${mode}". Use lean, standard, or full.` };
    }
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
  const focusIds = [...new Set(listOption(focus).map((id) => id.toUpperCase()))];
  const missingFocus = focusIds.filter((id) => !criteria.has(id));
  if (missingFocus.length > 0) {
    return { ok: false, error: `Focus acceptance criteria not found in contract sections 10 and 13: ${missingFocus.join(', ')}` };
  }

  // Adaptive task/dependency/AC pre-filtering when --task is given (or role-filtered in compact mode).
  let taskFilterResult = null;
  if (requestedTasks.length > 0 && sections.has(12)) {
    taskFilterResult = filterTaskGraphForRole(sections.get(12).body, role, requestedTasks);
    if (!taskFilterResult.ok) return { ok: false, error: taskFilterResult.error };
  }
  const effectivePaths = dedupedPaths.length > 0
    ? dedupedPaths
    : (taskFilterResult && taskFilterResult.taskPaths.length > 0 ? taskFilterResult.taskPaths : []);
  const adaptiveAcIds = [...new Set([
    ...focusIds,
    ...(taskFilterResult ? taskFilterResult.taskAcs : []),
  ])];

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
  output.push(effectivePaths.length > 0
    ? effectivePaths.map((entry) => `- ${entry}`).join('\n')
    : '- (none declared; stop and report NEXT_ACTION instead of guessing)');
  output.push('');
  output.push('## Reference documents');
  output.push(dedupedRefs.length > 0
    ? dedupedRefs.map((entry) => `- ${entry}`).join('\n')
    : '- (none)');
  if (reuseInfo.reused.length > 0) {
    output.push('');
    output.push('## Reused artifacts (valid — do not re-run discovery)');
    for (const art of reuseInfo.reused) {
      output.push(`- ${art.path} (valid, sha256:${art.sha256}; read only if a task AC requires verbatim details)`);
    }
  }
  output.push('');
  const rawContractMode = state.Mode ? state.Mode.split(/[\s|]+/)[0].trim().toLowerCase() : '';
  if (!mode && rawContractMode && !VALID_MODES.has(rawContractMode)) {
    return { ok: false, error: `Invalid contract Mode "${state.Mode}". Use lean, standard, or full.` };
  }
  const effectiveMode = String(mode || rawContractMode || 'standard').trim().toLowerCase();
  const useCompact = compact === true ? true : (compact === false ? false : effectiveMode === 'lean');
  const elidedSections = [];
  let omittedAcCount = 0;
  const rawOutput = [];
  output.push('## Contract context');
  for (const number of wanted) {
    const section = sections.get(number);
    const fullBody = section.body || '(empty)';
    rawOutput.push(`### ${number}. ${section.title}`, fullBody, '');
    output.push(`### ${number}. ${section.title}`);
    if (useCompact && number !== 1 && number !== 13 && isPurelyNotApplicable(fullBody)) {
      const elidedLine = `NOT_APPLICABLE (see ${contractPath} §${number})`;
      if (Buffer.byteLength(elidedLine, 'utf8') < Buffer.byteLength(fullBody, 'utf8')) {
        elidedSections.push(number);
        output.push(elidedLine);
      } else {
        output.push(compactWhitespace(fullBody));
      }
    } else if (number === 12 && (requestedTasks.length > 0 || (useCompact && (role === 'backend' || role === 'frontend')))) {
      const filtered = taskFilterResult || filterTaskGraphForRole(fullBody, role, requestedTasks);
      if (!filtered.ok) return { ok: false, error: filtered.error };
      taskFilterResult = filtered;
      output.push(useCompact ? compactWhitespace(filtered.text) : filtered.text);
    } else if (number === 13 && adaptiveAcIds.length > 0 && (requestedTasks.length > 0 || useCompact)) {
      const filteredAc = filterAcceptanceCriteria(fullBody, adaptiveAcIds, contractPath);
      omittedAcCount = filteredAc.omittedCount;
      output.push(useCompact ? compactWhitespace(filteredAc.text) : filteredAc.text);
    } else {
      output.push(useCompact ? compactWhitespace(fullBody) : fullBody);
    }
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
  const rawBodyBytes = Buffer.byteLength(rawOutput.join('\n'), 'utf8');
  const compactBodyStart = output.indexOf('## Contract context') + 1;
  const compactBodyEnd = output.indexOf('## Acceptance criteria traceability');
  const compactBodyBytes = Buffer.byteLength(output.slice(compactBodyStart, compactBodyEnd).join('\n'), 'utf8');
  const bytesSaved = Math.max(0, rawBodyBytes - compactBodyBytes);
  const sha256 = crypto.createHash('sha256').update(markdown, 'utf8').digest('hex').slice(0, 12);
  const budgetExceeded = effectiveBudget > 0 ? bytes > effectiveBudget : false;
  const result = {
    ok: true,
    markdown,
    bytes,
    uncompactedBytes: bytes + bytesSaved,
    bytesSaved,
    compact: useCompact,
    elidedSections,
    budgetBytes: effectiveBudget,
    budgetExceeded,
    budgetStatus: budgetExceeded ? 'EXCEEDED' : 'OK',
    cacheHit: false,
    sha256,
    role,
    sections: wanted,
    focus: focusIds,
    adaptive: {
      tasks: taskFilterResult ? taskFilterResult.selectedTasks : [],
      dependencyTasks: taskFilterResult ? taskFilterResult.dependencyTasks : [],
      acIds: adaptiveAcIds,
      omittedAcCount,
      reusedArtifacts: reuseInfo.reused,
      staleArtifacts: reuseInfo.stale,
    },
  };
  if (cacheFile) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(result), 'utf8');
    } catch {
      // Cache persistence is best-effort and never blocks context-pack generation.
    }
  }
  return result;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {
    command,
    role: null,
    agent: null,
    rolesFile: null,
    contract: 'docs/task-contract.md',
    objective: '',
    paths: [],
    refs: [],
    focus: [],
    tasks: [],
    workspaceDir: '',
    mode: '',
    compact: undefined,
    maxBytes: 0,
    cacheDir: '',
    json: false,
  };
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    const value = rest[index + 1];
    if (token === '--role' && value) { options.role = value; index += 1; }
    else if (token === '--agent' && value) { options.agent = value; index += 1; }
    else if (token === '--roles-file' && value) { options.rolesFile = value; index += 1; }
    else if (token === '--contract' && value) { options.contract = value; index += 1; }
    else if (token === '--objective' && value) { options.objective = value; index += 1; }
    else if (token === '--paths' && value) { options.paths.push(value); index += 1; }
    else if (token === '--refs' && value) { options.refs.push(value); index += 1; }
    else if (token === '--ac' && value) { options.focus.push(value); index += 1; }
    else if (token === '--task' && value) { options.tasks.push(value); index += 1; }
    else if (token === '--workspace' && value) { options.workspaceDir = value; index += 1; }
    else if (token === '--mode' && value) { options.mode = value; index += 1; }
    else if (token === '--compact') { options.compact = true; }
    else if (token === '--no-compact') { options.compact = false; }
    else if (token === '--max-bytes' && value) { options.maxBytes = Number(value); index += 1; }
    else if (token === '--cache-dir' && value) { options.cacheDir = value; index += 1; }
    else if (token === '--json') { options.json = true; }
    else if (token === '-h' || token === '--help') { options.help = true; }
    else { options.unknown = token; break; }
  }
  return options;
}

const VALID_DAILY_PROFILES = new Set(['QUICK', 'COORDINATED', 'FULL']);
const VALID_DAILY_RISKS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

// Compact in-memory daily brief for QUICK and COORDINATED tasks without a
// 15-section formal contract. Never invents token counts or widens scope.
function buildDailyBrief({
  task = '',
  category = 'IMPLEMENTATION',
  profile = 'QUICK',
  risk = 'LOW',
  selection = 'AUTO',
  selectedAgents = [],
  relevantPaths = [],
  objective = '',
  acceptance = [],
  verification = [],
  constraints = [],
} = {}) {
  const p = String(profile || '').trim().toUpperCase();
  const r = String(risk || '').trim().toUpperCase();
  const sel = String(selection || 'AUTO').trim().toUpperCase();
  if (!VALID_DAILY_PROFILES.has(p)) return { ok: false, error: `Invalid profile "${profile}". Use QUICK, COORDINATED, or FULL.` };
  if (!VALID_DAILY_RISKS.has(r)) return { ok: false, error: `Invalid risk "${risk}". Use LOW, MEDIUM, HIGH, or CRITICAL.` };
  if (sel !== 'AUTO' && sel !== 'MANUAL') return { ok: false, error: `Invalid selection "${selection}". Use AUTO or MANUAL.` };
  const cleanTask = String(task || '').trim();
  const cleanObjective = String(objective || cleanTask).trim();
  if (!cleanTask) return { ok: false, error: 'Missing required task description for daily brief.' };

  const agentsList = listOption(Array.isArray(selectedAgents) ? selectedAgents : [selectedAgents]);
  const pathsList = listOption(Array.isArray(relevantPaths) ? relevantPaths : [relevantPaths]);
  const acList = listOption(Array.isArray(acceptance) ? acceptance : [acceptance]);
  const verList = listOption(Array.isArray(verification) ? verification : [verification]);
  const conList = listOption(Array.isArray(constraints) ? constraints : [constraints]);

  if (p === 'COORDINATED') {
    if (pathsList.length === 0) {
      return { ok: false, error: 'COORDINATED daily brief requires explicit relevantPaths / ownership paths.' };
    }
    if (acList.length === 0) {
      return { ok: false, error: 'COORDINATED daily brief requires specific testable acceptance criteria.' };
    }
  }

  const lines = [
    `TASK: ${cleanTask}`,
    `CATEGORY: ${String(category || 'IMPLEMENTATION').trim().toUpperCase()}`,
    `PROFILE: ${p}`,
    `RISK: ${r}`,
    `SELECTION: ${sel}`,
    `SELECTED AGENTS: ${agentsList.length > 0 ? agentsList.join(', ') : 'orchestrator (read-only/docs)'}`,
    `RELEVANT PATHS: ${pathsList.length > 0 ? pathsList.join(', ') : '(inspect targeted files only)'}`,
    `OBJECTIVE: ${cleanObjective}`,
    `ACCEPTANCE: ${acList.length > 0 ? acList.join('; ') : `Verify "${cleanTask}" behavior with targeted test/check`}`,
    `VERIFICATION: ${verList.length > 0 ? verList.join('; ') : 'Targeted test/check + git diff inspection'}`,
    `CONSTRAINTS: ${conList.length > 0 ? conList.join('; ') : 'Ponytail simplicity, localized diff, preserve risk safeguards, no unrelated edits'}`,
  ];
  const markdown = `${lines.join('\n')}\n`;
  return {
    ok: true,
    profile: p,
    risk: r,
    selection: sel,
    bytes: Buffer.byteLength(markdown, 'utf8'),
    markdown,
  };
}

function main(argv) {
  if (argv[0] === 'brief') {
    const opts = { selectedAgents: [], relevantPaths: [], acceptance: [], verification: [], constraints: [], json: false };
    for (let i = 1; i < argv.length; i += 1) {
      const tok = argv[i];
      const val = argv[i + 1];
      if (tok === '--task' && val) { opts.task = val; i += 1; }
      else if (tok === '--category' && val) { opts.category = val; i += 1; }
      else if (tok === '--profile' && val) { opts.profile = val; i += 1; }
      else if (tok === '--risk' && val) { opts.risk = val; i += 1; }
      else if (tok === '--selection' && val) { opts.selection = val; i += 1; }
      else if (tok === '--agents' && val) { opts.selectedAgents.push(val); i += 1; }
      else if (tok === '--paths' && val) { opts.relevantPaths.push(val); i += 1; }
      else if (tok === '--objective' && val) { opts.objective = val; i += 1; }
      else if (tok === '--acceptance' && val) { opts.acceptance.push(val); i += 1; }
      else if (tok === '--verification' && val) { opts.verification.push(val); i += 1; }
      else if (tok === '--constraints' && val) { opts.constraints.push(val); i += 1; }
      else if (tok === '--json') { opts.json = true; }
      else { console.error(`Unknown option for brief: ${tok}\n\n${USAGE}`); return 1; }
    }
    const res = buildDailyBrief(opts);
    if (!res.ok) { console.error(res.error); return 1; }
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else process.stdout.write(res.markdown);
    return 0;
  }
  const options = parseArgs(argv);
  if (!options.command || options.command === '-h' || options.command === '--help' || options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.unknown) {
    console.error(`Unknown option: ${options.unknown}\n\n${USAGE}`);
    return 1;
  }
  if (options.command === 'profile') {
    if (!options.agent) {
      console.error(`Missing --agent.\n\n${USAGE}`);
      return 1;
    }
    const res = extractAgentProfile({
      agent: options.agent,
      rolesFile: options.rolesFile ? path.resolve(options.rolesFile) : path.join(__dirname, '..', 'references', 'agent-roles.md'),
    });
    if (!res.ok) {
      console.error(res.error);
      return 1;
    }
    if (options.json) console.log(JSON.stringify(res, null, 2));
    else process.stdout.write(res.markdown);
    return 0;
  }
  if (options.command !== 'build') {
    console.error(`Unknown command: ${options.command}\n\n${USAGE}`);
    return 1;
  }
  if (!options.role) {
    console.error(`Missing --role.\n\n${USAGE}`);
    return 1;
  }
  if (!Number.isFinite(options.maxBytes) || options.maxBytes < 0) {
    console.error('Invalid --max-bytes value.');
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
    tasks: options.tasks,
    workspaceDir: options.workspaceDir,
    mode: options.mode,
    compact: options.compact,
    maxBytes: options.maxBytes,
    cacheDir: options.cacheDir,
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

module.exports = {
  ROLE_SECTIONS,
  ROLES,
  ROLE_ALIASES,
  DEFAULT_ROLE_MAX_BYTES,
  AGENT_HEADINGS,
  normalizeRole,
  splitContract,
  buildContextPack,
  buildDailyBrief,
  extractAgentProfile,
};

if (require.main === module) process.exit(main(process.argv.slice(2)));
