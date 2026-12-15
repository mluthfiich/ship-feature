const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('../skills/ship-feature/scripts/context-pack.js');

const SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'context-pack.js');
const roots = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function sampleContract() {
  const sections = [
    '## 1. Feature summary and goals\nAdd health endpoint for uptime monitoring.',
    '## 2. In-scope / out-of-scope\nIn-scope: GET /health. Out-of-scope: metrics.',
    '## 3. Existing architecture findings and conventions\nExpress app in src/server.js.',
    '## 4. Assumptions and decisions\nNo database check needed.',
    '## 5. Edge cases and failure scenarios\nMethod not allowed returns 405.',
    '## 6. DB schema, constraints, indexes, migration and rollback\nNone.',
    '## 7. API contract\nGET /health -> 200 { "status": "ok" }.',
    '## 8. Backend ownership + allowed paths\nsrc/server.js, test/server.test.js',
    '## 9. Frontend ownership + allowed paths\nsrc/components/StatusBadge.tsx',
    '## 10. UI/UX and SEO requirements\nAC-UX-1: Status badge shows reachable state.\nAC-SEO-1: Health endpoint is noindex.',
    '## 11. Shared files + one owner per file\nsrc/types.ts (backend-engineer)',
    '## 12. Atomic tasks, dependencies, completion checks\nT1: Implement GET /health.',
    '## 13. Acceptance criteria\nAC-1: GET /health returns 200 ok.\nAC-2: POST /health returns 405.',
    '## 14. Test strategy and commands\nnpm test',
    [
      '## 15. Risks, open questions, and Workflow State',
      '### Workflow State',
      'Phase: PHASE_2',
      'Mode: lean',
      'Contract revision: rev-abcdef123456',
      'Approval: approved (rev-abcdef123456, turn 2)',
      'Token usage: NOT AVAILABLE FROM RUNTIME',
      'Secret-internal-state-note: MUST_NOT_COPY_SECTION_15',
    ].join('\n'),
  ];
  return sections.join('\n\n') + '\n';
}

