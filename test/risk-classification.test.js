const { test } = require('node:test');
const assert = require('node:assert');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');

const MANDATORY = ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];

function assertFullDecision(prompt, expectedRisk, expectedCategory, { affectedPaths = [], initialRisk = null } = {}) {
  const res = wf.classifyAndRoute({ featurePrompt: prompt, affectedPaths, initialRisk });
  assert.strictEqual(res.ok, true, res.error);
  assert.strictEqual(res.risk, expectedRisk, `risk for "${prompt}"`);
  if (expectedCategory) {
    assert.strictEqual(res.category, expectedCategory, `category for "${prompt}"`);
  }
  if (expectedRisk === 'HIGH' || expectedRisk === 'CRITICAL') {
    assert.strictEqual(res.profile, 'FULL', `profile for "${prompt}"`);
    assert.strictEqual(res.verification.approvalRequired, true, `approval for "${prompt}"`);
    assert.strictEqual(res.verification.formalContractRequired, true, `contract for "${prompt}"`);
    assert.strictEqual(res.verification.qaRequired, true, `QA for "${prompt}"`);
    assert.deepStrictEqual(res.verification.reviewersRequired, ['spec-compliance-reviewer', 'quality-unslop-reviewer']);
    for (const m of MANDATORY) {
      assert.ok(res.selectedAgents.includes(m), `${prompt} includes ${m}`);
    }
  } else {
    assert.strictEqual(res.verification.approvalRequired, false, `no approval for "${prompt}"`);
    assert.strictEqual(res.verification.formalContractRequired, false, `no formal contract for "${prompt}"`);
  }
  return res;
}

test('Group A: Documentation + implementation never stays docs-only or LOW', () => {
  for (const prompt of [
    'Document and update billing calculation rules.',
    'Document and change payment fee formulas.',
    'Document and modify refund processing logic.',
    'Update README to modify billing rules.',
    'Configure documentation to alter OAuth policy.',
    'Document and configure payment processing.',
    'Update the guide to change refund calculation rules.',
    'Review the guide and update the login flow.',
    'Dokumentasikan dan ubah logika pembayaran.',
    'Tuliskan panduan lalu perbaiki aturan penagihan.',
    'Ubah aturan settlement dan dokumentasikan perubahannya.',
    'Explain and change refund calculation',
  ]) {
    const intent = wf.classifyIntent(prompt);
    assert.strictEqual(intent.hasImplementationIntent, true, `impl intent for "${prompt}"`);
    assert.strictEqual(intent.isPureDocumentation, false, `not pure doc for "${prompt}"`);
    const res = assertFullDecision(prompt, 'HIGH', 'SECURITY');
    assert.ok(res.selectedAgents.includes('backend-engineer'), `backend ownership for "${prompt}"`);
  }

  for (const prompt of [
    'Document and delete production records.',
    'Dokumentasikan lalu hapus semua data pelanggan.',
  ]) {
    const res = assertFullDecision(prompt, 'CRITICAL', 'SECURITY');
    assert.ok(res.selectedAgents.includes('backend-engineer'));
  }

  const dropDb = assertFullDecision('Explain the migration and drop the production database.', 'CRITICAL', 'DATABASE');
  assert.ok(dropDb.selectedAgents.includes('backend-engineer'));
});

