// `workflow-check.js state`: edits Workflow State rows of docs/task-contract.md in place, in one call.
// Stamps times and artifact hashes itself, never touches the contract body (sections 1-14), and refuses the whole
// update when any part of it is invalid. Zero dependencies (Node >= 18).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const wf = require('./workflow-check.js');

const USAGE = 'Usage: node workflow-check.js state <workspaceDir> [--phase <PHASE>] [--revision] [--approval pending|approved|"invalidated: <reason>"]'
  + ' [--agent "<name> | <STATUS> [| id=..] [| mode=native|fallback] [| started=<ISO>] [| ended=<ISO>]"]'
  + ' [--task "<id> | <STATUS> [| owner=..] [| scope=..]"] [--finding "<id> | <status> [| severity=..] [| owner=..]"]'
  + ' [--artifact "<kind> | <STATUS> [| reason=..]"] [--evidence "<command> -> <LABEL> [summary]"] (row options repeat)';
const HEADING_RE = /^(?:###\s+Workflow State|##\s+15\.\s+Workflow State)\b/i;
const SECTIONS = {
  agents: { header: 'Agents', re: /^Agents?:/i },
  tasks: { header: 'Tasks', re: /^Tasks?:/i },
  findings: { header: 'Review findings', re: /^Review findings?:/i },
  artifacts: { header: 'Artifacts', re: /^Artifacts?:/i },
  evidence: { header: 'Evidence', re: /^Evidence:/i },
};
const ARTIFACT_KINDS = ['research-report', 'ui-ux-spec', 'seo-spec'];
const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];
const EVIDENCE_RE = /^(\S.*?) -> (?:PASS|FAIL|BLOCKED|NOT RUN|NOT APPLICABLE|PARTIALLY VERIFIED)\b/;

class StateError extends Error {
  constructor(errorCode, message) { super(message); this.errorCode = errorCode; }
}
const invalid = (message) => { throw new StateError('INVALID_VALUE', message); };

// ---- workflow documents on disk (shared with review-snapshot.js) ----

