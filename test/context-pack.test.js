const { test, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('../skills/ship-feature/scripts/context-pack.js');

const SCRIPT = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'context-pack.js');
const FIXTURE_DIR = path.join(__dirname, '..', 'benchmark', 'local-cache', 'fixture');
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

  const full = cp.buildContextPack({ role: 'backend', contractText: verboseContract, focus: ['AC-1'], compact: false });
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

test('every canonical agent heading resolves for single-profile extraction', () => {
  const rolesPath = path.join(__dirname, '..', 'skills', 'ship-feature', 'references', 'agent-roles.md');
  const rolesText = fs.readFileSync(rolesPath, 'utf8');
  const keys = Object.keys(cp.AGENT_HEADINGS);
  assert.strictEqual(keys.length, 9, 'all nine agents have heading mappings');
  for (const agent of keys) {
    const heading = cp.AGENT_HEADINGS[agent];
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(rolesText, new RegExp(`^## ${escaped}$`, 'm'), `${agent} heading must exist in agent-roles.md`);
    const res = cp.extractAgentProfile({ agent });
    assert.strictEqual(res.ok, true, `${agent}: ${res.error}`);
    assert.strictEqual(res.heading, heading);
    assert.match(res.markdown, /^## Shared bar \(all roles\)/m);
    assert.ok(res.markdown.includes(`## ${heading}`), `${agent} profile included`);
  }

  const cli = spawnSync(process.execPath, [SCRIPT, 'profile', '--agent', 'quality-unslop-reviewer', '--json'], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  const payload = JSON.parse(cli.stdout);
  assert.strictEqual(payload.ok, true);
  assert.strictEqual(payload.heading, 'Quality, security, and audit reviewer');
});

test('context-pack: lean inheritance, invalid mode, transitive deps, single-task filter, unknown dep, and fenced code preservation', () => {
  const mkContract = ({ mode = 'lean', sec3 = 'Express API.', sec12 }) => [
    '## 1. Feature summary and goals\nBuild orders flow.',
    '## 2. In-scope / out-of-scope\nIn-scope: orders.',
    `## 3. Existing architecture findings and conventions\n${sec3}`,
    '## 4. Assumptions and decisions\nNone.',
    '## 5. Edge cases and failure scenarios\nReject invalid payloads.',
    '## 6. DB schema, constraints, indexes, migration and rollback\n- NOT_APPLICABLE: No DB changes needed for this prototype.',
    '## 7. API contract\nAPI status: AGREED\nInterface: HTTP\nMethod: GET\nRoute: /api/orders\nAuthentication: none\nRequest: none\nResponse DTO: { orders: [] }\nValidation: none\nErrors: 500 INTERNAL_ERROR',
    '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/',
    '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/',
    '## 10. UI/UX and SEO requirements\n- UI/UX: NOT_APPLICABLE\n- SEO: NOT_APPLICABLE',
    '## 11. Shared files + one owner per file\nNone.',
    `## 12. Atomic tasks, dependencies, completion checks\n${sec12}`,
    '## 13. Acceptance criteria\nAC-1: List orders.',
    '## 14. Test strategy and commands\nnpm test',
    `## 15. Risks, open questions, and Workflow State\n### Workflow State\nPhase: PHASE_2\nMode: ${mode}\nContract revision: rev-abcdef123456\nApproval: approved (rev-abcdef123456, turn 2)`,
  ].join('\n\n') + '\n';

  // 1. Lean inherited from Workflow State auto-enables compact mode even without --mode or --compact
  const multiLevel = mkContract({
    mode: 'lean',
    sec12: [
      'Task graph:',
      '- T1 | backend-engineer | deps: none | paths: src/api/store.js | ac: AC-1 | check: npm test',
      '- T2 | backend-engineer | deps: T1 | paths: src/api/service.js | ac: AC-1 | check: npm test',
      '- T3 | frontend-engineer | deps: T2 | paths: src/ui/Orders.jsx | ac: AC-1 | check: npm run build',
      '- T4 | backend-engineer | deps: none | paths: src/api/unrelated.js | ac: AC-1 | check: npm test',
    ].join('\n'),
  });
  const inherited = cp.buildContextPack({ role: 'frontend', contractText: multiLevel });
  assert.strictEqual(inherited.ok, true);
  assert.strictEqual(inherited.compact, true, 'Mode: lean inherited from Workflow State auto-compacts');
  // 2. Transitive dependency closure keeps T3 -> T2 -> T1 in order and omits unrelated T4
  assert.match(inherited.markdown, /T1 \| backend-engineer/);
  assert.match(inherited.markdown, /T2 \| backend-engineer/);
  assert.match(inherited.markdown, /T3 \| frontend-engineer/);
  assert.doesNotMatch(inherited.markdown, /T4 \| backend-engineer/);
  assert.ok(inherited.markdown.indexOf('T1 |') < inherited.markdown.indexOf('T2 |'));
  assert.ok(inherited.markdown.indexOf('T2 |') < inherited.markdown.indexOf('T3 |'));

  // 3. Single-task Task graph still applies role filtering (frontend omits backend-only single task)
  const singleTask = mkContract({
    mode: 'lean',
    sec12: 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/store.js | ac: AC-1 | check: npm test',
  });
  const feSingle = cp.buildContextPack({ role: 'frontend', contractText: singleTask });
  assert.strictEqual(feSingle.ok, true);
  assert.doesNotMatch(feSingle.markdown, /T1 \| backend-engineer/);
  assert.match(feSingle.markdown, /1 unrelated task\(s\) omitted/);

  // 4. Unknown dependency fails closed instead of being silently ignored
  const unknownDep = mkContract({
    mode: 'lean',
    sec12: 'Task graph:\n- T1 | frontend-engineer | deps: T99 | paths: src/ui/Orders.jsx | ac: AC-1 | check: npm test',
  });
  const unknownRes = cp.buildContextPack({ role: 'frontend', contractText: unknownDep });
  assert.strictEqual(unknownRes.ok, false);
  assert.match(unknownRes.error, /unknown dependency.*T1->T99/i);

  // 5. Invalid mode fails closed via API and CLI
  const badMode = cp.buildContextPack({ role: 'backend', contractText: singleTask, mode: 'turbo' });
  assert.strictEqual(badMode.ok, false);
  assert.match(badMode.error, /Invalid mode/);
  const badContractMode = cp.buildContextPack({ role: 'backend', contractText: mkContract({ mode: 'turbo', sec12: 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test' }) });
  assert.strictEqual(badContractMode.ok, false);
  assert.match(badContractMode.error, /Invalid contract Mode/);

  // 6. Fenced code block whitespace (blank lines & trailing spaces) is preserved during compaction
  const fencedBody = [
    'Before fence.   ',
    '',
    '',
    '',
    '```js',
    'const a = 1;  ',
    '',
    '',
    'const b = 2;',
    '```',
    '',
    '',
    '',
    'After fence.   ',
  ].join('\n');
  const fencedContract = mkContract({ mode: 'lean', sec3: fencedBody, sec12: 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test' });
  const fencedPack = cp.buildContextPack({ role: 'backend', contractText: fencedContract });
  assert.strictEqual(fencedPack.ok, true);
  assert.ok(fencedPack.markdown.includes('const a = 1;  \n\n\nconst b = 2;'), 'code inside fence preserved byte-for-byte');
  assert.ok(fencedPack.markdown.includes('Before fence.\n\n```js'), 'excess blank lines & trailing spaces outside fence compacted');
  assert.ok(fencedPack.markdown.includes('```\n\nAfter fence.'), 'excess blank lines after fence compacted');
});

test('context-pack: canonical agent role aliases, deduplication, default role budgets, and revision-keyed cache reuse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-cache-'));
  try {
    const contractText = sampleContract();
    const first = cp.buildContextPack({
      role: 'backend-engineer',
      contractText,
      paths: ['`src/api/auth.js`', 'src/api/auth.js', 'test/auth.test.js'],
      refs: ['docs/spec.md', 'docs/spec.md'],
      focus: ['AC-1', 'ac-1'],
      compact: true,
      cacheDir: dir,
    });
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.role, 'backend');
    assert.strictEqual(first.cacheHit, false);
    assert.strictEqual(first.budgetBytes, cp.DEFAULT_ROLE_MAX_BYTES.backend);
    assert.strictEqual(first.budgetStatus, 'OK');
    assert.deepStrictEqual(first.focus, ['AC-1']);
    assert.strictEqual((first.markdown.match(/- src\/api\/auth\.js/g) || []).length, 1, 'duplicate allowed path removed');
    assert.strictEqual((first.markdown.match(/- docs\/spec\.md/g) || []).length, 1, 'duplicate ref removed');

    const second = cp.buildContextPack({
      role: 'ship-feature:backend-engineer',
      contractText,
      paths: ['src/api/auth.js', 'test/auth.test.js'],
      refs: ['docs/spec.md'],
      focus: ['AC-1'],
      compact: true,
      cacheDir: dir,
    });
    assert.strictEqual(second.ok, true);
    assert.strictEqual(second.cacheHit, true, 'identical revision/options reuses cached context pack');
    assert.strictEqual(second.sha256, first.sha256);

    const changed = cp.buildContextPack({
      role: 'backend-engineer',
      contractText: contractText.replace('Add health endpoint', 'Add health endpoint v2'),
      paths: ['src/api/auth.js', 'test/auth.test.js'],
      refs: ['docs/spec.md'],
      focus: ['AC-1'],
      compact: true,
      cacheDir: dir,
    });
    assert.strictEqual(changed.ok, true);
    assert.strictEqual(changed.cacheHit, false, 'modified contract invalidates cache key');
    assert.notStrictEqual(changed.sha256, first.sha256);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('context-pack: adaptive task/AC/dependency packing and SHA-256 verified specialist artifact reuse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-adaptive-'));
  try {
    const docsDir = path.join(dir, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    const uiSpec = '# UI/UX Spec\nKeep search input accessible.\n';
    fs.writeFileSync(path.join(docsDir, 'ui-ux-spec.md'), uiSpec, 'utf8');
    const uiHash = require('node:crypto').createHash('sha256').update(uiSpec.trim(), 'utf8').digest('hex').slice(0, 12);

    const contractText = [
      '## 1. Summary\nAdd notes search.',
      '## 2. Scope\nSearch API and UI.',
      '## 3. Architecture\nNode HTTP + static JS.',
      '## 4. Assumptions\nZero deps.',
      '## 5. Edge cases\nEmpty query.',
      '## 6. DB\nNone.',
      '## 7. API contract\nAPI status: AGREED\nInterface: HTTP\nMethod: GET\nRoute: /api/notes\nResponse DTO: { notes: [] }\nValidation: max 200\nErrors: 400 BAD_REQUEST\nAuthentication: none\nUnresolved decisions: none',
      '## 8. Backend\nAllowed write paths: src/server.js, test/server.test.js',
      '## 9. Frontend\nAllowed write paths: public/index.html, public/app.js',
      '## 10. UI/UX and SEO\nUI/UX: docs/ui-ux-spec.md\nSEO: NOT_APPLICABLE',
      '## 11. Shared\nNone.',
      '## 12. Task graph\nTask graph:\n- T1 | backend-engineer | deps: none | paths: src/server.js, test/server.test.js | ac: AC-1 | check: npm test\n- T2 | frontend-engineer | deps: T1 | paths: public/index.html, public/app.js | ac: AC-2 | check: npm test\n- T3 | backend-engineer | deps: none | paths: src/metrics.js | ac: AC-3 | check: npm test',
      '## 13. Acceptance criteria\n- AC-1: Backend filters notes.\n- AC-2: Frontend renders live search.\n- AC-3: Unrelated metrics endpoint.',
      '## 14. Tests\nnpm test',
      `## 15. Workflow State\n### Workflow State\nPhase: PHASE_2\nMode: standard\nArtifacts:\n- ui-ux-spec | COMPLETED | sha256:${uiHash}\n`,
    ].join('\n\n') + '\n';

    const adapted = cp.buildContextPack({
      role: 'frontend-engineer',
      contractText,
      tasks: ['T2'],
      workspaceDir: dir,
      compact: true,
    });
    assert.strictEqual(adapted.ok, true);
    assert.deepStrictEqual(adapted.adaptive.tasks, ['T2']);
    assert.deepStrictEqual(adapted.adaptive.dependencyTasks, ['T1']);
    assert.deepStrictEqual(adapted.adaptive.acIds, ['AC-2']);
    assert.strictEqual(adapted.adaptive.omittedAcCount, 2);
    assert.match(adapted.markdown, /- public\/index\.html/, 'paths auto-derived from selected task');
    assert.match(adapted.markdown, /AC-2: Frontend renders live search/);
    assert.doesNotMatch(adapted.markdown, /AC-3: Unrelated metrics endpoint/);
    assert.doesNotMatch(adapted.markdown, /T3 \| backend-engineer/);
    assert.match(adapted.markdown, /## Reused artifacts \(valid — do not re-run discovery\)/);
    assert.match(adapted.markdown, new RegExp(`docs/ui-ux-spec\\.md \\(valid, sha256:${uiHash}`));
    assert.strictEqual(adapted.adaptive.reusedArtifacts.length, 1);
    assert.strictEqual(adapted.adaptive.staleArtifacts.length, 0);

    // Mutate artifact on disk -> must detect STALE and NOT reuse it
    fs.writeFileSync(path.join(docsDir, 'ui-ux-spec.md'), uiSpec + 'Tampered.\n', 'utf8');
    const stale = cp.buildContextPack({
      role: 'frontend-engineer',
      contractText,
      tasks: ['T2'],
      workspaceDir: dir,
      compact: true,
    });
    assert.strictEqual(stale.ok, true);
    assert.strictEqual(stale.adaptive.reusedArtifacts.length, 0);
    assert.strictEqual(stale.adaptive.staleArtifacts.length, 1);
    assert.doesNotMatch(stale.markdown, /## Reused artifacts/);

    // Unknown task ID fails closed
    const badTask = cp.buildContextPack({ role: 'backend', contractText, tasks: ['T99'] });
    assert.strictEqual(badTask.ok, false);
    assert.match(badTask.error, /T99/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- v4 deterministic hardening: cache integrity, artifact security, task graph validation ----

function v4Contract({
  sec12 = 'Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test',
  wsLines = ['### Workflow State', 'Phase: PHASE_2', 'Mode: lean'],
  includeSection12 = true,
} = {}) {
  const sections = [
    '## 1. Feature summary and goals\nBuild API.',
    '## 2. In-scope / out-of-scope\nIn-scope: API. Out-of-scope: UI.',
    '## 3. Existing architecture findings and conventions\nExpress API.',
    '## 4. Assumptions and decisions\nNo database.',
    '## 5. Edge cases and failure scenarios\nReject invalid payloads.',
    '## 6. DB schema, constraints, indexes, migration and rollback\nNone.',
    '## 7. API contract\nAPI status: AGREED\nInterface: HTTP\nMethod: GET\nRoute: /api/a\nResponse DTO: { ok: true }\nValidation: none\nErrors: 400 BAD_REQUEST\nAuthentication: none',
    '## 8. Backend ownership + allowed paths\nAllowed write paths:\n- src/api/',
    '## 9. Frontend ownership + allowed paths\nAllowed write paths:\n- src/ui/',
    '## 10. UI/UX and SEO requirements\n- UI/UX: NOT_APPLICABLE\n- SEO: NOT_APPLICABLE',
    '## 11. Shared files + one owner per file\nNone.',
  ];
  if (includeSection12) sections.push(`## 12. Atomic tasks, dependencies, completion checks\n${sec12}`);
  sections.push(
    '## 13. Acceptance criteria\nAC-1: Endpoint works.',
    '## 14. Test strategy and commands\nnpm test',
  );
  if (!includeSection12) sections.push('## 16. Placeholder\nNot a task graph section.');
  sections.push(`## 15. Risks, open questions, and Workflow State\n${wsLines.join('\n')}`);
  return sections.join('\n\n') + '\n';
}

function artifactLine(kind, hashOrStatus, extra = '') {
  const h = hashOrStatus;
  return `${kind} | COMPLETED | sha256:${h}${extra ? ` | ${extra}` : ''}`;
}

// Storing an entry is best effort: on Windows a virus scanner can hold the file for a moment (EPERM on rename).
// The previous entry then stays, so every retry must miss for the same reason.
function buildUntilStored(build, reason) {
  let result;
  for (let i = 0; i < 20 && (!result || result.cacheWriteStatus === 'FAILED'); i += 1) {
    if (result) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    result = build();
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.cacheEnabled, true);
    assert.strictEqual(result.cacheHit, false);
    assert.strictEqual(result.cacheMissReason, reason);
  }
  assert.strictEqual(result.cacheWriteStatus, 'WRITTEN');
  return result;
}

test('context-pack v4 cache: schema/generator/input/markdown validation, atomic writes, and best-effort failures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-v4-cache-'));
  roots.push(dir);
  const contractText = sampleContract();
  const build = (over = {}) => cp.buildContextPack({
    role: 'backend', contractText, compact: true, cacheDir: dir, ...over,
  });
  const cacheFiles = () => fs.readdirSync(dir).filter((f) => f.startsWith('cp-backend-') && f.endsWith('.json'));
  const cacheFile = () => path.join(dir, cacheFiles()[0]);
  const tamper = (mutate) => {
    const file = cacheFile();
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
    const next = mutate(entry) || entry;
    fs.writeFileSync(file, typeof next === 'string' ? next : JSON.stringify(next), 'utf8');
  };
  const expectMiss = (reason, over = {}) => buildUntilStored(() => build(over), reason);

  const first = expectMiss('CACHE_NOT_FOUND');
  assert.strictEqual(first.cacheSchemaVersion, 5);
  assert.strictEqual(first.cacheSchemaVersion, cp.CACHE_SCHEMA_VERSION);
  assert.strictEqual(first.generatorVersion, 'context-pack-v4');
  assert.strictEqual(first.generatorVersion, cp.GENERATOR_VERSION);
  assert.strictEqual(first.generatorDigest, `sha256:${cp.GENERATOR_DIGEST}`);
  assert.match(first.generatorDigest, /^sha256:[a-f0-9]{64}$/);
  assert.match(first.inputDigest, /^sha256:[a-f0-9]{64}$/);
  assert.strictEqual(first.markdownDigest, `sha256:${cp.sha256Hex(first.markdown)}`);
  assert.strictEqual(cacheFiles().length, 1);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.includes('.tmp')), [], 'atomic write leaves no temp file');

  const second = build();
  assert.strictEqual(second.cacheHit, true);
  assert.strictEqual(second.cacheMissReason, null);
  assert.strictEqual(second.cacheWriteStatus, 'HIT');
  assert.strictEqual(second.markdown, first.markdown);
  assert.strictEqual(second.sha256, first.sha256);
  assert.strictEqual(second.inputDigest, first.inputDigest);

  // Invalid JSON / wrong shape
  tamper(() => '{not json');
  expectMiss('INVALID_JSON');
  tamper(() => '[]');
  expectMiss('INVALID_JSON');
  tamper((entry) => ({ ...entry, ok: false }));
  expectMiss('INVALID_JSON');

  // Schema, generator implementation, and input binding mismatches
  tamper((entry) => ({ ...entry, cacheSchemaVersion: 3 }));
  expectMiss('SCHEMA_MISMATCH');
  // A schema-4 entry (written before entryDigest existed) is rejected, never migrated.
  tamper((entry) => { const { entryDigest, ...old } = entry; return { ...old, cacheSchemaVersion: 4 }; });
  expectMiss('SCHEMA_MISMATCH');
  tamper((entry) => ({ ...entry, generatorVersion: 'context-pack-v3' }));
  expectMiss('GENERATOR_MISMATCH');
  tamper((entry) => ({ ...entry, generatorDigest: `sha256:${'0'.repeat(64)}` }));
  expectMiss('GENERATOR_MISMATCH');
  tamper((entry) => ({ ...entry, inputDigest: `sha256:${'1'.repeat(64)}` }));
  expectMiss('INPUT_MISMATCH');
  tamper((entry) => ({ ...entry, role: 'reviewer' }));
  expectMiss('INPUT_MISMATCH');

  // Markdown content/hash/length tampering
  tamper((entry) => ({ ...entry, markdown: `${entry.markdown}\nTAMPERED` }));
  expectMiss('MARKDOWN_HASH_MISMATCH');
  tamper((entry) => ({ ...entry, markdownDigest: `sha256:${'2'.repeat(64)}` }));
  expectMiss('MARKDOWN_HASH_MISMATCH');
  tamper((entry) => ({ ...entry, bytes: entry.bytes + 1 }));
  expectMiss('MARKDOWN_HASH_MISMATCH');

  // A changed input (objective/budget/compact/mode) addresses a different cache entry
  const changedObjective = expectMiss('CACHE_NOT_FOUND', { objective: 'Changed objective' });
  assert.strictEqual(changedObjective.cacheWriteStatus, 'WRITTEN');
  assert.strictEqual(cacheFiles().length, 2);
  assert.strictEqual(build({ objective: 'Changed objective' }).cacheHit, true);
  const changedBudget = expectMiss('CACHE_NOT_FOUND', { maxBytes: 12345 });
  assert.notStrictEqual(changedBudget.inputDigest, first.inputDigest);
  assert.strictEqual(build({ maxBytes: 12345 }).cacheHit, true);

  // Cache read error (path is a directory): pack still succeeds, write is FAILED, no throw
  const readDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-v4-readerr-'));
  roots.push(readDir);
  const roFirst = cp.buildContextPack({ role: 'backend', contractText, compact: true, cacheDir: readDir });
  assert.strictEqual(roFirst.ok, true);
  const roFiles = fs.readdirSync(readDir).filter((f) => f.startsWith('cp-backend-'));
  const roPath = path.join(readDir, roFiles[0]);
  fs.rmSync(roPath);
  fs.mkdirSync(roPath);
  const readErr = cp.buildContextPack({ role: 'backend', contractText, compact: true, cacheDir: readDir });
  assert.strictEqual(readErr.ok, true);
  assert.strictEqual(readErr.cacheHit, false);
  assert.strictEqual(readErr.cacheMissReason, 'CACHE_READ_ERROR');
  assert.strictEqual(readErr.cacheWriteStatus, 'FAILED');

  // cacheDir itself is a file: persistence is best-effort and never throws
  const blocker = path.join(dir, 'not-a-directory');
  fs.writeFileSync(blocker, 'x', 'utf8');
  const failedWrite = cp.buildContextPack({ role: 'backend', contractText, compact: true, cacheDir: blocker });
  assert.strictEqual(failedWrite.ok, true);
  assert.strictEqual(failedWrite.cacheHit, false);
  assert.strictEqual(failedWrite.cacheMissReason, 'CACHE_NOT_FOUND');
  assert.strictEqual(failedWrite.cacheWriteStatus, 'FAILED');

  // Cache disabled: explicit DISABLED/null instead of pretending a miss
  const disabled = cp.buildContextPack({ role: 'backend', contractText, compact: true });
  assert.strictEqual(disabled.cacheEnabled, false);
  assert.strictEqual(disabled.cacheMissReason, null);
  assert.strictEqual(disabled.cacheWriteStatus, 'DISABLED');
});

test('context-pack v4 artifacts: verified/stale/missing/unverified states, security rejection, and symlink containment', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-v4-art-'));
  roots.push(root);
  const ws = path.join(root, 'workspace');
  const docs = path.join(ws, 'docs');
  fs.mkdirSync(docs, { recursive: true });
  const content = '# UI/UX Spec\nKeep search input accessible.\n';
  const file = path.join(docs, 'ui-ux-spec.md');
  fs.writeFileSync(file, content, 'utf8');
  const hash = cp.sha256Hex(content.trim());
  const contractWith = (declarations, extraWs = []) => v4Contract({
    wsLines: [
      '### Workflow State', 'Phase: PHASE_2', 'Mode: lean',
      ...extraWs,
      ...(declarations.length ? ['Artifacts:', ...declarations.map((d) => `- ${d}`)] : []),
    ],
  });

  // Verified reuse with full 64-char hash and explicit inline/bullet declarations
  const contract = contractWith([`ui-ux-spec | COMPLETED | sha256:${hash}`]);
  const verified = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true });
  assert.strictEqual(verified.ok, true);
  assert.strictEqual(verified.artifactStatus, 'VERIFIED');
  assert.strictEqual(verified.artifacts.length, 1);
  assert.strictEqual(verified.artifacts[0].state, 'VERIFIED');
  assert.strictEqual(verified.artifacts[0].path, 'docs/ui-ux-spec.md');
  assert.strictEqual(verified.adaptive.reusedArtifacts.length, 1);
  assert.match(verified.markdown, /## Reused artifacts \(valid — do not re-run discovery\)/);
  assert.match(verified.markdown, /docs\/ui-ux-spec\.md \(valid, sha256:/);
  assert.deepStrictEqual(verified.invalidArtifacts, []);
  assert.deepStrictEqual(verified.unverifiedArtifacts, []);

  // Multiple inline Artifacts: lines and multiple artifact kinds
  const research = '# Research report\nFindings.\n';
  const seo = '# SEO spec\nNoindex.\n';
  fs.writeFileSync(path.join(docs, 'research-report.md'), research, 'utf8');
  fs.writeFileSync(path.join(docs, 'seo-spec.md'), seo, 'utf8');
  const multiInline = contractWith([], [
    `Artifacts: research-report | COMPLETED | sha256:${cp.sha256Hex(research.trim())}`,
    `Artifacts: ui-ux-spec | COMPLETED | sha256:${hash.slice(0, 12)}`,
    `Artifacts: seo-spec | COMPLETED | sha256:${cp.sha256Hex(seo.trim())}`,
  ]);
  const multi = cp.buildContextPack({ role: 'reviewer', contractText: multiInline, workspaceDir: ws, compact: false });
  assert.strictEqual(multi.ok, true);
  assert.strictEqual(multi.artifactStatus, 'VERIFIED');
  assert.strictEqual(multi.adaptive.reusedArtifacts.length, 3);
  assert.ok(multi.markdown.includes('docs/research-report.md'));
  assert.ok(multi.markdown.includes('docs/ui-ux-spec.md'));
  assert.ok(multi.markdown.includes('docs/seo-spec.md'));

  // Workspace omitted -> UNVERIFIED, never reused or marked valid
  const unverified = cp.buildContextPack({ role: 'backend', contractText: contract, compact: true });
  assert.strictEqual(unverified.ok, true);
  assert.strictEqual(unverified.artifactStatus, 'UNVERIFIED');
  assert.strictEqual(unverified.adaptive.reusedArtifacts.length, 0);
  assert.strictEqual(unverified.unverifiedArtifacts.length, 1);
  assert.strictEqual(unverified.unverifiedArtifacts[0].state, 'UNVERIFIED');
  assert.doesNotMatch(unverified.markdown, /Reused artifacts/);

  // Missing artifact file -> non-fatal STALE/MISSING
  fs.rmSync(file);
  const missing = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true });
  assert.strictEqual(missing.ok, true);
  assert.strictEqual(missing.artifactStatus, 'STALE');
  assert.strictEqual(missing.adaptive.staleArtifacts.length, 1);
  assert.strictEqual(missing.adaptive.staleArtifacts[0].state, 'MISSING');
  assert.strictEqual(missing.adaptive.reusedArtifacts.length, 0);
  assert.doesNotMatch(missing.markdown, /Reused artifacts/);

  // Mismatched content -> STALE with actual hash, not reused
  fs.writeFileSync(file, `${content}Tampered.\n`, 'utf8');
  const stale = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true });
  assert.strictEqual(stale.ok, true);
  assert.strictEqual(stale.artifactStatus, 'STALE');
  assert.strictEqual(stale.adaptive.staleArtifacts[0].state, 'STALE');
  assert.match(stale.adaptive.staleArtifacts[0].actualHash, /^[a-f0-9]{64}$/);
  assert.notStrictEqual(stale.adaptive.staleArtifacts[0].actualHash, hash);

  // Cache bypass on stale artifact: miss reason ARTIFACT_STALE and no persistence
  const cacheDir = path.join(root, 'cache');
  fs.writeFileSync(file, content, 'utf8');
  const cachedValid = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true, cacheDir });
  assert.strictEqual(cachedValid.ok, true);
  assert.strictEqual(cachedValid.cacheWriteStatus, 'WRITTEN');
  const cacheName = fs.readdirSync(cacheDir).find((f) => f.startsWith('cp-backend-'));
  const cachedEntryBefore = fs.readFileSync(path.join(cacheDir, cacheName), 'utf8');

  // ARTIFACT_STALE cache read mismatch (tampered cached artifact list, digest still valid)
  const tamperedEntry = JSON.parse(cachedEntryBefore);
  tamperedEntry.adaptive.reusedArtifacts = [];
  fs.writeFileSync(path.join(cacheDir, cacheName), JSON.stringify(tamperedEntry), 'utf8');
  const cacheArtifactMismatch = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true, cacheDir });
  assert.strictEqual(cacheArtifactMismatch.ok, true);
  assert.strictEqual(cacheArtifactMismatch.cacheHit, false);
  assert.strictEqual(cacheArtifactMismatch.cacheMissReason, 'ARTIFACT_STALE');
  assert.strictEqual(cacheArtifactMismatch.cacheWriteStatus, 'WRITTEN');
  const repairedEntry = fs.readFileSync(path.join(cacheDir, cacheName), 'utf8');

  fs.writeFileSync(file, `${content}Changed on disk.\n`, 'utf8');
  const staleCache = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true, cacheDir });
  assert.strictEqual(staleCache.ok, true);
  assert.strictEqual(staleCache.cacheHit, false);
  assert.strictEqual(staleCache.cacheMissReason, 'ARTIFACT_STALE');
  assert.strictEqual(staleCache.cacheWriteStatus, 'SKIPPED_ARTIFACT_STALE');
  assert.strictEqual(fs.readFileSync(path.join(cacheDir, cacheName), 'utf8'), repairedEntry, 'stale artifact pack does not overwrite cache');
  fs.writeFileSync(file, content, 'utf8');

  // Non-terminal statuses are NOT_REUSABLE and never reused
  const inProgressContract = contractWith(['ui-ux-spec | IN_PROGRESS']);
  const inProgress = cp.buildContextPack({ role: 'backend', contractText: inProgressContract, workspaceDir: ws, compact: true });
  assert.strictEqual(inProgress.ok, true);
  assert.strictEqual(inProgress.artifactStatus, 'NOT_REUSABLE');
  assert.strictEqual(inProgress.artifacts[0].state, 'NOT_REUSABLE');
  assert.strictEqual(inProgress.adaptive.reusedArtifacts.length, 0);

  // Fail-closed declarations: path traversal/separators/absolute/drive/UNC/control,
  // unsupported kind, duplicate kind, unknown status, malformed/missing hash, malformed row
  const badDeclarations = [
    ['traversal', 'ui-ux-spec/../../secret | COMPLETED | sha256:' + hash, /path separator or traversal/],
    ['absolute posix', '/etc/passwd | COMPLETED | sha256:' + hash, /path separator|absolute/],
    ['windows drive', 'C:\\spec | COMPLETED | sha256:' + hash, /separator|absolute|drive/],
    ['unc path', '\\\\server\\share | COMPLETED | sha256:' + hash, /separator|UNC/],
    ['backslash kind', 'docs\\ui-ux-spec | COMPLETED | sha256:' + hash, /separator/],
    ['control char', 'ui-ux\x01spec | COMPLETED | sha256:' + hash, /control characters/],
    ['unsupported kind', 'marketing-copy | COMPLETED | sha256:' + hash, /unsupported artifact kind/],
    ['unknown status', 'ui-ux-spec | DONE | sha256:' + hash, /unknown status/],
    ['completed no hash', 'ui-ux-spec | COMPLETED', /without a valid sha256/],
    ['malformed hash', 'ui-ux-spec | COMPLETED | sha256:xyz', /malformed sha256/],
    ['malformed row', 'ui-ux-spec COMPLETED no pipes', /malformed artifact declaration/],
  ];
  for (const [label, declaration, pattern] of badDeclarations) {
    const badContract = contractWith([declaration]);
    const res = cp.extractReusableArtifacts(badContract, ws);
    assert.strictEqual(res.ok, false, `${label}: parser must fail closed`);
    assert.match(res.error, /ARTIFACT_INVALID/, label);
    assert.match(res.error, pattern, label);
    assert.strictEqual(res.invalidArtifacts.length, 1, `${label}: invalid artifact recorded`);
    assert.strictEqual(res.adaptive, undefined);
    const buildRes = cp.buildContextPack({ role: 'backend', contractText: badContract, workspaceDir: ws, compact: true });
    assert.strictEqual(buildRes.ok, false, `${label}: build must fail closed`);
    assert.match(buildRes.error, /ARTIFACT_INVALID/, label);
  }
  const dup = cp.extractReusableArtifacts(contractWith([
    `ui-ux-spec | COMPLETED | sha256:${hash}`,
    `ui-ux-spec | COMPLETED | sha256:${hash}`,
  ]), ws);
  assert.strictEqual(dup.ok, false);
  assert.match(dup.error, /duplicate artifact declaration for ui-ux-spec/);
  const bad = cp.buildContextPack({ role: 'backend', contractText: contractWith(['ui-ux-spec | IN_PROGRESS']), workspaceDir: path.join(root, 'missing-workspace'), compact: true });
  assert.strictEqual(bad.ok, false);
  assert.match(bad.error, /workspace not found/);

  // Directory where an artifact file is expected -> INVALID_PATH
  fs.rmSync(file);
  fs.mkdirSync(file);
  const dirArtifact = cp.extractReusableArtifacts(contract, ws);
  assert.strictEqual(dirArtifact.ok, false);
  assert.strictEqual(dirArtifact.invalidArtifacts[0].state, 'INVALID_PATH');
  assert.match(dirArtifact.error, /not a regular file/);
  fs.rmSync(file, { recursive: true, force: true });

  // Internal symlink inside the workspace is an allowed regular artifact file
  const resources = path.join(ws, 'resources');
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(path.join(resources, 'spec.md'), content, 'utf8');
  try {
    fs.symlinkSync('../resources/spec.md', file);
  } catch (error) {
    if (error && (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'ENOSYS')) { t.skip('symlink permissions unavailable'); return; }
    throw error;
  }
  const internalLink = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true });
  assert.strictEqual(internalLink.ok, true);
  assert.strictEqual(internalLink.artifactStatus, 'VERIFIED');
  assert.strictEqual(internalLink.adaptive.reusedArtifacts.length, 1);
  fs.rmSync(file);

  // Symlink escaping the workspace fails closed even when the target content hash matches
  const outside = path.join(root, 'outside-spec.md');
  fs.writeFileSync(outside, content, 'utf8');
  try {
    fs.symlinkSync(outside, file);
  } catch (error) {
    if (error && (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'ENOSYS')) { t.skip('symlink permissions unavailable'); return; }
    throw error;
  }
  const escaped = cp.extractReusableArtifacts(contract, ws);
  assert.strictEqual(escaped.ok, false);
  assert.strictEqual(escaped.invalidArtifacts[0].state, 'SYMLINK_ESCAPE');
  assert.match(escaped.error, /resolves outside the workspace through a symlink/);
  const escapedBuild = cp.buildContextPack({ role: 'backend', contractText: contract, workspaceDir: ws, compact: true });
  assert.strictEqual(escapedBuild.ok, false);
  assert.match(escapedBuild.error, /ARTIFACT_INVALID/);
});

