// `workflow-check.js contract`: writes docs/task-contract.md from pm-architect's own answer, word for word, by reading the
// transcript Claude Code keeps for each sub-agent. pm-architect stays read-only and the orchestrator rewrites nothing.
// Where no such transcript exists (other hosts), it fails with NO_TRANSCRIPT and writes nothing. Zero dependencies (Node >= 18).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('./workflow-check.js');
const { StateError, stateStart, updateState, workflowDocPath, writeWorkflowDoc } = require('./workflow-state.js');

const USAGE = 'Usage: node workflow-check.js contract <workspaceDir> --from-agent <pm-architect agent id>'
  + ' [--risk <LEVEL> --mode <mode> [--profile <PROFILE>] [--selection AUTO|MANUAL]] [--routing "<agent> | REQUIRED or NOT_APPLICABLE | <reason>" ...] [--new]';
// Titles the PM profile prescribes. The packs hand sections to workers by number, so a title must match its number.
const CONTRACT_HEADINGS = ['Feature summary', 'Scope', 'Architecture', 'Assumptions', 'Edge cases', 'DB schema', 'API contract', 'Backend paths',
  'Frontend paths', 'UI/UX and SEO requirements', 'Shared files', 'Atomic tasks', 'Acceptance criteria', 'Test strategy', 'Risks'];
const TITLE_RES = [/feature summary/i, /scope/i, /architecture/i, /assumptions/i, /edge cases/i, /(?:db|database) schema/i, /api contract/i, /backend/i,
  /frontend/i, /ui\/ux/i, /shared files/i, /tasks/i, /acceptance criteria/i, /test strategy/i, /risks/i];
const SPECIALISTS = { researcher: 'research-report', 'ui-ux-designer': 'ui-ux-spec', 'seo-specialist': 'seo-spec' };
const AGENT = `[*\`]*(?:ship-feature:)?(?:${wf.CANONICAL_AGENTS.join('|')})[*\`]*`;
// "- a | REQUIRED | why", a table row, or "- `a`, `b`: REQUIRED (why)"
const ROUTING_RE = new RegExp(`^\\s*(?:[-*]\\s+|\\|\\s*)?(${AGENT}(?:\\s*,\\s*(?:and\\s+)?${AGENT})*)\\s*[|:]\\s*[*\`]*(REQUIRED|NOT_APPLICABLE)\\b[*\`]*(.*)$`);
const STATE_HEADING_RE = /^#{1,6}\s+(?:\d+[.)]?\s+)?Workflow State\b/i;

const usage = (message) => new StateError('USAGE', `${message} ${USAGE}`);

// ---- the agent's answer ----

