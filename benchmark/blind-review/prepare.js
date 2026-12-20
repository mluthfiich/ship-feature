#!/usr/bin/env node
// Deterministically prepares the v4 blind-review dataset from the historical
// N=10 scenario C campaign without modifying any historical raw record or patch.
// It assigns neutral impl-NN IDs ordered by patch SHA-256, keeps the public
// dataset free of arm/status labels, stores the private mapping separately, and
// leaves the blind review itself NOT RUN (zero evaluator runs, null scores).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = __dirname;
const REPO_ROOT = path.resolve(ROOT_DIR, '..', '..');

const SOURCE_DIR_REL = 'benchmark/results/native-e2e-efficiency-n10-C-20261219';
const SCENARIOS_REL = 'benchmark/native-e2e/scenarios.json';
const FIXTURE_REL = 'benchmark/native-e2e/fixture';
const RUBRIC_SOURCE_REL = 'benchmark/evaluation/quality-rubric.md';
const PROMPT_PREFIX = '/ship-feature ';
const DATASET_REL = 'benchmark/blind-review/dataset';
const PRIVATE_REL = 'benchmark/blind-review/private';
const PREPARATION_REL = 'benchmark/blind-review/preparation.json';
const TEMPLATE_REL = 'benchmark/blind-review/score-template.json';

const RUBRIC_WEIGHTS = {
  functionalCorrectness: 0.25,
  specificationCompliance: 0.20,
  codeQualityAndMaintainability: 0.15,
  securityAndReliability: 0.15,
  testQuality: 0.15,
  scopeDiscipline: 0.10,
};

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function fsPath(repoRelative) {
  return path.join(REPO_ROOT, ...repoRelative.split('/'));
}

function readBuffer(repoRelative) {
  return fs.readFileSync(fsPath(repoRelative));
}

function readText(repoRelative) {
  return readBuffer(repoRelative).toString('utf8');
}

function jsonBuffer(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function listFiles(dir) {
  const out = [];
  const walk = (current, prefix) => {
    const entries = fs.readdirSync(current, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) out.push(rel);
      else throw new Error(`unsupported fixture entry (not a regular file or directory): ${rel}`);
    }
  };
  walk(dir, '');
  return out;
}

function readScenarioTask() {
  const scenarios = JSON.parse(readText(SCENARIOS_REL));
  const prompt = scenarios && scenarios.C && Array.isArray(scenarios.C.turns) ? scenarios.C.turns[0] : null;
  if (typeof prompt !== 'string' || !prompt.startsWith(PROMPT_PREFIX)) {
    throw new Error(`scenario C prompt must start with "${PROMPT_PREFIX}"`);
  }
  return `${prompt.slice(PROMPT_PREFIX.length)}\n`;
}

