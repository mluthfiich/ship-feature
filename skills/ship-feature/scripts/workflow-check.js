#!/usr/bin/env node
// Deterministic workflow state, specialist output, approval-revision, and
// resume validator for /ship-feature. Zero dependencies (Node >= 18).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const VALID_PHASES = new Set([
  'PHASE_1', 'AWAITING_APPROVAL', 'PHASE_2', 'PHASE_3', 'PHASE_4', 'DONE', 'BLOCKED',
]);
const VALID_STATUSES = new Set([
  'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'NOT_APPLICABLE', 'FAILED', 'INTERRUPTED',
]);
const VALID_MODES = new Set(['lean', 'standard', 'full']);
const CANONICAL_AGENTS = [
  'pm-architect',
  'researcher',
  'ui-ux-designer',
  'seo-specialist',
  'backend-engineer',
  'frontend-engineer',
  'spec-compliance-reviewer',
  'quality-unslop-reviewer',
  'qa-engineer',
];
const ALL_AGENT_IDS = new Set(CANONICAL_AGENTS);
const MANDATORY_AGENTS = ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];
const OPTIONAL_ROUTING_AGENTS = ['researcher', 'ui-ux-designer', 'seo-specialist', 'backend-engineer', 'frontend-engineer'];
const ROUTING_AGENTS = new Set([...MANDATORY_AGENTS, ...OPTIONAL_ROUTING_AGENTS]);
const ROUTING_DECISIONS = new Set(['REQUIRED', 'NOT_APPLICABLE']);
const TASK_CATEGORIES = new Set([
  'ANALYSIS', 'DEBUG', 'BUGFIX', 'IMPLEMENTATION', 'REFACTOR', 'REVIEW', 'TESTING',
  'DOCUMENTATION', 'RESEARCH', 'UI_UX', 'SEO', 'DATABASE', 'PERFORMANCE', 'SECURITY', 'FEATURE',
]);
const VALID_PROFILES = new Set(['QUICK', 'COORDINATED', 'FULL']);
const VALID_RISK_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

// Structured clarification replies (bound to the unresolved operation by resumeAfterClarification).
const DOC_ONLY_REPLY_RE = /^(?:(?:only\s+|just\s+|hanya\s+|cukup\s+)?(?:doc|docs|documentation|readme|dokumentasi)(?:\s+only|\s+saja)?|(?:just\s+|only\s+|hanya\s+|cukup\s+)?(?:document|dokumentasikan)(?:\s+(?:it|only|saja|existing|the\s+existing(?:\s+one)?))?)[!.?]*$/i;
const BOTH_OR_IMPL_REPLY_RE = /^(?:both|keduanya|dua-duanya|(?:doc(?:s)?|dokumentasi)\s*(?:\+|and|dan|&)\s*(?:code|kode|impl(?:ement(?:ation|asi)?)?)|(?:code|kode|impl(?:ement(?:ation|asi)?))\s*(?:\+|and|dan|&)\s*(?:doc(?:s)?|dokumentasi)|(?:implement(?:asikan)?|code)\s+(?:and\s+document|dan\s+dokumentasikan|as\s+well|juga|too)|(?:also\s+)?implement(?:asikan)?(?:\s+(?:it|them|as\s+well|juga|too))?)[!.?]*$/i;
const READ_ONLY_REPLY_RE = /^(?:(?:only\s+|just\s+|cukup\s+|hanya\s+)?(?:read[- ]?only|inspect|explain|analyze|analysis|check|analisis|jelaskan|periksa)(?:\s+(?:it|only|saja))?)[!.?]*$/i;
const SKIP_REPLY_RE = /^(?:skip(?:\s+it)?|ignore(?:\s+it)?|drop(?:\s+it)?|omit(?:\s+it)?|cancel(?:\s+that)?|tidak\s+perlu|abaikan(?:\s+saja)?|lewati(?:\s+saja)?)[!.?]*$/i;

const WAIT_REPLIES = new Set([
  'wait', 'pause', 'hold on', 'not now', 'later', 'maybe later', 'come back later', 'resume later',
  'defer', 'defer this', 'nanti', 'nanti saja', 'nanti dulu', 'tunda', 'tunda dulu', 'tunggu dulu',
  'jangan dulu', 'jangan sekarang', 'belum sekarang', 'lanjut nanti', 'saya lanjut nanti',
]);
const RESUME_REPLIES = new Set([
  'resume', 'continue', 'continue now', 'proceed', 'lanjut', 'lanjutkan', 'teruskan', 'mulai lagi',
]);
const STILL_AMBIGUOUS_REPLIES = new Set([
  'yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'ya', 'iya', 'oke', 'either', 'maybe', 'terserah',
  'bebas', 'not sure', 'belum yakin',
]);

/**
 * Canonical classifier for a reply to a clarification question. Each reply gets exactly one class:
 * WAIT (pure defer), RESUME (pure reopen), STILL_AMBIGUOUS (bare confirmation), EXPLICIT_CLARIFICATION
 * (real scope/intent), or UNRECOGNIZED. Pure replies use exact match after trimming, case-folding,
 * whitespace collapsing and stripping terminal punctuation; "wait, but explain X" is never a pure WAIT.
 */
function classifyClarificationReply(reply) {
  if (typeof reply !== 'string') return 'UNRECOGNIZED';
  const raw = reply.trim().replace(/\s+/g, ' ');
  const normalized = raw.toLowerCase().replace(/[!.?]+$/, '').trim();
  if (!normalized) return 'UNRECOGNIZED';
  if (WAIT_REPLIES.has(normalized)) return 'WAIT';
  if (RESUME_REPLIES.has(normalized)) return 'RESUME';
  if (STILL_AMBIGUOUS_REPLIES.has(normalized) || /^both\?$/i.test(raw)) return 'STILL_AMBIGUOUS';
  if ([DOC_ONLY_REPLY_RE, BOTH_OR_IMPL_REPLY_RE, READ_ONLY_REPLY_RE, SKIP_REPLY_RE].some((re) => re.test(raw))) {
    return 'EXPLICIT_CLARIFICATION';
  }
  return classifyIntent(raw).requiresClarification ? 'UNRECOGNIZED' : 'EXPLICIT_CLARIFICATION';
}

const RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
const PROFILE_ORDER = { QUICK: 0, COORDINATED: 1, FULL: 2 };
const INVOCATION_USAGE = [
  'Usage: /ship-feature [--mode lean|standard|full] [--agent <id> | --agents a,b,c] [feature-prompt] [@path-to-prd.md]',
  'Default mode: standard; default selection: automatic. A PRD is optional; a feature prompt and a PRD may be used together.',
  '--mode changes execution depth. --agent/--agents select expertise manually; risk-required safeguards still apply.',
  'Agent ids: pm-architect, researcher, ui-ux-designer, seo-specialist, backend-engineer, frontend-engineer, spec-compliance-reviewer, quality-unslop-reviewer, qa-engineer.',
  'Examples:',
  '  /ship-feature Implement authentication.',
  '  /ship-feature --mode lean Fix the validation bug.',
  '  /ship-feature --agent backend-engineer Fix the rounding bug.',
  '  /ship-feature --agents backend-engineer,frontend-engineer Add a usage dashboard.',
  '  /ship-feature --mode full Implement payments using @docs/prd/payment.md',
].join('\n');
const REQUIRED_HEADINGS = {
  'research-report': [
    'Research objective and scope',
    'Questions requiring investigation',
    'Repository findings (file paths)',
    'External findings and source references',
    'Technical alternatives',
    'Comparison criteria and trade-offs',
    'Security and compatibility considerations',
    'Recommendations and rationale',
    'Risks and unresolved questions',
    'Confidence level and evidence limitations',
    'Implications for architecture and implementation',
    'Research acceptance criteria',
  ],
  'ui-ux-spec': [
    'Design objective and user outcomes',
    'User roles and user journeys',
    'Affected screens and routes',
    'Information architecture',
    'Text wireframes and layout hierarchy',
    'Existing components and design tokens to reuse',
    'Interaction and state transitions',
    'Loading, empty, error, success, and disabled states',
    'Responsive behavior',
    'Accessibility requirements',
    'UI microcopy',
    'UI acceptance criteria (AC-UX-n)',
    'Frontend implementation handoff',
    'Open questions and unresolved decisions',
  ],
  'seo-spec': [
    'SEO applicability and scope',
    'Website and page context',
    'Target audience and search intent',
    'Affected routes and pages',
    'Crawlability and indexability requirements',
    'Metadata and canonical requirements',
    'Sitemap, robots, and redirect requirements',
    'Structured data requirements',
    'Content and internal-linking requirements',
    'Rendering and JavaScript SEO considerations',
    'Performance and mobile requirements',
    'Measurement and validation strategy',
    'SEO acceptance criteria (AC-SEO-n)',
    'Risks, privacy considerations, and open questions',
  ],
  'task-contract': [
    'Feature summary and goals',
    'In-scope / out-of-scope',
    'Existing architecture findings and conventions',
    'Assumptions and decisions',
    'Edge cases and failure scenarios',
    'DB schema, constraints, indexes, migration and rollback',
    'API contract',
    'Backend ownership and allowed paths',
    'Frontend ownership and allowed paths',
    'UI/UX and SEO requirements',
    'Shared files and one owner per file',
    'Atomic tasks, dependencies, completion checks',
    'Acceptance criteria mapped to requirements',
    'Test strategy and commands',
    'Risks, open questions, and Workflow State',
  ],
};
const SOURCE_TYPE_WORDS = /\b(official|vendor|documentation|docs|standard|specification|spec|release notes|changelog|whitepaper|paper|report|survey|blog|article|forum|community|repository|source code|rfc|api reference|guide|manual)\b/i;
const DATE_TEXT = /\b(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+(?:19|20)\d{2}\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(?:19|20)\d{2}\b/i;
const DATE_DISCLOSURE = /\b(?:undated|no date|date (?:not available|unavailable|unknown)|publication date not|tanggal tidak tersedia|tanpa tanggal)\b/i;

function lf(s) {
  return String(s || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function stripQuotes(token) {
  if (token.length >= 2) {
    const first = token[0];
    const last = token[token.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return token.slice(1, -1);
  }
  return token;
}

function invocationError(error) {
  return {
    ok: false,
    mode: null,
    modeSource: null,
    featurePrompt: null,
    prdPath: null,
    selectionMode: null,
    selectedAgents: [],
    selectionSource: null,
    error,
    usage: INVOCATION_USAGE,
  };
}

function validateModeValue(value) {
  const mode = String(value || '').toLowerCase();
  if (!VALID_MODES.has(mode)) {
    return invocationError(`Invalid --mode "${value || ''}". Use lean, standard, or full.`);
  }
  return { ok: true, mode, modeSource: 'explicit' };
}

function canonicalizeAgentSelection(rawValue, { source, allowList }) {
  const raw = String(rawValue || '').trim();
  if (!raw) return invocationError(`Missing agent id for ${source}.`);
  const parts = allowList ? raw.split(',') : [raw];
  if (allowList && parts.some((part) => part.trim() === '')) {
    return invocationError(`Empty agent id in ${source} "${raw}". Use comma-separated canonical agent ids.`);
  }
  const normalized = [];
  const seen = new Set();
  for (const part of parts) {
    const id = part.trim().toLowerCase();
    if (!id) return invocationError(`Empty agent id in ${source}.`);
    if (!ALL_AGENT_IDS.has(id)) {
      return invocationError(`Unknown agent id "${part.trim()}" in ${source}. Valid ids: ${CANONICAL_AGENTS.join(', ')}.`);
    }
    if (seen.has(id)) return invocationError(`Duplicate agent id "${id}" in ${source}.`);
    seen.add(id);
    normalized.push(id);
  }
  const ordered = CANONICAL_AGENTS.filter((id) => seen.has(id));
  return { ok: true, selectedAgents: ordered };
}

function tokenizeInvocation(raw) {
  return String(raw || '').match(/(?:@|--mode=|--agents=|--agent=)(?:"[^"]*"|'[^']*')|"[^"]*"|'[^']*'|\S+/g) || [];
}

// Parse the raw /ship-feature arguments once, deterministically. The mode flag
// never becomes part of the feature requirement, the PRD stays optional, and a
// legacy invocation with no flag selects standard mode and automatic agent
// selection. --agent/--agents select expertise manually; safeguards still apply.
function parseInvocation(rawArguments) {
  let tokens;
  if (Array.isArray(rawArguments)) {
    const cleaned = rawArguments[0] === '--' ? rawArguments.slice(1) : rawArguments.slice();
    tokens = cleaned.length === 1 && /\s/.test(cleaned[0]) && /(?:^|\s)(?:--mode\b|--agent\b|--agents\b|@)/.test(cleaned[0])
      ? tokenizeInvocation(cleaned[0])
      : cleaned;
  } else {
    tokens = tokenizeInvocation(rawArguments);
    if (tokens[0] === '--') tokens = tokens.slice(1);
  }
  let mode = 'standard';
  let modeSource = 'default';
  let prdPath = null;
  let selectionSource = 'default';
  let selectedAgents = [];
  let selectionSet = false;
  const featureTokens = [];

  const applySelection = (checked, source) => {
    selectionSet = true;
    selectionSource = source;
    selectedAgents = checked.selectedAgents;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '--mode') {
      if (modeSource === 'explicit') return invocationError('Multiple --mode options; choose one.');
      const value = tokens[index + 1];
      if (!value || value === '--' || value.startsWith('--') || value.startsWith('@')) {
        return invocationError('Missing value for --mode. Use lean, standard, or full.');
      }
      index += 1;
      const checked = validateModeValue(stripQuotes(value));
      if (!checked.ok) return checked;
      mode = checked.mode;
      modeSource = 'explicit';
      continue;
    }
    if (token.startsWith('--mode=')) {
      if (modeSource === 'explicit') return invocationError('Multiple --mode options; choose one.');
      const checked = validateModeValue(stripQuotes(token.slice('--mode='.length)));
      if (!checked.ok) return checked;
      mode = checked.mode;
      modeSource = 'explicit';
      continue;
    }
    if (token === '--agent' || token === '--agents') {
      if (selectionSet) return invocationError('Conflicting agent selection options; use only one --agent or --agents.');
      const value = tokens[index + 1];
      if (!value || value === '--' || value.startsWith('--') || value.startsWith('@')) {
        return invocationError(`Missing value for ${token}. Use canonical agent ids.`);
      }
      index += 1;
      const checked = canonicalizeAgentSelection(stripQuotes(value), { source: token, allowList: token === '--agents' });
      if (!checked.ok) return checked;
      applySelection(checked, token);
      continue;
    }
    if (token.startsWith('--agent=') || token.startsWith('--agents=')) {
      if (selectionSet) return invocationError('Conflicting agent selection options; use only one --agent or --agents.');
      const flag = token.startsWith('--agent=') ? '--agent' : '--agents';
      const checked = canonicalizeAgentSelection(stripQuotes(token.slice(token.indexOf('=') + 1)), { source: flag, allowList: flag === '--agents' });
      if (!checked.ok) return checked;
      applySelection(checked, flag);
      continue;
    }
    if (token.startsWith('--mode')) return invocationError(`Unknown mode option "${token}". Use --mode lean|standard|full.`);
    if (token.startsWith('--agent')) return invocationError(`Unknown agent option "${token}". Use --agent <id> or --agents <id,id>.`);
    if (token.startsWith('--') && token !== '--') return invocationError(`Unknown option "${token}".`);
    const bare = stripQuotes(token);
    if (bare.startsWith('@') && bare.length > 1) {
      const candidate = stripQuotes(bare.slice(1)).trim();
      if (!candidate) return invocationError('Missing PRD path after "@".');
      if (prdPath) return invocationError('Only one PRD path is supported.');
      prdPath = candidate;
      continue;
    }
    featureTokens.push(stripQuotes(token));
  }

  const featurePrompt = featureTokens.join(' ').trim();
  if (!featurePrompt && !prdPath) return invocationError('Missing feature description or PRD path.');
  return {
    ok: true,
    mode,
    modeSource,
    featurePrompt,
    prdPath,
    selectionMode: selectionSet ? 'manual' : 'auto',
    selectedAgents,
    selectionSource,
    usage: INVOCATION_USAGE,
  };
}

// Compute a deterministic revision token over the contract body (sections 1-14,
// excluding the mutable Workflow State block so status updates do not self-invalidate).
function computeContractRevision(contractMarkdown) {
  const src = lf(contractMarkdown);
  const cut = src.search(/^(?:###\s+Workflow State|##\s+15\.\s+Workflow State)\b/im);
  const stableBody = (cut === -1 ? src : src.slice(0, cut)).trim();
  const digest = crypto.createHash('sha256').update(stableBody, 'utf8').digest('hex').slice(0, 12);
  return `rev-${digest}`;
}

function sha256Short(text) {
  return crypto.createHash('sha256').update(lf(text).trim(), 'utf8').digest('hex').slice(0, 12);
}

// A section is a real heading: a markdown heading or a fully bolded heading.
// A plain numbered list item inside the body is not a section heading.
function extractNumberedHeadings(markdown) {
  const src = lf(markdown);
  const headings = [];
  src.split('\n').forEach((line, index) => {
    let m = /^\s{0,3}#{1,6}\s+(\d{1,2})[.)]?\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) m = /^\s{0,3}(?:\*\*|__)(\d{1,2})[.)]?\s+(.+?)(?:\*\*|__)\s*$/.exec(line);
    if (!m) return;
    const title = m[2].replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();
    if (!title) return;
    headings.push({ number: Number(m[1]), title, line: index + 1 });
  });
  return headings;
}

function validateNumberedSections(kind, src, errors, warnings) {
  const expected = REQUIRED_HEADINGS[kind];
  if (!expected) return;
  const headings = extractNumberedHeadings(src);
  const byNumber = new Map();
  for (const heading of headings) {
    if (!byNumber.has(heading.number)) byNumber.set(heading.number, []);
    byNumber.get(heading.number).push(heading);
  }
  for (let i = 1; i <= expected.length; i += 1) {
    if (!byNumber.has(i)) {
      errors.push(`${kind} missing required header ${i}: "${expected[i - 1]}"`);
    } else if (byNumber.get(i).length > 1) {
      errors.push(`${kind} has duplicate header ${i} at lines ${byNumber.get(i).map((h) => h.line).join(', ')}`);
    }
  }
  let previous = 0;
  for (const heading of headings) {
    if (heading.number > previous && heading.number > expected.length) {
      warnings.push(`${kind} has unexpected numbered header ${heading.number} at line ${heading.line}`);
    } else if (heading.number < previous) {
      errors.push(`${kind} header ${heading.number} at line ${heading.line} appears after header ${previous}`);
    }
    previous = Math.max(previous, heading.number);
  }
}

function extractRoutes(markdown) {
  const src = lf(markdown);
  const routes = new Set();
  for (const m of src.matchAll(/(?:^|[\s`(])(\/[a-z0-9][a-z0-9/_:-]*)(?=[\s`),.;:]|$)/gim)) {
    const r = m[1].replace(/\/+$/, '') || '/';
    if (/^\/(docs|src|app|api|assets|images|static)\b/i.test(r)) continue;
    if (/\.(md|js|ts|tsx|jsx|css|json|svg|png|html)$/i.test(r)) continue;
    routes.add(r);
  }
  return [...routes].sort();
}

const AC_ID = /^AC-(?:(?:UX|SEO)-)?\d+$/;
const AC_CANDIDATE = /\bAC[_-][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\b/g;

function isAcDefinition(line, id) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startsWithId = new RegExp(`^\\s*(?:[-*+]\\s+|\\d+[.)]\\s+)?\\**${escaped}\\**\\s*(?::|\\||-)`, 'i');
  if (startsWithId.test(line)) return true;
  // A table row whose first cell is the ID defines it.
  const tableRow = new RegExp(`^\\s*\\|\\s*\\**${escaped}\\**\\s*\\|`, 'i');
  return tableRow.test(line);
}

function extractAcIdsDetailed(markdown) {
  const src = lf(markdown);
  const occurrences = [];
  const invalid = [];
  src.split('\n').forEach((line, index) => {
    const lineNumber = index + 1;
    for (const m of line.matchAll(AC_CANDIDATE)) {
      if (m[0] && AC_ID.test(m[0])) {
        occurrences.push({ id: m[0], line: lineNumber, definition: isAcDefinition(line, m[0]) });
      } else {
        invalid.push({ id: m[0], line: lineNumber });
      }
    }
  });
  const definitions = new Map();
  for (const occurrence of occurrences) {
    if (!occurrence.definition) continue;
    if (!definitions.has(occurrence.id)) definitions.set(occurrence.id, []);
    definitions.get(occurrence.id).push(occurrence.line);
  }
  const duplicates = [...definitions.entries()]
    .filter(([, lines]) => lines.length > 1)
    .map(([id, lines]) => ({ id, lines }));
  return {
    ids: [...new Set(occurrences.map((o) => o.id))],
    occurrences,
    duplicates,
    invalid,
  };
}

function extractAcIds(markdown) {
  return extractAcIdsDetailed(markdown).ids;
}

function validateAcIds(kind, src, errors) {
  const detail = extractAcIdsDetailed(src);
  for (const entry of detail.invalid) {
    errors.push(`${kind} uses invalid acceptance criterion id "${entry.id}" at line ${entry.line} (expected AC-n, AC-UX-n, or AC-SEO-n)`);
  }
  for (const duplicate of detail.duplicates) {
    errors.push(`${kind} repeats acceptance criterion id ${duplicate.id} at lines ${duplicate.lines.join(', ')}`);
  }
  const definitionIds = new Set(detail.occurrences.filter((o) => o.definition).map((o) => o.id));
  if (kind === 'ui-ux-spec') {
    for (const id of definitionIds) {
      if (!/^AC-UX-\d+$/.test(id)) errors.push(`${kind} must define AC-UX-n ids, found ${id}`);
    }
  }
  if (kind === 'seo-spec') {
    for (const id of definitionIds) {
      if (!/^AC-SEO-\d+$/.test(id)) errors.push(`${kind} must define AC-SEO-n ids, found ${id}`);
    }
  }
  return detail;
}

// A negative disclaimer ("Nothing here guarantees ranking") is not a promise.
// A labeled hypothesis, recommendation, goal, or estimate is not a promise
// either. Everything else that pairs a promise verb with a ranking claim fails.
const RANKING_TERM = String.raw`(?:#\s*1|number\s+one|top\s+(?:\d+|rank(?:ing)?|spot|position|place)|first\s+(?:page|position|place)|page\s+one|rank(?:ing)?s?|rank\s+first)`;
const RANKING_PROMISE_RE = new RegExp(
  String.raw`\b(?:guarantee(?:d|s)?|promise(?:d|s)?)\b[^.;:,\n]{0,80}\b${RANKING_TERM}\b|\b${RANKING_TERM}\b[^.;:,\n]{0,60}\b(?:guarantee(?:d|s)?|promise(?:d|s)?)\b|\b(?:will|shall)\s+(?:definitely\s+|certainly\s+)?(?:rank|reach|get|achieve|hit|appear)\b[^.;:,\n]{0,40}(?:\bfirst\b|\b${RANKING_TERM}\b)`,
  'gi',
);
const RANKING_QUALIFIER = /\b(?:hypothes(?:is|es|ized)|recommend(?:ation|ed|s)?|goal|target|aim|aspir(?:e|ing|ation)|estimat(?:e|ed)?|assumption|assume|unproven|unverified|not a guarantee|no guarantee|asumsi|rekomendasi|perkiraan|hipotesis)\b/i;
const RANKING_OUTCOME = /\b(?:unlikely|impossible|not possible|no evidence|not supported|will not|does not|doesn't|cannot|can't)\b/i;

function seoPromisesRanking(text) {
  for (const match of text.matchAll(RANKING_PROMISE_RE)) {
    const before = text.slice(Math.max(0, match.index - 120), match.index);
    const clause = before.split(/[.;:\n]/).pop();
    if (RANKING_QUALIFIER.test(clause)) continue;
    const after = text.slice(match.index, match.index + match[0].length + 80);
    const afterClause = after.split(/[.;\n]/)[0];
    const negated = /\b(?:no|not|never|cannot|can't|nothing|none|without|isn't|aren't|doesn't|don't|won't)\b/i.test(clause)
      && !/\b(?:no doubt|not only)\b/i.test(clause);
    const contrast = /\b(?:but|however|yet)\b/i.test(clause);
    if (negated && !contrast) continue;
    if (RANKING_OUTCOME.test(afterClause)) continue;
    return true;
  }
  return false;
}

const SEO_METRIC_RE = /\b(?:search volume|monthly searches?|searches? per month|keyword difficulty|domain authority|monthly traffic|traffic)\s*[:=]\s*[\d,.]+/gi;
const METRIC_QUALIFIER = /\b(?:estimat(?:e|ed)|approx(?:imate|imately)?|unknown|not available|not measured|assumption|hypothesis|source|derived|asumsi|perkiraan|tidak tersedia|belum diukur)\b|https?:\/\//i;

function unattributedSeoMetrics(text, errors) {
  const lines = lf(text).split('\n');
  lines.forEach((line, index) => {
    if (!SEO_METRIC_RE.test(line)) return;
    SEO_METRIC_RE.lastIndex = 0;
    const windowText = [lines[index - 1] || '', line, lines[index + 1] || ''].join('\n');
    if (!METRIC_QUALIFIER.test(windowText)) {
      errors.push(`seo-spec has unattributed numeric metric at line ${index + 1}; label it an estimate or cite a source`);
    }
  });
}

function sourceTitleTokens(text) {
  const cleaned = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, ' $1 ')
    .replace(/https?:\/\/[^\s)\]<>"']+/g, ' ')
    .replace(/\b(?:source|sources|url|link|reference|ref|title|type|date|accessed|checked|retrieved|published|updated|sumber|judul|jenis|tanggal|diakses|diperiksa)\b/gi, ' ')
    .replace(new RegExp(SOURCE_TYPE_WORDS.source, 'gi'), ' ')
    .replace(new RegExp(DATE_TEXT.source, 'gi'), ' ')
    .replace(/[^\p{L}\p{N}.+#-]+/gu, ' ')
    .trim();
  return cleaned.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token));
}

function notRunHasReason(lines, index) {
  const line = lines[index] || '';
  const after = line.replace(/^.*?\bNOT RUN\b/i, '').replace(/[\s:—–-]+/g, ' ').trim();
  if (/\([^)]{4,}\)/.test(after)) return true;
  if (/\b(?:because|reason|unavailable|not available|blocked|quota|offline|denied|no access|no network|no web|tool missing|alasan|karena|tidak tersedia|diblokir|kuota)\b/i.test(after)) return true;
  const next = lines[index + 1] || '';
  return /\b(?:because|reason|unavailable|not available|blocked|quota|offline|denied|no access|no network|no web|tool missing|alasan|karena|tidak tersedia|diblokir|kuota)\b/i.test(next);
}

function validateSourceEvidence(kind, src, errors, warnings) {
  const lines = lf(src).split('\n');
  const sourceLines = [];
  lines.forEach((line, index) => {
    if (/https?:\/\//.test(line)) sourceLines.push({ line, lineNumber: index + 1 });
  });
  const hasNotRun = /\bNOT RUN\b/.test(src);
  if (sourceLines.length === 0 && !hasNotRun) {
    errors.push(`${kind} must include at least one complete source citation (title, type, URL, relevance) or mark the check NOT RUN with a reason`);
  }
  for (const source of sourceLines) {
    const label = `${kind} source at line ${source.lineNumber}`;
    const linkTitles = [...source.line.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);
    const titleTokens = sourceTitleTokens(source.line);
    const evidenceText = source.line.replace(/https?:\/\/[^\s)\]<>"']+/g, ' ');
    const hasTitle = linkTitles.some((t) => /[\p{L}\p{N}]/u.test(t)) || titleTokens.length >= 2;
    const hasType = SOURCE_TYPE_WORDS.test(evidenceText);
    const hasDate = DATE_TEXT.test(evidenceText) || DATE_DISCLOSURE.test(evidenceText);
    if (!hasTitle) errors.push(`${label} has no source title`);
    if (!hasType) errors.push(`${label} has no source type (official/vendor/docs/standard/report/blog/...)`);
    if (!hasDate) warnings.push(`${label} has no publication or access date (mark it undated when unknown)`);
    const windowText = lines.slice(Math.max(0, source.lineNumber - 4), source.lineNumber + 3).join('\n');
    if (!/\b(?:relevant|relevance|supports?|supported|because|why|matters|informs|applies|used (?:for|by)|affects|evidence|finding|alasan|relevan|karena|mendukung|mempengaruhi|temuan)\b/i.test(windowText)) {
      warnings.push(`${label} has no stated relevance to a finding or recommendation`);
    }
  }
  lines.forEach((line, index) => {
    if (/\bNOT RUN\b/.test(line) && !notRunHasReason(lines, index)) {
      errors.push(`${kind} marks NOT RUN at line ${index + 1} without a reason`);
    }
  });
}

function validateArtifact(kind, markdown) {
  const src = lf(markdown).trim();
  const errors = [];
  const warnings = [];

  if (!src) {
    return { ok: false, notApplicable: false, errors: [`${kind} is empty`], warnings };
  }

  const naMarkers = {
    'research-report': /^RESEARCH:\s*NOT_APPLICABLE\b/m,
    'ui-ux-spec': /^UI\/UX:\s*NOT_APPLICABLE\b/m,
    'seo-spec': /^SEO:\s*NOT_APPLICABLE\b/m,
  };
  if (naMarkers[kind] && naMarkers[kind].test(src)) {
    const line = src.split('\n').find((l) => naMarkers[kind].test(l)) || '';
    const afterMarker = line.replace(naMarkers[kind], '').replace(/^[\s:—-]+/, '').trim();
    const hasReason = afterMarker.length > 0 || src.split('\n').filter((l) => l.trim()).length > 1;
    if (!hasReason) errors.push(`${kind} marked NOT_APPLICABLE without a reason`);
    return { ok: errors.length === 0, notApplicable: true, errors, warnings };
  }

  validateNumberedSections(kind, src, errors, warnings);

  const acs = validateAcIds(kind, src, errors);

  if (kind === 'research-report' || kind === 'seo-spec') {
    validateSourceEvidence(kind, src, errors, warnings);
  }

  if (kind === 'ui-ux-spec') {
    if (!/\bAC-UX-\d+\b/.test(src)) {
      errors.push('ui-ux-spec missing measurable AC-UX-n acceptance criteria');
    }
    const codeFenceHit = /```(?:html|css|scss|jsx|tsx|vue|svelte)\b/i.test(src);
    const rawHtmlHit = /<(?:div|span|section|article|header|footer|main|nav|button|form|input|style|script)\b[^>]*>/i.test(src);
    const componentHit = /\bexport\s+(?:default\s+)?function\s+[A-Z]\w*\s*\(/.test(src);
    if (codeFenceHit || rawHtmlHit || componentHit) {
      errors.push('ui-ux-spec must not contain HTML, CSS, or frontend component code');
    }
  }

  if (kind === 'seo-spec') {
    if (!/\bAC-SEO-\d+\b/.test(src)) {
      errors.push('seo-spec missing measurable AC-SEO-n acceptance criteria');
    }
    if (seoPromisesRanking(src)) {
      errors.push('seo-spec must not promise or guarantee rankings');
    }
    unattributedSeoMetrics(src, errors);
  }

  return {
    ok: errors.length === 0,
    notApplicable: false,
    errors,
    warnings,
    sha256: sha256Short(src),
    routes: extractRoutes(src),
    acIds: acs.ids,
    duplicateAcIds: acs.duplicates,
    invalidAcIds: acs.invalid,
  };
}

function extractSectionBody(contractMarkdown, sectionNumber) {
  const lines = lf(contractMarkdown).split('\n');
  const headings = [];
  lines.forEach((line, idx) => {
    let m = /^##\s+(\d{1,2})[.)]?\s+(.+?)\s*$/.exec(line);
    if (!m) m = /^\s{0,3}(?:\*\*|__)(\d{1,2})[.)]\s+(.+?)(?:\*\*|__)\s*$/.exec(line);
    if (m) headings.push({ number: Number(m[1]), line: idx });
  });
  const pos = headings.findIndex((h) => h.number === sectionNumber);
  if (pos === -1) return '';
  const start = headings[pos].line + 1;
  const end = pos + 1 < headings.length ? headings[pos + 1].line : lines.length;
  return lines.slice(start, end).join('\n').trim();
}

function parseListField(raw) {
  if (!raw) return [];
  const cleaned = raw.trim();
  if (!cleaned || /^(?:none|n\/a|-)$/i.test(cleaned)) return [];
  return cleaned
    .split(/[,;]/)
    .map((s) => s.trim().replace(/^`([^`]+)`$/, '$1').trim())
    .filter((s) => s && !/^(?:none|n\/a|-)$/i.test(s));
}

const PHASE_1_SPECIALISTS = new Set(['researcher', 'ui-ux-designer', 'seo-specialist']);

// Conservative filesystem case-sensitivity policy:
// Windows and macOS default to case-insensitive (without probing the user's disk);
// Linux defaults to case-sensitive. Always overridable for deterministic tests or unusual volumes.
function defaultCaseInsensitivePaths(platform = process.platform) {
  return platform === 'win32' || platform === 'darwin';
}

function normalizeRelPath(raw, { caseInsensitive = defaultCaseInsensitivePaths() } = {}) {
  const s = String(raw || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!s) return null;
  if (path.isAbsolute(raw) || s.startsWith('/') || /^[a-zA-Z]:\//.test(s)) return null;
  const parts = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  if (parts.length === 0) return null;
  const joined = parts.join('/');
  return caseInsensitive ? joined.toLowerCase() : joined;
}

function pathsOverlap(pathA, pathB, opts = {}) {
  const a = normalizeRelPath(pathA, opts);
  const b = normalizeRelPath(pathB, opts);
  if (!a || !b) return false;
  return a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

function pathWithinScope(candidatePath, scopePaths, opts = {}) {
  const c = normalizeRelPath(candidatePath, opts);
  if (!c) return false;
  return scopePaths.some((sp) => {
    const s = normalizeRelPath(sp, opts);
    return Boolean(s && (c === s || c.startsWith(`${s}/`)));
  });
}

function normalizeTaskId(value) {
  return String(value || '').replace(/^`|`$/g, '').trim().toUpperCase();
}

function isPlaceholderValue(value) {
  const v = String(value || '').replace(/^`|`$/g, '').trim();
  if (!v) return true;
  return /^(?:tbd|todo|unknown|undefined|null|placeholder|\?+|-|<[^>]+>)$/i.test(v);
}

// Strict, deterministic API/DTO readiness evaluator for Section 7.
// Missing API status NEVER defaults to AGREED. Explicit AGREED must pass
// per-endpoint structural completeness checks (DTO/schema or consistent no-body,
// auth, request/input, validation, error behavior, no unresolved decisions).
// Explicit NOT_APPLICABLE requires an explicit non-placeholder Reason and must
// not contradict any declared API interface.
function evaluateApiReadiness(sec7) {
  // Normalize common Markdown bullet/bold/backtick wrappers on structured key-value lines
  // (e.g. "- **API status**: `AGREED`" -> "API status: AGREED") without loosening validation.
  const text = lf(sec7 || '')
    .split('\n')
    .map((rawLine) => rawLine
      .replace(/^\s*(?:[-*]\s+)?\*\*([^*:]+)(?::\*\*|\*\*\s*:)/, '$1:')
      .replace(/^\s*[-*]\s+([A-Za-z][A-Za-z /()-]*:\s*)/, '$1')
      .replace(/^([A-Za-z][A-Za-z /()-]*:\s*)`([^`]+)`\s*$/, '$1$2'))
    .join('\n')
    .trim();
  if (!text) {
    return { status: 'UNRESOLVED', explicit: false, complete: false, missing: ['API status'], reason: 'Section 7 API contract is empty' };
  }

  const statusLines = [...text.matchAll(/^API status:\s*(.*)$/gim)];
  if (statusLines.length > 1) {
    const values = statusLines.map((m) => (m[1] || '').trim().split(/\s+/)[0] || '(empty)');
    return {
      status: 'UNRESOLVED',
      explicit: true,
      complete: false,
      missing: ['single unambiguous API status'],
      problems: [`duplicate or contradictory API status declarations (${values.join(', ')})`],
      reason: `Duplicate or contradictory API status declarations (${values.join(', ')})`,
    };
  }
  if (statusLines.length === 1) {
    const rawVal = (statusLines[0][1] || '').trim();
    const firstTok = rawVal.split(/[\s:(-]+/)[0].toUpperCase();
    if (!['AGREED', 'PARTIAL', 'UNRESOLVED', 'NOT_APPLICABLE'].includes(firstTok)) {
      return {
        status: 'UNRESOLVED',
        explicit: true,
        complete: false,
        missing: ['valid API status'],
        problems: [`unknown API status "${firstTok || '(empty)'}" (expected AGREED, PARTIAL, UNRESOLVED, or NOT_APPLICABLE)`],
        reason: `Unknown API status "${firstTok || '(empty)'}"`,
      };
    }
  }

  const explicit = /^API status:\s*(AGREED|PARTIAL|UNRESOLVED|NOT_APPLICABLE)(.*)$/im.exec(text);
  if (!explicit) {
    if (/^(?:not[_\s-]?applicable|none)\s*[:(—-]\s*\S+/i.test(text)) {
      const legacyReason = text.replace(/^(?:not[_\s-]?applicable|none)\s*[:(—-]\s*/i, '').split('\n')[0].trim();
      if (!isPlaceholderValue(legacyReason) && !/^(?:none|n\/a|not[_\s-]?applicable)$/i.test(legacyReason)) {
        return { status: 'NOT_APPLICABLE', explicit: false, complete: true, missing: [], reason: `API contract justified as NOT_APPLICABLE (${legacyReason})` };
      }
    }
    return {
      status: 'UNRESOLVED',
      explicit: false,
      complete: false,
      missing: ['API status'],
      reason: 'Missing explicit API status (use API status: AGREED | PARTIAL | UNRESOLVED | NOT_APPLICABLE); prose alone never proves agreement',
    };
  }

  const declared = explicit[1].toUpperCase();
  const restOnLine = (explicit[2] || '').replace(/^[\s:(—-]+/, '').replace(/\)$/, '').trim();
  const otherLines = text.split('\n').map((l) => l.trim()).filter((l) => l && !/^API status:/i.test(l));

  if (declared === 'NOT_APPLICABLE') {
    const rawIface = /^Interface:\s*(.*)$/im.exec(text);
    const rawIfaceVal = rawIface ? rawIface[1].trim() : '';
    const hasConcreteInterfaceLine = Boolean(
      rawIface
      && rawIfaceVal
      && !isPlaceholderValue(rawIfaceVal)
      && !/^(?:none|n\/a|not[_\s-]?applicable)\b/i.test(rawIfaceVal),
    );
    const hasDeclaredInterface = hasConcreteInterfaceLine
      || /^Method:\s*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/im.test(text)
      || /^Route:\s*\/\S*/im.test(text)
      || /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/\S*/.test(text)
      || /^Request(?:\s+DTO|\s+schema|\s+body)?:\s*(?!none\b|n\/a\b|not[_\s-]?applicable\b)\S+/im.test(text)
      || /^Response(?:\s+DTO|\s+schema|\s+body)?:\s*(?!none\b|n\/a\b|not[_\s-]?applicable\b)\S+/im.test(text)
      || /^(?:Input|Output|Payload):\s*(?!none\b|n\/a\b|not[_\s-]?applicable\b)\S+/im.test(text);
    if (hasDeclaredInterface) {
      return {
        status: 'UNRESOLVED',
        explicit: true,
        complete: false,
        missing: ['consistent NOT_APPLICABLE without declared interface'],
        problems: ['API status: NOT_APPLICABLE contradicts declared API interface'],
        reason: 'NOT_APPLICABLE contradicts declared API interface',
      };
    }
    const reasonLineMatch = /^Reason:\s*(.*)$/im.exec(text);
    const justification = reasonLineMatch ? reasonLineMatch[1].trim() : restOnLine;
    const isInvalidReason = !justification
      || isPlaceholderValue(justification)
      || /^(?:none|n\/a|not[_\s-]?applicable)$/i.test(justification)
      || justification.replace(/\s+/g, '').length < 4;
    if (isInvalidReason) {
      return {
        status: 'UNRESOLVED',
        explicit: true,
        complete: false,
        missing: ['explicit Reason for NOT_APPLICABLE'],
        reason: 'API status: NOT_APPLICABLE requires an explicit non-placeholder Reason (use "Reason: ..." or inline "API status: NOT_APPLICABLE — ...")',
      };
    }
    return { status: 'NOT_APPLICABLE', explicit: true, complete: true, missing: [], reason: `API contract NOT_APPLICABLE (${justification})` };
  }

  if (declared === 'PARTIAL' || declared === 'UNRESOLVED') {
    return { status: declared, explicit: true, complete: false, missing: [], reason: `Explicit API status: ${declared}` };
  }

  // declared === 'AGREED' -> validate structural completeness deterministically.
  const missing = [];
  const unresolvedLine = /^Unresolved decisions?:\s*(.+)$/im.exec(text);
  if (unresolvedLine && !/^(?:none|n\/a|-)$/i.test(unresolvedLine[1].trim())) {
    missing.push(`unresolved decisions remain (${unresolvedLine[1].trim()})`);
  }
  const textWithoutClearedUnresolved = text.replace(/^Unresolved decisions?:\s*(?:none|n\/a|-)\s*$/gim, '');
  if (/\b(?:tbd|todo|unresolved)\b/i.test(textWithoutClearedUnresolved)) {
    missing.push('contains TBD/unresolved markers');
  }

  const ifaceMatch = /^Interface:\s*(.+)$/im.exec(text);
  const ifaceType = ifaceMatch ? ifaceMatch[1].trim() : '';
  const nonHttpIface = /^(?:ws|websocket|ipc|grpc|graphql|rpc|cli|event|queue|library|sdk|webhook|pubsub|amqp|kafka)\b/i.test(ifaceType);
  const looksHttp = !nonHttpIface && (
    /^(?:https?|rest(?:ful)?(?:\s+api)?)\b/i.test(ifaceType)
    || /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/\S*/.test(text)
    || /^Method:\s*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/im.test(text)
  );

  function extractFieldLines(blockText, fieldRegex) {
    const lines = blockText.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const m = fieldRegex.exec(lines[i].trim());
      if (m) {
        const inlineVal = (m[1] || '').trim();
        let nextNonEmpty = '';
        for (let j = i + 1; j < lines.length; j += 1) {
          const next = lines[j].trim();
          if (!next) continue;
          if (/^[A-Za-z][A-Za-z /()-]*:\s*/.test(next) || /^#/.test(next)) break;
          nextNonEmpty = next;
          break;
        }
        return { found: true, inlineVal, nextNonEmpty };
      }
    }
    return { found: false, inlineVal: '', nextNonEmpty: '' };
  }

  function validateHttpBlock(blockText, sharedHeader, label, seenEndpoints) {
    const blockMissing = [];
    const prefix = label ? `${label}: ` : '';

    // 1. Method & Route (strictly within this endpoint block)
    const shorthandMatch = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S*)/im.exec(blockText);
    const rawMethodLine = /^Method:\s*(.*)$/im.exec(blockText);
    const methodMatch = /^Method:\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/im.exec(blockText);
    const rawRouteLine = /^Route:\s*(.*)$/im.exec(blockText);
    const routeMatch = /^Route:\s*(\/\S*)/im.exec(blockText);
    const httpMethod = (methodMatch ? methodMatch[1] : (shorthandMatch ? shorthandMatch[1] : '')).toUpperCase();
    const routePath = routeMatch ? routeMatch[1] : (shorthandMatch ? shorthandMatch[2] : '');

    if (rawMethodLine && !methodMatch) {
      blockMissing.push(`${prefix}unsupported HTTP method "${rawMethodLine[1].trim() || '(empty)'}"`);
    }
    if (rawRouteLine && !routeMatch) {
      blockMissing.push(`${prefix}invalid route "${rawRouteLine[1].trim() || '(empty)'}" (must start with /)`);
    }
    const hasMethodAndRoute = Boolean((methodMatch && routeMatch) || shorthandMatch);
    if (!hasMethodAndRoute && !(rawMethodLine && !methodMatch) && !(rawRouteLine && !routeMatch)) {
      blockMissing.push(`${prefix}HTTP method and route`);
    }

    // Duplicate endpoint detection (normalized METHOD + route path, normalizing param names)
    let endpointInfo = null;
    if (httpMethod && routePath) {
      const normRoute = routePath.replace(/\/+$/, '') || '/';
      const canonicalRoute = normRoute.replace(/(?::[A-Za-z_]\w*|\{[A-Za-z_]\w*\})/g, ':param');
      const epKey = `${httpMethod} ${canonicalRoute}`;
      endpointInfo = { method: httpMethod, route: normRoute };
      if (seenEndpoints && seenEndpoints.has(epKey)) {
        blockMissing.push(`${prefix}duplicate endpoint declaration (${httpMethod} ${normRoute} conflicts with ${seenEndpoints.get(epKey)})`);
      } else if (seenEndpoints) {
        seenEndpoints.set(epKey, `${httpMethod} ${normRoute}`);
      }
    }

    // 2. Authentication (endpoint-specific OR explicitly declared in sharedHeader)
    const blockAuth = extractFieldLines(blockText, /^Auth(?:entication|orization)?:\s*(.*)$/i);
    const sharedAuth = sharedHeader ? extractFieldLines(sharedHeader, /^Auth(?:entication|orization)?:\s*(.*)$/i) : { found: false, inlineVal: '', nextNonEmpty: '' };
    const authVal = blockAuth.found ? (blockAuth.inlineVal || blockAuth.nextNonEmpty) : (sharedAuth.found ? (sharedAuth.inlineVal || sharedAuth.nextNonEmpty) : '');
    const hasAuth = Boolean(authVal && !isPlaceholderValue(authVal));
    if (!hasAuth) blockMissing.push(`${prefix}authentication/authorization`);

    // 3. Request / Input contract (strictly within this endpoint block; explicit even for GET/HEAD)
    const reqBodyField = extractFieldLines(blockText, /^Request\s+body:\s*(.*)$/i);
    if ((httpMethod === 'GET' || httpMethod === 'HEAD') && reqBodyField.found) {
      const rbVal = (reqBodyField.inlineVal || reqBodyField.nextNonEmpty || '').trim();
      if (rbVal && !/^none\b/i.test(rbVal)) {
        blockMissing.push(`${prefix}${httpMethod} endpoint must not declare a Request body (use Query/Path parameters or Request: none)`);
      }
    }
    const reqField = extractFieldLines(blockText, /^(?:Request(?:\s+DTO|\s+schema|\s+body)?|Input|(?:Query|Path)\s+parameters?):\s*(.*)$/i);
    const reqVal = reqField.found ? (reqField.inlineVal || reqField.nextNonEmpty) : '';
    const hasExplicitNoReq = /^(?:Request|Input):\s*none\b/im.test(blockText) || /\bno\s+request\s+body\b/i.test(blockText);
    const hasRequestOrInput = Boolean((reqField.found && reqVal && !isPlaceholderValue(reqVal) && !/^n\/a$/i.test(reqVal)) || hasExplicitNoReq);
    if (!hasRequestOrInput) blockMissing.push(`${prefix}request/input schema`);

    // Path parameter validation: every `:param` or `{param}` in the route MUST be named in Path parameters.
    const routeParamNames = [...String(routePath || '').matchAll(/(?::([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/g)]
      .map((m) => m[1] || m[2]);
    if (routeParamNames.length > 0) {
      const pathParamField = extractFieldLines(blockText, /^Path\s+parameters?:\s*(.*)$/i);
      const pathParamText = pathParamField.found ? `${pathParamField.inlineVal} ${pathParamField.nextNonEmpty}` : '';
      if (!pathParamField.found || !pathParamText.trim() || isPlaceholderValue(pathParamText.trim())) {
        blockMissing.push(`${prefix}path parameters declaration (${routeParamNames.join(', ')})`);
      } else {
        const missingParams = routeParamNames.filter((name) => !new RegExp(`\\b${name}\\b`).test(pathParamText));
        if (missingParams.length > 0) {
          blockMissing.push(`${prefix}undocumented path parameter(s): ${missingParams.join(', ')}`);
        }
      }
    }

    // 4. Response DTO / No-Body Semantics (strictly within this endpoint block)
    // Bare HTTP status codes (-> 200 / 201), bare "Response: none", "Response: undefined", "Response: N/A", and "Response: TBD" NEVER pass.
    const respDtoField = extractFieldLines(blockText, /^Response\s+(?:DTO|schema|body):\s*(.*)$/i);
    const respGenericField = extractFieldLines(blockText, /^Response:\s*(.*)$/i);
    const respVal = respDtoField.found
      ? (respDtoField.inlineVal || respDtoField.nextNonEmpty)
      : (respGenericField.found ? (respGenericField.inlineVal || respGenericField.nextNonEmpty) : '');
    const hasNoBodyDecl = /^Response(?:\s+body)?:\s*none\b/im.test(blockText) || /\bno\s+response\s+body\b/i.test(blockText);
    const statusField = extractFieldLines(blockText, /^(?:Success(?:\s+status)?|Status(?:\s+code)?):\s*(.*)$/i);
    const statusFieldVal = statusField.found ? `${statusField.inlineVal} ${statusField.nextNonEmpty}`.trim() : '';
    const noBodyStatusPattern = /\b(?:204(?:\s+No\s+Content)?|205(?:\s+Reset\s+Content)?|304(?:\s+Not\s+Modified)?)\b/i;
    const responseLineNoBodyStatus = /^Response(?:\s+(?:DTO|schema|body))?:\s*(?:none\b[^.\n]*\b(?:204|205|304)\b|(?:204|205|304)\b)/im.test(blockText);
    const hasNoBodyStatus = Boolean(
      (statusField.found && noBodyStatusPattern.test(statusFieldVal))
      || responseLineNoBodyStatus
      || (!statusField.found && /^->\s*(?:204|205|304)\b/m.test(blockText)),
    );
    const hasBodySuccessStatus = Boolean(
      (statusField.found && /\b(?:200|201|202)\b/.test(statusFieldVal))
      || /^Success(?:\s+status)?:\s*(?:200|201|202)\b/im.test(blockText),
    );
    const respIsBareStatus = /^\d{3}(?:\s+[A-Za-z ]+)?$/.test(respVal);
    const hasResponseDto = Boolean(
      respVal
      && !isPlaceholderValue(respVal)
      && !/^(?:none|n\/a)\b/i.test(respVal)
      && !respIsBareStatus
      && (respDtoField.found || respGenericField.found),
    );

    if (httpMethod === 'HEAD' && hasResponseDto) {
      blockMissing.push(`${prefix}HEAD endpoint must not declare a response body/DTO (use Response: none)`);
    } else if (httpMethod === 'HEAD' && hasNoBodyDecl) {
      // HEAD with Response: none is valid HTTP semantics even with 200 OK headers-only response.
    } else if (hasResponseDto && hasNoBodyStatus) {
      blockMissing.push(`${prefix}contradictory response DTO with 204/no-body status`);
    } else if (hasNoBodyDecl && hasBodySuccessStatus && !hasNoBodyStatus) {
      blockMissing.push(`${prefix}contradictory no-body response with 200/201/202 status`);
    } else if (hasNoBodyDecl && !hasNoBodyStatus) {
      blockMissing.push(`${prefix}Response: none requires consistent no-body status (e.g. 204 No Content)`);
    } else if (!hasResponseDto && !(hasNoBodyDecl && hasNoBodyStatus)) {
      blockMissing.push(`${prefix}response DTO/schema (or explicit no-body with 204)`);
    }

    // 5. Validation rules (strictly within this endpoint block — never inherited from another endpoint)
    const valField = extractFieldLines(blockText, /^Validation(?:\s+rules)?:\s*(.*)$/i);
    const valVal = valField.found ? (valField.inlineVal || valField.nextNonEmpty) : '';
    const hasValidation = Boolean(valField.found && valVal && !isPlaceholderValue(valVal));
    if (!hasValidation) blockMissing.push(`${prefix}validation rules`);

    // 6. Error behavior (strictly within this endpoint block — bare "Errors: 400" without error detail is insufficient)
    const errField = extractFieldLines(blockText, /^Errors?(?:\s+behavior)?:\s*(.*)$/i);
    const errVal = errField.found ? (errField.inlineVal || errField.nextNonEmpty) : '';
    const errIsBareCodeOnly = /^\d{3}(?:\s*,\s*\d{3})*$/.test(errVal);
    const hasErrors = Boolean(errField.found && errVal && !isPlaceholderValue(errVal) && !errIsBareCodeOnly);
    if (!hasErrors) blockMissing.push(`${prefix}error behavior`);

    return { missing: blockMissing, endpoint: endpointInfo };
  }

  function validateNonHttpBlock(blockText, sharedHeader, label) {
    const blockMissing = [];
    const prefix = label ? `${label}: ` : '';
    const blockIface = extractFieldLines(blockText, /^Interface:\s*(.*)$/i);
    const sharedIface = sharedHeader ? extractFieldLines(sharedHeader, /^Interface:\s*(.*)$/i) : { found: false, inlineVal: '', nextNonEmpty: '' };
    const ifaceVal = blockIface.found ? (blockIface.inlineVal || blockIface.nextNonEmpty) : (sharedIface.found ? (sharedIface.inlineVal || sharedIface.nextNonEmpty) : '');
    const inField = extractFieldLines(blockText, /^(?:Input|Request|Args?|Parameters?|Payload):\s*(.*)$/i);
    const inVal = inField.found ? (inField.inlineVal || inField.nextNonEmpty) : '';
    const outField = extractFieldLines(blockText, /^(?:Output|Response|Returns?):\s*(.*)$/i);
    const outVal = outField.found ? (outField.inlineVal || outField.nextNonEmpty) : '';
    const errField = extractFieldLines(blockText, /^(?:Errors?|Failures?|Exit\s+codes?):\s*(.*)$/i);
    const errVal = errField.found ? (errField.inlineVal || errField.nextNonEmpty) : '';

    if (!ifaceVal || isPlaceholderValue(ifaceVal)) blockMissing.push(`${prefix}interface/protocol identifier`);
    if (!inField.found || !inVal || isPlaceholderValue(inVal)) blockMissing.push(`${prefix}input contract`);
    if (!outField.found || !outVal || isPlaceholderValue(outVal)) blockMissing.push(`${prefix}output contract`);
    if (!errField.found || !errVal || isPlaceholderValue(errVal)) blockMissing.push(`${prefix}error/failure behavior`);
    return blockMissing;
  }

  function splitHttpEndpointBlocks(fullText) {
    const lines = fullText.split('\n');
    const headingStarts = [];
    lines.forEach((l, idx) => {
      if (/^###\s+\S+/.test(l.trim())) headingStarts.push(idx);
    });

    const isEndpointStarter = (trimmed) => /^Method:\s*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/i.test(trimmed)
      || /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/\S*/.test(trimmed);

    const blocks = [];
    if (headingStarts.length > 0) {
      const sharedHeader = lines.slice(0, headingStarts[0]).join('\n');
      for (let i = 0; i < headingStarts.length; i += 1) {
        const start = headingStarts[i];
        const end = i + 1 < headingStarts.length ? headingStarts[i + 1] : lines.length;
        const subLines = lines.slice(start, end);
        // Also split if multiple endpoints were placed under one heading.
        const innerStarts = [];
        subLines.forEach((l, idx) => {
          if (idx > 0 && isEndpointStarter(l.trim())) innerStarts.push(idx);
        });
        if (innerStarts.length > 1) {
          const headingLine = subLines[0];
          for (let j = 0; j < innerStarts.length; j += 1) {
            const s = innerStarts[j];
            const e = j + 1 < innerStarts.length ? innerStarts[j + 1] : subLines.length;
            blocks.push(`${headingLine}\n${subLines.slice(s, e).join('\n')}`);
          }
        } else {
          blocks.push(subLines.join('\n'));
        }
      }
      return { sharedHeader, blocks };
    }

    const starterIndices = [];
    lines.forEach((l, idx) => {
      if (isEndpointStarter(l.trim())) starterIndices.push(idx);
    });
    if (starterIndices.length > 1) {
      const sharedHeader = lines.slice(0, starterIndices[0]).join('\n');
      for (let i = 0; i < starterIndices.length; i += 1) {
        const start = starterIndices[i];
        const end = i + 1 < starterIndices.length ? starterIndices[i + 1] : lines.length;
        blocks.push(lines.slice(start, end).join('\n'));
      }
      return { sharedHeader, blocks };
    }
    return { sharedHeader: fullText, blocks: [fullText] };
  }

  const endpoints = [];
  if (otherLines.length === 0) {
    missing.push('interface definition');
  } else if (looksHttp) {
    const { sharedHeader, blocks } = splitHttpEndpointBlocks(text);
    const seenEndpoints = new Map();
    blocks.forEach((block, i) => {
      const label = blocks.length > 1 ? `endpoint #${i + 1}` : '';
      const res = validateHttpBlock(block, sharedHeader, label, seenEndpoints);
      missing.push(...res.missing);
      if (res.endpoint) endpoints.push(res.endpoint);
    });
  } else {
    // Non-HTTP interface (CLI, Event, Library, Queue, GraphQL, RPC, gRPC, IPC, etc.):
    // require explicit structured Interface, Input, Output, and Errors fields (never loose prose substring matching).
    const lines = text.split('\n');
    const headingStarts = [];
    lines.forEach((l, idx) => {
      if (/^###\s+\S+/.test(l.trim())) headingStarts.push(idx);
    });
    if (headingStarts.length > 0) {
      const sharedHeader = lines.slice(0, headingStarts[0]).join('\n');
      headingStarts.forEach((start, i) => {
        const end = i + 1 < headingStarts.length ? headingStarts[i + 1] : lines.length;
        const block = lines.slice(start, end).join('\n');
        const label = headingStarts.length > 1 ? `operation #${i + 1}` : '';
        missing.push(...validateNonHttpBlock(block, sharedHeader, label));
      });
    } else {
      missing.push(...validateNonHttpBlock(text, text, ''));
    }
  }

  if (missing.length > 0) {
    return {
      status: 'PARTIAL',
      explicit: true,
      complete: false,
      missing,
      endpoints,
      reason: `API status: AGREED is incomplete (missing: ${missing.join(', ')})`,
    };
  }
  return { status: 'AGREED', explicit: true, complete: true, missing: [], endpoints, reason: 'Explicit API status: AGREED with complete interface details' };
}

// Parse canonical ownership declarations across Sections 8 (Backend), 9 (Frontend),
// and 11 (Shared files with single writer + optional readers).
function parseCanonicalOwnership(contractMarkdown, { caseInsensitivePaths = defaultCaseInsensitivePaths() } = {}) {
  const sec8 = extractSectionBody(contractMarkdown, 8);
  const sec9 = extractSectionBody(contractMarkdown, 9);
  const sec11 = extractSectionBody(contractMarkdown, 11);
  const problems = [];
  const pathOpts = { caseInsensitive: caseInsensitivePaths };

  function parseAllowedPaths(sectionBody, ownerName, sectionNum) {
    const paths = [];
    const seen = new Set();
    let inList = false;
    let explicit = false;
    for (const rawLine of lf(sectionBody).split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#/.test(line)) { inList = false; continue; }
      const normalizedLine = line.replace(/^(?:[-*]\s+)?\*\*([^*:]+)(?::\*\*|\*\*\s*:)/, '$1:');
      if (/^Allowed(?:\s+write)?\s+paths:\s*(.*)$/i.test(normalizedLine)) {
        explicit = true;
        inList = true;
        const inline = normalizedLine.replace(/^Allowed(?:\s+write)?\s+paths:\s*/i, '').trim();
        for (const p of parseListField(inline)) {
          const norm = normalizeRelPath(p, pathOpts);
          if (!norm) { problems.push(`section ${sectionNum} (${ownerName}) has invalid path "${p}"`); continue; }
          if (seen.has(norm)) { problems.push(`section ${sectionNum} (${ownerName}) declares duplicate path "${p}"`); continue; }
          seen.add(norm);
          paths.push(p);
        }
        continue;
      }
      if (/^[A-Z][A-Za-z /]+:\s*/.test(normalizedLine)) {
        inList = false;
        continue;
      }
      if (inList && /^[-*]/.test(line)) {
        const p = line.replace(/^[-*]\s+/, '').replace(/^`|`$/g, '').trim();
        if (!p || /^(?:none|n\/a|not_applicable)$/i.test(p)) continue;
        const norm = normalizeRelPath(p, pathOpts);
        if (!norm) { problems.push(`section ${sectionNum} (${ownerName}) has invalid path "${p}"`); continue; }
        if (seen.has(norm)) { problems.push(`section ${sectionNum} (${ownerName}) declares duplicate path "${p}"`); continue; }
        seen.add(norm);
        paths.push(p);
      }
    }
    return { explicit, paths };
  }

  const backendScope = parseAllowedPaths(sec8, 'backend-engineer', 8);
  const frontendScope = parseAllowedPaths(sec9, 'frontend-engineer', 9);

  // Parse Section 11 Shared ownership (supports YAML-like `- path: ... / owner: ... / readers: ...`
  // and pipe-separated `- path | owner | readers`).
  const shared = [];
  const seenShared = new Set();
  let inShared = false;
  let explicitShared = false;
  let currentItem = null;

  function flushSharedItem() {
    if (!currentItem) return;
    const item = currentItem;
    currentItem = null;
    if (!item.path) {
      problems.push('section 11 shared ownership entry is missing path');
      return;
    }
    const norm = normalizeRelPath(item.path, pathOpts);
    if (!norm) {
      problems.push(`section 11 shared ownership has invalid path "${item.path}"`);
      return;
    }
    if (seenShared.has(norm)) {
      problems.push(`section 11 declares duplicate shared ownership for "${item.path}"`);
      return;
    }
    seenShared.add(norm);
    const owners = parseListField(item.owner || '');
    if (owners.length === 0) {
      problems.push(`section 11 shared file "${item.path}" has no write owner`);
      return;
    }
    if (owners.length > 1) {
      problems.push(`section 11 shared file "${item.path}" cannot have multiple write owners (${owners.join(', ')})`);
      return;
    }
    const owner = owners[0].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
    if (!WORKER_AGENTS.includes(owner)) {
      problems.push(`section 11 shared file "${item.path}" has unsupported write owner "${owner}"`);
      return;
    }
    const readers = parseListField(item.readers || '')
      .map((r) => r.replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim())
      .filter((r) => r && r !== owner);
    shared.push({ path: item.path, norm, owner, readers });
  }

  for (const rawLine of lf(sec11).split('\n')) {
    const line = rawLine.trim();
    if (!line) { flushSharedItem(); continue; }
    if (/^#/.test(line)) { flushSharedItem(); inShared = false; continue; }
    if (/^Shared ownership:\s*$/i.test(line)) {
      explicitShared = true;
      inShared = true;
      continue;
    }
    if (!inShared) continue;
    if (/^[-*]\s+path\s*:/i.test(line)) {
      flushSharedItem();
      currentItem = { path: line.replace(/^[-*]\s+path\s*:/i, '').replace(/^`|`$/g, '').trim(), owner: '', readers: '' };
      continue;
    }
    if (currentItem && /^owner\s*:/i.test(line)) {
      currentItem.owner = line.replace(/^owner\s*:/i, '').trim();
      continue;
    }
    if (currentItem && /^readers?\s*:/i.test(line)) {
      currentItem.readers = line.replace(/^readers?\s*:/i, '').trim();
      continue;
    }
    if (/^[-*]/.test(line) && line.includes('|')) {
      flushSharedItem();
      const parts = line.replace(/^[-*]\s+/, '').split('|').map((s) => s.trim());
      currentItem = {
        path: (parts[0] || '').replace(/^`|`$/g, '').trim(),
        owner: (parts[1] || '').replace(/^owner\s*:\s*/i, '').trim(),
        readers: (parts[2] || '').replace(/^readers?\s*:\s*/i, '').trim(),
      };
      flushSharedItem();
    }
  }
  flushSharedItem();

  // Validate Section 8 <-> Section 9 exclusive scope overlaps.
  const scopeConflicts = [];
  for (const bp of backendScope.paths) {
    for (const fp of frontendScope.paths) {
      if (pathsOverlap(bp, fp, pathOpts)) {
        const msg = `Section 8 (backend-engineer: ${bp}) overlaps Section 9 (frontend-engineer: ${fp})`;
        problems.push(msg);
        scopeConflicts.push({
          path: `${bp} <-> ${fp}`,
          paths: [bp, fp],
          owners: ['backend-engineer', 'frontend-engineer'],
          source: 'sections-8-9',
        });
      }
    }
  }

  // Validate Section 11 shared files against Section 8/9: readers must NOT claim write scope.
  for (const sh of shared) {
    const otherOwner = sh.owner === 'backend-engineer' ? 'frontend-engineer' : 'backend-engineer';
    const otherPaths = otherOwner === 'backend-engineer' ? backendScope.paths : frontendScope.paths;
    for (const op of otherPaths) {
      if (pathsOverlap(sh.path, op, pathOpts)) {
        problems.push(`Section 11 assigns write ownership of "${sh.path}" to ${sh.owner}, conflicting with ${otherOwner} write path "${op}"`);
        scopeConflicts.push({
          path: `${sh.path} <-> ${op}`,
          paths: [sh.path, op],
          owners: [sh.owner, otherOwner],
          source: 'section-11-conflict',
        });
      }
    }
  }

  const permittedWritePaths = {
    'backend-engineer': [
      ...backendScope.paths,
      ...shared.filter((s) => s.owner === 'backend-engineer').map((s) => s.path),
    ],
    'frontend-engineer': [
      ...frontendScope.paths,
      ...shared.filter((s) => s.owner === 'frontend-engineer').map((s) => s.path),
    ],
  };

  return {
    hasCanonicalOwnership: backendScope.explicit || frontendScope.explicit || explicitShared,
    backendExclusive: backendScope.paths,
    frontendExclusive: frontendScope.paths,
    shared,
    permittedWritePaths,
    scopeConflicts,
    problems,
  };
}

// Deterministic parser for explicit, revision-bound dependencies inside Section 12,
// unified with canonical ownership (Sections 8, 9, 11) and strict API readiness (Section 7).
function parseContractDependencies(contractMarkdown, { caseInsensitivePaths = defaultCaseInsensitivePaths() } = {}) {
  const sec12 = extractSectionBody(contractMarkdown, 12);
  const sec7 = extractSectionBody(contractMarkdown, 7);
  const apiEval = evaluateApiReadiness(sec7);
  const apiReadiness = apiEval.status;
  const apiAgreed = (apiReadiness === 'AGREED' && apiEval.complete) || apiReadiness === 'NOT_APPLICABLE';
  const ownership = parseCanonicalOwnership(contractMarkdown, { caseInsensitivePaths });

  const specialistDeps = {};
  const tasks = [];
  const problems = [...ownership.problems, ...(apiEval.problems || [])];
  const seenTaskIds = new Map();
  const seenSpecialistDeclarations = new Set();
  let mode = null;
  let hasExplicitSpecialistDeps = false;
  let hasExplicitTasks = false;
  const pathOpts = { caseInsensitive: caseInsensitivePaths };

  for (const rawLine of lf(sec12).split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#/.test(line)) { mode = null; continue; }
    if (/^Specialist dependencies:\s*$/i.test(line)) {
      mode = 'specialist';
      hasExplicitSpecialistDeps = true;
      continue;
    }
    if (/^Task graph:\s*$/i.test(line)) {
      mode = 'task';
      hasExplicitTasks = true;
      continue;
    }
    if (!/^[-*]/.test(line)) {
      if (/^[A-Z][A-Za-z /]+:\s*/.test(line)) mode = null;
      continue;
    }
    const content = line.replace(/^[-*]\s+/, '').trim();
    if (mode === 'specialist' && content.includes('|')) {
      const parts = content.split('|').map((s) => s.trim());
      const agent = parts[0].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
      if (!PHASE_1_SPECIALISTS.has(agent)) {
        problems.push(`specialist dependency names unsupported or unknown specialist "${agent}"`);
        continue;
      }
      if (seenSpecialistDeclarations.has(agent)) {
        problems.push(`duplicate specialist dependency declaration for ${agent}`);
        continue;
      }
      seenSpecialistDeclarations.add(agent);
      const depPart = parts.slice(1).find((p) => /^deps?\s*:/i.test(p));
      const deps = parseListField(depPart ? depPart.replace(/^deps?\s*:/i, '') : '');
      const seenSpecDeps = new Set();
      for (const d of deps) {
        if (seenSpecDeps.has(d)) problems.push(`specialist ${agent} lists duplicate dependency "${d}"`);
        seenSpecDeps.add(d);
        if (!ROUTING_AGENTS.has(d)) {
          problems.push(`specialist dependency for ${agent} references unknown agent "${d}"`);
        } else if (!PHASE_1_SPECIALISTS.has(d)) {
          problems.push(`specialist ${agent} cannot depend on non-Phase-1 agent "${d}"`);
        }
        if (d === agent) problems.push(`specialist ${agent} cannot depend on itself`);
      }
      specialistDeps[agent] = deps;
    } else if (mode === 'task' && content.includes('|')) {
      const cleanContent = content.replace(/^`+|`+$/g, '').trim();
      const parts = cleanContent.split('|').map((s) => s.trim());
      if (parts.length < 3) {
        problems.push(`malformed task graph row "${content}"`);
        continue;
      }
      const id = parts[0].replace(/^`|`$/g, '').trim();
      const canonicalId = normalizeTaskId(id);
      const owner = parts[1].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
      if (!canonicalId) { problems.push(`task graph row missing task ID "${content}"`); continue; }
      if (seenTaskIds.has(canonicalId)) {
        const prevId = seenTaskIds.get(canonicalId);
        problems.push(prevId === id
          ? `duplicate task ID "${id}"`
          : `duplicate task ID "${id}" (conflicts with "${prevId}" after normalization)`);
        continue;
      }
      seenTaskIds.set(canonicalId, id);
      if (!ROUTING_AGENTS.has(owner)) {
        problems.push(`task ${id} names unknown owner agent "${owner}"`);
      } else if (!WORKER_AGENTS.includes(owner)) {
        problems.push(`task ${id} owner "${owner}" is unsupported in Task graph (supported: backend-engineer, frontend-engineer; use Specialist dependencies for Phase 1 specialists)`);
      }
      const TASK_FIELD_ALIASES = {
        dep: 'deps',
        deps: 'deps',
        path: 'paths',
        paths: 'paths',
        ac: 'ac',
        acs: 'ac',
        check: 'check',
        completion: 'check',
        reason: 'reason',
      };
      const fields = {};
      const seenFieldSources = new Map();
      for (const seg of parts.slice(2)) {
        const kv = /^([a-zA-Z_-]+)\s*:\s*(.*)$/.exec(seg);
        if (!kv) {
          problems.push(`task ${id} has malformed segment "${seg}" (expected key: value)`);
          continue;
        }
        const rawKey = kv[1].toLowerCase();
        const canonicalKey = TASK_FIELD_ALIASES[rawKey] || rawKey;
        if (Object.prototype.hasOwnProperty.call(fields, canonicalKey)) {
          const prevKey = seenFieldSources.get(canonicalKey);
          problems.push(prevKey === rawKey
            ? `task ${id} declares duplicate "${canonicalKey}" field`
            : `task ${id} declares duplicate "${canonicalKey}" field via aliases "${prevKey}" and "${rawKey}"`);
          continue;
        }
        seenFieldSources.set(canonicalKey, rawKey);
        fields[canonicalKey] = kv[2].trim();
      }
      const deps = parseListField(fields.deps || '');
      const seenTaskDeps = new Set();
      for (const d of deps) {
        const dCanon = normalizeTaskId(d);
        if (seenTaskDeps.has(dCanon)) problems.push(`task ${id} lists duplicate dependency "${d}"`);
        seenTaskDeps.add(dCanon);
      }
      const hasPathsField = Object.prototype.hasOwnProperty.call(fields, 'paths');
      const rawPathsVal = (fields.paths !== undefined ? fields.paths : '').trim();
      let nonWriting = false;
      const reason = (fields.reason || '').trim();
      let paths = [];
      if (!hasPathsField) {
        problems.push(`task ${id} is missing required paths: declaration (declare concrete paths or "paths: none | reason: ...")`);
      } else if (!rawPathsVal) {
        problems.push(`task ${id} has empty paths: declaration`);
      } else if (isPlaceholderValue(rawPathsVal)) {
        problems.push(`task ${id} has placeholder paths "${rawPathsVal}"`);
      } else if (/^(?:none|n\/a|not[_\s-]?applicable)$/i.test(rawPathsVal)) {
        if (!reason || isPlaceholderValue(reason) || /^(?:none|n\/a|not[_\s-]?applicable)$/i.test(reason)) {
          problems.push(`task ${id} declares paths: none without an explicit non-writing reason (add "| reason: ...")`);
        } else {
          nonWriting = true;
        }
      } else {
        paths = parseListField(rawPathsVal);
        if (paths.length === 0) {
          problems.push(`task ${id} has no concrete paths declared`);
        }
      }
      const acs = parseListField(fields.ac || '');
      const check = (fields.check || '').trim();
      if (!check) problems.push(`task ${id} is missing a completion check (check:)`);
      const seenTaskPaths = new Set();
      for (const p of paths) {
        if (isPlaceholderValue(p)) {
          problems.push(`task ${id} has placeholder path "${p}"`);
          continue;
        }
        const normP = normalizeRelPath(p, pathOpts);
        if (!normP) {
          problems.push(`task ${id} has invalid path "${p}"`);
        } else {
          if (seenTaskPaths.has(normP)) {
            problems.push(`task ${id} declares duplicate path "${p}"`);
            continue;
          }
          seenTaskPaths.add(normP);
          if (ownership.hasCanonicalOwnership && WORKER_AGENTS.includes(owner)) {
            // Verify task write path is within canonical permitted write scope (Sections 8/9/11).
            const sharedReaderMatch = ownership.shared.find((sh) => pathsOverlap(p, sh.path, pathOpts) && sh.owner !== owner);
            if (sharedReaderMatch) {
              problems.push(`task ${id} (${owner}) writes to shared path "${p}" owned by ${sharedReaderMatch.owner}`);
            } else {
              const allowed = ownership.permittedWritePaths[owner] || [];
              if (allowed.length === 0) {
                problems.push(`task ${id} (${owner}) has no canonical write paths declared in Sections 8, 9, or 11`);
              } else if (!pathWithinScope(p, allowed, pathOpts)) {
                problems.push(`task ${id} (${owner}) path "${p}" is outside canonical write scope (${allowed.join(', ')})`);
              }
            }
          }
        }
      }
      tasks.push({ id, canonicalId, owner, deps, paths, nonWriting, reason, acs, check });
    }
  }

  // Detect cycles in Specialist dependencies.
  const specVisit = new Map();
  function dfsSpecCycle(agent) {
    const st = specVisit.get(agent) || 0;
    if (st === 1) return true;
    if (st === 2) return false;
    specVisit.set(agent, 1);
    for (const d of specialistDeps[agent] || []) {
      if (PHASE_1_SPECIALISTS.has(d) && dfsSpecCycle(d)) return true;
    }
    specVisit.set(agent, 2);
    return false;
  }
  for (const agent of Object.keys(specialistDeps)) {
    if (dfsSpecCycle(agent)) {
      problems.push(`circular specialist dependency detected involving ${agent}`);
      break;
    }
  }

  // Validate task dependency references, phase boundaries, and cycles.
  const phaseRank = (owner) => {
    if (owner === 'pm-architect') return 1;
    if (PHASE_1_SPECIALISTS.has(owner)) return 1;
    if (WORKER_AGENTS.includes(owner)) return 2;
    if (owner === 'spec-compliance-reviewer' || owner === 'quality-unslop-reviewer') return 3;
    if (owner === 'qa-engineer') return 4;
    return 99;
  };
  const taskMap = new Map(tasks.map((t) => [normalizeTaskId(t.id), t]));
  for (const t of tasks) {
    const tCanon = normalizeTaskId(t.id);
    for (const dep of t.deps) {
      const depCanon = normalizeTaskId(dep);
      if (depCanon === tCanon) problems.push(`task ${t.id} cannot depend on itself`);
      else if (!taskMap.has(depCanon)) problems.push(`task ${t.id} depends on unknown task "${dep}"`);
      else {
        const depTask = taskMap.get(depCanon);
        if (phaseRank(t.owner) < phaseRank(depTask.owner)) {
          problems.push(`task ${t.id} (${t.owner}) cannot depend on later-phase task ${dep} (${depTask.owner})`);
        }
      }
    }
  }
  const visitState = new Map();
  function dfsCycle(canonId) {
    const st = visitState.get(canonId) || 0;
    if (st === 1) return true;
    if (st === 2) return false;
    visitState.set(canonId, 1);
    const node = taskMap.get(canonId);
    if (node) {
      for (const dep of node.deps) {
        const depCanon = normalizeTaskId(dep);
        if (taskMap.has(depCanon) && dfsCycle(depCanon)) return true;
      }
    }
    visitState.set(canonId, 2);
    return false;
  }
  for (const t of tasks) {
    if (dfsCycle(normalizeTaskId(t.id))) {
      problems.push(`circular dependency detected involving task ${t.id}`);
      break;
    }
  }

  // Collect ALL cross-worker dependency edges (never overwrite to a single edge).
  const crossWorkerDependencies = [];
  const workerTasks = tasks.filter((t) => WORKER_AGENTS.includes(t.owner));
  for (const t of workerTasks) {
    for (const depId of t.deps) {
      const depTask = taskMap.get(normalizeTaskId(depId));
      if (depTask && WORKER_AGENTS.includes(depTask.owner) && depTask.owner !== t.owner) {
        crossWorkerDependencies.push({
          from: t.owner,
          taskId: t.id,
          dependsOn: depTask.owner,
          depTaskId: depTask.id,
          check: depTask.check,
        });
      }
    }
  }

  // Collect ALL overlapping path conflicts between distinct workers (same file or ancestor/descendant).
  const sharedFileConflicts = [];
  const seenConflictKeys = new Set();
  for (let i = 0; i < workerTasks.length; i += 1) {
    for (let j = i + 1; j < workerTasks.length; j += 1) {
      const ta = workerTasks[i];
      const tb = workerTasks[j];
      if (ta.owner === tb.owner) continue;
      for (const pa of ta.paths) {
        for (const pb of tb.paths) {
          if (pathsOverlap(pa, pb, { caseInsensitive: caseInsensitivePaths })) {
            const na = normalizeRelPath(pa, { caseInsensitive: caseInsensitivePaths });
            const nb = normalizeRelPath(pb, { caseInsensitive: caseInsensitivePaths });
            const key = [ta.owner, tb.owner, na, nb].sort().join('|');
            if (!seenConflictKeys.has(key)) {
              seenConflictKeys.add(key);
              sharedFileConflicts.push({
                path: na === nb ? na : `${pa} <-> ${pb}`,
                paths: [pa, pb],
                owners: [ta.owner, tb.owner],
                tasks: [ta.id, tb.id],
              });
            }
          }
        }
      }
    }
  }

  // Merge Section 8/9/11 scope conflicts into sharedFileConflicts so the scheduler sees them even if omitted from Task graph.
  for (const sc of ownership.scopeConflicts) {
    sharedFileConflicts.push(sc);
  }

  return {
    hasExplicitSpecialistDeps,
    hasExplicitTasks,
    specialistDeps,
    tasks,
    ownership,
    problems,
    apiReadiness,
    apiExplicit: apiEval.explicit,
    apiComplete: apiEval.complete,
    apiMissing: apiEval.missing,
    apiReason: apiEval.reason,
    apiAgreed,
    crossWorkerDependencies,
    crossWorkerDependency: crossWorkerDependencies[0] || null,
    sharedFileConflicts,
    sharedFileConflict: sharedFileConflicts[0] || null,
  };
}

function validateDependencyState(deps, state) {
  const problems = [...(deps.problems || [])];
  const routingMap = (state && state.routing && state.routing.present)
    ? new Map(state.routing.rows.map((r) => [r.name, r.decision]))
    : null;

  // Fail closed when canonical ownership is declared but a required/active worker has an empty write scope
  // (unless every declared task for that worker is explicitly non-writing).
  if (deps.ownership && deps.ownership.hasCanonicalOwnership) {
    for (const worker of WORKER_AGENTS) {
      const routedRequired = routingMap ? routingMap.get(worker) === 'REQUIRED' : false;
      const workerTasks = (deps.tasks || []).filter((t) => t.owner === worker);
      const hasWritingTasks = workerTasks.some((t) => !t.nonWriting);
      const onlyNonWritingTasks = workerTasks.length > 0 && !hasWritingTasks;
      const isActive = (routedRequired && !onlyNonWritingTasks) || hasWritingTasks;
      const isNA = routingMap ? routingMap.get(worker) === 'NOT_APPLICABLE' : false;
      if (isActive && !isNA && (deps.ownership.permittedWritePaths[worker] || []).length === 0) {
        problems.push(`required worker ${worker} has empty canonical write paths`);
      }
    }
  }

  // Strict per-task identity, owner matching, and dependency-order verification between
  // Workflow State `Tasks:` and Section 12 `Task graph:` using canonical Task ID normalization.
  if (deps.hasExplicitTasks && state && Array.isArray(state.tasks) && state.tasks.length > 0) {
    const taskDefMap = new Map((deps.tasks || []).map((t) => [normalizeTaskId(t.id), t]));
    const taskStateMap = new Map(state.tasks.map((t) => [normalizeTaskId(t.id), t]));
    const agentStatusMap = new Map((state.agents || []).map((a) => [a.name.toLowerCase(), a.status]));
    for (const row of state.tasks) {
      const def = taskDefMap.get(normalizeTaskId(row.id));
      if (!def) {
        problems.push(`Workflow State task "${row.id}" is not declared in Section 12 Task graph`);
        continue;
      }
      if (!row.owner) {
        problems.push(`Workflow State task "${row.id}" is missing owner`);
      } else if (row.owner !== def.owner) {
        problems.push(`Workflow State task "${row.id}" owner "${row.owner}" does not match Task graph owner "${def.owner}"`);
      }
      if (row.status === 'COMPLETED' || row.status === 'IN_PROGRESS') {
        for (const depId of def.deps || []) {
          const depCanon = normalizeTaskId(depId);
          const depDef = taskDefMap.get(depCanon);
          if (!depDef) continue;
          const depRow = taskStateMap.get(depCanon);
          const depOwnerStatus = agentStatusMap.get(depDef.owner.toLowerCase()) || 'NOT_STARTED';
          if (depOwnerStatus === 'COMPLETED' || depOwnerStatus === 'NOT_APPLICABLE') continue;
          if (depRow && depRow.status !== 'COMPLETED' && depRow.status !== 'NOT_APPLICABLE') {
            problems.push(`Workflow State task "${row.id}" cannot be ${row.status} while prerequisite task "${depId}" is ${depRow.status}`);
          }
        }
      }
    }
  }

  if (!routingMap) return problems;
  for (const [agent, depList] of Object.entries(deps.specialistDeps || {})) {
    if (routingMap.get(agent) === 'NOT_APPLICABLE') continue;
    for (const dep of depList) {
      if (routingMap.get(dep) === 'NOT_APPLICABLE') {
        problems.push(`${agent} depends on ${dep}, which is marked NOT_APPLICABLE in routing`);
      }
    }
  }
  const taskMap = new Map((deps.tasks || []).map((t) => [normalizeTaskId(t.id), t]));
  for (const t of deps.tasks || []) {
    if (routingMap.get(t.owner) === 'NOT_APPLICABLE') continue;
    for (const depId of t.deps) {
      const depTask = taskMap.get(normalizeTaskId(depId));
      if (depTask && routingMap.get(depTask.owner) === 'NOT_APPLICABLE') {
        problems.push(`task ${t.id} (${t.owner}) depends on task ${depId} whose owner ${depTask.owner} is NOT_APPLICABLE`);
      }
    }
  }
  return problems;
}

function parseWorkflowState(contractMarkdown) {
  const src = lf(contractMarkdown);
  const idx = src.search(/^###\s+Workflow State\b/m);
  const block = idx === -1 ? src : src.slice(idx);

  const getField = (name) => {
    const m = new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(block);
    return m ? m[1].trim() : null;
  };

  const phase = getField('Phase');
  const contractRevision = getField('Contract revision');
  const approvalRaw = getField('Approval');
  const platform = getField('Platform');
  const modeRaw = getField('Mode');
  const profileRaw = getField('Profile');
  const riskRaw = getField('Risk');
  const selectionRaw = getField('Selection');
  const discovery = getField('Discovery');
  const reuse = getField('Reuse');
  const tokenUsage = getField('Token usage');
  const modeValue = modeRaw ? modeRaw.split(/[\s|]+/)[0].toLowerCase() : 'standard';
  const modeValid = VALID_MODES.has(modeValue);
  const mode = modeValid ? modeValue : null;
  const profileValue = profileRaw ? profileRaw.split(/[\s|]+/)[0].toUpperCase() : null;
  const profileValid = !profileRaw || VALID_PROFILES.has(profileValue);
  const profile = profileValid ? profileValue : null;
  const effectiveProfile = profile || 'FULL';
  const riskValue = riskRaw ? riskRaw.split(/[\s|]+/)[0].toUpperCase() : null;
  const riskValid = !riskRaw || VALID_RISK_LEVELS.has(riskValue);
  const risk = riskValid ? riskValue : null;
  const effectiveRisk = risk || (effectiveProfile === 'FULL' ? 'HIGH' : 'LOW');
  const selectionMode = selectionRaw ? selectionRaw.split(/[\s|]+/)[0].toLowerCase() : 'auto';

  const agents = [];
  const agentProblems = [];
  const seenAgents = new Set();
  const tasks = [];
  const taskProblems = [];
  const seenTaskRows = new Map();
  const findings = [];
  const artifacts = {};
  const artifactProblems = [];
  let artifactsPresent = false;
  const routing = { present: false, rows: [] };
  let activeList = null;

  function pushAgentRow(rawRow) {
    const parts = rawRow.split('|').map((s) => s.trim());
    if (parts.length < 5) return;
    const rawName = parts[0].replace(/^[-*]\s+/, '').replace(/^`|`$/g, '').trim();
    if (/^<name>$/i.test(rawName)) return;
    const passMatch = /\(\s*pass\s*(\d+)\s*\)/i.exec(rawName);
    const baseName = rawName
      .replace(/^ship-feature:/i, '')
      .replace(/\s*\(\s*pass\s*\d+\s*\)\s*/i, '')
      .trim();
    const normName = passMatch && passMatch[1] === '2' ? `${baseName}-pass-2` : baseName;
    const key = normName.toLowerCase();
    if (seenAgents.has(key)) {
      agentProblems.push(`duplicate agent row for ${normName}`);
    }
    seenAgents.add(key);
    agents.push({
      name: normName,
      id: parts[1],
      started: parts[2],
      ended: parts[3],
      status: parts[4].split(/\s+/)[0],
      mode: parts[5] || 'unknown',
    });
  }

  function pushFindingRow(rawRow) {
    const parts = rawRow.split('|').map((s) => s.trim());
    if (parts.length < 4) return;
    const id = parts[0].replace(/^[-*]\s+/, '').trim();
    if (/^<id>$/i.test(id)) return;
    findings.push({ id, severity: parts[1], owner: parts[2], status: parts[3] });
  }

  function pushRoutingRow(rawRow) {
    const parts = rawRow.split('|').map((s) => s.trim());
    if (parts.length < 2) return;
    const name = parts[0]
      .replace(/^[-*]\s+/, '')
      .replace(/^`|`$/g, '')
      .replace(/^ship-feature:/i, '')
      .trim();
    if (!name || /^<agent>$/i.test(name)) return;
    routing.rows.push({
      name,
      decision: parts[1].toUpperCase(),
      reason: parts.slice(2).join(' | ').trim(),
    });
  }

  const VALID_ARTIFACT_KINDS = new Set(['research-report', 'ui-ux-spec', 'seo-spec']);

  function recordArtifact(kind, status, detail) {
    if (Object.prototype.hasOwnProperty.call(artifacts, kind)) {
      artifactProblems.push(`duplicate artifact row for ${kind}`);
      return;
    }
    if (!VALID_STATUSES.has(status)) {
      artifactProblems.push(`artifact ${kind} has unknown status "${status}"`);
    }
    const shaToken = /\bsha256:([^\s|,;)]*)/i.exec(detail || '');
    if (shaToken && !/^[a-f0-9]{6,64}$/i.test(shaToken[1])) {
      artifactProblems.push(`artifact ${kind} has malformed sha256 hash "${shaToken[0]}"`);
    }
    artifacts[kind] = { status, detail };
  }

  function cleanStatusToken(raw) {
    return String(raw || '').split(/\s+/)[0].replace(/[;,:.()]+$/, '');
  }

  function pushArtifactRow(rawRow) {
    const rest = rawRow.replace(/^[-*]\s+/, '').trim();
    if (!rest || rest.includes('<status>')) return;
    const segs = rest.split('|').map((s) => s.trim()).filter(Boolean);
    if (segs.length >= 2) {
      const first = segs[0].replace(/^`|`$/g, '').toLowerCase();
      if (VALID_ARTIFACT_KINDS.has(first)) {
        recordArtifact(first, cleanStatusToken(segs[1]), segs.slice(1).join(' | '));
        return;
      }
      let matchedAny = false;
      for (const seg of segs) {
        const kv = /^(research-report|ui-ux-spec|seo-spec)\s*[:=]?\s*(.+)$/i.exec(seg);
        if (kv) {
          matchedAny = true;
          recordArtifact(kv[1].toLowerCase(), cleanStatusToken(kv[2]), kv[2]);
        }
      }
      if (!matchedAny) {
        artifactProblems.push(`unknown artifact "${segs[0]}"`);
      }
      return;
    }
    const kv = /^(research-report|ui-ux-spec|seo-spec)\s*[:=]\s*(.+)$/i.exec(rest);
    if (kv) {
      recordArtifact(kv[1].toLowerCase(), cleanStatusToken(kv[2]), kv[2]);
    } else {
      artifactProblems.push(`malformed artifact row "${rest}"`);
    }
  }

  function pushTaskRow(rawRow) {
    const parts = rawRow.split('|').map((s) => s.trim());
    if (parts.length < 3) return;
    const id = parts[0].replace(/^[-*]\s+/, '').replace(/^`|`$/g, '').trim();
    if (!id || /^<id>$/i.test(id)) return;
    const owner = parts[1].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
    const status = parts[2].split(/\s+/)[0];
    const scope = parts.slice(3).join(' | ').trim();
    const key = normalizeTaskId(id);
    if (seenTaskRows.has(key)) {
      const prevId = seenTaskRows.get(key);
      taskProblems.push(prevId === id
        ? `duplicate task status row for ${id}`
        : `duplicate task status row for ${id} (conflicts with ${prevId} after normalization)`);
    }
    seenTaskRows.set(key, id);
    if (!owner) {
      taskProblems.push(`task ${id} has empty owner`);
    }
    if (!VALID_STATUSES.has(status)) {
      taskProblems.push(`task ${id} has unknown status "${status}"`);
    }
    tasks.push({ id, owner, status, scope });
  }

  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (!line || line === '```') { activeList = null; continue; }
    let m;
    if ((m = /^Agents?:\s*(.*)$/i.exec(line))) {
      activeList = 'agents';
      if (m[1] && m[1].includes('|')) pushAgentRow(m[1]);
      continue;
    }
    if ((m = /^Tasks?:\s*(.*)$/i.exec(line))) {
      activeList = 'tasks';
      if (m[1] && m[1].includes('|')) pushTaskRow(m[1]);
      continue;
    }
    if ((m = /^Review findings?:\s*(.*)$/i.exec(line))) {
      activeList = 'findings';
      if (m[1] && m[1].includes('|')) pushFindingRow(m[1]);
      continue;
    }
    if ((m = /^Routing:\s*(.*)$/i.exec(line))) {
      activeList = 'routing';
      routing.present = true;
      if (m[1] && m[1].includes('|')) pushRoutingRow(m[1]);
      continue;
    }
    if ((m = /^Artifacts?:\s*(.*)$/i.exec(line))) {
      activeList = 'artifacts';
      artifactsPresent = true;
      if (m[1]) pushArtifactRow(m[1]);
      continue;
    }
    if (/^[A-Z][A-Za-z /]+:\s*/.test(line)) {
      activeList = null;
      continue;
    }
    if (activeList === 'agents' && line.includes('|')) pushAgentRow(line);
    else if (activeList === 'tasks' && line.includes('|')) pushTaskRow(line);
    else if (activeList === 'findings' && line.includes('|')) pushFindingRow(line);
    else if (activeList === 'routing' && line.includes('|')) pushRoutingRow(line);
    else if (activeList === 'artifacts' && (line.includes('|') || /^[-*]/.test(line))) pushArtifactRow(line);
  }

  const computedRevision = computeContractRevision(src);
  let approval = { state: 'pending', approvedRevision: null, raw: approvalRaw };
  if (approvalRaw) {
    if (/^approved\b/i.test(approvalRaw)) {
      const revMatch = /\b(rev-[a-f0-9]{6,12})\b/i.exec(approvalRaw);
      approval = {
        state: 'approved',
        approvedRevision: revMatch ? revMatch[1].toLowerCase() : null,
        raw: approvalRaw,
      };
    } else if (/^invalidated\b/i.test(approvalRaw)) {
      approval = { state: 'invalidated', approvedRevision: null, raw: approvalRaw };
    }
  }

  const recordedRevMatch = contractRevision ? /\b(rev-[a-f0-9]{6,12})\b/i.exec(contractRevision) : null;
  const recordedRevision = recordedRevMatch ? recordedRevMatch[1].toLowerCase() : null;
  const contractDrifted = Boolean(recordedRevision && recordedRevision !== computedRevision);
  // Fail closed: an approved line without a revision proves nothing, a missing
  // current revision cannot be compared, and any mismatch needs new approval.
  const revisionMismatch = Boolean(
    approval.state === 'approved'
    && (
      !approval.approvedRevision
      || !recordedRevision
      || approval.approvedRevision !== computedRevision
      || recordedRevision !== computedRevision
    )
  );

  const dependencies = parseContractDependencies(src);
  const tokenTelemetry = parseTokenTelemetry(block);

  return {
    phase,
    phaseValid: VALID_PHASES.has(phase),
    platform,
    mode,
    modeRaw,
    modeValid,
    profile,
    profileRaw,
    profileValid,
    effectiveProfile,
    risk,
    riskRaw,
    riskValid,
    effectiveRisk,
    selectionMode,
    discovery,
    reuse,
    tokenUsage,
    tokenTelemetry,
    recordedRevision,
    computedRevision,
    contractDrifted,
    approval,
    approvalValidForCurrentRevision: approval.state === 'approved' && !revisionMismatch,
    revisionMismatch,
    agents,
    agentProblems,
    tasks,
    taskProblems,
    artifacts,
    artifactsPresent,
    artifactProblems,
    routing,
    dependencies,
    findings,
  };
}

// Parse per-agent Token telemetry rows from Workflow State without fabricating missing data.
// Format:
//   Token telemetry:
//   - pm-architect | input: 12000 | output: 1500 | cached: 4000 | total: 13500 | model: gemini-4-neon-medium
//   - researcher | NOT AVAILABLE
function parseTokenTelemetry(wsText) {
  const src = lf(wsText || '');
  const lines = src.split('\n');
  let inBlock = false;
  const agents = [];
  const unavailableAgents = [];
  const problems = [];
  const warnings = [];
  const calculatedTotalAgents = [];
  const seenAgents = new Set();
  let sumInput = 0;
  let sumOutput = 0;
  let sumCached = 0;
  let sumTotal = 0;
  let hasInput = false;
  let hasOutput = false;
  let hasCached = false;
  let hasTotal = false;

  const parseOptInt = (raw) => {
    if (raw === undefined || raw === null) return null;
    const cleaned = String(raw).trim();
    if (!cleaned || /^(?:not[_\s-]?available|n\/a|none|null|-)$/i.test(cleaned)) return null;
    const n = Number(cleaned.replace(/,/g, ''));
    return Number.isInteger(n) && n >= 0 ? n : NaN;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!inBlock) {
      if (/^Token\s+telemetry:\s*$/i.test(trimmed)) {
        inBlock = true;
      }
      continue;
    }
    if (!trimmed) continue;
    if (/^[A-Za-z][A-Za-z0-9 _-]*:\s*/.test(trimmed) && !/^[-*]/.test(trimmed)) {
      inBlock = false;
      continue;
    }
    if (!/^[-*]/.test(trimmed)) continue;
    const content = trimmed.replace(/^[-*]\s+/, '').trim();
    const parts = content.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) {
      problems.push(`malformed token telemetry row "${content}"`);
      continue;
    }
    const agent = parts[0].replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
    if (!ALL_AGENT_IDS.has(agent)) {
      problems.push(`unknown agent "${agent}" in token telemetry`);
      continue;
    }
    if (seenAgents.has(agent)) {
      problems.push(`duplicate token telemetry row for agent "${agent}"`);
      continue;
    }
    seenAgents.add(agent);
    if (parts.length === 2 && /^(?:not[_\s-]?available|n\/a|unavailable)$/i.test(parts[1])) {
      unavailableAgents.push(agent);
      agents.push({
        agent,
        available: false,
        inputTokens: null,
        outputTokens: null,
        cachedTokens: null,
        totalTokens: null,
        model: null,
      });
      continue;
    }
    const kv = {};
    for (const seg of parts.slice(1)) {
      const m = /^([a-zA-Z _-]+)\s*:\s*(.+)$/.exec(seg);
      if (m) kv[m[1].trim().toLowerCase()] = m[2].trim();
    }
    const inputTokens = parseOptInt(kv.input ?? kv['input tokens'] ?? kv.input_tokens);
    const outputTokens = parseOptInt(kv.output ?? kv['output tokens'] ?? kv.output_tokens);
    const cachedTokens = parseOptInt(kv.cached ?? kv['cached tokens'] ?? kv.cache_read_tokens ?? kv.cached_tokens);
    let totalTokens = parseOptInt(kv.total ?? kv['total tokens'] ?? kv.total_tokens);
    const model = kv.model || null;
    if ([inputTokens, outputTokens, cachedTokens, totalTokens].some((v) => Number.isNaN(v))) {
      problems.push(`invalid non-integer token count for agent "${agent}"`);
      continue;
    }
    if (totalTokens === null && inputTokens !== null && outputTokens !== null) {
      totalTokens = inputTokens + outputTokens;
      calculatedTotalAgents.push(agent);
    } else if (totalTokens !== null && inputTokens !== null && outputTokens !== null && totalTokens !== inputTokens + outputTokens) {
      // Not an error: whether the declared total includes cache reads or thinking depends on the runtime, which a declared row does not say.
      warnings.push(`agent "${agent}" declares total ${totalTokens} but input + output is ${inputTokens + outputTokens}; cache semantics unknown`);
    }
    if ((inputTokens !== null || outputTokens !== null || cachedTokens !== null || totalTokens !== null) && !model) {
      warnings.push(`agent "${agent}" declares tokens without a model`);
    }
    const rowAvailable = inputTokens !== null || outputTokens !== null || cachedTokens !== null || totalTokens !== null;
    if (!rowAvailable) unavailableAgents.push(agent);
    if (inputTokens !== null) { sumInput += inputTokens; hasInput = true; }
    if (outputTokens !== null) { sumOutput += outputTokens; hasOutput = true; }
    if (cachedTokens !== null) { sumCached += cachedTokens; hasCached = true; }
    if (totalTokens !== null) { sumTotal += totalTokens; hasTotal = true; }
    agents.push({
      agent,
      available: rowAvailable,
      inputTokens,
      outputTokens,
      cachedTokens,
      totalTokens,
      model,
    });
  }

  // COMPLETE only when every declared agent reported input and output and nothing was rejected; otherwise the totals are a lower bound.
  const availableCount = agents.filter((a) => a.available).length;
  const cacheRows = agents.filter((a) => a.available && a.cachedTokens !== null).length;
  const gaps = [];
  if (hasCached && cacheRows < availableCount) gaps.push(`cached tokens declared by ${cacheRows} of ${availableCount} agents; the cached total is a lower bound`);
  const rowsLackingCounts = agents.filter((a) => a.available && (a.inputTokens === null || a.outputTokens === null)).length;
  const completeness = availableCount === 0
    ? 'NONE'
    : (availableCount === agents.length && rowsLackingCounts === 0 && problems.length === 0 && gaps.length === 0 ? 'COMPLETE' : 'PARTIAL');
  return {
    present: agents.length > 0,
    available: hasInput || hasOutput || hasCached || hasTotal,
    completeness,
    totalsComplete: completeness === 'COMPLETE',
    gaps,
    agents,
    unavailableAgents,
    totals: {
      inputTokens: hasInput ? sumInput : null,
      outputTokens: hasOutput ? sumOutput : null,
      cachedTokens: hasCached ? sumCached : null,
      totalTokens: hasTotal ? sumTotal : null,
    },
    problems,
    warnings,
    // Declared by the agent in Workflow State, not read from the provider: never a verified benchmark metric.
    provenance: 'agent-declared',
    verified: false,
    cacheSemantics: 'UNKNOWN',
    calculatedTotalAgents,
  };
}

// Extract real per-step token telemetry from an Antigravity or Claude Code JSONL transcript.
// Returns available: false with null totals when the transcript does not expose token data.
// opts.sessionId: when given, records from another session are rejected, not summed.
function extractTranscriptTelemetry(jsonlText, opts = {}) {
  const lines = lf(jsonlText || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const sums = { input: 0, output: 0, cached: 0 };
  const has = { input: false, output: false, cached: false };
  const seenIds = new Set();
  const problems = [];
  let turns = 0;
  let aggregates = 0;
  let duplicatesSkipped = 0;
  let invalidLines = 0;
  let model = null;
  let incompleteTurns = 0;
  let unidentified = 0;
  let outOfScope = 0;
  let unscoped = 0;
  let untagged = 0;
  let cacheRecords = 0;
  const sessions = new Set();

  for (const line of lines) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      invalidLines += 1;
      continue;
    }
    if (!rec || typeof rec !== 'object') continue;
    const u = rec.usage && typeof rec.usage === 'object' ? rec.usage : rec;
    const pick = (...keys) => {
      for (const k of keys) {
        if (u[k] === undefined || u[k] === null) continue;
        if (Number.isInteger(u[k]) && u[k] >= 0) return u[k];
        problems.push(`invalid ${k} ${JSON.stringify(u[k])}`);
        return null;
      }
      return null;
    };
    const inp = pick('input_tokens');
    const out = pick('output_tokens');
    const cac = pick('cache_read_tokens', 'cache_read_input_tokens');
    if (inp === null && out === null && cac === null) continue;
    const session = rec.session_id ?? rec.sessionId ?? null;
    if (opts.sessionId && session === null) {
      // A record that names no session cannot be shown to belong to the requested one.
      unscoped += 1;
      continue;
    }
    if (opts.sessionId && String(session) !== String(opts.sessionId)) {
      outOfScope += 1;
      continue;
    }
    if (session !== null) sessions.add(String(session)); else untagged += 1;
    // The same event written twice is counted once. Identity is session + agent + type + id, so equal ids in two sessions stay distinct.
    const id = rec.id ?? rec.message?.id ?? rec.step_index ?? null;
    if (id !== null) {
      const key = [session ?? '', rec.agent_id ?? rec.agentId ?? '', rec.type || '', id].join(':');
      if (seenIds.has(key)) { duplicatesSkipped += 1; continue; }
      seenIds.add(key);
    } else {
      unidentified += 1;
    }
    if (inp === null || out === null) incompleteTurns += 1;
    if (cac !== null) cacheRecords += 1;
    if (rec.type === 'result' || rec.aggregate === true) aggregates += 1; else turns += 1;
    if (!model && (rec.model || u.model)) model = String(rec.model || u.model);
    if (inp !== null) { sums.input += inp; has.input = true; }
    if (out !== null) { sums.output += out; has.output = true; }
    if (cac !== null) { sums.cached += cac; has.cached = true; }
  }

  const available = has.input || has.output || has.cached;
  // An aggregate record already contains the per-turn usage; adding both would count it twice.
  const mixed = aggregates > 0 && turns > 0;
  if (mixed) problems.push('aggregate and per-turn usage records are both present; they overlap, so no total is reported');
  if (outOfScope > 0) problems.push(`${outOfScope} record(s) from another session were excluded`);
  // Gaps make the total a lower bound or unscoped; they do not make the input invalid, so they do not change the CLI exit code.
  const gaps = [];
  if (unscoped > 0) gaps.push(`${unscoped} record(s) carry no session id and were excluded from the requested session`);
  if (!opts.sessionId && sessions.size > 0 && untagged > 0) gaps.push(`${untagged} record(s) carry no session id while others do; the total is not scoped to one session`);
  if (unidentified > 0) gaps.push(`${unidentified} record(s) have no id, so a duplicated line cannot be detected`);
  if (has.cached && cacheRecords < turns + aggregates) gaps.push(`cache-read reported by ${cacheRecords} of ${turns + aggregates} records; cachedTokens is a lower bound`);
  if (sessions.size > 1) problems.push(`records span ${sessions.size} sessions; the total is not scoped to one session`);
  // Without an id a duplicated line cannot be told from a second turn, so it is counted; the count is reported, not hidden.
  const complete = available && !mixed && invalidLines === 0 && problems.length === 0 && gaps.length === 0 && incompleteTurns === 0;
  const report = (v, flag) => (flag && !mixed ? v : null);
  return {
    available: available && !mixed,
    partial: mixed || invalidLines > 0 || problems.length > 0 || gaps.length > 0,
    completeness: !available || mixed ? 'NONE' : (complete ? 'COMPLETE' : 'PARTIAL'),
    totalsComplete: complete,
    incompleteTurns,
    unidentifiedRecords: unidentified,
    outOfScopeRecords: outOfScope,
    unscopedRecords: unscoped,
    gaps,
    sessions: [...sessions],
    model,
    turns: turns + aggregates,
    inputTokens: report(sums.input, has.input),
    outputTokens: report(sums.output, has.output),
    cachedTokens: report(sums.cached, has.cached),
    // Calculated here as input + output; it is not a provider-reported total and says nothing about cache or thinking.
    totalTokens: report(sums.input + sums.output, has.input && has.output),
    totalTokensSource: 'calculated: input + output',
    provenance: 'runtime-transcript',
    cacheSemantics: 'UNKNOWN',
    duplicatesSkipped,
    invalidLines,
    problems,
  };
}

function checkSpecialistConsistency({ contract, research, uiux, seo }) {
  const contradictions = [];
  const validations = {};

  if (research !== undefined && research !== null) {
    validations.research = validateArtifact('research-report', research);
    if (!validations.research.ok) contradictions.push(...validations.research.errors);
  }
  if (uiux !== undefined && uiux !== null) {
    validations.uiux = validateArtifact('ui-ux-spec', uiux);
    if (!validations.uiux.ok) contradictions.push(...validations.uiux.errors);
  }
  if (seo !== undefined && seo !== null) {
    validations.seo = validateArtifact('seo-spec', seo);
    if (!validations.seo.ok) contradictions.push(...validations.seo.errors);
  }

  // Route alignment when both UI/UX and SEO are active (not NOT_APPLICABLE).
  if (validations.uiux && !validations.uiux.notApplicable && validations.seo && !validations.seo.notApplicable) {
    const uiRoutes = new Set(validations.uiux.routes || []);
    for (const seoRoute of validations.seo.routes || []) {
      if (uiRoutes.size > 0 && !uiRoutes.has(seoRoute)) {
        contradictions.push(`SEO public route "${seoRoute}" is missing from UI/UX spec routes (${[...uiRoutes].join(', ')})`);
      }
    }
  }

  // Contract must cite active specialist specs and not duplicate AC IDs across specs.
  if (contract) {
    const src = lf(contract);
    if (validations.research && !validations.research.notApplicable && !src.includes('docs/research-report.md')) {
      contradictions.push('task-contract.md does not cite active docs/research-report.md');
    }
    if (validations.uiux && !validations.uiux.notApplicable && !src.includes('docs/ui-ux-spec.md')) {
      contradictions.push('task-contract.md does not cite active docs/ui-ux-spec.md');
    }
    if (validations.seo && !validations.seo.notApplicable && !src.includes('docs/seo-spec.md')) {
      contradictions.push('task-contract.md does not cite active docs/seo-spec.md');
    }
    // Every specialist criterion the contract cites must exist in the spec.
    for (const [prefix, validation, label] of [
      ['AC-UX', validations.uiux, 'ui-ux-spec'],
      ['AC-SEO', validations.seo, 'seo-spec'],
    ]) {
      if (!validation || validation.notApplicable) continue;
      const defined = new Set(validation.acIds || []);
      const cited = new Set([...src.matchAll(new RegExp(`\\b${prefix}-\\d+\\b`, 'g'))].map((m) => m[0]));
      for (const id of cited) {
        if (!defined.has(id)) contradictions.push(`task-contract.md cites ${id}, which is missing from ${label}`);
      }
    }
  }

  // Duplicate AC IDs across distinct specialist files.
  const seenAc = new Map();
  for (const [label, v] of Object.entries(validations)) {
    for (const id of v.acIds || []) {
      if (seenAc.has(id)) {
        contradictions.push(`Duplicate acceptance criterion ID ${id} in ${seenAc.get(id)} and ${label}`);
      } else {
        seenAc.set(id, label);
      }
    }
  }

  return { ok: contradictions.length === 0, contradictions, validations };
}

const SPECIALIST_ARTIFACTS = [
  { agent: 'researcher', file: 'docs/research-report.md', kind: 'research-report', action: 'RUN_RESEARCHER' },
  { agent: 'ui-ux-designer', file: 'docs/ui-ux-spec.md', kind: 'ui-ux-spec', action: 'RUN_UI_UX' },
  { agent: 'seo-specialist', file: 'docs/seo-spec.md', kind: 'seo-spec', action: 'RUN_SEO' },
];
const MANDATORY_COMPLETE_AGENTS = ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];
const WORKER_AGENTS = ['backend-engineer', 'frontend-engineer'];
const CLOSED_FINDING_STATUS = /^(closed|fixed|resolved|pre-existing|accepted)$/i;

function findAgent(state, name) {
  return state.agents.find((a) => a.name === name) || null;
}

function readWorkspaceFile(workspaceDir, rel) {
  const full = path.join(workspaceDir, ...rel.split('/'));
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
}

function recordedArtifactHash(state, kind) {
  const row = state.artifacts && state.artifacts[kind];
  if (!row) return null;
  const match = /sha256:([a-f0-9]{6,64})/i.exec(row.detail || '');
  return match ? match[1].toLowerCase() : null;
}

function routingDecision(state, agentName) {
  if (!state.routing || !state.routing.present) return null;
  const row = state.routing.rows.find((r) => r.name === agentName);
  return row ? row.decision : null;
}

function mandatoryAgentsForState(state) {
  const profile = state && state.effectiveProfile ? state.effectiveProfile : 'FULL';
  const risk = state && state.effectiveRisk ? state.effectiveRisk : 'HIGH';
  if (profile === 'FULL' || risk === 'HIGH' || risk === 'CRITICAL') return MANDATORY_AGENTS;
  return [];
}

// Deterministic routing audit. Mandatory agents for the active profile/risk are
// REQUIRED; an agent marked NOT_APPLICABLE must say why; an agent that was
// spawned despite being NOT_APPLICABLE (or recorded NOT_APPLICABLE while
// REQUIRED) is a conflict. A contract without a Routing block keeps the legacy
// rules for compatibility.
function routingProblems(state, { terminal = false } = {}) {
  const problems = [];
  if (!state.routing || !state.routing.present) return problems;
  const requiredByPolicy = new Set(mandatoryAgentsForState(state));
  const fullProfile = !state.effectiveProfile || state.effectiveProfile === 'FULL';
  const seen = new Set();
  const agentsByName = new Map(state.agents.map((a) => [a.name, a]));
  for (const row of state.routing.rows) {
    if (seen.has(row.name)) {
      problems.push(`routing lists ${row.name} more than once`);
      continue;
    }
    seen.add(row.name);
    if (!ROUTING_AGENTS.has(row.name)) {
      problems.push(`routing names unknown agent "${row.name}"`);
      continue;
    }
    if (!ROUTING_DECISIONS.has(row.decision)) {
      problems.push(`routing decision for ${row.name} must be REQUIRED or NOT_APPLICABLE, found "${row.decision}"`);
      continue;
    }
    if (requiredByPolicy.has(row.name) && row.decision !== 'REQUIRED') {
      problems.push(`mandatory agent ${row.name} cannot be ${row.decision}`);
    }
    if (row.decision === 'NOT_APPLICABLE' && !row.reason) {
      problems.push(`routing marks ${row.name} NOT_APPLICABLE without a reason`);
    }
    const agent = agentsByName.get(row.name);
    if (agent) {
      if (row.decision === 'NOT_APPLICABLE' && agent.status !== 'NOT_STARTED' && agent.status !== 'NOT_APPLICABLE') {
        problems.push(`${row.name} is NOT_APPLICABLE in routing but recorded as ${agent.status}; do not spawn an inapplicable agent`);
      }
      if (row.decision === 'REQUIRED' && agent.status === 'NOT_APPLICABLE') {
        problems.push(`${row.name} is REQUIRED in routing but recorded NOT_APPLICABLE`);
      }
    }
  }
  if (fullProfile) {
    for (const name of [...MANDATORY_AGENTS, ...OPTIONAL_ROUTING_AGENTS]) {
      if (!seen.has(name)) problems.push(`routing plan has no row for ${name}`);
    }
  }
  if (terminal) {
    for (const row of state.routing.rows) {
      if (row.decision !== 'REQUIRED') continue;
      if (fullProfile && !OPTIONAL_ROUTING_AGENTS.includes(row.name)) continue;
      const agent = agentsByName.get(row.name);
      if (!agent) problems.push(`required agent ${row.name} has no recorded run`);
      else if (agent.status !== 'COMPLETED') problems.push(`required agent ${row.name} is ${agent.status}, not COMPLETED`);
    }
  }
  return problems;
}

function hashRequiredForState(state, kind) {
  return Boolean(
    state.modeRaw
    || (state.routing && state.routing.present)
    || state.artifactsPresent
    || (state.artifacts && state.artifacts[kind]),
  );
}

function routingReason(state, agentName) {
  if (!state.routing || !state.routing.present) return '';
  const row = state.routing.rows.find((r) => r.name === agentName);
  return row ? (row.reason || '').trim() : '';
}

function artifactHasReason(art) {
  if (!art || !art.detail) return false;
  const remainder = art.detail
    .replace(/^NOT_APPLICABLE\b/i, '')
    .replace(/^[\s|:-]+/, '')
    .trim();
  return remainder.length > 0;
}

// Structured two-way agent <-> artifact integrity check for every specialist.
// Enforces status consistency in both directions, never silently skips missing
// files or missing/malformed hashes on modern contracts, and keeps content
// validation separate from hash integrity.
function inspectSpecialistArtifacts(state, workspaceDir, { validateContent = false } = {}) {
  const issues = [];
  for (const problem of state.artifactProblems || []) {
    issues.push({ action: 'BLOCKED_INVALID_ARTIFACT', message: problem, agent: null });
  }
  for (const spec of SPECIALIST_ARTIFACTS) {
    const row = findAgent(state, spec.agent);
    const art = state.artifacts && state.artifacts[spec.kind] ? state.artifacts[spec.kind] : null;
    const enforceArtifactRow = hashRequiredForState(state, spec.kind);

    // Direction 1: artifact row exists without a matching agent row.
    if (!row) {
      if (art && art.status !== 'NOT_STARTED') {
        issues.push({
          action: 'BLOCKED_INVALID_ARTIFACT',
          message: `artifact ${spec.kind} is ${art.status} but agent ${spec.agent} is not recorded`,
          agent: spec.agent,
        });
      }
      continue;
    }

    // Direction 2: NOT_APPLICABLE agent must agree with artifact record and carry a reason.
    if (row.status === 'NOT_APPLICABLE') {
      if (art) {
        if (art.status !== 'NOT_APPLICABLE') {
          issues.push({
            action: 'BLOCKED_INVALID_ARTIFACT',
            message: `${spec.agent} is NOT_APPLICABLE but artifact ${spec.kind} is ${art.status}`,
            agent: spec.agent,
          });
        } else if (!artifactHasReason(art) && !routingReason(state, spec.agent)) {
          issues.push({
            action: 'BLOCKED_INVALID_ARTIFACT',
            message: `artifact ${spec.kind} is NOT_APPLICABLE without a recorded reason`,
            agent: spec.agent,
          });
        }
      }
      continue;
    }

    // Direction 3: FAILED or BLOCKED agent cannot have a COMPLETED artifact.
    if (row.status === 'FAILED' || row.status === 'BLOCKED') {
      if (art && art.status === 'COMPLETED') {
        issues.push({
          action: 'BLOCKED_INVALID_ARTIFACT',
          message: `${spec.agent} is ${row.status} but artifact ${spec.kind} is COMPLETED`,
          agent: spec.agent,
        });
      }
      continue;
    }

    // Direction 4: NOT_STARTED / IN_PROGRESS / INTERRUPTED agent cannot claim COMPLETED artifact.
    if (row.status !== 'COMPLETED') {
      if (art && art.status === 'COMPLETED') {
        issues.push({
          action: 'BLOCKED_INVALID_ARTIFACT',
          message: `${spec.agent} is ${row.status} but artifact ${spec.kind} is COMPLETED`,
          agent: spec.agent,
        });
      }
      continue;
    }

    // Direction 5: COMPLETED agent requires consistent COMPLETED artifact, existing file, valid hash, and valid content.
    if (art && art.status !== 'COMPLETED') {
      issues.push({
        action: 'BLOCKED_INVALID_ARTIFACT',
        message: `${spec.agent} is COMPLETED but artifact ${spec.kind} is ${art.status}`,
        agent: spec.agent,
      });
    } else if (!art && enforceArtifactRow) {
      issues.push({
        action: 'BLOCKED_MISSING_ARTIFACT',
        message: `${spec.agent} is COMPLETED but Artifacts has no row for ${spec.kind}`,
        agent: spec.agent,
      });
    }

    const content = readWorkspaceFile(workspaceDir, spec.file);
    if (!content) {
      issues.push({
        action: 'BLOCKED_MISSING_ARTIFACT',
        message: `${spec.file} is missing though ${spec.agent} is COMPLETED`,
        agent: spec.agent,
      });
      continue;
    }
    const recorded = recordedArtifactHash(state, spec.kind);
    if (!recorded) {
      if (enforceArtifactRow) {
        issues.push({
          action: 'BLOCKED_MISSING_ARTIFACT_HASH',
          message: `${spec.file} is COMPLETED without a valid recorded sha256 hash`,
          agent: spec.agent,
        });
      }
    } else {
      const current = sha256Short(content);
      if (current !== recorded) {
        issues.push({
          action: 'BLOCKED_STALE_ARTIFACT',
          message: `${spec.file} is stale (recorded sha256:${recorded}, current sha256:${current}); rerun ${spec.agent}`,
          agent: spec.agent,
        });
      }
    }
    if (validateContent) {
      const validation = validateArtifact(spec.kind, content);
      if (validation.notApplicable) {
        issues.push({
          action: 'BLOCKED_INVALID_ARTIFACT',
          message: `${spec.file} says NOT_APPLICABLE though ${spec.agent} is COMPLETED`,
          agent: spec.agent,
        });
      } else if (!validation.ok) {
        issues.push({
          action: 'BLOCKED_INVALID_ARTIFACT',
          message: `${spec.file} is invalid: ${validation.errors.slice(0, 3).join('; ')}`,
          agent: spec.agent,
        });
      }
    }
  }
  return issues;
}

// A recorded artifact hash proves the specialist report the contract cites has
// not changed since it was accepted. Missing files, missing hashes on modern
// contracts, malformed/duplicate artifact rows, and hash mismatches all fail closed.
function staleArtifactProblems(state, workspaceDir) {
  return inspectSpecialistArtifacts(state, workspaceDir).map((issue) => issue.message);
}

function specialistDeclaredDeps(state, agentName, options = {}) {
  const depsObj = state && state.dependencies;
  if (depsObj && depsObj.hasExplicitSpecialistDeps && Object.prototype.hasOwnProperty.call(depsObj.specialistDeps, agentName)) {
    return { mode: 'explicit', deps: depsObj.specialistDeps[agentName] };
  }
  if (agentName === 'seo-specialist') {
    const deps = [];
    if (options.seoDependsOnUiUx !== false) deps.push('ui-ux-designer');
    if (seoExplicitlyDependsOnResearch(state, options)) deps.push('researcher');
    return { mode: 'conservative-legacy', deps };
  }
  return { mode: depsObj && depsObj.hasExplicitSpecialistDeps ? 'explicit' : 'conservative-legacy', deps: [] };
}

function specialistDependsTransitively(state, fromAgent, targetAgent, visited = new Set()) {
  if (visited.has(fromAgent)) return false;
  visited.add(fromAgent);
  const deps = specialistDeclaredDeps(state, fromAgent).deps;
  if (deps.includes(targetAgent)) return true;
  return deps.some((d) => PHASE_1_SPECIALISTS.has(d) && specialistDependsTransitively(state, d, targetAgent, visited));
}

function isPermittedParallelPair(aName, bName, state) {
  if (aName === bName) return false;
  const pair = new Set([aName, bName]);

  // Phase 3 reviewers are an independent parallel pair only in/after Phase 3 (never in Phase 1/2/gate).
  if (pair.has('spec-compliance-reviewer') && pair.has('quality-unslop-reviewer')) {
    return !state || !state.phase || ['PHASE_3', 'PHASE_4', 'DONE'].includes(state.phase);
  }

  // Phase 2 workers are permitted in parallel only in/after Phase 2 when no shared-file conflict,
  // API/DTO is agreed, and any cross-worker dependency is either absent or explicitly satisfied per-task.
  if (pair.has('backend-engineer') && pair.has('frontend-engineer')) {
    if (state && state.phase && !['PHASE_2', 'PHASE_3', 'PHASE_4', 'DONE'].includes(state.phase)) {
      return false;
    }
    const deps = state && state.dependencies;
    if (deps) {
      if ((deps.sharedFileConflicts && deps.sharedFileConflicts.length > 0) || !deps.apiAgreed) {
        return false;
      }
      const edges = deps.crossWorkerDependencies || [];
      if (edges.length > 0) {
        const taskRowMap = new Map((state.tasks || []).map((t) => [normalizeTaskId(t.id), t]));
        const allSatisfiedPerTask = edges.every((e) => {
          const row = taskRowMap.get(normalizeTaskId(e.depTaskId));
          return Boolean(row && row.owner === e.dependsOn && row.status === 'COMPLETED');
        });
        if (!allSatisfiedPerTask) return false;
      }
    }
    return true;
  }

  // Phase 1 specialists: permitted in parallel only if NEITHER directly or transitively depends on the other.
  if (PHASE_1_SPECIALISTS.has(aName) && PHASE_1_SPECIALISTS.has(bName)) {
    return !specialistDependsTransitively(state, aName, bName)
      && !specialistDependsTransitively(state, bName, aName);
  }

  return false;
}

function parseTimestampMs(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === '-' || /^pending$/i.test(s)) return null;
  // Require complete ISO-8601 date-time with explicit timezone (Z or +/-HH:MM or +/-HHMM).
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  // Reject calendar rollover such as 2026-02-31.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

function computeActiveUnionMs(intervals) {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  let total = 0;
  let curStart = sorted[0].startMs;
  let curEnd = sorted[0].endMs;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].startMs <= curEnd) {
      curEnd = Math.max(curEnd, sorted[i].endMs);
    } else {
      total += curEnd - curStart;
      curStart = sorted[i].startMs;
      curEnd = sorted[i].endMs;
    }
  }
  return total + (curEnd - curStart);
}

