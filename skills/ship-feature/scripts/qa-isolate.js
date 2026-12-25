#!/usr/bin/env node
// Deterministic QA workspace isolation helper for /ship-feature.
// Zero dependencies; works on Linux, macOS, and Windows (Node >= 18).
// Provides: workspace fingerprinting, symlink-safe disposable copy, timeout and
// signal-safe execution, preserved logs, guarded cleanup, and before/after
// workspace integrity comparison. Note: this is filesystem copy isolation plus
// verification, not a kernel/OS sandbox.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const safeOut = require('./safe-out.js');

const COPY_PREFIX = 'ship-feature-qa-';
const LOG_PREFIX = 'ship-feature-qa-logs-';
// `.git` is skipped by name for every entry type: a directory in a normal
// checkout, a file in a linked worktree or submodule, and a symlink in a
// hand-crafted tree. Skipping it recursively keeps QA copies free of any
// reference back to the original repository metadata.
const GIT_METADATA_NAME = '.git';
const DEFAULT_SKIP_DIRS = new Set();
// Environment needed to reach the toolchain, not to authenticate. Credentials,
// tokens, API keys, and other secrets are deliberately absent so a QA command
// cannot read them from its environment. Extend explicitly with extraEnvNames
// or `--env NAME` when a test genuinely needs one more variable.
const SAFE_ENV_ALLOWLIST = new Set([
  'PATH', 'PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR',
  'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER',
  'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES',
  'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'USERPROFILE',
  'USERNAME', 'USER', 'LOGNAME', 'SHELL', 'TMP', 'TEMP', 'TMPDIR',
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'TERM', 'CI', 'NODE_ENV',
]);
// Files that carry credentials or private keys are never copied into the QA
// workspace. `.env.example`, `.env.sample`, `.env.template`, and `.env.dist`
// stay available as fixtures because they are meant to be committed.
const SENSITIVE_FILE_NAMES = new Set([
  '.netrc', '_netrc', '.pypirc', '.git-credentials', '.pgpass', '.dockercfg',
  '.htpasswd', '.boto', '.s3cfg', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
  'id_ecdsa_sk', 'id_ed25519_sk',
]);
const SENSITIVE_DIR_NAMES = new Set([
  '.ssh', '.aws', '.azure', '.gcloud', '.kube', '.gnupg',
]);
const CREDENTIAL_CONFIG_NAMES = new Set(['.npmrc', '.yarnrc', '.yarnrc.yml']);
const SAFE_ENV_FILE_SUFFIX = /\.(?:example|sample|template|dist)$/i;
const CREDENTIAL_LINE = /(?:^|[\s"'=:/])(?:_auth(?:Token)?|authToken|password|passwd|token|username|secret|client_secret|private_key)\s*[:=]/i;
// The orchestrator owns these exact workflow files. Everything else under
// docs/ belongs to the user and stays in the fingerprint.
const ORCHESTRATOR_DOCS_FILES = new Set([
  'docs/task-contract.md',
  'docs/research-report.md',
  'docs/ui-ux-spec.md',
  'docs/seo-spec.md',
  'docs/review-snapshot.md',
]);

function isOrchestratorDocsPath(rel) {
  return ORCHESTRATOR_DOCS_FILES.has(toPosix(rel).replace(/^\.\/+/, ''));
}

function isEnvFileName(name) {
  return name === '.env' || name.startsWith('.env.');
}

function shouldSkipSensitiveEntry(name) {
  if (SENSITIVE_DIR_NAMES.has(name)) return true;
  if (SENSITIVE_FILE_NAMES.has(name)) return true;
  if (isEnvFileName(name) && !SAFE_ENV_FILE_SUFFIX.test(name)) return true;
  return false;
}

function hasCredentialContent(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return CREDENTIAL_LINE.test(content);
  } catch {
    return true; // unreadable config: fail closed, do not copy it
  }
}

function shouldSkipConfigFile(name, filePath) {
  if (!CREDENTIAL_CONFIG_NAMES.has(name)) return false;
  return hasCredentialContent(filePath);
}

function stripOrchestratorDocsStatus(status) {
  if (!status) return status;
  return status
    .split('\n')
    .filter((line) => {
      if (!line.trim()) return false;
      const arrow = line.lastIndexOf(' -> ');
      const raw = arrow === -1 ? line.slice(3) : line.slice(arrow + 4);
      const statusPath = toPosix(raw.replace(/^"|"$/g, ''));
      return !isOrchestratorDocsPath(statusPath);
    })
    .join('\n');
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isSameOrInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function realOrResolved(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function ownershipMarkerPath(target) {
  const tmpBase = realOrResolved(os.tmpdir());
  return path.join(tmpBase, `.${path.basename(target)}.owner.json`);
}

function writeOwnershipMarker(target) {
  const markerPath = ownershipMarkerPath(target);
  const record = {
    version: 1,
    token: crypto.randomBytes(16).toString('hex'),
    copyDir: target,
    pid: process.pid,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(markerPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  return markerPath;
}

function verifyOwnershipMarker(target) {
  const markerPath = ownershipMarkerPath(target);
  let stat;
  try {
    stat = fs.lstatSync(markerPath);
  } catch {
    return { ok: false, markerPath, reason: 'ownership marker is missing' };
  }
  if (!stat.isFile() || stat.size > 4096) {
    return { ok: false, markerPath, reason: 'ownership marker is not a small regular file' };
  }
  let record;
  try {
    record = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  } catch {
    return { ok: false, markerPath, reason: 'ownership marker is unreadable JSON' };
  }
  if (!record || record.version !== 1 || typeof record.token !== 'string' || record.token.length < 16 || record.copyDir !== target) {
    return { ok: false, markerPath, reason: 'ownership marker does not match this QA copy' };
  }
  return { ok: true, markerPath };
}

function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(65536);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function gitInfo(workspaceDir) {
  if (!fs.existsSync(path.join(workspaceDir, '.git'))) return null;
  const runGit = (args) => {
    const res = spawnSync('git', args, { cwd: workspaceDir, encoding: 'utf8', shell: false });
    return res.status === 0 ? res.stdout.trimEnd() : null;
  };
  return {
    branch: runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
    head: runGit(['rev-parse', 'HEAD']),
    status: runGit(['status', '--porcelain']),
  };
}

function inspectSymlink(workspaceReal, entryPath) {
  const rawTarget = fs.readlinkSync(entryPath);
  const resolvedLexical = path.resolve(path.dirname(entryPath), rawTarget);
  let resolvedReal = null;
  let broken = false;
  try {
    resolvedReal = fs.realpathSync(entryPath);
  } catch {
    broken = true;
  }
  const lexicalInside = isSameOrInside(workspaceReal, resolvedLexical);
  const realInside = resolvedReal ? isSameOrInside(workspaceReal, resolvedReal) : false;
  const escapesWorkspace = !lexicalInside || (!broken && !realInside);
  return {
    type: 'symlink',
    linkTarget: rawTarget,
    broken,
    escapesWorkspace,
    relativeTarget: !escapesWorkspace && resolvedReal
      ? toPosix(path.relative(workspaceReal, resolvedReal))
      : null,
  };
}

function walkWorkspace(rootDir, opts = {}) {
  const rootReal = realOrResolved(rootDir);
  const skipDirs = new Set(opts.skipDirs || DEFAULT_SKIP_DIRS);
  if (opts.skipNodeModules) skipDirs.add('node_modules');
  const ignorePaths = new Set((opts.ignorePaths || []).map((p) => toPosix(p).replace(/^\.\/+/, '')));
  const entries = {};

  function visit(dir) {
    const names = fs.readdirSync(dir).sort();
    for (const name of names) {
      if (name === GIT_METADATA_NAME) continue;
      const full = path.join(dir, name);
      const rel = toPosix(path.relative(rootReal, full));
      if (ignorePaths.has(rel)) continue;
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        entries[rel] = inspectSymlink(rootReal, full);
      } else if (st.isDirectory()) {
        if (skipDirs.has(name)) continue;
        visit(full);
      } else if (st.isFile()) {
        entries[rel] = { type: 'file', size: st.size, sha256: hashFile(full) };
      }
    }
  }

  visit(rootReal);
  return entries;
}

function fingerprint(workspaceDir, opts = {}) {
  const rootReal = realOrResolved(workspaceDir);
  if (!fs.existsSync(rootReal) || !fs.statSync(rootReal).isDirectory()) {
    throw new Error(`Workspace does not exist or is not a directory: ${workspaceDir}`);
  }
  const entries = walkWorkspace(rootReal, {
    skipNodeModules: opts.skipNodeModules !== false,
    ignorePaths: opts.ignorePaths || [],
  });
  const escapingSymlinks = Object.entries(entries)
    .filter(([, meta]) => meta.type === 'symlink' && meta.escapesWorkspace)
    .map(([rel, meta]) => ({ path: rel, linkTarget: meta.linkTarget }));

  const git = gitInfo(rootReal);
  if (git) git.status = stripOrchestratorDocsStatus(git.status);

  return {
    workspaceRoot: rootReal,
    timestamp: new Date().toISOString(),
    git,
    fileCount: Object.keys(entries).length,
    escapingSymlinks,
    entries,
  };
}

function compareFingerprints(before, after) {
  const changes = [];
  const bg = before.git;
  const ag = after.git;
  if (Boolean(bg) !== Boolean(ag)) {
    changes.push({ kind: 'git', detail: 'git metadata presence changed' });
  } else if (bg && ag) {
    for (const field of ['branch', 'head', 'status']) {
      const beforeValue = field === 'status' ? stripOrchestratorDocsStatus(bg[field]) : bg[field];
      const afterValue = field === 'status' ? stripOrchestratorDocsStatus(ag[field]) : ag[field];
      if (beforeValue !== afterValue) {
        changes.push({ kind: 'git', field, before: beforeValue, after: afterValue });
      }
    }
  }

  const allPaths = new Set([...Object.keys(before.entries), ...Object.keys(after.entries)]);
  for (const rel of [...allPaths].sort()) {
    if (isOrchestratorDocsPath(rel)) continue;
    const b = before.entries[rel];
    const a = after.entries[rel];
    if (!b) {
      changes.push({ kind: 'added', path: rel, type: a.type });
    } else if (!a) {
      changes.push({ kind: 'deleted', path: rel, type: b.type });
    } else if (b.type !== a.type) {
      changes.push({ kind: 'type_changed', path: rel, before: b.type, after: a.type });
    } else if (b.type === 'file' && b.sha256 !== a.sha256) {
      changes.push({ kind: 'modified', path: rel });
    } else if (b.type === 'symlink' && (b.linkTarget !== a.linkTarget || b.escapesWorkspace !== a.escapesWorkspace)) {
      changes.push({ kind: 'symlink_changed', path: rel, before: b.linkTarget, after: a.linkTarget });
    }
  }

  return { ok: changes.length === 0, changes };
}

function prepareCopy(workspaceDir, opts = {}) {
  const rootReal = realOrResolved(workspaceDir);
  if (!fs.existsSync(rootReal) || !fs.statSync(rootReal).isDirectory()) {
    throw new Error(`Workspace does not exist or is not a directory: ${workspaceDir}`);
  }
  const tmpBase = realOrResolved(os.tmpdir());
  const copyDir = fs.mkdtempSync(path.join(tmpBase, COPY_PREFIX));
  const copyReal = realOrResolved(copyDir);
  try { fs.chmodSync(copyReal, 0o700); } catch { /* Windows ignores POSIX mode bits */ }
  try {
    writeOwnershipMarker(copyReal);
  } catch (err) {
    try { fs.rmSync(copyReal, { recursive: true, force: true }); } catch { /* best effort */ }
    throw err;
  }
  const blockedSymlinks = [];
  const copiedSymlinks = [];
  const skippedSensitiveFiles = [];
  const skipDirs = new Set(DEFAULT_SKIP_DIRS);
  if (opts.skipNodeModules) skipDirs.add('node_modules');

  function copyTree(srcDir, dstDir) {
    for (const name of fs.readdirSync(srcDir).sort()) {
      const srcPath = path.join(srcDir, name);
      const dstPath = path.join(dstDir, name);
      const rel = toPosix(path.relative(rootReal, srcPath));
      if (name === GIT_METADATA_NAME) {
        skippedSensitiveFiles.push({ path: rel, reason: 'git metadata' });
        continue;
      }
      if (shouldSkipSensitiveEntry(name)) {
        skippedSensitiveFiles.push({ path: rel, reason: 'sensitive file' });
        continue;
      }
      const st = fs.lstatSync(srcPath);
      if (st.isSymbolicLink()) {
        const info = inspectSymlink(rootReal, srcPath);
        if (info.escapesWorkspace || info.broken || !info.relativeTarget) {
          blockedSymlinks.push({
            path: rel,
            linkTarget: info.linkTarget,
            reason: info.escapesWorkspace ? 'escapes workspace root' : 'broken symlink',
          });
          continue;
        }
        // Re-anchor in-workspace symlink strictly inside copyReal.
        const targetInCopy = path.join(copyReal, ...info.relativeTarget.split('/'));
        if (!isSameOrInside(copyReal, targetInCopy)) {
          blockedSymlinks.push({ path: rel, linkTarget: info.linkTarget, reason: 'escapes copy root' });
          continue;
        }
        copiedSymlinks.push({ path: rel, dstPath, targetInCopy, srcReal: realOrResolved(srcPath) });
      } else if (st.isDirectory()) {
        if (skipDirs.has(name)) continue;
        fs.mkdirSync(dstPath, { recursive: true });
        copyTree(srcPath, dstPath);
      } else if (st.isFile()) {
        if (shouldSkipConfigFile(name, srcPath)) {
          skippedSensitiveFiles.push({ path: rel, reason: 'credential configuration' });
          continue;
        }
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.copyFileSync(srcPath, dstPath);
        try { fs.chmodSync(dstPath, st.mode); } catch { /* Windows may ignore POSIX mode bits */ }
      }
    }
  }

  try {
    copyTree(rootReal, copyReal);
    for (const s of copiedSymlinks) {
      fs.mkdirSync(path.dirname(s.dstPath), { recursive: true });
      const relTarget = path.relative(path.dirname(s.dstPath), s.targetInCopy);
      let isDir = false;
      try { isDir = fs.statSync(s.srcReal).isDirectory(); } catch { isDir = false; }
      try {
        fs.symlinkSync(relTarget, s.dstPath, isDir ? 'junction' : 'file');
      } catch {
        // On Windows without symlink privileges, materialize a regular copy safely.
        if (fs.existsSync(s.targetInCopy) && fs.statSync(s.targetInCopy).isFile()) {
          fs.copyFileSync(s.targetInCopy, s.dstPath);
        } else {
          blockedSymlinks.push({ path: s.path, linkTarget: relTarget, reason: 'symlink creation unavailable' });
        }
      }
    }
  } catch (err) {
    try { safeCleanup(copyReal); } catch (cleanupErr) { err.cleanupError = cleanupErr.message; }
    throw err;
  }

  return { copyDir: copyReal, blockedSymlinks, skippedSensitiveFiles };
}

function safeCleanup(copyDir) {
  if (!copyDir) return false;
  const tmpBase = realOrResolved(os.tmpdir());
  const target = realOrResolved(copyDir);
  if (!isInside(tmpBase, target) || !path.basename(target).startsWith(COPY_PREFIX)) {
    throw new Error(`Refusing unsafe cleanup outside QA temp prefix: ${copyDir}`);
  }
  const markerPath = ownershipMarkerPath(target);
  if (!fs.existsSync(target)) {
    if (fs.existsSync(markerPath)) {
      const existing = verifyOwnershipMarker(target);
      if (existing.ok) fs.rmSync(markerPath, { force: true });
    }
    return true;
  }
  const ownership = verifyOwnershipMarker(target);
  if (!ownership.ok) {
    throw new Error(`Refusing unsafe cleanup for ${copyDir}: ${ownership.reason}`);
  }
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  if (fs.existsSync(target)) return false;
  try {
    fs.rmSync(markerPath, { force: true });
  } catch (err) {
    throw new Error(`Removed QA copy but failed to remove ownership marker: ${err.message}`);
  }
  return true;
}

function snapshotCopyFiles(copyDir) {
  return walkWorkspace(copyDir, { skipNodeModules: true });
}

function diffCopyArtifacts(initialEntries, finalEntries) {
  const artifacts = [];
  const all = new Set([...Object.keys(initialEntries), ...Object.keys(finalEntries)]);
  for (const rel of [...all].sort()) {
    const a = initialEntries[rel];
    const b = finalEntries[rel];
    if (!a && b) artifacts.push({ path: rel, action: 'created', type: b.type });
    else if (a && !b) artifacts.push({ path: rel, action: 'deleted', type: a.type });
    else if (a && b && a.type === 'file' && b.type === 'file' && a.sha256 !== b.sha256) {
      artifacts.push({ path: rel, action: 'modified', type: b.type });
    }
  }
  return artifacts;
}

function buildChildEnv(source = process.env, extraEnvNames = []) {
  const allowed = new Set(SAFE_ENV_ALLOWLIST);
  for (const name of extraEnvNames || []) {
    if (name) allowed.add(process.platform === 'win32' ? name.toUpperCase() : name);
  }
  const env = {};
  for (const [name, value] of Object.entries(source || {})) {
    if (value === undefined) continue;
    const key = process.platform === 'win32' ? name.toUpperCase() : name;
    if (allowed.has(key)) env[name] = value;
  }
  env.SHIP_FEATURE_QA_ISOLATED = '1';
  return env;
}

function sensitiveEnvValues(source = process.env, extraEnvNames = []) {
  const values = [];
  const extra = new Set(
    (extraEnvNames || []).filter(Boolean).map((name) => (process.platform === 'win32' ? name.toUpperCase() : name)),
  );
  for (const [name, value] of Object.entries(source || {})) {
    if (!value || value.length < 6) continue;
    const key = process.platform === 'win32' ? name.toUpperCase() : name;
    if (extra.has(key) || /(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE[_-]?KEY|AUTH)/i.test(name)) {
      values.push(value);
    }
  }
  return values;
}

function redactSensitive(text, secretValues) {
  let out = String(text || '');
  for (const value of secretValues) out = out.split(value).join('[REDACTED]');
  return out.replace(
    /(--?(?:password|passwd|token|secret|api[_-]?key|apikey|auth)[=\s]+)([^\s"']+)/gi,
    (match, prefix) => `${prefix}[REDACTED]`,
  );
}

function commandNeedsWindowsShell(command) {
  if (process.platform !== 'win32') return false;
  if (/\.(?:cmd|bat)$/i.test(command)) return true;
  if (path.extname(command)) return false;
  const found = spawnSync('where.exe', [command], { encoding: 'utf8', windowsHide: true });
  if (found.status !== 0) return false;
  return found.stdout.split(/\r?\n/).some((line) => /\.(?:cmd|bat)\s*$/i.test(line.trim()));
}

const WINDOWS_ARG_SAFE = /^[A-Za-z0-9_.\-\\/:@+~]+$/;

function countTrailingBackslashes(text) {
  let n = 0;
  while (n < text.length && text[text.length - 1 - n] === '\\') n += 1;
  return n;
}

// Encode one argument for cmd.exe so it round-trips through
// `cmd /d /s /V:OFF /c "<command line>"` (spawned with
// windowsVerbatimArguments) without metacharacter interpretation,
// %VAR% expansion, or quote/backslash corruption. Verified against the
// reproducible 62-case corpus in test/fixtures/windows-arg-corpus.json
// including batch (%*) invocation of a spaced .cmd file.
function encodeWindowsArg(value) {
  const text = String(value);
  if (text === '') return '""';
  if (WINDOWS_ARG_SAFE.test(text)) return text;
  let out = '';
  let inQuote = false;
  let pending = 0;
  const openQuote = () => {
    if (!inQuote) { out += '"'; inQuote = true; }
  };
  const closeQuote = (extra) => {
    if (!inQuote) { out += '\\'.repeat(extra); return; }
    const total = countTrailingBackslashes(out) + extra;
    out += '\\'.repeat(extra);
    out += '\\'.repeat(total);
    out += '"';
    inQuote = false;
  };
  for (const ch of text) {
    if (ch === '\\') { pending += 1; continue; }
    if (ch === '%') {
      closeQuote(pending); pending = 0;
      out += '^%';
      continue;
    }
    if (ch === '"') {
      if (pending > 0) {
        closeQuote(0);
        out += '\\'.repeat(pending * 2);
        out += '"';
        out += '""';
        inQuote = true;
        pending = 0;
        continue;
      }
      if (inQuote) { out += '""'; continue; }
      out += '"""';
      inQuote = true;
      continue;
    }
    openQuote();
    out += '\\'.repeat(pending); pending = 0;
    out += ch;
  }
  closeQuote(pending);
  return out;
}

// windowsVerbatimArguments makes libuv skip quoting of the executable path,
// so the cmd.exe we spawn must itself live at a space-free path. Fail closed
// rather than falling back to node's shell:true (DEP0190 on Node >= 24).
function resolveWindowsComspec() {
  const candidates = [
    process.env.ComSpec,
    process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'cmd.exe') : null,
    process.env.windir ? path.join(process.env.windir, 'System32', 'cmd.exe') : null,
    'C:\\Windows\\System32\\cmd.exe',
  ];
  for (const candidate of candidates) {
    if (!candidate || /\s/.test(candidate)) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch { /* keep looking */ }
  }
  throw new Error('No space-free cmd.exe found for hardened Windows command execution; refusing to fall back to shell:true');
}

function allocateLogFile(logDir) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const name = `qa-run-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.log`;
    const filePath = path.join(logDir, name);
    try {
      const fd = fs.openSync(filePath, 'wx', 0o600);
      fs.closeSync(fd);
      return filePath;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error(`Could not allocate a unique QA log file in ${logDir}`);
}

function runIsolated(workspaceDir, command, args = [], opts = {}) {
  return new Promise((resolve, reject) => {
    const startMs = Date.now();
    let before;
    let copyInfo;
    try {
      before = fingerprint(workspaceDir, {
        skipNodeModules: opts.skipNodeModules !== false,
        ignorePaths: opts.ignorePaths || [],
      });
      copyInfo = prepareCopy(workspaceDir, { skipNodeModules: Boolean(opts.skipNodeModulesCopy) });
    } catch (err) {
      reject(err);
      return;
    }

    const cleanupPreparedCopy = () => {
      let cleanedUp = false;
      let cleanupError = null;
      try {
        cleanedUp = safeCleanup(copyInfo.copyDir);
      } catch (err) {
        cleanupError = err.message;
      }
      return { cleanedUp, cleanupError };
    };

    let initialCopy;
    let logFile;
    try {
      initialCopy = snapshotCopyFiles(copyInfo.copyDir);
      const logDir = opts.logDir
        ? path.resolve(opts.logDir)
        : fs.mkdtempSync(path.join(realOrResolved(os.tmpdir()), LOG_PREFIX));
      fs.mkdirSync(logDir, { recursive: true });
      try { fs.chmodSync(logDir, 0o700); } catch { /* Windows ignores POSIX mode bits */ }
      logFile = allocateLogFile(logDir);
    } catch (err) {
      const cleanup = cleanupPreparedCopy();
      reject(Object.assign(err, {
        cleanedUp: cleanup.cleanedUp,
        ...(cleanup.cleanupError ? { cleanupError: cleanup.cleanupError } : {}),
      }));
      return;
    }

    const usesProcessGroup = process.platform !== 'win32';
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let interrupted = false;
    let finished = false;
    let child;

    try {
      const windowsShell = process.platform === 'win32'
        && (commandNeedsWindowsShell(command) || opts.shell === true);
      if (windowsShell) {
        // Hardened cmd.exe path: explicit ComSpec, /d (no AutoRun),
        // /V:OFF (no delayed expansion), verbatim arguments, shell:false.
        // This replaces shell:true, which triggers DEP0190 on Node >= 24 and
        // re-parses the joined command line (argument-boundary injection).
        const commandLine = [command, ...args].map(encodeWindowsArg).join(' ');
        child = spawn(resolveWindowsComspec(), ['/d', '/s', '/V:OFF', '/c', `"${commandLine}"`], {
          cwd: copyInfo.copyDir,
          windowsVerbatimArguments: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: buildChildEnv(process.env, opts.extraEnvNames),
          detached: usesProcessGroup,
        });
      } else {
        child = spawn(command, args, {
          cwd: copyInfo.copyDir,
          shell: process.platform === 'win32' ? false : Boolean(opts.shell),
          stdio: ['ignore', 'pipe', 'pipe'],
          env: buildChildEnv(process.env, opts.extraEnvNames),
          detached: usesProcessGroup,
        });
      }
    } catch (err) {
      const cleanup = cleanupPreparedCopy();
      reject(Object.assign(err, {
        cleanedUp: cleanup.cleanedUp,
        ...(cleanup.cleanupError ? { cleanupError: cleanup.cleanupError } : {}),
      }));
      return;
    }

    let timer = null;
    let killTimer = null;

    const killTree = (sig = 'SIGTERM') => {
      if (!child || !child.pid) return;
      if (process.platform === 'win32') {
        // Kill the tree while the parent PID is still alive; killing the direct child
        // first can orphan descendants before taskkill can walk the tree.
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        try { child.kill(sig); } catch { /* already exited */ }
        return;
      }
      if (usesProcessGroup) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch { /* group may already be gone; fall back to direct child */ }
      }
      try { child.kill(sig); } catch { /* already exited */ }
    };

    const requestStop = (sig) => {
      killTree(sig);
      if (!killTimer) {
        killTimer = setTimeout(() => {
          killTimer = null;
          if (!finished) killTree('SIGKILL');
        }, 2000);
        killTimer.unref();
      }
    };

    const onSignal = (sig) => {
      interrupted = true;
      requestStop(sig);
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        requestStop('SIGTERM');
      }, opts.timeoutMs);
    }

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    const finalize = (exitCode, signal, spawnError) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);

      try {
        // Reap any lingering children in the QA process group before removing the copy.
        if (usesProcessGroup) killTree('SIGKILL');
        else if (timedOut || interrupted || signal || spawnError || child.exitCode === null) killTree('SIGKILL');

        const durationMs = Date.now() - startMs;
        let generatedArtifacts = [];
        let artifactSnapshotError = null;
        try {
          if (fs.existsSync(copyInfo.copyDir)) {
            generatedArtifacts = diffCopyArtifacts(initialCopy, snapshotCopyFiles(copyInfo.copyDir));
          }
        } catch (err) {
          artifactSnapshotError = err.message;
        }

        let diff = { ok: false, changes: [] };
        let fingerprintError = null;
        try {
          const after = fingerprint(workspaceDir, {
            skipNodeModules: opts.skipNodeModules !== false,
            ignorePaths: opts.ignorePaths || [],
          });
          diff = compareFingerprints(before, after);
        } catch (err) {
          fingerprintError = err.message;
          diff = { ok: false, changes: [{ kind: 'fingerprint_error', detail: err.message }] };
        }

        const { cleanedUp, cleanupError } = cleanupPreparedCopy();

        const secretValues = sensitiveEnvValues(process.env, opts.extraEnvNames);
        const safeStdout = redactSensitive(stdout, secretValues);
        const safeStderr = redactSensitive(stderr, secretValues);
        const safeCommand = redactSensitive([command, ...args].join(' ').trim(), secretValues);

        const logContent = [
          `# ship-feature QA isolated execution log`,
          `workspace: ${before.workspaceRoot}`,
          `copyDir: ${copyInfo.copyDir}`,
          `command: ${safeCommand}`,
          `exitCode: ${exitCode}`,
          `signal: ${signal || 'none'}`,
          `timedOut: ${timedOut}`,
          `interrupted: ${interrupted}`,
          `durationMs: ${durationMs}`,
          `fingerprintMatch: ${diff.ok}`,
          `cleanedUp: ${cleanedUp}`,
          artifactSnapshotError ? `artifactSnapshotError: ${artifactSnapshotError}` : '',
          fingerprintError ? `fingerprintError: ${fingerprintError}` : '',
          cleanupError ? `cleanupError: ${cleanupError}` : '',
          `envPolicy: allowlist (${SAFE_ENV_ALLOWLIST.size} names${opts.extraEnvNames && opts.extraEnvNames.length ? ` + ${opts.extraEnvNames.length} explicit` : ''})`,
          `--- STDOUT ---`,
          safeStdout,
          `--- STDERR ---`,
          safeStderr,
          spawnError ? `--- ERROR ---\n${redactSensitive(spawnError.message, secretValues)}\n` : '',
        ].filter((line) => line !== '').join('\n');

        let logWriteError = null;
        try {
          fs.writeFileSync(logFile, logContent, 'utf8');
        } catch (err) {
          logWriteError = err.message;
        }

        let status;
        if (!diff.ok || fingerprintError || !cleanedUp || cleanupError || artifactSnapshotError || spawnError || logWriteError) {
          status = 'BLOCKED';
        } else if (timedOut || interrupted || signal) {
          status = 'INTERRUPTED';
        } else if (exitCode === 0) {
          status = 'PASS';
        } else {
          status = 'FAIL';
        }

        resolve({
          status,
          exitCode,
          signal: signal || null,
          timedOut,
          interrupted,
          durationMs,
          stdout: safeStdout,
          stderr: safeStderr,
          logFile,
          generatedArtifacts,
          ...(artifactSnapshotError ? { artifactSnapshotError } : {}),
          ...(fingerprintError ? { fingerprintError } : {}),
          ...(cleanupError ? { cleanupError } : {}),
          ...(logWriteError ? { logWriteError } : {}),
          isolation: {
            isolationModel: 'disposable_workspace_isolation',
            copyDir: copyInfo.copyDir,
            cleanedUp,
            blockedSymlinks: copyInfo.blockedSymlinks,
            skippedSensitiveFiles: copyInfo.skippedSensitiveFiles,
            envPolicy: 'allowlist',
            envNames: Object.keys(buildChildEnv(process.env, opts.extraEnvNames)),
            fingerprintMatch: diff.ok,
            workspaceChanges: diff.changes,
            enforcedBoundaries: {
              filesystemWorkspaceCopy: true,
              credentialExclusion: true,
              envAllowlist: true,
              symlinkEscapeBlocking: true,
              processGroupTreeCleanup: true,
              osFilesystemSandbox: false,
              networkIsolation: false,
            },
            limitationNote: 'Disposable workspace isolation (copy without .git or credential files, 0o700 temp directories where supported, secret-free environment allowlist, symlink-escape blocking, process-tree timeout cleanup, and before/after fingerprint verification). Not an OS-level filesystem or network sandbox; do not run QA automatically on untrusted repositories without an external sandbox.',
          },
        });
      } catch (err) {
        const cleanup = cleanupPreparedCopy();
        reject(Object.assign(err, {
          cleanedUp: cleanup.cleanedUp,
          ...(cleanup.cleanupError ? { cleanupError: cleanup.cleanupError } : {}),
        }));
      }
    };

    child.on('error', (err) => finalize(null, null, err));
    child.on('close', (code, sig) => finalize(code, sig, null));
  });
}