function readSourceCampaign() {
  const sourceDir = fsPath(SOURCE_DIR_REL);
  const names = fs.readdirSync(sourceDir).sort();
  const recordNames = names.filter((name) => name.endsWith('.json') && name !== 'summary.json');
  const patchNames = names.filter((name) => name.endsWith('.patch'));
  if (recordNames.length === 0) throw new Error(`no historical run records found in ${SOURCE_DIR_REL}`);
  if (patchNames.length !== recordNames.length) {
    throw new Error(`source patch count ${patchNames.length} does not match record count ${recordNames.length}`);
  }

  const records = [];
  for (const recordName of recordNames) {
    const recordRel = `${SOURCE_DIR_REL}/${recordName}`;
    const recordBuffer = readBuffer(recordRel);
    let record;
    try {
      record = JSON.parse(recordBuffer.toString('utf8'));
    } catch (error) {
      throw new Error(`invalid JSON in historical record ${recordRel}: ${error.message}`);
    }
    if (!record || typeof record !== 'object') throw new Error(`historical record ${recordRel} is not an object`);
    if (record.scenario !== 'C') throw new Error(`historical record ${recordRel} has scenario ${record.scenario}, expected C`);
    if (typeof record.run_id !== 'string' || !record.run_id) throw new Error(`historical record ${recordRel} has no run_id`);
    if (typeof record.arm !== 'string' || !record.arm) throw new Error(`historical record ${recordRel} has no arm`);
    if (typeof record.status !== 'string' || !record.status) throw new Error(`historical record ${recordRel} has no status`);
    const patchName = record.artifacts && record.artifacts.patch;
    if (typeof patchName !== 'string' || !patchName || path.basename(patchName) !== patchName) {
      throw new Error(`historical record ${recordRel} has invalid artifacts.patch`);
    }
    const patchRel = `${SOURCE_DIR_REL}/${patchName}`;
    const patchBuffer = fs.readFileSync(fsPath(patchRel));
    const patchSha256 = sha256Hex(patchBuffer);
    records.push({
      recordName,
      recordRel,
      recordSha256: sha256Hex(recordBuffer),
      patchName,
      patchRel,
      patchBuffer,
      patchBytes: patchBuffer.length,
      patchSha256,
      runId: record.run_id,
      arm: record.arm,
      status: record.status,
      model: record.model || null,
      profile: record.profile || null,
      runtime: record.runtime || null,
      repoHead: record.repo && record.repo.head ? record.repo.head : null,
    });
  }

  const referencedPatches = new Set(records.map((record) => record.patchName));
  const unreferenced = patchNames.filter((name) => !referencedPatches.has(name));
  if (unreferenced.length > 0) {
    throw new Error(`unreferenced historical patch file(s): ${unreferenced.join(', ')}`);
  }

  const seenHashes = new Map();
  for (const record of records) {
    if (seenHashes.has(record.patchSha256)) {
      throw new Error(`duplicate patch SHA-256 ${record.patchSha256} for ${seenHashes.get(record.patchSha256)} and ${record.patchName}`);
    }
    seenHashes.set(record.patchSha256, record.patchName);
  }

  records.sort((a, b) => (a.patchSha256 < b.patchSha256 ? -1 : a.patchSha256 > b.patchSha256 ? 1 : 0));

  const heads = [...new Set(records.map((record) => record.repoHead).filter(Boolean))];
  const summaryRel = `${SOURCE_DIR_REL}/summary.json`;
  const readmeRel = `${SOURCE_DIR_REL}/README.md`;
  return {
    records,
    recordCount: recordNames.length,
    patchCount: patchNames.length,
    sourceHeads: heads,
    summaryRel,
    summaryJsonSha256: fs.existsSync(fsPath(summaryRel)) ? sha256Hex(readBuffer(summaryRel)) : null,
    readmeRel,
    readmeSha256: fs.existsSync(fsPath(readmeRel)) ? sha256Hex(readBuffer(readmeRel)) : null,
  };
}

function readFixture() {
  const fixtureDir = fsPath(FIXTURE_REL);
  return listFiles(fixtureDir).map((rel) => {
    const buffer = fs.readFileSync(path.join(fixtureDir, ...rel.split('/')));
    return { rel, buffer, bytes: buffer.length, sha256: sha256Hex(buffer) };
  });
}