// Compute actual execution durations and verified parallel overlaps strictly from
// complete ISO-8601 timestamps with explicit timezones recorded in Workflow State.
// Never fabricates durations, never counts NOT_APPLICABLE as executed work, and
// separates permitted parallel overlaps from unexpected cross-phase overlaps.
function computeTiming(state) {
  const perAgent = [];
  const intervals = [];
  const invalidIntervals = [];
  const seenNames = new Set();
  const duplicateAgents = [...(state.agentProblems || [])];
  let agentsExecuted = 0;

  for (const agent of state.agents || []) {
    const key = agent.name.toLowerCase();
    if (seenNames.has(key)) {
      invalidIntervals.push({ name: agent.name, reason: 'duplicate agent row excluded from timing statistics' });
      continue;
    }
    seenNames.add(key);

    if (!agent.status || agent.status === 'NOT_STARTED' || agent.status === 'NOT_APPLICABLE') {
      continue;
    }
    agentsExecuted += 1;

    const rawStart = agent.started ? String(agent.started).trim() : '';
    const rawEnd = agent.ended ? String(agent.ended).trim() : '';
    const startMs = parseTimestampMs(rawStart);
    const endMs = parseTimestampMs(rawEnd);

    let reason = null;
    if (startMs === null || endMs === null) {
      reason = 'missing or invalid ISO-8601 timestamp with timezone';
    } else if (endMs < startMs) {
      reason = 'end timestamp is earlier than start timestamp';
    }

    const valid = reason === null;
    const durationMs = valid ? endMs - startMs : null;
    perAgent.push({
      name: agent.name,
      status: agent.status,
      started: rawStart || null,
      ended: rawEnd || null,
      durationMs,
      valid,
    });
    if (valid) {
      intervals.push({ name: agent.name, startMs, endMs, durationMs });
    } else {
      invalidIntervals.push({ name: agent.name, started: rawStart || null, ended: rawEnd || null, reason });
    }
  }

  const overlappingPairs = [];
  const allowedParallelPairs = [];
  const unexpectedOverlaps = [];
  for (let i = 0; i < intervals.length; i += 1) {
    for (let j = i + 1; j < intervals.length; j += 1) {
      const a = intervals[i];
      const b = intervals[j];
      if (a.startMs < b.endMs && b.startMs < a.endMs) {
        const pair = [a.name, b.name];
        overlappingPairs.push(pair);
        if (isPermittedParallelPair(a.name, b.name, state)) allowedParallelPairs.push(pair);
        else unexpectedOverlaps.push(pair);
      }
    }
  }

  if (intervals.length === 0) {
    return {
      available: false,
      status: 'NOT AVAILABLE',
      source: 'orchestrator-recorded-timestamps',
      agentsExecuted,
      wallClockMs: null,
      sumAgentMs: null,
      activeUnionMs: null,
      parallelVerified: false,
      overlappingPairs: [],
      allowedParallelPairs: [],
      unexpectedOverlaps: [],
      longestAgent: null,
      invalidIntervals,
      duplicateAgents,
      perAgent,
    };
  }

  const minStart = Math.min(...intervals.map((x) => x.startMs));
  const maxEnd = Math.max(...intervals.map((x) => x.endMs));
  const sumAgentMs = intervals.reduce((acc, x) => acc + x.durationMs, 0);
  const activeUnionMs = computeActiveUnionMs(intervals);
  const longest = intervals.reduce((best, x) => (x.durationMs > best.durationMs ? x : best), intervals[0]);

  return {
    available: true,
    status: 'AVAILABLE',
    source: 'orchestrator-recorded-timestamps',
    agentsExecuted,
    wallClockMs: maxEnd - minStart,
    sumAgentMs,
    activeUnionMs,
    parallelVerified: allowedParallelPairs.length > 0 && unexpectedOverlaps.length === 0,
    overlappingPairs,
    allowedParallelPairs,
    unexpectedOverlaps,
    longestAgent: { name: longest.name, durationMs: longest.durationMs },
    invalidIntervals,
    duplicateAgents,
    perAgent,
  };
}