// Resolves docs/<name> and refuses anything that would read or write through a link out of the workspace.
function workflowDocPath(workspaceDir, name) {
  const docs = path.join(workspaceDir, 'docs');
  const file = path.join(docs, name);
  if (fs.existsSync(docs)) {
    const rel = path.relative(fs.realpathSync(workspaceDir), fs.realpathSync(docs));
    if (rel !== 'docs') throw new StateError('UNSAFE_TARGET', `docs/ resolves outside its place in the workspace: ${docs}`);
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new StateError('UNSAFE_TARGET', `Refusing to use docs/${name}: not a regular file.`);
  return { file, exists: Boolean(stat), mode: stat ? stat.mode : undefined };
}

function writeWorkflowDoc(workspaceDir, name, text) {
  const { file, mode } = workflowDocPath(workspaceDir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
    wf.atomicRenameCrossOs(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// ---- locating rows, with the same line rules as parseWorkflowState ----

const bare = (line) => line.replace(/\r$/, '');
const isBreak = (line) => { const t = line.trim(); return !t || t.startsWith('```'); };
const splitRow = (body) => body.split('|').map((s) => s.trim());

function findRows(lines, start, section) {
  const { re } = SECTIONS[section];
  const rows = [];
  let header = -1;
  let active = false;
  for (let i = start; i < lines.length; i += 1) {
    const line = bare(lines[i]);
    const trimmed = line.trim();
    if (isBreak(line)) { active = false; continue; }
    const head = re.exec(trimmed);
    if (head) {
      active = true;
      header = i;
      const body = trimmed.slice(head[0].length).trim();
      const isRow = section === 'evidence' ? body.includes(' -> ') : body.includes('|') && !body.startsWith('<');
      if (isRow) rows.push({ i, prefix: `${line.slice(0, line.indexOf(trimmed))}${head[0]} `, body });
      continue;
    }
    if (active && /^[-*]\s/.test(trimmed)) {
      const prefix = /^\s*[-*]\s+/.exec(line)[0];
      rows.push({ i, prefix, body: line.slice(prefix.length).trim() });
      continue;
    }
    if (/^[A-Z][A-Za-z /]+:\s*/.test(trimmed)) { active = false; continue; }
    if (active && (trimmed.includes('|') || section === 'evidence')) {
      rows.push({ i, prefix: line.slice(0, line.indexOf(trimmed)), body: trimmed });
    }
  }
  return { header, rows: rows.filter((r) => !r.body.startsWith('<')) };
}

function stateStart(lines) {
  const heading = lines.findIndex((l) => HEADING_RE.test(l));
  return heading === -1 ? -1 : lines.findIndex((l, i) => i > heading && /^Phase:/.test(l));
}

function readEvidenceRows(contractText) {
  const lines = contractText.split('\n');
  const start = stateStart(lines);
  return start === -1 ? [] : findRows(lines, start, 'evidence').rows.map((r) => r.body);
}

// Replaces the row that `matches` accepts with build(row), or adds build(null) to the section.
function upsertRow(doc, section, matches, build) {
  const { lines, eol } = doc;
  const start = stateStart(lines);
  const { header, rows } = findRows(lines, start, section);
  const found = rows.filter((r) => matches(r.body));
  if (found.length > 1) throw new StateError('ROW_NOT_EDITABLE', `More than one ${SECTIONS[section].header} row matches; reconcile them by hand first.`);
  if (found.length === 1) {
    const [row] = found;
    lines[row.i] = `${row.prefix}${build(row.body)}${lines[row.i].endsWith('\r') ? '\r' : ''}`;
    return;
  }
  const body = build(null);
  if (rows.length > 0) {
    const last = rows[rows.length - 1];
    lines.splice(last.i + 1, 0, `${last.prefix}${body}${eol}`);
    return;
  }
  if (section === 'evidence') {
    if (header !== -1) { lines[header] = `Evidence: ${body}${eol}`; return; }
    lines.splice(blockEnd(lines, start), 0, `Evidence: ${body}${eol}`);
    return;
  }
  const head = `${SECTIONS[section].header}:${eol}`;
  if (header !== -1) lines.splice(header, 1, head, `- ${body}${eol}`);
  else lines.splice(blockEnd(lines, start), 0, head, `- ${body}${eol}`);
}

function blockEnd(lines, start) {
  let i = start;
  while (i < lines.length && !isBreak(lines[i])) i += 1;
  return i;
}

function setField(doc, name, value) {
  const { lines, eol } = doc;
  const start = stateStart(lines);
  const at = lines.findIndex((l, i) => i >= start && l.startsWith(`${name}:`));
  if (at === -1) lines.splice(start + 1, 0, `${name}: ${value}${eol}`);
  else lines[at] = `${name}: ${value}${lines[at].endsWith('\r') ? '\r' : ''}`;
}

// ---- option values ----

function parseRowOption(flag, raw, allowedKeys) {
  if (/[\u0000-\u001f\u007f]/.test(raw)) invalid(`${flag} must be a single line without control characters.`);
  const [name, status, ...rest] = splitRow(raw);
  if (!name || !status) invalid(`${flag} needs "<name> | <status>", got "${raw}".`);
  const extra = {};
  for (const part of rest) {
    const eq = part.indexOf('=');
    const key = part.slice(0, Math.max(eq, 0)).trim();
    const value = part.slice(eq + 1).trim();
    if (!allowedKeys.includes(key) || !value) invalid(`${flag}: unexpected "${part}". Allowed: ${allowedKeys.map((k) => `${k}=`).join(', ')}.`);
    extra[key] = value;
  }
  return { name, status, extra };
}

function requireStatus(flag, status) {
  if (!wf.VALID_STATUSES.has(status)) invalid(`${flag}: unknown status "${status}". Expected ${[...wf.VALID_STATUSES].join(', ')}.`);
}

function requireAgent(flag, name) {
  if (!wf.CANONICAL_AGENTS.includes(name)) invalid(`${flag}: unknown agent "${name}".`);
}

const cleanName = (raw) => raw.replace(/^`|`$/g, '').replace(/^ship-feature:/i, '').trim();
// "pm-architect (pass 2)" and "pm-architect-pass-2" are the same row, as in parseWorkflowState.
function agentKey(raw) {
  const pass = /\(\s*pass\s*(\d+)\s*\)/i.exec(raw);
  const base = cleanName(raw).replace(/\s*\(\s*pass\s*\d+\s*\)\s*/i, '').trim().toLowerCase();
  return pass && pass[1] === '2' ? `${base}-pass-2` : base;
}

function applyAgent(doc, raw, now) {
  const { name, status, extra } = parseRowOption('--agent', raw, ['id', 'mode', 'started', 'ended']);
  const key = agentKey(name);
  requireAgent('--agent', key.replace(/^pm-architect-pass-2$/, 'pm-architect'));
  requireStatus('--agent', status);
  for (const k of ['started', 'ended']) {
    if (extra[k] && wf.parseTimestampMs(extra[k]) === null) invalid(`--agent: ${k}= must be an ISO-8601 time with a timezone.`);
  }
  upsertRow(doc, 'agents', (body) => agentKey(splitRow(body)[0]) === key, (body) => {
    const [oldName = key, oldId = '-', oldStarted = '-', oldEnded = '-', oldStatus = '', oldMode = 'unknown'] = body === null ? [] : splitRow(body);
    const known = (v) => wf.parseTimestampMs(v) !== null;
    let started = oldStarted;
    let ended = oldEnded;
    if (status === 'IN_PROGRESS') {
      if (oldStatus !== 'IN_PROGRESS' || !known(started)) started = now;
      ended = '-';
    } else if (['COMPLETED', 'FAILED', 'BLOCKED', 'INTERRUPTED'].includes(status) && (oldStatus !== status || !known(ended))) {
      ended = now;
    }
    return [oldName, extra.id || oldId, extra.started || started, extra.ended || ended, status, extra.mode || oldMode].join(' | ');
  });
  return (st) => st.agents.some((a) => a.name.toLowerCase() === key && a.status === status);
}

function applyTask(doc, raw) {
  const { name, status, extra } = parseRowOption('--task', raw, ['owner', 'scope']);
  requireStatus('--task', status);
  if (extra.owner) requireAgent('--task', extra.owner);
  const key = wf.normalizeTaskId(name);
  const idOf = (body) => wf.normalizeTaskId(splitRow(body)[0].replace(/^`|`$/g, ''));
  upsertRow(doc, 'tasks', (body) => idOf(body) === key, (body) => {
    if (body === null) {
      if (!extra.owner || !extra.scope) invalid(`--task: "${name}" is not in the state yet; a new row needs owner= and scope=.`);
      return [name, extra.owner, status, extra.scope].join(' | ');
    }
    const [id, owner, , ...scope] = splitRow(body);
    return [id, extra.owner || owner, status, extra.scope || scope.join(' | ')].join(' | ');
  });
  return (st) => st.tasks.some((t) => wf.normalizeTaskId(t.id) === key && t.status === status);
}

function applyFinding(doc, raw) {
  const { name, status, extra } = parseRowOption('--finding', raw, ['severity', 'owner']);
  if (extra.severity && !SEVERITIES.includes(extra.severity)) invalid(`--finding: severity must be ${SEVERITIES.join(', ')}.`);
  if (extra.owner) requireAgent('--finding', extra.owner);
  upsertRow(doc, 'findings', (body) => splitRow(body)[0] === name, (body) => {
    if (body === null) {
      if (!extra.severity || !extra.owner) invalid(`--finding: "${name}" is not in the state yet; a new row needs severity= and owner=.`);
      return [name, extra.severity, extra.owner, status].join(' | ');
    }
    const [id, severity, owner] = splitRow(body);
    return [id, extra.severity || severity, extra.owner || owner, status].join(' | ');
  });
  return (st) => st.findings.some((f) => f.id === name && f.status === status);
}

function applyArtifact(doc, raw, workspaceDir) {
  const { name, status, extra } = parseRowOption('--artifact', raw, ['reason']);
  if (!ARTIFACT_KINDS.includes(name)) invalid(`--artifact: unknown kind "${name}". Expected ${ARTIFACT_KINDS.join(', ')}.`);
  requireStatus('--artifact', status);
  if (status === 'NOT_APPLICABLE' && !extra.reason) invalid(`--artifact: ${name} NOT_APPLICABLE needs reason=.`);
  let detail = extra.reason || '-';
  if (status === 'COMPLETED') {
    const { file, exists } = workflowDocPath(workspaceDir, `${name}.md`);
    if (!exists) throw new StateError('ARTIFACT_MISSING', `docs/${name}.md does not exist, so it cannot be COMPLETED.`);
    detail = `sha256:${wf.sha256Short(fs.readFileSync(file, 'utf8'))}${extra.reason ? ` (${extra.reason})` : ''}`;
  }
  upsertRow(doc, 'artifacts', (body) => {
    const mentioned = ARTIFACT_KINDS.filter((k) => body.includes(k));
    if (!mentioned.includes(name)) return false;
    if (!new RegExp(`^\`?${name}\`?\\s*[|:=]`).test(body)) {
      throw new StateError('ROW_NOT_EDITABLE', `The Artifacts row "${body}" holds several artifacts; put ${name} on its own row first.`);
    }
    return true;
  }, () => [name, status, detail].join(' | '));
  return (st) => Boolean(st.artifacts[name]) && st.artifacts[name].status === status;
}

function applyEvidence(doc, raw) {
  const value = raw.trim();
  if (/[\u0000-\u001f\u007f]/.test(value)) invalid('--evidence must be a single line without control characters.');
  const m = EVIDENCE_RE.exec(value);
  if (!m) invalid('--evidence needs "<command> -> PASS|FAIL|BLOCKED|NOT RUN|NOT APPLICABLE|PARTIALLY VERIFIED [summary]".');
  upsertRow(doc, 'evidence', (body) => body.split(' -> ')[0].trim() === m[1].split(' -> ')[0].trim(), () => value);
  return (st, text) => readEvidenceRows(text).includes(value);
}

function parseArgs(args) {
  const ops = [];
  let workspaceDir = null;
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === '--compact') continue; // the output is always compact
    if (tok === '--revision') { ops.push({ flag: tok }); continue; }
    if (['--phase', '--approval', '--agent', '--task', '--finding', '--artifact', '--evidence'].includes(tok)) {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) throw new StateError('USAGE', `Missing value for ${tok}. ${USAGE}`);
      ops.push({ flag: tok, value: args[i += 1] });
      continue;
    }
    if (tok.startsWith('-') || workspaceDir !== null) throw new StateError('USAGE', `Unexpected argument "${tok}". ${USAGE}`);
    workspaceDir = tok;
  }
  return { ops, workspaceDir: workspaceDir || process.cwd() };
}

// Only the state the approval gate itself accepts may turn into an approval, and never in the call that changes the revision.
function requireWaitingGate(workspaceDir, ops) {
  if (ops.some((o) => o.flag === '--revision')) {
    throw new StateError('APPROVAL_NOT_ALLOWED', 'Approval cannot be recorded together with --revision: the user has not seen that revision.');
  }
  const gate = wf.buildCheckPayload(workspaceDir, { compact: true });
  if (!gate.ok || gate.action !== 'WAIT_FOR_HUMAN_APPROVAL' || gate.recordedRevision !== gate.computedRevision) {
    throw new StateError('APPROVAL_NOT_ALLOWED', `The approval gate is not waiting for approval (action ${gate.action}): ${gate.reason}`);
  }
  return gate.computedRevision;
}

// `check` treats a running agent as a leftover of another session and asks the user. The caller of `state` is the
// run that started it, so here the same situation means "wait". An INTERRUPTED agent stays a question for the user.
function decisionForRunningWorkflow(workspaceDir, st) {
  const decision = wf.buildCheckPayload(workspaceDir, { compact: true });
  const running = st.agents.filter((a) => a.status === 'IN_PROGRESS').map((a) => a.name);
  if (!/^BLOCKED_ASK_USER_(?:QA|WORKER)_RESUME$/.test(decision.action) || running.length === 0
    || st.agents.some((a) => a.status === 'INTERRUPTED')) return decision;
  return {
    ...decision,
    ok: !decision.problems && decision.decision !== 'BLOCKED',
    action: 'WAIT_FOR_AGENT',
    waitingFor: running,
    reason: `${running.join(', ')} IN_PROGRESS in this run; wait for the result, never relaunch`,
  };
}

// `text` replaces the content on disk as the starting point, so a new contract body and its state land in one write.
function updateState(args, { now = new Date().toISOString().replace(/\.\d+Z$/, 'Z'), text: replacement = null } = {}) {
  const { ops, workspaceDir } = parseArgs(args);
  const { file, exists } = workflowDocPath(workspaceDir, 'task-contract.md');
  if (!exists) throw new StateError('NO_CONTRACT', `Contract not found: ${file}`);
  if (ops.length === 0) throw new StateError('NO_CHANGES', `Nothing to update. ${USAGE}`);
  const original = replacement === null ? fs.readFileSync(file, 'utf8') : replacement;
  const doc = { lines: original.split('\n'), eol: original.includes('\r\n') ? '\r' : '' };
  if (stateStart(doc.lines) === -1) throw new StateError('NO_WORKFLOW_STATE', 'docs/task-contract.md has no "### Workflow State" section with a "Phase:" line.');
  const revision = wf.computeContractRevision(original);

  const checks = ops.map(({ flag, value }) => {
    if (flag === '--phase') {
      if (!wf.VALID_PHASES.has(value)) invalid(`--phase: unknown phase "${value}". Expected ${[...wf.VALID_PHASES].join(', ')}.`);
      setField(doc, 'Phase', value);
      return (st) => st.phase === value;
    }
    if (flag === '--revision') {
      setField(doc, 'Contract revision', revision);
      return (st) => st.recordedRevision === revision;
    }
    if (flag === '--approval') {
      if (value === 'pending') setField(doc, 'Approval', 'pending');
      else if (value === 'approved') setField(doc, 'Approval', `approved (${requireWaitingGate(workspaceDir, ops)}, ${now})`);
      else {
        const m = /^invalidated:\s*([^\u0000-\u001f]+)$/.exec(value);
        if (!m) invalid('--approval must be pending, approved, or "invalidated: <reason>".');
        setField(doc, 'Approval', `invalidated (${m[1].trim()})`);
      }
      return (st) => st.approval.state === value.split(':')[0];
    }
    if (flag === '--agent') return applyAgent(doc, value, now);
    if (flag === '--task') return applyTask(doc, value);
    if (flag === '--finding') return applyFinding(doc, value);
    if (flag === '--artifact') return applyArtifact(doc, value, workspaceDir);
    return applyEvidence(doc, value);
  });

  // Read the result back with the real parser: an edit the validator would not see must not be written.
  const text = doc.lines.join('\n');
  const st = wf.parseWorkflowState(text);
  const missed = ops.filter((_, i) => !checks[i](st, text));
  if (missed.length > 0 || wf.computeContractRevision(text) !== revision) {
    throw new StateError('STATE_NOT_APPLIED', `The validator does not read back: ${missed.map((o) => o.flag).join(', ') || 'contract body'}. Fix the Workflow State by hand.`);
  }
  writeWorkflowDoc(workspaceDir, 'task-contract.md', text);
  return { written: true, changes: ops.length, ...decisionForRunningWorkflow(workspaceDir, st) };
}

function main(args) {
  try {
    const res = updateState(args);
    console.log(JSON.stringify(res));
    return res.ok ? 0 : 1;
  } catch (err) {
    console.log(JSON.stringify({ ok: false, written: false, errorCode: err.errorCode || 'STATE_UPDATE_FAILED', error: err.message }));
    return 1;
  }
}

module.exports = { USAGE, StateError, stateStart, workflowDocPath, writeWorkflowDoc, readEvidenceRows, updateState, main };
