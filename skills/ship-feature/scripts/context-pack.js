#!/usr/bin/env node
// Deterministic context-pack builder for /ship-feature. Zero dependencies.
// It reads the approved task contract and emits only the sections a role needs,
// keeps every acceptance criterion traceable, and never copies the repository,
// the PRD, or unrelated documents into the delegation brief.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const safeOut = require('./safe-out.js');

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
// 5: entries carry entryDigest. Schema-4 entries read as SCHEMA_MISMATCH and are rebuilt; there is no migration.
const CACHE_SCHEMA_VERSION = 5;
const GENERATOR_VERSION = 'context-pack-v4';
const VALID_ARTIFACT_KINDS = new Set(['research-report', 'ui-ux-spec', 'seo-spec']);
const VALID_ARTIFACT_STATUSES = new Set(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'NOT_APPLICABLE', 'FAILED', 'INTERRUPTED']);
const TASK_FIELD_ALIASES = {
  dep: 'deps', deps: 'deps', dependency: 'deps', dependencies: 'deps',
  path: 'paths', paths: 'paths',
  ac: 'ac', acs: 'ac', acceptance: 'ac',
  check: 'check', checks: 'check', completion: 'check',
  reason: 'reason',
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
  '  --cache-dir <dir>     Deprecated: revision-keyed pack cache kept for compatibility; it does not make builds faster',
  '  --out <file>          Create <file> (it must not exist) and print a one-line JSON receipt instead of the pack',
  '  --out-dir <dir>       Create a uniquely named pack file in <dir> and print the same receipt',
  '  --json                Emit structured JSON with markdown, UTF-8 bytes, bytesSaved, budgetBytes, cacheHit, and sha256',
  'Prints a markdown context pack to stdout by default. Workers, reviewers, and QA',
  'keep sections 10 and 13 for AC traceability; specialist packs include sections 1-5.',
  'Section 15 and sections outside the role map are excluded.',
].join('\n');