// Detect lifecycle anomalies for IN_PROGRESS agents (missing native execution handle
// or long-running interval). Elapsed time alone is NEVER treated as proof a process
// stopped and never triggers automatic relaunch.
function inspectLifecycleWarnings(state, { nowMs = Date.now(), staleThresholdMs = 30 * 60 * 1000 } = {}) {
  const warnings = [];
  for (const agent of state.agents || []) {
    if (agent.status !== 'IN_PROGRESS') continue;
    const handle = String(agent.id || '').trim();
    if (!handle || handle === '-' || /^pending$/i.test(handle)) {
      warnings.push(`${agent.name} is IN_PROGRESS with no valid native execution handle/id; verify host state before recovery`);
    }
    const startMs = parseTimestampMs(agent.started);
    if (startMs !== null && nowMs - startMs > staleThresholdMs) {
      const mins = Math.floor((nowMs - startMs) / 60000);
      warnings.push(`${agent.name} has been IN_PROGRESS for ${mins}m; verify host status (elapsed time alone does not prove termination)`);
    }
  }
  return warnings;
}

function seoExplicitlyDependsOnResearch(state, options = {}) {
  if (typeof options.seoDependsOnResearch === 'boolean') return options.seoDependsOnResearch;
  const seoReason = routingReason(state, 'seo-specialist');
  return /\b(?:depends?\s+on|requires?|after)\s+(?:research|researcher)\b/i.test(seoReason);
}

// Dependency-aware, fail-closed scheduler aligned with computeResumeAction.
// Never dispatches IN_PROGRESS, FAILED, BLOCKED, INTERRUPTED, or duplicate agents,
// enforces phase prerequisites (approval, revision, artifacts, reviews, findings),
// and starts SEO as soon as its real dependencies are satisfied without waiting on
// unrelated Research work.
function computeSchedule(state, workspaceDir = null, options = {}) {
  const lifecycleWarnings = inspectLifecycleWarnings(state, options);
  const mk = ({ phase = state.phase || 'UNKNOWN', decision, wave = null, agents = [], parallelEligible = false, waitingFor = [], blockedBy = [], reason = '', parallelReason = '', readyTasks = [], waitingDeps = [] }) => {
    const deps = state.dependencies || {};
    const dependencyMode = (deps.hasExplicitSpecialistDeps || deps.hasExplicitTasks) ? 'explicit' : 'conservative-legacy';
    return {
      phase,
      decision,
      wave,
      agents,
      parallelEligible,
      waitingFor,
      blockedBy,
      warnings: lifecycleWarnings,
      reason,
      explanation: {
        dependencyMode,
        parallelReason: parallelReason || (parallelEligible ? 'Independent agents with satisfied dependencies' : 'Single ready agent or serialized by dependency/gate'),
        approvalRequired: decision === 'WAIT_FOR_HUMAN_APPROVAL',
        ...(readyTasks.length > 0 ? { readyTasks } : {}),
        ...(waitingDeps.length > 0 ? { waitingDeps } : {}),
      },
    };
  };

  if (!state.phaseValid) {
    return mk({ decision: 'BLOCKED', blockedBy: [`unknown phase "${state.phase || ''}"`], reason: 'Workflow phase is unknown' });
  }
  if (state.phase === 'BLOCKED') {
    return mk({ decision: 'BLOCKED', blockedBy: ['Phase is BLOCKED'], reason: 'Workflow is currently BLOCKED' });
  }

  // Shared fail-closed global state checks (matching computeResumeAction).
  if (state.agentProblems && state.agentProblems.length > 0) {
    return mk({ decision: 'BLOCKED', blockedBy: state.agentProblems.slice(0, 4), reason: 'Duplicate or invalid agent rows' });
  }
  if (state.taskProblems && state.taskProblems.length > 0) {
    return mk({ decision: 'BLOCKED', blockedBy: state.taskProblems.slice(0, 4), reason: 'Duplicate or invalid Tasks status rows' });
  }
  const unknownAgent = (state.agents || []).find((a) => !VALID_STATUSES.has(a.status));
  if (unknownAgent) {
    return mk({ decision: 'BLOCKED', blockedBy: [`agent ${unknownAgent.name} has unknown status "${unknownAgent.status}"`], reason: 'Unknown agent status fails closed' });
  }
  if (state.modeRaw && !state.modeValid) {
    return mk({ decision: 'BLOCKED', blockedBy: [`unknown execution mode "${state.modeRaw}"`], reason: 'Invalid execution mode fails closed' });
  }
  if (state.profileRaw && !state.profileValid) {
    return mk({ decision: 'BLOCKED', blockedBy: [`unknown workflow profile "${state.profileRaw}"`], reason: 'Invalid workflow profile fails closed' });
  }
  if (state.riskRaw && !state.riskValid) {
    return mk({ decision: 'BLOCKED', blockedBy: [`unknown risk level "${state.riskRaw}"`], reason: 'Invalid risk classification fails closed' });
  }
  const rProblems = routingProblems(state);
  if (rProblems.length > 0) {
    return mk({ decision: 'BLOCKED', blockedBy: rProblems.slice(0, 4), reason: 'Routing plan conflict' });
  }
  if (state.artifactProblems && state.artifactProblems.length > 0) {
    return mk({ decision: 'BLOCKED', blockedBy: state.artifactProblems.slice(0, 4), reason: 'Invalid Artifacts block' });
  }
  const depProblems = state.dependencies ? validateDependencyState(state.dependencies, state) : [];
  if (depProblems.length > 0) {
    return mk({ decision: 'BLOCKED', blockedBy: depProblems.slice(0, 4), reason: 'Invalid contract dependency graph' });
  }

  const statusOf = (name) => {
    const row = findAgent(state, name);
    return row ? row.status : 'NOT_STARTED';
  };
  const isNotApplicable = (name) => {
    const planned = routingDecision(state, name);
    return planned === 'NOT_APPLICABLE' || statusOf(name) === 'NOT_APPLICABLE';
  };
  const isCompleted = (name) => statusOf(name) === 'COMPLETED';
  const isRunning = (name) => statusOf(name) === 'IN_PROGRESS';
  const isInterrupted = (name) => statusOf(name) === 'INTERRUPTED';
  const isFailedOrBlocked = (name) => statusOf(name) === 'FAILED' || statusOf(name) === 'BLOCKED';

  // Global FAILED/BLOCKED check for non-isolatable phases (or PM pass 1).
  // Phase 1 specialists and Phase 2 workers use dependency-aware failure isolation below.
  const globalFailedOrBlocked = (state.agents || []).find((a) => {
    if (a.status !== 'FAILED' && a.status !== 'BLOCKED') return false;
    if (state.phase === 'PHASE_1' && PHASE_1_SPECIALISTS.has(a.name)) return false;
    if (state.phase === 'PHASE_2' && WORKER_AGENTS.includes(a.name)) return false;
    return true;
  });
  if (globalFailedOrBlocked) {
    return mk({
      decision: 'BLOCKED',
      blockedBy: [`${globalFailedOrBlocked.name} is ${globalFailedOrBlocked.status}; explicit recovery required`],
      reason: `${globalFailedOrBlocked.name} is ${globalFailedOrBlocked.status}`,
    });
  }

  // Approval binding check for any approved record.
  if (state.approval.state === 'approved' && !state.approvalValidForCurrentRevision) {
    return mk({
      decision: 'BLOCKED',
      blockedBy: ['Approval is not bound to current contract revision; recheck specialists and re-approve'],
      reason: 'Stale or unbound approval blocks scheduling',
    });
  }

  // Artifact integrity checks when workspaceDir is available.
  if (workspaceDir && ['PHASE_2', 'PHASE_3', 'PHASE_4'].includes(state.phase)) {
    const issues = inspectSpecialistArtifacts(state, workspaceDir, { validateContent: true });
    if (issues.length > 0) {
      return mk({
        decision: 'BLOCKED',
        blockedBy: issues.map((i) => i.message).slice(0, 4),
        reason: 'Specialist artifact integrity check failed',
      });
    }
  }

  if (state.phase === 'DONE') {
    if (workspaceDir) {
      const terminalProblems = validateTerminalState(state, workspaceDir);
      if (terminalProblems.length > 0) {
        return mk({ decision: 'BLOCKED', wave: 'DONE', blockedBy: terminalProblems.slice(0, 4), reason: 'Terminal DONE state is invalid' });
      }
    }
    return mk({ decision: 'NO_WORK', wave: 'DONE', reason: 'Workflow completed' });
  }

  if (state.phase === 'AWAITING_APPROVAL') {
    if (workspaceDir) {
      const gate = validatePhaseOneGate(state, workspaceDir);
      if (!gate.ok) {
        return mk({ decision: 'BLOCKED', wave: '1F_GATE', blockedBy: [gate.reason], reason: 'Phase 1 gate validation failed' });
      }
    }
    return mk({ decision: 'WAIT_FOR_HUMAN_APPROVAL', wave: '1F_GATE', waitingFor: ['human-approval'], reason: 'Human approval required before Phase 2' });
  }

  if (state.phase === 'PHASE_1') {
    if (workspaceDir) {
      const p1Issues = inspectSpecialistArtifacts(state, workspaceDir).filter((i) => i.action !== 'BLOCKED_STALE_ARTIFACT');
      if (p1Issues.length > 0) {
        return mk({ decision: 'BLOCKED', wave: 'PHASE_1', blockedBy: p1Issues.map((i) => i.message).slice(0, 4), reason: 'Phase 1 artifact consistency failed' });
      }
    }
    if (isInterrupted('pm-architect')) {
      return mk({ decision: 'BLOCKED', wave: '1A', blockedBy: ['pm-architect is INTERRUPTED; explicit recovery decision required'], reason: 'Interrupted agent requires recovery decision' });
    }
    if (isRunning('pm-architect')) {
      return mk({ decision: 'WAIT', wave: '1A', waitingFor: ['pm-architect'], reason: 'Waiting for pm-architect pass 1 to finish' });
    }
    if (!isCompleted('pm-architect')) {
      return mk({ decision: 'RUN', wave: '1A', agents: ['pm-architect'], reason: 'Run PM & Architect pass 1' });
    }

    const specialists = ['researcher', 'ui-ux-designer', 'seo-specialist'];
    const interruptedSpec = specialists.find((name) => !isNotApplicable(name) && isInterrupted(name));
    if (interruptedSpec) {
      return mk({
        decision: 'BLOCKED',
        wave: '1_SPECIALISTS',
        blockedBy: [`${interruptedSpec} is INTERRUPTED; explicit recovery decision required`],
        reason: 'Interrupted specialist requires explicit recovery decision',
      });
    }

    const ready = [];
    const running = [];
    const failedOrBlocked = [];

    for (const name of specialists) {
      if (isNotApplicable(name) || isCompleted(name)) continue;
      if (isFailedOrBlocked(name)) {
        failedOrBlocked.push(`${name} is ${statusOf(name)}`);
        continue;
      }
      if (isRunning(name)) {
        running.push(name);
        continue;
      }
      const specDeps = specialistDeclaredDeps(state, name, options);
      const blockedDep = specDeps.deps.find((dep) => isFailedOrBlocked(dep));
      if (blockedDep) {
        failedOrBlocked.push(`${name} blocked by ${blockedDep} (${statusOf(blockedDep)})`);
        continue;
      }
      const unmet = specDeps.deps.filter((dep) => !isNotApplicable(dep) && !isCompleted(dep));
      if (unmet.length === 0) {
        ready.push(name);
      }
    }

    if (ready.length > 0) {
      const wave = ready.length === 1 && ready[0] === 'seo-specialist' ? '1_WAVE_2' : '1_WAVE_1';
      return mk({
        decision: 'RUN',
        wave,
        agents: ready,
        parallelEligible: ready.length > 1,
        waitingFor: running,
        blockedBy: failedOrBlocked,
        reason: ready.length > 1
          ? `Launch independent specialists in parallel: ${ready.join(', ')}`
          : `Launch ready specialist: ${ready[0]}`,
      });
    }

    if (failedOrBlocked.length > 0 && running.length === 0) {
      return mk({
        decision: 'BLOCKED',
        wave: '1_SPECIALISTS',
        blockedBy: failedOrBlocked,
        reason: 'Required specialist failed or is blocked; cannot proceed to consolidation or approval',
      });
    }

    if (running.length > 0) {
      return mk({
        decision: 'WAIT',
        wave: '1_SPECIALISTS',
        waitingFor: running,
        blockedBy: failedOrBlocked,
        reason: `Waiting for running specialist(s): ${running.join(', ')}`,
      });
    }

    const anySpecialistCompleted = specialists.some((name) => isCompleted(name));
    if (anySpecialistCompleted) {
      if (isInterrupted('pm-architect-pass-2')) {
        return mk({ decision: 'BLOCKED', wave: '1E', blockedBy: ['pm-architect-pass-2 is INTERRUPTED; explicit recovery decision required'], reason: 'Interrupted PM pass 2 requires recovery decision' });
      }
      if (isRunning('pm-architect-pass-2')) {
        return mk({ decision: 'WAIT', wave: '1E', waitingFor: ['pm-architect-pass-2'], reason: 'Waiting for pm-architect pass 2' });
      }
      if (!isCompleted('pm-architect-pass-2')) {
        return mk({ decision: 'RUN', wave: '1E', agents: ['pm-architect-pass-2'], reason: 'Consolidate completed specialist reports' });
      }
    }

    if (workspaceDir) {
      const gate = validatePhaseOneGate(state, workspaceDir);
      if (!gate.ok) {
        return mk({ decision: 'BLOCKED', wave: '1F_GATE', blockedBy: [gate.reason], reason: 'Phase 1 gate validation failed' });
      }
    }
    return mk({ decision: 'WAIT_FOR_HUMAN_APPROVAL', wave: '1F_GATE', waitingFor: ['human-approval'], reason: 'Phase 1 ready for Human Approval Gate' });
  }

  if (state.phase === 'PHASE_2') {
    if (!state.approvalValidForCurrentRevision) {
      return mk({
        decision: 'BLOCKED',
        wave: '2_WORKERS',
        blockedBy: ['Phase 2 requires recorded human approval for the current contract revision'],
        reason: 'Unapproved contract cannot enter Phase 2',
      });
    }
    for (const worker of WORKER_AGENTS) {
      if (!isNotApplicable(worker) && isInterrupted(worker)) {
        return mk({
          decision: 'BLOCKED',
          wave: '2_WORKERS',
          blockedBy: [`${worker} is INTERRUPTED; inspect diff and ask user before re-spawning`],
          reason: 'Interrupted worker requires explicit user decision',
        });
      }
    }
    const deps = state.dependencies || {};
    const edges = deps.crossWorkerDependencies || [];
    const conflicts = deps.sharedFileConflicts || [];
    const running = WORKER_AGENTS.filter((name) => !isNotApplicable(name) && isRunning(name));
    const failedWorkers = WORKER_AGENTS.filter((name) => !isNotApplicable(name) && isFailedOrBlocked(name));
    const candidates = WORKER_AGENTS.filter((name) => !isNotApplicable(name) && !isCompleted(name) && !isRunning(name) && !isFailedOrBlocked(name));

    const blockedReasons = failedWorkers.map((w) => `${w} is ${statusOf(w)}; explicit recovery required`);
    const waitingDeps = [];
    let ready = [];
    let parallelReason = '';

    // Helper: a cross-worker prerequisite task is satisfied if its owning agent is COMPLETED/NOT_APPLICABLE
    // OR if that exact prerequisite task ID is explicitly recorded as COMPLETED in Workflow State `Tasks:`
    // with the EXACT matching owner declared in `Task graph:`.
    const taskRowMap = new Map((state.tasks || []).map((t) => [normalizeTaskId(t.id), t]));
    const isEdgeSatisfied = (edge) => {
      if (isCompleted(edge.dependsOn) || isNotApplicable(edge.dependsOn)) return true;
      const row = taskRowMap.get(normalizeTaskId(edge.depTaskId));
      return Boolean(row && row.owner === edge.dependsOn && row.status === 'COMPLETED');
    };
    const failedTaskEdgeReason = (edge) => {
      const row = taskRowMap.get(normalizeTaskId(edge.depTaskId));
      if (row && ['FAILED', 'BLOCKED', 'INTERRUPTED'].includes(row.status)) {
        return `${edge.from}(${edge.taskId}) blocked by prerequisite task ${edge.dependsOn}(${edge.depTaskId}) which is ${row.status}`;
      }
      return null;
    };

    // Evaluate EVERY candidate against the full active Phase 2 set (running + failed/blocked + other candidates).
    for (const worker of candidates) {
      // 1. Check ALL cross-worker dependency edges where this worker is the dependent.
      const unmetEdges = edges.filter((e) => e.from === worker && !isEdgeSatisfied(e));
      if (unmetEdges.length > 0) {
        const desc = unmetEdges.map((e) => `${e.from}(${e.taskId}) depends on ${e.dependsOn}(${e.depTaskId})`).join('; ');
        parallelReason = `Serialized: ${desc}`;
        waitingDeps.push(...unmetEdges.map((e) => `${e.taskId}->${e.depTaskId}`));
        for (const e of unmetEdges) {
          const taskFail = failedTaskEdgeReason(e);
          if (taskFail) blockedReasons.push(taskFail);
        }
        if (unmetEdges.some((e) => isFailedOrBlocked(e.dependsOn))) {
          blockedReasons.push(`${worker} blocked by failed/blocked dependency: ${desc}`);
        }
        continue;
      }

      // 2. Check active path-overlap conflicts against any currently RUNNING worker (P0 fix: applies even when candidates.length === 1).
      const activeConflicts = conflicts.filter((c) => c.owners.includes(worker) && c.owners.some((o) => o !== worker && isRunning(o)));
      if (activeConflicts.length > 0) {
        const pathsDesc = activeConflicts.map((c) => c.path).join(', ');
        blockedReasons.push(`Active path conflict between ${worker} and running worker on: ${pathsDesc}`);
        parallelReason = `Blocked: active ownership conflict on ${pathsDesc}`;
        continue;
      }

      // 3. Check API/DTO readiness when Backend is not yet COMPLETED (applies even when Backend is IN_PROGRESS and only Frontend is ready).
      if (worker === 'frontend-engineer' && !isNotApplicable('backend-engineer') && !isCompleted('backend-engineer') && deps.apiAgreed === false) {
        parallelReason = `Serialized: API/DTO contract is ${deps.apiReadiness} (${deps.apiReason})`;
        if (isFailedOrBlocked('backend-engineer')) {
          blockedReasons.push(`frontend-engineer blocked because API/DTO is ${deps.apiReadiness} and backend-engineer is ${statusOf('backend-engineer')}`);
        }
        continue;
      }

      // 4. Failure isolation safety: if the other worker is FAILED/BLOCKED, allow this worker to run ONLY when
      // explicit Task graph proves disjoint paths and zero dependency (conservative fail-closed on legacy contracts).
      if (failedWorkers.length > 0) {
        const conflictWithFailed = conflicts.some((c) => c.owners.includes(worker) && c.owners.some((o) => failedWorkers.includes(o)));
        if (!deps.hasExplicitTasks || conflictWithFailed) {
          if (conflictWithFailed) blockedReasons.push(`${worker} shares paths with failed/blocked worker`);
          continue;
        }
      }

      ready.push(worker);
    }

    // 5. If both workers are still ready to launch together, check shared-file conflicts between them.
    if (ready.length > 1 && conflicts.length > 0) {
      const pathsDesc = conflicts.map((c) => c.path).join(', ');
      ready = [ready[0]];
      parallelReason = `Serialized: shared file conflict on ${pathsDesc}`;
    }

    const readyTasks = deps.hasExplicitTasks
      ? (deps.tasks || [])
        .filter((t) => ready.includes(t.owner))
        .filter((t) => {
          const row = taskRowMap.get(normalizeTaskId(t.id));
          return !row || row.status === 'NOT_STARTED';
        })
        .map((t) => t.id)
      : [];

    if (ready.length > 0) {
      return mk({
        decision: 'RUN',
        wave: '2_WORKERS',
        agents: ready,
        parallelEligible: ready.length > 1,
        waitingFor: running,
        blockedBy: blockedReasons,
        reason: ready.length > 1 ? 'Launch Backend and Frontend in contract-first parallel batch' : `Launch worker: ${ready[0]}`,
        parallelReason,
        readyTasks,
        waitingDeps,
      });
    }
    if (blockedReasons.length > 0) {
      return mk({
        decision: 'BLOCKED',
        wave: '2_WORKERS',
        waitingFor: running,
        blockedBy: blockedReasons,
        reason: blockedReasons[0],
        parallelReason,
        waitingDeps,
      });
    }
    if (running.length > 0) {
      return mk({
        decision: 'WAIT',
        wave: '2_WORKERS',
        waitingFor: running,
        reason: `Waiting for running worker(s): ${running.join(', ')}`,
        parallelReason,
        waitingDeps,
      });
    }
    return mk({ decision: 'NO_WORK', wave: '2_WORKERS', reason: 'Phase 2 workers completed; ready for Phase 3 review' });
  }

  if (state.phase === 'PHASE_3') {
    if (!state.approvalValidForCurrentRevision) {
      return mk({ decision: 'BLOCKED', wave: '3_REVIEWERS', blockedBy: ['Phase 3 requires valid contract approval'], reason: 'Unapproved contract' });
    }
    const incompleteWorkers = WORKER_AGENTS.filter((name) => !isNotApplicable(name) && !isCompleted(name));
    if (incompleteWorkers.length > 0) {
      return mk({
        decision: 'BLOCKED',
        wave: '3_REVIEWERS',
        blockedBy: [`Phase 2 workers not completed: ${incompleteWorkers.join(', ')}`],
        reason: 'Implementation must complete before Phase 3 review',
      });
    }
    const policyMandatory = new Set(mandatoryAgentsForState(state));
    const reviewers = ['spec-compliance-reviewer', 'quality-unslop-reviewer'].filter((name) => {
      if (policyMandatory.has(name)) return true;
      return !isNotApplicable(name) && routingDecision(state, name) === 'REQUIRED';
    });
    const skippedReviewer = ['spec-compliance-reviewer', 'quality-unslop-reviewer'].find(
      (name) => policyMandatory.has(name) && isNotApplicable(name),
    );
    if (skippedReviewer) {
      return mk({ decision: 'BLOCKED', wave: '3_REVIEWERS', blockedBy: [`${skippedReviewer} cannot be NOT_APPLICABLE`], reason: 'Required reviewer cannot be skipped' });
    }
    const interruptedReviewer = reviewers.find((name) => isInterrupted(name));
    if (interruptedReviewer) {
      return mk({ decision: 'BLOCKED', wave: '3_REVIEWERS', blockedBy: [`${interruptedReviewer} is INTERRUPTED; explicit recovery decision required`], reason: 'Interrupted reviewer requires recovery decision' });
    }
    const openBlocking = openBlockingFindings(state.findings);
    if (openBlocking.length > 0) {
      return mk({
        decision: 'BLOCKED',
        wave: '3_REVIEWERS',
        blockedBy: [`${openBlocking.length} unresolved Critical/High finding(s): ${openBlocking.map((f) => f.id).join(', ')}`],
        reason: 'Critical/High review findings block progression to QA',
      });
    }
    const ready = reviewers.filter((name) => !isCompleted(name) && !isRunning(name));
    const running = reviewers.filter((name) => isRunning(name));
    if (ready.length > 0) {
      return mk({
        decision: 'RUN',
        wave: '3_REVIEWERS',
        agents: ready,
        parallelEligible: ready.length > 1,
        waitingFor: running,
        reason: ready.length > 1 ? 'Launch both independent reviewers in parallel on one snapshot' : `Launch reviewer: ${ready[0]}`,
      });
    }
    if (running.length > 0) {
      return mk({ decision: 'WAIT', wave: '3_REVIEWERS', waitingFor: running, reason: `Waiting for running reviewer(s): ${running.join(', ')}` });
    }
    return mk({ decision: 'NO_WORK', wave: '3_REVIEWERS', reason: 'Both independent reviews completed; ready for Phase 4 QA' });
  }

  if (state.phase === 'PHASE_4') {
    const policyMandatory = new Set(mandatoryAgentsForState(state));
    const requireApproval = !state.effectiveProfile || state.effectiveProfile === 'FULL' || state.effectiveRisk === 'HIGH' || state.effectiveRisk === 'CRITICAL';
    if (requireApproval && !state.approvalValidForCurrentRevision) {
      return mk({ decision: 'BLOCKED', wave: '4_QA', blockedBy: ['Phase 4 requires valid contract approval'], reason: 'Unapproved contract' });
    }
    const requiredReviewers = ['spec-compliance-reviewer', 'quality-unslop-reviewer'].filter(
      (name) => policyMandatory.has(name) || routingDecision(state, name) === 'REQUIRED',
    );
    const incompleteReviewers = requiredReviewers.filter((name) => !isCompleted(name));
    if (incompleteReviewers.length > 0) {
      return mk({
        decision: 'BLOCKED',
        wave: '4_QA',
        blockedBy: [`Reviewers must complete before QA: ${incompleteReviewers.join(', ')}`],
        reason: 'Required independent reviews must complete before QA',
      });
    }
    const openBlocking = openBlockingFindings(state.findings);
    if (openBlocking.length > 0) {
      return mk({
        decision: 'BLOCKED',
        wave: '4_QA',
        blockedBy: [`${openBlocking.length} unresolved Critical/High finding(s) block QA: ${openBlocking.map((f) => f.id).join(', ')}`],
        reason: 'Critical/High findings must be resolved before QA',
      });
    }
    const qaRequired = policyMandatory.has('qa-engineer') || routingDecision(state, 'qa-engineer') === 'REQUIRED';
    if (qaRequired && isNotApplicable('qa-engineer')) {
      return mk({ decision: 'BLOCKED', wave: '4_QA', blockedBy: ['qa-engineer cannot be NOT_APPLICABLE'], reason: 'QA is required for this profile/risk' });
    }
    if (!qaRequired && isNotApplicable('qa-engineer')) {
      return mk({ decision: 'NO_WORK', wave: '4_QA', reason: 'QA not required for low-risk profile' });
    }
    if (isInterrupted('qa-engineer')) {
      return mk({ decision: 'BLOCKED', wave: '4_QA', blockedBy: ['qa-engineer is INTERRUPTED; verify workspace fingerprint and ask user before re-running QA'], reason: 'Interrupted QA requires explicit recovery decision' });
    }
    if (isRunning('qa-engineer')) {
      return mk({ decision: 'WAIT', wave: '4_QA', waitingFor: ['qa-engineer'], reason: 'QA execution is already IN_PROGRESS; do not launch duplicate QA' });
    }
    if (!isCompleted('qa-engineer')) {
      return mk({ decision: 'RUN', wave: '4_QA', agents: ['qa-engineer'], reason: 'Run QA in isolated disposable copy' });
    }
    return mk({ decision: 'NO_WORK', wave: '4_QA', reason: 'QA completed; ready for Phase 5 final report' });
  }

  return mk({ decision: 'BLOCKED', blockedBy: [`Unhandled phase "${state.phase}"`], reason: 'Unhandled workflow phase' });
}
function openBlockingFindings(findings) {
  return findings.filter(
    (f) => /^(Critical|High)$/i.test(f.severity) && !CLOSED_FINDING_STATUS.test(f.status),
  );
}