// The file must sit outside the workspace, or writing it would itself be drift. It is
// create-only: an earlier fingerprint (the "before" one) is never replaced while verify
// still needs it, and unrelated JSON is never touched.
function writeFingerprintFile({ out, outDir }, workspaceDir, result) {
  const target = path.resolve(out || outDir);
  if (safeOut.isSameOrInside(safeOut.realOrResolved(workspaceDir), safeOut.nearestExisting(target))) {
    return { ok: false, error: `--out must be outside the workspace: ${target}` };
  }
  const text = `${JSON.stringify(result, null, 2)}\n`;
  return out
    ? safeOut.createFile(target, text)
    : safeOut.createUniqueFile(target, 'fingerprint', 'workspace', '.json', text);
}

function parseCli(argv) {
  const [cmd, ...rest] = argv;
  return { cmd, rest };
}

async function main(argv) {
  const { cmd, rest } = parseCli(argv);
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log([
      'Usage: node qa-isolate.js <command> [args]',
      '  fingerprint <workspaceDir> [--temp | --out <file> | --out-dir <dir>]  Print JSON workspace fingerprint (ignores orchestrator docs files);',
      '                                             --out creates a new file (never replaces one), --out-dir a uniquely named one, --temp one in a new private temp folder,',
      '                                             all outside the workspace, and print a one-line receipt',
      '  verify <before.json> <after.json>          Compare two fingerprints (exit 1 on drift)',
      '  prepare <workspaceDir>                     Create disposable copy and print JSON info',
      '  cleanup <copyDir>                          Safely remove a disposable QA copy',
      '  run <workspaceDir> [--timeout <ms>] [--log-dir <dir>] [--env NAME]... [--compact] -- <cmd> [args...]',
    ].join('\n'));
    return 0;
  }

  if (cmd === 'fingerprint') {
    const temp = rest[1] === '--temp';
    const [workspaceDir, flag, outValue, ...extra] = temp ? [rest[0], '--out-dir', path.join(os.tmpdir(), `ship-feature-fp-${crypto.randomUUID()}`), ...rest.slice(2)] : rest;
    if (!workspaceDir) { console.error('Usage: fingerprint <workspaceDir> [--temp | --out <file> | --out-dir <dir>]'); return 1; }
    if (flag !== undefined && flag !== '--out' && flag !== '--out-dir') { console.error(`Unknown option for fingerprint: ${flag}`); return 1; }
    if (flag !== undefined && (!outValue || outValue.startsWith('--'))) { console.error(`Missing value for ${flag}`); return 1; }
    if (extra.length > 0) { console.error(`Unexpected extra argument for fingerprint: ${extra[0]}`); return 1; }
    const result = fingerprint(workspaceDir);
    if (!outValue) {
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    const written = writeFingerprintFile(flag === '--out' ? { out: outValue } : { outDir: outValue }, workspaceDir, result);
    if (!written.ok) { console.error(written.error); return 1; }
    // bytes and sha256 describe the file as written and read back.
    console.log(JSON.stringify({ ok: true, out: written.file, fileCount: result.fileCount, bytes: written.bytes, sha256: written.sha256 }));
    return 0;
  }
  if (cmd === 'verify') {
    const [bPath, aPath] = rest;
    if (!bPath || !aPath) { console.error('Usage: verify <before.json> <after.json>'); return 1; }
    if (!fs.existsSync(bPath) || !fs.existsSync(aPath)) {
      console.error(`Fingerprint file not found: ${!fs.existsSync(bPath) ? bPath : aPath}`);
      return 1;
    }
    const diff = compareFingerprints(
      JSON.parse(fs.readFileSync(bPath, 'utf8')),
      JSON.parse(fs.readFileSync(aPath, 'utf8')),
    );
    console.log(JSON.stringify(diff, null, 2));
    return diff.ok ? 0 : 1;
  }
  if (cmd === 'prepare') {
    if (!rest[0]) { console.error('Usage: prepare <workspaceDir>'); return 1; }
    console.log(JSON.stringify(prepareCopy(rest[0]), null, 2));
    return 0;
  }
  if (cmd === 'cleanup') {
    if (!rest[0]) { console.error('Usage: cleanup <copyDir>'); return 1; }
    const ok = safeCleanup(rest[0]);
    console.log(JSON.stringify({ cleanedUp: ok }));
    return ok ? 0 : 1;
  }
  if (cmd === 'run') {
    const sep = rest.indexOf('--');
    if (sep === -1 || sep === rest.length - 1) {
      console.error('Usage: run <workspaceDir> [--timeout <ms>] [--log-dir <dir>] -- <cmd> [args...]');
      return 1;
    }
    const optsArgs = rest.slice(0, sep);
    const [runCmd, ...runArgs] = rest.slice(sep + 1);
    let workspaceDir = null;
    let timeoutMs = 0;
    let logDir = null;
    let compact = false;
    const extraEnvNames = [];
    for (let i = 0; i < optsArgs.length; i += 1) {
      const tok = optsArgs[i];
      if (tok === '--timeout') {
        if (i + 1 >= optsArgs.length) { console.error('Missing value for --timeout'); return 1; }
        const val = Number(optsArgs[++i]);
        if (!Number.isFinite(val) || val < 0) { console.error(`Invalid --timeout value: ${optsArgs[i]}`); return 1; }
        timeoutMs = val;
      } else if (tok === '--log-dir') {
        if (i + 1 >= optsArgs.length || optsArgs[i + 1].startsWith('--')) { console.error('Missing value for --log-dir'); return 1; }
        logDir = optsArgs[++i];
      } else if (tok === '--env') {
        if (i + 1 >= optsArgs.length || optsArgs[i + 1].startsWith('--')) { console.error('Missing value for --env'); return 1; }
        extraEnvNames.push(optsArgs[++i]);
      } else if (tok === '--compact') {
        compact = true;
      } else if (tok.startsWith('-')) {
        console.error(`Unknown option for run: ${tok}`);
        return 1;
      } else if (workspaceDir === null) {
        workspaceDir = tok;
      } else {
        console.error(`Unexpected extra positional argument for run: ${tok}`);
        return 1;
      }
    }
    if (!workspaceDir) {
      console.error('Missing required <workspaceDir> argument for run. Usage: run <workspaceDir> [--timeout <ms>] [--log-dir <dir>] [--env NAME]... [--compact] -- <cmd> [args...]');
      return 1;
    }
    const resolvedWorkspace = workspaceDir;
    if (!fs.existsSync(resolvedWorkspace) || !fs.statSync(resolvedWorkspace).isDirectory()) {
      console.error(`Workspace directory does not exist: ${resolvedWorkspace}`);
      return 1;
    }
    const result = await runIsolated(resolvedWorkspace, runCmd, runArgs, { timeoutMs, logDir, extraEnvNames });
    if (compact && result.status === 'PASS') {
      console.log(JSON.stringify({
        status: result.status,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        logFile: result.logFile,
        generatedArtifactsCount: result.generatedArtifacts.length,
        fingerprintMatch: result.isolation.fingerprintMatch,
        cleanedUp: result.isolation.cleanedUp,
      }));
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
    return result.status === 'PASS' ? 0 : 1;
  }

  console.error(`Unknown command: ${cmd}`);
  return 1;
}

module.exports = {
  COPY_PREFIX,
  ORCHESTRATOR_DOCS_FILES,
  shouldSkipSensitiveEntry,
  shouldSkipConfigFile,
  fingerprint,
  compareFingerprints,
  prepareCopy,
  safeCleanup,
  runIsolated,
  encodeWindowsArg,
  resolveWindowsComspec,
  commandNeedsWindowsShell,
};

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => { console.error(err.message); process.exit(1); },
  );
}