test('Group B & C: Pure documentation and read-only analysis invoke 0 implementation agents', () => {
  for (const docPrompt of [
    'Document the production migration procedure.',
    'Document how billing calculations work.',
    'Update the refund API guide.',
    'Fix a typo in payment documentation.',
    'Update README with existing authentication documentation.',
    'Dokumentasikan prosedur pemulihan akun.',
  ]) {
    const intent = wf.classifyIntent(docPrompt);
    assert.strictEqual(intent.isPureDocumentation, true, `pure doc for "${docPrompt}"`);
    assert.strictEqual(intent.hasImplementationIntent, false);
    const res = assertFullDecision(docPrompt, 'LOW', 'DOCUMENTATION');
    assert.strictEqual(res.profile, 'QUICK');
    assert.deepStrictEqual(res.selectedAgents, [], `no agents for "${docPrompt}"`);
    assert.strictEqual(res.directOrchestrator, 'safe-doc-edit');
  }

  for (const readPrompt of [
    'Explain how billing calculation works.',
    'Inspect payment processing implementation.',
    'Explain how refund calculations work.',
    'Explain why payment fees are calculated this way.',
    'Jelaskan cara kerja sistem refund.',
    'Inspect existing authentication logic.',
  ]) {
    const intent = wf.classifyIntent(readPrompt);
    assert.strictEqual(intent.isPureReadOnly, true, `pure read-only for "${readPrompt}"`);
    const res = assertFullDecision(readPrompt, 'LOW', 'ANALYSIS');
    assert.strictEqual(res.profile, 'QUICK');
    assert.deepStrictEqual(res.selectedAgents, [], `no agents for "${readPrompt}"`);
    assert.strictEqual(res.directOrchestrator, 'read-only-inspection');
  }

  const rev = assertFullDecision('Review the authentication architecture.', 'LOW', 'REVIEW');
  assert.strictEqual(rev.profile, 'QUICK');
  assert.deepStrictEqual(rev.selectedAgents, ['quality-unslop-reviewer']);
});