function lf(value) {
  return String(value || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

const PROFILE_ENABLED = process.env.SHIP_FEATURE_PROFILE === '1';
function profilePhase(name, fn) {
  if (!PROFILE_ENABLED) return { result: fn(), ms: 0 };
  const start = performance.now();
  const result = fn();
  return { result, ms: performance.now() - start };
}
// Wall time of the whole call, measured on its own: phases cover only the steps that ran,
// so their sum is not the total. Failures report only a fixed code, never contract text or paths.
function emitProfile(result, phases, durationMs) {
  const failed = !result || result.ok !== true;
  process.stderr.write(JSON.stringify({
    schemaVersion: 1,
    command: 'context-pack-build',
    ok: !failed,
    ...(failed ? { failure: failureCode(result) } : {}),
    durationMs: Math.round(durationMs * 1000) / 1000,
    phases: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
    cache: {
      enabled: Boolean(result && result.cacheEnabled),
      hit: Boolean(result && result.cacheHit),
      missReason: result ? result.cacheMissReason || null : null,
      writeStatus: result ? result.cacheWriteStatus || null : null,
    },
  }) + '\n');
}

function failureCode(result) {
  return (result && result.code) || (result && result.error ? 'INVALID' : 'EXCEPTION');
}

// Bind cache entries to the exact generator implementation, so an output-semantics
// change invalidates old entries even when nobody remembers to bump a version.
// Lazily computed on first use so importing the module for helpers (e.g. sha256Hex)
// does not pay the cost of hashing the full source file when the cache is unused.
let GENERATOR_DIGEST;
function generatorDigestValue() {
  if (!GENERATOR_DIGEST) GENERATOR_DIGEST = sha256Hex(fs.readFileSync(__filename, 'utf8'));
  return GENERATOR_DIGEST;
}

function isWithinRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function artifactFileHash(text) {
  return sha256Hex(lf(text).trim());
}

function normalizeTaskId(value) {
  return String(value || '').replace(/^`|`$/g, '').trim().toUpperCase();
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

function parseTaskGraphSection(sectionBody) {
  const lines = lf(sectionBody || '').split('\n');
  const tasks = [];
  const errors = [];
  let sawHeader = false;
  let sawRows = false;
  let mode = 'none';

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex].trim();
    if (!line) continue;
    if (/^Specialist dependencies:\s*$/i.test(line)) { mode = 'specialist'; continue; }
    if (/^Task graph:\s*$/i.test(line)) { mode = 'task'; sawHeader = true; continue; }
    if (/^#{1,6}\s/.test(line)) { mode = 'other'; continue; }
    if (!/^[-*]\s+/.test(line)) {
      if (/^[A-Za-z][A-Za-z0-9 /_-]*:\s*/.test(line)) mode = 'other';
      continue;
    }
    const content = line.replace(/^[-*]\s+/, '').trim();
    if (mode === 'specialist') continue;
    if (mode === 'task' || content.includes('|')) {
      mode = 'task';
      sawRows = true;
      const parsed = parseTaskRow(content, lineIndex);
      if (!parsed.ok) errors.push(parsed.error);
      else tasks.push(parsed.task);
    }
  }

  if (errors.length > 0) {
    return { ok: false, present: sawHeader || sawRows, error: `TASK_GRAPH_INVALID: ${errors[0]}`, errors };
  }
  if (sawHeader && !sawRows) {
    return { ok: false, present: true, error: 'TASK_GRAPH_INVALID: Task graph is empty; no context filtering was applied.' };
  }
  if (!sawRows) return { ok: true, present: false, legacy: true, tasks: [] };

  const byId = new Map();
  for (const task of tasks) {
    if (byId.has(task.id)) {
      const prev = byId.get(task.id);
      return {
        ok: false,
        present: true,
        error: `TASK_GRAPH_INVALID: duplicate task ID "${task.id}"${prev.owner !== task.owner ? ` (conflicting owners ${prev.owner} and ${task.owner})` : ''}.`,
      };
    }
    byId.set(task.id, task);
  }

  const unknownDependencies = [];
  for (const task of tasks) {
    for (const depId of task.deps) {
      if (!byId.has(depId)) unknownDependencies.push({ taskId: task.id, dependencyId: depId });
    }
  }
  if (unknownDependencies.length > 0) {
    const desc = unknownDependencies.map((u) => `${u.taskId}->${u.dependencyId}`).join(', ');
    return {
      ok: false,
      present: true,
      error: `TASK_GRAPH_INVALID: Section 12 Task graph references unknown dependency: ${desc}`,
      unknownDependencies,
    };
  }

  const state = new Map();
  const stack = [];
  function visit(id) {
    state.set(id, 1);
    stack.push(id);
    for (const depId of byId.get(id).deps) {
      const depState = state.get(depId) || 0;
      if (depState === 1) {
        const start = stack.indexOf(depId);
        return [...stack.slice(start), depId];
      }
      if (depState === 0) {
        const cycle = visit(depId);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  }
  for (const task of tasks) {
    if ((state.get(task.id) || 0) === 0) {
      const cycle = visit(task.id);
      if (cycle) {
        return {
          ok: false,
          present: true,
          error: `TASK_GRAPH_INVALID: Section 12 Task graph contains a circular dependency: ${cycle.join(' -> ')}. No context filtering was applied.`,
          cycle,
        };
      }
    }
  }

  return { ok: true, present: true, legacy: false, tasks, byId };
}

function parseTaskRow(content, lineIndex) {
  const parts = content.split('|').map((s) => s.trim());
  if (parts.length < 2) return { ok: false, error: `malformed task graph row "${content}" (expected id | owner | fields)` };
  if (parts.some((p) => p === '')) return { ok: false, error: `malformed task graph row "${content}" (empty segment)` };
  const rawId = parts[0].replace(/^`|`$/g, '').trim();
  if (!/^T\d+$/i.test(rawId)) return { ok: false, error: `task graph row has invalid task ID "${parts[0]}" (expected T1, T2, ...)` };
  const id = normalizeTaskId(rawId);
  const owner = parts[1].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
  if (!owner) return { ok: false, error: `task ${id} has an empty owner` };
  if (!Object.prototype.hasOwnProperty.call(AGENT_HEADINGS, owner)) {
    return { ok: false, error: `task ${id} names unknown owner agent "${owner}"` };
  }
  const fields = {};
  const fieldSources = {};
  for (const seg of parts.slice(2)) {
    const kv = /^([A-Za-z][A-Za-z_-]*)\s*:\s*(.*)$/.exec(seg);
    if (!kv) return { ok: false, error: `task ${id} has malformed segment "${seg}" (expected key: value)` };
    const rawKey = kv[1].toLowerCase();
    const key = TASK_FIELD_ALIASES[rawKey];
    if (!key) return { ok: false, error: `task ${id} has unknown field "${kv[1]}"` };
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      return { ok: false, error: `task ${id} declares duplicate "${key}" field via "${fieldSources[key]}" and "${rawKey}"` };
    }
    fields[key] = kv[2].trim();
    fieldSources[key] = rawKey;
  }

  let deps = [];
  if (Object.prototype.hasOwnProperty.call(fields, 'deps')) {
    const parsed = parseTaskDependencies(fields.deps, id);
    if (!parsed.ok) return parsed;
    deps = parsed.deps;
  }

  if (!Object.prototype.hasOwnProperty.call(fields, 'paths')) return { ok: false, error: `task ${id} is missing required paths: declaration` };
  const reason = fields.reason || '';
  const parsedPaths = parseTaskPaths(fields.paths, id, reason);
  if (!parsedPaths.ok) return parsedPaths;

  if (!Object.prototype.hasOwnProperty.call(fields, 'ac')) return { ok: false, error: `task ${id} is missing required ac: declaration` };
  const parsedAcs = parseTaskAcceptanceCriteria(fields.ac, id);
  if (!parsedAcs.ok) return parsedAcs;

  if (!Object.prototype.hasOwnProperty.call(fields, 'check')) return { ok: false, error: `task ${id} is missing required check: declaration` };
  const check = String(fields.check || '').trim();
  if (!check || /^<.*>$/.test(check) || /^(?:none|n\/a|tbd|not[_\s-]?applicable)$/i.test(check)) {
    return { ok: false, error: `task ${id} has an empty or placeholder completion check` };
  }

  return {
    ok: true,
    task: { id, owner, deps, paths: parsedPaths.paths, nonWriting: parsedPaths.nonWriting, acs: parsedAcs.acs, check, reason, lineIndex },
  };
}

function parseTaskDependencies(value, taskId) {
  const raw = String(value || '').trim();
  if (!raw) return { ok: false, error: `task ${taskId} has an empty deps: declaration` };
  if (/^(?:none|n\/a|-)$/i.test(raw)) return { ok: true, deps: [] };
  const seen = new Set();
  const deps = [];
  for (const part of raw.split(/[;,]/)) {
    const token = part.replace(/^`|`$/g, '').trim();
    if (!token) return { ok: false, error: `task ${taskId} has a malformed dependency list` };
    if (!/^T\d+$/i.test(token)) return { ok: false, error: `task ${taskId} has invalid dependency ID "${token}"` };
    const depId = normalizeTaskId(token);
    if (seen.has(depId)) return { ok: false, error: `task ${taskId} lists duplicate dependency "${depId}"` };
    seen.add(depId);
    deps.push(depId);
  }
  return { ok: true, deps };
}

function parseTaskPaths(value, taskId, reason) {
  const raw = String(value || '').trim();
  if (!raw) return { ok: false, error: `task ${taskId} has an empty paths: declaration` };
  if (/^(?:none|n\/a|not[_\s-]?applicable)$/i.test(raw)) {
    if (!reason.trim() || /^(?:none|n\/a|not[_\s-]?applicable)$/i.test(reason.trim())) {
      return { ok: false, error: `task ${taskId} declares paths: none without an explicit non-writing reason` };
    }
    return { ok: true, paths: [], nonWriting: true };
  }
  const seen = new Set();
  const paths = [];
  for (const part of raw.split(/[;,]/)) {
    const token = part.replace(/^`|`$/g, '').trim();
    if (!token) return { ok: false, error: `task ${taskId} has a malformed path list` };
    if (/^(?:tbd|\.{3}|<.*>)$/i.test(token)) return { ok: false, error: `task ${taskId} has placeholder path "${token}"` };
    if (/[\u0000-\u001f\u007f]/.test(token)) return { ok: false, error: `task ${taskId} has a path with control characters` };
    if (path.isAbsolute(token) || /^[A-Za-z]:[\\/]/.test(token) || /^\\\\/.test(token) || token.includes('\\')) {
      return { ok: false, error: `task ${taskId} has an unsafe absolute or non-portable path "${token}"` };
    }
    const segments = token.split('/');
    if (segments.includes('..')) return { ok: false, error: `task ${taskId} has a traversal path "${token}"` };
    const normalized = segments.filter((s) => s && s !== '.').join('/');
    if (!normalized) return { ok: false, error: `task ${taskId} has an invalid path "${token}"` };
    if (seen.has(normalized)) return { ok: false, error: `task ${taskId} declares duplicate path "${token}"` };
    seen.add(normalized);
    paths.push(token);
  }
  if (paths.length === 0) return { ok: false, error: `task ${taskId} has no concrete paths declared` };
  return { ok: true, paths, nonWriting: false };
}

function parseTaskAcceptanceCriteria(value, taskId) {
  const raw = String(value || '').trim();
  if (!raw) return { ok: false, error: `task ${taskId} has an empty ac: declaration` };
  const matches = [...raw.matchAll(/\bAC-(?:(?:UX|SEO)-)?\d+\b/gi)].map((m) => m[0].toUpperCase());
  if (matches.length === 0) return { ok: false, error: `task ${taskId} has no valid AC identifier` };
  const leftover = raw.replace(/\bAC-(?:(?:UX|SEO)-)?\d+\b/gi, '').replace(/[;,\s`]+/g, '');
  if (leftover) return { ok: false, error: `task ${taskId} has a malformed AC list` };
  const seen = new Set();
  const acs = [];
  for (const ac of matches) {
    if (seen.has(ac)) return { ok: false, error: `task ${taskId} lists duplicate acceptance criterion "${ac}"` };
    seen.add(ac);
    acs.push(ac);
  }
  return { ok: true, acs };
}

function filterTaskGraphForRole(sectionBody, role, requestedTasks = [], parsedGraph = null) {
  const graph = parsedGraph || parseTaskGraphSection(sectionBody);
  if (!graph.ok) return { ok: false, error: graph.error, unknownDependencies: graph.unknownDependencies || [] };
  const reqIds = [...new Set(listOption(requestedTasks).map((id) => id.toUpperCase()))];
  if (graph.legacy) {
    if (reqIds.length > 0) {
      return { ok: false, error: `TASK_GRAPH_INVALID: Requested task(s) not found in section 12 Task graph: ${reqIds.join(', ')}` };
    }
    return { ok: true, text: sectionBody, selectedTasks: [], dependencyTasks: [], taskPaths: [], taskAcs: [], unknownDependencies: [] };
  }
  const owner = role === 'backend' ? 'backend-engineer' : (role === 'frontend' ? 'frontend-engineer' : null);
  const byId = graph.byId || new Map(graph.tasks.map((task) => [task.id, task]));
  if (reqIds.length === 0 && !owner) {
    return { ok: true, text: sectionBody, selectedTasks: [], dependencyTasks: [], taskPaths: [], taskAcs: [], unknownDependencies: [] };
  }
  if (reqIds.length > 0) {
    const missingReq = reqIds.filter((id) => !byId.has(id));
    if (missingReq.length > 0) {
      return { ok: false, error: `TASK_GRAPH_INVALID: Requested task(s) not found in section 12 Task graph: ${missingReq.join(', ')}` };
    }
  }

  const keepIds = new Set();
  const seedIds = new Set();
  const queue = [];
  if (reqIds.length > 0) {
    for (const id of reqIds) {
      seedIds.add(id);
      keepIds.add(id);
      queue.push(id);
    }
  } else {
    for (const task of graph.tasks) {
      if (task.owner === owner) {
        seedIds.add(task.id);
        keepIds.add(task.id);
        queue.push(task.id);
      }
    }
  }

  const visited = new Set(queue);
  while (queue.length > 0) {
    const curId = queue.shift();
    const cur = byId.get(curId);
    if (!cur) continue;
    for (const depId of cur.deps) {
      keepIds.add(depId);
      if (!visited.has(depId)) {
        visited.add(depId);
        queue.push(depId);
      }
    }
  }

  const selectedTasks = [...seedIds];
  const dependencyTasks = [...keepIds].filter((id) => !seedIds.has(id));
  const taskPaths = listOption(selectedTasks.flatMap((id) => (byId.get(id)?.paths || [])));
  const taskAcs = [...new Set(selectedTasks.flatMap((id) => (byId.get(id)?.acs || [])))];

  if (keepIds.size === graph.tasks.length) {
    return { ok: true, text: sectionBody, selectedTasks, dependencyTasks, taskPaths, taskAcs, unknownDependencies: [] };
  }
  const lines = lf(sectionBody || '').split('\n');
  const taskLines = new Map(graph.tasks.map((task) => [task.lineIndex, task]));
  const keptLines = [];
  let omitted = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const task = taskLines.get(index);
    if (!task) keptLines.push(lines[index]);
    else if (keepIds.has(task.id)) keptLines.push(lines[index]);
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

function artifactKindIssue(kind) {
  if (!kind) return 'empty artifact kind';
  if (/[\u0000-\u001f\u007f]/.test(kind)) return 'artifact kind contains control characters';
  if (kind.includes('/') || kind.includes('\\') || kind.includes('..')) return 'artifact kind contains a path separator or traversal segment';
  if (path.isAbsolute(kind) || /^[A-Za-z]:/.test(kind) || /^\\\\/.test(kind)) return 'artifact kind is an absolute, drive, or UNC path';
  if (!VALID_ARTIFACT_KINDS.has(kind)) return `unsupported artifact kind "${kind}"`;
  return null;
}

function parseArtifactDeclaration(text) {
  let rest = String(text || '').trim().replace(/^[-*]\s+/, '').trim();
  if (/^(?:none|n\/a|not[_ -]?applicable)$/i.test(rest)) return { ok: true, skip: true };
  let parts = rest.split('|').map((s) => s.trim());
  if (parts.length < 2) {
    const kv = /^([A-Za-z][A-Za-z0-9 _-]*)\s*:\s*(.+)$/.exec(rest);
    if (!kv) return { ok: false, state: 'NOT_REUSABLE', error: `malformed artifact declaration "${rest.slice(0, 80)}"` };
    parts = [kv[1], kv[2]];
  }
  if (parts.some((part) => part === '')) {
    return { ok: false, state: 'NOT_REUSABLE', error: `malformed artifact declaration "${rest.slice(0, 80)}" (empty field)` };
  }
  const kind = parts[0].replace(/^`|`$/g, '').trim().toLowerCase();
  const status = parts[1].split(/\s+/)[0].replace(/[;,:.()]+$/, '').toUpperCase();
  const detail = parts.slice(2).join(' | ').trim();
  const kindIssue = artifactKindIssue(kind);
  if (kindIssue) {
    const state = /path|separator|traversal|absolute|drive|UNC|control/i.test(kindIssue) ? 'INVALID_PATH' : 'NOT_REUSABLE';
    return { ok: false, state, error: `${kindIssue} (declaration "${rest.slice(0, 80)}")` };
  }
  if (!VALID_ARTIFACT_STATUSES.has(status)) {
    return { ok: false, state: 'NOT_REUSABLE', error: `artifact ${kind} has unknown status "${parts[1]}"` };
  }
  const hashToken = /\bsha256:([^\s|,;)]*)/i.exec(detail);
  let recordedHash = null;
  if (hashToken) {
    if (!/^[a-f0-9]{6,64}$/i.test(hashToken[1])) {
      return { ok: false, state: 'NOT_REUSABLE', error: `artifact ${kind} has malformed sha256 hash "${hashToken[0]}"` };
    }
    recordedHash = hashToken[1].toLowerCase();
  }
  if (status === 'COMPLETED' && !recordedHash) {
    return { ok: false, state: 'NOT_REUSABLE', error: `artifact ${kind} is COMPLETED without a valid sha256:<6-64 hex> hash` };
  }
  return { ok: true, skip: false, declaration: { kind, status, detail, recordedHash } };
}

// Parse the Workflow State Artifacts block without trusting contract text as a path source.
// Malformed, duplicate, unsupported, and escaping declarations fail closed; missing/mismatched
// files are non-fatal stale evidence; an omitted workspace can never produce a VERIFIED claim.
function extractReusableArtifacts(contractText, workspaceDir = '') {
  const src = lf(contractText || '');
  const wsCut = src.search(/^(?:###\s+Workflow State|##\s+15\.\s+Workflow State)\b/im);
  const result = { ok: true, present: false, artifacts: [], reused: [], stale: [], invalidArtifacts: [], unverifiedArtifacts: [], diagnostics: [] };
  if (wsCut === -1) return result;
  const wsLines = src.slice(wsCut).split('\n');
  const declarations = [];
  let inArtifacts = false;
  for (const raw of wsLines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#{1,6}\s/.test(line)) {
      if (inArtifacts) break;
      continue;
    }
    const artifactHeader = /^Artifacts?:\s*(.*)$/i.exec(line);
    if (artifactHeader) {
      inArtifacts = true;
      result.present = true;
      if (artifactHeader[1].trim()) declarations.push(artifactHeader[1].trim());
      continue;
    }
    if (!inArtifacts) continue;
    if (/^[A-Za-z][A-Za-z0-9 _/-]*:\s*/.test(line) && !/^[-*]/.test(line)) break;
    if (/^[-*]\s+/.test(line) || line.includes('|')) {
      declarations.push(line.replace(/^[-*]\s+/, '').trim());
      continue;
    }
    return { ...result, ok: false, error: `ARTIFACT_INVALID: malformed artifact declaration "${line.slice(0, 80)}"` };
  }

  const parsed = [];
  for (const text of declarations) {
    const item = parseArtifactDeclaration(text);
    if (!item.ok) {
      const invalid = { kind: null, state: item.state || 'NOT_REUSABLE', reason: item.error, declaration: text.slice(0, 120) };
      return { ...result, ok: false, invalidArtifacts: [invalid], error: `ARTIFACT_INVALID: ${item.error}` };
    }
    if (item.skip) continue;
    parsed.push(item.declaration);
  }

  const seen = new Set();
  for (const declaration of parsed) {
    if (seen.has(declaration.kind)) {
      const invalid = { kind: declaration.kind, state: 'NOT_REUSABLE', reason: 'duplicate artifact declaration' };
      return { ...result, ok: false, invalidArtifacts: [invalid], error: `ARTIFACT_INVALID: duplicate artifact declaration for ${declaration.kind}` };
    }
    seen.add(declaration.kind);
  }

  let lexicalRoot = null;
  let realRoot = null;
  if (workspaceDir) {
    lexicalRoot = path.resolve(workspaceDir);
    try {
      if (!fs.statSync(lexicalRoot).isDirectory()) {
        return { ...result, ok: false, error: `ARTIFACT_INVALID: workspace is not a directory: ${workspaceDir}` };
      }
      realRoot = fs.realpathSync(lexicalRoot);
    } catch {
      return { ...result, ok: false, error: `ARTIFACT_INVALID: workspace not found: ${workspaceDir}` };
    }
  }

  for (const declaration of parsed) {
    const { kind, status, recordedHash } = declaration;
    const relPath = `docs/${kind}.md`;
    if (status !== 'COMPLETED') {
      result.artifacts.push({ kind, status, path: relPath, state: 'NOT_REUSABLE', reason: `status ${status}` });
      result.diagnostics.push(`${kind}: ${status} is not reusable context`);
      continue;
    }
    if (!workspaceDir) {
      const unverified = { kind, status, path: relPath, recordedHash, state: 'UNVERIFIED', reason: 'workspace not supplied; hash cannot be independently verified' };
      result.artifacts.push(unverified);
      result.unverifiedArtifacts.push(unverified);
      result.diagnostics.push(`${kind}: UNVERIFIED because --workspace was not supplied`);
      continue;
    }
    const fullPath = path.resolve(lexicalRoot, relPath);
    if (!isWithinRoot(lexicalRoot, fullPath)) {
      const invalid = { kind, status, path: relPath, recordedHash, state: 'OUTSIDE_WORKSPACE', reason: 'lexical path escapes the workspace' };
      return { ...result, ok: false, invalidArtifacts: [invalid], error: `ARTIFACT_INVALID: ${kind} resolves outside the workspace` };
    }
    let realFile = null;
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) {
        const invalid = { kind, status, path: relPath, recordedHash, state: 'INVALID_PATH', reason: 'artifact path is not a regular file' };
        return { ...result, ok: false, invalidArtifacts: [invalid], error: `ARTIFACT_INVALID: ${relPath} is not a regular file` };
      }
      realFile = fs.realpathSync(fullPath);
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        const stale = { kind, status, path: relPath, recordedHash, state: 'MISSING', reason: 'missing on disk' };
        result.artifacts.push(stale);
        result.stale.push(stale);
        continue;
      }
      const invalid = { kind, status, path: relPath, recordedHash, state: 'INVALID_PATH', reason: `cannot resolve artifact path: ${error && error.code ? error.code : 'UNKNOWN'}` };
      return { ...result, ok: false, invalidArtifacts: [invalid], error: `ARTIFACT_INVALID: cannot resolve ${relPath}` };
    }
    if (!isWithinRoot(realRoot, realFile)) {
      const invalid = { kind, status, path: relPath, recordedHash, state: 'SYMLINK_ESCAPE', reason: 'canonical path escapes the workspace' };
      return { ...result, ok: false, invalidArtifacts: [invalid], error: `ARTIFACT_INVALID: ${relPath} resolves outside the workspace through a symlink` };
    }
    let actualHash;
    try {
      actualHash = artifactFileHash(fs.readFileSync(realFile, 'utf8'));
    } catch {
      const stale = { kind, status, path: relPath, recordedHash, state: 'MISSING', reason: 'unreadable on disk' };
      result.artifacts.push(stale);
      result.stale.push(stale);
      continue;
    }
    if (!actualHash.startsWith(recordedHash)) {
      const stale = { kind, status, path: relPath, recordedHash, actualHash, state: 'STALE', reason: 'sha256 mismatch' };
      result.artifacts.push(stale);
      result.stale.push(stale);
      continue;
    }
    const verified = { kind, status, path: relPath, recordedHash, actualHash, sha256: recordedHash, state: 'VERIFIED' };
    result.artifacts.push(verified);
    result.reused.push({ kind, path: relPath, sha256: recordedHash, state: 'VERIFIED' });
  }
  return result;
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

function stableKey(value) {
  return JSON.stringify(value);
}

// Plain code-unit order on purpose: the first localeCompare in a process loads the ICU
// collator, which cost more than the rest of a warm cache lookup.
function sortByStableKey(items) {
  return items.map((item) => ({ key: stableKey(item), item }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((entry) => entry.item);
}

function cacheInputState({ role, contractText, contractPath, objective, paths, refs, focus, tasks, mode, compact, effectiveBudget, reuseInfo }) {
  const artifactState = {
    reused: sortByStableKey([...(reuseInfo.reused || [])].map(({ kind, path: artifactPath, sha256 }) => ({ kind, path: artifactPath, sha256 }))),
    stale: sortByStableKey([...(reuseInfo.stale || [])].map(({ kind, path: artifactPath, recordedHash, actualHash, reason }) => ({ kind, path: artifactPath, recordedHash: recordedHash || null, actualHash: actualHash || null, reason }))),
    unverified: sortByStableKey([...(reuseInfo.unverifiedArtifacts || [])].map(({ kind, path: artifactPath, recordedHash }) => ({ kind, path: artifactPath, recordedHash: recordedHash || null }))),
    artifacts: sortByStableKey([...(reuseInfo.artifacts || [])].map(({ kind, status, state, recordedHash, actualHash }) => ({ kind, status, state, recordedHash: recordedHash || null, actualHash: actualHash || null }))),
  };
  return {
    role,
    contractText: lf(contractText || ''),
    contractPath: String(contractPath || ''),
    objective: String(objective || ''),
    paths: [...paths],
    refs: [...refs],
    focus: [...focus],
    tasks: [...tasks],
    mode: String(mode || ''),
    compact,
    effectiveBudget,
    artifacts: artifactState,
  };
}

function cacheInputDigest(inputs) {
  return `sha256:${sha256Hex(JSON.stringify(inputs))}`;
}

// Covers every stored field, not only the markdown. It detects corruption and stray edits;
// it is not a signature, so anyone who can write the cache can also recompute it.
function entryDigestOf(entry) {
  return `sha256:${sha256Hex(JSON.stringify(entry))}`;
}

function readCacheEntry(cacheFile, expected) {
  let raw;
  try {
    raw = fs.readFileSync(cacheFile, 'utf8');
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
      return { hit: false, reason: 'CACHE_NOT_FOUND' };
    return { hit: false, reason: 'CACHE_READ_ERROR' };
  }
  let cached;
  try {
    cached = JSON.parse(raw);
  } catch {
    return { hit: false, reason: 'INVALID_JSON' };
  }
  if (!cached || typeof cached !== 'object' || Array.isArray(cached)) return { hit: false, reason: 'INVALID_JSON' };
  if (cached.cacheSchemaVersion !== CACHE_SCHEMA_VERSION) return { hit: false, reason: 'SCHEMA_MISMATCH' };
  if (cached.generatorVersion !== GENERATOR_VERSION || cached.generatorDigest !== `sha256:${generatorDigestValue()}`) {
    return { hit: false, reason: 'GENERATOR_MISMATCH' };
  }
  if (cached.inputDigest !== expected.inputDigest || cached.role !== expected.role) return { hit: false, reason: 'INPUT_MISMATCH' };
  if (cached.ok !== true || typeof cached.markdown !== 'string' || !Number.isInteger(cached.bytes) || !Array.isArray(cached.sections)
    || !Array.isArray(cached.focus) || !cached.adaptive || typeof cached.adaptive !== 'object') {
    return { hit: false, reason: 'INVALID_JSON' };
  }
  const digest = sha256Hex(cached.markdown);
  if (cached.markdownDigest !== `sha256:${digest}` || cached.sha256 !== digest.slice(0, 12) || cached.bytes !== Buffer.byteLength(cached.markdown, 'utf8')) {
    return { hit: false, reason: 'MARKDOWN_HASH_MISMATCH' };
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!same(cached.adaptive.reusedArtifacts || [], expected.reuseInfo.reused || [])
    || !same(cached.adaptive.staleArtifacts || [], expected.reuseInfo.stale || [])
    || !same(cached.adaptive.unverifiedArtifacts || [], expected.reuseInfo.unverifiedArtifacts || [])) {
    return { hit: false, reason: 'ARTIFACT_STALE' };
  }
  const { entryDigest, ...entry } = cached;
  if (entryDigest !== entryDigestOf(entry)) return { hit: false, reason: 'ENTRY_HASH_MISMATCH' };
  return { hit: true, entry };
}

function writeCacheEntryAtomic(cacheFile, entry) {
  const tempFile = path.join(path.dirname(cacheFile), `.${path.basename(cacheFile)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(tempFile, JSON.stringify(entry), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tempFile, cacheFile);
    return 'WRITTEN';
  } catch {
    try { fs.unlinkSync(tempFile); } catch { /* temp cleanup is best-effort */ }
    return 'FAILED';
  }
}

function buildContextPackImpl({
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
}, phases) {
  const resolvedRole = normalizeRole(role);
  if (!resolvedRole) {
    return { ok: false, code: 'UNKNOWN_ROLE', error: `Unknown role "${role || ''}". Use ${ROLES.join(', ')}.` };
  }
  role = resolvedRole;
  if (mode !== '' && mode !== undefined && mode !== null) {
    const normArgMode = String(mode).trim().toLowerCase();
    if (!VALID_MODES.has(normArgMode)) {
      return { ok: false, code: 'INVALID_MODE', error: `Invalid mode "${mode}". Use lean, standard, or full.` };
    }
  }
  const dedupedPaths = listOption(paths);
  const dedupedRefs = listOption(refs);
  const requestedTasks = [...new Set(listOption(tasks).map((id) => id.toUpperCase()))];
  const effectiveBudget = maxBytes > 0 ? maxBytes : (DEFAULT_ROLE_MAX_BYTES[role] || 24000);

  const sectionsResult = profilePhase('contractParsingMs', () => splitContract(contractText));
  const sections = sectionsResult.result;
  phases.contractParsingMs = sectionsResult.ms;
  if (sections.size < 15) {
    return { ok: false, code: 'CONTRACT_INVALID', error: `Contract must have 15 numbered sections; found ${sections.size}.` };
  }
  const wanted = ROLE_SECTIONS[role];
  const missing = wanted.filter((number) => !sections.has(number));
  if (missing.length > 0) {
    return { ok: false, code: 'CONTRACT_INVALID', error: `Contract is missing section(s) ${missing.join(', ')} required for role ${role}.` };
  }

  const stateResult = profilePhase('stateSummaryMs', () => stateSummary(contractText));
  const state = stateResult.result;
  phases.stateSummaryMs = stateResult.ms;
  const rawContractMode = state.Mode ? state.Mode.split(/[\s|]+/)[0].trim().toLowerCase() : '';
  if (!mode && rawContractMode && !VALID_MODES.has(rawContractMode)) {
    return { ok: false, code: 'INVALID_MODE', error: `Invalid contract Mode "${state.Mode}". Use lean, standard, or full.` };
  }
  const effectiveMode = String(mode || rawContractMode || 'standard').trim().toLowerCase();
  const useCompact = compact === true ? true : (compact === false ? false : effectiveMode === 'lean');

  const criteriaText = [
    sections.has(13) ? sections.get(13).body : '',
    sections.has(10) ? sections.get(10).body : '',
  ].join('\n');
  const criteriaResult = profilePhase('acDefinitionsMs', () => acDefinitions(criteriaText));
  const criteria = criteriaResult.result;
  phases.acDefinitionsMs = criteriaResult.ms;
  const focusIds = [...new Set(listOption(focus).map((id) => id.toUpperCase()))];
  const missingFocus = focusIds.filter((id) => !criteria.has(id));
  if (missingFocus.length > 0) {
    return { ok: false, code: 'AC_NOT_FOUND', error: `Focus acceptance criteria not found in contract sections 10 and 13: ${missingFocus.join(', ')}` };
  }

  // Fail-closed artifact verification happens before any cache lookup, so an invalid
  // artifact declaration can never reuse a previous pack.
  const reuseInfoResult = profilePhase('artifactValidationMs', () => extractReusableArtifacts(contractText, workspaceDir));
  const reuseInfo = reuseInfoResult.result;
  phases.artifactValidationMs = reuseInfoResult.ms;
  if (!reuseInfo.ok) return { ok: false, code: 'ARTIFACT_INVALID', error: reuseInfo.error };

  // Validate the task graph whenever section 12 contains task rows/header, even
  // without --task (compact backend/frontend filtering also depends on it).
  const section12 = sections.get(12);
  let parsedGraph = null;
  if (section12) {
    const graphResult = profilePhase('taskGraphValidationMs', () => parseTaskGraphSection(section12.body));
    parsedGraph = graphResult.result;
    phases.taskGraphValidationMs = graphResult.ms;
    if (!parsedGraph.ok) return { ok: false, code: 'TASK_GRAPH_INVALID', error: parsedGraph.error };
  } else if (requestedTasks.length > 0) {
    return { ok: false, code: 'TASK_GRAPH_INVALID', error: 'TASK_GRAPH_INVALID: --task requested but contract section 12 is missing. No context filtering was applied.' };
  }

  let taskFilterResult = null;
  const wantsTaskGraphFilter = Boolean(section12) && (requestedTasks.length > 0 || (useCompact && (role === 'backend' || role === 'frontend')));
  if (wantsTaskGraphFilter) {
    const filterResult = profilePhase('taskGraphFilterMs', () => filterTaskGraphForRole(section12.body, role, requestedTasks, parsedGraph));
    taskFilterResult = filterResult.result;
    phases.taskGraphFilterMs = filterResult.ms;
    if (!taskFilterResult.ok) return { ok: false, code: 'TASK_GRAPH_INVALID', error: taskFilterResult.error };
  }
  const effectivePaths = dedupedPaths.length > 0
    ? dedupedPaths
    : (taskFilterResult && taskFilterResult.taskPaths.length > 0 ? taskFilterResult.taskPaths : []);
  const adaptiveAcIds = [...new Set([
    ...focusIds,
    ...(taskFilterResult ? taskFilterResult.taskAcs : []),
  ])];

  const cacheEnabled = Boolean(cacheDir);
  let inputDigest = '';
  let cacheFile = '';
  let cacheMissReason = null;
  if (cacheEnabled) {
    const cacheInputResult = profilePhase('cacheInputMs', () => {
      const inputs = cacheInputState({
        role,
        contractText,
        contractPath,
        objective,
        paths: dedupedPaths,
        refs: dedupedRefs,
        focus: focusIds,
        tasks: requestedTasks,
        mode: effectiveMode,
        compact: useCompact,
        effectiveBudget,
        reuseInfo,
      });
      return cacheInputDigest(inputs);
    });
    inputDigest = cacheInputResult.result;
    phases.cacheInputMs = cacheInputResult.ms;
    cacheFile = path.join(path.resolve(cacheDir), `cp-${role}-${inputDigest.replace(/^sha256:/, '').slice(0, 16)}.json`);
    if (reuseInfo.stale.length > 0) {
      cacheMissReason = 'ARTIFACT_STALE';
    } else {
      const cacheReadResult = profilePhase('cacheLookupMs', () => readCacheEntry(cacheFile, { inputDigest, role, reuseInfo }));
      const cacheRead = cacheReadResult.result;
      phases.cacheLookupMs = cacheReadResult.ms;
      if (cacheRead.hit) {
        const hitEntry = {
          ...cacheRead.entry,
          cacheEnabled: true,
          cacheHit: true,
          cacheMissReason: null,
          cacheSchemaVersion: CACHE_SCHEMA_VERSION,
          generatorVersion: GENERATOR_VERSION,
          generatorDigest: `sha256:${generatorDigestValue()}`,
          inputDigest,
          markdownDigest: cacheRead.entry.markdownDigest,
          cacheWriteStatus: 'HIT',
        };
        return hitEntry;
      }
      cacheMissReason = cacheRead.reason;
    }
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
    } else if (number === 12 && wantsTaskGraphFilter) {
      if (!taskFilterResult) return { ok: false, code: 'TASK_GRAPH_INVALID', error: 'TASK_GRAPH_INVALID: task graph filtering unavailable.' };
      output.push(useCompact ? compactWhitespace(taskFilterResult.text) : taskFilterResult.text);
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
  const markdownResult = profilePhase('markdownRenderMs', () => output.join('\n'));
  const markdown = markdownResult.result;
  phases.markdownRenderMs = markdownResult.ms;
  const bytes = Buffer.byteLength(markdown, 'utf8');
  const rawBodyBytes = Buffer.byteLength(rawOutput.join('\n'), 'utf8');
  const compactBodyStart = output.indexOf('## Contract context') + 1;
  const compactBodyEnd = output.indexOf('## Acceptance criteria traceability');
  const compactBodyBytes = Buffer.byteLength(output.slice(compactBodyStart, compactBodyEnd).join('\n'), 'utf8');
  const bytesSaved = Math.max(0, rawBodyBytes - compactBodyBytes);
  const hashResult = profilePhase('markdownHashMs', () => sha256Hex(markdown));
  const markdownHash = hashResult.result;
  phases.markdownHashMs = hashResult.ms;
  const sha256 = markdownHash.slice(0, 12);
  const markdownDigest = `sha256:${markdownHash}`;
  const budgetExceeded = effectiveBudget > 0 ? bytes > effectiveBudget : false;
  const artifactStatus = reuseInfo.stale.length > 0 ? 'STALE'
    : reuseInfo.unverifiedArtifacts.length > 0 ? 'UNVERIFIED'
      : reuseInfo.artifacts.some((artifact) => artifact.state === 'NOT_REUSABLE') ? 'NOT_REUSABLE'
        : reuseInfo.reused.length > 0 ? 'VERIFIED' : 'NONE';
  const artifactFields = {
    artifacts: reuseInfo.artifacts,
    invalidArtifacts: reuseInfo.invalidArtifacts,
    unverifiedArtifacts: reuseInfo.unverifiedArtifacts,
    artifactDiagnostics: reuseInfo.diagnostics,
    artifactStatus,
  };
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
    cacheEnabled,
    cacheHit: false,
    cacheMissReason: cacheEnabled ? (cacheMissReason || 'CACHE_NOT_FOUND') : null,
    cacheSchemaVersion: CACHE_SCHEMA_VERSION,
    generatorVersion: GENERATOR_VERSION,
    generatorDigest: cacheEnabled ? `sha256:${generatorDigestValue()}` : null,
    inputDigest,
    markdownDigest,
    cacheWriteStatus: cacheEnabled ? 'PENDING' : 'DISABLED',
    sha256,
    role,
    sections: wanted,
    focus: focusIds,
    ...artifactFields,
    adaptive: {
      tasks: taskFilterResult ? taskFilterResult.selectedTasks : [],
      dependencyTasks: taskFilterResult ? taskFilterResult.dependencyTasks : [],
      acIds: adaptiveAcIds,
      omittedAcCount,
      reusedArtifacts: reuseInfo.reused,
      staleArtifacts: reuseInfo.stale,
      ...artifactFields,
    },
  };
  if (cacheFile) {
    if (reuseInfo.stale.length > 0) {
      result.cacheWriteStatus = 'SKIPPED_ARTIFACT_STALE';
    } else {
      const entry = {
        ...result,
        cacheHit: false,
        cacheSchemaVersion: CACHE_SCHEMA_VERSION,
        generatorVersion: GENERATOR_VERSION,
        generatorDigest: `sha256:${generatorDigestValue()}`,
        inputDigest,
        markdownDigest,
        createdAt: new Date().toISOString(),
        cacheWriteStatus: 'WRITTEN',
      };
      const writeResult = profilePhase('cacheWriteMs', () => writeCacheEntryAtomic(cacheFile, { ...entry, entryDigest: entryDigestOf(entry) }));
      const writeStatus = writeResult.result;
      phases.cacheWriteMs = writeResult.ms;
      result.cacheWriteStatus = writeStatus;
    }
  }
  return result;
}

// Disabled profiling is a plain call: no timer, no extra object work.
function buildContextPack(args) {
  if (!PROFILE_ENABLED) return buildContextPackImpl(args, {});
  const phases = {};
  const start = performance.now();
  let result;
  try {
    result = buildContextPackImpl(args, phases);
  } catch (error) {
    emitProfile(null, phases, performance.now() - start);
    throw error;
  }
  emitProfile(result, phases, performance.now() - start);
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
    out: '',
    outDir: '',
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
    else if (token === '--out' && value) { options.out = value; index += 1; }
    else if (token === '--out-dir' && value) { options.outDir = value; index += 1; }
    else if (token === '--json') { options.json = true; }
    else if (token === '-h' || token === '--help') { options.help = true; }
    else { options.unknown = token; break; }
  }
  return options;
}

// Create-only: a pack never replaces anything, so a mistyped --out cannot hit the contract,
// source or another document, and a file one agent is reading is never rewritten under it.
// A destination inside the workspace is refused for the same reason the QA fingerprint is.
function writePackFile({ out, outDir, role, markdown, workspaceDir }) {
  const target = out ? path.resolve(out) : path.resolve(outDir);
  if (workspaceDir && safeOut.isSameOrInside(safeOut.realOrResolved(workspaceDir), safeOut.nearestExisting(target))) {
    return { ok: false, error: `Refusing ${target}: it is inside the workspace.` };
  }
  return out
    ? safeOut.createFile(target, markdown)
    : safeOut.createUniqueFile(target, 'context-pack', role, '.md', markdown);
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
  if (options.out && options.outDir) {
    console.error('Use either --out <file> or --out-dir <dir>, not both.');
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
  if (options.out || options.outDir) {
    const written = writePackFile({ out: options.out, outDir: options.outDir, role: result.role, markdown: result.markdown, workspaceDir: options.workspaceDir });
    if (!written.ok) {
      console.error(written.error);
      return 1;
    }
    const { role, budgetStatus, artifactStatus } = result;
    // bytes and sha256 describe the file as written and read back, not the in-memory pack.
    console.log(JSON.stringify({ ok: true, role, out: written.file, bytes: written.bytes, sha256: written.sha256.slice(0, 12), budgetStatus, artifactStatus, markdownDigest: `sha256:${written.sha256}` }));
  } else if (options.json) {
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
  CACHE_SCHEMA_VERSION,
  GENERATOR_VERSION,
  get GENERATOR_DIGEST() { return generatorDigestValue(); },
  VALID_ARTIFACT_KINDS,
  normalizeRole,
  splitContract,
  buildContextPack,
  buildDailyBrief,
  extractAgentProfile,
  extractReusableArtifacts,
  parseTaskGraphSection,
  sha256Hex,
  cacheInputDigest,
};

if (require.main === module) process.exit(main(process.argv.slice(2)));
