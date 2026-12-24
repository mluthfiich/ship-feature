// `workflow-check.js snapshot`: writes docs/review-snapshot.md for the Phase 3 reviewers straight from git, so the diff
// is exact and never passes through the orchestrator. Anything left out is named with a reason. Zero dependencies (Node >= 18).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const wf = require('./workflow-check.js');
const { shouldSkipSensitiveEntry, shouldSkipConfigFile, ORCHESTRATOR_DOCS_FILES } = require('./qa-isolate.js');
const { StateError, readEvidenceRows, workflowDocPath, writeWorkflowDoc } = require('./workflow-state.js');

const USAGE = 'Usage: node workflow-check.js snapshot <workspaceDir> [--note "<text>" ...] [--notes <file>|-]';
const NAME = 'review-snapshot.md';
const MAX_FILE_CHARS = 100000; // per file; reviewers read a larger one by path

function git(cwd, args, { input, allowFail = false } = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.error) throw new StateError('GIT_FAILED', `git could not run: ${r.error.message}`);
  if (r.status !== 0) {
    if (allowFail) return null;
    throw new StateError('GIT_FAILED', `git ${args[0]} failed (exit ${r.status}): ${(r.stderr || '').trim()}`);
  }
  return r.stdout;
}

const splitNul = (out) => out.split('\0').filter(Boolean);

function isSensitive(rel, abs) {
  if (rel.split('/').some((part) => shouldSkipSensitiveEntry(part))) return true;
  const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
  const name = path.posix.basename(rel);
  // A deleted registry config cannot be inspected any more, so its old content is treated as sensitive.
  return stat && stat.isFile() ? shouldSkipConfigFile(name, abs) : /^\.(?:npmrc|yarnrc(?:\.yml)?)$/.test(name);
}