test('context-pack v4 task graph: fail-closed rows, owners, fields, paths, ACs, dependencies, cycles, and legacy retention', () => {
  const graph = (rows, header = 'Task graph:') => v4Contract({ sec12: `${header}\n${rows.join('\n')}` });
  const buildGraph = (rows, over = {}, header) => cp.buildContextPack({
    role: 'backend', contractText: graph(rows, header), compact: true, ...over,
  });
  const expectInvalid = (rows, pattern, over = {}, header) => {
    const res = buildGraph(rows, over, header);
    assert.strictEqual(res.ok, false, `expected fail for ${rows.join(' / ')}`);
    assert.match(res.error, /TASK_GRAPH_INVALID/);
    assert.match(res.error, pattern);
    return res;
  };
  const row = (id, owner, fields) => `- ${id} | ${owner} | ${fields}`;
  const okFields = 'deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test';

  // Duplicate IDs, with and without conflicting owners
  expectInvalid([row('T1', 'backend-engineer', okFields), row('T1', 'backend-engineer', okFields)], /duplicate task ID "T1"/);
  expectInvalid([row('T1', 'backend-engineer', okFields), row('T1', 'frontend-engineer', okFields)], /duplicate task ID "T1".*conflicting owners backend-engineer and frontend-engineer/);

  // Empty graph / malformed rows
  expectInvalid([], /Task graph is empty/);
  expectInvalid(['- T1 backend-engineer no pipes'], /malformed task graph row/);
  expectInvalid([row('T1', '', okFields)], /malformed task graph row.*empty segment/);
  expectInvalid([row('bad-id', 'backend-engineer', okFields)], /invalid task ID "bad-id"/);

  // Owner validation
  expectInvalid([row('T1', 'unknown-bot', okFields)], /unknown owner agent "unknown-bot"/);
  // A non-canonical "Tasks:" label is not a Task graph header; pipe rows still parse and validate fail-closed
  assert.strictEqual(cp.parseTaskGraphSection('Tasks:\n- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test').ok, true);
  // An empty canonical Task graph header fails closed
  assert.strictEqual(cp.parseTaskGraphSection('Task graph:\n- a plain note without pipes').ok, false);
  assert.strictEqual(cp.parseTaskGraphSection('Task graph:\n- T1 | backend-engineer | deps: none | paths: src/api/a.js | ac: AC-1 | check: npm test').ok, true);

  // Required fields and malformed segments
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | ac: AC-1 | check: npm test')], /missing required paths/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | check: npm test')], /missing required ac/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | ac: AC-1')], /missing required check/);
  expectInvalid([row('T1', 'backend-engineer', 'oops | paths: src/api/a.js | ac: AC-1 | check: npm test')], /malformed segment "oops"/);
  expectInvalid([row('T1', 'backend-engineer', 'unknown: x | paths: src/api/a.js | ac: AC-1 | check: npm test')], /unknown field "unknown"/);
  expectInvalid([row('T1', 'backend-engineer', 'paths: src/api/a.js | path: src/api/b.js | ac: AC-1 | check: npm test')], /duplicate "paths" field/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | ac: AC-1 | check: TBD')], /empty or placeholder completion check/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | ac: AC-1 | check: <fill>')], /empty or placeholder completion check/);

  // Path validation
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: ../secret.js | ac: AC-1 | check: npm test')], /traversal path/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: /etc/passwd | ac: AC-1 | check: npm test')], /unsafe absolute or non-portable path/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: C:\\temp\\a.js | ac: AC-1 | check: npm test')], /unsafe absolute or non-portable path/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src\\api\\a.js | ac: AC-1 | check: npm test')], /unsafe absolute or non-portable path/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: ... | ac: AC-1 | check: npm test')], /placeholder path/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js, src/api/a.js | ac: AC-1 | check: npm test')], /duplicate path/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: none | ac: AC-1 | check: npm test')], /without an explicit non-writing reason/);
  const nonWriting = buildGraph([row('T1', 'backend-engineer', 'deps: none | paths: none | reason: documentation only | ac: AC-1 | check: npm test')]);
  assert.strictEqual(nonWriting.ok, true);

  // AC validation
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | ac: nothing | check: npm test')], /no valid AC identifier/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | ac: AC-1 garbage | check: npm test')], /malformed AC list/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: none | paths: src/api/a.js | ac: AC-1, AC-1 | check: npm test')], /duplicate acceptance criterion "AC-1"/);

  // Dependency validation and cycles
  expectInvalid([row('T1', 'backend-engineer', 'deps: T2, T2 | paths: src/api/a.js | ac: AC-1 | check: npm test')], /duplicate dependency "T2"/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: T2x | paths: src/api/a.js | ac: AC-1 | check: npm test')], /invalid dependency ID "T2x"/);
  expectInvalid([row('T1', 'backend-engineer', 'deps: T99 | paths: src/api/a.js | ac: AC-1 | check: npm test')], /unknown dependency: T1->T99/);
  const cycleRes = expectInvalid([
    row('T1', 'backend-engineer', 'deps: T2 | paths: src/api/a.js | ac: AC-1 | check: npm test'),
    row('T2', 'backend-engineer', 'deps: T1 | paths: src/api/b.js | ac: AC-1 | check: npm test'),
  ], /circular dependency: T1 -> T2 -> T1/);
  assert.deepStrictEqual(cycleRes.ok, false);
  expectInvalid([row('T1', 'backend-engineer', 'deps: T1 | paths: src/api/a.js | ac: AC-1 | check: npm test')], /circular dependency: T1 -> T1/);
  const cyclePath = cp.parseTaskGraphSection([
    'Task graph:',
    '- T1 | backend-engineer | deps: T2 | paths: src/api/a.js | ac: AC-1 | check: npm test',
    '- T2 | backend-engineer | deps: T3 | paths: src/api/b.js | ac: AC-1 | check: npm test',
    '- T3 | backend-engineer | deps: T2 | paths: src/api/c.js | ac: AC-1 | check: npm test',
  ].join('\n'));
  assert.strictEqual(cyclePath.ok, false);
  assert.deepStrictEqual(cyclePath.cycle, ['T2', 'T3', 'T2']);

  // Validation happens even without --task and even for non-compact reviewer packs
  const invalidContract = v4Contract({ sec12: `Task graph:\n${row('T1', 'backend-engineer', okFields)}\n${row('T1', 'backend-engineer', okFields)}` });
  const noTaskCompact = cp.buildContextPack({ role: 'backend', contractText: invalidContract, compact: true });
  assert.strictEqual(noTaskCompact.ok, false);
  assert.match(noTaskCompact.error, /duplicate task ID/);
  const reviewerFull = cp.buildContextPack({ role: 'reviewer', contractText: invalidContract, compact: false });
  assert.strictEqual(reviewerFull.ok, false);
  assert.match(reviewerFull.error, /duplicate task ID/);

  // Unknown requested task / missing section 12 for a role that does not require it
  const unknownTask = cp.buildContextPack({ role: 'backend', contractText: v4Contract(), tasks: ['T99'] });
  assert.strictEqual(unknownTask.ok, false);
  assert.match(unknownTask.error, /Requested task\(s\) not found in section 12 Task graph: T99/);
  const missingSection = cp.buildContextPack({ role: 'specialist', contractText: v4Contract({ includeSection12: false }), tasks: ['T1'] });
  assert.strictEqual(missingSection.ok, false);
  assert.match(missingSection.error, /TASK_GRAPH_INVALID: --task requested but contract section 12 is missing/);

  // Legacy section 12 without Task graph header/rows remains valid
  const legacy = cp.buildContextPack({ role: 'backend', contractText: sampleContract(), compact: true });
  assert.strictEqual(legacy.ok, true);
  assert.match(legacy.markdown, /T1: Implement GET \/health\./);

  // Specialist dependencies are not mistaken for task graph rows
  const specialistOnly = cp.parseTaskGraphSection([
    'Specialist dependencies:',
    '- researcher | ui-ux-spec | no task rows here',
  ].join('\n'));
  assert.strictEqual(specialistOnly.ok, true);
  assert.strictEqual(specialistOnly.legacy, true);
  assert.deepStrictEqual(specialistOnly.tasks, []);
});

