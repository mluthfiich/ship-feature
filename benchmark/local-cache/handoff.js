#!/usr/bin/env node
// Context handoff efficiency, measured locally: how many bytes cross the orchestrator's output
// channel when a pack or a QA fingerprint is handed over inline (stdout) versus through a file
// (`--out-dir`, which prints a one-line receipt). Bytes and milliseconds only. This is an
// output-channel measurement, not a token measurement: no model is called, no tokens are counted.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bench = require('./run.js');

const SCRIPTS = path.join(bench.REPO_ROOT, 'skills', 'ship-feature', 'scripts');
const CONTEXT_PACK = path.join(SCRIPTS, 'context-pack.js');
const QA_ISOLATE = path.join(SCRIPTS, 'qa-isolate.js');
const LABELS = {
  tokenSavings: 'Token savings: NOT MEASURED',
  modelCostSavings: 'Model cost savings: NOT MEASURED',
  agentOrchestrationLatency: 'Agent orchestration latency: NOT AVAILABLE FROM RUNTIME',
};
const WAVE_AGENTS = 3;

function runNode(script, args, cwd) {
  const timed = bench.timeCall(() => bench.cliRun(script, args, cwd));
  if (timed.result.status !== 0 || timed.result.error) throw new Error(`${path.basename(script)} ${args[0]} failed: ${timed.result.error || timed.result.stderr}`);
  return { ...timed.result, ms: bench.round3(timed.ms), stdoutBytes: Buffer.byteLength(timed.result.stdout, 'utf8') };
}