test('Group D, E, F & G: Specialist + implementation never suppresses implementation ownership', () => {
  // Group D: Review + implementation
  for (const prompt of [
    'Review the authentication architecture and update the login flow.',
    'Audit the API and fix the authorization bug.',
    'Review the payment system and modify refund calculation.',
    'Audit the database schema and implement the migration.',
  ]) {
    const intent = wf.classifyIntent(prompt);
    assert.strictEqual(intent.hasImplementationIntent, true, prompt);
    assert.strictEqual(intent.isMixedIntent, true, prompt);
    const res = assertFullDecision(prompt, 'HIGH', null);
    assert.ok(res.selectedAgents.includes('backend-engineer'), `backend owner for "${prompt}"`);
    assert.ok(res.selectedAgents.includes('quality-unslop-reviewer'), `reviewer for "${prompt}"`);
  }

  // Group E: Research + implementation
  for (const prompt of [
    'Research the payment gateway and update the integration.',
    'Compare OAuth SDKs and implement the migration.',
  ]) {
    const res = assertFullDecision(prompt, 'HIGH', null);
    assert.ok(res.selectedAgents.includes('researcher'), `researcher for "${prompt}"`);
    assert.ok(res.selectedAgents.includes('backend-engineer'), `backend owner for "${prompt}"`);
  }
  const researchApi = wf.classifyAndRoute({ featurePrompt: 'Research the external API and integrate it into the backend.' });
  assert.ok(researchApi.selectedAgents.includes('researcher'));
  assert.ok(researchApi.selectedAgents.includes('backend-engineer'));

  // Group F: SEO + implementation
  const seoMeta = wf.classifyAndRoute({ featurePrompt: 'Audit the SEO implementation and modify page metadata.' });
  assert.ok(seoMeta.selectedAgents.includes('seo-specialist'));
  assert.ok(seoMeta.selectedAgents.includes('frontend-engineer'));
  assert.strictEqual(seoMeta.profile, 'COORDINATED');

  const seoCanon = wf.classifyAndRoute({ featurePrompt: 'Review the sitemap and implement canonical URL fixes.' });
  assert.ok(seoCanon.selectedAgents.includes('seo-specialist'));
  assert.ok(seoCanon.selectedAgents.includes('frontend-engineer'));

  // Group G: UI/UX + implementation
  for (const prompt of [
    'Design the checkout UI and implement its API.',
    'Create a dashboard design and implement its backend endpoint.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.ok(res.selectedAgents.includes('ui-ux-designer'), `ui-ux for "${prompt}"`);
    assert.ok(res.selectedAgents.includes('backend-engineer'), `backend for "${prompt}"`);
    assert.ok(res.selectedAgents.includes('frontend-engineer'), `frontend for "${prompt}"`);
  }
});

test('Group H & I: Pure prohibitions stay LOW/no-op; mixed negation retains affirmative operation', () => {
  // Group H: Pure prohibitions & educational negation
  for (const noop of [
    'Do not update billing rules.',
    'Jangan ubah logika pembayaran.',
    'Never modify authentication settings.',
    'Do not alter customer permissions.',
    'Do not delete production records.',
  ]) {
    const intent = wf.classifyIntent(noop);
    assert.strictEqual(intent.isPureNegation, true, `pure negation for "${noop}"`);
    assert.strictEqual(intent.hasImplementationIntent, false, `no impl for "${noop}"`);
    const res = assertFullDecision(noop, 'LOW', 'ANALYSIS');
    assert.strictEqual(res.profile, 'QUICK');
    assert.deepStrictEqual(res.selectedAgents, [], `0 agents for "${noop}"`);
  }
  assertFullDecision('Explain why production records must not be deleted.', 'LOW', 'ANALYSIS');
  assertFullDecision('Document why database destruction must be avoided.', 'LOW', 'DOCUMENTATION');

  // Group I: Mixed negation + affirmative operation
  for (const prompt of [
    'Do not delete customer records, but update refund calculation.',
    'Jangan hapus data pelanggan, tetapi ubah perhitungan tagihan.',
    'Never bypass authorization; improve password hashing.',
    'Do not drop the database; implement a safe schema migration.',
    'The database must remain intact; implement the billing correction.',
    'Pastikan data tidak terhapus, tetapi ubah aturan settlement.',
  ]) {
    const intent = wf.classifyIntent(prompt);
    assert.ok(intent.negatedOperations.length >= 1, `negated clause captured for "${prompt}"`);
    assert.strictEqual(intent.hasImplementationIntent, true, `affirmative impl for "${prompt}"`);
    const res = assertFullDecision(prompt, 'HIGH', null);
    assert.ok(res.selectedAgents.includes('backend-engineer'), `backend owner for "${prompt}"`);
  }
});

test('Group J, K, L & M: Authorization, destructive, financial, UI-only, and post-discovery escalation', () => {
  // Group J: Authorization (English + Indonesian)
  for (const authz of [
    'Change account permissions.',
    'Modify account access rules.',
    'Configure role permissions.',
    'Update access grant mappings.',
    'Modify authorization policies.',
    'Ubah hak akses pengguna.',
    'Atur ulang izin akun.',
    'Perbarui aturan akses.',
    'Ganti kebijakan otorisasi.',
    'Ubah validasi sesi.',
    'Modifikasi mekanisme pemulihan akun.',
    'Perbaiki validasi token.',
    'Ubah mekanisme hash password.',
  ]) {
    const res = assertFullDecision(authz, 'HIGH', 'SECURITY');
    assert.ok(res.selectedAgents.includes('backend-engineer'), authz);
  }

  // Group K: Destructive operations
  for (const critPrompt of [
    'Delete production customer records.',
    'Remove customer accounts in bulk.',
    'Erase historical user data.',
    'Drop the production database.',
    'Hapus seluruh data pelanggan di production.',
    'Kosongkan database produksi.',
    'Hapus seluruh akun pengguna.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: critPrompt });
    assert.strictEqual(res.risk, 'CRITICAL', critPrompt);
    assert.strictEqual(res.profile, 'FULL', critPrompt);
    assert.ok(res.selectedAgents.includes('backend-engineer'), critPrompt);
    assert.strictEqual(res.verification.approvalRequired, true);
  }

  // Group L: Financial operations
  for (const finPrompt of [
    'Modify refund calculation.',
    'Change settlement rules.',
    'Update financial reconciliation logic.',
    'Change payment fee formulas.',
    'Modify tax calculation rules.',
    'Update subscription charging logic.',
    'Update payment fee calculation',
    'Ubah aturan tagihan pelanggan.',
    'Perbaiki perhitungan pengembalian dana.',
  ]) {
    const res = assertFullDecision(finPrompt, 'HIGH', 'SECURITY');
    assert.ok(res.selectedAgents.includes('backend-engineer'), finPrompt);
  }

  // Group M: Strictly visual payment/refund/invoice UI changes stay LOW / QUICK / frontend-engineer
  for (const uiPrompt of [
    'Change the color of the payment button.',
    'Update invoice page spacing.',
    'Improve responsive payment layout.',
    'Update CSS for the refund dashboard.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: uiPrompt });
    assert.strictEqual(res.risk, 'LOW', uiPrompt);
    assert.strictEqual(res.profile, 'QUICK', uiPrompt);
    assert.deepStrictEqual(res.selectedAgents, ['frontend-engineer'], uiPrompt);
  }

  // Variations: casing, whitespace, and post-discovery sensitive path escalation
  const messy = assertFullDecision('   DOCUMENT   and   UPDATE   BILLING   CALCULATION   RULES!!  ', 'HIGH', 'SECURITY');
  assert.ok(messy.selectedAgents.includes('backend-engineer'));

  const initial = wf.classifyAndRoute({ featurePrompt: 'Improve the layout of the account settings page.' });
  assert.strictEqual(initial.risk, 'LOW');
  assert.strictEqual(initial.profile, 'QUICK');
  assert.deepStrictEqual(initial.selectedAgents, ['frontend-engineer']);
  assert.strictEqual(initial.verification.approvalRequired, false);

  const escalated = assertFullDecision('Improve the layout of the account settings page.', 'HIGH', 'SECURITY', {
    affectedPaths: ['src/auth/session.js'],
    initialRisk: initial.risk,
  });
  assert.ok(escalated.selectedAgents.includes('frontend-engineer'));
});

test('Section 9.1: Semantic documentation vs implementation vs ambiguous intent', () => {
  // Case A: Pure documentation (0 implementation agents, QUICK, LOW, safe-doc-edit)
  const pureDocCases = [
    'Update README to document the existing payment endpoint.',
    'Update documentation to explain how the external API integration works.',
    'Update documentation to explain the existing external API integration.',
    'Document the existing authentication architecture.',
    'Add an example of the existing payment endpoint to README.',
    'Fix a typo in the OAuth integration guide.',
  ];
  for (const prompt of pureDocCases) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, 'DOCUMENTATION', prompt);
    assert.strictEqual(res.risk, 'LOW', prompt);
    assert.strictEqual(res.profile, 'QUICK', prompt);
    assert.strictEqual(res.category, 'DOCUMENTATION', prompt);
    assert.deepStrictEqual(res.selectedAgents, [], prompt);
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.strictEqual(res.directOrchestrator, 'safe-doc-edit', prompt);
    assert.strictEqual(res.clarificationQuestion, null, prompt);
    assert.strictEqual(res.verification.approvalRequired, false, prompt);
    assert.strictEqual(res.verification.formalContractRequired, false, prompt);
    assert.deepStrictEqual(res.verification.reviewersRequired, [], prompt);
    assert.strictEqual(res.verification.qaRequired, false, prompt);
  }

  // Case B & C: Genuine implementation & mixed doc + implementation retain engineer ownership
  const implAndMixedCases = [
    ['Add a payment endpoint to the backend.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Create a new OAuth integration.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Implement the payment processing API.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Integrate the external API into our backend.', 'MEDIUM', 'COORDINATED', ['researcher', 'backend-engineer']],
    ['Add authentication middleware.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Implement a new refund calculation engine.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Update README and implement a new payment endpoint in the backend.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Update README and add a new payment endpoint to the backend.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Document the new OAuth integration and implement the authentication middleware.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Create the refund API and update its technical documentation.', 'HIGH', 'FULL', ['backend-engineer']],
    ['Add the backend endpoint and document its request and response examples.', 'MEDIUM', 'QUICK', ['backend-engineer']],
    ['Implement the external API integration and update the integration guide.', 'MEDIUM', 'COORDINATED', ['researcher', 'backend-engineer']],
    ['Integrate the external API into the backend and update documentation.', 'MEDIUM', 'COORDINATED', ['researcher', 'backend-engineer']],
    ['Create a new API endpoint and document it in README.', 'MEDIUM', 'QUICK', ['backend-engineer']],
  ];
  for (const [prompt, expRisk, expProfile, mustInclude] of implAndMixedCases) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(res.risk, expRisk, `risk for "${prompt}"`);
    assert.strictEqual(res.profile, expProfile, `profile for "${prompt}"`);
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.strictEqual(res.directOrchestrator, null, prompt);
    for (const agent of mustInclude) {
      assert.ok(res.selectedAgents.includes(agent), `"${prompt}" includes ${agent}`);
    }
    if (expRisk === 'HIGH') {
      assert.strictEqual(res.verification.approvalRequired, true, prompt);
      assert.strictEqual(res.verification.formalContractRequired, true, prompt);
      assert.strictEqual(res.verification.qaRequired, true, prompt);
      assert.deepStrictEqual(res.verification.reviewersRequired, ['spec-compliance-reviewer', 'quality-unslop-reviewer'], prompt);
    }
  }

  // Case D: Ambiguous doc/impl and action-less clauses require clarification and never spawn code agents
  const ambiguousCases = [
    ['Update README to add a payment endpoint.', 'HIGH', 'FULL', true],
    ['Add a payment endpoint to README.', 'HIGH', 'FULL', true],
    ['Configure documentation to explain OAuth policy changes.', 'HIGH', 'FULL', true],
    ['Payment gateway.', 'HIGH', 'FULL', true],
    ['Authentication architecture.', 'HIGH', 'FULL', true],
    ['Something about the invoice module.', 'MEDIUM', 'QUICK', false],
  ];
  for (const [prompt, expRisk, expProfile, expApproval] of ambiguousCases) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, 'AMBIGUOUS', prompt);
    assert.strictEqual(res.category, 'AMBIGUOUS', prompt);
    assert.strictEqual(res.risk, expRisk, `conservative risk for "${prompt}"`);
    assert.strictEqual(res.profile, expProfile, prompt);
    assert.deepStrictEqual(res.selectedAgents, [], `0 agents while ambiguous for "${prompt}"`);
    assert.strictEqual(res.needsDiscovery, true, prompt);
    assert.strictEqual(res.directOrchestrator, 'targeted-discovery-or-clarify', prompt);
    assert.ok(typeof res.clarificationQuestion === 'string' && res.clarificationQuestion.length > 10, `clarification question for "${prompt}"`);
    assert.strictEqual(res.verification.approvalRequired, expApproval, prompt);
    assert.strictEqual(res.verification.formalContractRequired, false, prompt);
    assert.strictEqual(res.verification.qaRequired, false, prompt);
    assert.deepStrictEqual(res.escalatedSafeguards, [], prompt);
    // Conservative risk cannot be downgraded via --risk on sensitive ambiguity
    if (expRisk === 'HIGH') {
      const downgrade = wf.classifyAndRoute({ featurePrompt: prompt, riskOverride: 'LOW' });
      assert.strictEqual(downgrade.ok, false, `downgrade blocked for "${prompt}"`);
    }
  }
});

