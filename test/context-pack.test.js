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
