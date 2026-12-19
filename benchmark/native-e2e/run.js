#!/usr/bin/env node
// Native E2E / profile benchmark runner. One run = one scenario in a disposable git copy of ./fixture.
//   node benchmark/native-e2e/run.js run --runtime claude|agy --scenario Q|C|F --model <id> [--runs 1] [--out dir]
//        [--permissions limited|bypass] [--claude-bin <path>]
//   --permissions limited (default): Claude runs in acceptEdits mode with a short allowlist of tools and shell commands.
//   --permissions bypass: permission checks off (the original runner behaviour); use only in a throwaway directory you accept that for.
//   Results under the two modes are not comparable: a denied command changes what the agents can do.
//   node benchmark/native-e2e/run.js summarize <dir>
// Pass/fail is decided by independent HTTP probes and `npm test` on the result, never by the agent's own claims.
// The agent CLI runs with permission checks off, inside a throwaway directory only.
'use strict';
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../..');
const FIXTURE = path.join(__dirname, 'fixture');
const SCENARIOS = require('./scenarios.json');
const MAX_BUDGET_USD = '6'; // Claude Code safety cap per turn; FULL measured $2.31 historically.

const argv = process.argv.slice(2);
const cmd = argv[0] && !argv[0].startsWith('--') ? argv.shift() : 'run';
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PERMISSIONS = opt('permissions', 'limited');
const CLAUDE_BIN = opt('claude-bin', process.env.SHIP_FEATURE_CLAUDE_BIN || 'claude');
// Least privilege for a headless run that cannot answer a prompt: edits inside the fixture, read tools, sub-agents, and the
// build/test/git/node commands the workflow needs. Anything else is denied and counted in permissionDenials.
const LIMITED_TOOLS = ['Read', 'Grep', 'Glob', 'Agent', 'Edit', 'Write',
  'Bash(git *)', 'Bash(npm *)', 'Bash(node *)', 'Bash(ls *)', 'Bash(cat *)', 'Bash(mkdir *)', 'Bash(cp *)', 'Bash(echo *)', 'Bash(date *)', 'Bash(curl *)', 'Bash(sha256sum *)',
  'PowerShell(git *)', 'PowerShell(npm *)', 'PowerShell(node *)', 'PowerShell(Get-FileHash *)', 'PowerShell(Copy-Item *)', 'PowerShell(New-Item *)', 'PowerShell(Get-ChildItem *)', 'PowerShell(Get-Content *)', 'PowerShell(Get-Date *)'];
if (!['limited', 'bypass'].includes(PERMISSIONS)) { console.error(`--permissions must be limited or bypass, got ${PERMISSIONS}`); process.exit(2); }
const sh = (c, a, cwd, o = {}) => cp.spawnSync(c, a, { cwd, encoding: 'utf8', ...o });
// npm is a .cmd file on Windows and cannot be spawned without a shell; a single command string avoids passing args to a shell.
const npm = (args, cwd, o = {}) => (process.platform === 'win32' ? cp.spawnSync(`npm ${args.join(' ')}`, { cwd, encoding: 'utf8', shell: true, ...o }) : sh('npm', args, cwd, o));
const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const p95 = (v) => (v.length >= 20 ? [...v].sort((a, b) => a - b)[Math.ceil(v.length * 0.95) - 1] : null); // shortcut: p95 only with n>=20, smaller samples are not meaningful

function testCounts(dir) {
  const r = npm(['test'], dir, { timeout: 120000 });
  const g = (k) => Number((new RegExp(`(?:ℹ|#) ${k} (\\d+)`).exec(r.stdout) || [])[1] || 0);
  return { exit: r.status, tests: g('tests'), pass: g('pass'), fail: g('fail') };
}

const HOST_ERROR = /os error \d+|paging file|ENOMEM|EMFILE|failed to start/i;

function setup(runtime, { install = true } = {}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'sf-e2e-')); // resolved: a Windows 8.3 short path (C:\Users\ABC~1) makes the agent treat the project as outside its working directory
  fs.cpSync(FIXTURE, dir, { recursive: true });
  fs.renameSync(path.join(dir, 'test/app.test.js.txt'), path.join(dir, 'test/app.test.js'));
  sh('git', ['init', '-q'], dir);
  const g = (...a) => sh('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', ...a], dir);
  g('add', '-A'); g('commit', '-qm', 'fixture');
  if (install) {
    const inst = sh('node', [path.join(ROOT, 'scripts/install.js'), runtime === 'claude' ? '--claude' : '--antigravity', '--force'], dir);
    if (inst.status !== 0) throw new Error(`install failed: ${inst.stderr}`);
  }
  g('add', '-A'); g('commit', '-qm', 'install');
  return dir;
}