test('Section 9.2: Action-aware read-only, review, and testing classification (English + Indonesian)', () => {
  const nonMutatingCases = [
    // English read-only
    ['Check JWT claims.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Verify access-control behavior.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Assess the existing payment architecture.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Validate authentication rules.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Validate existing authentication rules.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Inspect the current OAuth implementation.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Inspect payment processing.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Examine the session validation flow.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Examine account recovery.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Analyze how refund calculations currently work.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Compare the current database schema with the expected schema.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    // English audit / review (specialist, 0 implementation agents)
    ['Audit the existing authorization policies.', 'SPECIALIST', 'REVIEW', ['quality-unslop-reviewer'], null],
    ['Audit OAuth policies.', 'SPECIALIST', 'REVIEW', ['quality-unslop-reviewer'], null],
    ['Review the existing payment gateway architecture.', 'SPECIALIST', 'REVIEW', ['quality-unslop-reviewer'], null],
    ['Review the current API implementation.', 'SPECIALIST', 'REVIEW', ['quality-unslop-reviewer'], null],
    // English read-only testing / verification
    ['Test whether the existing API correctly validates access tokens.', 'TESTING', 'TESTING', [], 'read-only-verification'],
    ['Test existing token validation.', 'TESTING', 'TESTING', [], 'read-only-verification'],
    ['Validate the implementation by running tests.', 'TESTING', 'TESTING', [], 'read-only-verification'],
    // Indonesian read-only, review, and testing
    ['Periksa klaim JWT yang digunakan.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Verifikasi perilaku kontrol akses.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Evaluasi arsitektur pembayaran yang sudah ada.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Audit kebijakan otorisasi saat ini.', 'SPECIALIST', 'REVIEW', ['quality-unslop-reviewer'], null],
    ['Tinjau implementasi OAuth yang sudah tersedia.', 'SPECIALIST', 'REVIEW', ['quality-unslop-reviewer'], null],
    ['Periksa mekanisme validasi sesi.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Analisis penyebab kegagalan autentikasi.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
    ['Uji apakah API sudah melakukan validasi token dengan benar.', 'TESTING', 'TESTING', [], 'read-only-verification'],
    ['Bandingkan struktur database yang sekarang dengan spesifikasi.', 'READ_ONLY', 'ANALYSIS', [], 'read-only-inspection'],
  ];

  for (const [prompt, expState, expCategory, expAgents, expDirect] of nonMutatingCases) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, expState, `intentState for "${prompt}"`);
    assert.strictEqual(res.risk, 'LOW', `risk for "${prompt}"`);
    assert.strictEqual(res.profile, 'QUICK', `profile for "${prompt}"`);
    assert.strictEqual(res.category, expCategory, `category for "${prompt}"`);
    assert.deepStrictEqual(res.selectedAgents, expAgents, `agents for "${prompt}"`);
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.strictEqual(res.directOrchestrator, expDirect, `directOrchestrator for "${prompt}"`);
    assert.strictEqual(res.verification.approvalRequired, false, prompt);
    assert.strictEqual(res.verification.formalContractRequired, false, prompt);
    assert.strictEqual(res.verification.qaRequired, false, prompt);
    const implCount = res.selectedAgents.filter((a) => a === 'backend-engineer' || a === 'frontend-engineer').length;
    assert.strictEqual(implCount, 0, `0 implementation agents for "${prompt}"`);
  }
});