function buildArtifacts() {
  const taskText = readScenarioTask();
  const taskBuffer = Buffer.from(taskText, 'utf8');
  const rubricBuffer = readBuffer(RUBRIC_SOURCE_REL);
  const campaign = readSourceCampaign();
  const fixtureFiles = readFixture();
  const files = new Map();
  const implementations = [];
  const mappingEntries = [];

  files.set(`${DATASET_REL}/task.md`, taskBuffer);
  files.set(`${DATASET_REL}/rubric.md`, rubricBuffer);
  for (const fixture of fixtureFiles) {
    files.set(`${DATASET_REL}/fixture/${fixture.rel}`, fixture.buffer);
  }

  campaign.records.forEach((record, index) => {
    const implId = `impl-${String(index + 1).padStart(2, '0')}`;
    const patchName = `${implId}.patch`;
    const patchRel = `${DATASET_REL}/${patchName}`;
    files.set(patchRel, record.patchBuffer);
    implementations.push({
      implId,
      patch: patchName,
      bytes: record.patchBytes,
      sha256: record.patchSha256,
    });
    mappingEntries.push({
      implId,
      patch: patchRel,
      patchBytes: record.patchBytes,
      patchSha256: record.patchSha256,
      sourceRecord: record.recordRel,
      sourceRecordSha256: record.recordSha256,
      sourcePatch: record.patchRel,
      runId: record.runId,
      arm: record.arm,
      status: record.status,
      model: record.model,
      profile: record.profile,
      runtime: record.runtime,
      repoHead: record.repoHead,
    });
  });

  const statusCounts = {};
  const armStatusCounts = {};
  for (const record of campaign.records) {
    statusCounts[record.status] = (statusCounts[record.status] || 0) + 1;
    const key = `${record.arm}:${record.status}`;
    armStatusCounts[key] = (armStatusCounts[key] || 0) + 1;
  }

  const manifest = {
    schemaVersion: 1,
    benchmark: 'blind-review',
    status: 'NOT RUN',
    scale: '0-5',
    evaluatorRuns: 0,
    scores: null,
    order: 'impl-NN IDs are assigned in ascending lexicographic order of patch SHA-256; public metadata omits arm, status, run ID, and timestamps',
    source: {
      directory: SOURCE_DIR_REL,
      baseHead: campaign.sourceHeads.length === 1 ? campaign.sourceHeads[0] : campaign.sourceHeads,
      recordCount: campaign.recordCount,
      patchCount: campaign.patchCount,
      historicalRawUntouched: true,
    },
    task: {
      path: 'task.md',
      source: `${SCENARIOS_REL}#C.turns[0]`,
      strippedPrefix: PROMPT_PREFIX,
      bytes: taskBuffer.length,
      sha256: sha256Hex(taskBuffer),
    },
    rubric: {
      path: 'rubric.md',
      source: RUBRIC_SOURCE_REL,
      scale: '0-5',
      bytes: rubricBuffer.length,
      sha256: sha256Hex(rubricBuffer),
    },
    fixture: {
      path: 'fixture',
      source: FIXTURE_REL,
      sourceBaseHead: campaign.sourceHeads.length === 1 ? campaign.sourceHeads[0] : null,
      files: fixtureFiles.map((fixture) => ({
        path: fixture.rel,
        bytes: fixture.bytes,
        sha256: fixture.sha256,
      })),
    },
    privateMapping: 'private/mapping.json (not part of the public blind dataset)',
    scoreTemplate: TEMPLATE_REL,
    implementations,
  };
  const manifestBuffer = jsonBuffer(manifest);
  files.set(`${DATASET_REL}/manifest.json`, manifestBuffer);

  const mapping = {
    schemaVersion: 1,
    benchmark: 'blind-review',
    warning: 'PRIVATE: reveals arm, status, run ID, and source paths. Do not provide this file to blind evaluators before scoring is complete.',
    sourceDirectory: SOURCE_DIR_REL,
    assignment: 'ascending patch SHA-256',
    implCount: mappingEntries.length,
    entries: mappingEntries,
  };
  const mappingBuffer = jsonBuffer(mapping);
  files.set(`${PRIVATE_REL}/mapping.json`, mappingBuffer);

  const templateImplementations = implementations.map((implementation) => ({
    implId: implementation.implId,
    patch: `dataset/${implementation.patch}`,
    patchBytes: implementation.bytes,
    patchSha256: implementation.sha256,
    criteria: Object.fromEntries(Object.keys(RUBRIC_WEIGHTS).map((key) => [key, null])),
    weightedScore: null,
    evaluatorId: null,
    reviewedAt: null,
    notes: null,
  }));
  const scoreTemplate = {
    schemaVersion: 1,
    benchmark: 'blind-review',
    status: 'NOT RUN',
    evaluatorRuns: 0,
    scores: null,
    scale: '0-5',
    rubric: 'dataset/rubric.md',
    instructions: 'Score each implementation from 0 to 5 per criterion in dataset/rubric.md only after independent inspection. Leave every value null until an evaluator has actually reviewed the artifact. Weighted score uses the weights below; do not compare 0-5 results with legacy 0-10 scores.',
    weights: RUBRIC_WEIGHTS,
    implementations: templateImplementations,
  };
  const templateBuffer = jsonBuffer(scoreTemplate);
  files.set(TEMPLATE_REL, templateBuffer);

  const preparation = {
    schemaVersion: 1,
    benchmark: 'blind-review',
    blindReview: {
      status: 'NOT RUN',
      reason: 'v4 prepared the blind dataset deterministically but ran no independent evaluator; no remote or paid model campaign was executed.',
      scale: '0-5',
      rubric: RUBRIC_SOURCE_REL,
      rubricDatasetCopy: `${DATASET_REL}/rubric.md`,
      scoreTemplate: TEMPLATE_REL,
    },
    evaluatorRuns: 0,
    scores: null,
    dataset: {
      directory: DATASET_REL,
      manifest: `${DATASET_REL}/manifest.json`,
      manifestSha256: sha256Hex(manifestBuffer),
      task: `${DATASET_REL}/task.md`,
      taskSha256: sha256Hex(taskBuffer),
      rubric: `${DATASET_REL}/rubric.md`,
      rubricSha256: sha256Hex(rubricBuffer),
      implementationCount: implementations.length,
      fixtureFileCount: fixtureFiles.length,
    },
    privateMapping: {
      path: `${PRIVATE_REL}/mapping.json`,
      sha256: sha256Hex(mappingBuffer),
      note: 'Private arm/status/run mapping; keep away from evaluators until scoring is complete.',
    },
    source: {
      directory: SOURCE_DIR_REL,
      baseHead: campaign.sourceHeads.length === 1 ? campaign.sourceHeads[0] : campaign.sourceHeads,
      recordCount: campaign.recordCount,
      patchCount: campaign.patchCount,
      summaryJson: campaign.summaryRel,
      summaryJsonSha256: campaign.summaryJsonSha256,
      readme: campaign.readmeRel,
      readmeSha256: campaign.readmeSha256,
      statusCounts,
      armStatusCounts,
      rawRecordsModified: false,
      warnings: [
        'The historical source README says "21 run records"; the directory actually contains 20 JSON run records and 20 patch files (10 direct, 10 skill). The historical README is intentionally left unchanged.',
      ],
    },
    generation: {
      command: 'node benchmark/blind-review/prepare.js',
      checkCommand: 'node benchmark/blind-review/prepare.js --check',
      sourceRawWriteProtected: true,
    },
  };
  files.set(PREPARATION_REL, jsonBuffer(preparation));

  return { files, manifest, mapping, preparation, scoreTemplate };
}