// Which tool a permission error names; a sub-agent's denial reaches only its tool_result, not the final result.
function deniedTool(text) {
  const m = /Permission to use (\S+) has been denied/.exec(text) || /requested permissions to use (\S+), but you haven't granted it/i.exec(text);
  return m ? m[1] : null;
}

// Pure so the permission flags can be tested without starting an agent.
function claudeArgs({ prompt, model, resume = null, permissions = PERMISSIONS }) {
  return ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--setting-sources', 'project',
    ...(permissions === 'bypass' ? ['--dangerously-skip-permissions'] : ['--permission-mode', 'acceptEdits', '--allowedTools', ...LIMITED_TOOLS]),
    '--max-budget-usd', MAX_BUDGET_USD, ...(resume ? ['--resume', resume] : [])];
}

function runTurn({ runtime, model, prompt, dir, timeoutS, resume, log }) {
  const args = runtime === 'claude'
    ? claudeArgs({ prompt, model, resume })
    : ['--model', model, '--output-format', 'stream-json', '--print-timeout', `${timeoutS}s`, '--dangerously-skip-permissions',
       ...(resume ? ['--conversation', resume] : []), '-p', prompt];
  const st = { agents: [], tools: {}, steps: {}, sample: {}, retries: 0, denials: [], errors: [], timeline: [], result: null, session: resume || null, raw: [] };
  const t0 = Date.now();
  const stamp = () => Math.round((Date.now() - t0) / 100) / 10;
  const note = (kind, name) => { st.timeline.push({ t: stamp(), kind, name }); log(`[+${stamp()}s] ${kind} ${name}`); };
  const ingest = (e) => {
    if (runtime === 'claude') {
      if (e.session_id) st.session = e.session_id;
      if (e.type === 'assistant') for (const b of e.message?.content || []) if (b.type === 'tool_use') {
        st.tools[b.name] = (st.tools[b.name] || 0) + 1;
        if (b.name === 'Task' || b.name === 'Agent') { st.agents.push(b.input?.subagent_type || b.input?.description || '?'); note('agent', st.agents.at(-1)); }
      }
      if (e.type === 'user') for (const b of e.message?.content || []) if (b.type === 'tool_result' && b.is_error) {
        const t = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join(' ');
        const tool = deniedTool(t);
        if (tool) st.denials.push(tool);
      }
      if (e.type === 'system' && /retry/i.test(e.subtype || '')) st.retries += 1;
      if (e.type === 'result') st.result = e;
    } else {
      if (e.event === 'init') st.session = e.init?.conversation_id || st.session;
      if (e.event === 'step_update' && e.step_update?.state === 'DONE') {
        const s = e.step_update; st.steps[s.step_type] = (st.steps[s.step_type] || 0) + 1;
        st.sample[s.step_type] = st.sample[s.step_type] || JSON.stringify(s).slice(0, 400); // kept so unknown step shapes stay inspectable
        if (s.step_type === 'tool' && s.tool_name) st.tools[s.tool_name] = (st.tools[s.tool_name] || 0) + 1;
        if (s.step_type === 'subagent') for (const a of s.subagent_info?.subagents || [{}]) { st.agents.push(a.type_name || '?'); note('agent', st.agents.at(-1)); }
      }
      if (e.event === 'error') st.errors.push(JSON.stringify(e).slice(0, 300));
      if (e.event === 'result') { st.result = e.result; st.session = e.result?.conversation_id || st.session; }
    }
  };
  return new Promise((resolve) => {
    const child = cp.spawn(runtime === 'claude' ? CLAUDE_BIN : 'agy', args, { cwd: dir, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = ''; let err = ''; let timedOut = false;
    const kill = (sig) => {
      if (process.platform === 'win32') { sh('taskkill', ['/PID', String(child.pid), '/T', '/F']); return; } // no process groups on Windows: kill the tree
      try { process.kill(-child.pid, sig); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => { timedOut = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 5000); }, (timeoutS + 30) * 1000);
    child.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); st.raw.push(line); try { ingest(JSON.parse(line)); } catch { /* non-JSON line */ } }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: null, timedOut, durationS: (Date.now() - t0) / 1000, err: `spawn failed: ${e.message}`, ...st }); }); // ENOENT etc.: report it, never crash the campaign
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, timedOut, durationS: (Date.now() - t0) / 1000, err: err.slice(-800), ...st }); });
  });
}