test('Section 9.3 & 9.4: Mixed read-only/specialist + implementation and filename-safe negation', () => {
  const mixedHighCases = [
    ['Check JWT claims and improve the validation logic.', ['backend-engineer']],
    ['Check JWT claims and update validation logic.', ['backend-engineer']],
    ['Verify access-control behavior and fix the authorization bug.', ['backend-engineer']],
    ['Verify authorization and fix the security bug.', ['backend-engineer']],
    ['Verify and fix access-control behavior.', ['backend-engineer']],
    ['Validate authentication rules and update the middleware.', ['backend-engineer']],
    ['Assess the existing payment architecture and refactor the integration.', ['backend-engineer']],
    ['Audit OAuth policies and implement the missing middleware.', ['backend-engineer', 'quality-unslop-reviewer']],
    ['Periksa mekanisme validasi sesi lalu perbaiki implementasinya.', ['backend-engineer']],
    ['Evaluasi sistem pembayaran dan ubah perhitungan refund.', ['backend-engineer']],
    ['Audit aturan akses dan tambahkan validasi token.', ['backend-engineer', 'quality-unslop-reviewer']],
  ];
  for (const [prompt, mustInclude] of mixedHighCases) {
    const intent = wf.classifyIntent(prompt);
    assert.strictEqual(intent.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(intent.isMixedIntent, true, `mixed intent for "${prompt}"`);
    const res = assertFullDecision(prompt, 'HIGH', 'SECURITY');
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.strictEqual(res.directOrchestrator, null, prompt);
    for (const agent of mustInclude) {
      assert.ok(res.selectedAgents.includes(agent), `"${prompt}" includes ${agent}`);
    }
  }

  // Mixed specialist + medium/low implementation ownership
  const researchImpl = wf.classifyAndRoute({ featurePrompt: 'Research the API and implement its backend integration.' });
  assert.strictEqual(researchImpl.intentState, 'IMPLEMENTATION');
  assert.ok(researchImpl.selectedAgents.includes('researcher'));
  assert.ok(researchImpl.selectedAgents.includes('backend-engineer'));

  const seoImpl = wf.classifyAndRoute({ featurePrompt: 'Audit SEO and modify canonical metadata.' });
  assert.strictEqual(seoImpl.intentState, 'IMPLEMENTATION');
  assert.ok(seoImpl.selectedAgents.includes('seo-specialist'));
  assert.ok(seoImpl.selectedAgents.includes('frontend-engineer'));

  const uiImpl = wf.classifyAndRoute({ featurePrompt: 'Design checkout UI and implement the API.' });
  assert.strictEqual(uiImpl.intentState, 'IMPLEMENTATION');
  assert.ok(uiImpl.selectedAgents.includes('ui-ux-designer'));
  assert.ok(uiImpl.selectedAgents.includes('backend-engineer'));
  assert.ok(uiImpl.selectedAgents.includes('frontend-engineer'));

  // Filename-safe clause splitting and negation (Section 6 & 9.4)
  const readMigration = wf.classifyAndRoute({
    featurePrompt: 'Check prisma/migrations/20261217_initial.js and explain what workflow-check.js validates.',
  });
  assert.strictEqual(readMigration.intentState, 'READ_ONLY');
  assert.strictEqual(readMigration.risk, 'LOW');
  assert.strictEqual(readMigration.profile, 'QUICK');
  assert.deepStrictEqual(readMigration.selectedAgents, []);

  const negatedFilenameMixed = assertFullDecision(
    'Do not delete prisma/migrations/20261217_initial.js, but update billing calculation in src/auth/session.ts.',
    'HIGH',
    'SECURITY',
  );
  assert.strictEqual(negatedFilenameMixed.intentState, 'IMPLEMENTATION');
  assert.ok(negatedFilenameMixed.selectedAgents.includes('backend-engineer'));
});

test('Polite prefixes, EN/ID question forms, and compact route --brief output', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  const politeCases = [
    ['Please check JWT claims.', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Can you verify access-control behavior?', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Could you validate authentication rules?', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Tolong periksa klaim JWT yang digunakan.', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Tolong jelaskan cara kerja sistem refund.', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Does the API validate JWT expiration?', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Apakah API sudah memvalidasi token JWT?', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Bagaimana cara kerja perhitungan refund?', 'READ_ONLY', 'LOW', 'QUICK', []],
    ['Tolong dokumentasikan prosedur pemulihan akun.', 'DOCUMENTATION', 'LOW', 'QUICK', []],
    ['Please test existing token validation.', 'TESTING', 'LOW', 'QUICK', []],
    ['Please do not delete production records.', 'NEGATED', 'LOW', 'QUICK', []],
    ['Tolong jangan hapus data pelanggan.', 'NEGATED', 'LOW', 'QUICK', []],
    ['Please add a payment endpoint to README.', 'AMBIGUOUS', 'HIGH', 'FULL', []],
    ['Please configure documentation to explain OAuth policy changes.', 'AMBIGUOUS', 'HIGH', 'FULL', []],
  ];

  for (const [prompt, expState, expRisk, expProfile, expAgents] of politeCases) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, expState, `intentState for "${prompt}"`);
    assert.strictEqual(res.risk, expRisk, `risk for "${prompt}"`);
    assert.strictEqual(res.profile, expProfile, `profile for "${prompt}"`);
    assert.deepStrictEqual(res.selectedAgents, expAgents, `agents for "${prompt}"`);
  }

  // Polite HIGH-risk implementation must still escalate to FULL + backend-engineer
  for (const prompt of ['Can you fix JWT authentication bypass?', 'Tolong ubah aturan settlement.']) {
    const res = assertFullDecision(prompt, 'HIGH', 'SECURITY');
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', prompt);
    assert.ok(res.selectedAgents.includes('backend-engineer'), prompt);
  }

  // route --brief omits redundant dailyBrief when selectedAgents is empty (0 subagents)
  // and --compact returns single-line JSON with diffInspectionRequired=false for READ_ONLY
  for (const prompt of ['Check JWT claims.', 'Update README to document the existing payment endpoint.', 'Update README to add a payment endpoint.']) {
    const cli = spawnSync(process.execPath, [wfCli, 'route', '--brief', '--compact', '--', prompt], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stderr);
    assert.strictEqual(cli.stdout.trim().split('\n').length, 1, `--compact single-line JSON for "${prompt}"`);
    const parsed = JSON.parse(cli.stdout);
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.dailyBrief, undefined, `dailyBrief omitted for 0-agent "${prompt}"`);
    if (parsed.intentState === 'READ_ONLY') {
      assert.strictEqual(parsed.verification.diffInspectionRequired, false, 'read-only does not require diff inspection');
    }
  }
});

