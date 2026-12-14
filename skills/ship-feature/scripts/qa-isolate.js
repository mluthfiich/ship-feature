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

const COPY_PREFIX = 'ship-feature-qa-';
const LOG_PREFIX = 'ship-feature-qa-logs-';
const DEFAULT_SKIP_DIRS = new Set(['.git']);
// The orchestrator writes the contract, specs, review snapshots and QA evidence
// under docs/ while QA runs. Fingerprints cover product files, so docs/ is
// excluded; otherwise every QA run would report its own bookkeeping as drift.
const ORCHESTRATOR_DOCS_DIR = 'docs';

function isOrchestratorDocsPath(rel) {
  return rel === ORCHESTRATOR_DOCS_DIR || rel.startsWith(`${ORCHESTRATOR_DOCS_DIR}/`);
}

function stripOrchestratorDocsStatus(status) {
  if (!status) return status;
  return status
    .split('\n')
    .filter((line) => {
      if (!line.trim()) return false;
      const arrow = line.lastIndexOf(' -> ');
      const raw = arrow === -1 ? line.slice(3) : line.slice(arrow + 4);
      return !isOrchestratorDocsPath(toPosix(raw.replace(/^"|"$/g, '')));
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
    ignorePaths: [ORCHESTRATOR_DOCS_DIR, ...(opts.ignorePaths || [])],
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
  const blockedSymlinks = [];
  const copiedSymlinks = [];
  const skipDirs = new Set(DEFAULT_SKIP_DIRS);
  if (opts.skipNodeModules) skipDirs.add('node_modules');

  function copyTree(srcDir, dstDir) {
    for (const name of fs.readdirSync(srcDir).sort()) {
      const srcPath = path.join(srcDir, name);
      const dstPath = path.join(dstDir, name);
      const rel = toPosix(path.relative(rootReal, srcPath));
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
    safeCleanup(copyReal);
    throw err;
  }

  return { copyDir: copyReal, blockedSymlinks };
}

function safeCleanup(copyDir) {
  if (!copyDir) return false;
  const tmpBase = realOrResolved(os.tmpdir());
  const target = realOrResolved(copyDir);
  if (!isInside(tmpBase, target) || !path.basename(target).startsWith(COPY_PREFIX)) {
    throw new Error(`Refusing unsafe cleanup outside QA temp prefix: ${copyDir}`);
  }
  if (!fs.existsSync(target)) return true;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  return !fs.existsSync(target);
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

    const initialCopy = snapshotCopyFiles(copyInfo.copyDir);
    const logDir = opts.logDir
      ? path.resolve(opts.logDir)
      : fs.mkdtempSync(path.join(realOrResolved(os.tmpdir()), LOG_PREFIX));
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, `qa-run-${Date.now()}.log`);

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let interrupted = false;
    let finished = false;
    let child;

    try {
      child = spawn(command, args, {
        cwd: copyInfo.copyDir,
        shell: Boolean(opts.shell),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, SHIP_FEATURE_QA_ISOLATED: '1' },
      });
    } catch (err) {
      const cleanedUp = safeCleanup(copyInfo.copyDir);
      reject(Object.assign(err, { cleanedUp }));
      return;
    }

    let timer = null;
    const killChild = (sig = 'SIGTERM') => {
      try { child.kill(sig); } catch { /* already exited */ }
      setTimeout(() => {
        try { if (child.exitCode === null) child.kill('SIGKILL'); } catch { /* exited */ }
      }, 2000).unref();
    };

    const onSignal = (sig) => {
      interrupted = true;
      killChild(sig);
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killChild('SIGTERM');
      }, opts.timeoutMs);
      timer.unref();
    }

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    const finalize = (exitCode, signal, spawnError) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);

      const durationMs = Date.now() - startMs;
      let generatedArtifacts = [];
      let cleanedUp = false;
      try {
        if (fs.existsSync(copyInfo.copyDir)) {
          generatedArtifacts = diffCopyArtifacts(initialCopy, snapshotCopyFiles(copyInfo.copyDir));
        }
      } finally {
        cleanedUp = safeCleanup(copyInfo.copyDir);
      }

      const after = fingerprint(workspaceDir, {
        skipNodeModules: opts.skipNodeModules !== false,
        ignorePaths: opts.ignorePaths || [],
      });
      const diff = compareFingerprints(before, after);

      const logContent = [
        `# ship-feature QA isolated execution log`,
        `workspace: ${before.workspaceRoot}`,
        `copyDir: ${copyInfo.copyDir}`,
        `command: ${command} ${args.join(' ')}`.trim(),
        `exitCode: ${exitCode}`,
        `signal: ${signal || 'none'}`,
        `timedOut: ${timedOut}`,
        `interrupted: ${interrupted}`,
        `durationMs: ${durationMs}`,
        `fingerprintMatch: ${diff.ok}`,
        `cleanedUp: ${cleanedUp}`,
        `--- STDOUT ---`,
        stdout,
        `--- STDERR ---`,
        stderr,
        spawnError ? `--- ERROR ---\n${spawnError.message}\n` : '',
      ].join('\n');
      fs.writeFileSync(logFile, logContent, 'utf8');

      let status;
      if (!diff.ok) status = 'BLOCKED';
      else if (spawnError) status = 'BLOCKED';
      else if (timedOut || interrupted || signal) status = 'INTERRUPTED';
      else if (exitCode === 0) status = 'PASS';
      else status = 'FAIL';

      resolve({
        status,
        exitCode,
        signal: signal || null,
        timedOut,
        interrupted,
        durationMs,
        stdout,
        stderr,
        logFile,
        generatedArtifacts,
        isolation: {
          copyDir: copyInfo.copyDir,
          cleanedUp,
          blockedSymlinks: copyInfo.blockedSymlinks,
          fingerprintMatch: diff.ok,
          workspaceChanges: diff.changes,
          limitationNote: 'Disposable copy + symlink-escape blocking + before/after fingerprint verification. Not a kernel/OS sandbox unless combined with OS sandboxing (e.g. Antigravity commandExecutionPolicy: sandbox).',
        },
      });
    };

    child.on('error', (err) => finalize(null, null, err));
    child.on('close', (code, sig) => finalize(code, sig, null));
  });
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
      '  fingerprint <workspaceDir>                 Print JSON workspace fingerprint (excludes docs/)',
      '  verify <before.json> <after.json>          Compare two fingerprints (exit 1 on drift)',
      '  prepare <workspaceDir>                     Create disposable copy and print JSON info',
      '  cleanup <copyDir>                          Safely remove a disposable QA copy',
      '  run <workspaceDir> [--timeout <ms>] [--log-dir <dir>] -- <cmd> [args...]',
    ].join('\n'));
    return 0;
  }

  if (cmd === 'fingerprint') {
    const dir = rest[0] || process.cwd();
    console.log(JSON.stringify(fingerprint(dir), null, 2));
    return 0;
  }
  if (cmd === 'verify') {
    const [bPath, aPath] = rest;
    if (!bPath || !aPath) { console.error('Usage: verify <before.json> <after.json>'); return 1; }
    const diff = compareFingerprints(
      JSON.parse(fs.readFileSync(bPath, 'utf8')),
      JSON.parse(fs.readFileSync(aPath, 'utf8')),
    );
    console.log(JSON.stringify(diff, null, 2));
    return diff.ok ? 0 : 1;
  }
  if (cmd === 'prepare') {
    const dir = rest[0] || process.cwd();
    console.log(JSON.stringify(prepareCopy(dir), null, 2));
    return 0;
  }
  if (cmd === 'cleanup') {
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
    const workspaceDir = optsArgs[0] && !optsArgs[0].startsWith('--') ? optsArgs[0] : process.cwd();
    let timeoutMs = 0;
    let logDir = null;
    for (let i = 0; i < optsArgs.length; i += 1) {
      if (optsArgs[i] === '--timeout' && optsArgs[i + 1]) { timeoutMs = Number(optsArgs[++i]); }
      else if (optsArgs[i] === '--log-dir' && optsArgs[i + 1]) { logDir = optsArgs[++i]; }
    }
    const result = await runIsolated(workspaceDir, runCmd, runArgs, { timeoutMs, logDir });
    console.log(JSON.stringify(result, null, 2));
    return result.status === 'PASS' ? 0 : 1;
  }

  console.error(`Unknown command: ${cmd}`);
  return 1;
}

module.exports = {
  COPY_PREFIX,
  fingerprint,
  compareFingerprints,
  prepareCopy,
  safeCleanup,
  runIsolated,
};

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => { console.error(err.message); process.exit(1); },
  );
}