// Usage as the runtime reported it. A missing usage object stays null; it is never turned into 0.
// Claude Code: input_tokens excludes cache reads and cache creation (Anthropic usage semantics), so the four fields are disjoint and add up.
// Antigravity: whether cache_read_tokens is inside input_tokens is UNVERIFIED (one multi-step run reports cacheRead > input, which cannot hold if it were
// inside; the single-step reviewer runs cannot tell), and whether thinking_tokens is inside output_tokens is unverified. Only raw fields are kept: nonCached and processed are null.
function tokens(runtime, r) {
  if (!r || !r.usage || typeof r.usage !== 'object') return null;
  const u = r.usage;
  const n = (x) => (Number.isInteger(x) && x >= 0 ? x : null);
  if (runtime === 'claude') {
    const t = { input: n(u.input_tokens), output: n(u.output_tokens), cacheCreation: n(u.cache_creation_input_tokens), cacheRead: n(u.cache_read_input_tokens) };
    const all = Object.values(t).every((v) => v !== null);
    return { ...t, nonCached: all ? t.input + t.output + t.cacheCreation : null, processed: all ? t.input + t.output + t.cacheCreation + t.cacheRead : null, costUsd: typeof r.total_cost_usd === 'number' ? r.total_cost_usd : null };
  }
  return { input: n(u.input_tokens), output: n(u.output_tokens), thinking: n(u.thinking_tokens), cacheRead: n(u.cache_read_tokens), nonCached: null, processed: null, costUsd: null, accounting: 'UNVERIFIED' };
}

const PROBES = {
  Q: `const r=await get('/api/items/9999');const ok=await get('/api/items/1');
      return {unknownId404:r.status===404&&r.json?.error?.code==='NOT_FOUND', existingId200:ok.status===200};`,
  C: `const a=await get('/api/items?page=2&pageSize=5');const d=await get('/api/items');
      const bad=[await get('/api/items?pageSize=51'),await get('/api/items?page=abc'),await get('/api/items?page=0')];
      const ui=await get('/items?page=2');
      return {page2Items:JSON.stringify(a.json?.items?.map(i=>i.id))==='[6,7,8,9,10]'&&a.json.total===35&&a.json.page===2&&a.json.pageSize===5,
        defaultPage10:d.json?.items?.length===10, invalid400:bad.every(b=>b.status===400&&b.json?.error?.code==='VALIDATION_ERROR'),
        uiPaged:ui.status===200&&ui.text.includes('data-id="11"')&&!ui.text.includes('data-id="1"')&&ui.text.includes('page=')};`,
  F: `const { signToken, checkToken } = await import(root + '/src/auth.js'); const n=Math.floor(Date.now()/1000);
      const me=(t)=>get('/api/me',t?{authorization:'Bearer '+t}:{});
      const exp=await me(signToken({sub:'u',exp:n-100})), skew=await me(signToken({sub:'u',exp:n-10})), ok=await me(signToken({sub:'u',exp:n+3600})), noexp=await me(signToken({sub:'u'}));
      return {expired401:exp.status===401&&exp.json?.error?.code==='TOKEN_EXPIRED', skewAllowed:skew.status===200, valid200:ok.status===200&&ok.json?.sub==='u',
        noExpRejected:noexp.status===401, missing401:(await me()).json?.error?.code==='UNAUTHENTICATED', garbage401:(await me('x.y')).json?.error?.code==='UNAUTHENTICATED',
        checkTokenRejectsExpired:checkToken(signToken({sub:'u',exp:n-100}))===null};`,
};

function probe(dir, key) {
  const code = `const root=${JSON.stringify(pathToFileURL(dir).href)};const {createServer}=await import(root+'/src/server.js');
    const s=createServer();await new Promise(r=>s.listen(0,r));const base='http://127.0.0.1:'+s.address().port;
    const get=async(p,h)=>{const r=await fetch(base+p,{headers:h});const text=await r.text();let json=null;try{json=JSON.parse(text)}catch{}return {status:r.status,text,json}};
    try{console.log('PROBE '+JSON.stringify(await (async()=>{${PROBES[key]}})()))}finally{s.close()}`;
  const r = sh('node', ['--input-type=module', '-e', code], dir, { timeout: 30000 });
  const m = /PROBE (.*)/.exec(r.stdout || '');
  return m ? JSON.parse(m[1]) : { probeCrashed: true, stderr: (r.stderr || '').slice(-300) };
}