function specialistState(state, workspaceDir) {
  const entries = [];
  let anyActive = false;
  for (const spec of SPECIALIST_ARTIFACTS) {
    const row = findAgent(state, spec.agent);
    const content = readWorkspaceFile(workspaceDir, spec.file);
    const status = row ? row.status : 'NOT_STARTED';
    const active = status === 'COMPLETED';
    if (active) anyActive = true;
    entries.push({ ...spec, row, status, content, active });
  }
  return { entries, anyActive };
}

function validateTerminalState(state, workspaceDir) {
  const problems = [];
  const fullProfile = !state.effectiveProfile || state.effectiveProfile === 'FULL';
  const highRisk = state.effectiveRisk === 'HIGH' || state.effectiveRisk === 'CRITICAL';
  const requireFormal = fullProfile || highRisk;
  if (!state.phaseValid) problems.push(`unknown phase "${state.phase || ''}"`);
  if (state.profileRaw && !state.profileValid) {
    problems.push(`unknown workflow profile "${state.profileRaw}" (expected QUICK, COORDINATED, or FULL)`);
  }
  if (state.riskRaw && !state.riskValid) {
    problems.push(`unknown risk level "${state.riskRaw}" (expected LOW, MEDIUM, HIGH, or CRITICAL)`);
  }
  if (fullProfile) {
    if (!state.recordedRevision) {
      problems.push('Workflow State has no valid Contract revision');
    } else if (state.contractDrifted) {
      problems.push(`recorded contract revision ${state.recordedRevision} does not match computed ${state.computedRevision}`);
    }
  } else if (state.recordedRevision && state.contractDrifted) {
    problems.push(`recorded contract revision ${state.recordedRevision} does not match computed ${state.computedRevision}`);
  }
  if (requireFormal) {
    if (state.approval.state !== 'approved') {
      problems.push('Approval is not recorded as approved');
    } else if (!state.approvalValidForCurrentRevision) {
      problems.push('Approval is not valid for the current contract revision');
    }
  } else if (state.approval.state === 'approved' && !state.approvalValidForCurrentRevision) {
    problems.push('Approval is not valid for the current contract revision');
  }
  if (state.modeRaw && !state.modeValid) {
    problems.push(`unknown execution mode "${state.modeRaw}" (expected lean, standard, or full)`);
  }
  problems.push(...(state.agentProblems || []));
  problems.push(...routingProblems(state, { terminal: true }));
  problems.push(...staleArtifactProblems(state, workspaceDir));

  const lastByName = new Map();
  for (const agent of state.agents) {
    if (!VALID_STATUSES.has(agent.status)) {
      problems.push(`agent ${agent.name} has unknown status "${agent.status}"`);
    }
    const key = agent.name.toLowerCase();
    if (lastByName.has(key)) problems.push(`agent ${agent.name} is listed more than once`);
    lastByName.set(key, agent);
  }
  const last = (name) => lastByName.get(name.toLowerCase()) || null;

  for (const name of mandatoryAgentsForState(state)) {
    const row = last(name);
    if (!row) problems.push(`required agent ${name} is not recorded`);
    else if (row.status !== 'COMPLETED') problems.push(`required agent ${name} is ${row.status}, not COMPLETED`);
  }
  if (fullProfile) {
    for (const name of WORKER_AGENTS) {
      const row = last(name);
      if (!row) {
        problems.push(`agent ${name} is not recorded (mark it NOT_APPLICABLE with a reason when skipped)`);
      } else if (row.status !== 'COMPLETED' && row.status !== 'NOT_APPLICABLE') {
        problems.push(`agent ${name} is ${row.status}; expected COMPLETED or NOT_APPLICABLE`);
      }
    }
  } else {
    for (const row of state.agents) {
      if (row.status !== 'COMPLETED' && row.status !== 'NOT_APPLICABLE') {
        problems.push(`agent ${row.name} is ${row.status}; expected COMPLETED or NOT_APPLICABLE`);
      }
    }
  }

  const specialists = specialistState(state, workspaceDir);
  let specialistArtifactsValid = true;
  for (const entry of specialists.entries) {
    if (!entry.row) {
      if (fullProfile) {
        specialistArtifactsValid = false;
        problems.push(`agent ${entry.agent} is not recorded (mark it NOT_APPLICABLE with a reason when skipped)`);
      }
      continue;
    }
    if (entry.status === 'NOT_APPLICABLE') continue;
    if (entry.status !== 'COMPLETED') {
      specialistArtifactsValid = false;
      problems.push(`agent ${entry.agent} is ${entry.status}; expected COMPLETED or NOT_APPLICABLE`);
      continue;
    }
    if (!entry.content) {
      specialistArtifactsValid = false;
      problems.push(`artifact ${entry.file} is missing though ${entry.agent} is COMPLETED`);
      continue;
    }
    const validation = validateArtifact(entry.kind, entry.content);
    if (validation.notApplicable) {
      specialistArtifactsValid = false;
      problems.push(`artifact ${entry.file} says NOT_APPLICABLE but ${entry.agent} is COMPLETED`);
    } else if (!validation.ok) {
      specialistArtifactsValid = false;
      problems.push(`artifact ${entry.file} is invalid: ${validation.errors.slice(0, 3).join('; ')}`);
    }
  }

  const pm2 = last('pm-architect-pass-2');
  if (specialists.anyActive) {
    if (!pm2) problems.push('pm-architect pass 2 is required after active specialists and is not recorded');
    else if (pm2.status !== 'COMPLETED') problems.push(`pm-architect pass 2 is ${pm2.status}, not COMPLETED`);
  } else if (pm2 && pm2.status !== 'COMPLETED' && pm2.status !== 'NOT_APPLICABLE') {
    problems.push(`pm-architect pass 2 is ${pm2.status}; expected COMPLETED or NOT_APPLICABLE`);
  }

  const contractContent = readWorkspaceFile(workspaceDir, 'docs/task-contract.md');
  let contractValid = false;
  if (!contractContent) {
    problems.push('docs/task-contract.md is missing');
  } else {
    const validation = validateArtifact('task-contract', contractContent);
    if (!validation.ok) {
      problems.push(`docs/task-contract.md is invalid: ${validation.errors.slice(0, 3).join('; ')}`);
    } else {
      contractValid = true;
    }
  }

  if (contractValid && specialistArtifactsValid) {
    const consistency = checkSpecialistConsistency({
      contract: contractContent,
      research: specialists.entries[0].active ? specialists.entries[0].content : null,
      uiux: specialists.entries[1].active ? specialists.entries[1].content : null,
      seo: specialists.entries[2].active ? specialists.entries[2].content : null,
    });
    if (!consistency.ok) {
      problems.push(`specialist artifacts are inconsistent: ${consistency.contradictions.slice(0, 3).join('; ')}`);
    }
  }

  for (const finding of state.findings) {
    if (!/^(Critical|High|Medium|Low)$/i.test(finding.severity)) {
      problems.push(`finding ${finding.id} has unknown severity "${finding.severity}"`);
    }
  }
  const openBlocking = openBlockingFindings(state.findings);
  if (openBlocking.length > 0) {
    problems.push(`${openBlocking.length} unresolved Critical/High finding(s) block DONE: ${openBlocking.map((f) => f.id).join(', ')}`);
  }
  return problems;
}

function validatePhaseOneGate(state, workspaceDir) {
  const contract = readWorkspaceFile(workspaceDir, 'docs/task-contract.md');
  if (!contract) return { ok: false, action: 'BLOCKED_MISSING_ARTIFACT', reason: 'docs/task-contract.md is missing' };
  const contractValidation = validateArtifact('task-contract', contract);
  if (!contractValidation.ok) {
    return {
      ok: false,
      action: 'BLOCKED_INVALID_ARTIFACT',
      reason: `docs/task-contract.md is invalid: ${contractValidation.errors.slice(0, 4).join('; ')}`,
    };
  }
  if (state.modeRaw && !state.modeValid) {
    return {
      ok: false,
      action: 'BLOCKED_UNKNOWN_MODE',
      reason: `unknown execution mode "${state.modeRaw}" (expected lean, standard, or full)`,
    };
  }
  const routingBlockers = routingProblems(state);
  if (routingBlockers.length > 0) {
    return {
      ok: false,
      action: 'BLOCKED_ROUTING_CONFLICT',
      reason: routingBlockers.slice(0, 4).join('; '),
    };
  }
  if (!state.recordedRevision) {
    return { ok: false, action: 'BLOCKED_CONTRACT_REVISION', reason: 'Workflow State has no valid Contract revision token' };
  }
  if (state.contractDrifted) {
    return {
      ok: false,
      action: 'BLOCKED_CONTRACT_REVISION',
      reason: `recorded contract revision ${state.recordedRevision} does not match computed ${state.computedRevision}`,
    };
  }
  const specialists = specialistState(state, workspaceDir);
  for (const entry of specialists.entries) {
    if (!entry.row) {
      return {
        ok: false,
        action: 'BLOCKED_INVALID_ARTIFACT',
        reason: `agent ${entry.agent} is not recorded in Workflow State`,
      };
    }
    if (entry.status === 'NOT_APPLICABLE') continue;
    if (entry.status !== 'COMPLETED') {
      return {
        ok: false,
        action: 'BLOCKED_INVALID_ARTIFACT',
        reason: `agent ${entry.agent} is ${entry.status}; expected COMPLETED or NOT_APPLICABLE`,
      };
    }
    if (!entry.content) {
      return {
        ok: false,
        action: 'BLOCKED_MISSING_ARTIFACT',
        reason: `${entry.agent} is COMPLETED but ${entry.file} is missing`,
      };
    }
    const validation = validateArtifact(entry.kind, entry.content);
    if (validation.notApplicable) {
      return {
        ok: false,
        action: 'BLOCKED_INVALID_ARTIFACT',
        reason: `${entry.agent} is COMPLETED but ${entry.file} says NOT_APPLICABLE`,
      };
    }
    if (!validation.ok) {
      return {
        ok: false,
        action: 'BLOCKED_INVALID_ARTIFACT',
        reason: `${entry.file} is invalid: ${validation.errors.slice(0, 4).join('; ')}`,
      };
    }
  }
  const consistency = checkSpecialistConsistency({
    contract,
    research: specialists.entries[0].active ? specialists.entries[0].content : null,
    uiux: specialists.entries[1].active ? specialists.entries[1].content : null,
    seo: specialists.entries[2].active ? specialists.entries[2].content : null,
  });
  if (!consistency.ok) {
    return {
      ok: false,
      action: 'BLOCKED_INCONSISTENT_ARTIFACTS',
      reason: `specialist artifacts are inconsistent: ${consistency.contradictions.slice(0, 4).join('; ')}`,
    };
  }
  const integrityIssues = inspectSpecialistArtifacts(state, workspaceDir);
  if (integrityIssues.length > 0) {
    const first = integrityIssues[0];
    return {
      ok: false,
      action: first.action,
      reason: integrityIssues.map((i) => i.message).slice(0, 4).join('; '),
    };
  }
  return { ok: true };
}

function computeResumeAction(workspaceDir) {
  const contractPath = path.join(workspaceDir, 'docs', 'task-contract.md');
  if (!fs.existsSync(contractPath)) {
    return { action: 'START_FRESH', reason: 'docs/task-contract.md does not exist', completedSteps: [] };
  }
  const contractText = fs.readFileSync(contractPath, 'utf8');
  const state = parseWorkflowState(contractText);
  const completedSteps = state.agents.filter((a) => a.status === 'COMPLETED').map((a) => a.name);
  const readIf = (rel) => readWorkspaceFile(workspaceDir, rel);

  if (state.phase === 'DONE') {
    const problems = validateTerminalState(state, workspaceDir);
    if (problems.length === 0) {
      return { action: 'REPORT_DONE', reason: 'Workflow completed and terminal state is consistent', completedSteps, state };
    }
    return {
      action: 'BLOCKED_STALE_DONE',
      reason: `Phase is DONE but the terminal state is not valid: ${problems.join('; ')}`,
      problems,
      completedSteps,
      state,
    };
  }

  if (state.agentProblems && state.agentProblems.length > 0) {
    return {
      action: 'BLOCKED_AGENT_STATUS',
      reason: `Workflow State Agents block is invalid: ${state.agentProblems.slice(0, 4).join('; ')}`,
      problems: state.agentProblems,
      completedSteps,
      state,
    };
  }

  if (state.taskProblems && state.taskProblems.length > 0) {
    return {
      action: 'BLOCKED_DEPENDENCY_ERROR',
      reason: `Workflow State Tasks block is invalid: ${state.taskProblems.slice(0, 4).join('; ')}`,
      problems: state.taskProblems,
      completedSteps,
      state,
    };
  }

  const unknown = state.agents.find((a) => !VALID_STATUSES.has(a.status));
  if (unknown) {
    return {
      action: 'BLOCKED_UNKNOWN_AGENT_STATUS',
      reason: `Agent ${unknown.name} has unknown status "${unknown.status}"; workflow stops fail-closed`,
      agent: unknown.name,
      status: unknown.status,
      completedSteps,
      state,
    };
  }

  const failed = state.agents.find((a) => a.status === 'FAILED');
  if (failed) {
    return {
      action: 'BLOCKED_FAILED_AGENT',
      reason: `Agent ${failed.name} is FAILED; dependent phases cannot start until resolved`,
      agent: failed.name,
      completedSteps,
      state,
    };
  }

  const blockedAgent = state.agents.find((a) => a.status === 'BLOCKED');
  if (blockedAgent) {
    return {
      action: 'BLOCKED_AGENT_STATUS',
      reason: `Agent ${blockedAgent.name} is BLOCKED; workflow cannot advance until it is resolved`,
      agent: blockedAgent.name,
      status: 'BLOCKED',
      completedSteps,
      state,
    };
  }

  if (state.modeRaw && !state.modeValid) {
    return {
      action: 'BLOCKED_UNKNOWN_MODE',
      reason: `Execution mode "${state.modeRaw}" is not lean, standard, or full; workflow stops fail-closed`,
      completedSteps,
      state,
    };
  }
  if (state.profileRaw && !state.profileValid) {
    return {
      action: 'BLOCKED_UNKNOWN_PROFILE',
      reason: `Workflow profile "${state.profileRaw}" is not QUICK, COORDINATED, or FULL; workflow stops fail-closed`,
      completedSteps,
      state,
    };
  }
  if (state.riskRaw && !state.riskValid) {
    return {
      action: 'BLOCKED_UNKNOWN_RISK',
      reason: `Risk level "${state.riskRaw}" is not LOW, MEDIUM, HIGH, or CRITICAL; workflow stops fail-closed`,
      completedSteps,
      state,
    };
  }

  const routingBlockers = routingProblems(state);
  if (routingBlockers.length > 0) {
    return {
      action: 'BLOCKED_ROUTING_CONFLICT',
      reason: `Agent routing is inconsistent: ${routingBlockers.slice(0, 4).join('; ')}`,
      problems: routingBlockers,
      completedSteps,
      state,
    };
  }

  if (state.artifactProblems && state.artifactProblems.length > 0) {
    return {
      action: 'BLOCKED_INVALID_ARTIFACT',
      reason: `Workflow State Artifacts block is invalid: ${state.artifactProblems.slice(0, 4).join('; ')}`,
      problems: state.artifactProblems,
      completedSteps,
      state,
    };
  }

  const depProblems = state.dependencies ? validateDependencyState(state.dependencies, state) : [];
  if (depProblems.length > 0) {
    return {
      action: 'BLOCKED_DEPENDENCY_ERROR',
      reason: `Contract dependency graph is invalid: ${depProblems.slice(0, 4).join('; ')}`,
      problems: depProblems,
      completedSteps,
      state,
    };
  }

  // Two-way agent <-> artifact consistency check in every active phase.
  // In PHASE_1, stale hashes are handled below as RERUN_STALE_ARTIFACT; every
  // other status/missing mismatch fails closed immediately.
  if (state.phase === 'PHASE_1') {
    const p1Issues = inspectSpecialistArtifacts(state, workspaceDir).filter((i) => i.action !== 'BLOCKED_STALE_ARTIFACT');
    if (p1Issues.length > 0) {
      const first = p1Issues[0];
      return {
        action: first.action,
        reason: `Specialist agent/artifact consistency failed: ${p1Issues.map((i) => i.message).slice(0, 4).join('; ')}`,
        agent: first.agent || undefined,
        completedSteps,
        state,
      };
    }
  }

  // After approval, a missing, unhashed, invalid, or changed specialist report
  // invalidates the basis of that approval. Phase 1 can safely rerun read-only
  // specialists; later phases stop and ask.
  if (['PHASE_2', 'PHASE_3', 'PHASE_4'].includes(state.phase)) {
    const issues = inspectSpecialistArtifacts(state, workspaceDir, { validateContent: true });
    if (issues.length > 0) {
      const first = issues[0];
      return {
        action: first.action,
        reason: `Specialist artifact integrity failed after approval: ${issues.map((i) => i.message).slice(0, 4).join('; ')}`,
        agent: first.agent || undefined,
        completedSteps,
        state,
      };
    }
  }

  // Any approved record that is not bound to the current contract revision is
  // invalid, including an approval line with no revision token.
  if (state.approval.state === 'approved' && !state.approvalValidForCurrentRevision) {
    return {
      action: 'INVALIDATE_APPROVAL_RECHECK',
      reason: `Approval is not bound to the current contract revision (approved: ${state.approval.approvedRevision || 'missing'}, recorded: ${state.recordedRevision || 'missing'}, computed: ${state.computedRevision}); recheck specialists and require new human approval`,
      completedSteps,
      state,
    };
  }

  if (state.phase === 'PHASE_1') {
    const pm1 = findAgent(state, 'pm-architect');
    if (pm1 && pm1.status === 'IN_PROGRESS') {
      const sched = computeSchedule(state, workspaceDir);
      return { action: 'WAIT_FOR_AGENT', agent: 'pm-architect', waitingFor: sched.waitingFor, reason: sched.reason, schedule: sched, completedSteps, state };
    }
    if (!pm1 || pm1.status === 'NOT_STARTED' || pm1.status === 'INTERRUPTED') {
      return { action: 'RUN_PM_PASS_1', reason: 'PM pass 1 not completed', schedule: computeSchedule(state, workspaceDir), completedSteps, state };
    }
    let anySpecialistProduced = false;
    for (const spec of SPECIALIST_ARTIFACTS) {
      const row = findAgent(state, spec.agent);
      const planned = routingDecision(state, spec.agent);
      if (planned === 'NOT_APPLICABLE') {
        if (!row || row.status === 'NOT_STARTED') {
          return {
            action: 'RECORD_NOT_APPLICABLE',
            reason: `Routing marks ${spec.agent} NOT_APPLICABLE; record its row and reason before continuing`,
            agent: spec.agent,
            completedSteps,
            state,
          };
        }
        if (row.status === 'NOT_APPLICABLE') continue;
      }
      if (row && row.status === 'NOT_APPLICABLE') continue;
      const content = readIf(spec.file);
      if (row && row.status === 'COMPLETED') {
        if (!content) {
          return { action: 'BLOCKED_MISSING_ARTIFACT', reason: `${spec.agent} marked COMPLETED but ${spec.file} is missing`, completedSteps, state };
        }
        const recordedHash = recordedArtifactHash(state, spec.kind);
        if (!recordedHash && hashRequiredForState(state, spec.kind)) {
          return {
            action: 'BLOCKED_MISSING_ARTIFACT_HASH',
            reason: `${spec.agent} is COMPLETED but ${spec.file} has no recorded sha256 hash`,
            agent: spec.agent,
            completedSteps,
            state,
          };
        }
        if (recordedHash && sha256Short(content) !== recordedHash) {
          return {
            action: 'RERUN_STALE_ARTIFACT',
            reason: `${spec.file} changed since it was recorded; rerun ${spec.agent} and refresh the recorded sha256`,
            agent: spec.agent,
            completedSteps,
            state,
          };
        }
        const validation = validateArtifact(spec.kind, content);
        if (validation.notApplicable) {
          return { action: 'BLOCKED_INVALID_ARTIFACT', reason: `${spec.agent} marked COMPLETED but ${spec.file} says NOT_APPLICABLE`, completedSteps, state };
        }
        if (!validation.ok) {
          return {
            action: 'BLOCKED_INVALID_ARTIFACT',
            reason: `${spec.agent} marked COMPLETED but ${spec.file} is invalid: ${validation.errors.slice(0, 4).join('; ')}`,
            completedSteps,
            state,
          };
        }
        anySpecialistProduced = true;
        continue;
      }
      const sched = computeSchedule(state, workspaceDir);
      if (sched.decision === 'WAIT') {
        return {
          action: 'WAIT_FOR_AGENT',
          waitingFor: sched.waitingFor,
          reason: sched.reason,
          schedule: sched,
          completedSteps,
          state,
        };
      }
      if (sched.decision === 'BLOCKED') {
        return {
          action: 'BLOCKED_AGENT_STATUS',
          reason: sched.blockedBy.join('; ') || sched.reason,
          schedule: sched,
          completedSteps,
          state,
        };
      }
      const nextAgent = sched.agents[0];
      const nextSpec = SPECIALIST_ARTIFACTS.find((s) => s.agent === nextAgent) || spec;
      return {
        action: nextSpec.action,
        reason: `${nextSpec.agent} is ready to run`,
        schedule: sched,
        completedSteps,
        state,
      };
    }
    const pm2 = findAgent(state, 'pm-architect-pass-2') || state.agents.filter((a) => a.name === 'pm-architect')[1];
    if (anySpecialistProduced && pm2 && pm2.status === 'IN_PROGRESS') {
      const sched = computeSchedule(state, workspaceDir);
      return { action: 'WAIT_FOR_AGENT', agent: 'pm-architect-pass-2', waitingFor: sched.waitingFor, reason: sched.reason, schedule: sched, completedSteps, state };
    }
    if (anySpecialistProduced && (!pm2 || pm2.status !== 'COMPLETED')) {
      return { action: 'RUN_PM_PASS_2', reason: 'Consolidate specialist reports into final contract', schedule: computeSchedule(state, workspaceDir), completedSteps, state };
    }
    const gate = validatePhaseOneGate(state, workspaceDir);
    if (!gate.ok) {
      return { action: gate.action, reason: gate.reason, completedSteps, state };
    }
    return { action: 'ENTER_APPROVAL_GATE', reason: 'Phase 1 artifacts ready for Human Approval Gate', completedSteps, state };
  }

  if (state.phase === 'AWAITING_APPROVAL') {
    const gate = validatePhaseOneGate(state, workspaceDir);
    if (!gate.ok) {
      return { action: gate.action, reason: gate.reason, completedSteps, state };
    }
    return { action: 'WAIT_FOR_HUMAN_APPROVAL', reason: 'Human approval required before Phase 2', completedSteps, state };
  }

  if (state.phase === 'PHASE_2') {
    if (!state.approvalValidForCurrentRevision) {
      return { action: 'BLOCKED_UNAPPROVED', reason: 'Phase 2 cannot proceed without valid approval for current contract revision', completedSteps, state };
    }
    for (const worker of WORKER_AGENTS) {
      const row = findAgent(state, worker);
      const planned = routingDecision(state, worker);
      if (planned === 'NOT_APPLICABLE') {
        if (!row || row.status === 'NOT_STARTED') {
          return {
            action: 'RECORD_NOT_APPLICABLE',
            reason: `Routing marks ${worker} NOT_APPLICABLE; record its row and reason before continuing`,
            agent: worker,
            completedSteps,
            state,
          };
        }
        if (row.status === 'NOT_APPLICABLE') continue;
      }
      if (row && row.status === 'INTERRUPTED') {
        return {
          action: 'BLOCKED_ASK_USER_WORKER_RESUME',
          reason: `${worker} is INTERRUPTED; verify existing diff and ask user before re-spawning`,
          agent: worker,
          completedSteps,
          state,
        };
      }
    }
    const sched = computeSchedule(state, workspaceDir);
    if (sched.decision === 'RUN' && sched.agents.length > 0) {
      return {
        action: 'RUN_PHASE_2_WORKERS',
        agents: sched.agents,
        waitingFor: sched.waitingFor,
        reason: sched.reason,
        schedule: sched,
        completedSteps,
        state,
      };
    }
    if (sched.decision === 'BLOCKED') {
      return {
        action: 'BLOCKED_DEPENDENCY_ERROR',
        reason: sched.blockedBy.join('; ') || sched.reason,
        schedule: sched,
        completedSteps,
        state,
      };
    }
    if (sched.decision === 'WAIT') {
      const runningWorker = sched.waitingFor[0];
      return {
        action: 'BLOCKED_ASK_USER_WORKER_RESUME',
        reason: `${runningWorker} is IN_PROGRESS; verify existing diff and ask user before re-spawning`,
        agent: runningWorker,
        waitingFor: sched.waitingFor,
        schedule: sched,
        completedSteps,
        state,
      };
    }
    return { action: 'ENTER_PHASE_3_REVIEW', reason: 'Phase 2 workers completed', schedule: sched, completedSteps, state };
  }

  if (state.phase === 'PHASE_3') {
    if (!state.approvalValidForCurrentRevision) {
      return { action: 'BLOCKED_UNAPPROVED', reason: 'Phase 3 cannot proceed without valid approval for current contract revision', completedSteps, state };
    }
    const openBlocking = openBlockingFindings(state.findings);
    if (openBlocking.length > 0) {
      return {
        action: 'BLOCKED_REMEDIATION_REQUIRED',
        reason: `${openBlocking.length} unresolved Critical/High review finding(s) block QA`,
        findings: openBlocking,
        completedSteps,
        state,
      };
    }
    const policyMandatory = new Set(mandatoryAgentsForState(state));
    const r1 = findAgent(state, 'spec-compliance-reviewer');
    const r2 = findAgent(state, 'quality-unslop-reviewer');
    for (const [name, row] of [['spec-compliance-reviewer', r1], ['quality-unslop-reviewer', r2]]) {
      if (row && row.status === 'NOT_APPLICABLE' && policyMandatory.has(name)) {
        return { action: 'BLOCKED_AGENT_STATUS', reason: `Reviewer ${name} is NOT_APPLICABLE; review cannot be skipped`, agent: name, completedSteps, state };
      }
    }
    const r1Done = (r1 && r1.status === 'COMPLETED') || (!policyMandatory.has('spec-compliance-reviewer') && r1 && r1.status === 'NOT_APPLICABLE');
    const r2Done = (r2 && r2.status === 'COMPLETED') || (!policyMandatory.has('quality-unslop-reviewer') && r2 && r2.status === 'NOT_APPLICABLE');
    if (r1Done && r2Done) {
      return { action: 'ENTER_PHASE_4_QA', reason: 'Required reviews completed with no open Critical/High findings', completedSteps, state };
    }
    const sched = computeSchedule(state, workspaceDir);
    if (sched.decision === 'NO_WORK') {
      return { action: 'ENTER_PHASE_4_QA', reason: sched.reason, schedule: sched, completedSteps, state };
    }
    if (sched.decision === 'WAIT') {
      return { action: 'WAIT_FOR_AGENT', waitingFor: sched.waitingFor, reason: sched.reason, schedule: sched, completedSteps, state };
    }
    return { action: 'RUN_PHASE_3_REVIEWERS', reason: 'Complete independent reviewers on review snapshot', schedule: sched, completedSteps, state };
  }

  if (state.phase === 'PHASE_4') {
    const policyMandatory = new Set(mandatoryAgentsForState(state));
    const requireApproval = !state.effectiveProfile || state.effectiveProfile === 'FULL' || state.effectiveRisk === 'HIGH' || state.effectiveRisk === 'CRITICAL';
    if (requireApproval && !state.approvalValidForCurrentRevision) {
      return { action: 'BLOCKED_UNAPPROVED', reason: 'Phase 4 cannot proceed without valid approval for current contract revision', completedSteps, state };
    }
    const openBlocking = openBlockingFindings(state.findings);
    if (openBlocking.length > 0) {
      return {
        action: 'BLOCKED_REMEDIATION_REQUIRED',
        reason: `${openBlocking.length} unresolved Critical/High review finding(s) block QA`,
        findings: openBlocking,
        completedSteps,
        state,
      };
    }
    const qa = findAgent(state, 'qa-engineer');
    if (qa && qa.status === 'NOT_APPLICABLE') {
      if (policyMandatory.has('qa-engineer')) {
        return { action: 'BLOCKED_AGENT_STATUS', reason: 'qa-engineer is NOT_APPLICABLE; QA cannot be skipped', agent: 'qa-engineer', completedSteps, state };
      }
      return { action: 'ENTER_PHASE_5_REPORT', reason: 'QA not required for low-risk profile', completedSteps, state };
    }
    if (qa && (qa.status === 'IN_PROGRESS' || qa.status === 'INTERRUPTED')) {
      return { action: 'BLOCKED_ASK_USER_QA_RESUME', reason: `qa-engineer is ${qa.status}; verify workspace fingerprint and ask user before re-running QA`, completedSteps, state };
    }
    if (qa && qa.status === 'COMPLETED') {
      return { action: 'ENTER_PHASE_5_REPORT', reason: 'QA completed', completedSteps, state };
    }
    return { action: 'RUN_PHASE_4_QA', reason: 'Run QA in isolated disposable copy', schedule: computeSchedule(state, workspaceDir), completedSteps, state };
  }

  return { action: 'BLOCKED_ASK_USER', reason: `Workflow is ${state.phase || 'UNKNOWN'}`, completedSteps, state };
}