// First file named <session id><suffix> among the host's projects, or null.
function findInSession(suffix) {
  const session = process.env.CLAUDE_CODE_SESSION_ID || '';
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  if (/^[\w-]+$/.test(session) && fs.existsSync(projects)) {
    for (const project of fs.readdirSync(projects)) {
      const file = path.join(projects, project, `${session}${suffix}`);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

function findTranscript(agentId) {
  const file = findInSession(path.join(path.sep, 'subagents', `agent-${agentId}.jsonl`));
  if (file) return file;
  throw new StateError('NO_TRANSCRIPT', `No transcript of agent "${agentId}" in this session. Write docs/task-contract.md by hand and copy the agent's sections unchanged.`);
}

function readAnswer(agentId) {
  const file = findTranscript(agentId);
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { /* reported as the wrong agent */ }
  if (!/^(?:ship-feature:)?pm-architect$/.test(meta.agentType || '')) {
    throw new StateError('WRONG_AGENT', `Agent "${agentId}" is "${meta.agentType || 'unknown'}", not pm-architect.`);
  }
  const entries = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    try { if (line) entries.push(JSON.parse(line)); } catch { /* a line still being written */ }
  }
  const blocks = (e) => (e.message && Array.isArray(e.message.content) ? e.message.content : []);
  const isPrompt = (e) => e.type === 'user' && !blocks(e).some((b) => b.type === 'tool_result');
  const answer = entries.slice(entries.reduce((at, e, i) => (isPrompt(e) ? i : at), 0)).filter((e) => e.type === 'assistant');
  const last = answer[answer.length - 1];
  const handed = answer.flatMap(blocks).filter((b) => b.type === 'tool_use' && b.name === 'SubagentHandback' && b.input && typeof b.input.message === 'string').pop();
  if (!last || (!handed && !['end_turn', 'stop_sequence'].includes(last.message.stop_reason))) {
    throw new StateError('AGENT_NOT_FINISHED', `Agent "${agentId}" has no finished answer yet.`);
  }
  const text = handed ? handed.input.message
    : answer.filter((e) => e.message.id === last.message.id).flatMap(blocks).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const second = (e) => (e && wf.parseTimestampMs(e.timestamp) !== null ? new Date(e.timestamp).toISOString().replace(/\.\d+Z$/, 'Z') : '-');
  return { text: text.replace(/\r\n?/g, '\n'), started: second(entries.find((e) => e.timestamp)), ended: second(last) };
}

// ---- contract and routing inside the answer ----

function splitAnswer(text) {
  const lines = text.split('\n');
  const headings = wf.extractNumberedHeadings(text);
  const first = headings.find((h) => h.number === 1 && TITLE_RES[0].test(h.title));
  const last = first && headings.find((h) => h.number === 15 && h.line > first.line);
  if (!last) throw new StateError('CONTRACT_FORMAT', 'The answer has no contract from "## 1. Feature summary" to "## 15. Risks".');
  const start = first.line - 1;
  // The report and the routing plan may follow section 15; they are not part of the contract.
  let end = lines.findIndex((l, i) => i >= last.line
    && (/^#{1,2}\s/.test(l) || /^#{3,6}\s+Routing\b/i.test(l) || STATE_HEADING_RE.test(l) || /^[*_]*(?:STATUS|Routing)\b[*_]*:/.test(l) || ROUTING_RE.test(l)));
  if (end === -1) end = lines.length;
  const body = lines.slice(start, end);
  const trimEnd = () => { while (body.length && !body[body.length - 1].trim()) body.pop(); };
  trimEnd();
  const before = lines.slice(0, start).reverse().find((l) => l.trim());
  if (before && /^`{3,}\w*$/.test(before.trim()) && /^`{3,}$/.test(body[body.length - 1].trim())) { body.pop(); trimEnd(); }

  const contract = body.join('\n');
  const problems = [...wf.validateArtifact('task-contract', contract).errors];
  for (const h of wf.extractNumberedHeadings(contract)) {
    if (h.number >= 1 && h.number <= 15 && !TITLE_RES[h.number - 1].test(h.title)) problems.push(`section ${h.number} must be "${CONTRACT_HEADINGS[h.number - 1]}", found "${h.title}"`);
  }
  if (body.some((l) => STATE_HEADING_RE.test(l))) problems.push('the contract contains its own Workflow State');
  if (problems.length > 0) throw new StateError('CONTRACT_FORMAT', problems.join('; '));
  return { contract, rest: [...lines.slice(0, start), ...lines.slice(end)] };
}

// `supplied` rows (--routing) only fill what the agent left out: naming an agent twice is refused.
function readRouting(answerLines, contractLines, supplied) {
  const lines = [...(answerLines.some((l) => ROUTING_RE.test(l)) ? answerLines : contractLines), ...supplied];
  const rows = new Map();
  const problems = [];
  for (const line of lines) {
    const m = ROUTING_RE.exec(line);
    if (!m) continue;
    const reason = m[3].replace(/^[\s|:.,;—–-]+|[\s|]+$/g, '').replace(/\s*\|\s*/g, ' / ');
    for (const agent of wf.CANONICAL_AGENTS.filter((a) => new RegExp(`(?:^|[^\\w-])${a}(?![\\w-])`).test(m[1]))) {
      if (rows.has(agent)) problems.push(`${agent} is listed twice`);
      if (m[2] === 'NOT_APPLICABLE' && !reason) problems.push(`${agent} is NOT_APPLICABLE without a reason`);
      rows.set(agent, { decision: m[2], reason: reason || 'required' });
    }
  }
  const missing = wf.CANONICAL_AGENTS.filter((a) => !rows.has(a));
  if (missing.length > 0) problems.push(`no routing row for ${missing.join(', ')}`);
  if (problems.length > 0) throw new StateError('ROUTING_INCOMPLETE', `${problems.join('; ')}. Expected "- <agent> | REQUIRED or NOT_APPLICABLE | <reason>" once per agent; add missing rows with --routing.`);
  return rows;
}

// ---- Workflow State ----

function seedState(contract, routing, pm, options) {
  const na = (agent) => routing.get(agent).decision === 'NOT_APPLICABLE';
  const idle = (agent, notApplicable) => `- ${agent} | - | - | - | ${notApplicable ? 'NOT_APPLICABLE' : 'NOT_STARTED'} | -`;
  const { tasks } = wf.parseContractDependencies(contract);
  return [
    'Phase: PHASE_1', `Profile: ${options.profile}`, `Risk: ${options.risk}`, `Selection: ${options.selection}`, `Mode: ${options.mode}`,
    `Contract revision: ${wf.computeContractRevision(contract)}`, 'Approval: pending',
    'Routing:', ...wf.CANONICAL_AGENTS.map((a) => `- ${a} | ${routing.get(a).decision} | ${routing.get(a).reason}`),
    'Agents:', `- pm-architect | ${pm.id} | ${pm.started} | ${pm.ended} | COMPLETED | native`,
    ...Object.keys(SPECIALISTS).map((a) => idle(a, na(a))),
    idle('pm-architect-pass-2', Object.keys(SPECIALISTS).every(na)),
    ...wf.CANONICAL_AGENTS.filter((a) => a !== 'pm-architect' && !SPECIALISTS[a]).map((a) => idle(a, na(a))),
    'Artifacts:', ...Object.entries(SPECIALISTS).map(([a, kind]) => `- ${kind} | ${na(a) ? `NOT_APPLICABLE | ${routing.get(a).reason}` : 'NOT_STARTED | -'}`),
    'Tasks:', ...tasks.map((t) => `- ${t.id} | ${t.owner} | NOT_STARTED | ${t.paths.join(', ') || t.reason}`),
    'Review findings:',
    'Token usage: NOT AVAILABLE FROM RUNTIME',
  ].join('\n');
}

function parseArgs(args) {
  const known = { '--from-agent': 'agent', '--risk': 'risk', '--mode': 'mode', '--profile': 'profile', '--selection': 'selection' };
  const o = { profile: 'FULL', selection: 'AUTO', fresh: false, routing: [] };
  let workspaceDir = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--compact') continue; // the output is always compact
    else if (args[i] === '--new') o.fresh = true;
    else if (args[i] === '--routing' && ROUTING_RE.test(args[i + 1] || '') && !/[\r\n]/.test(args[i + 1])) { o.routing.push(args[i + 1]); i += 1; }
    else if (known[args[i]] && i + 1 < args.length && !args[i + 1].startsWith('--')) { o[known[args[i]]] = args[i + 1]; i += 1; }
    else if (args[i].startsWith('-') || workspaceDir !== null) throw usage(`Unexpected or incomplete argument "${args[i]}".`);
    else workspaceDir = args[i];
  }
  if (!/^[\w-]+$/.test(o.agent || '')) throw usage('--from-agent needs the agent id printed with the pm-architect result.');
  if (o.risk && !wf.VALID_RISK_LEVELS.has(o.risk)) throw usage(`Unknown risk "${o.risk}".`);
  if (o.mode && !wf.VALID_MODES.has(o.mode)) throw usage(`Unknown mode "${o.mode}".`);
  if (!wf.VALID_PROFILES.has(o.profile)) throw usage(`Unknown profile "${o.profile}".`);
  if (!['AUTO', 'MANUAL'].includes(o.selection)) throw usage(`Unknown selection "${o.selection}".`);
  return { ...o, workspaceDir: workspaceDir || process.cwd() };
}

function saveContract(args) {
  const o = parseArgs(args);
  const { file, exists } = workflowDocPath(o.workspaceDir, 'task-contract.md');
  const old = exists && !o.fresh ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
  let oldState = null;
  if (old !== null) {
    oldState = stateStart(old.split('\n')) === -1 ? null : wf.parseWorkflowState(old);
    if (!oldState || oldState.phase === 'DONE') {
      throw new StateError('EXISTING_CONTRACT', `docs/task-contract.md already exists and ${oldState ? 'belongs to a finished run' : 'has no Workflow State'}. Add --new to replace it.`);
    }
  } else if (!o.risk || !o.mode) throw usage('A new contract needs --risk and --mode from the route result.');

  const answer = readAnswer(o.agent);
  const pm = { id: o.agent, started: answer.started, ended: answer.ended };
  const { contract, rest } = splitAnswer(answer.text);
  const document = `# Task contract\n\n${contract}\n\n`;

  if (oldState === null) {
    const text = `${document}### Workflow State\n\n${seedState(document, readRouting(rest, contract.split('\n'), o.routing), pm, o)}\n`;
    writeWorkflowDoc(o.workspaceDir, 'task-contract.md', text);
    const taskRows = wf.parseContractDependencies(document).tasks.length;
    return {
      written: true, bytes: Buffer.byteLength(text), taskRows,
      ...(taskRows === 0 ? { warning: 'Section 12 has no "Task graph:" rows, so no task is tracked. Ask pm-architect to add them before the approval gate.' } : {}),
      ...wf.buildCheckPayload(o.workspaceDir, { compact: true }),
    };
  }
  // A later PM answer: only the body changes. The same agent keeps its row; another one is pass 2 when that pass is planned.
  const has = (name, test) => oldState.agents.some((a) => a.name === name && test(a));
  const row = !has('pm-architect', (a) => a.id === pm.id) && has('pm-architect-pass-2', (a) => a.status !== 'NOT_APPLICABLE') ? 'pm-architect-pass-2' : 'pm-architect';
  const stamp = [['started', pm.started], ['ended', pm.ended]].filter(([, v]) => v !== '-').map(([k, v]) => ` | ${k}=${v}`).join('');
  const lines = old.split('\n');
  const heading = lines.findIndex((l) => STATE_HEADING_RE.test(l));
  return updateState([
    o.workspaceDir, '--revision', '--agent', `${row} | COMPLETED | id=${pm.id} | mode=native${stamp}`,
    ...(oldState.approval.state === 'approved' ? ['--approval', 'invalidated: contract body replaced'] : []),
  ], { text: `${document}${lines.slice(heading).join('\n').replace(/^#{1,6}\s+(?:15[.)]\s+)?/, '### ')}` });
}

function main(args) {
  try {
    const res = saveContract(args);
    console.log(JSON.stringify(res));
    return res.ok ? 0 : 1;
  } catch (err) {
    console.log(JSON.stringify({ ok: false, written: false, errorCode: err.errorCode || 'CONTRACT_SAVE_FAILED', error: err.message }));
    return 1;
  }
}

module.exports = { USAGE, CONTRACT_HEADINGS, findInSession, saveContract, main };