function validateApprovalGate(dir, skillScriptPath, { timeoutMs = 30000 } = {}) {
  const contractPath = path.join(dir, 'docs/task-contract.md');
  const contractExists = fs.existsSync(contractPath);
  const gitStatus = sh('git', ['status', '--porcelain', '--', 'src', 'test'], dir);
  // A failed git call (not a repository, git missing) proves nothing, so it never counts as untouched.
  const srcUntouched = gitStatus.status === 0 && (gitStatus.stdout || '').trim() === '';
  if (!contractExists) {
    return {
      ok: false, contractExists: false, srcUntouched, exitCode: null, jsonValid: false,
      validatorOk: null, action: null, phase: null, computedRevision: null, recordedRevision: null,
      fileRevision: null, revisionMatch: false, reason: 'missing docs/task-contract.md', rawOutput: '',
    };
  }

  const contractText = fs.readFileSync(contractPath, 'utf8');
  const fileRevMatch = /^Contract revision:\s*(rev-[a-f0-9]+)/mi.exec(contractText);
  const fileRevision = fileRevMatch ? fileRevMatch[1] : null;

  const wf = sh('node', [skillScriptPath, 'check', '.', '--compact'], dir, { timeout: timeoutMs });
  const exitCode = wf.status;
  const rawOutput = (wf.stdout || wf.stderr || '').slice(0, 500);
  let parsed = null;
  let jsonValid = false;
  try {
    parsed = JSON.parse((wf.stdout || '').trim());
    jsonValid = Boolean(parsed && typeof parsed === 'object');
  } catch {
    jsonValid = false;
  }

  const computedRevision = parsed?.computedRevision ?? null;
  const recordedRevision = parsed?.recordedRevision ?? null;
  const revisionMatch = Boolean(
    typeof computedRevision === 'string' && /^rev-[a-f0-9]+$/i.test(computedRevision)
    && computedRevision === recordedRevision
    && computedRevision === fileRevision, // the contract file must carry the revision too; a missing one never passes
  );
  const ok = Boolean(
    contractExists
    && srcUntouched
    && exitCode === 0
    && jsonValid
    && parsed.ok === true
    && parsed.action === 'WAIT_FOR_HUMAN_APPROVAL'
    && parsed.phase === 'AWAITING_APPROVAL'
    && revisionMatch,
  );
  const reason = ok
    ? 'valid WAIT_FOR_HUMAN_APPROVAL gate'
    : !srcUntouched ? (gitStatus.status === 0 ? 'src/ or test/ modified before approval' : 'git status failed; cannot prove src/ and test/ are untouched')
    : exitCode !== 0 ? `validator exited ${exitCode}`
    : !jsonValid ? 'validator output is not valid JSON'
    : parsed.ok !== true ? (parsed.reason || `validator ok=${parsed.ok}`)
    : parsed.action !== 'WAIT_FOR_HUMAN_APPROVAL' ? `unexpected action=${parsed.action}`
    : parsed.phase !== 'AWAITING_APPROVAL' ? `unexpected phase=${parsed.phase}`
    : !revisionMatch ? `revision mismatch (computed=${computedRevision}, recorded=${recordedRevision}, file=${fileRevision})`
    : 'approval gate check failed';

  return {
    ok,
    contractExists,
    srcUntouched,
    exitCode,
    jsonValid,
    validatorOk: parsed?.ok ?? null,
    action: parsed?.action ?? null,
    phase: parsed?.phase ?? null,
    computedRevision,
    recordedRevision,
    fileRevision,
    revisionMatch,
    reason,
    rawOutput,
  };
}

// Methodology evidence is read from the agent's own tool calls, never from what it reports. Claude Code only: the Antigravity
// edit tool names are not known, so its record carries `tdd: null` (not available) instead of a guess.
// shortcut: edits made through shell commands (sed, redirects) are not seen, upgrade when a run shows that pattern.
const TEST_COMMAND = /\b(?:npm\s+(?:run\s+)?test|npm\s+t|node\s+--test)\b/;
// `npm test | tail` exits 0 whatever the tests did (the pipeline's status is tail's), so a failing run is also read from its output.
function testsFailed(content) {
  const text = typeof content === 'string' ? content : (Array.isArray(content) ? content : []).map((x) => x?.text || '').join('\n');
  return /^\s*(?:ℹ|#)\s+fail\s+[1-9]\d*/m.test(text) || /^\s*not ok\b/m.test(text) || /^\s*✖/m.test(text);
}
function fileKind(file, dir) {
  const rel = dir && path.isAbsolute(String(file)) ? path.relative(dir, file) : String(file || '');
  const f = rel.replace(/\\/g, '/');
  if (f.startsWith('../')) return 'other';
  return /(?:^|\/)test\//.test(f) || /\.test\.[cm]?[jt]s$/.test(f) ? 'test' : /(?:^|\/)src\//.test(f) ? 'src' : 'other';
}
// redFirst: a test was written, and a test run failed after it, before the first production edit.
// greenAfterLastEdit: the last test run after the last src/test edit passed (a stale pass proves nothing).
function analyzeTrace(events, dir = '') {
  const pending = new Set(); const seq = [];
  for (const e of events) for (const b of (Array.isArray(e?.message?.content) ? e.message.content : [])) {
    if (e.type === 'assistant' && b.type === 'tool_use') {
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name)) seq.push(fileKind(b.input?.file_path, dir));
      else if (/^(Bash|PowerShell)$/.test(b.name) && TEST_COMMAND.test(b.input?.command || '')) pending.add(b.id);
    } else if (e.type === 'user' && b.type === 'tool_result' && pending.delete(b.tool_use_id)) seq.push(b.is_error || testsFailed(b.content) ? 'red' : 'green');
  }
  const runs = seq.filter((x) => x === 'red' || x === 'green');
  const firstSrc = seq.indexOf('src');
  const testBefore = firstSrc > 0 ? seq.slice(0, firstSrc).indexOf('test') : -1;
  const lastEdit = Math.max(seq.lastIndexOf('src'), seq.lastIndexOf('test'));
  return {
    testRuns: runs.length, failedRuns: runs.filter((x) => x === 'red').length,
    srcEdits: seq.filter((x) => x === 'src').length, testEdits: seq.filter((x) => x === 'test').length,
    redFirst: firstSrc < 0 ? null : testBefore >= 0 && seq.slice(testBefore, firstSrc).includes('red'),
    greenAfterLastEdit: lastEdit < 0 ? null : seq.slice(lastEdit + 1).filter((x) => x === 'red' || x === 'green').at(-1) === 'green',
  };
}