// Extract canonical domain target and doc target from an ambiguous clause without
// truncating multi-word domain names (e.g. "financial reconciliation service") or
// collapsing unseen domains into generic "this change".
function extractAmbiguousTargetMeta(clause, { fallback = 'this change' } = {}) {
  const raw = String(clause || '').trim().replace(/[.,;:!?]+$/, '');
  const docMatch = raw.match(/\b(README|documentation|dokumentasi|docs|guide|panduan|changelog)\b/i);
  const docLabel = docMatch ? docMatch[1] : null;
  const stripped = raw
    .replace(/^(?:maybe|perhaps|might|probably|mungkin|please|tolong|also|then)\s+/i, '')
    .replace(/^(?:update|add|put|document|write|include|record|append|configure|perbarui|memperbarui|tambahkan|menambahkan|masukkan|memasukkan|catat|mencatat|konfigurasi|mengonfigurasi|atur|mengatur)\s+(?:(?:the|our|this|a|an|new|existing|current|sebuah|suatu|baru)\s+)*(?:README|documentation|dokumentasi|docs|guide|panduan|changelog)(?:\s+(?:for|with|about|on|to|in|into|regarding|of|tentang|untuk|ke|di|pada))?\b\s*/i, '')
    .replace(/^(?:(?:to|untuk)\s+)?(?:add|create|build|integrate|implement|document|explain|describe|menambahkan|membuat|membangun|mengintegrasikan|mengimplementasikan|mendokumentasikan|menjelaskan)\s+/i, '')
    .replace(/\s+(?:to|in|into|on|for|di|ke|pada)\s+(?:(?:the|our|this)\s+)?(?:README|documentation|dokumentasi|docs|guide|panduan|changelog)\s*$/i, '')
    .replace(/^(?:add|include|put|record|append|tambahkan|masukkan|catat)\s+/i, '')
    .replace(/^(?:(?:the|our|this|a|an|new|existing|current|sebuah|suatu|baru)\s+)+/i, '')
    .replace(/\s+yang\s+ada$/i, '')
    .replace(/[.,;:!?]+$/, '')
    .trim();
  if (!stripped || /^(?:README|documentation|dokumentasi|docs|guide|panduan|changelog|it|this|that|them|itu|tersebut)$/i.test(stripped)) {
    return { targetLabel: fallback, docLabel };
  }
  return { targetLabel: stripped, docLabel };
}