function measure() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-handoff-'));
  try {
    const rows = [];
    const fingerprints = [];
    for (const fixtureName of bench.FIXTURE_NAMES) {
      const fixture = bench.FIXTURES[fixtureName];
      const workspace = path.join(root, fixtureName, 'workspace');
      bench.copyTree(fixture.workspaceAbs, workspace);
      const project = path.join(root, fixtureName, 'project');
      fs.mkdirSync(path.join(project, 'docs'), { recursive: true });
      const contractText = fs.readFileSync(fixture.contractAbs, 'utf8');
      fs.writeFileSync(path.join(project, 'docs', 'task-contract.md'), contractText, 'utf8');
      const packDir = path.join(root, fixtureName, 'packs');
      // Task ids differ per fixture, so the small fixture uses role packs without a task filter.
      const specs = fixtureName === 'small'
        ? bench.ROLE_SCENARIOS.map((s) => ({ ...s, tasks: [], focus: s.role === 'reviewer' ? ['AC-1'] : [] }))
        : bench.ROLE_SCENARIOS;
      for (const spec of specs) {
        const input = bench.makeScenarioInput(fixtureName, spec, contractText, workspace);
        const base = bench.toCliArgs(input, '').filter((arg) => arg !== '--json');
        const inline = runNode(CONTEXT_PACK, base, project);
        const viaFile = runNode(CONTEXT_PACK, [...base, '--out-dir', packDir], project);
        const receipt = JSON.parse(viaFile.stdout);
        const fileText = fs.readFileSync(receipt.out, 'utf8');
        rows.push({
          fixture: fixtureName,
          role: spec.name,
          markdownBytes: Buffer.byteLength(inline.stdout, 'utf8'),
          inlineStdoutBytes: inline.stdoutBytes,
          receiptStdoutBytes: viaFile.stdoutBytes,
          fileBytes: fs.statSync(receipt.out).size,
          receiptMatchesFile: receipt.bytes === fs.statSync(receipt.out).size
            && receipt.markdownDigest === `sha256:${bench.sha256Hex(fileText)}` && fileText === inline.stdout,
          generationMsInline: inline.ms,
          generationMsToFile: viaFile.ms,
          outputChannelBytesSaved: inline.stdoutBytes - viaFile.stdoutBytes,
          outputChannelReductionPercent: bench.round3(((inline.stdoutBytes - viaFile.stdoutBytes) / inline.stdoutBytes) * 100),
        });
      }
      const fpDir = path.join(root, fixtureName, 'fingerprints');
      const fpInline = runNode(QA_ISOLATE, ['fingerprint', workspace], project);
      const fpFile = runNode(QA_ISOLATE, ['fingerprint', workspace, '--out-dir', fpDir], project);
      const fpReceipt = JSON.parse(fpFile.stdout);
      fingerprints.push({
        fixture: fixtureName,
        inlineStdoutBytes: fpInline.stdoutBytes,
        receiptStdoutBytes: fpFile.stdoutBytes,
        fileBytes: fs.statSync(fpReceipt.out).size,
        receiptMatchesFile: fpReceipt.bytes === fs.statSync(fpReceipt.out).size,
        generationMsInline: fpInline.ms,
        generationMsToFile: fpFile.ms,
      });
    }
    const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
    const waveRows = rows.filter((row) => row.fixture === 'typical');
    return {
      rows,
      fingerprints,
      totals: { packs: rows.length, inlineStdoutBytes: sum('inlineStdoutBytes'), receiptStdoutBytes: sum('receiptStdoutBytes') },
      waveModel: {
        description: `one wave of ${WAVE_AGENTS} agents sharing one pack for the typical fixture, per role`,
        agents: WAVE_AGENTS,
        packInvocationsInline: 1,
        packInvocationsViaFile: 1,
        packRebuildsAvoidedByCache: 0,
        orchestratorOutputBytesInline: waveRows.map((row) => ({ role: row.role, bytes: row.inlineStdoutBytes })),
        orchestratorOutputBytesViaFile: waveRows.map((row) => ({ role: row.role, bytes: row.receiptStdoutBytes })),
        note: 'Inline, the pack text passes through the orchestrator once and is then copied into each agent prompt; via a file the orchestrator sees only the receipt and each agent reads the file. Whether agents re-read costs model tokens is not measured here.',
      },
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function readme(result) {
  const lines = [];
  lines.push('# Context handoff efficiency (V5.9, local bytes and milliseconds only)');
  lines.push('');
  lines.push('Generated from `result.json` on ' + result.environment.platform + ' ' + result.environment.arch + ', Node `' + result.environment.node + '`, head `' + result.source.headCommit + '` (`' + result.source.label + '`).');
  lines.push('');
  for (const label of Object.values(result.labels)) lines.push('- ' + label);
  lines.push('');
  lines.push('These are output-channel bytes: what `context-pack.js build` prints to stdout inline versus the one-line `--out-dir` receipt, and what `qa-isolate.js fingerprint` prints versus its receipt. They are not tokens and not cost.');
  lines.push('');
  lines.push('## Context packs');
  lines.push('| Fixture | Role | Markdown bytes | Inline stdout bytes | Receipt stdout bytes | File bytes | Receipt matches file | Output-channel reduction | Generation ms (inline / to file) |');
  lines.push('|---|---|---:|---:|---:|---:|---|---:|---|');
  for (const row of result.rows) {
    lines.push('| ' + row.fixture + ' | ' + row.role + ' | ' + row.markdownBytes + ' | ' + row.inlineStdoutBytes + ' | ' + row.receiptStdoutBytes + ' | ' + row.fileBytes + ' | ' + (row.receiptMatchesFile ? 'yes' : '**NO**') + ' | ' + row.outputChannelReductionPercent + '% | ' + row.generationMsInline + ' / ' + row.generationMsToFile + ' |');
  }
  lines.push('');
  lines.push('## QA fingerprints');
  lines.push('| Fixture | Inline stdout bytes | Receipt stdout bytes | File bytes | Receipt matches file | Generation ms (inline / to file) |');
  lines.push('|---|---:|---:|---:|---|---|');
  for (const row of result.fingerprints) {
    lines.push('| ' + row.fixture + ' | ' + row.inlineStdoutBytes + ' | ' + row.receiptStdoutBytes + ' | ' + row.fileBytes + ' | ' + (row.receiptMatchesFile ? 'yes' : '**NO**') + ' | ' + row.generationMsInline + ' / ' + row.generationMsToFile + ' |');
  }
  lines.push('');
  lines.push('## Wave model');
  lines.push(result.waveModel.description + '. Pack invocations: ' + result.waveModel.packInvocationsInline + ' (inline) and ' + result.waveModel.packInvocationsViaFile + ' (via file); rebuilds avoided by the cache: ' + result.waveModel.packRebuildsAvoidedByCache + ' (the cache is not used by the default workflow). ' + result.waveModel.note);
  lines.push('');
  lines.push('## Limits');
  for (const item of result.limitations) lines.push('- ' + item);
  return lines.join('\n');
}

function main(argv) {
  let outDir = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out-dir' && argv[i + 1]) { outDir = path.resolve(argv[i + 1]); i += 1; } else throw new Error(`Unknown option: ${argv[i]}\nUsage: node benchmark/local-cache/handoff.js [--out-dir <new dir>]`);
  }
  if (outDir && (fs.existsSync(path.join(outDir, 'result.json')) || fs.existsSync(path.join(outDir, 'README.md')))) throw new Error(`Refusing to overwrite the record in ${outDir}; choose a new directory.`);
  const measured = measure();
  const result = {
    schemaVersion: 1,
    benchmark: 'context-handoff-efficiency',
    generatedAt: new Date().toISOString(),
    command: `node benchmark/local-cache/handoff.js ${argv.join(' ')}`.trim(),
    source: bench.collectSourceIdentity(),
    environment: bench.collectEnvironment(),
    labels: LABELS,
    ...measured,
    limitations: [
      'Bytes and milliseconds of local processes only; nothing here counts tokens or model cost.',
      'The reduction is of the orchestrator output channel, not of what an agent ultimately reads.',
      'The baseline is an inline pack. The default workflow builds no pack and hands agents the contract path, which is not measured here.',
      'One host and one Node version; other platforms: NOT RUN.',
    ],
  };
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    fs.writeFileSync(path.join(outDir, 'README.md'), `${readme(result)}\n`, { encoding: 'utf8', flag: 'wx' });
    console.log(`Wrote ${path.join(outDir, 'result.json')} and README.md`);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
  return result.rows.every((row) => row.receiptMatchesFile) && result.fingerprints.every((row) => row.receiptMatchesFile) ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { measure, readme, LABELS };