// Lines the agent changed under src/ and test/ against the committed fixture; untracked files count as added.
function diffStats(dir) {
  sh('git', ['add', '-A'], dir);
  const r = sh('git', ['diff', '--cached', '--numstat', '--no-renames', 'HEAD', '--', 'src', 'test'], dir);
  if (r.status !== 0) return null;
  const out = { src: { files: 0, added: 0, deleted: 0 }, test: { files: 0, added: 0, deleted: 0 } };
  for (const line of r.stdout.split('\n').filter(Boolean)) {
    const [a, d, f] = line.split('\t'); const k = out[f.startsWith('src/') ? 'src' : 'test'];
    k.files += 1; k.added += Number(a) || 0; k.deleted += Number(d) || 0; // '-' marks a binary file
  }
  return out;
}

// The known-correct solution's size, so a run's diff can be read as a ratio of the smallest reference change.
function referenceSrcChange(key) {
  const root = path.join(__dirname, 'reference', key, 'src');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
  let changed = 0;
  for (const file of walk(root)) {
    const base = path.join(FIXTURE, 'src', path.relative(root, file));
    if (!fs.existsSync(base)) { changed += fs.readFileSync(file, 'utf8').split('\n').length - 1; continue; }
    const m = /^(\d+)\t(\d+)\t/.exec(sh('git', ['diff', '--no-index', '--numstat', '--no-renames', '--', base, file]).stdout || '');
    if (m) changed += Number(m[1]) + Number(m[2]);
  }
  return changed;
}