const POLITE_PREFIX_RE = /^(?:(?:please|kindly|tolong|mohon|just|only|first|also|cukup|hanya|pertama)\s+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|(?:bisa(?:kah)?|dapatkah)\s+(?:kamu\s+|anda\s+)?(?:tolong\s+)?)+/i;
const MUTATING_ACTION_RE = /\b(?:fix|implement|add|create|build|refactor|optimize|update|change|alter|configure|adjust|remove|erase|delete|drop|truncate|wipe|purge|flush|clear|rotate|disable|allow|rename|execute|run|migrate|patch|write|break|harden|enable|redesign|integrate|modify|make|improve|secure|encrypt|hash|deploy|reset|revise|hapus|menghapus|ubah|mengubah|perbaiki|memperbaiki|tambah(?:kan)?|menambah(?:kan)?|buat|membuat|migrasi|memigrasikan|kosongkan|mengosongkan|hilangkan|menghilangkan|bersihkan|membersihkan|nonaktifkan|menonaktifkan|matikan|mematikan|perbarui|memperbarui|ganti|mengganti|modifikasi|memodifikasi|implementasikan|mengimplementasikan|integrasikan|mengintegrasikan|konfigurasi|mengonfigurasi|amankan|mengamankan|enkripsi|mengenkripsi|rombak|merombak|atur\s+ulang|mengatur\s+ulang)\b/i;
const READ_ONLY_PREFIX_RE = /^(?:explain|describe|show(?:\s+me)?|list|what\s+(?:is|are|does|do)|where\s+(?:is|are|does|do)|why\s+(?:is|are|does|do)|how\s+(?:does|do|is|are)|does|do\s+(?!not\b)(?:we|the|our|these|those|this)|is|are|summarize|read|inspect|check|examine|verify|confirm|validate|assess|evaluate|analyze|compare|find\s+where|locate\s+where|trace\s+why|walk\s+through|understand|jelaskan|menjelaskan|uraikan|menguraikan|tunjukkan|menunjukkan|lihat|melihat|di\s*mana|mengapa|apakah|bagaimana|rangkum|merangkum|baca|membaca|periksa|memeriksa|cek|mengecek|verifikasi|memverifikasi|evaluasi|mengevaluasi|analisis|menganalisis|bandingkan|membandingkan|telusuri|menelusuri|pahami|memahami)\b/i;
const READ_ONLY_TEST_PREFIX_RE = /^(?:test|uji)\b|^(?:run|execute|jalankan)\s+(?:the\s+)?(?:unit\s+|integration\s+|regression\s+|e2e\s+)?tests?\b|^(?:validate|verify|verifikasi)\b.*\bby\s+running\s+tests?\b/i;
const IMPL_SYMPTOM_OR_OP_RE = /\b(?:investigate|debug|diagnose|troubleshoot|is\s+slow|is\s+broken|doesn't\s+work|does\s+not\s+work|intermittently|breaking\s+(?:api|change|migration)|(?:database\s+)?schema\s+migration)\b/i;
const EDUCATIONAL_NEGATION_RE = /\b(?:should\s+not|must\s+not|never|avoid|without|don't|do\s+not|jangan|tidak\s+boleh|dilarang|hindari)\s+(?:be\s+)?(?:deleted?|dropped?|truncated?|wiped?|purged?|modified|changed|altered|updated|removed?|erased?|executed|migrated|broken|bypassing|hapus|ubah)\b/gi;
const SENSITIVE_PATH_RE = /(?:^|[\/\s])(?:auth|session|permissions?|jwt|oauth|rbac|security|crypto|password|payments?|billing|checkout|migrations?|prisma\/migrations?)(?:[\/\._-]|\b)/i;

// Unified clause-aware intent classification engine shared by risk assessment and
// AUTO routing. Produces one authoritative semantic result with an explicit intentState
// (IMPLEMENTATION | TESTING | DOCUMENTATION | READ_ONLY | SPECIALIST | NEGATED | AMBIGUOUS)
// so documentation-only, read-only, negation, specialist-only, ambiguity, and
// implementation decisions never diverge.
function classifyIntent(featurePrompt) {
  const text = String(featurePrompt || '').trim();
  const splitParts = text.split(/(,(?![^(){}]*[)}])|;|\.(?=\s|$)|\b(?:and|but|then|dan|tetapi|tapi|lalu|kemudian)\b)/i);
  const clauseEntries = [];
  let pendingConnector = null;
  for (let i = 0; i < splitParts.length; i += 1) {
    const part = String(splitParts[i] || '').trim();
    if (!part) continue;
    if (i % 2 === 1) {
      pendingConnector = pendingConnector ? `${pendingConnector} ${part.toLowerCase()}` : part.toLowerCase();
    } else {
      clauseEntries.push({ clause: part, connector: pendingConnector });
      pendingConnector = null;
    }
  }
  const rawClauses = clauseEntries.map((e) => e.clause);

  const CLAUSE_NEGATION_RE = /^(?:do\s+not|don't|never|avoid|jangan|tidak\s+boleh|dilarang|hindari)\b|\b(?:must\s+not|should\s+not|must\s+be\s+avoided|must\s+remain\s+intact|tidak\s+terhapus|never|jangan|tidak\s+boleh)\b/i;
  const IMPERATIVE_NEGATION_PREFIX_RE = /^(?:do\s+not|don't|never|jangan|tidak\s+boleh|dilarang)\b/i;
  const DOC_TARGET_RE = /\b(?:docs?|documentation|dokumentasi|readme|changelog|guide|procedure|prosedur|panduan|policy\s+doc)\b/i;
  const DOC_QUALIFIER_RE = /\b(?:example|examples|contoh|doc|docs|documentation|dokumentasi|description|penjelasan|section|bagian|reference|referensi|note|notes|catatan|entry|existing|yang\s+ada|typo|guide|procedure|prosedur|panduan|changelog)\b/i;
  const INFINITIVE_CODE_MUTATION_RE = /\b(?:to|untuk)\s+(?:modify|alter|change|fix|implement|configure|delete|drop|remove|erase|harden|override|mengubah|ubah|memperbaiki|perbaiki|mengimplementasikan|implementasikan|mengonfigurasi|konfigurasi|menghapus|hapus)\b/i;
  const AMBIGUOUS_DOC_ADD_RE = /\b(?:to\s+(?:add|create|build|integrate)|untuk\s+(?:menambahkan|tambah|membuat|buat|membangun|bangun|mengintegrasikan|integrasikan))\s+(?:(?:a|an|the|new|sebuah|suatu)\s+)?(?:[\w"'$&-]+\s+){0,4}(?:[\w-]+-)?(?:endpoint|api|middleware|integration|integrasi|service|layanan|feature|fitur|route|rute|webhook|gateway|worker|handler|pipeline|job|module|modul|migration|migrasi)\b/i;
  const AMBIGUOUS_ADD_TO_DOC_RE = /^(?:add|create|put|tambahkan|buat|masukkan)\s+(?:(?:a|an|the|new|sebuah|suatu)\s+)?(?:[\w-]+\s+){0,4}(?:[\w-]+-)?(?:endpoint|api|middleware|integration|integrasi|service|layanan|route|rute|webhook|gateway|worker|handler|pipeline|job|module|modul)(?:\s+[\w-]+){0,4}\s+(?:to|in|into|ke|di|pada)\s+(?:the\s+)?(?:readme|docs?|documentation|dokumentasi|guide|panduan|changelog)\b/i;
  const AMBIGUOUS_CONFIG_DOC_RE = /^(?:configure|setup|set\s+up|konfigurasi|atur(?:\s+ulang)?)\s+(?:the\s+)?(?:docs?|documentation|dokumentasi|readme|panduan)\b/i;
  const CODE_MUTATION_NOUN_RE = /\b(?:api|endpoint|sql|database|backend|frontend|css|ui|auth(?:entication|orization)?|oauth|jwt|rbac|session|login|security|permissions?|access[-\s]+(?:rules?|grant|control|policies?)|hak\s+akses|izin\s+akun|aturan\s+akses|kebijakan\s+akses|otorisasi|pemulihan\s+akun|validasi\s+(?:sesi|token|null)|hash\s+password|null\s+check|validation|refactor|implement|build|bug|billing|payment|refund|settlement|fee|ledger|tax|subscription|reconciliation|pembayaran|penagihan|tagihan|pengembalian\s+dana|pelunasan|pajak|perpajakan|pembukuan|faktur|pencairan\s+dana|biaya\s+transaksi|rekonsiliasi(?:\s+(?:keuangan|transaksi|pembayaran))?|layanan|fitur|rute|schema|migration|records?|data|accounts?|akun|integration|metadata|canonical|sitemap)\b/i;

  const SEO_SPECIALIST_RE = /\b(?:seo\s+audit|audit\s+(?:the\s+)?(?:seo|canonical|sitemap|structured\s+data)|review\s+(?:the\s+)?sitemap|improve\s+seo\s+metadata|sitemap|robots\.txt|json-ld|meta\s+tags)\b/i;
  const RESEARCH_SPECIALIST_RE = /\b(?:research|evaluate\s+(?:the\s+)?(?:sdk|library|framework)|compare\s+(?:the\s+)?(?:latest\s+|current\s+)?(?:oauth\s+)?(?:sdks?|libraries|tools|frameworks))\b/i;
  const UI_UX_SPECIALIST_RE = /\b(?:ui\/ux|wireframe|design\s+(?:the\s+)?(?:new\s+)?(?:checkout\s+|dashboard\s+|screen|ui\b|spec)|create\s+(?:a\s+)?(?:dashboard\s+|ui\s+)?(?:design|wireframe)|user\s+journey|redesign\s+the\s+onboarding)\b/i;
  const REVIEW_SPECIALIST_RE = /\b(?:code\s+review|security\s+review|(?:review|tinjau|meninjau)\s+(?:this|the|pr|pull\s+request|diff|commit|ui\b|(?:[\w\s-]+\s+)?(?:architecture|arsitektur|system|sistem|guide|journey|code|implementation|implementasi|schema|ui)\b)|(?:audit|mengaudit)\s+(?:the\s+)?(?:existing\s+|current\s+)?(?:api|database|schema|code|repo|security|oauth|jwt|auth(?:entication|orization)?|access(?:[-\s]+(?:control|rules?|policies?))?|aturan\s+akses|kebijakan\s+otorisasi|otorisasi|payment|billing))\b/i;

  const affirmativeOperations = [];
  const negatedOperations = [];
  const documentationOperations = [];
  const readOnlyOperations = [];
  const testingOperations = [];
  const specialistOperations = [];
  const ambiguousOperations = [];
  const orderedOperations = [];
  let lastBucket = null;

  for (const { clause, connector } of clauseEntries) {
    const normalized = clause.replace(POLITE_PREFIX_RE, '').trim();
    const cleaned = normalized.replace(EDUCATIONAL_NEGATION_RE, '').trim();

    // 1. Read-only test / verification execution clause (without mutating code)
    if (READ_ONLY_TEST_PREFIX_RE.test(cleaned) && !MUTATING_ACTION_RE.test(cleaned.replace(/\bby\s+running\s+tests?\b/i, ''))) {
      const val = cleaned || normalized;
      testingOperations.push(val);
      orderedOperations.push({ kind: 'testing', clause: val });
      lastBucket = 'testing';
      continue;
    }

    // 2. Pure read-only explanation/inspection/verification/assessment/comparison clause
    //    (delegates SDK/library/framework comparisons to Research specialist in step 5)
    const isReadOnly = READ_ONLY_PREFIX_RE.test(cleaned)
      && !MUTATING_ACTION_RE.test(cleaned)
      && !RESEARCH_SPECIALIST_RE.test(cleaned)
      && !/\binvestigate\b/i.test(cleaned);
    if (isReadOnly) {
      const val = cleaned || normalized;
      readOnlyOperations.push(val);
      orderedOperations.push({ kind: 'readOnly', clause: val });
      lastBucket = 'readonly';
      continue;
    }

    // 3. Explicit imperative negation (e.g. "Do not update the README", "Jangan hanya
    //    dokumentasikan") takes precedence over pure-doc detection so prohibitions are
    //    never misclassified as documentation edits. Educational doc clauses starting
    //    with "Document why..." continue into step 4.
    if (IMPERATIVE_NEGATION_PREFIX_RE.test(normalized)) {
      negatedOperations.push(clause);
      orderedOperations.push({ kind: 'negated', clause });
      lastBucket = 'negated';
      continue;
    }

    // 4. Documentation vs explicit code mutation vs ambiguous doc/impl phrasing
    const hasInfinitiveCodeMutation = INFINITIVE_CODE_MUTATION_RE.test(cleaned)
      && CODE_MUTATION_NOUN_RE.test(cleaned.slice(cleaned.search(INFINITIVE_CODE_MUTATION_RE)));
    const isAmbiguousDocClause = !hasInfinitiveCodeMutation && (
      (DOC_TARGET_RE.test(cleaned) && AMBIGUOUS_DOC_ADD_RE.test(cleaned) && !DOC_QUALIFIER_RE.test(cleaned.slice(cleaned.search(AMBIGUOUS_DOC_ADD_RE))))
      || (AMBIGUOUS_ADD_TO_DOC_RE.test(cleaned) && !/\b(?:example|examples|contoh|documentation|dokumentasi|docs|description|section|bagian|reference|referensi|note|catatan|entry|existing|yang\s+ada)\b/i.test(cleaned.split(/\b(?:to|in|into|ke|di|pada)\b/i)[0]))
      || AMBIGUOUS_CONFIG_DOC_RE.test(cleaned)
    );
    if (isAmbiguousDocClause) {
      const { targetLabel, docLabel: extractedDoc } = extractAmbiguousTargetMeta(cleaned, { fallback: 'this change' });
      const docLabel = extractedDoc || 'documentation';
      const ambigEntry = {
        clause,
        targetLabel,
        docLabel,
        reason: 'Ambiguous documentation vs implementation phrasing',
        clarificationQuestion: `Do you want me to document existing ${targetLabel} in ${docLabel}, or implement/modify ${targetLabel} as well?`,
      };
      ambiguousOperations.push(ambigEntry);
      orderedOperations.push({ kind: 'ambiguous', clause, targetLabel, docLabel });
      lastBucket = 'ambiguous';
      continue;
    }

    const startsWithDocVerb = /^(?:document|dokumentasikan|mendokumentasikan|tuliskan\s+panduan|menuliskan\s+panduan)\b/i.test(cleaned);
    const afterDocVerb = startsWithDocVerb ? cleaned.replace(/^(?:document|dokumentasikan|mendokumentasikan|tuliskan\s+panduan|menuliskan\s+panduan)\b/i, '').trim() : '';
    const isPureDocClause = !hasInfinitiveCodeMutation && (
      (startsWithDocVerb && !MUTATING_ACTION_RE.test(afterDocVerb))
      || (
        (DOC_TARGET_RE.test(cleaned) || /\btypo\b/i.test(cleaned))
        && !/\b(?:implement|build|refactor|delete|drop|erase|remove|wipe|kosongkan|hilangkan|ubah|hapus|alter|modify|configure)\b/i.test(cleaned)
        && (!CODE_MUTATION_NOUN_RE.test(cleaned) || DOC_QUALIFIER_RE.test(cleaned) || /\b(?:to|untuk)\s+(?:document|explain|describe|mendokumentasikan|menjelaskan)\b/i.test(cleaned))
      )
    );
    if (isPureDocClause) {
      documentationOperations.push(clause);
      orderedOperations.push({ kind: 'documentation', clause });
      lastBucket = 'doc';
      continue;
    }

    // 5. Remaining negated / prohibited clauses (e.g. "The database must remain intact")
    const isNegated = CLAUSE_NEGATION_RE.test(normalized) || (!cleaned && normalized.length > 0);
    if (isNegated) {
      negatedOperations.push(clause);
      orderedOperations.push({ kind: 'negated', clause });
      lastBucket = 'negated';
      continue;
    }

    // 6. Specialist-only clause (when no code-implementation verb is in this same clause)
    const clauseWithoutCreateDesign = cleaned.replace(/\b(?:create\s+(?:a\s+)?(?:dashboard\s+|ui\s+)?(?:design|wireframe)|improve\s+seo\s+metadata)\b/i, '').trim();
    const clauseHasImplVerb = MUTATING_ACTION_RE.test(clauseWithoutCreateDesign);
    if (!clauseHasImplVerb) {
      if (SEO_SPECIALIST_RE.test(cleaned) && !/\b(?:private\s+dashboard|authenticated|internal\s+tool)\b/i.test(cleaned)) {
        specialistOperations.push({ kind: 'seo', clause });
        orderedOperations.push({ kind: 'specialist', role: 'seo', clause });
        lastBucket = 'specialist';
        continue;
      }
      if (RESEARCH_SPECIALIST_RE.test(cleaned)) {
        specialistOperations.push({ kind: 'research', clause });
        orderedOperations.push({ kind: 'specialist', role: 'research', clause });
        lastBucket = 'specialist';
        continue;
      }
      if (UI_UX_SPECIALIST_RE.test(cleaned)) {
        specialistOperations.push({ kind: 'ui-ux', clause });
        orderedOperations.push({ kind: 'specialist', role: 'ui-ux', clause });
        lastBucket = 'specialist';
        continue;
      }
      if (REVIEW_SPECIALIST_RE.test(cleaned)) {
        specialistOperations.push({ kind: 'review', clause });
        orderedOperations.push({ kind: 'specialist', role: 'review', clause });
        lastBucket = 'specialist';
        continue;
      }
    }

    // 7. Affirmative implementation / bug-symptom / migration clause
    const hasExplicitImplAction = MUTATING_ACTION_RE.test(cleaned) || IMPL_SYMPTOM_OR_OP_RE.test(cleaned);
    if (hasExplicitImplAction) {
      const val = cleaned || clause;
      affirmativeOperations.push(val);
      orderedOperations.push({ kind: 'affirmative', clause: val });
      lastBucket = 'affirmative';
      continue;
    }

    // 8. Compound-object continuation ONLY when joined directly by "and"/"dan"
    //    (e.g. "Update customer-facing page and API", "Review this PR for security
    //    and unnecessary complexity", "Audit canonical URLs and structured data").
    //    Clauses separated by sentence/sequence boundaries (".", ";", ",", "then",
    //    "but", "lalu", "kemudian") are NEVER silently discarded.
    const isDirectAndContinuation = connector === 'and' || connector === 'dan';
    if (isDirectAndContinuation && lastBucket && lastBucket !== 'ambiguous' && lastBucket !== 'negated') {
      const addition = (lastBucket === 'doc' || lastBucket === 'specialist') ? clause : (cleaned || clause);
      if (lastBucket === 'affirmative' && affirmativeOperations.length > 0) {
        affirmativeOperations[affirmativeOperations.length - 1] += ` ${addition}`;
      } else if (lastBucket === 'readonly' && readOnlyOperations.length > 0) {
        readOnlyOperations[readOnlyOperations.length - 1] += ` ${cleaned || normalized}`;
      } else if (lastBucket === 'doc' && documentationOperations.length > 0) {
        documentationOperations[documentationOperations.length - 1] += ` ${clause}`;
      } else if (lastBucket === 'testing' && testingOperations.length > 0) {
        testingOperations[testingOperations.length - 1] += ` ${cleaned || normalized}`;
      } else if (lastBucket === 'specialist' && specialistOperations.length > 0) {
        specialistOperations[specialistOperations.length - 1].clause += ` ${clause}`;
      }
      if (orderedOperations.length > 0) {
        orderedOperations[orderedOperations.length - 1].clause += ` ${addition}`;
      }
      continue;
    }

    // 9. Unrecognized / action-less clause -> AMBIGUOUS (never silently assume implementation)
    const { targetLabel: bareTarget } = extractAmbiguousTargetMeta(clause, { fallback: clause });
    ambiguousOperations.push({
      clause,
      targetLabel: bareTarget,
      docLabel: null,
      reason: 'Unrecognized or action-less request; intent requires clarification',
      clarificationQuestion: `What action should be taken for "${clause}" (for example: inspect/explain, document, or implement a specific change)?`,
    });
    orderedOperations.push({ kind: 'ambiguous', clause, targetLabel: bareTarget, docLabel: null });
    lastBucket = 'ambiguous';
  }

  const affirmativeText = affirmativeOperations.join(' ').trim();
  const readOnlyText = readOnlyOperations.join(' ').trim();
  const specialistText = specialistOperations.map((s) => s.clause).join(' ').trim();
  const ambiguousText = ambiguousOperations.map((a) => a.clause).join(' ').trim();

  const hasImplementationIntent = affirmativeOperations.length > 0;
  const hasAmbiguousIntent = ambiguousOperations.length > 0;
  // P0-A: Unresolved ambiguity is NEVER suppressed by affirmative implementation intent.
  const requiresClarification = hasAmbiguousIntent;
  const isAmbiguous = requiresClarification;
  const isPureDocumentation = !hasImplementationIntent && !requiresClarification && specialistOperations.length === 0 && testingOperations.length === 0 && documentationOperations.length > 0;
  const isPureTesting = !hasImplementationIntent && !requiresClarification && !isPureDocumentation && specialistOperations.length === 0 && testingOperations.length > 0;
  const isPureReadOnly = !hasImplementationIntent && !requiresClarification && !isPureDocumentation && !isPureTesting && specialistOperations.length === 0 && readOnlyOperations.length > 0;
  const isPureNegation = !hasImplementationIntent && !requiresClarification && !isPureDocumentation && !isPureTesting && !isPureReadOnly && specialistOperations.length === 0 && negatedOperations.length > 0;
  const isMixedIntent = (hasImplementationIntent || requiresClarification) && (
    (hasImplementationIntent && requiresClarification)
    || documentationOperations.length > 0
    || readOnlyOperations.length > 0
    || testingOperations.length > 0
    || specialistOperations.length > 0
    || negatedOperations.length > 0
  );

  let intentState = 'AMBIGUOUS';
  if (requiresClarification) intentState = 'AMBIGUOUS';
  else if (hasImplementationIntent) intentState = 'IMPLEMENTATION';
  else if (isPureDocumentation) intentState = 'DOCUMENTATION';
  else if (isPureTesting) intentState = 'TESTING';
  else if (isPureReadOnly) intentState = 'READ_ONLY';
  else if (specialistOperations.length > 0) intentState = 'SPECIALIST';
  else if (isPureNegation) intentState = 'NEGATED';

  const clarificationQuestion = requiresClarification
    ? ambiguousOperations.map((a) => a.clarificationQuestion).join(' ')
    : null;

  return {
    text,
    intentState,
    requiresClarification,
    clauses: rawClauses,
    affirmativeOperations,
    negatedOperations,
    documentationOperations,
    readOnlyOperations,
    testingOperations,
    specialistOperations,
    ambiguousOperations,
    orderedOperations,
    affirmativeText,
    readOnlyText,
    specialistText,
    ambiguousText,
    clarificationQuestion,
    hasImplementationIntent,
    hasAmbiguousIntent,
    isAmbiguous,
    hasMutatingAction: hasImplementationIntent,
    hasActionOrInvestigate: hasImplementationIntent || /\binvestigate\b/i.test(affirmativeText),
    isPureDocumentation,
    isDocsOnly: isPureDocumentation,
    isPureTesting,
    isPureReadOnly,
    isReadOnlyAnalysis: isPureReadOnly,
    isPureNegation,
    isMixedIntent,
  };
}

// Deterministic intent- and impact-aware risk classifier (fail-safe on invalid explicit
// overrides, monotonic against downgrades, and context-aware to avoid read-only
// discussion, pure prohibition, or UI-styling false positives).
function classifyRisk(featurePrompt, { prdPath = null, riskOverride = null, initialRisk = null, affectedPaths = [], intent: precomputedIntent = null } = {}) {
  const intent = precomputedIntent || classifyIntent(featurePrompt);
  const pathsList = (Array.isArray(affectedPaths) ? affectedPaths : [affectedPaths])
    .flatMap((p) => String(p || '').split(','))
    .map((p) => p.trim())
    .filter(Boolean);
  const pathsText = pathsList.join(' ');
  // When implementation intent or unresolved ambiguity exists, combine affirmative,
  // specialist, read-only topic context, and ambiguousText so unresolved sensitive
  // ambiguity NEVER downgrades risk while NEVER re-introducing negated clauses.
  let promptText = '';
  if (intent.hasImplementationIntent || intent.requiresClarification) {
    promptText = [intent.specialistText, intent.readOnlyText, intent.affirmativeText, intent.ambiguousText]
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  const combinedText = `${promptText} ${pathsText}`.trim();

  const destructiveRe = /\b(?:(?:drop|flush|reset)\s+(?:(?:the|all)\s+)?(?:(?:production|prod)\s+)?(?:tables?|database|db|schema|collection)|truncate\b|rm\s+-rf|(?:delete|clear)\s+(?:all\s+)?(?:(?:customer|user|prod|production)\s+)*(?:records?|rows?)(?:\s+in\s+(?:prod|production))?|delete\s+all|remove\s+(?:all\s+)?(?:customer|user)\s+accounts?\s+in\s+bulk|erase\s+(?:historical\s+|all\s+)?(?:(?:customer|user|prod|production)\s+)*data|(?:hapus|bersihkan)\s+(?:(?:massal|seluruh|semua)\s+)+(?:data|rekaman|akun|tabel|database)(?:\s+(?:pelanggan|pengguna|customer|user|transaksi))?(?:\s+di\s+(?:produksi|production))?|kosongkan\s+(?:database|db|tabel)(?:\s+(?:produksi|production))?|hilangkan\s+(?:seluruh|semua)\s+data|hapus\s+tabel\b.*\bpermanen|wipe\b|purge\b|irreversible|production[- ]data|destroy\s+(?:data|db|database)|mass\s+delet\w*|reset\s+production|nuke\b)\b/i;
  const securityBoundaryRe = /\b(?:auth(?:entication|orization)?\s+(?:bypass|policies?|policy|middleware|checks?|rules?|architecture|module)|authorization|pemeriksaan\s+autentikasi|jwt|oauth(?:\s+(?:policy|scopes?))?|rbac|idor|csrf|xss|cors\s+wildcard|refresh[-\s]+token|token\s+rotation|sql\s*injection|command\s*injection|path\s*traversal|ssrf|secrets?|credentials?|signing\s+keys?|kunci\s+enkripsi|session\s+cookie|httponly|samesite|password\s+hash\w*|hash\s+password|hashing|encrypt(?:ion)?|decrypt(?:ion)?|object[- ]level\s+auth\w*|permission\s+(?:check|enforcement)|(?:account|role|user|customer)\s+permissions?|(?:account\s+)?access[-\s]+(?:rules?|grant\s+mappings?|control|policies?)|user\s+role\s+assignment|session\s+validation|login\s+flow|account\s+recovery|hak\s+akses(?:\s+pengguna)?|izin\s+akun|aturan\s+akses|kebijakan\s+akses|pembagian\s+hak\s+pengguna|kebijakan\s+otorisasi|validasi\s+(?:sesi|token)|pemulihan\s+akun|security[- ]sensitive|security\s+boundary|(?:improve|harden|fix|update|disable|nonaktifkan|menonaktifkan)\s+(?:security|csrf|auth(?:entication|orization)?)|break\s+(?:public\s+)?api|breaking\s+(?:api|change|migration)|(?:production\s+)?(?:database\s+)?schema\s+migration|database\s+migration|(?:database|schema)\b.*\bmigration|migrate\s+(?:the\s+)?(?:(?:customer|user|production|prod)\s+)?(?:database\s+)?schema|billing\s+(?:calculation|logic|rules|engine|correction)|refund\s+(?:calculation|logic|processing|checkout|api|endpoint)|perhitungan\s+refund|payment\s+(?:fee|fees|processing|gateway|refund|endpoint|api|integration|architecture|system)|fee\s+(?:calculation|formulas?)|settlement(?:\s+rules)?|chargeback|reconciliation|financial\s+ledger|tax\s+calculation|subscription\s+charging|invoice\s+generation\s+logic|penagihan|perhitungan\s+(?:tagihan|pajak|pengembalian\s+dana)|perpajakan|pembukuan(?:\s+faktur)?|pencairan\s+dana|biaya\s+transaksi|pengembalian\s+dana|pelunasan|rekonsiliasi(?:\s+(?:keuangan|transaksi|pembayaran))?|pencatatan\s+transaksi|aturan\s+(?:tagihan|penagihan|settlement)|logika\s+pembayaran)\b/i;
  const authOrPaymentLogicRe = /\b(?:implement|fix|add|update|change|alter|configure|harden|refactor|migrate|rotate|disable|allow|verify|validate|bypass|execute|make|improve|secure|ubah|mengubah|perbaiki|memperbaiki|ganti|mengganti|perbarui|memperbarui|modifikasi|memodifikasi|nonaktifkan|menonaktifkan|matikan|mematikan|atur\s+ulang|mengatur\s+ulang|implementasikan|mengimplementasikan|tambahkan|menambahkan)\b.*\b(?:authentication|authorization|autentikasi|account\s+recovery|user\s+permissions?|account\s+permissions?|role\s+permissions?|access[-\s]+(?:rules?|grant|control|policies?)|login\s+flow|session\s+(?:token|validation|cookie)|oauth|jwt|csrf|cors|hak\s+akses|izin\s+akun|aturan\s+akses|kebijakan\s+akses|otorisasi|pemulihan\s+akun|validasi\s+(?:sesi|token)|hash\s+password|payment\s+(?:transaction\s+|fee\s+)?(?:processing|gateway|webhook|charge|refund|calculation|formulas?|endpoint|api)|billing\s+(?:calculation|engine|webhook|charge|rules)|checkout\s+(?:flow|api|payment|refund)|pembayaran|penagihan|tagihan|pengembalian\s+dana|perhitungan\s+(?:refund|pajak)|perpajakan|pembukuan|faktur|pencairan\s+dana|rekonsiliasi|settlement|stripe)\b/i;
  const isUiStylingOnly = /\b(?:css|style|styling|alignment|align|padding|margin|color|theme|dark\s+mode|light\s+mode|toggle|icon|label|font|spacing|layout|responsive|hover|tooltip|placeholder|wording|button\s+text|sidebar|modal)\b/i.test(promptText)
    && !destructiveRe.test(combinedText)
    && !securityBoundaryRe.test(combinedText)
    && !(pathsList.length > 0 && SENSITIVE_PATH_RE.test(pathsText))
    && !/\b(?:bypass|hashing|token|secret|credential|sql|database|migration|webhook|charge|gateway|endpoint)\b/i.test(promptText);
  const isLocalizedNullOrTypoFix = /\b(?:null\s+check|null\s+validation|validasi\s+null|undefined\s+check|off[- ]by[- ]one|typo|guard\s+clause|nil\s+check)\b/i.test(promptText)
    && !destructiveRe.test(combinedText)
    && !securityBoundaryRe.test(combinedText)
    && !(pathsList.length > 0 && SENSITIVE_PATH_RE.test(pathsText))
    && !/\b(?:sql|database|migration|payment|billing|auth|jwt|oauth)\b/i.test(promptText);

  let autoRisk = 'LOW';
  let autoReason = 'Localized, low-impact daily engineering task';
  if (intent.isPureNegation) {
    autoRisk = 'LOW';
    autoReason = 'Prohibition / no-op request; no affirmative mutating operation';
  } else if (intent.isPureReadOnly || intent.isPureDocumentation || intent.isPureTesting || (!intent.hasImplementationIntent && !intent.isAmbiguous && intent.specialistOperations.length > 0)) {
    autoRisk = 'LOW';
    autoReason = 'Read-only analysis, verification/testing, specialist audit, or documentation-only task; no mutating code operation';
  } else if (destructiveRe.test(combinedText)) {
    autoRisk = 'CRITICAL';
    autoReason = intent.isAmbiguous
      ? 'Ambiguous request touching destructive production/data operation; clarification required before execution'
      : 'Destructive or irreversible production/data operation';
  } else if (!isUiStylingOnly && (securityBoundaryRe.test(combinedText) || authOrPaymentLogicRe.test(promptText) || (pathsList.length > 0 && SENSITIVE_PATH_RE.test(pathsText)))) {
    autoRisk = 'HIGH';
    if (intent.isAmbiguous) {
      autoReason = 'Ambiguous request touching sensitive security, auth, payment, or migration boundary; clarification required before any code modification';
    } else {
      autoReason = pathsList.length > 0 && SENSITIVE_PATH_RE.test(pathsText)
        ? 'Affected paths touch security, auth, payment, or migration boundary'
        : 'Security boundary, auth/authz, crypto, payment processing, migration, or breaking API impact';
    }
  } else if (!isUiStylingOnly && !isLocalizedNullOrTypoFix && (prdPath || /\b(?:api|endpoint|database|sql|query|pagination|integration|webhook|state\s+machine|multi[- ]?module|extend|dashboard|service|controller|repository|canonical\s+url|invoice)\b/i.test(combinedText))) {
    autoRisk = 'MEDIUM';
    autoReason = intent.isAmbiguous
      ? 'Ambiguous request touching API, database, or business module; clarification required'
      : (prdPath ? 'PRD-backed or multi-component feature scope' : 'API, business logic, SQL/database, or multi-module scope');
  } else if (intent.isAmbiguous) {
    autoReason = 'Ambiguous or action-less request; clarification required before execution';
  }

  if (initialRisk !== null && initialRisk !== undefined && initialRisk !== '') {
    const initNorm = String(initialRisk).trim().toUpperCase();
    if (!VALID_RISK_LEVELS.has(initNorm)) {
      return { ok: false, error: `Invalid initial risk "${initialRisk}". Expected LOW, MEDIUM, HIGH, or CRITICAL.` };
    }
    if (RISK_ORDER[initNorm] > RISK_ORDER[autoRisk]) {
      autoRisk = initNorm;
      autoReason = `Retained pre-discovery ${initNorm} risk floor`;
    }
  }

  if (riskOverride !== null && riskOverride !== undefined && riskOverride !== '') {
    const norm = String(riskOverride).trim().toUpperCase();
    if (!VALID_RISK_LEVELS.has(norm)) {
      return { ok: false, error: `Invalid risk classification "${riskOverride}". Expected LOW, MEDIUM, HIGH, or CRITICAL.` };
    }
    if (RISK_ORDER[norm] < RISK_ORDER[autoRisk]) {
      return {
        ok: false,
        error: `Risk override "${norm}" cannot downgrade detected ${autoRisk} risk (${autoReason}).`,
      };
    }
    return {
      ok: true,
      risk: norm,
      autoRisk,
      affectedPaths: pathsList,
      reason: norm === autoRisk
        ? autoReason
        : `Explicit risk classification: ${norm} (escalated from ${autoRisk})`,
    };
  }
  return { ok: true, risk: autoRisk, autoRisk, affectedPaths: pathsList, reason: autoReason };
}

// Compact decision-table router separating:
// 1. Agent selection: AUTO (default) vs MANUAL (--agent/--agents)
// 2. Workflow profile: QUICK | COORDINATED | FULL
// 3. Execution mode: lean | standard | full
// Risk safeguards are never bypassed by mode or manual selection.
function classifyAndRoute({
  featurePrompt = '',
  prdPath = null,
  mode = 'standard',
  selectionMode = 'auto',
  selectedAgents = [],
  riskOverride = null,
  initialRisk = null,
  profileOverride = null,
  affectedPaths = [],
} = {}) {
  const normMode = String(mode || 'standard').trim().toLowerCase();
  if (!VALID_MODES.has(normMode)) {
    return { ok: false, error: `Invalid execution mode "${mode}". Use lean, standard, or full.` };
  }
  const normSel = String(selectionMode || 'auto').trim().toLowerCase();
  if (normSel !== 'auto' && normSel !== 'manual') {
    return { ok: false, error: `Invalid selectionMode "${selectionMode}". Use auto or manual.` };
  }
  const intent = classifyIntent(featurePrompt);
  const riskCheck = classifyRisk(featurePrompt, { prdPath, riskOverride, initialRisk, affectedPaths, intent });
  if (!riskCheck.ok) return riskCheck;
  const risk = riskCheck.risk;
  const pathsList = riskCheck.affectedPaths || [];
  const pathsText = pathsList.join(' ');

  let normProfileOverride = null;
  if (profileOverride !== null && profileOverride !== undefined && profileOverride !== '') {
    normProfileOverride = String(profileOverride).trim().toUpperCase();
    if (!VALID_PROFILES.has(normProfileOverride)) {
      return { ok: false, error: `Invalid workflow profile "${profileOverride}". Use QUICK, COORDINATED, or FULL.` };
    }
  }

  const text = intent.hasImplementationIntent
    ? [intent.specialistText, intent.readOnlyText, intent.affirmativeText].filter(Boolean).join(' ').trim()
    : (intent.specialistText || intent.text);
  const specialistKinds = new Set(intent.specialistOperations.map((s) => s.kind));
  const isAmbiguous = intent.intentState === 'AMBIGUOUS';
  const isExplain = intent.intentState === 'READ_ONLY' || intent.intentState === 'NEGATED';
  const isDocsOnly = intent.intentState === 'DOCUMENTATION';
  const isReadOnlyTesting = intent.intentState === 'TESTING';
  const isSeoOnly = intent.intentState === 'SPECIALIST' && specialistKinds.has('seo');
  const isReviewOnly = intent.intentState === 'SPECIALIST' && !isSeoOnly && specialistKinds.has('review');
  const isResearchOnly = intent.intentState === 'SPECIALIST' && specialistKinds.has('research');
  const isUiDesignOnly = intent.intentState === 'SPECIALIST' && specialistKinds.has('ui-ux');
  const isTestOnly = /\b(?:write|add)\s+(?:unit\s+|integration\s+|regression\s+)?tests?\b/i.test(text)
    && !/\b(?:implement|build|redesign|migration)\b/i.test(text);

  const isPureUiStyling = /\b(?:css|style|styling|alignment|align|padding|margin|color|theme|dark\s+mode|light\s+mode|toggle|icon|label|font|spacing|layout|responsive|hover|tooltip|placeholder|wording|button\s+text|sidebar|modal)\b/i.test(text)
    && !/\b(?:api|endpoint|server|sql|query|database|tables?|migration|schema|auth(?:entication|orization)?|jwt|oauth|rbac|csrf|cors|session\s+cookie|password|hashing|webhook|gateway|charge)\b/i.test(text)
    && !(pathsList.length > 0 && SENSITIVE_PATH_RE.test(pathsText));
  const pathNeedsBackend = /(?:^|[\/\s])(?:api|server|backend|db|sql|migrations?|auth|session|permissions?|payment|payments|billing|services?|controllers?|models?|routes?)(?:[\/\._-]|\b)/i.test(pathsText);
  const pathNeedsFrontend = /(?:^|[\/\s])(?:ui|frontend|components?|pages?|views?|styles?|css)(?:[\/\._-]|\b)|\.(?:tsx|jsx|vue|svelte|css|scss|html)\b/i.test(pathsText);
  const needsBackend = (!isPureUiStyling && /\b(?:backend|api|endpoint|server|sql|query|database|tables?|rows?|migration|schema|validation|validasi|pagination|integration|auth(?:entication|orization)?|autentikasi|login\s+flow|account\s+recovery|(?:account|role|user|customer)\s+permissions?|access[-\s]+(?:rules?|grant|control|policies?)|hak\s+akses|izin\s+akun|aturan\s+akses|pembagian\s+hak|otorisasi|pemulihan\s+akun|validasi\s+(?:sesi|token)|hash\s+password|jwt|oauth|rbac|csrf|cors|session\s+cookie|httponly|samesite|signing\s+keys?|kunci\s+enkripsi|password|hashing|webhook|payment|billing|refund|settlement|chargeback|reconciliation|ledger|tax|subscription|pembayaran|penagihan|tagihan|pengembalian\s+dana|pelunasan|transaksi|invoice|order\s+service|customer\s+accounts?|akun\s+pengguna|user\s+data|data\s+(?:customer|pelanggan)|controller|service|repository|utility)\b/i.test(text))
    || pathNeedsBackend;
  const needsFrontend = (/\b(?:frontend|rendering|ui\b|css|style|styling|alignment|color|icon|placeholder|wording|sidebar|navigation|nav(?:bar)?|dark\s+mode|toggle|layout|component|form|input|button|modal|dashboard|page|metadata|canonical\s+url|responsive|accessibility|a11y|html|react|vue|svelte|render|user\s+experience|\bux\b)\b/i.test(text)
    && !isDocsOnly)
    || pathNeedsFrontend;
  const needsUiUx = specialistKinds.has('ui-ux') || /\b(?:redesign|material\s+ui|new\s+screen|ux\s+flow|user\s+experience|\bux\b|wireframe|design\s+system|layout\s+overhaul)\b/i.test(text);
  const needsSeo = specialistKinds.has('seo') || (/\b(?:public\b.*\bpage|seo|json-ld|canonical|sitemap|robots\.txt|search[- ]engine|indexable)\b/i.test(text)
    && !/\b(?:private\s+dashboard|authenticated|internal\s+tool)\b/i.test(text));
  const needsResearch = specialistKinds.has('research') || /\b(?:research|third[- ]party|external\s+api|oauth\s+provider|stripe|latest\s+spec|sdk\s+compatibility|compare\s+(?:the\s+)?(?:latest\s+|current\s+)?(?:oauth\s+)?sdks?)\b/i.test(text);
  const needsReview = specialistKinds.has('review');

  let category = 'IMPLEMENTATION';
  let baseAgents = [];
  let directOrchestrator = null;
  let nonImplementationFullExempt = false;
  let needsDiscovery = false;

  if (isAmbiguous) {
    category = 'AMBIGUOUS';
    needsDiscovery = false;
    directOrchestrator = 'clarification-required';
    nonImplementationFullExempt = true;
  } else if (isExplain) {
    category = 'ANALYSIS';
    directOrchestrator = 'read-only-inspection';
    nonImplementationFullExempt = true;
  } else if (isReadOnlyTesting) {
    category = 'TESTING';
    directOrchestrator = 'read-only-verification';
    nonImplementationFullExempt = true;
  } else if (isDocsOnly) {
    category = 'DOCUMENTATION';
    directOrchestrator = 'safe-doc-edit';
    nonImplementationFullExempt = true;
  } else if (isReviewOnly) {
    category = 'REVIEW';
    baseAgents = /\b(?:spec|contract|prd)\b/i.test(text)
      ? ['spec-compliance-reviewer', 'quality-unslop-reviewer']
      : ['quality-unslop-reviewer'];
    nonImplementationFullExempt = true;
  } else if (isResearchOnly) {
    category = 'RESEARCH';
    baseAgents = ['researcher'];
    nonImplementationFullExempt = true;
  } else if (isUiDesignOnly) {
    category = 'UI_UX';
    baseAgents = ['ui-ux-designer'];
    nonImplementationFullExempt = true;
  } else if (isSeoOnly) {
    category = 'SEO';
    baseAgents = ['seo-specialist'];
    nonImplementationFullExempt = true;
  } else {
    if (isTestOnly) category = 'TESTING';
    else if (/\b(?:investigate|intermittently\s+fail|debug|diagnose)\b/i.test(text)) category = 'DEBUG';
    else if (/\b(?:sql|database|query|index)\b/i.test(text) && !needsFrontend) category = 'DATABASE';
    else if (/\b(?:optimize|latency|performance|slow)\b/i.test(text)) category = 'PERFORMANCE';
    else if (risk === 'HIGH' || risk === 'CRITICAL') category = 'SECURITY';
    else if (/\b(?:bug|fix|null\s+check|crash|error|fail|issue)\b/i.test(text)) category = 'BUGFIX';
    else if (/\b(?:refactor|clean\s+up|simplify)\b/i.test(text)) category = 'REFACTOR';
    else category = 'FEATURE';

    if (!needsBackend && !needsFrontend && !needsUiUx && !needsSeo && !needsResearch && pathsList.length === 0 && !prdPath) {
      needsDiscovery = true;
      directOrchestrator = 'targeted-discovery-or-clarify';
    } else {
      const set = new Set();
      if (needsResearch) set.add('researcher');
      if (needsUiUx) set.add('ui-ux-designer');
      if (needsSeo) set.add('seo-specialist');
      if (needsReview) set.add('quality-unslop-reviewer');
      if (needsBackend) set.add('backend-engineer');
      if (needsFrontend && (!/\b(?:sql|database|query)\b/i.test(text) || pathNeedsFrontend || /\b(?:api|endpoint|page|table|dashboard|ui|metadata|canonical)\b/i.test(text))) {
        set.add('frontend-engineer');
      }
      baseAgents = CANONICAL_AGENTS.filter((id) => set.has(id));
    }
  }

  // Validate manual selection first (even when ambiguous, invalid agent IDs fail closed)
  const requestedManualAgents = [];
  const selectedSet = new Set();
  if (normSel === 'manual') {
    for (const id of selectedAgents) {
      if (!ALL_AGENT_IDS.has(id)) {
        return { ok: false, error: `Unknown manual agent "${id}".` };
      }
      requestedManualAgents.push(id);
      if (!intent.requiresClarification) selectedSet.add(id);
    }
    if (!intent.requiresClarification) {
      nonImplementationFullExempt = false;
      needsDiscovery = false;
    }
  } else {
    for (const id of baseAgents) selectedSet.add(id);
  }

  const highRisk = RISK_ORDER[risk] >= RISK_ORDER.HIGH;
  const complexScope = !nonImplementationFullExempt && (Boolean(prdPath)
    || /\b(?:complex|full[- ]stack|end[- ]to[- ]end|cross[- ]domain|architecture|platform|multi[- ]tenant|payment\s+platform)\b/i.test(text)
    || (selectedSet.has('backend-engineer') && selectedSet.has('frontend-engineer') && (needsUiUx || needsSeo || needsResearch)));

  // Determine workflow profile monotonically before adding mandatory safeguards
  let profile = 'QUICK';
  if (highRisk || normMode === 'full' || complexScope) {
    profile = 'FULL';
  } else if (
    selectedSet.has('pm-architect')
    || (selectedSet.has('spec-compliance-reviewer') && selectedSet.has('quality-unslop-reviewer') && selectedSet.has('qa-engineer'))
  ) {
    profile = 'FULL';
  } else if (selectedSet.size >= 2 || requestedManualAgents.length >= 2) {
    profile = 'COORDINATED';
  }

  if (normProfileOverride) {
    if (PROFILE_ORDER[normProfileOverride] < PROFILE_ORDER[profile]) {
      return {
        ok: false,
        error: `Workflow profile override "${normProfileOverride}" cannot downgrade required ${profile} profile.`,
      };
    }
    profile = normProfileOverride;
  }

  // P0-A & P0-B: Ambiguity is a governance gate that blocks BOTH AUTO and MANUAL,
  // as well as FULL and HIGH/CRITICAL, until the user clarifies every unresolved
  // operation. Conservative risk, approval requirement, and preserved intent remain intact.
  const escalatedSafeguards = [];
  const holdForClarification = intent.requiresClarification;
  const needsFullMandatory = !holdForClarification
    && profile === 'FULL'
    && (!nonImplementationFullExempt || normMode === 'full' || highRisk || Boolean(normProfileOverride === 'FULL'));
  if (needsFullMandatory) {
    for (const reqRole of MANDATORY_AGENTS) {
      if (!selectedSet.has(reqRole)) {
        selectedSet.add(reqRole);
        if (normSel === 'manual' || highRisk) escalatedSafeguards.push(reqRole);
      }
    }
    // For HIGH/CRITICAL or FULL implementation with no worker yet, ensure at least one owning engineer
    if (!nonImplementationFullExempt && !selectedSet.has('backend-engineer') && !selectedSet.has('frontend-engineer')) {
      const fallbackWorker = needsFrontend && !needsBackend ? 'frontend-engineer' : 'backend-engineer';
      selectedSet.add(fallbackWorker);
    }
  }

  const agents = holdForClarification ? [] : CANONICAL_AGENTS.filter((id) => selectedSet.has(id));
  const reviewerSet = new Set();
  if (profile === 'FULL' && needsFullMandatory) {
    reviewerSet.add('spec-compliance-reviewer');
    reviewerSet.add('quality-unslop-reviewer');
  } else if (highRisk && !holdForClarification) {
    reviewerSet.add('quality-unslop-reviewer');
  }
  for (const r of ['spec-compliance-reviewer', 'quality-unslop-reviewer']) {
    if (!holdForClarification && selectedSet.has(r)) reviewerSet.add(r);
  }

  const verification = {
    approvalRequired: profile === 'FULL' || highRisk,
    formalContractRequired: !holdForClarification && profile === 'FULL' && (!nonImplementationFullExempt || normMode === 'full' || highRisk || normProfileOverride === 'FULL'),
    reviewersRequired: [...reviewerSet],
    qaRequired: !holdForClarification && ((profile === 'FULL' && needsFullMandatory) || highRisk || selectedSet.has('qa-engineer')),
    targetedChecksRequired: !holdForClarification && (agents.some((a) => a === 'backend-engineer' || a === 'frontend-engineer')
      || ['BUGFIX', 'IMPLEMENTATION', 'REFACTOR', 'DATABASE', 'PERFORMANCE', 'TESTING', 'DEBUG'].includes(category)),
    diffInspectionRequired: !holdForClarification && !isExplain && !isReadOnlyTesting,
  };

  const result = {
    ok: true,
    intentState: intent.intentState,
    requiresClarification: holdForClarification,
    selectionMode: normSel,
    mode: normMode,
    profile,
    risk,
    riskReason: riskCheck.reason,
    category,
    selectedAgents: agents,
    affectedPaths: pathsList,
    needsDiscovery,
    directOrchestrator: agents.length === 0 ? directOrchestrator : null,
    clarificationQuestion: holdForClarification ? intent.clarificationQuestion : null,
    escalatedSafeguards,
    verification,
  };
  if (holdForClarification) {
    const pendingAgents = requestedManualAgents.length > 0
      ? CANONICAL_AGENTS.filter((id) => requestedManualAgents.includes(id))
      : [];
    if (pendingAgents.length > 0) result.pendingAgents = pendingAgents;
    if (intent.hasImplementationIntent) {
      result.preservedOperations = [...intent.affirmativeOperations];
    }
    result.recoveryState = {
      selectionMode: normSel,
      mode: normMode,
      profile,
      riskFloor: risk,
      prdPath: prdPath || null,
      affectedPaths: pathsList,
      pendingAgents,
      unresolvedOperations: intent.ambiguousOperations.map((a) => a.clause),
      orderedOperations: intent.orderedOperations.map((o) => ({ ...o })),
      preservedIntent: {
        affirmative: [...intent.affirmativeOperations],
        readOnly: [...intent.readOnlyOperations],
        documentation: [...intent.documentationOperations],
        testing: [...intent.testingOperations],
        specialist: intent.specialistOperations.map((s) => ({ kind: s.kind, clause: s.clause })),
        negated: [...intent.negatedOperations],
      },
    };
  }
  return result;
}

// Re-route cleanly after a user clarifies an ambiguous turn:
// - Binds short clarification replies ("document only", "both", "implement it", "explain only",
//   "skip it") to the exact unresolvedOperations target so no domain/risk context is lost.
// - Refuses non-disambiguating confirmations ("yes", "ok", "lanjut", "either") and retains
//   unresolvedOperations + monotonic riskFloor across repeated clarification rounds.
// - Preserves original operation order and deduplicates repeated clauses during reclassification.
function resumeAfterClarification(recoveryState, clarificationText) {
  if (!recoveryState || typeof recoveryState !== 'object') {
    return { ok: false, error: 'Missing recoveryState for clarification resume.' };
  }
  const clarified = String(clarificationText || '').trim();
  if (!clarified) {
    return { ok: false, error: 'Clarification response cannot be empty.' };
  }

  const p = recoveryState.preservedIntent || {};
  const ordered = Array.isArray(recoveryState.orderedOperations) && recoveryState.orderedOperations.length > 0
    ? recoveryState.orderedOperations.map((o) => ({ ...o }))
    : [
      ...(Array.isArray(recoveryState.unresolvedOperations) ? recoveryState.unresolvedOperations.map((c) => ({ kind: 'ambiguous', clause: c })) : []),
      ...(Array.isArray(p.affirmative) ? p.affirmative.map((c) => ({ kind: 'affirmative', clause: c })) : []),
      ...(Array.isArray(p.readOnly) ? p.readOnly.map((c) => ({ kind: 'readOnly', clause: c })) : []),
      ...(Array.isArray(p.documentation) ? p.documentation.map((c) => ({ kind: 'documentation', clause: c })) : []),
      ...(Array.isArray(p.testing) ? p.testing.map((c) => ({ kind: 'testing', clause: c })) : []),
      ...(Array.isArray(p.specialist) ? p.specialist.map((s) => ({ kind: 'specialist', clause: typeof s === 'string' ? s : s.clause })) : []),
      ...(Array.isArray(p.negated) ? p.negated.map((c) => ({ kind: 'negated', clause: c })) : []),
    ];

  const normKey = (s) => String(s || '').toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ').trim();
  const extractMeta = (entry) => {
    const extracted = extractAmbiguousTargetMeta(entry.clause, { fallback: entry.clause });
    const hasSpecificEntryTarget = entry.targetLabel && entry.targetLabel !== 'this change' && entry.targetLabel !== entry.clause;
    return {
      targetLabel: hasSpecificEntryTarget ? entry.targetLabel : extracted.targetLabel,
      docLabel: entry.docLabel !== undefined && entry.docLabel !== null ? entry.docLabel : extracted.docLabel,
    };
  };

  const PRONOUN_RE = /\b(?:it|them|this|that|itu|tersebut)\b/i;

  const hasPreservedNonAmbiguous = ordered.some((o) => o.kind !== 'ambiguous');
  const unresolvedIndices = ordered.map((o, idx) => (o.kind === 'ambiguous' ? idx : -1)).filter((i) => i >= 0);
  const rewriteAmbiguous = (buildFn) => ordered.flatMap((entry) => (
    entry.kind === 'ambiguous' ? buildFn(entry, extractMeta(entry)) : [entry.clause]
  ));

  // Classified exactly once; WAIT / RESUME / bare confirmations / unrecognized text never replace or
  // authorize the original operations, they only keep (or defer) the ambiguity gate.
  const replyClass = classifyClarificationReply(clarified);
  const wasDeferred = recoveryState.status === 'DEFERRED';
  if (replyClass === 'WAIT' && unresolvedIndices.length === 0) {
    // Nothing is pending: do not revive an obsolete ambiguity and never dispatch on WAIT.
    return { ok: true, status: 'RESOLVED', requiresClarification: false, selectedAgents: [], resolvedPrompt: ordered.map((o) => o.clause).join('; ') };
  }
  let finalClauses = [];
  if (replyClass !== 'EXPLICIT_CLARIFICATION') {
    finalClauses = ordered.map((o) => o.clause);
  } else if (DOC_ONLY_REPLY_RE.test(clarified)) {
    finalClauses = rewriteAmbiguous((_e, { targetLabel, docLabel }) => [
      `Document existing ${targetLabel} in ${docLabel || 'documentation'}`,
    ]);
  } else if (BOTH_OR_IMPL_REPLY_RE.test(clarified)) {
    finalClauses = rewriteAmbiguous((_e, { targetLabel, docLabel }) => [
      docLabel ? `Implement ${targetLabel} and document it in ${docLabel}` : `Implement ${targetLabel}`,
    ]);
  } else if (READ_ONLY_REPLY_RE.test(clarified)) {
    finalClauses = rewriteAmbiguous((_e, { targetLabel }) => [`Explain ${targetLabel}`]);
  } else if (SKIP_REPLY_RE.test(clarified)) {
    finalClauses = rewriteAmbiguous((_e, { targetLabel }) => (
      hasPreservedNonAmbiguous ? [] : [`Do not modify ${targetLabel}`]
    ));
  } else {
    // Explicit clarification text: substitute pronouns with targetLabel when no concrete domain
    // noun is named, replace addressed ambiguous slot(s) in-place, and keep unaddressed ambiguous
    // operations when multiple existed.
    let usedClarified = false;
    const clarifiedHasMultiTarget = unresolvedIndices.length > 1;
    const clarifiedLow = clarified.toLowerCase();
    for (let i = 0; i < ordered.length; i += 1) {
      const entry = ordered[i];
      if (entry.kind !== 'ambiguous') {
        finalClauses.push(entry.clause);
        continue;
      }
      const { targetLabel } = extractMeta(entry);
      const targetTokens = targetLabel.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
      const addressesThis = !clarifiedHasMultiTarget
        || targetTokens.some((tok) => clarifiedLow.includes(tok));
      if (addressesThis) {
        if (!usedClarified) {
          const bound = (PRONOUN_RE.test(clarified) && !targetTokens.some((tok) => clarifiedLow.includes(tok)))
            ? clarified.replace(PRONOUN_RE, targetLabel)
            : clarified;
          finalClauses.push(bound);
          usedClarified = true;
        }
      } else {
        finalClauses.push(entry.clause);
      }
    }
    if (!usedClarified) finalClauses.unshift(clarified);
  }

  // Deduplicate repeated clauses (e.g. when user restates a preserved operation in their
  // clarification) while preserving exact first-seen operation order.
  const dedupedClauses = [];
  const seenKeys = new Set();
  for (const rawEntry of finalClauses) {
    const subClauses = String(rawEntry || '').split(/(?:;|\.(?=\s|$))/).map((c) => c.trim()).filter(Boolean);
    for (const sc of subClauses) {
      const key = normKey(sc);
      if (!key || seenKeys.has(key)) continue;
      // Also avoid re-adding a standalone preserved clause already contained verbatim inside
      // an earlier compound clarification clause.
      const alreadyContained = [...seenKeys].some((existing) => existing.length > key.length && existing.includes(key));
      if (alreadyContained) continue;
      seenKeys.add(key);
      dedupedClauses.push(sc);
    }
  }

  const combinedPrompt = dedupedClauses.join('; ');
  const resolvedIntent = classifyIntent(combinedPrompt);
  // When a user clarifies an ambiguous prompt as pure documentation / read-only / testing
  // / negation (no implementation intent), do not force a pending manual coding agent or
  // prior mutating risk floor to escalate a non-mutating request. Otherwise preserve riskFloor
  // monotonically so resolved mutating clarifications NEVER downgrade risk.
  const isNonMutatingResolution = !resolvedIntent.requiresClarification
    && !resolvedIntent.hasImplementationIntent
    && ['DOCUMENTATION', 'READ_ONLY', 'TESTING', 'NEGATED'].includes(resolvedIntent.intentState);
  const keepRiskFloor = Boolean(
    recoveryState.riskFloor
    && VALID_RISK_LEVELS.has(String(recoveryState.riskFloor).toUpperCase())
    && (resolvedIntent.requiresClarification || !isNonMutatingResolution)
  );
  const useManual = recoveryState.selectionMode === 'manual'
    && Array.isArray(recoveryState.pendingAgents)
    && recoveryState.pendingAgents.length > 0
    && !isNonMutatingResolution;

  const routed = classifyAndRoute({
    featurePrompt: combinedPrompt,
    prdPath: recoveryState.prdPath || null,
    mode: recoveryState.mode || 'standard',
    selectionMode: useManual ? 'manual' : 'auto',
    selectedAgents: useManual ? recoveryState.pendingAgents : [],
    initialRisk: keepRiskFloor ? recoveryState.riskFloor : null,
    affectedPaths: Array.isArray(recoveryState.affectedPaths) ? recoveryState.affectedPaths : [],
  });
  if (routed.ok) {
    routed.resolvedPrompt = combinedPrompt;
    if (routed.requiresClarification && routed.recoveryState) {
      // AMBIGUOUS+WAIT -> DEFERRED; DEFERRED stays DEFERRED on WAIT/unknown/bare replies and only
      // RESUME or a real clarification reopens it (to AMBIGUOUS, never to implementation).
      const deferred = replyClass === 'WAIT' || (wasDeferred && (replyClass === 'UNRECOGNIZED' || replyClass === 'STILL_AMBIGUOUS'));
      routed.status = deferred ? 'DEFERRED' : 'AMBIGUOUS';
      Object.assign(routed.recoveryState, deferred
        ? { status: 'DEFERRED', resumeRequired: true, originalIntentPreserved: true, ambiguityPending: true }
        : { status: 'AMBIGUOUS' });
    }
  }
  return routed;
}

// Dynamic escalation: add only missing agents when a discovery warrants it,
// enforce monotonic risk/profile escalation, preserve completed work, and
// require re-approval when risk or profile escalates to FULL.
function planEscalation({
  profile = 'QUICK',
  risk = 'LOW',
  newRisk = null,
  targetProfile = null,
  selectedAgents = [],
  completedAgents = [],
  neededAgent,
  reason = '',
} = {}) {
  const agent = String(neededAgent || '').trim().toLowerCase();
  if (!ALL_AGENT_IDS.has(agent)) {
    return { ok: false, error: `Unknown escalation agent "${neededAgent || ''}".` };
  }
  if (!String(reason || '').trim()) {
    return { ok: false, error: 'Dynamic escalation requires an explicit discovery reason.' };
  }
  const pNorm = String(profile || 'QUICK').trim().toUpperCase();
  const rNorm = String(risk || 'LOW').trim().toUpperCase();
  if (!VALID_PROFILES.has(pNorm) || !VALID_RISK_LEVELS.has(rNorm)) {
    return { ok: false, error: 'Invalid profile or risk level for escalation.' };
  }

  let nextRisk = rNorm;
  if (newRisk !== null && newRisk !== undefined && newRisk !== '') {
    const nrNorm = String(newRisk).trim().toUpperCase();
    if (!VALID_RISK_LEVELS.has(nrNorm)) {
      return { ok: false, error: `Invalid new risk level "${newRisk}". Expected LOW, MEDIUM, HIGH, or CRITICAL.` };
    }
    if (RISK_ORDER[nrNorm] < RISK_ORDER[rNorm]) {
      return { ok: false, error: `Dynamic escalation cannot downgrade risk from ${rNorm} to ${nrNorm}.` };
    }
    nextRisk = nrNorm;
  }

  let nextProfile = pNorm;
  if (targetProfile !== null && targetProfile !== undefined && targetProfile !== '') {
    const tpNorm = String(targetProfile).trim().toUpperCase();
    if (!VALID_PROFILES.has(tpNorm)) {
      return { ok: false, error: `Invalid target profile "${targetProfile}". Use QUICK, COORDINATED, or FULL.` };
    }
    if (PROFILE_ORDER[tpNorm] < PROFILE_ORDER[pNorm]) {
      return { ok: false, error: `Dynamic escalation cannot downgrade profile from ${pNorm} to ${tpNorm}.` };
    }
    nextProfile = tpNorm;
  }

  const currentSet = new Set(selectedAgents);
  const completedSet = new Set(completedAgents);
  const addedList = [];
  if (!currentSet.has(agent)) {
    currentSet.add(agent);
    addedList.push(agent);
  }

  if (agent === 'pm-architect' || nextRisk === 'HIGH' || nextRisk === 'CRITICAL') {
    nextProfile = 'FULL';
  } else if (PROFILE_ORDER[nextProfile] < PROFILE_ORDER.COORDINATED && (currentSet.size >= 2 || nextRisk === 'MEDIUM')) {
    nextProfile = 'COORDINATED';
  }

  if (nextProfile === 'FULL' || nextRisk === 'HIGH' || nextRisk === 'CRITICAL') {
    for (const reqRole of MANDATORY_AGENTS) {
      if (!currentSet.has(reqRole)) {
        currentSet.add(reqRole);
        addedList.push(reqRole);
      }
    }
  }

  const updatedAgents = CANONICAL_AGENTS.filter((id) => currentSet.has(id));
  const preservedAgents = CANONICAL_AGENTS.filter((id) => completedSet.has(id));
  const addedAgents = CANONICAL_AGENTS.filter((id) => addedList.includes(id));

  return {
    ok: true,
    added: addedAgents.length > 0,
    addedAgents,
    preservedAgents,
    selectedAgents: updatedAgents,
    previousProfile: pNorm,
    profile: nextProfile,
    previousRisk: rNorm,
    risk: nextRisk,
    reason: String(reason).trim(),
    recheckOwnership: addedAgents.some((id) => WORKER_AGENTS.includes(id)),
    reassessApproval: nextProfile === 'FULL' || nextRisk === 'HIGH' || nextRisk === 'CRITICAL',
    invalidateApproval: pNorm !== nextProfile || RISK_ORDER[nextRisk] > RISK_ORDER[rNorm],
    restartWorkflow: false,
  };
}

const VALID_ARTIFACT_KINDS = new Set(['research-report', 'ui-ux-spec', 'seo-spec', 'task-contract']);

function readCliTextFile(filePath, usage) {
  if (!filePath) {
    console.error(usage);
    return null;
  }
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    console.error(`File not found: ${filePath}`);
    return null;
  }
  if (!stat.isFile()) {
    console.error(`Not a file: ${filePath}`);
    return null;
  }
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    console.error(`Cannot read ${filePath}: ${err.message}`);
    return null;
  }
}

function compactRecoveryState(recoveryState) {
  if (!recoveryState || typeof recoveryState !== 'object') return recoveryState;
  const slim = {
    selectionMode: recoveryState.selectionMode,
    mode: recoveryState.mode,
    profile: recoveryState.profile,
    riskFloor: recoveryState.riskFloor,
  };
  if (recoveryState.status === 'DEFERRED' || recoveryState.status === 'AMBIGUOUS') slim.status = recoveryState.status;
  if (recoveryState.status === 'DEFERRED') {
    slim.resumeRequired = true;
    slim.originalIntentPreserved = true;
    slim.ambiguityPending = true;
  }
  if (recoveryState.prdPath) slim.prdPath = recoveryState.prdPath;
  if (Array.isArray(recoveryState.affectedPaths) && recoveryState.affectedPaths.length > 0) {
    slim.affectedPaths = recoveryState.affectedPaths;
  }
  if (Array.isArray(recoveryState.pendingAgents) && recoveryState.pendingAgents.length > 0) {
    slim.pendingAgents = recoveryState.pendingAgents;
  }
  if (Array.isArray(recoveryState.unresolvedOperations) && recoveryState.unresolvedOperations.length > 0) {
    slim.unresolvedOperations = recoveryState.unresolvedOperations;
  }
  if (Array.isArray(recoveryState.orderedOperations) && recoveryState.orderedOperations.length > 0) {
    slim.orderedOperations = recoveryState.orderedOperations;
  }
  if (recoveryState.preservedIntent && typeof recoveryState.preservedIntent === 'object') {
    const nonEmpty = {};
    for (const [k, v] of Object.entries(recoveryState.preservedIntent)) {
      if (Array.isArray(v) && v.length > 0) nonEmpty[k] = v;
    }
    if (Object.keys(nonEmpty).length > 0) slim.preservedIntent = nonEmpty;
  }
  return slim;
}

const MANAGED_STATE_MARKER = 'ship-feature-recovery-state-v1';

// Never persist a recovery state that cannot reconstruct the original intent.
function incompleteRecoveryStateError(rs) {
  const filled = (v) => Array.isArray(v) && v.length > 0;
  if (rs && typeof rs === 'object' && filled(rs.orderedOperations) && filled(rs.unresolvedOperations)) return null;
  return { ok: false, errorCode: 'RECOVERY_STATE_INCOMPLETE', error: 'Clarification is required but no complete recovery state is available; refusing to write an empty state file.' };
}

function readStateFileSafely(filePath, fsImpl = fs) {
  const statOpts = fsImpl === fs ? { bigint: true } : undefined;
  let preStat;
  try {
    preStat = statOpts ? fsImpl.lstatSync(filePath, statOpts) : fsImpl.lstatSync(filePath);
    if (preStat.isSymbolicLink()) {
      return { ok: false, exists: true, symlink: true, regular: false, managed: false, errorCode: 'SYMLINK_STATE_FILE', error: `Refusing to read recovery state through symbolic link "${filePath}".` };
    }
    if (!preStat.isFile()) {
      return { ok: false, exists: true, symlink: false, regular: false, managed: false, errorCode: 'INVALID_STATE_FILE', error: `Recovery state path "${filePath}" is not a regular file.` };
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: false, exists: false, symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_READ_ERROR', error: `Cannot read recovery state file "${filePath}": ENOENT` };
    }
    return { ok: false, exists: true, symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_READ_ERROR', error: `Cannot read recovery state file "${filePath}": ${err.message}` };
  }

  const hasNoFollow = typeof fsImpl.constants.O_NOFOLLOW === 'number';
  const readFlags = fsImpl.constants.O_RDONLY | (hasNoFollow ? fsImpl.constants.O_NOFOLLOW : 0);
  let fd;
  try {
    fd = fsImpl.openSync(filePath, readFlags);
  } catch (err) {
    if (err && err.code === 'ELOOP') {
      return { ok: false, exists: true, symlink: true, regular: false, managed: false, errorCode: 'SYMLINK_STATE_FILE', error: `Refusing to read recovery state through symbolic link "${filePath}".` };
    }
    if (err && err.code === 'ENOENT') {
      // Distinguish true deletion from a concurrent dangling-symlink / replacement race after preStat succeeded.
      try {
        const raceStat = statOpts ? fsImpl.lstatSync(filePath, statOpts) : fsImpl.lstatSync(filePath);
        if (raceStat.isSymbolicLink()) {
          return { ok: false, exists: true, symlink: true, regular: false, managed: false, errorCode: 'SYMLINK_STATE_FILE', error: `Refusing to read recovery state through symbolic link "${filePath}".` };
        }
        return { ok: false, exists: true, symlink: false, regular: raceStat.isFile(), managed: false, errorCode: 'STATE_FILE_RACE_ERROR', error: `Detected concurrent replacement while opening "${filePath}".` };
      } catch (reErr) {
        if (reErr && reErr.code === 'ENOENT') {
          return { ok: false, exists: false, symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_RACE_ERROR', error: `Recovery state file "${filePath}" disappeared concurrently while opening.` };
        }
      }
    }
    return { ok: false, exists: err?.code !== 'ENOENT', symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_READ_ERROR', error: `Cannot read recovery state file "${filePath}": ${err.message}` };
  }

  let raw;
  try {
    const fdStat = statOpts ? fsImpl.fstatSync(fd, statOpts) : fsImpl.fstatSync(fd);
    if (!fdStat.isFile()) {
      return { ok: false, exists: true, symlink: false, regular: false, managed: false, errorCode: 'INVALID_STATE_FILE', error: `Recovery state path "${filePath}" is not a regular file.` };
    }
    // Cross-OS identity check (essential on Windows where O_NOFOLLOW is unavailable):
    // compare 64-bit NTFS ino/dev via BigInt when using native fs so swapped symlinks/files never slip through.
    if (preStat.ino && fdStat.ino && (preStat.ino !== fdStat.ino || preStat.dev !== fdStat.dev)) {
      return { ok: false, exists: true, symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_RACE_ERROR', error: `Detected concurrent file/symlink swap while opening "${filePath}".` };
    }
    if (!hasNoFollow) {
      const postStat = statOpts ? fsImpl.lstatSync(filePath, statOpts) : fsImpl.lstatSync(filePath);
      if (postStat.isSymbolicLink()) {
        return { ok: false, exists: true, symlink: true, regular: false, managed: false, errorCode: 'SYMLINK_STATE_FILE', error: `Refusing to read recovery state through symbolic link "${filePath}".` };
      }
      if (postStat.ino && fdStat.ino && (postStat.ino !== fdStat.ino || postStat.dev !== fdStat.dev)) {
        return { ok: false, exists: true, symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_RACE_ERROR', error: `Detected concurrent file swap on "${filePath}".` };
      }
    }
    raw = fsImpl.readFileSync(fd, 'utf8');
  } catch (err) {
    return { ok: false, exists: true, symlink: false, regular: false, managed: false, errorCode: 'STATE_FILE_READ_ERROR', error: `Cannot read recovery state file "${filePath}": ${err.message}` };
  } finally {
    fsImpl.closeSync(fd);
  }

  try {
    const parsed = JSON.parse(raw);
    const managed = Boolean(parsed && typeof parsed === 'object' && parsed.managedBy === MANAGED_STATE_MARKER);
    return { ok: true, exists: true, symlink: false, regular: true, managed, raw, parsed };
  } catch (err) {
    return { ok: false, exists: true, symlink: false, regular: true, managed: false, raw, errorCode: 'INVALID_STATE_JSON', error: `Invalid JSON for recoveryState: ${err.message}` };
  }
}

function readManagedStateMeta(filePath, fsImpl = fs) {
  const res = readStateFileSafely(filePath, fsImpl);
  return {
    exists: res.exists,
    symlink: res.symlink,
    regular: res.regular,
    managed: res.managed,
    ...(res.errorCode ? { errorCode: res.errorCode } : {}),
    ...(res.error ? { error: res.error } : {}),
  };
}

function validateWritableStateTarget(filePath, fsImpl = fs) {
  const meta = readManagedStateMeta(filePath, fsImpl);
  if (!meta.exists) return { ok: true, meta };
  if (meta.symlink) {
    return { ok: false, errorCode: 'SYMLINK_STATE_FILE', error: `Refusing to overwrite symbolic link "${filePath}".` };
  }
  if (meta.errorCode === 'STATE_FILE_RACE_ERROR' || meta.errorCode === 'STATE_FILE_READ_ERROR') {
    return { ok: false, errorCode: meta.errorCode, error: meta.error };
  }
  if (!meta.regular) {
    return { ok: false, errorCode: 'INVALID_STATE_FILE', error: `Refusing to overwrite non-regular file "${filePath}".` };
  }
  if (!meta.managed) {
    return { ok: false, errorCode: 'UNMANAGED_STATE_FILE', error: `Refusing to overwrite unmanaged file "${filePath}" not owned by ship-feature.` };
  }
  return { ok: true, meta };
}

function atomicRenameCrossOs(tmpPath, filePath, fsImpl = fs) {
  const retryDelaysMs = [20, 50, 100];
  let lastErr = null;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      fsImpl.renameSync(tmpPath, filePath);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      // Windows NTFS can transiently return EPERM/EBUSY when antivirus/readers briefly touch the file.
      if (attempt < retryDelaysMs.length && err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, retryDelaysMs[attempt]);
        } catch { /* ignore if SharedArrayBuffer unavailable */ }
        continue;
      }
      throw err;
    }
  }
  if (lastErr) throw lastErr;
  // Best-effort POSIX parent-directory fsync for crash durability of the renamed entry.
  if (process.platform !== 'win32' && typeof fsImpl.fsyncSync === 'function') {
    try {
      const dirFd = fsImpl.openSync(path.dirname(filePath), fsImpl.constants.O_RDONLY);
      try { fsImpl.fsyncSync(dirFd); } finally { fsImpl.closeSync(dirFd); }
    } catch { /* ignore unsupported dir fsync */ }
  }
}

function writePrivateStateFile(filePath, recoveryState, { fsImpl = fs } = {}) {
  const preCheck = validateWritableStateTarget(filePath, fsImpl);
  if (!preCheck.ok) return preCheck;

  const payload = `${JSON.stringify({ managedBy: MANAGED_STATE_MARKER, recoveryState: compactRecoveryState(recoveryState) })}\n`;
  const tmpPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  let tmpCreated = false;
  try {
    const flags = fsImpl.constants.O_WRONLY
      | fsImpl.constants.O_CREAT
      | fsImpl.constants.O_EXCL
      | (typeof fsImpl.constants.O_NOFOLLOW === 'number' ? fsImpl.constants.O_NOFOLLOW : 0);
    const fd = fsImpl.openSync(tmpPath, flags, 0o600);
    tmpCreated = true;
    try {
      fsImpl.writeFileSync(fd, payload, 'utf8');
      if (typeof fsImpl.fsyncSync === 'function') {
        try { fsImpl.fsyncSync(fd); } catch { /* best-effort flush */ }
      }
    } finally {
      fsImpl.closeSync(fd);
    }

    // Re-check target immediately before atomic swap to narrow TOCTOU windows.
    const swapCheck = validateWritableStateTarget(filePath, fsImpl);
    if (!swapCheck.ok) {
      try { fsImpl.rmSync(tmpPath, { force: true }); } catch { /* ignore cleanup error */ }
      return swapCheck;
    }

    atomicRenameCrossOs(tmpPath, filePath, fsImpl);
    tmpCreated = false;
    try {
      fsImpl.chmodSync(filePath, 0o600);
    } catch {
      // Best-effort POSIX permission hardening; Windows ACLs govern NTFS files.
    }
    return { ok: true };
  } catch (err) {
    if (tmpCreated) {
      try { fsImpl.rmSync(tmpPath, { force: true }); } catch { /* ignore cleanup error */ }
    }
    return { ok: false, errorCode: 'STATE_FILE_WRITE_ERROR', error: `Failed to write recovery state file "${filePath}": ${err.message}` };
  }
}

function emitRouteDecision(out, { includeBrief = false, compact = false, taskText = '(task)', stateFileWritten = null, cleanedUpStateFile = false, cleanupSkipped = null } = {}) {
  if (out.ok && includeBrief && out.profile !== 'FULL' && Array.isArray(out.selectedAgents) && out.selectedAgents.length > 0) {
    const { buildDailyBrief } = require('./context-pack.js');
    const briefRes = buildDailyBrief({
      task: taskText,
      category: out.category,
      profile: out.profile,
      risk: out.risk,
      selection: out.selectionMode.toUpperCase(),
      selectedAgents: out.selectedAgents,
      relevantPaths: out.profile === 'COORDINATED' && (!out.affectedPaths || out.affectedPaths.length === 0)
        ? ['(assign during targeted discovery)']
        : out.affectedPaths,
      acceptance: out.profile === 'COORDINATED'
        ? [`Verify "${taskText}" behavior and integration tests`]
        : [],
    });
    if (briefRes.ok) out.dailyBrief = briefRes.markdown;
  }
  if (compact) {
    const slim = {
      ok: out.ok,
      intentState: out.intentState,
      mode: out.mode,
      selectionMode: out.selectionMode,
      profile: out.profile,
      risk: out.risk,
      category: out.category,
      selectedAgents: out.selectedAgents,
      needsDiscovery: out.needsDiscovery,
      verification: out.verification,
    };
    if (out.prdPath) slim.prdPath = out.prdPath;
    if (out.resolvedPrompt) slim.resolvedPrompt = out.resolvedPrompt;
    if (out.requiresClarification) slim.requiresClarification = true;
    if (out.status) slim.status = out.status;
    if (out.directOrchestrator) slim.directOrchestrator = out.directOrchestrator;
    if (out.clarificationQuestion) slim.clarificationQuestion = out.clarificationQuestion;
    if (out.pendingAgents && out.pendingAgents.length > 0) slim.pendingAgents = out.pendingAgents;
    if (out.preservedOperations && out.preservedOperations.length > 0) slim.preservedOperations = out.preservedOperations;
    if (stateFileWritten) slim.stateFile = stateFileWritten;
    if (cleanedUpStateFile) slim.cleanedUpStateFile = true;
    if (cleanupSkipped) slim.cleanupSkipped = cleanupSkipped;
    if (out.recoveryState && !stateFileWritten) slim.recoveryState = compactRecoveryState(out.recoveryState);
    if (out.affectedPaths && out.affectedPaths.length > 0) slim.affectedPaths = out.affectedPaths;
    if (out.escalatedSafeguards && out.escalatedSafeguards.length > 0) slim.escalatedSafeguards = out.escalatedSafeguards;
    if (out.dailyBrief) slim.dailyBrief = out.dailyBrief;
    if (!out.ok && out.error) slim.error = out.error;
    console.log(JSON.stringify(slim));
  } else {
    console.log(JSON.stringify(out, null, 2));
  }
}

const DEBT_MARKER_PATTERN = '(#|//|/[*]) ?(shortcut|ponytail):';
const DEBT_LINE_RE = /^(.*?):(\d+):(.*)$/;
const DEBT_MARKER_RE = /(?:#|\/\/|\/\*)\s*(shortcut|ponytail):\s*(.*)$/;

function parseShortcutDebt(output) {
  const markers = [];
  for (const raw of lf(output).split('\n')) {
    if (!raw) continue;
    const lineMatch = DEBT_LINE_RE.exec(raw);
    if (!lineMatch) continue;
    const hit = DEBT_MARKER_RE.exec(lineMatch[3]);
    if (!hit) continue;
    const detail = hit[2].replace(/\*\/\s*$/, '').trim();
    const comma = detail.indexOf(',');
    const ceiling = (comma === -1 ? detail : detail.slice(0, comma)).trim();
    const upgrade = (comma === -1 ? '' : detail.slice(comma + 1)).trim();
    markers.push({
      file: lineMatch[1].replace(/\\/g, '/'),
      line: Number(lineMatch[2]),
      marker: hit[1].toLowerCase(),
      ceiling,
      upgrade,
      noTrigger: upgrade.length === 0,
      malformed: detail.length === 0 || ceiling.length === 0,
    });
  }
  markers.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return markers;
}

function scanShortcutDebt(rootDir) {
  const dir = path.resolve(rootDir || '.');
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch (err) {
    return { ok: false, error: `Debt scan target does not exist or is not readable: ${dir} (${err.code || err.message})` };
  }
  if (!stat.isDirectory()) return { ok: false, error: `Debt scan target is not a directory: ${dir}` };
  const run = spawnSync('git', ['grep', '--no-index', '--exclude-standard', '-nE', DEBT_MARKER_PATTERN], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  if (run.error) return { ok: false, error: `git is required for the shortcut debt scan: ${run.error.message}` };
  if (run.status !== 0 && run.status !== 1) {
    return { ok: false, error: `git grep failed (exit ${run.status}): ${(run.stderr || '').trim()}` };
  }
  const markers = parseShortcutDebt(run.stdout || '');
  return {
    ok: true,
    root: dir,
    count: markers.length,
    noTriggerCount: markers.filter((m) => m.noTrigger).length,
    malformedCount: markers.filter((m) => m.malformed).length,
    markers,
  };
}

// The answer of `check`, also returned by `state` after every update.
function buildCheckPayload(ws, { compact = false } = {}) {
  const contractFile = path.join(ws, 'docs', 'task-contract.md');
  if (!fs.existsSync(contractFile)) {
    return { ok: false, action: 'START_FRESH', reason: `Contract not found: ${contractFile}` };
  }
  const contractText = fs.readFileSync(contractFile, 'utf8');
  const validation = validateArtifact('task-contract', contractText);
  const computedRevision = computeContractRevision(contractText);
  const res = computeResumeAction(ws);
  const st = res.state || {};
  const sched = res.schedule || computeSchedule(st, ws);
  const problems = [
    ...(validation.ok ? [] : validation.errors),
    ...(res.problems || []),
  ];
  const blockedBy = res.blockedBy || (sched && sched.blockedBy) || [];
  const warnings = [...(validation.warnings || []), ...((sched && sched.warnings) || [])];
  const ok = validation.ok && !String(res.action || '').startsWith('BLOCKED_') && sched.decision !== 'BLOCKED';
  if (!compact) return { ok, computedRevision, validation, resume: res, schedule: sched };
  return {
    ok,
    computedRevision,
    recordedRevision: st.recordedRevision || null,
    phase: st.phase || null,
    mode: st.mode || null,
    approvalValid: Boolean(st.approvalValidForCurrentRevision),
    action: res.action,
    decision: sched.decision,
    wave: sched.wave,
    agents: res.agents || sched.agents || [],
    parallelEligible: Boolean(sched.parallelEligible),
    waitingFor: res.waitingFor || sched.waitingFor || [],
    ...(problems.length > 0 ? { problems } : {}),
    ...(blockedBy.length > 0 ? { blockedBy } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    reason: res.reason,
  };
}

function main(argv) {
  const [cmd, target] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log([
      'Usage: node workflow-check.js <command> <path>',
      '  mode [--] <raw arguments>        Parse /ship-feature arguments into mode, selection, prompt, and PRD JSON',
      '  route [--write-state <path>] [--] <raw arguments> Parse arguments and compute AUTO/MANUAL profile, risk, and selected agents',
      '  clarify --state-file <path>|--state <json> [--cleanup] [--brief] [--compact] [--] <clarification> Resume routing after clarification (--state-file preferred)',
      '  escalate --agent <id> --reason <text> [options] Compute incremental dynamic escalation plan',
      '  hash <file>                      Print sha256:<short> for artifact staleness tracking',
      '  revision <task-contract.md>      Print deterministic revision id of sections 1-14',
      '  validate <kind> <file.md> [--compact] Validate research-report | ui-ux-spec | seo-spec | task-contract',
      '  check <workspaceDir> [--compact] Run validate + revision + resume + schedule in one call',
      '  state <workspaceDir> [--phase|--revision|--approval|--agent|--task|--finding|--artifact|--evidence ...] Edit Workflow State rows in place, then print the check result',
      '  contract <workspaceDir> --from-agent <id> [--risk <L> --mode <m>] [--new] Save pm-architect\'s contract word for word, then print the check result',
      '  snapshot <workspaceDir> [--note "<text>" ...] [--notes <file>|-] Write docs/review-snapshot.md from git and the Evidence rows, print a receipt',
      '  resume <workspaceDir> [--compact] Inspect docs/task-contract.md and print next resume action JSON',
      '  schedule <workspaceDir> [--compact|--explain] Print dependency-aware wave schedule JSON for current phase',
      '  timing <task-contract.md> [--compact] Compute actual agent durations and parallel overlap JSON',
      '  timing --runtime [--compact]          Measure agent, orchestrator and user-wait time plus tokens from this session\'s Claude Code transcript',
      '  debt [dir] [--compact]           List shortcut:/ponytail: comment markers as a debt ledger JSON',
      '',
      INVOCATION_USAGE,
    ].join('\n'));
    return 0;
  }
  if (cmd === 'mode') {
    const res = parseInvocation(argv.slice(1));
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (cmd === 'route') {
    const rawArgs = argv.slice(1);
    let riskOverride = null;
    let initialRisk = null;
    let includeBrief = false;
    let compact = false;
    let writeStatePath = null;
    const affectedPaths = [];
    const cleaned = [];
    for (let i = 0; i < rawArgs.length; i += 1) {
      const tok = rawArgs[i];
      if (tok === '--brief') {
        includeBrief = true;
      } else if (tok === '--compact') {
        compact = true;
      } else if (tok === '--write-state') {
        if (i + 1 >= rawArgs.length || rawArgs[i + 1].startsWith('--')) {
          console.log(JSON.stringify({ ok: false, error: 'Missing path value for --write-state.' }, null, 2));
          return 1;
        }
        writeStatePath = rawArgs[++i];
      } else if (tok.startsWith('--write-state=')) {
        writeStatePath = tok.slice('--write-state='.length);
        if (!writeStatePath) {
          console.log(JSON.stringify({ ok: false, error: 'Missing path value for --write-state=.' }, null, 2));
          return 1;
        }
      } else if (tok === '--initial-risk') {
        if (i + 1 >= rawArgs.length || rawArgs[i + 1].startsWith('--')) {
          const errRes = { ok: false, error: 'Missing value for --initial-risk. Expected LOW, MEDIUM, HIGH, or CRITICAL.' };
          console.log(JSON.stringify(errRes, null, 2));
          return 1;
        }
        initialRisk = rawArgs[++i];
      } else if (tok.startsWith('--initial-risk=')) {
        initialRisk = tok.slice('--initial-risk='.length);
        if (!initialRisk) {
          const errRes = { ok: false, error: 'Missing value for --initial-risk=. Expected LOW, MEDIUM, HIGH, or CRITICAL.' };
          console.log(JSON.stringify(errRes, null, 2));
          return 1;
        }
      } else if (tok === '--risk') {
        if (i + 1 >= rawArgs.length || rawArgs[i + 1].startsWith('--')) {
          const errRes = { ok: false, error: 'Missing value for --risk. Expected LOW, MEDIUM, HIGH, or CRITICAL.' };
          console.log(JSON.stringify(errRes, null, 2));
          return 1;
        }
        riskOverride = rawArgs[++i];
      } else if (tok.startsWith('--risk=')) {
        riskOverride = tok.slice('--risk='.length);
        if (!riskOverride) {
          const errRes = { ok: false, error: 'Missing value for --risk=. Expected LOW, MEDIUM, HIGH, or CRITICAL.' };
          console.log(JSON.stringify(errRes, null, 2));
          return 1;
        }
      } else if (tok === '--paths') {
        if (i + 1 >= rawArgs.length || rawArgs[i + 1].startsWith('--')) {
          const errRes = { ok: false, error: 'Missing value for --paths. Expected comma-separated paths.' };
          console.log(JSON.stringify(errRes, null, 2));
          return 1;
        }
        affectedPaths.push(rawArgs[++i]);
      } else if (tok.startsWith('--paths=')) {
        const val = tok.slice('--paths='.length);
        if (!val) {
          const errRes = { ok: false, error: 'Missing value for --paths=. Expected comma-separated paths.' };
          console.log(JSON.stringify(errRes, null, 2));
          return 1;
        }
        affectedPaths.push(val);
      } else {
        cleaned.push(tok);
      }
    }
    const parsed = parseInvocation(cleaned);
    if (!parsed.ok) {
      console.log(JSON.stringify(parsed, null, 2));
      return 1;
    }
    const routed = classifyAndRoute({ ...parsed, riskOverride, initialRisk, affectedPaths });
    const { usage: _omitUsage, ...compactParsed } = parsed;
    const out = { ...compactParsed, ...routed };
    let stateFileWritten = null;
    const shouldWriteState = writeStatePath && routed.ok && routed.requiresClarification;
    if (shouldWriteState) {
      const rs = routed.recoveryState;
      const incomplete = incompleteRecoveryStateError(rs);
      if (incomplete) {
        console.log(JSON.stringify(incomplete, null, compact ? 0 : 2));
        return 1;
      }
      const writeRes = writePrivateStateFile(writeStatePath, rs);
      if (!writeRes.ok) {
        console.log(JSON.stringify(writeRes, null, compact ? 0 : 2));
        return 1;
      }
      stateFileWritten = writeStatePath;
    }
    emitRouteDecision(out, { includeBrief, compact, taskText: parsed.featurePrompt || '(PRD-backed task)', stateFileWritten });
    return routed.ok ? 0 : 1;
  }
  if (cmd === 'clarify') {
    const rawArgs = argv.slice(1);
    let stateJson = null;
    let stateFile = null;
    let includeBrief = false;
    let compact = false;
    let cleanupState = false;
    const textParts = [];
    let afterDashDash = false;
    for (let i = 0; i < rawArgs.length; i += 1) {
      const tok = rawArgs[i];
      if (!afterDashDash && tok === '--') {
        afterDashDash = true;
      } else if (!afterDashDash && tok === '--brief') {
        includeBrief = true;
      } else if (!afterDashDash && tok === '--compact') {
        compact = true;
      } else if (!afterDashDash && tok === '--cleanup') {
        cleanupState = true;
      } else if (!afterDashDash && tok === '--state') {
        if (i + 1 >= rawArgs.length) {
          console.log(JSON.stringify({ ok: false, error: 'Missing JSON value for --state.' }, null, 2));
          return 1;
        }
        stateJson = rawArgs[++i];
      } else if (!afterDashDash && tok.startsWith('--state=')) {
        stateJson = tok.slice('--state='.length);
      } else if (!afterDashDash && tok === '--state-file') {
        if (i + 1 >= rawArgs.length) {
          console.log(JSON.stringify({ ok: false, error: 'Missing path value for --state-file.' }, null, 2));
          return 1;
        }
        stateFile = rawArgs[++i];
      } else if (!afterDashDash && tok.startsWith('--state-file=')) {
        stateFile = tok.slice('--state-file='.length);
      } else {
        textParts.push(tok);
      }
    }
    let parsedState;
    let isManagedStateFile = false;
    let stateSymlink = false;
    if (stateFile) {
      const readRes = readStateFileSafely(stateFile);
      if (!readRes.ok) {
        console.log(JSON.stringify({ ok: false, errorCode: readRes.errorCode, error: readRes.error }, null, compact ? 0 : 2));
        return 1;
      }
      parsedState = readRes.parsed;
      isManagedStateFile = readRes.managed;
      stateSymlink = readRes.symlink;
    } else if (stateJson) {
      try {
        parsedState = JSON.parse(stateJson);
      } catch (err) {
        console.log(JSON.stringify({ ok: false, errorCode: 'INVALID_STATE_JSON', error: `Invalid JSON for recoveryState: ${err.message}` }, null, compact ? 0 : 2));
        return 1;
      }
    } else {
      console.log(JSON.stringify({ ok: false, error: 'Missing --state <json> or --state-file <path> for clarify.' }, null, 2));
      return 1;
    }
    // Accept either a raw recoveryState object or the full route JSON containing .recoveryState
    const recovery = (parsedState && typeof parsedState === 'object' && parsedState.recoveryState && typeof parsedState.recoveryState === 'object')
      ? parsedState.recoveryState
      : parsedState;
    const clarificationText = textParts.join(' ').trim();
    const routed = resumeAfterClarification(recovery, clarificationText);
    let stateFileWritten = null;
    let cleanedUpStateFile = false;
    let cleanupSkipped = null;
    if (stateFile && routed.ok) {
      if (!routed.requiresClarification && cleanupState) {
        if (isManagedStateFile) {
          try {
            fs.rmSync(stateFile, { force: true });
            cleanedUpStateFile = true;
          } catch (err) {
            console.log(JSON.stringify({ ok: false, errorCode: 'STATE_FILE_CLEANUP_ERROR', error: `Failed to remove recovery state file "${stateFile}": ${err.message}` }, null, compact ? 0 : 2));
            return 1;
          }
        } else {
          cleanupSkipped = stateSymlink
            ? 'Refused cleanup of symbolic link'
            : 'Refused cleanup of unmanaged file not owned by ship-feature';
        }
      } else if (routed.requiresClarification && isManagedStateFile) {
        const writeRes = writePrivateStateFile(stateFile, routed.recoveryState);
        if (!writeRes.ok) {
          console.log(JSON.stringify(writeRes, null, compact ? 0 : 2));
          return 1;
        }
        stateFileWritten = stateFile;
      }
    }
    emitRouteDecision(routed, {
      includeBrief,
      compact,
      taskText: routed.resolvedPrompt || clarificationText || '(clarified task)',
      stateFileWritten,
      cleanedUpStateFile,
      cleanupSkipped,
    });
    return routed.ok ? 0 : 1;
  }
  if (cmd === 'escalate') {
    const opts = { selectedAgents: [], completedAgents: [] };
    for (let i = 1; i < argv.length; i += 1) {
      const tok = argv[i];
      if (tok === '--agent' && i + 1 < argv.length) opts.neededAgent = argv[++i];
      else if (tok === '--reason' && i + 1 < argv.length) opts.reason = argv[++i];
      else if (tok === '--profile' && i + 1 < argv.length) opts.profile = argv[++i];
      else if (tok === '--risk' && i + 1 < argv.length) opts.risk = argv[++i];
      else if (tok === '--new-risk' && i + 1 < argv.length) opts.newRisk = argv[++i];
      else if (tok === '--target-profile' && i + 1 < argv.length) opts.targetProfile = argv[++i];
      else if (tok === '--selected' && i + 1 < argv.length) opts.selectedAgents = parseListField(argv[++i]);
      else if (tok === '--completed' && i + 1 < argv.length) opts.completedAgents = parseListField(argv[++i]);
      else {
        const errRes = { ok: false, error: `Unknown or incomplete escalate option "${tok}".` };
        console.log(JSON.stringify(errRes, null, 2));
        return 1;
      }
    }
    const res = planEscalation(opts);
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (cmd === 'hash') {
    const text = readCliTextFile(target, 'Usage: node workflow-check.js hash <file>');
    if (text === null) return 1;
    console.log(`sha256:${sha256Short(text)}`);
    return 0;
  }
  if (cmd === 'revision') {
    if (argv.length > 2) {
      console.error('Usage: node workflow-check.js revision <task-contract.md>');
      return 1;
    }
    const text = readCliTextFile(target, 'Usage: node workflow-check.js revision <task-contract.md>');
    if (text === null) return 1;
    console.log(computeContractRevision(text));
    return 0;
  }
  if (cmd === 'validate') {
    const validateUsage = 'Usage: node workflow-check.js validate <research-report|ui-ux-spec|seo-spec|task-contract> <file.md> [--compact]';
    const unknownFlag = argv.slice(1).find((a) => a.startsWith('-') && a !== '--compact');
    if (unknownFlag) {
      console.error(`Unknown option for validate: ${unknownFlag}\n${validateUsage}`);
      return 1;
    }
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--compact');
    const kind = posArgs[0];
    const file = posArgs[1];
    if (!kind || !file || posArgs.length > 2) {
      console.error(validateUsage);
      return 1;
    }
    if (!VALID_ARTIFACT_KINDS.has(kind)) {
      console.error(`Unknown artifact kind: ${kind}. Expected: ${[...VALID_ARTIFACT_KINDS].join(', ')}`);
      return 1;
    }
    const artifactText = readCliTextFile(file, validateUsage);
    if (artifactText === null) return 1;
    const res = validateArtifact(kind, artifactText);
    if (compact) {
      const summary = res.ok
        ? { ok: true, notApplicable: Boolean(res.notApplicable), sha256: res.sha256 || null, acCount: (res.acIds || []).length, warnings: res.warnings || [] }
        : { ok: false, errors: res.errors || [], warnings: res.warnings || [] };
      console.log(JSON.stringify(summary));
    } else {
      console.log(JSON.stringify(res, null, 2));
    }
    return res.ok ? 0 : 1;
  }
  if (cmd === 'check') {
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--compact');
    const payload = buildCheckPayload(posArgs[0] || process.cwd(), { compact });
    console.log(compact ? JSON.stringify(payload) : JSON.stringify(payload, null, 2));
    return payload.ok ? 0 : 1;
  }
  // Loaded on demand: these modules require this file, and the other commands do not need them.
  if (cmd === 'state') return require('./workflow-state.js').main(argv.slice(1));
  if (cmd === 'contract') return require('./contract-from-agent.js').main(argv.slice(1));
  if (cmd === 'snapshot') return require('./review-snapshot.js').main(argv.slice(1));
  if (cmd === 'resume') {
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--compact');
    const res = computeResumeAction(posArgs[0] || process.cwd());
    if (compact) {
      const st = res.state || {};
      const blockedBy = res.blockedBy || (res.schedule && res.schedule.blockedBy) || [];
      const warnings = res.warnings || (res.schedule && res.schedule.warnings) || [];
      const problems = res.problems || [];
      const summary = {
        action: res.action,
        reason: res.reason,
        phase: st.phase || null,
        mode: st.mode || null,
        recordedRevision: st.recordedRevision || null,
        approvalValid: Boolean(st.approvalValidForCurrentRevision),
        agents: res.agents || [],
        parallelEligible: Boolean(res.parallelEligible || (res.schedule && res.schedule.parallelEligible)),
        waitingFor: res.waitingFor || (res.schedule && res.schedule.waitingFor) || [],
        blockedBy,
        ...(problems.length > 0 ? { problems } : {}),
        warnings,
        completedSteps: res.completedSteps || [],
      };
      console.log(JSON.stringify(summary));
    } else {
      console.log(JSON.stringify(res, null, 2));
    }
    return 0;
  }
  if (cmd === 'schedule') {
    const explain = argv.includes('--explain');
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--explain' && a !== '--compact');
    const ws = posArgs[0] || process.cwd();
    const contractFile = path.join(ws, 'docs', 'task-contract.md');
    if (!fs.existsSync(contractFile)) {
      console.error(`Contract not found: ${contractFile}`);
      return 1;
    }
    const st = parseWorkflowState(fs.readFileSync(contractFile, 'utf8'));
    const result = computeSchedule(st, ws);
    if (explain) {
      const lines = [
        `Phase: ${result.phase} | Decision: ${result.decision} | Wave: ${result.wave || 'none'}`,
        `Ready agents: ${result.agents.length ? result.agents.join(', ') : '(none)'}`,
        `Waiting for: ${result.waitingFor.length ? result.waitingFor.join(', ') : '(none)'}`,
        `Blocked by: ${result.blockedBy.length ? result.blockedBy.join('; ') : '(none)'}`,
        `Parallel eligible: ${result.parallelEligible ? 'YES' : 'NO'} (${result.explanation.parallelReason})`,
        `Dependency mode: ${result.explanation.dependencyMode} | Approval required: ${result.explanation.approvalRequired ? 'YES' : 'NO'}`,
        `Reason: ${result.reason}`,
      ];
      console.log(lines.join('\n'));
    } else if (compact) {
      console.log(JSON.stringify({
        phase: result.phase,
        decision: result.decision,
        wave: result.wave,
        agents: result.agents,
        parallelEligible: result.parallelEligible,
        waitingFor: result.waitingFor,
        blockedBy: result.blockedBy,
        warnings: result.warnings,
        reason: result.reason,
      }));
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
    return result.decision === 'BLOCKED' ? 1 : 0;
  }
  if (cmd === 'debt') {
    const debtUsage = 'Usage: node workflow-check.js debt [dir] [--compact]';
    const unknownFlag = argv.slice(1).find((a) => a.startsWith('-') && a !== '--compact');
    if (unknownFlag) {
      console.error(`Unknown option for debt: ${unknownFlag}\n${debtUsage}`);
      return 1;
    }
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--compact');
    if (posArgs.length > 1) {
      console.error(debtUsage);
      return 1;
    }
    const scanTarget = posArgs[0] || '.';
    const debt = scanShortcutDebt(scanTarget);
    if (!debt.ok) {
      console.log(JSON.stringify(debt, null, compact ? 0 : 2));
      return 1;
    }
    if (compact) {
      console.log(JSON.stringify({
        ok: true,
        count: debt.count,
        noTriggerCount: debt.noTriggerCount,
        malformedCount: debt.malformedCount,
        markers: debt.markers,
      }));
    } else {
      console.log(JSON.stringify(debt, null, 2));
    }
    return 0;
  }
  if (cmd === 'timing' && argv.includes('--runtime')) {
    if (argv.slice(1).some((a) => a !== '--runtime' && a !== '--compact')) {
      console.error('Usage: node workflow-check.js timing --runtime [--compact]');
      return 1;
    }
    console.log(JSON.stringify(require('./runtime-metrics.js').runtimeTiming(), null, argv.includes('--compact') ? 0 : 2));
    return 0;
  }
  if (cmd === 'timing') {
    const timingUsage = 'Usage: node workflow-check.js timing <task-contract.md> [--compact]';
    const unknownFlag = argv.slice(1).find((a) => a.startsWith('-') && a !== '--compact');
    if (unknownFlag) {
      console.error(`Unknown option for timing: ${unknownFlag}\n${timingUsage}`);
      return 1;
    }
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--compact');
    if (posArgs.length > 1) {
      console.error(timingUsage);
      return 1;
    }
    const file = posArgs[0];
    const contractText = readCliTextFile(file, timingUsage);
    if (contractText === null) return 1;
    const st = parseWorkflowState(contractText);
    const result = computeTiming(st);
    if (compact) {
      console.log(JSON.stringify({
        status: result.status,
        activeUnionMs: result.activeUnionMs,
        longestAgent: result.longestAgent,
        allowedParallelPairs: result.allowedParallelPairs,
        unexpectedOverlaps: result.unexpectedOverlaps,
        ...(result.invalidIntervals && result.invalidIntervals.length > 0 ? { invalidIntervals: result.invalidIntervals } : {}),
        ...(result.duplicateAgents && result.duplicateAgents.length > 0 ? { duplicateAgents: result.duplicateAgents } : {}),
      }));
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
    return 0;
  }
  if (cmd === 'telemetry') {
    const teleUsage = 'Usage: node workflow-check.js telemetry <task-contract.md|transcript.jsonl> [--compact]';
    const unknownFlag = argv.slice(1).find((a) => a.startsWith('-') && a !== '--compact');
    if (unknownFlag) {
      console.error(`Unknown option for telemetry: ${unknownFlag}\n${teleUsage}`);
      return 1;
    }
    const compact = argv.includes('--compact');
    const posArgs = argv.slice(1).filter((a) => a !== '--compact');
    if (posArgs.length !== 1) {
      console.error(teleUsage);
      return 1;
    }
    const file = posArgs[0];
    const content = readCliTextFile(file, teleUsage);
    if (content === null) return 1;
    const isJsonl = /\.jsonl$/i.test(file) || content.trimStart().startsWith('{');
    const result = isJsonl
      ? { kind: 'transcript', ...extractTranscriptTelemetry(content) }
      : { kind: 'contract', ...parseTokenTelemetry(parseWorkflowState(content).tokenTelemetry ? content.slice(Math.max(0, content.search(/^(?:###\s+Workflow State|##\s+15\.\s+Workflow State)\b/im))) : '') };
    console.log(compact ? JSON.stringify(result) : JSON.stringify(result, null, 2));
    return (result.problems && result.problems.length > 0) ? 1 : 0;
  }
  console.error(`Unknown command: ${cmd}`);
  return 1;
}

module.exports = {
  VALID_PHASES,
  VALID_STATUSES,
  VALID_MODES,
  VALID_PROFILES,
  VALID_RISK_LEVELS,
  TASK_CATEGORIES,
  CANONICAL_AGENTS,
  MANDATORY_AGENTS,
  OPTIONAL_ROUTING_AGENTS,
  INVOCATION_USAGE,
  REQUIRED_HEADINGS,
  parseInvocation,
  classifyIntent,
  classifyClarificationReply,
  classifyRisk,
  classifyAndRoute,
  resumeAfterClarification,
  planEscalation,
  computeContractRevision,
  extractNumberedHeadings,
  validateArtifact,
  defaultCaseInsensitivePaths,
  normalizeTaskId,
  normalizeRelPath,
  pathsOverlap,
  evaluateApiReadiness,
  parseCanonicalOwnership,
  parseContractDependencies,
  validateDependencyState,
  parseWorkflowState,
  routingProblems,
  inspectSpecialistArtifacts,
  staleArtifactProblems,
  checkSpecialistConsistency,
  inspectLifecycleWarnings,
  computeSchedule,
  computeTiming,
  computeResumeAction,
  buildCheckPayload,
  parseTimestampMs,
  computeActiveUnionMs,
  sha256Short,
  atomicRenameCrossOs,
  parseTokenTelemetry,
  extractTranscriptTelemetry,
  parseShortcutDebt,
  scanShortcutDebt,
  readStateFileSafely,
  readManagedStateMeta,
  validateWritableStateTarget,
  writePrivateStateFile,
  incompleteRecoveryStateError,
};

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}