function fenced(text, lang = '') {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${text.replace(/\n$/, '')}\n${fence}`;
}

function readNewFile(abs) {
  const stat = fs.lstatSync(abs);
  if (stat.isSymbolicLink()) return { reason: `symbolic link to ${fs.readlinkSync(abs)}` };
  if (!stat.isFile()) return { reason: 'not a regular file' };
  if (stat.size > MAX_FILE_CHARS) return { reason: `too large (${stat.size} bytes); read it by path` };
  const data = fs.readFileSync(abs);
  if (data.includes(0)) return { reason: `binary (${data.length} bytes)` };
  return { text: data.toString('utf8') };
}

function buildSnapshot(workspaceDir, { notes = '' } = {}) {
  const top = git(workspaceDir, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (top === null) throw new StateError('NOT_A_GIT_REPOSITORY', `${workspaceDir} is not inside a git repository; write docs/${NAME} by hand.`);
  const root = top.replace(/\r?\n$/, '');
  const prefix = git(workspaceDir, ['rev-parse', '--show-prefix']).trim();
  const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowFail: true });
  const base = (head || git(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })).trim(); // no commit yet: the empty tree
  const own = new Set([...ORCHESTRATOR_DOCS_FILES].map((f) => prefix + f));

  const omitted = [];
  const tracked = splitNul(git(root, ['diff', '--name-only', '--no-renames', '-z', base, '--'])).filter((f) => !own.has(f));
  const hidden = tracked.filter((f) => isSensitive(f, path.join(root, f)));
  for (const f of hidden) omitted.push({ path: f, reason: 'sensitive file, content withheld (tracked and changed)' });
  const exclude = [...own, ...hidden].map((f) => `:(top,exclude,literal)${f}`);
  const diff = git(root, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--src-prefix=a/', '--dst-prefix=b/', base, '--', ':/', ...exclude]);
  const stat = git(root, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--stat=200', base, '--', ':/', ...exclude]);
  // Every line of file content starts with ' ', '+', '-' or '\', so a header at column 0 is always git's own.
  const blocks = diff.split(/^(?=diff --git )/m).filter(Boolean).map((block) => {
    if (block.length <= MAX_FILE_CHARS && !/^Binary files /m.test(block)) return block;
    const header = block.split('\n', 1)[0];
    // git quotes unusual names; then the whole header stands in for the path.
    const file = (/^\+\+\+ b\/(.+?)\t?$/m.exec(block) || /^--- a\/(.+?)\t?$/m.exec(block) || /^diff --git a\/.* b\/(.+)$/.exec(header) || [null, header])[1];
    const reason = block.length > MAX_FILE_CHARS ? `diff too large (${block.length} characters); read the file by path` : 'binary file changed';
    omitted.push({ path: file, reason });
    return `${header}\n[diff omitted: ${reason}]\n`;
  });

  const untracked = splitNul(git(root, ['ls-files', '--others', '--exclude-standard', '-z'])).filter((f) => !own.has(f)).sort();
  const newFiles = [];
  for (const f of untracked) {
    const abs = path.join(root, f);
    const read = isSensitive(f, abs) ? { reason: 'sensitive file, content withheld (new)' } : readNewFile(abs);
    if (read.reason) omitted.push({ path: f, reason: read.reason });
    else newFiles.push({ path: f, text: read.text });
  }
  if (tracked.length + untracked.length === 0) {
    throw new StateError('NOTHING_TO_REVIEW', 'No change against HEAD. If a worker committed its work, that is a boundary violation to resolve first.');
  }

  const contract = workflowDocPath(workspaceDir, 'task-contract.md');
  const contractText = contract.exists ? fs.readFileSync(contract.file, 'utf8') : null;
  const evidence = contractText === null ? [] : readEvidenceRows(contractText);
  const cleanNotes = notes.trim();
  const warnings = evidence.length === 0 && !cleanNotes
    ? ['No evidence: the state has no Evidence rows and no --notes were given, so the reviewers cannot see which commands ran.'] : [];

  const text = [
    '# Review snapshot',
    [
      contractText === null ? 'Contract revision: none (no docs/task-contract.md)' : `Contract revision: ${wf.computeContractRevision(contractText)}`,
      `Base: ${head ? `HEAD ${base.slice(0, 12)}` : 'empty tree (no commit yet)'}`,
      'Generated from git by workflow-check.js snapshot. Paths are relative to the repository root.',
    ].join('\n'),
    `## Changed files\n\n${stat.trim() ? fenced(stat) : 'No tracked file changed.'}${newFiles.length ? `\n\nNew files: ${newFiles.map((f) => f.path).join(', ')}` : ''}`,
    ...(omitted.length ? [`## Not shown\n\n${omitted.map((o) => `- ${o.path}: ${o.reason}`).join('\n')}`] : []),
    `## Commands and results\n\n${evidence.length ? evidence.map((e) => `- ${e}`).join('\n') : 'No Evidence rows recorded.'}`,
    ...(cleanNotes ? [`## Notes from the orchestrator\n\n${cleanNotes}`] : []),
    ...(blocks.length ? [`## Diff\n\n${fenced(blocks.join(''), 'diff')}`] : []),
    ...(newFiles.length ? [`## New files\n\n${newFiles.map((f) => `### ${f.path}\n\n${fenced(f.text)}`).join('\n\n')}`] : []),
  ].join('\n\n');
  return { text: `${text}\n`, changedFiles: tracked.length, newFiles: untracked.length, omitted, evidenceRows: evidence.length, warnings };
}

function main(args) {
  try {
    let workspaceDir = null;
    const notes = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '--compact') continue; // the receipt is always compact
      if (args[i] === '--notes' && i + 1 < args.length && (args[i + 1] === '-' || !args[i + 1].startsWith('-'))) {
        i += 1;
        notes.push(fs.readFileSync(args[i] === '-' ? 0 : args[i], 'utf8').trim());
      } else if (args[i] === '--note' && i + 1 < args.length && !args[i + 1].startsWith('-')) {
        i += 1;
        notes.push(args[i]);
      } else if (args[i].startsWith('-') || workspaceDir !== null) {
        throw new StateError('USAGE', `Unexpected or incomplete argument "${args[i]}". ${USAGE}`);
      } else workspaceDir = args[i];
    }
    const dir = path.resolve(workspaceDir || '.');
    const { text, ...receipt } = buildSnapshot(dir, { notes: notes.join('\n\n') });
    writeWorkflowDoc(dir, NAME, text);
    console.log(JSON.stringify({
      ok: true, out: `docs/${NAME}`, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex'), ...receipt,
    }));
    return 0;
  } catch (err) {
    console.log(JSON.stringify({ ok: false, errorCode: err.errorCode || 'SNAPSHOT_FAILED', error: err.message }));
    return 1;
  }
}

module.exports = { USAGE, buildSnapshot, main };