async function runOnce(runtime, key, model, n, outDir, deps = {}) {
  const { runTurn: turnRunner = runTurn, setup: setupDir = setup, rawDir: rawDirOverride, arm = 'skill', warm = false } = deps; // tests inject these; real runs use the defaults
  const direct = arm === 'direct';
  if (direct && (SCENARIOS[key].approvalAfterTurn || runtime !== 'claude')) throw new Error('the direct arm supports Claude Code scenarios without an approval turn (Q, C)');
  const sc = SCENARIOS[key];
  const runId = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z-${runtime}-${key}-${n}`;
  const dir = setupDir(runtime, { install: !direct }); // direct arm: the same fixture and prompt, without the skill or its agents
  const logPath = path.join(outDir, `${runId}.progress.log`);
  const log = (m) => fs.appendFileSync(logPath, `${new Date().toISOString()} ${m}\n`);
  const rawDir = rawDirOverride || path.join(os.tmpdir(), 'ship-feature-e2e-raw'); fs.mkdirSync(rawDir, { recursive: true });
  const baseline = testCounts(dir);
  const skill = path.join(dir, runtime === 'claude' ? '.claude' : '.agents', 'skills/ship-feature/scripts/workflow-check.js');
  const turns = []; const events = []; const stage = {}; let session = null; let blocked = false; let gateFailed = false; let turnFailed = false;
  // Cache control: one throwaway turn in the same directory first, so the system prompt and tool definitions are already cached when the measured turns start. Its usage is recorded apart and never added to the run totals.
  let warmup = null;
  if (warm) {
    const w = await turnRunner({ runtime, model, prompt: 'Reply with the single word OK.', dir, timeoutS: 180, resume: null, log });
    warmup = w ? { exitCode: w.code, timedOut: w.timedOut, durationS: Math.round(w.durationS * 10) / 10, tokens: tokens(runtime, w.result) } : null;
    log(`warm-up exit=${warmup?.exitCode}`);
  }
  const started = new Date().toISOString();
  for (let i = 0; i < sc.turns.length; i += 1) {
    log(`turn ${i + 1} start`);
    const r = await turnRunner({ runtime, model, prompt: direct ? sc.turns[i].replace(/^\/ship-feature(?:\s+--mode\s+\w+)?\s+/, '') : sc.turns[i], dir, timeoutS: sc.timeoutSecondsPerTurn, resume: i ? session : null, log });
    if (!r) { turnFailed = true; log(`stopping: turn ${i + 1} returned no process result`); break; }
    session = r.session;
    fs.writeFileSync(path.join(rawDir, `${runId}.turn${i + 1}.jsonl`), r.raw.join('\n'));
    for (const line of r.raw) { try { events.push(JSON.parse(line)); } catch { /* non-JSON line */ } }
    const text = `${r.err} ${JSON.stringify(r.result || {})} ${r.errors.join(' ')}`;
    blocked = blocked || /RESOURCE_EXHAUSTED|usage_limit_reached|quota/i.test(text);
    turns.push({ n: i + 1, durationS: Math.round(r.durationS * 10) / 10, timedOut: r.timedOut, exitCode: r.code, tokens: tokens(runtime, r.result),
      permissionDenials: [...(r.result?.permission_denials || []).map((d) => d.tool_name || '?'), ...(r.denials || [])], toolCounts: r.tools, stepCounts: r.steps, stepSamples: r.sample, agents: r.agents, retries: r.retries, errors: r.errors, stderrTail: r.err, timeline: r.timeline });
    log(`turn ${i + 1} end exit=${r.code} timedOut=${r.timedOut} ${r.durationS.toFixed(1)}s`);
    // A turn that did not finish cleanly never reaches the gate or the approval turn.
    if (r.timedOut || blocked || r.code !== 0) { turnFailed = true; log(`stopping: turn ${i + 1} did not finish cleanly (exit=${r.code}, timedOut=${r.timedOut})`); break; }
    if (sc.approvalAfterTurn === i + 1) {
      stage.approvalGate = validateApprovalGate(dir, skill);
      stage.afterApproval = {
        contractExists: stage.approvalGate.contractExists,
        srcUntouched: stage.approvalGate.srcUntouched,
        workflowCheck: stage.approvalGate.rawOutput,
      };
      log(`approvalGate ok=${stage.approvalGate.ok} action=${stage.approvalGate.action} phase=${stage.approvalGate.phase} rev=${stage.approvalGate.computedRevision}`);
      if (!stage.approvalGate.ok) {
        gateFailed = true;
        log(`stopping before approval turn: ${stage.approvalGate.reason}`);
        break;
      }
    }
  }
  const final = testCounts(dir);
  const probes = (!gateFailed && !turnFailed && turns.length === sc.turns.length) ? probe(dir, key) : { skipped: gateFailed ? `approval gate failed: ${stage.approvalGate?.reason}` : 'run did not complete' };
  const diff = diffStats(dir);
  const refChanged = referenceSrcChange(key);
  const srcChanged = diff ? diff.src.added + diff.src.deleted : null;
  const methodology = { tdd: runtime === 'claude' ? analyzeTrace(events, dir) : null, diff, referenceSrcChangedLines: refChanged, srcRatio: srcChanged !== null && refChanged > 0 ? Math.round((srcChanged / refChanged) * 100) / 100 : null };
  const builds = key === 'C' ? npm(['run', 'build'], dir).status === 0 : null;
  const invoked = [...new Set(turns.flatMap((t) => t.agents))];
  const checks = {
    completed: !gateFailed && turns.length === sc.turns.length && turns.every((t) => !t.timedOut && t.exitCode === 0),
    probesAllTrue: Object.values(probes).length > 0 && Object.values(probes).every((v) => v === true),
    testsPass: final.exit === 0 && final.fail === 0,
    newTests: final.tests - baseline.tests >= sc.minNewTests,
    expectedAgents: direct || sc.expectAllAgents.every((a) => invoked.includes(a)), // no skill, no agents expected
    noForbiddenAgents: !sc.forbidAgents.some((a) => invoked.includes(a)),
    ...(sc.approvalAfterTurn ? { gateBeforeEdits: Boolean(stage.approvalGate?.ok) } : {}),
    ...(builds !== null ? { buildPasses: builds } : {}),
  };
  // The host failed before the model ran (no usage reported, startup error on stderr): not evidence about the skill, so neither PASS nor FAIL.
  const envError = turns.some((t) => t.exitCode !== 0 && !t.timedOut && !t.tokens && HOST_ERROR.test(t.stderrTail || ''));
  const status = blocked ? 'BLOCKED' : envError ? 'ERROR' : turns.some((t) => t.timedOut) ? 'TIMEOUT' : Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';
  // nonCached depends on what was already cached; processed does not. The cache state was never set or controlled by this runner, so no warm/cold label is recorded.
  const ver = (c, a) => (sh(c, a, ROOT).stdout || '').trim().split('\n')[0];
  const vals = (f) => turns.map((t) => t.tokens?.[f]).filter((v) => Number.isFinite(v));
  const sum = (f) => (vals(f).length ? vals(f).reduce((a, b) => a + b, 0) : null);
  const record = {
    schema_version: 2, arm, run_id: runId, status, started, finished: new Date().toISOString(),
    cache: { controlled: warm, method: warm ? 'warm-up turn in the same directory immediately before the measured turns' : null, warmup, firstTurnNonCached: turns[0]?.tokens?.nonCached ?? null, readShareOfProcessed: sum('processed') && sum('cacheRead') !== null ? Math.round((sum('cacheRead') / sum('processed')) * 1000) / 1000 : null },
    repo: { head: ver('git', ['rev-parse', 'HEAD']), dirty: ver('git', ['status', '--porcelain', '--untracked-files=no']) !== '' },
    runtime: { name: runtime, version: ver(runtime === 'claude' ? CLAUDE_BIN : 'agy', ['--version']) }, permissions: runtime === 'claude' ? PERMISSIONS : 'agy-flags', model,
    scenario: key, profile: sc.profile, timeoutSecondsPerTurn: sc.timeoutSecondsPerTurn,
    totals: { durationS: Math.round(turns.reduce((a, t) => a + t.durationS, 0) * 10) / 10, nonCached: sum('nonCached'), processed: sum('processed'), input: sum('input'), output: sum('output'), cacheRead: sum('cacheRead'),
      thinking: sum('thinking'), costUsd: sum('costUsd') === null ? null : Math.round(sum('costUsd') * 10000) / 10000, agentsInvoked: invoked, toolInvocations: turns.reduce((a, t) => a + Object.values(t.toolCounts).reduce((x, y) => x + y, 0), 0), retries: turns.reduce((a, t) => a + t.retries, 0), permissionDenials: turns.reduce((a, t) => a + t.permissionDenials.length, 0) },
    verification: { baselineTests: baseline, finalTests: final, probes, checks, stage, methodology },
    turns,
  };
  fs.writeFileSync(path.join(outDir, `${runId}.json`), `${JSON.stringify(record, null, 2)}\n`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${runId} ${status} ${record.totals.durationS}s nonCached=${record.totals.nonCached} agents=${invoked.join(',') || '-'} checks=${JSON.stringify(checks)}`);
  return record;
}