test('context-pack.js opt-in profiling: default execution leaves stderr empty and stdout is markdown', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-prof-default-'));
  try {
    const out = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md'), '--cache-dir', tmp], { encoding: 'utf8' });
    assert.strictEqual(out.status, 0, out.stderr);
    assert.strictEqual(out.stderr, '');
    assert.ok(String(out.stdout).startsWith('# Context pack: backend'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('context-pack.js opt-in profiling: SHIP_FEATURE_PROFILE=1 emits structured JSON to stderr, stdout unchanged', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-prof-enabled-'));
  try {
    const out = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md'), '--cache-dir', tmp], { encoding: 'utf8', env: { ...process.env, SHIP_FEATURE_PROFILE: '1' } });
    assert.strictEqual(out.status, 0, out.stderr);
    const profile = JSON.parse(out.stderr);
    assert.strictEqual(profile.schemaVersion, 1);
    assert.strictEqual(profile.command, 'context-pack-build');
    assert.ok(Number.isFinite(profile.durationMs) && profile.durationMs >= 0);
    assert.ok(profile.phases);
    for (const [name, value] of Object.entries(profile.phases)) {
      assert.ok(Number.isFinite(value) && value >= 0, `phase ${name} must be finite non-negative, got ${value}`);
    }
    assert.ok(profile.cache);
    assert.strictEqual(profile.cache.enabled, true);
    assert.strictEqual(String(out.stdout).startsWith('# Context pack: backend'), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('context-pack.js opt-in profiling: does not leak contract content or absolute private paths', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-prof-secret-'));
  try {
    const out = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md'), '--cache-dir', tmp], { encoding: 'utf8', env: { ...process.env, SHIP_FEATURE_PROFILE: '1' } });
    assert.strictEqual(out.status, 0, out.stderr);
    const stderrText = String(out.stderr);
    assert.ok(!stderrText.includes('Paginated Items API'), 'stderr must not contain contract content');
    assert.ok(!stderrText.includes(os.homedir()), 'stderr must not contain home directory');
    assert.ok(!stderrText.includes('/Users/'), 'stderr must not contain absolute user paths');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('context-pack.js opt-in profiling: disabled has no stderr output (negligible overhead)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-prof-disabled-'));
  try {
    const out = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md'), '--cache-dir', tmp], { encoding: 'utf8' });
    assert.strictEqual(out.status, 0, out.stderr);
    assert.strictEqual(out.stderr, '');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('context-pack cache: a cached build never uses locale collation (its first use costs ms per process)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-collation-'));
  roots.push(dir);
  const original = String.prototype.localeCompare;
  let calls = 0;
  String.prototype.localeCompare = function counted(...args) { calls += 1; return original.apply(this, args); };
  try {
    const build = () => cp.buildContextPack({
      role: 'backend',
      contractText: fs.readFileSync(path.join(FIXTURE_DIR, 'contract.md'), 'utf8'),
      workspaceDir: path.join(FIXTURE_DIR, 'workspace'),
      cacheDir: dir,
    });
    assert.strictEqual(build().adaptive.reusedArtifacts.length, 3, 'several artifacts, so a sort comparison really happens');
    assert.strictEqual(build().cacheHit, true);
  } finally {
    String.prototype.localeCompare = original;
  }
  assert.strictEqual(calls, 0);
});

test('context-pack cache: an entry with altered metadata is a miss even when its markdown is intact', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cp-entry-'));
  roots.push(dir);
  const build = () => cp.buildContextPack({ role: 'backend', contractText: sampleContract(), cacheDir: dir });
  const first = build();
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  const healthy = fs.readFileSync(file, 'utf8');
  for (const mutate of [
    (e) => { e.budgetStatus = 'EXCEEDED'; },
    (e) => { e.adaptive.tasks = ['T99']; },
    (e) => { delete e.entryDigest; },
  ]) {
    const entry = JSON.parse(healthy);
    mutate(entry);
    fs.writeFileSync(file, JSON.stringify(entry), 'utf8');
    const rebuilt = buildUntilStored(build, 'ENTRY_HASH_MISMATCH');
    assert.strictEqual(rebuilt.budgetStatus, first.budgetStatus);
    assert.deepStrictEqual(rebuilt.adaptive.tasks, first.adaptive.tasks);
    assert.strictEqual(build().cacheHit, true, 'the rebuilt entry is healthy again');
  }
});

test('context-pack.js opt-in profiling: task graph validation time is reported', () => {
  const out = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md')], { encoding: 'utf8', env: { ...process.env, SHIP_FEATURE_PROFILE: '1' } });
  assert.strictEqual(out.status, 0, out.stderr);
  assert.ok(Number.isFinite(JSON.parse(out.stderr).phases.taskGraphValidationMs));
});

function packOut(args) {
  return spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md'), ...args], { encoding: 'utf8' });
}
function tmpRoot(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

test('context-pack.js build --out creates the pack, prints one receipt that matches the file, and sets private permissions', () => {
  const dir = tmpRoot('sf-cp-out-');
  const outFile = path.join(dir, 'packs', 'backend.md');
  const inline = packOut([]);
  const out = packOut(['--out', outFile]);
  assert.strictEqual(out.status, 0, out.stderr);
  assert.strictEqual(fs.readFileSync(outFile, 'utf8'), inline.stdout);
  assert.strictEqual(out.stdout.trim().split('\n').length, 1);
  const receipt = JSON.parse(out.stdout);
  assert.deepStrictEqual(Object.keys(receipt), ['ok', 'role', 'out', 'bytes', 'sha256', 'budgetStatus', 'artifactStatus', 'markdownDigest']);
  assert.strictEqual(receipt.out, outFile);
  assert.strictEqual(receipt.bytes, fs.statSync(outFile).size);
  assert.strictEqual(receipt.bytes, Buffer.byteLength(inline.stdout, 'utf8'));
  assert.strictEqual(receipt.markdownDigest, `sha256:${cp.sha256Hex(fs.readFileSync(outFile, 'utf8'))}`);
  assert.strictEqual(receipt.sha256, receipt.markdownDigest.slice(7, 19));
  assert.deepStrictEqual(fs.readdirSync(path.dirname(outFile)), ['backend.md'], 'no temp file is left behind');
  if (process.platform !== 'win32') {
    assert.strictEqual(fs.statSync(outFile).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.dirname(outFile)).mode & 0o777, 0o700);
  }
});

test('context-pack.js build --out never replaces anything: contract, source, another pack, or a pack-looking file', () => {
  const dir = tmpRoot('sf-cp-out-guard-');
  const contract = path.join(dir, 'task-contract.md');
  fs.copyFileSync(path.join(FIXTURE_DIR, 'contract.md'), contract);
  const lookalike = path.join(dir, 'old-pack.md');
  fs.writeFileSync(lookalike, '# Context pack: backend\nhand-written notes\n', 'utf8');
  const again = path.join(dir, 'again.md');
  assert.strictEqual(packOut(['--out', again]).status, 0);
  const snapshot = (f) => fs.readFileSync(f, 'utf8');
  for (const target of [contract, lookalike, again]) {
    const before = snapshot(target);
    const out = spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', contract, '--out', target], { encoding: 'utf8' });
    assert.strictEqual(out.status, 1, target);
    assert.strictEqual(out.stdout, '');
    assert.match(out.stderr, /Refusing to overwrite/);
    assert.strictEqual(snapshot(target), before, 'content is unchanged');
  }
});

test('context-pack.js build --out refuses a symlink destination, dangling or not, and leaves its target alone', (t) => {
  const dir = tmpRoot('sf-cp-out-link-');
  const victim = path.join(dir, 'victim.txt');
  fs.writeFileSync(victim, 'keep me', 'utf8');
  const link = path.join(dir, 'link.md');
  const dangling = path.join(dir, 'dangling.md');
  try {
    fs.symlinkSync(victim, link);
    fs.symlinkSync(path.join(dir, 'nowhere.txt'), dangling);
  } catch (error) {
    t.skip(`symlinks unavailable: ${error.code}`);
    return;
  }
  for (const target of [link, dangling]) {
    const out = packOut(['--out', target]);
    assert.strictEqual(out.status, 1, target);
    assert.match(out.stderr, /symbolic link/);
  }
  assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'keep me');
  assert.strictEqual(fs.existsSync(path.join(dir, 'nowhere.txt')), false, 'a dangling link is not followed to create its target');
});

test('context-pack.js build --out-dir creates a unique pack per call and --out with --out-dir is rejected', () => {
  const dir = tmpRoot('sf-cp-outdir-');
  const packs = path.join(dir, 'packs');
  const first = JSON.parse(packOut(['--out-dir', packs]).stdout);
  const second = JSON.parse(packOut(['--out-dir', packs]).stdout);
  assert.notStrictEqual(first.out, second.out);
  assert.strictEqual(path.dirname(first.out), packs);
  assert.match(path.basename(first.out), /^context-pack-backend-[0-9a-f]{8}\.md$/);
  assert.strictEqual(fs.readFileSync(first.out, 'utf8'), fs.readFileSync(second.out, 'utf8'));
  assert.strictEqual(fs.readdirSync(packs).length, 2);
  const both = packOut(['--out', path.join(dir, 'x.md'), '--out-dir', packs]);
  assert.strictEqual(both.status, 1);
  assert.match(both.stderr, /either --out/);
});

test('context-pack.js build --out and --out-dir refuse a destination inside the workspace', () => {
  const ws = tmpRoot('sf-cp-out-ws-');
  fs.mkdirSync(path.join(ws, 'docs'));
  for (const args of [['--out', path.join(ws, 'docs', 'pack.md')], ['--out-dir', path.join(ws, 'docs')]]) {
    const out = packOut(['--workspace', ws, ...args]);
    assert.strictEqual(out.status, 1, args.join(' '));
    assert.match(out.stderr, /inside the workspace/);
  }
  assert.deepStrictEqual(fs.readdirSync(path.join(ws, 'docs')), []);
  // Without --workspace the command cannot know the workspace; the reference says so.
  assert.strictEqual(packOut(['--out', path.join(ws, 'docs', 'pack.md')]).status, 0);
});

test('context-pack.js build --out reports a write failure without a receipt and leaves no partial file', () => {
  const dir = tmpRoot('sf-cp-out-fail-');
  const blocker = path.join(dir, 'a-file');
  fs.writeFileSync(blocker, 'x', 'utf8');
  const out = packOut(['--out', path.join(blocker, 'pack.md')]);
  assert.strictEqual(out.status, 1);
  assert.strictEqual(out.stdout, '');
  assert.match(out.stderr, /Cannot (write|inspect)/);
  assert.deepStrictEqual(fs.readdirSync(dir), ['a-file']);
});

test('context-pack.js build --out: two racing creators cannot both win the same path', async () => {
  const dir = tmpRoot('sf-cp-out-race-');
  const target = path.join(dir, 'race.md');
  const run = () => new Promise((resolve) => {
    const child = require('node:child_process').spawn(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', path.join(FIXTURE_DIR, 'contract.md'), '--out', target], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('close', (status) => resolve({ status, stdout }));
  });
  const results = await Promise.all([run(), run(), run(), run()]);
  assert.strictEqual(results.filter((r) => r.status === 0).length, 1, 'exactly one creator succeeds');
  assert.deepStrictEqual(fs.readdirSync(dir), ['race.md']);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), packOut([]).stdout);
});

test('context-pack.js profiling: total duration is its own wall clock and early validation failures still emit a profile', () => {
  const run = (extra, env = { SHIP_FEATURE_PROFILE: '1' }) => spawnSync(process.execPath, [SCRIPT, 'build', ...extra], { encoding: 'utf8', env: { ...process.env, ...env } });
  const contract = path.join(FIXTURE_DIR, 'contract.md');
  const ok = run(['--role', 'backend', '--contract', contract]);
  const okProfile = JSON.parse(ok.stderr);
  assert.strictEqual(okProfile.ok, true);
  const phaseSum = Object.values(okProfile.phases).reduce((a, b) => a + b, 0);
  assert.ok(okProfile.durationMs >= phaseSum - 0.01, 'wall time covers every phase');
  const bad = [
    ['unknown role', ['--role', 'nobody', '--contract', contract], 'UNKNOWN_ROLE'],
    ['invalid mode', ['--role', 'backend', '--contract', contract, '--mode', 'bogus'], 'INVALID_MODE'],
    ['missing AC', ['--role', 'backend', '--contract', contract, '--ac', 'AC-999'], 'AC_NOT_FOUND'],
    ['bad task graph request', ['--role', 'backend', '--contract', contract, '--task', 'T99'], 'TASK_GRAPH_INVALID'],
    ['bad artifact workspace', ['--role', 'backend', '--contract', contract, '--workspace', path.join(os.tmpdir(), 'sf-no-such-workspace-v59')], 'ARTIFACT_INVALID'],
  ];
  for (const [name, args, code] of bad) {
    const res = run(args);
    assert.strictEqual(res.status, 1, name);
    const lines = res.stderr.trim().split('\n');
    const profile = JSON.parse(lines[0]);
    assert.strictEqual(profile.ok, false, name);
    assert.strictEqual(profile.failure, code, name);
    assert.ok(Number.isFinite(profile.durationMs) && profile.durationMs >= 0, name);
    assert.ok(!res.stderr.split('\n')[0].includes('sf-no-such-workspace'), 'profile carries a code, not paths');
    assert.strictEqual(res.stdout, '');
  }
  const bareContract = tmpRoot('sf-cp-prof-contract-');
  const tiny = path.join(bareContract, 'c.md');
  fs.writeFileSync(tiny, '# nothing\n', 'utf8');
  assert.strictEqual(JSON.parse(run(['--role', 'backend', '--contract', tiny]).stderr.split('\n')[0]).failure, 'CONTRACT_INVALID');
  const off = run(['--role', 'nobody', '--contract', contract], { SHIP_FEATURE_PROFILE: '' });
  assert.strictEqual(off.stderr.trim().split('\n').length, 1, 'disabled: only the normal error line, no profile');
  assert.ok(!off.stderr.includes('durationMs'));
});

test('context-pack.js profiling: cache hit, miss and write failure are reported', () => {
  const dir = tmpRoot('sf-cp-prof-cache-');
  const contract = path.join(FIXTURE_DIR, 'contract.md');
  const run = (cacheDir) => JSON.parse(spawnSync(process.execPath, [SCRIPT, 'build', '--role', 'backend', '--contract', contract, '--cache-dir', cacheDir], { encoding: 'utf8', env: { ...process.env, SHIP_FEATURE_PROFILE: '1' } }).stderr);
  const miss = run(dir);
  assert.deepStrictEqual([miss.cache.hit, miss.cache.missReason, miss.cache.writeStatus], [false, 'CACHE_NOT_FOUND', 'WRITTEN']);
  const hit = run(dir);
  assert.deepStrictEqual([hit.cache.hit, hit.cache.writeStatus], [true, 'HIT']);
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'x', 'utf8');
  assert.strictEqual(run(path.join(blocker, 'cache')).cache.writeStatus, 'FAILED');
});