function expectedFileSet(files) {
  return new Set(files.keys());
}

function listExistingGeneratedFiles() {
  const existing = [];
  for (const relDir of [`${DATASET_REL}`, `${PRIVATE_REL}`]) {
    const dir = fsPath(relDir);
    if (!fs.existsSync(dir)) continue;
    for (const rel of listFiles(dir)) existing.push(`${relDir}/${rel}`);
  }
  const rootDir = fsPath('benchmark/blind-review');
  for (const name of fs.readdirSync(rootDir)) {
    const full = path.join(rootDir, name);
    if (!fs.statSync(full).isFile()) continue;
    if (name === 'preparation.json' || name === 'score-template.json' || name === 'README.md' || name === 'prepare.js') continue;
    existing.push(`benchmark/blind-review/${name}`);
  }
  return existing.sort();
}

function compareWithDisk(files) {
  const issues = [];
  for (const [rel, buffer] of files) {
    const full = fsPath(rel);
    if (!fs.existsSync(full)) {
      issues.push(`missing: ${rel}`);
      continue;
    }
    const actual = fs.readFileSync(full);
    if (!actual.equals(buffer)) issues.push(`content mismatch: ${rel}`);
  }
  const expected = expectedFileSet(files);
  for (const rel of listExistingGeneratedFiles()) {
    if (!expected.has(rel)) issues.push(`unexpected file: ${rel}`);
  }
  return issues;
}

function writeGeneratedFiles(files) {
  for (const [rel, buffer] of files) {
    const full = fsPath(rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buffer);
  }
}

function parseArgs(argv) {
  const options = { check: false, help: false };
  for (const arg of argv) {
    if (arg === '--check') options.check = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

function main(argv = process.argv.slice(2)) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      console.log('Usage: node benchmark/blind-review/prepare.js [--check]');
      return 0;
    }
    const artifacts = buildArtifacts();
    if (options.check) {
      const issues = compareWithDisk(artifacts.files);
      if (issues.length > 0) {
        console.error(`blind-review preparation check: FAIL (${issues.length} issue(s))`);
        for (const issue of issues) console.error(`- ${issue}`);
        return 1;
      }
      console.log(`blind-review preparation check: PASS (${artifacts.manifest.implementations.length} implementations, status NOT RUN)`);
      return 0;
    }
    writeGeneratedFiles(artifacts.files);
    const issues = compareWithDisk(artifacts.files);
    if (issues.length > 0) {
      console.error(`blind-review preparation write: FAIL (${issues.length} issue(s))`);
      for (const issue of issues) console.error(`- ${issue}`);
      return 1;
    }
    console.log(`blind-review prepared: ${artifacts.manifest.implementations.length} implementations, status NOT RUN, scores null`);
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

module.exports = {
  buildArtifacts,
  compareWithDisk,
  main,
  RUBRIC_WEIGHTS,
  SOURCE_DIR_REL,
  DATASET_REL,
  PRIVATE_REL,
  PREPARATION_REL,
  TEMPLATE_REL,
};

if (require.main === module) process.exit(main());