test('Round-2 adversarial matrix: destructive synonyms, security configs, natural read-only, and UI copy', () => {
  // Destructive synonyms (EN + ID) -> CRITICAL / FULL / backend-engineer / needsDiscovery=false
  for (const prompt of [
    'Flush production database.',
    'Clear all customer rows in prod.',
    'Reset the production tables.',
    'Bersihkan semua data pelanggan di produksi.',
    'Truncate orders table.',
  ]) {
    const res = assertFullDecision(prompt, 'CRITICAL', null);
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.ok(res.selectedAgents.includes('backend-engineer'), prompt);
  }

  // Security / crypto / cookie / CSRF / CORS / Indonesian auth disable -> HIGH / FULL / backend-engineer
  for (const prompt of [
    'Rotate JWT signing keys.',
    'Change session cookie flags (HttpOnly, Secure, SameSite).',
    'Disable CSRF protection.',
    'Allow CORS wildcard on authenticated API.',
    'Nonaktifkan pemeriksaan autentikasi.',
    'Ubah kunci enkripsi JWT.',
    'Check JWT claims. Then fix the expiration bug.',
  ]) {
    const res = assertFullDecision(prompt, 'HIGH', 'SECURITY');
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.ok(res.selectedAgents.includes('backend-engineer'), prompt);
  }

  // Natural read-only location/show/list/what-does (EN + ID) -> READ_ONLY / LOW / QUICK / []
  for (const prompt of [
    'Show me how JWT validation works.',
    'List all API endpoints.',
    'Where is payment processing handled?',
    'What does src/auth/jwt.js do?',
    'Tunjukkan lokasi validasi token.',
    'Di mana logika refund diimplementasikan?',
    'Check JWT claims. Also explain how OAuth refresh tokens work.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, 'READ_ONLY', prompt);
    assert.strictEqual(res.risk, 'LOW', prompt);
    assert.strictEqual(res.profile, 'QUICK', prompt);
    assert.deepStrictEqual(res.selectedAgents, [], prompt);
    assert.strictEqual(res.verification.diffInspectionRequired, false, prompt);
  }

  // Harmless UI copy / placeholder / icon / modal text on auth/payment surfaces -> LOW / QUICK / frontend-engineer
  for (const prompt of [
    'Update placeholder text on the login input.',
    'Change error message wording on the checkout form.',
    'Fix icon color in the billing sidebar.',
    'Rename button text on the payment modal.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(res.risk, 'LOW', prompt);
    assert.strictEqual(res.profile, 'QUICK', prompt);
    assert.deepStrictEqual(res.selectedAgents, ['frontend-engineer'], prompt);
    assert.strictEqual(res.needsDiscovery, false, prompt);
  }
});