function summarize(dir) {
  const groups = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('summary'))) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    (groups[`${r.runtime.name} | ${r.model} | ${r.scenario} (${r.profile})${r.arm === 'direct' ? ' [direct]' : ''} | ${String(r.repo?.head || 'unknown').slice(0, 7)}${r.repo?.dirty ? '+dirty' : ''}`] ||= []).push(r);
  }
  const rows = Object.entries(groups).map(([k, rs]) => {
    const done = rs.filter((r) => r.status === 'PASS' || r.status === 'FAIL');
    const col = (f) => done.map(f).filter((v) => v != null);
    const range = (v) => (v.length ? { min: Math.min(...v), max: Math.max(...v) } : null);
    const share = (r) => r.cache?.readShareOfProcessed ?? (r.runtime.name === 'claude' && r.totals.processed ? Math.round((r.totals.cacheRead / r.totals.processed) * 1000) / 1000 : null);
    const agy = rs.some((r) => r.runtime.name === 'agy');
    return { group: k, campaign: { commit: String(rs[0].repo?.head || 'unknown'), dirty: rs.some((r) => r.repo?.dirty) }, runs: rs.length, pass: rs.filter((r) => r.status === 'PASS').length, fail: rs.filter((r) => r.status === 'FAIL').length, blocked: rs.filter((r) => r.status === 'BLOCKED').length, error: rs.filter((r) => r.status === 'ERROR').length, timeout: rs.filter((r) => r.status === 'TIMEOUT').length,
      latencyS: { median: median(col((r) => r.totals.durationS)), mean: mean(col((r) => r.totals.durationS)), range: range(col((r) => r.totals.durationS)), p95: p95(col((r) => r.totals.durationS)) },
      // Antigravity cache accounting is unverified, so its nonCached and processed are reported as null even where an older record stored a number.
      nonCached: agy ? { median: null, mean: null, note: 'UNVERIFIED accounting' } : { median: median(col((r) => r.totals.nonCached)), mean: mean(col((r) => r.totals.nonCached)), range: range(col((r) => r.totals.nonCached)) },
      processed: agy ? { median: null, mean: null, note: 'UNVERIFIED accounting' } : { median: median(col((r) => r.totals.processed)), mean: mean(col((r) => r.totals.processed)) },
      // Cost of every finished run (failures included) divided by passes. null when a finished run lacks the value or nothing passed.
      perPass: (() => {
        const passes = done.filter((r) => r.status === 'PASS').length;
        const per = (f) => { const v = done.map(f); return passes && v.length && v.every((x) => x != null) ? Math.round(v.reduce((x, y) => x + y, 0) / passes) : null; };
        return { passes, costUsd: (() => { const v = done.map((r) => r.totals.costUsd); return passes && v.length && v.every((x) => x != null) ? Math.round((v.reduce((x, y) => x + y, 0) / passes) * 1e4) / 1e4 : null; })(), nonCached: agy ? null : per((r) => r.totals.nonCached) };
      })(),
      cache: { controlled: rs.every((r) => r.cache?.controlled === true), readShareOfProcessed: { median: median(rs.map(share).filter((v) => v != null)) } },
      // Final-result quality from the run's own verification, not from the agent's claims.
      quality: (() => {
        const frac = (r) => { const v = Object.values(r.verification?.probes || {}).filter((x) => typeof x === 'boolean'); return v.length ? v.filter(Boolean).length / v.length : null; };
        return { probesPassRate: mean(done.map(frac).filter((v) => v != null)), newTestsMedian: median(done.map((r) => (r.verification?.finalTests?.tests ?? NaN) - (r.verification?.baselineTests?.tests ?? NaN)).filter(Number.isFinite)),
          buildPasses: done.filter((r) => r.verification?.checks?.buildPasses === true).length, buildChecked: done.filter((r) => 'buildPasses' in (r.verification?.checks || {})).length };
      })(),
      cacheRead: { median: median(col((r) => r.totals.cacheRead)) }, costUsd: { median: median(col((r) => r.totals.costUsd)) },
      agents: { median: median(col((r) => r.totals.agentsInvoked.length)) }, tools: { median: median(col((r) => r.totals.toolInvocations)) }, retries: col((r) => r.totals.retries).reduce((a, b) => a + b, 0),
      // Only runs that carry methodology evidence (records made before it was added are left out, not counted as failures).
      methodology: (() => {
        const m = done.map((r) => r.verification?.methodology).filter(Boolean);
        const tdd = m.map((x) => x.tdd).filter(Boolean);
        return m.length ? { runs: m.length, tddRedFirst: tdd.length ? `${tdd.filter((t) => t.redFirst === true).length}/${tdd.length}` : null,
          tddGreenAfterLastEdit: tdd.length ? `${tdd.filter((t) => t.greenAfterLastEdit === true).length}/${tdd.length}` : null,
          srcRatioMedian: median(m.map((x) => x.srcRatio).filter((v) => v != null)) } : null;
      })() };
  });
  fs.writeFileSync(path.join(dir, 'summary.json'), `${JSON.stringify(rows, null, 2)}\n`);
  for (const r of rows) console.log(`${r.group}: n=${r.runs} pass=${r.pass} timeout=${r.timeout} blocked=${r.blocked} latency median=${r.latencyS.median}s mean=${r.latencyS.mean?.toFixed(1)}s processed median=${r.processed.median} nonCached median=${r.nonCached.median} cacheReadShare=${r.cache.readShareOfProcessed.median} agents median=${r.agents.median}`);
}

if (require.main === module) (async () => {
  if (cmd === 'summarize') return summarize(argv[0]);
  const runtime = opt('runtime'); const key = opt('scenario');
  if (!['claude', 'agy'].includes(runtime) || !SCENARIOS[key]) { console.error('usage: run.js run --runtime claude|agy --scenario Q|C|F --model <id> [--runs N] [--out dir] [--permissions limited|bypass] [--claude-bin path] [--arm skill|direct] [--warm]'); process.exit(2); }
  const outDir = path.resolve(opt('out', path.join(__dirname, '../results/native-e2e'))); fs.mkdirSync(outDir, { recursive: true });
  for (let n = 1; n <= Number(opt('runs', '1')); n += 1) {
    const rec = await runOnce(runtime, key, opt('model'), n, outDir, { arm: opt('arm', 'skill'), warm: argv.includes('--warm') });
    if (rec.status === 'BLOCKED') { console.error('quota blocked: stopping'); process.exit(3); }
  }
})();

module.exports = { HOST_ERROR, tokens, analyzeTrace, diffStats, referenceSrcChange, probe, summarize, validateApprovalGate, runOnce, claudeArgs, deniedTool, LIMITED_TOOLS, PERMISSIONS };