test('buildContextPack emits role-specific sections, never copies section 15, and preserves traceability', () => {
  const contractText = sampleContract();

  const backend = cp.buildContextPack({
    role: 'backend',
    contractText,
    paths: ['src/server.js', 'test/server.test.js'],
    refs: ['docs/research-report.md'],
    focus: ['AC-1'],
  });
  assert.strictEqual(backend.ok, true);
  assert.ok(backend.bytes > 0 && backend.bytes === Buffer.byteLength(backend.markdown, 'utf8'));
  assert.match(backend.sha256, /^[a-f0-9]{12}$/);
  assert.match(backend.markdown, /^# Context pack: backend/m);
  assert.match(backend.markdown, /Mode: lean/);
  assert.match(backend.markdown, /Contract revision: rev-abcdef123456/);
  assert.match(backend.markdown, /Approval: approved \(rev-abcdef123456, turn 2\)/);
  assert.match(backend.markdown, /### 6\. DB schema/);
  assert.match(backend.markdown, /### 8\. Backend ownership/);
  assert.doesNotMatch(backend.markdown, /### 9\. Frontend ownership/);
  assert.doesNotMatch(backend.markdown, /MUST_NOT_COPY_SECTION_15/);
  assert.match(backend.markdown, /### 13\. Acceptance criteria/);
  assert.match(backend.markdown, /Focus: AC-1/);
  assert.match(backend.markdown, /- src\/server\.js/);
  assert.match(backend.markdown, /- docs\/research-report\.md/);

  const frontend = cp.buildContextPack({ role: 'frontend', contractText, focus: ['AC-UX-1'] });
  assert.strictEqual(frontend.ok, true);
  assert.match(frontend.markdown, /### 9\. Frontend ownership/);
  assert.doesNotMatch(frontend.markdown, /### 6\. DB schema/);
  assert.doesNotMatch(frontend.markdown, /### 8\. Backend ownership/);
  assert.match(frontend.markdown, /stop and report NEXT_ACTION instead of guessing/);
  assert.match(frontend.markdown, /Focus: AC-UX-1/);

  const qa = cp.buildContextPack({ role: 'qa', contractText, focus: ['AC-1', 'AC-SEO-1'] });
  assert.strictEqual(qa.ok, true);
  assert.deepStrictEqual(qa.sections, [1, 2, 5, 7, 10, 12, 13, 14]);
  assert.match(qa.markdown, /### 14\. Test strategy/);
  assert.doesNotMatch(qa.markdown, /### 3\. Existing architecture/);

  const specialist = cp.buildContextPack({ role: 'specialist', contractText });
  assert.strictEqual(specialist.ok, true);
  assert.deepStrictEqual(specialist.sections, [1, 2, 3, 4, 5]);
  assert.match(specialist.markdown, /outside the specialist slice/);
});

test('buildContextPack rejects unknown roles, incomplete contracts, and missing focus ACs', () => {
  const contractText = sampleContract();

  const badRole = cp.buildContextPack({ role: 'unknown', contractText });
  assert.strictEqual(badRole.ok, false);
  assert.match(badRole.error, /Unknown role/);

  const shortContract = cp.buildContextPack({ role: 'backend', contractText: '## 1. Summary\nShort.\n' });
  assert.strictEqual(shortContract.ok, false);
  assert.match(shortContract.error, /15 numbered sections/);

  const missingAc = cp.buildContextPack({ role: 'backend', contractText, focus: ['AC-99'] });
  assert.strictEqual(missingAc.ok, false);
  assert.match(missingAc.error, /AC-99/);
});

test('context-pack.js CLI builds markdown to stdout and exits non-zero on invalid args', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-test-'));
  roots.push(dir);
  const contractFile = path.join(dir, 'task-contract.md');
  fs.writeFileSync(contractFile, sampleContract(), 'utf8');

  const ok = spawnSync(
    process.execPath,
    [SCRIPT, 'build', '--role', 'reviewer', '--contract', contractFile, '--paths', 'src/server.js', '--ac', 'AC-1,AC-2'],
    { encoding: 'utf8' },
  );
  assert.strictEqual(ok.status, 0);
  assert.match(ok.stdout, /# Context pack: reviewer/);
  assert.match(ok.stdout, /Focus: AC-1, AC-2/);
  assert.doesNotMatch(ok.stdout, /MUST_NOT_COPY_SECTION_15/);

  // --json returns deterministic UTF-8 byte size, sha256, and identical markdown
  const jsonRes = spawnSync(
    process.execPath,
    [SCRIPT, 'build', '--role', 'reviewer', '--contract', contractFile, '--paths', 'src/server.js', '--ac', 'AC-1,AC-2', '--objective', 'Verifikasi UTF-8 — café ✓', '--json'],
    { encoding: 'utf8' },
  );
  assert.strictEqual(jsonRes.status, 0);
  const payload = JSON.parse(jsonRes.stdout);
  assert.strictEqual(payload.ok, true);
  assert.strictEqual(payload.role, 'reviewer');
  assert.strictEqual(payload.bytes, Buffer.byteLength(payload.markdown, 'utf8'));
  assert.ok(payload.bytes > payload.markdown.length, 'UTF-8 byte length counts multi-byte Unicode characters accurately');
  assert.match(payload.sha256, /^[a-f0-9]{12}$/);

  const badCmd = spawnSync(process.execPath, [SCRIPT, 'unknown'], { encoding: 'utf8' });
  assert.strictEqual(badCmd.status, 1);

  const missingRole = spawnSync(process.execPath, [SCRIPT, 'build', '--contract', contractFile], { encoding: 'utf8' });
  assert.strictEqual(missingRole.status, 1);

  const missingFile = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'qa', '--contract', path.join(dir, 'nope.md')], { encoding: 'utf8' });
  assert.strictEqual(missingFile.status, 1);
});

test('context-pack --compact elides verbose NOT_APPLICABLE sections, filters Task graph by role, reports budgets, and profile extracts one agent', () => {
  const verboseContract = [
    '## 1. Feature summary and goals\nFix order quantity validation.',
    '## 2. In-scope / out-of-scope\nIn-scope: backend validation.',
    '## 3. Existing architecture findings and conventions\nExpress API.',
    '## 4. Assumptions and decisions\nNo schema library.',
    '## 5. Edge cases and failure scenarios\nReject negative quantity.',
    '## 6. DB schema, constraints, indexes, migration and rollback\n- NOT_APPLICABLE: No database schema, table, constraint, index, or migration changes are required for this endpoint validation fix.\n- Rollback: Revert handler diff cleanly without any migration steps.',
    '## 7. API contract\nAPI status: AGREED\nInterface: HTTP\nMethod: POST\nRoute: /api/orders\nRequest DTO: CreateOrderRequest\nResponse DTO: OrderResponse\nValidation: quantity > 0\nErrors: 400 VALIDATION_ERROR\nAuthentication: Bearer token\nUnresolved decisions: none',
    '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/orders/',
    '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/',
    '## 10. UI/UX and SEO requirements\n- UI/UX: NOT_APPLICABLE — Backend-only REST API validation fix with no UI screens or components.\n- SEO: NOT_APPLICABLE — Private API endpoint with no public indexable pages.',
    '## 11. Shared files + one owner per file\nNone.',
    [
      '## 12. Atomic tasks, dependencies, completion checks',
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/orders/createOrder.js | ac: AC-1 | check: npm test',
      '- T2 | frontend-engineer | deps: T1 | paths: src/ui/Orders.jsx | ac: AC-2 | check: npm run build',
      '- T3 | frontend-engineer | deps: none | paths: src/ui/Banner.jsx | ac: AC-2 | check: npm run build',
    ].join('\n'),
    '## 13. Acceptance criteria\nAC-1: Reject negative quantity.\nAC-2: Show banner.',
    '## 14. Test strategy and commands\nnpm test',
    '## 15. Risks, open questions, and Workflow State\n### Workflow State\nPhase: PHASE_2\nMode: lean\nContract revision: rev-1234567890ab\nApproval: approved (rev-1234567890ab, turn 2)',
  ].join('\n\n') + '\n';

  const full = cp.buildContextPack({ role: 'backend', contractText: verboseContract, focus: ['AC-1'] });
  const compact = cp.buildContextPack({ role: 'backend', contractText: verboseContract, focus: ['AC-1'], compact: true, maxBytes: 100 });
  assert.strictEqual(compact.ok, true);
  assert.ok(compact.bytes < full.bytes, `compact (${compact.bytes}) must be strictly smaller than full (${full.bytes})`);
  assert.ok(compact.bytesSaved > 0);
  assert.deepStrictEqual(compact.elidedSections, [6, 10]);
  assert.strictEqual(compact.budgetExceeded, true);
  assert.match(compact.markdown, /T1 \| backend-engineer/);
  assert.doesNotMatch(compact.markdown, /T3 \| frontend-engineer/);
  assert.match(compact.markdown, /### 13\. Acceptance criteria/);

  // Frontend compact pack keeps its own tasks (T2, T3) AND its direct dependency (T1)
  const feCompact = cp.buildContextPack({ role: 'frontend', contractText: verboseContract, compact: true });
  assert.match(feCompact.markdown, /T1 \| backend-engineer/);
  assert.match(feCompact.markdown, /T2 \| frontend-engineer/);
  assert.match(feCompact.markdown, /T3 \| frontend-engineer/);

  // Single-profile extractor returns Shared bar + 1 agent profile and saves >70% vs full agent-roles.md
  const prof = spawnSync(process.execPath, [SCRIPT, 'profile', '--agent', 'backend-engineer', '--json'], { encoding: 'utf8' });
  assert.strictEqual(prof.status, 0);
  const profJson = JSON.parse(prof.stdout);
  assert.strictEqual(profJson.ok, true);
  assert.strictEqual(profJson.agent, 'backend-engineer');
  assert.match(profJson.markdown, /^## Shared bar \(all roles\)/m);
  assert.match(profJson.markdown, /^## Backend engineer/m);
  assert.doesNotMatch(profJson.markdown, /^## Frontend engineer/m);
  assert.ok(profJson.bytesSaved > profJson.fullRolesBytes * 0.7, 'single profile extraction saves >70% bytes');

  // --mode lean auto-enables compaction and normalizes extra blank lines
  const modeLean = cp.buildContextPack({ role: 'backend', contractText: verboseContract.replace('Express API.', 'Express API.\n\n\n\nExtra spacing.   '), mode: 'lean' });
  assert.strictEqual(modeLean.compact, true);
  assert.doesNotMatch(modeLean.markdown, /\n{3,}/);
  assert.ok(modeLean.bytesSaved > 0);

  const badProf = spawnSync(process.execPath, [SCRIPT, 'profile', '--agent', 'nonexistent'], { encoding: 'utf8' });
  assert.strictEqual(badProf.status, 1);
});
