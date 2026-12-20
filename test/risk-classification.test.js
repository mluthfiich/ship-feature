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
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.strictEqual(res.directOrchestrator, 'clarification-required', prompt);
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

test('P0-A: Mixed ambiguous + affirmative intent never suppresses clarification or downgrades risk', () => {
  const mixedAmbiguous = [
    ['Update README to add a payment endpoint.', 1, 0, 'HIGH'],
    ['Update README to add a payment endpoint and modify refund calculation.', 1, 1, 'HIGH'],
    ['Modify refund calculation and update README to add a payment endpoint.', 1, 1, 'HIGH'],
    ['Update README to add a payment endpoint, configure documentation to explain OAuth policy changes, and fix null check in API handler.', 2, 1, 'HIGH'],
    ['Inspect auth logs, update README to add a payment endpoint, and fix null check in API handler.', 1, 1, 'HIGH'],
    ['Perbaiki validasi null dan update README to add a payment endpoint.', 1, 1, 'HIGH'],
    ['Do not delete production records; update README to add a payment endpoint and fix null check.', 1, 1, 'HIGH'],
  ];

  for (const [prompt, minAmbig, expAffCount, expRisk] of mixedAmbiguous) {
    const intent = wf.classifyIntent(prompt);
    assert.strictEqual(intent.requiresClarification, true, `requiresClarification for "${prompt}"`);
    assert.strictEqual(intent.intentState, 'AMBIGUOUS', `intentState for "${prompt}"`);
    assert.ok(intent.ambiguousOperations.length >= minAmbig, `ambiguousOperations for "${prompt}"`);
    assert.strictEqual(intent.affirmativeOperations.length, expAffCount, `preserved affirmative ops for "${prompt}"`);

    const routed = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(routed.ok, true, routed.error);
    assert.strictEqual(routed.requiresClarification, true, prompt);
    assert.strictEqual(routed.intentState, 'AMBIGUOUS', prompt);
    assert.strictEqual(routed.category, 'AMBIGUOUS', prompt);
    assert.strictEqual(routed.risk, expRisk, `risk not downgraded for "${prompt}"`);
    assert.strictEqual(routed.profile, 'FULL', prompt);
    assert.deepStrictEqual(routed.selectedAgents, [], `no executable agents while ambiguous for "${prompt}"`);
    assert.strictEqual(routed.verification.approvalRequired, true, prompt);
    assert.strictEqual(routed.verification.formalContractRequired, false, prompt);
    assert.strictEqual(routed.verification.qaRequired, false, prompt);
    assert.ok(typeof routed.clarificationQuestion === 'string' && routed.clarificationQuestion.length > 10, prompt);
    if (expAffCount > 0) {
      assert.strictEqual(routed.preservedOperations.length, expAffCount, `preservedOperations for "${prompt}"`);
    }
    // Risk override cannot downgrade unresolved ambiguity
    const downgrade = wf.classifyAndRoute({ featurePrompt: prompt, riskOverride: 'LOW' });
    assert.strictEqual(downgrade.ok, false, `downgrade blocked for "${prompt}"`);
  }
});

test('P0-B & Section 3C: MANUAL/FULL/HIGH cannot bypass ambiguity gate, and clarification recovers cleanly', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  const blockedManualCases = [
    ['--agent backend-engineer Update README to add a payment endpoint.', ['backend-engineer']],
    ['--agent frontend-engineer Update README to add a payment endpoint.', ['frontend-engineer']],
    ['--mode full --agent backend-engineer Update README to add a payment endpoint.', ['backend-engineer']],
    ['--agent researcher Update README to add a payment endpoint and modify refund calculation.', ['researcher']],
    ['--agents backend-engineer,qa-engineer Update README to add a payment endpoint.', ['backend-engineer', 'qa-engineer']],
  ];

  for (const [rawArgs, expPending] of blockedManualCases) {
    const parsed = wf.parseInvocation(rawArgs);
    assert.strictEqual(parsed.ok, true, parsed.error);
    const routed = wf.classifyAndRoute(parsed);
    assert.strictEqual(routed.ok, true, routed.error);
    assert.strictEqual(routed.requiresClarification, true, rawArgs);
    assert.strictEqual(routed.intentState, 'AMBIGUOUS', rawArgs);
    assert.strictEqual(routed.risk, 'HIGH', rawArgs);
    assert.strictEqual(routed.profile, 'FULL', rawArgs);
    assert.deepStrictEqual(routed.selectedAgents, [], `manual cannot bypass ambiguity for "${rawArgs}"`);
    assert.deepStrictEqual(routed.pendingAgents, expPending, `pendingAgents preserved for "${rawArgs}"`);
    assert.strictEqual(routed.verification.approvalRequired, true, rawArgs);
    assert.ok(typeof routed.clarificationQuestion === 'string' && routed.clarificationQuestion.length > 10, rawArgs);
  }

  // CLI route --brief --compact enforces the same manual ambiguity block
  const cliManual = spawnSync(
    process.execPath,
    [wfCli, 'route', '--brief', '--compact', '--', '--agent', 'backend-engineer', 'Update README to add a payment endpoint.'],
    { encoding: 'utf8' },
  );
  assert.strictEqual(cliManual.status, 0, cliManual.stderr);
  const cliJson = JSON.parse(cliManual.stdout);
  assert.strictEqual(cliJson.requiresClarification, true);
  assert.deepStrictEqual(cliJson.selectedAgents, []);
  assert.deepStrictEqual(cliJson.pendingAgents, ['backend-engineer']);
  assert.strictEqual(cliJson.dailyBrief, undefined);

  // Recovery Path 1: Clarification resolves ambiguous op as implementation (manual selection restored + governance intact)
  const recoveredImpl = wf.classifyAndRoute(wf.parseInvocation(
    '--agent backend-engineer Implement a new payment endpoint, update README, and modify refund calculation.',
  ));
  assert.strictEqual(recoveredImpl.ok, true);
  assert.strictEqual(recoveredImpl.requiresClarification, false);
  assert.strictEqual(recoveredImpl.intentState, 'IMPLEMENTATION');
  assert.strictEqual(recoveredImpl.risk, 'HIGH');
  assert.strictEqual(recoveredImpl.profile, 'FULL');
  assert.ok(recoveredImpl.selectedAgents.includes('backend-engineer'));
  for (const m of MANDATORY) assert.ok(recoveredImpl.selectedAgents.includes(m));
  assert.strictEqual(recoveredImpl.verification.approvalRequired, true);
  assert.strictEqual(recoveredImpl.pendingAgents, undefined);

  // Recovery Path 2: Clarification resolves ambiguous op as documentation while preserving unrelated implementation
  const recoveredMixedDoc = wf.classifyAndRoute(wf.parseInvocation(
    'Update README to document the existing payment endpoint and modify refund calculation.',
  ));
  assert.strictEqual(recoveredMixedDoc.ok, true);
  assert.strictEqual(recoveredMixedDoc.requiresClarification, false);
  assert.strictEqual(recoveredMixedDoc.intentState, 'IMPLEMENTATION');
  assert.strictEqual(recoveredMixedDoc.risk, 'HIGH');
  assert.ok(recoveredMixedDoc.selectedAgents.includes('backend-engineer'));
  assert.strictEqual(recoveredMixedDoc.verification.approvalRequired, true);

  // Recovery Path 3: Pure clarification as documentation or read-only
  const recoveredDocOnly = wf.classifyAndRoute(wf.parseInvocation('Update README to document the existing payment endpoint.'));
  assert.strictEqual(recoveredDocOnly.requiresClarification, false);
  assert.strictEqual(recoveredDocOnly.intentState, 'DOCUMENTATION');
  assert.strictEqual(recoveredDocOnly.risk, 'LOW');
  assert.deepStrictEqual(recoveredDocOnly.selectedAgents, []);
});

test('Section 3D & Section 4: Negation semantics and clause continuation audit (no silent clause drops)', () => {
  // Section 3D exact prompts
  const d1 = wf.classifyAndRoute({ featurePrompt: 'Do not modify the payment calculation. Inspect the payment calculation.' });
  assert.strictEqual(d1.intentState, 'READ_ONLY');
  assert.strictEqual(d1.risk, 'LOW');
  assert.deepStrictEqual(d1.selectedAgents, []);

  const d2Intent = wf.classifyIntent('Do not update the README, but implement the API endpoint.');
  assert.strictEqual(d2Intent.negatedOperations.length, 1);
  assert.strictEqual(d2Intent.documentationOperations.length, 0);
  const d2 = wf.classifyAndRoute({ featurePrompt: 'Do not update the README, but implement the API endpoint.' });
  assert.strictEqual(d2.intentState, 'IMPLEMENTATION');
  assert.strictEqual(d2.risk, 'MEDIUM');
  assert.deepStrictEqual(d2.selectedAgents, ['backend-engineer']);

  const d3 = wf.classifyAndRoute({ featurePrompt: "Don't implement the feature yet. First review the architecture." });
  assert.strictEqual(d3.intentState, 'SPECIALIST');
  assert.strictEqual(d3.risk, 'LOW');
  assert.deepStrictEqual(d3.selectedAgents, ['quality-unslop-reviewer']);

  const d4 = wf.classifyAndRoute({ featurePrompt: 'Jangan ubah kode, cukup analisis masalahnya.' });
  assert.strictEqual(d4.intentState, 'READ_ONLY');
  assert.strictEqual(d4.risk, 'LOW');
  assert.deepStrictEqual(d4.selectedAgents, []);

  const d5 = wf.classifyAndRoute({ featurePrompt: 'Jangan hanya dokumentasikan, implementasikan juga endpoint tersebut.' });
  assert.strictEqual(d5.intentState, 'IMPLEMENTATION');
  assert.strictEqual(d5.risk, 'MEDIUM');
  assert.deepStrictEqual(d5.selectedAgents, ['backend-engineer']);

  // Section 4 exact prompts
  const s41 = assertFullDecision('Inspect the authentication module and implement refresh-token rotation.', 'HIGH', 'SECURITY');
  assert.ok(s41.selectedAgents.includes('backend-engineer'));

  const s42 = assertFullDecision('Review the database schema, then add the missing migration.', 'HIGH', 'DATABASE');
  assert.ok(s42.selectedAgents.includes('backend-engineer'));
  assert.ok(s42.selectedAgents.includes('quality-unslop-reviewer'));

  const s43 = wf.classifyAndRoute({ featurePrompt: 'Check the API contract and update the backend implementation.' });
  assert.strictEqual(s43.intentState, 'IMPLEMENTATION');
  assert.strictEqual(s43.risk, 'MEDIUM');
  assert.deepStrictEqual(s43.selectedAgents, ['backend-engineer']);

  const s44 = assertFullDecision('Periksa struktur database kemudian buat migration yang diperlukan.', 'HIGH', 'DATABASE');
  assert.ok(s44.selectedAgents.includes('backend-engineer'));

  const s45 = wf.classifyAndRoute({ featurePrompt: 'Review UI and fix the broken navigation.' });
  assert.strictEqual(s45.intentState, 'IMPLEMENTATION');
  assert.strictEqual(s45.requiresClarification, false);
  assert.deepStrictEqual(s45.selectedAgents, ['frontend-engineer', 'quality-unslop-reviewer']);

  // Audit of lastBucket: clauses after ".", ";", ", then" are NEVER silently dropped
  for (const prompt of [
    'Inspect the payment module. Refresh-token rotation.',
    'Review the database schema, then missing migration.',
    'Check JWT claims; OAuth policy.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.requiresClarification, true, `must not silently drop clause in "${prompt}"`);
    assert.strictEqual(res.intentState, 'AMBIGUOUS', prompt);
    assert.strictEqual(res.risk, 'HIGH', prompt);
    assert.strictEqual(res.needsDiscovery, false, prompt);
    assert.strictEqual(res.directOrchestrator, 'clarification-required', prompt);
    assert.deepStrictEqual(res.selectedAgents, [], prompt);
  }
});

test('P1 Governance contract: ambiguity vs discovery separation, full operation preservation, and resumeAfterClarification', () => {
  // 1. Ambiguity uses directOrchestrator="clarification-required" & needsDiscovery=false,
  //    distinct from clear implementation with unknown module ("Fix the customer issue.")
  const clearUnknownModule = wf.classifyAndRoute({ featurePrompt: 'Fix the customer issue.' });
  assert.strictEqual(clearUnknownModule.requiresClarification, false);
  assert.strictEqual(clearUnknownModule.needsDiscovery, true);
  assert.strictEqual(clearUnknownModule.directOrchestrator, 'targeted-discovery-or-clarify');

  const manualUnknownModule = wf.classifyAndRoute(wf.parseInvocation('--agent backend-engineer Fix the customer issue.'));
  assert.strictEqual(manualUnknownModule.requiresClarification, false);
  assert.strictEqual(manualUnknownModule.needsDiscovery, false);
  assert.strictEqual(manualUnknownModule.directOrchestrator, null);
  assert.deepStrictEqual(manualUnknownModule.selectedAgents, ['backend-engineer']);

  // 2. Complete recoveryState preserves ALL non-ambiguous buckets + manual agents + mode + paths
  const complexMixed = wf.classifyAndRoute({
    featurePrompt: 'Inspect auth logs, do not delete production records, audit SEO canonical tags, update README to add a payment endpoint, and fix null check in API handler.',
    mode: 'lean',
    selectionMode: 'manual',
    selectedAgents: ['backend-engineer'],
    affectedPaths: ['src/api/orders.js'],
  });
  assert.strictEqual(complexMixed.requiresClarification, true);
  assert.strictEqual(complexMixed.needsDiscovery, false);
  assert.strictEqual(complexMixed.directOrchestrator, 'clarification-required');
  assert.deepStrictEqual(complexMixed.selectedAgents, []);
  assert.ok(complexMixed.recoveryState, 'recoveryState present');
  assert.strictEqual(complexMixed.recoveryState.mode, 'lean');
  assert.strictEqual(complexMixed.recoveryState.selectionMode, 'manual');
  assert.strictEqual(complexMixed.recoveryState.riskFloor, 'HIGH');
  assert.deepStrictEqual(complexMixed.recoveryState.pendingAgents, ['backend-engineer']);
  assert.deepStrictEqual(complexMixed.recoveryState.affectedPaths, ['src/api/orders.js']);
  assert.strictEqual(complexMixed.recoveryState.preservedIntent.readOnly.length, 1);
  assert.strictEqual(complexMixed.recoveryState.preservedIntent.negated.length, 1);
  assert.strictEqual(complexMixed.recoveryState.preservedIntent.specialist.length, 1);
  assert.strictEqual(complexMixed.recoveryState.preservedIntent.affirmative.length, 1);
  assert.strictEqual(complexMixed.recoveryState.unresolvedOperations.length, 1);

  // 3. Recovery as implementation restores manual agent + preserves all operations + enforces HIGH/FULL
  const resumedImpl = wf.resumeAfterClarification(
    complexMixed.recoveryState,
    'Implement the new payment endpoint and document it in README.',
  );
  assert.strictEqual(resumedImpl.ok, true, resumedImpl.error);
  assert.strictEqual(resumedImpl.requiresClarification, false);
  assert.strictEqual(resumedImpl.intentState, 'IMPLEMENTATION');
  assert.strictEqual(resumedImpl.mode, 'lean');
  assert.strictEqual(resumedImpl.risk, 'HIGH');
  assert.strictEqual(resumedImpl.profile, 'FULL');
  assert.ok(resumedImpl.selectedAgents.includes('backend-engineer'));
  for (const m of MANDATORY) assert.ok(resumedImpl.selectedAgents.includes(m));
  assert.strictEqual(resumedImpl.verification.approvalRequired, true);
  assert.deepStrictEqual(resumedImpl.affectedPaths, ['src/api/orders.js']);

  // 4. Recovery as pure documentation cleanly clears ambiguity without spawning coding agents
  const pureAmbig = wf.classifyAndRoute(wf.parseInvocation('--agent backend-engineer Update README to add a payment endpoint.'));
  assert.strictEqual(pureAmbig.requiresClarification, true);
  assert.strictEqual(pureAmbig.directOrchestrator, 'clarification-required');
  const resumedDoc = wf.resumeAfterClarification(
    pureAmbig.recoveryState,
    'Document the existing payment endpoint in README only.',
  );
  assert.strictEqual(resumedDoc.ok, true, resumedDoc.error);
  assert.strictEqual(resumedDoc.requiresClarification, false);
  assert.strictEqual(resumedDoc.intentState, 'DOCUMENTATION');
  assert.strictEqual(resumedDoc.risk, 'LOW');
  assert.strictEqual(resumedDoc.profile, 'QUICK');
  assert.deepStrictEqual(resumedDoc.selectedAgents, []);
  assert.strictEqual(resumedDoc.directOrchestrator, 'safe-doc-edit');

  // 5. Still-ambiguous clarification stays blocked and preserves monotonic riskFloor
  const stillAmbig = wf.resumeAfterClarification(pureAmbig.recoveryState, 'Something about the invoice module.');
  assert.strictEqual(stillAmbig.ok, true);
  assert.strictEqual(stillAmbig.requiresClarification, true);
  assert.strictEqual(stillAmbig.directOrchestrator, 'clarification-required');
  assert.strictEqual(stillAmbig.risk, 'HIGH', 'monotonic riskFloor preserved when still ambiguous');
  assert.deepStrictEqual(stillAmbig.selectedAgents, []);

  // 6. Fail-closed on empty/missing inputs
  assert.strictEqual(wf.resumeAfterClarification(null, 'clarify').ok, false);
  assert.strictEqual(wf.resumeAfterClarification(pureAmbig.recoveryState, '   ').ok, false);
});

test('P1/P2 Clarification recovery: short answers bound to unresolvedOperations, multi-round loops, order, dedup, and CLI clarify', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  // 1. Short doc-only replies ("document only", "docs only", "dokumentasi saja") bind to unresolved target
  const ambigDoc = wf.classifyAndRoute(wf.parseInvocation('--agent backend-engineer Update README to add a payment endpoint.'));
  for (const reply of ['document only', 'docs only', 'dokumentasi saja', 'README only']) {
    const res = wf.resumeAfterClarification(ambigDoc.recoveryState, reply);
    assert.strictEqual(res.ok, true, `${reply}: ${res.error}`);
    assert.strictEqual(res.requiresClarification, false, reply);
    assert.strictEqual(res.intentState, 'DOCUMENTATION', reply);
    assert.strictEqual(res.risk, 'LOW', reply);
    assert.strictEqual(res.profile, 'QUICK', reply);
    assert.deepStrictEqual(res.selectedAgents, [], reply);
    assert.match(res.resolvedPrompt, /payment endpoint/i, `binds target for "${reply}"`);
    assert.match(res.resolvedPrompt, /README/i, `binds doc target for "${reply}"`);
  }

  // 2. Short implementation / "both" replies bind to unresolved payment endpoint -> HIGH / FULL / backend-engineer
  for (const reply of ['both', 'keduanya', 'implement as well', 'implement', 'code + docs']) {
    const res = wf.resumeAfterClarification(ambigDoc.recoveryState, reply);
    assert.strictEqual(res.ok, true, `${reply}: ${res.error}`);
    assert.strictEqual(res.requiresClarification, false, reply);
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', reply);
    assert.strictEqual(res.risk, 'HIGH', `preserves HIGH risk for "${reply}"`);
    assert.strictEqual(res.profile, 'FULL', reply);
    assert.ok(res.selectedAgents.includes('backend-engineer'), reply);
    for (const m of MANDATORY) assert.ok(res.selectedAgents.includes(m), `${reply} includes ${m}`);
    assert.strictEqual(res.verification.approvalRequired, true, reply);
  }

  // 3. Pronoun-bound and read-only short replies on action-less sensitive topic ("Payment gateway.")
  const bareTopic = wf.classifyAndRoute({ featurePrompt: 'Payment gateway.' });
  assert.strictEqual(bareTopic.requiresClarification, true);
  for (const roReply of ['explain only', 'jelaskan saja', 'inspect it']) {
    const res = wf.resumeAfterClarification(bareTopic.recoveryState, roReply);
    assert.strictEqual(res.requiresClarification, false, roReply);
    assert.strictEqual(res.intentState, 'READ_ONLY', roReply);
    assert.strictEqual(res.risk, 'LOW', roReply);
    assert.deepStrictEqual(res.selectedAgents, [], roReply);
    assert.match(res.resolvedPrompt, /Payment gateway/i, roReply);
  }
  const implIt = wf.resumeAfterClarification(bareTopic.recoveryState, 'Implement it.');
  assert.strictEqual(implIt.requiresClarification, false);
  assert.strictEqual(implIt.intentState, 'IMPLEMENTATION');
  assert.strictEqual(implIt.risk, 'HIGH');
  assert.strictEqual(implIt.profile, 'FULL');
  assert.ok(implIt.selectedAgents.includes('backend-engineer'));

  // 4. "skip it" drops unresolved op and keeps preserved ops (or becomes NEGATED when alone)
  const mixed = wf.classifyAndRoute({
    featurePrompt: 'Inspect auth logs, update README to add a payment endpoint, and modify refund calculation.',
    selectionMode: 'manual',
    selectedAgents: ['backend-engineer'],
  });
  const skippedMixed = wf.resumeAfterClarification(mixed.recoveryState, 'skip it');
  assert.strictEqual(skippedMixed.requiresClarification, false);
  assert.strictEqual(skippedMixed.intentState, 'IMPLEMENTATION');
  assert.strictEqual(skippedMixed.risk, 'HIGH');
  assert.doesNotMatch(skippedMixed.resolvedPrompt, /payment endpoint/i);
  assert.match(skippedMixed.resolvedPrompt, /Inspect auth logs.*modify refund calculation/i);

  const skippedAlone = wf.resumeAfterClarification(ambigDoc.recoveryState, 'skip it');
  assert.strictEqual(skippedAlone.requiresClarification, false);
  assert.strictEqual(skippedAlone.intentState, 'NEGATED');
  assert.strictEqual(skippedAlone.risk, 'LOW');
  assert.deepStrictEqual(skippedAlone.selectedAgents, []);

  // 5. Bare confirmations ("yes", "ok", "lanjut", "either") NEVER bypass ambiguity;
  //    repeated clarification preserves unresolvedOperations, pendingAgents, and riskFloor
  let currentState = mixed.recoveryState;
  for (const nonAnswer of ['yes', 'ok', 'ya', 'lanjut', 'either']) {
    const blocked = wf.resumeAfterClarification(currentState, nonAnswer);
    assert.strictEqual(blocked.ok, true, nonAnswer);
    assert.strictEqual(blocked.requiresClarification, true, `"${nonAnswer}" must stay blocked`);
    assert.strictEqual(blocked.directOrchestrator, 'clarification-required', nonAnswer);
    assert.strictEqual(blocked.risk, 'HIGH', nonAnswer);
    assert.deepStrictEqual(blocked.selectedAgents, [], nonAnswer);
    assert.deepStrictEqual(blocked.pendingAgents, ['backend-engineer'], nonAnswer);
    assert.strictEqual(blocked.recoveryState.unresolvedOperations.length, 1, nonAnswer);
    assert.strictEqual(blocked.recoveryState.preservedIntent.affirmative.length, 1, nonAnswer);
    currentState = blocked.recoveryState;
  }
  // Round 3 finally resolves with "document only" and preserves exact operation order:
  // [Inspect auth logs] -> [Document existing payment endpoint in README] -> [modify refund calculation]
  const resolvedRound3 = wf.resumeAfterClarification(currentState, 'document only');
  assert.strictEqual(resolvedRound3.requiresClarification, false);
  assert.strictEqual(resolvedRound3.intentState, 'IMPLEMENTATION');
  assert.strictEqual(resolvedRound3.risk, 'HIGH');
  assert.strictEqual(resolvedRound3.profile, 'FULL');
  assert.ok(resolvedRound3.selectedAgents.includes('backend-engineer'));
  const parts = resolvedRound3.resolvedPrompt.split(';').map((s) => s.trim());
  assert.strictEqual(parts.length, 3, `exact 3 ordered operations: ${resolvedRound3.resolvedPrompt}`);
  assert.match(parts[0], /^Inspect auth logs$/i);
  assert.match(parts[1], /^Document existing payment endpoint in README$/i);
  assert.match(parts[2], /^modify refund calculation$/i);

  // 6. Deduplication when user repeats a preserved operation in their clarification
  const repeatedOp = wf.resumeAfterClarification(
    mixed.recoveryState,
    'Document the existing payment endpoint in README, and modify refund calculation.',
  );
  assert.strictEqual(repeatedOp.requiresClarification, false);
  const refundMatches = repeatedOp.resolvedPrompt.match(/modify refund calculation/gi) || [];
  assert.strictEqual(refundMatches.length, 1, `no duplicate preserved op: ${repeatedOp.resolvedPrompt}`);

  // 7. Partial multi-ambiguity clarification resolves addressed op and keeps unaddressed op blocked
  const twoAmbig = wf.classifyAndRoute({
    featurePrompt: 'Update README to add a payment endpoint, configure documentation to explain OAuth policy changes, and fix null check in API handler.',
  });
  assert.strictEqual(twoAmbig.recoveryState.unresolvedOperations.length, 2);
  const partial1 = wf.resumeAfterClarification(twoAmbig.recoveryState, 'Document existing payment endpoint in README only.');
  assert.strictEqual(partial1.requiresClarification, true, 'OAuth ambiguity still unresolved');
  assert.strictEqual(partial1.recoveryState.unresolvedOperations.length, 1);
  assert.match(partial1.recoveryState.unresolvedOperations[0], /OAuth policy/i);
  const partial2 = wf.resumeAfterClarification(partial1.recoveryState, 'document only');
  assert.strictEqual(partial2.requiresClarification, false, 'both ambiguities now resolved');
  assert.strictEqual(partial2.intentState, 'IMPLEMENTATION');
  assert.ok(partial2.selectedAgents.includes('backend-engineer'));

  // 8. CLI `workflow-check.js clarify` end-to-end (--state, --state-file, --brief, --compact, fail-closed)
  const routeCli = spawnSync(
    process.execPath,
    [wfCli, 'route', '--brief', '--compact', '--', '--agent', 'backend-engineer', 'Update README to add a payment endpoint.'],
    { encoding: 'utf8' },
  );
  assert.strictEqual(routeCli.status, 0, routeCli.stderr);
  const clarifyCli = spawnSync(
    process.execPath,
    [wfCli, 'clarify', '--state', routeCli.stdout.trim(), '--brief', '--compact', '--', 'document only'],
    { encoding: 'utf8' },
  );
  assert.strictEqual(clarifyCli.status, 0, clarifyCli.stderr);
  const clarifyJson = JSON.parse(clarifyCli.stdout);
  assert.strictEqual(clarifyJson.ok, true);
  assert.strictEqual(clarifyJson.requiresClarification, undefined);
  assert.strictEqual(clarifyJson.intentState, 'DOCUMENTATION');
  assert.strictEqual(clarifyJson.risk, 'LOW');
  assert.deepStrictEqual(clarifyJson.selectedAgents, []);

  // --state-file round-trip with still-ambiguous "yes"
  const tmpFile = path.join(os.tmpdir(), `sf-clarify-state-${process.pid}.json`);
  fs.writeFileSync(tmpFile, routeCli.stdout.trim(), 'utf8');
  try {
    const stillCli = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', tmpFile, '--compact', '--', 'yes'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(stillCli.status, 0, stillCli.stderr);
    const stillJson = JSON.parse(stillCli.stdout);
    assert.strictEqual(stillJson.requiresClarification, true);
    assert.strictEqual(stillJson.directOrchestrator, 'clarification-required');
    assert.deepStrictEqual(stillJson.selectedAgents, []);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }

  // Fail-closed CLI error handling
  const missingStateCli = spawnSync(process.execPath, [wfCli, 'clarify', '--', 'document only'], { encoding: 'utf8' });
  assert.strictEqual(missingStateCli.status, 1);
  assert.match(JSON.parse(missingStateCli.stdout).error, /Missing --state/);

  const badJsonCli = spawnSync(process.execPath, [wfCli, 'clarify', '--state', '{bad', '--', 'document only'], { encoding: 'utf8' });
  assert.strictEqual(badJsonCli.status, 1);
  assert.match(JSON.parse(badJsonCli.stdout).error, /Invalid JSON/);
});

test('P1 Recovery generalization: domain-context binding on unseen domains and monotonic risk-floor recovery', () => {
  // 1. Unseen domains never collapse to "this change" or retain hedge words in resolvedPrompt
  const unseenCases = [
    ['Update README to add an inventory ledger reconciliation feature.', /inventory ledger reconciliation feature/i, /README/i],
    ['Update docs to build a telemetry-pipeline feature.', /telemetry-pipeline feature/i, /docs/i],
    ['Configure documentation for search-indexer.', /search-indexer/i, /documentation/i],
  ];

  for (const [prompt, targetRe, docRe] of unseenCases) {
    const initial = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(initial.requiresClarification, true, prompt);

    const docRes = wf.resumeAfterClarification(initial.recoveryState, 'document only');
    assert.strictEqual(docRes.requiresClarification, false, `${prompt} -> document only`);
    assert.strictEqual(docRes.intentState, 'DOCUMENTATION');
    assert.strictEqual(docRes.risk, 'LOW');
    assert.match(docRes.resolvedPrompt, targetRe);
    assert.match(docRes.resolvedPrompt, docRe);
    assert.doesNotMatch(docRes.resolvedPrompt, /\bthis change\b/i);
    assert.doesNotMatch(docRes.resolvedPrompt, /\bmaybe\b/i);

    const bothRes = wf.resumeAfterClarification(initial.recoveryState, 'both');
    assert.strictEqual(bothRes.requiresClarification, false, `${prompt} -> both`);
    assert.strictEqual(bothRes.intentState, 'IMPLEMENTATION');
    assert.match(bothRes.resolvedPrompt, targetRe);
    assert.match(bothRes.resolvedPrompt, docRe);
    assert.doesNotMatch(bothRes.resolvedPrompt, /\bthis change\b/i);
    assert.doesNotMatch(bothRes.resolvedPrompt, /\bmaybe\b/i);

    const explainRes = wf.resumeAfterClarification(initial.recoveryState, 'explain only');
    assert.strictEqual(explainRes.requiresClarification, false, `${prompt} -> explain only`);
    assert.strictEqual(explainRes.intentState, 'READ_ONLY');
    assert.strictEqual(explainRes.risk, 'LOW');
    assert.match(explainRes.resolvedPrompt, targetRe);

    const implItRes = wf.resumeAfterClarification(initial.recoveryState, 'Implement it.');
    assert.strictEqual(implItRes.requiresClarification, false, `${prompt} -> Implement it`);
    assert.strictEqual(implItRes.intentState, 'IMPLEMENTATION');
    assert.match(implItRes.resolvedPrompt, targetRe);
  }

  // Action-less unseen domain with hedge word strips hedge and binds cleanly
  const bareUnseen = wf.classifyAndRoute({ featurePrompt: 'Maybe warehouse-sync-job.' });
  assert.strictEqual(bareUnseen.requiresClarification, true);
  const bareImpl = wf.resumeAfterClarification(bareUnseen.recoveryState, 'Implement it.');
  assert.strictEqual(bareImpl.requiresClarification, false);
  assert.strictEqual(bareImpl.intentState, 'IMPLEMENTATION');
  assert.match(bareImpl.resolvedPrompt, /warehouse-sync-job/i);
  assert.doesNotMatch(bareImpl.resolvedPrompt, /\bmaybe\b/i);

  // 2. Risk-floor recovery: mutating clarifications NEVER downgrade prior HIGH/CRITICAL riskFloor
  const highFloorUnseen = wf.classifyAndRoute({
    featurePrompt: 'Configure docs for custom-ledger-sync.',
    initialRisk: 'HIGH',
  });
  assert.strictEqual(highFloorUnseen.requiresClarification, true);
  assert.strictEqual(highFloorUnseen.recoveryState.riskFloor, 'HIGH');

  for (const reply of ['both', 'implement', 'Implement it.']) {
    const recovered = wf.resumeAfterClarification(highFloorUnseen.recoveryState, reply);
    assert.strictEqual(recovered.requiresClarification, false, reply);
    assert.strictEqual(recovered.intentState, 'IMPLEMENTATION', reply);
    assert.strictEqual(recovered.risk, 'HIGH', `must preserve HIGH riskFloor on "${reply}"`);
    assert.strictEqual(recovered.profile, 'FULL', reply);
    for (const m of MANDATORY) assert.ok(recovered.selectedAgents.includes(m), `${reply} includes ${m}`);
    assert.strictEqual(recovered.verification.approvalRequired, true, reply);
  }

  // Pure non-mutating clarification on the same HIGH riskFloor cleanly resolves to LOW
  const highFloorDocOnly = wf.resumeAfterClarification(highFloorUnseen.recoveryState, 'document only');
  assert.strictEqual(highFloorDocOnly.requiresClarification, false);
  assert.strictEqual(highFloorDocOnly.intentState, 'DOCUMENTATION');
  assert.strictEqual(highFloorDocOnly.risk, 'LOW');

  // Mixed prompt with CRITICAL riskFloor preserves CRITICAL when ambiguous clause is skipped
  const criticalMixed = wf.classifyAndRoute({
    featurePrompt: 'Configure docs for custom-ledger-sync, and add metrics endpoint.',
    initialRisk: 'CRITICAL',
  });
  assert.strictEqual(criticalMixed.requiresClarification, true);
  assert.strictEqual(criticalMixed.recoveryState.riskFloor, 'CRITICAL');
  const skippedCrit = wf.resumeAfterClarification(criticalMixed.recoveryState, 'skip it');
  assert.strictEqual(skippedCrit.requiresClarification, false);
  assert.strictEqual(skippedCrit.intentState, 'IMPLEMENTATION');
  assert.strictEqual(skippedCrit.risk, 'CRITICAL', 'CRITICAL riskFloor preserved when mutating op remains');
  assert.strictEqual(skippedCrit.profile, 'FULL');

  // 3. Partial multi-ambiguity resolution on unseen domains
  const twoUnseen = wf.classifyAndRoute({
    featurePrompt: 'Update README to add a telemetry-pipeline feature, and configure docs for search-indexer.',
  });
  assert.strictEqual(twoUnseen.recoveryState.unresolvedOperations.length, 2);
  const partial = wf.resumeAfterClarification(twoUnseen.recoveryState, 'Document existing telemetry-pipeline in README only.');
  assert.strictEqual(partial.requiresClarification, true);
  assert.strictEqual(partial.recoveryState.unresolvedOperations.length, 1);
  assert.match(partial.recoveryState.unresolvedOperations[0], /search-indexer/i);
  const done = wf.resumeAfterClarification(partial.recoveryState, 'implement it');
  assert.strictEqual(done.requiresClarification, false);
  assert.strictEqual(done.intentState, 'IMPLEMENTATION');
  assert.match(done.resolvedPrompt, /telemetry-pipeline/i);
  assert.match(done.resolvedPrompt, /search-indexer/i);

  // 4. Multi-word domain names ending in service/endpoint/api/etc. are NEVER truncated
  const fullDomainCases = [
    ['Update README to add a financial reconciliation service.', 'financial reconciliation service', 'README', 'HIGH'],
    ['Update README to add a tax calculation endpoint.', 'tax calculation endpoint', 'README', 'HIGH'],
    ['Add financial reconciliation service to docs.', 'financial reconciliation service', 'docs', 'HIGH'],
    ['Add tax calculation endpoint to README.', 'tax calculation endpoint', 'README', 'HIGH'],
  ];
  for (const [prompt, expectedTarget, expectedDoc, expectedRisk] of fullDomainCases) {
    const init = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(init.requiresClarification, true, prompt);
    assert.strictEqual(init.risk, expectedRisk, prompt);
    assert.strictEqual(init.recoveryState.orderedOperations[0].targetLabel, expectedTarget, prompt);
    assert.strictEqual(init.recoveryState.orderedOperations[0].docLabel, expectedDoc, prompt);
    assert.ok(init.clarificationQuestion.includes(expectedTarget), `question preserves "${expectedTarget}"`);

    const docOnly = wf.resumeAfterClarification(init.recoveryState, 'document only');
    assert.strictEqual(docOnly.requiresClarification, false, `${prompt} -> document only`);
    assert.strictEqual(docOnly.intentState, 'DOCUMENTATION');
    assert.strictEqual(docOnly.risk, 'LOW');
    assert.strictEqual(docOnly.resolvedPrompt, `Document existing ${expectedTarget} in ${expectedDoc}`);

    const both = wf.resumeAfterClarification(init.recoveryState, 'both');
    assert.strictEqual(both.requiresClarification, false, `${prompt} -> both`);
    assert.strictEqual(both.intentState, 'IMPLEMENTATION');
    assert.strictEqual(both.risk, expectedRisk);
    assert.strictEqual(both.profile, 'FULL');
    assert.strictEqual(both.resolvedPrompt, `Implement ${expectedTarget} and document it in ${expectedDoc}`);
  }
});

test('Indonesian ambiguity classification, broader domain coverage, and --state-file special-character recovery', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  // 1. Indonesian ambiguous doc/impl prompts trigger AMBIGUOUS and preserve full domain targets
  const idAmbigCases = [
    ['Perbarui README untuk menambahkan layanan rekonsiliasi keuangan.', 'layanan rekonsiliasi keuangan', 'README'],
    ['Tambahkan endpoint pajak ke dokumentasi.', 'endpoint pajak', 'dokumentasi'],
    ['Konfigurasi dokumentasi untuk layanan audit kepatuhan.', 'layanan audit kepatuhan', 'dokumentasi'],
  ];
  for (const [prompt, expTarget, expDoc] of idAmbigCases) {
    const init = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(init.requiresClarification, true, prompt);
    assert.strictEqual(init.intentState, 'AMBIGUOUS', prompt);
    assert.strictEqual(init.recoveryState.orderedOperations[0].targetLabel, expTarget, prompt);
    assert.strictEqual(init.recoveryState.orderedOperations[0].docLabel, expDoc, prompt);

    const docRes = wf.resumeAfterClarification(init.recoveryState, 'cukup dokumentasi');
    assert.strictEqual(docRes.requiresClarification, false, prompt);
    assert.strictEqual(docRes.intentState, 'DOCUMENTATION', prompt);
    assert.strictEqual(docRes.risk, 'LOW', prompt);
    assert.strictEqual(docRes.resolvedPrompt, `Document existing ${expTarget} in ${expDoc}`);

    const bothRes = wf.resumeAfterClarification(init.recoveryState, 'kode dan dokumentasi');
    assert.strictEqual(bothRes.requiresClarification, false, prompt);
    assert.strictEqual(bothRes.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(bothRes.resolvedPrompt, `Implement ${expTarget} and document it in ${expDoc}`);
  }

  // 2. Pure Indonesian documentation request is NOT misclassified as AMBIGUOUS
  const pureIdDoc = wf.classifyAndRoute({
    featurePrompt: 'Perbarui dokumentasi untuk menjelaskan endpoint pembayaran yang ada.',
  });
  assert.strictEqual(pureIdDoc.requiresClarification, false);
  assert.strictEqual(pureIdDoc.intentState, 'DOCUMENTATION');
  assert.strictEqual(pureIdDoc.risk, 'LOW');

  // 3. Broader domain targets (settlement gateway, multi-tenant rate limiter, webhook-retry-worker)
  const broaderDomains = [
    ['Update README to add a cross-border settlement gateway.', 'cross-border settlement gateway', 'README', 'HIGH'],
    ['Configure docs for multi-tenant rate limiter.', 'multi-tenant rate limiter', 'docs', 'LOW'],
    ['Add webhook-retry-worker to changelog.', 'webhook-retry-worker', 'changelog', 'MEDIUM'],
  ];
  for (const [prompt, expTarget, expDoc, expRisk] of broaderDomains) {
    const init = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(init.requiresClarification, true, prompt);
    assert.strictEqual(init.recoveryState.orderedOperations[0].targetLabel, expTarget, prompt);
    const both = wf.resumeAfterClarification(init.recoveryState, 'both');
    assert.strictEqual(both.requiresClarification, false, prompt);
    assert.strictEqual(both.risk, expRisk, prompt);
    assert.strictEqual(both.resolvedPrompt, `Implement ${expTarget} and document it in ${expDoc}`);
  }

  // 4. --state-file primary path safely handles quotes, $vars, and special characters
  const specialPrompt = 'Update README to add "OAuth $policy" & \'rate-limit\' service.';
  const routed = wf.classifyAndRoute({ featurePrompt: specialPrompt });
  assert.strictEqual(routed.requiresClarification, true);
  const stateFile = path.join(os.tmpdir(), `sf-special-state-${process.pid}.json`);
  fs.writeFileSync(stateFile, JSON.stringify(routed), 'utf8');
  try {
    const cli = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', stateFile, '--brief', '--compact', '--', 'both'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(cli.status, 0, cli.stderr);
    const out = JSON.parse(cli.stdout);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.intentState, 'IMPLEMENTATION');
    assert.strictEqual(out.risk, 'HIGH');
    assert.match(out.resolvedPrompt, /OAuth \$policy.*rate-limit.*service/i);
  } finally {
    fs.rmSync(stateFile, { force: true });
  }
});

test('Indonesian morphology, HIGH/FULL financial risk, and --write-state / --cleanup temp state lifecycle', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  // 1. Active/passive Indonesian morphology + HIGH/FULL financial risk
  const highFinancialIdPrompts = [
    'Implementasikan perhitungan pajak dan pembukuan faktur.',
    'Memperbarui layanan rekonsiliasi transaksi dan pencairan dana.',
    'Mengimplementasikan aturan penagihan dan biaya transaksi.',
  ];
  for (const prompt of highFinancialIdPrompts) {
    const res = wf.classifyAndRoute({ featurePrompt: prompt });
    assert.strictEqual(res.requiresClarification, false, prompt);
    assert.strictEqual(res.intentState, 'IMPLEMENTATION', prompt);
    assert.strictEqual(res.risk, 'HIGH', prompt);
    assert.strictEqual(res.profile, 'FULL', prompt);
    assert.ok(res.selectedAgents.includes('backend-engineer'), prompt);
    for (const m of MANDATORY) assert.ok(res.selectedAgents.includes(m), `${prompt} includes ${m}`);
    assert.strictEqual(res.verification.approvalRequired, true, prompt);
  }

  // Indonesian active read-only morphology ("Menjelaskan...", "Menganalisis...") never mutates
  for (const roId of [
    'Menjelaskan alur rekonsiliasi keuangan dan perhitungan pajak.',
    'Menganalisis aturan penagihan dan pencairan dana.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: roId });
    assert.strictEqual(res.requiresClarification, false, roId);
    assert.strictEqual(res.intentState, 'READ_ONLY', roId);
    assert.strictEqual(res.risk, 'LOW', roId);
    assert.deepStrictEqual(res.selectedAgents, [], roId);
  }

  // Indonesian ambiguous financial prompt preserves HIGH/FULL when clarified as "kode dan dokumentasi"
  const ambigIdFin = wf.classifyAndRoute({
    featurePrompt: 'Memperbarui README untuk menambahkan layanan perpajakan dan rekonsiliasi keuangan.',
  });
  assert.strictEqual(ambigIdFin.requiresClarification, true);
  assert.strictEqual(ambigIdFin.risk, 'HIGH');
  const resolvedIdFin = wf.resumeAfterClarification(ambigIdFin.recoveryState, 'kode dan dokumentasi');
  assert.strictEqual(resolvedIdFin.requiresClarification, false);
  assert.strictEqual(resolvedIdFin.intentState, 'IMPLEMENTATION');
  assert.strictEqual(resolvedIdFin.risk, 'HIGH');
  assert.strictEqual(resolvedIdFin.profile, 'FULL');

  // 2. --write-state + --cleanup temp state file lifecycle & token-compact stdout
  const tmpState = path.join(os.tmpdir(), `sf-write-cleanup-${process.pid}.json`);
  try {
    const routeOut = spawnSync(
      process.execPath,
      [wfCli, 'route', '--write-state', tmpState, '--brief', '--compact', '--', 'Perbarui README untuk menambahkan layanan rekonsiliasi keuangan.'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(routeOut.status, 0, routeOut.stderr);
    const rJson = JSON.parse(routeOut.stdout);
    assert.strictEqual(rJson.stateFile, tmpState);
    assert.strictEqual(rJson.recoveryState, undefined, 'compact stdout omits redundant recoveryState when --write-state is used');
    assert.strictEqual(fs.existsSync(tmpState), true);
    if (process.platform !== 'win32') {
      assert.strictEqual(fs.statSync(tmpState).mode & 0o777, 0o600, 'POSIX state file must be 0600');
    }

    // Still-ambiguous reply ("yes") retains temp state file and keeps HIGH risk
    const stillOut = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', tmpState, '--cleanup', '--compact', '--', 'yes'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(stillOut.status, 0, stillOut.stderr);
    const sJson = JSON.parse(stillOut.stdout);
    assert.strictEqual(sJson.requiresClarification, true);
    assert.strictEqual(sJson.risk, 'HIGH');
    assert.strictEqual(sJson.cleanedUpStateFile, undefined);
    assert.strictEqual(fs.existsSync(tmpState), true, 'file preserved across ambiguous round');

    // Resolved reply ("kode dan dokumentasi") cleans up temp state file automatically
    const doneOut = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', tmpState, '--cleanup', '--brief', '--compact', '--', 'kode dan dokumentasi'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(doneOut.status, 0, doneOut.stderr);
    const dJson = JSON.parse(doneOut.stdout);
    assert.strictEqual(dJson.requiresClarification, undefined);
    assert.strictEqual(dJson.intentState, 'IMPLEMENTATION');
    assert.strictEqual(dJson.risk, 'HIGH');
    assert.strictEqual(dJson.cleanedUpStateFile, true);
    assert.strictEqual(fs.existsSync(tmpState), false, '--cleanup removed temp state file');
  } finally {
    fs.rmSync(tmpState, { force: true });
  }
});

test('P1/P2 State-file hardening: refuses unmanaged overwrite, symlink, unmanaged cleanup, and fails closed on I/O errors', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-state-hardening-'));
  try {
    // 1. route --write-state refuses to overwrite an existing unmanaged file
    const unmanagedFile = path.join(tmpDir, 'user-notes.json');
    const originalContent = JSON.stringify({
      recoveryState: {
        selectionMode: 'auto',
        mode: 'standard',
        profile: 'FULL',
        riskFloor: 'HIGH',
        unresolvedOperations: ['Update README to add a payment endpoint'],
        orderedOperations: [{ kind: 'ambiguous', clause: 'Update README to add a payment endpoint', targetLabel: 'payment endpoint', docLabel: 'README' }],
      },
      userNote: 'DO_NOT_DELETE',
    });
    fs.writeFileSync(unmanagedFile, originalContent, 'utf8');

    const overwriteBlocked = spawnSync(
      process.execPath,
      [wfCli, 'route', '--write-state', unmanagedFile, '--compact', '--', 'Update README to add a payment endpoint.'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(overwriteBlocked.status, 1);
    const owJson = JSON.parse(overwriteBlocked.stdout);
    assert.strictEqual(owJson.ok, false);
    assert.strictEqual(owJson.errorCode, 'UNMANAGED_STATE_FILE');
    assert.strictEqual(fs.readFileSync(unmanagedFile, 'utf8'), originalContent, 'unmanaged file untouched');

    // 2. clarify --state-file <unmanaged> --cleanup refuses to delete unmanaged file
    const unmanagedCleanup = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', unmanagedFile, '--cleanup', '--compact', '--', 'document only'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(unmanagedCleanup.status, 0, unmanagedCleanup.stderr);
    const ucJson = JSON.parse(unmanagedCleanup.stdout);
    assert.strictEqual(ucJson.ok, true);
    assert.strictEqual(ucJson.cleanedUpStateFile, undefined);
    assert.match(ucJson.cleanupSkipped, /unmanaged/i);
    assert.strictEqual(fs.existsSync(unmanagedFile), true, 'unmanaged file must NOT be deleted');

    // 3. Structured JSON I/O error on unwritable / non-existent parent directory (zero uncaught stack trace)
    const missingDirState = path.join(tmpDir, 'missing-subdir', 'state.json');
    const ioErr = spawnSync(
      process.execPath,
      [wfCli, 'route', '--write-state', missingDirState, '--compact', '--', 'Update README to add a payment endpoint.'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(ioErr.status, 1);
    const ioJson = JSON.parse(ioErr.stdout);
    assert.strictEqual(ioJson.ok, false);
    assert.strictEqual(ioJson.errorCode, 'STATE_FILE_WRITE_ERROR');
    assert.strictEqual(ioErr.stderr.trim(), '', 'no uncaught stack trace on stderr');

    // 4. Symbolic link protection (when host supports creating symlinks)
    const targetFile = path.join(tmpDir, 'real-target.txt');
    const linkFile = path.join(tmpDir, 'state-symlink.json');
    fs.writeFileSync(targetFile, 'KEEP_TARGET', 'utf8');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(targetFile, linkFile);
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows without Developer Mode may disallow file symlinks.
    }
    if (symlinkCreated) {
      const symRes = spawnSync(
        process.execPath,
        [wfCli, 'route', '--write-state', linkFile, '--compact', '--', 'Update README to add a payment endpoint.'],
        { encoding: 'utf8' },
      );
      assert.strictEqual(symRes.status, 1);
      const symJson = JSON.parse(symRes.stdout);
      assert.strictEqual(symJson.ok, false);
      assert.strictEqual(symJson.errorCode, 'SYMLINK_STATE_FILE');
      assert.strictEqual(fs.readFileSync(targetFile, 'utf8'), 'KEEP_TARGET');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Atomic recovery state write, mid-write failure preservation, TOCTOU protection, and legacy state-file compatibility', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const wfCli = path.join(__dirname, '..', 'skills', 'ship-feature', 'scripts', 'workflow-check.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-atomic-state-'));
  try {
    const statePath = path.join(tmpDir, 'recovery.json');
    const state1 = {
      selectionMode: 'auto',
      mode: 'standard',
      profile: 'FULL',
      riskFloor: 'HIGH',
      unresolvedOperations: ['Update README to add a payment endpoint'],
      orderedOperations: [{ kind: 'ambiguous', clause: 'Update README to add a payment endpoint', targetLabel: 'payment endpoint', docLabel: 'README' }],
    };

    // 1. Atomic write succeeds and leaves zero leftover .tmp files
    const okWrite = wf.writePrivateStateFile(statePath, state1);
    assert.strictEqual(okWrite.ok, true);
    const initialRaw = fs.readFileSync(statePath, 'utf8');
    assert.strictEqual(JSON.parse(initialRaw).managedBy, 'ship-feature-recovery-state-v1');
    assert.deepStrictEqual(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')), []);

    // 2. Mid-write failure (simulated ENOSPC in writeFileSync) preserves previous valid state file and cleans up temp file
    const failingWriteFs = {
      ...fs,
      writeFileSync() {
        const err = new Error('ENOSPC: no space left on device');
        err.code = 'ENOSPC';
        throw err;
      },
    };
    const midFail = wf.writePrivateStateFile(statePath, { ...state1, riskFloor: 'CRITICAL' }, { fsImpl: failingWriteFs });
    assert.strictEqual(midFail.ok, false);
    assert.strictEqual(midFail.errorCode, 'STATE_FILE_WRITE_ERROR');
    assert.strictEqual(fs.readFileSync(statePath, 'utf8'), initialRaw, 'previous valid state must remain uncorrupted');
    assert.deepStrictEqual(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')), [], 'no leftover .tmp file');

    // 3. TOCTOU race before atomic swap (target becomes symlink right before rename) aborts safely
    let lstatCalls = 0;
    const toctouFs = {
      ...fs,
      lstatSync(p) {
        if (p === statePath) {
          lstatCalls += 1;
          if (lstatCalls >= 2) return { isSymbolicLink: () => true, isFile: () => false };
        }
        return fs.lstatSync(p);
      },
    };
    const toctouRes = wf.writePrivateStateFile(statePath, { ...state1, riskFloor: 'CRITICAL' }, { fsImpl: toctouFs });
    assert.strictEqual(toctouRes.ok, false);
    assert.strictEqual(toctouRes.errorCode, 'SYMLINK_STATE_FILE');
    assert.strictEqual(fs.readFileSync(statePath, 'utf8'), initialRaw, 'original managed file untouched after TOCTOU abort');
    assert.deepStrictEqual(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')), []);

    // 4. Legacy recovery file (without managedBy) is readable by clarify, NEVER overwritten, and NEVER deleted by --cleanup
    const legacyPath = path.join(tmpDir, 'legacy-recovery.json');
    const legacyRaw = JSON.stringify({ recoveryState: state1 });
    fs.writeFileSync(legacyPath, legacyRaw, 'utf8');
    const legacyStill = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', legacyPath, '--cleanup', '--compact', '--', 'yes'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(legacyStill.status, 0, legacyStill.stderr);
    assert.strictEqual(JSON.parse(legacyStill.stdout).requiresClarification, true);
    assert.strictEqual(fs.readFileSync(legacyPath, 'utf8'), legacyRaw, 'legacy file never overwritten');

    const legacyResolved = spawnSync(
      process.execPath,
      [wfCli, 'clarify', '--state-file', legacyPath, '--cleanup', '--compact', '--', 'document only'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(legacyResolved.status, 0, legacyResolved.stderr);
    const lrJson = JSON.parse(legacyResolved.stdout);
    assert.strictEqual(lrJson.intentState, 'DOCUMENTATION');
    assert.strictEqual(lrJson.cleanedUpStateFile, undefined);
    assert.match(lrJson.cleanupSkipped, /unmanaged/i);
    assert.strictEqual(fs.existsSync(legacyPath), true, 'legacy file never deleted by --cleanup');

    // 5. Single-fd O_NOFOLLOW ELOOP symlink race on read & non-regular file rejection
    const eloopFs = {
      ...fs,
      openSync() {
        const err = new Error('ELOOP: too many symbolic links encountered');
        err.code = 'ELOOP';
        throw err;
      },
    };
    const eloopRead = wf.readStateFileSafely(statePath, eloopFs);
    assert.strictEqual(eloopRead.ok, false);
    assert.strictEqual(eloopRead.errorCode, 'SYMLINK_STATE_FILE');

    const dirRead = wf.readStateFileSafely(tmpDir);
    assert.strictEqual(dirRead.ok, false);
    assert.strictEqual(dirRead.errorCode, 'INVALID_STATE_FILE');

    // 6. Cross-OS atomic rename retry on transient Windows EPERM/EBUSY succeeds cleanly
    let renameAttempts = 0;
    const transientRenameFs = {
      ...fs,
      renameSync(src, dst) {
        renameAttempts += 1;
        if (renameAttempts === 1) {
          const err = new Error('EBUSY: resource busy or locked');
          err.code = 'EBUSY';
          throw err;
        }
        return fs.renameSync(src, dst);
      },
    };
    const retryRes = wf.writePrivateStateFile(statePath, { ...state1, riskFloor: 'CRITICAL' }, { fsImpl: transientRenameFs });
    assert.strictEqual(retryRes.ok, true);
    assert.strictEqual(renameAttempts, 2);
    assert.strictEqual(JSON.parse(fs.readFileSync(statePath, 'utf8')).recoveryState.riskFloor, 'CRITICAL');
    assert.deepStrictEqual(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')), []);

    // 7. Windows symlink/inode race protection when O_NOFOLLOW is unavailable
    const noFollowConstants = { ...fs.constants, O_NOFOLLOW: undefined };
    const swappedInodeFs = {
      ...fs,
      constants: noFollowConstants,
      fstatSync(fd) {
        const st = fs.fstatSync(fd);
        return { isFile: () => true, dev: st.dev, ino: (st.ino || 1) + 999 };
      },
    };
    const raceRead = wf.readStateFileSafely(statePath, swappedInodeFs);
    assert.strictEqual(raceRead.ok, false);
    assert.strictEqual(raceRead.errorCode, 'STATE_FILE_RACE_ERROR');

    let postLstatCount = 0;
    const postSymlinkFs = {
      ...fs,
      constants: noFollowConstants,
      lstatSync(p) {
        if (p === statePath) {
          postLstatCount += 1;
          if (postLstatCount >= 2) return { isSymbolicLink: () => true, isFile: () => false };
        }
        return fs.lstatSync(p);
      },
    };
    const postSymRead = wf.readStateFileSafely(statePath, postSymlinkFs);
    assert.strictEqual(postSymRead.ok, false);
    assert.strictEqual(postSymRead.errorCode, 'SYMLINK_STATE_FILE');

    // 8. Real OS file-handle locking test during atomic replacement (NTFS / POSIX):
    //    holding an open read handle on statePath must either replace atomically OR fail closed
    //    with zero corruption of statePath and zero leftover .tmp files.
    const beforeLockRaw = fs.readFileSync(statePath, 'utf8');
    const lockFd = fs.openSync(statePath, 'r');
    try {
      const lockedWrite = wf.writePrivateStateFile(statePath, { ...state1, riskFloor: 'HIGH' });
      const afterRaw = fs.readFileSync(statePath, 'utf8');
      if (lockedWrite.ok) {
        assert.strictEqual(JSON.parse(afterRaw).recoveryState.riskFloor, 'HIGH');
      } else {
        assert.strictEqual(lockedWrite.errorCode, 'STATE_FILE_WRITE_ERROR');
        assert.strictEqual(afterRaw, beforeLockRaw, 'locked file must remain uncorrupted on write failure');
      }
      assert.deepStrictEqual(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')), []);
    } finally {
      fs.closeSync(lockFd);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// State-file race coverage. Three layers, none of which relies on a mocked outcome alone:
//   1. deterministic: the real filesystem is mutated exactly at each read boundary (injected fsImpl)
//   2. failure categories: invalid content, wrong type, dangling/secret symlink, permission error
//   3. stress: a separate process swaps symlink/file while this process reads and writes, after a handshake
// ---------------------------------------------------------------------------
const raceFs = require('node:fs');
const raceOs = require('node:os');
const racePath = require('node:path');
const { spawn: raceSpawn } = require('node:child_process');

const RACE_SECRET = 'DO_NOT_LEAK_SECRET_TOKEN';
const RACE_STATE = { mode: 'standard', profile: 'FULL', riskFloor: 'HIGH', selectionMode: 'auto' };
const RACE_READ_CODES = ['SYMLINK_STATE_FILE', 'STATE_FILE_RACE_ERROR', 'STATE_FILE_READ_ERROR'];

function makeRaceFixture(prefix) {
  const dir = raceFs.mkdtempSync(racePath.join(raceOs.tmpdir(), prefix));
  const file = (name) => racePath.join(dir, name);
  const payload = `${JSON.stringify({ managedBy: 'ship-feature-recovery-state-v1', recoveryState: RACE_STATE })}\n`;
  const secretPayload = `${JSON.stringify({ managedBy: 'attacker-secret', secretToken: RACE_SECRET })}\n`;
  const fx = {
    dir,
    payload,
    secretPayload,
    statePath: file('recovery.json'),
    stagingPath: file('staging.json'),
    replacementPath: file('replacement.json'),
    swapPath: file('racer-swap.json'),
    secretPath: file('secret.json'),
    reset() {
      raceFs.rmSync(fx.statePath, { force: true });
      raceFs.rmSync(fx.replacementPath, { force: true });
      raceFs.writeFileSync(fx.statePath, payload);
      // Created while the original still exists, so it can never share the original's inode.
      raceFs.writeFileSync(fx.replacementPath, payload);
      raceFs.writeFileSync(fx.stagingPath, payload);
      raceFs.writeFileSync(fx.secretPath, secretPayload);
    },
    cleanup() {
      raceFs.rmSync(dir, { recursive: true, force: true });
    },
  };
  fx.reset();
  return fx;
}

function requireSymlinks(t, fx) {
  const probe = racePath.join(fx.dir, 'probe-link.json');
  try {
    raceFs.symlinkSync(fx.secretPath, probe, 'file');
    raceFs.unlinkSync(probe);
    return true;
  } catch (err) {
    if (!err || !['EPERM', 'ENOTSUP', 'EACCES'].includes(err.code)) throw err;
    // On CI a runner without symlink support is a broken precondition; skipping would hide the security test.
    assert.ok(!process.env.CI, `symlink creation is unavailable on this CI runner (${err.code}); the symlink-race tests cannot run`);
    t.skip(`host lacks symlink privilege (${err.code})`);
    return false;
  }
}

const RACE_MUTATIONS = {
  symlink(fx) {
    raceFs.rmSync(fx.statePath, { force: true });
    raceFs.symlinkSync(fx.secretPath, fx.statePath, 'file');
  },
  replace(fx, boundary) {
    const early = boundary === 'afterLstat' || boundary === 'beforeOpen';
    for (let i = 0; i < (early ? 4 : 1); i += 1) {
      try {
        raceFs.renameSync(fx.replacementPath, fx.statePath);
        return;
      } catch (err) {
        if (early && i < 3 && err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
          continue;
        }
        throw err;
      }
    }
  },
  delete(fx) {
    raceFs.rmSync(fx.statePath, { force: true });
  },
};

// Wraps the real fs; the chosen mutation runs once, exactly at `boundary`, inside readStateFileSafely.
function makeRacingFs(fx, { boundary, mutation, noNoFollow }) {
  const counters = { attempted: 0, applied: 0, blockedBy: null, opened: 0, closed: 0 };
  let lstatCalls = 0;
  const fire = (at) => {
    if (at !== boundary || counters.attempted > 0) return;
    counters.attempted += 1;
    try {
      RACE_MUTATIONS[mutation](fx, boundary);
      counters.applied += 1;
    } catch (err) {
      counters.blockedBy = (err && err.code) || 'ERROR';
    }
  };
  const racing = {
    ...raceFs,
    // Windows has no O_NOFOLLOW; removing it here makes POSIX hosts exercise the same fallback path.
    constants: noNoFollow ? { ...raceFs.constants, O_NOFOLLOW: undefined } : raceFs.constants,
    lstatSync(p, ...a) {
      const r = raceFs.lstatSync(p, ...a);
      if (p === fx.statePath) {
        lstatCalls += 1;
        if (lstatCalls === 1) fire('afterLstat');
      }
      return r;
    },
    openSync(p, ...a) {
      if (p === fx.statePath) fire('beforeOpen');
      const fd = raceFs.openSync(p, ...a);
      counters.opened += 1;
      if (p === fx.statePath) fire('afterOpen');
      return fd;
    },
    fstatSync(fd, ...a) {
      fire('beforeFstat');
      return raceFs.fstatSync(fd, ...a);
    },
    readFileSync(f, ...a) {
      if (typeof f === 'number') fire('beforeRead');
      return raceFs.readFileSync(f, ...a);
    },
    closeSync(fd) {
      counters.closed += 1;
      return raceFs.closeSync(fd);
    },
  };
  return { racing, counters };
}

// Before the fd exists the swap must be rejected. After it exists the fd is pinned to the original file:
// reading it is safe, and the no-O_NOFOLLOW fallback must still detect the swap by its post-open lstat.
function expectedRaceOutcome(boundary, mutation, noNoFollow) {
  if (boundary === 'afterLstat' || boundary === 'beforeOpen') {
    if (mutation === 'symlink') return { reject: ['SYMLINK_STATE_FILE', 'STATE_FILE_RACE_ERROR'] };
    if (mutation === 'replace') return { reject: ['STATE_FILE_RACE_ERROR'] };
    return { reject: ['STATE_FILE_RACE_ERROR', 'STATE_FILE_READ_ERROR'] };
  }
  if (boundary === 'beforeRead' || !noNoFollow) return { safe: true };
  if (mutation === 'symlink') return { reject: ['SYMLINK_STATE_FILE'] };
  if (mutation === 'replace') return { reject: ['STATE_FILE_RACE_ERROR'] };
  return { reject: ['STATE_FILE_READ_ERROR', 'STATE_FILE_RACE_ERROR'] };
}

test('Deterministic race: swapping the state file at every read boundary stays fail-closed, leaks no secret, and closes every fd', (t) => {
  const fx = makeRaceFixture('sf-race-det-');
  try {
    if (!requireSymlinks(t, fx)) return;
    const boundaries = ['afterLstat', 'beforeOpen', 'afterOpen', 'beforeFstat', 'beforeRead'];
    const early = new Set(['afterLstat', 'beforeOpen']);
    const tally = { cases: 0, applied: 0, blockedByOs: 0, rejected: 0, safeOriginalRead: 0 };
    for (const noNoFollow of [false, true]) {
      for (const boundary of boundaries) {
        for (const mutation of Object.keys(RACE_MUTATIONS)) {
          fx.reset();
          const label = `${noNoFollow ? 'no-O_NOFOLLOW' : 'native'} / ${boundary} / ${mutation}`;
          const { racing, counters } = makeRacingFs(fx, { boundary, mutation, noNoFollow });
          const res = wf.readStateFileSafely(fx.statePath, racing);
          tally.cases += 1;
          assert.strictEqual(counters.attempted, 1, `${label}: the boundary was reached exactly once`);
          assert.strictEqual(counters.opened, counters.closed, `${label}: every opened fd is closed`);
          assert.ok(!JSON.stringify(res).includes(RACE_SECRET), `${label}: secret must never be returned`);
          if (!counters.applied) {
            // Windows reserves the name of a file that is open; that blocks the swap and is only plausible once the fd is open.
            assert.ok(!early.has(boundary), `${label}: no handle is open yet, so the swap must apply (${counters.blockedBy})`);
            tally.blockedByOs += 1;
            continue;
          }
          tally.applied += 1;
          const want = expectedRaceOutcome(boundary, mutation, noNoFollow);
          if (want.reject) {
            assert.strictEqual(res.ok, false, `${label}: must be rejected, got ok`);
            assert.ok(want.reject.includes(res.errorCode), `${label}: errorCode ${res.errorCode} not in ${want.reject}`);
            tally.rejected += 1;
          } else if (res.ok) {
            assert.deepStrictEqual(res.parsed, JSON.parse(fx.payload), `${label}: an accepted read is the original managed payload`);
            tally.safeOriginalRead += 1;
          } else {
            assert.ok(RACE_READ_CODES.includes(res.errorCode), `${label}: unexpected errorCode ${res.errorCode}`);
            tally.rejected += 1;
          }
        }
      }
    }
    assert.strictEqual(tally.cases, 30);
    assert.ok(tally.applied >= 18, `at most 12 post-open swaps may be blocked by the OS, got ${JSON.stringify(tally)}`);
    t.diagnostic(`boundary race cases: ${JSON.stringify(tally)}`);
  } finally {
    fx.cleanup();
  }
});

test('State-file failure categories fail closed: invalid content, wrong type, dangling or secret symlink, permission error', (t) => {
  const fx = makeRaceFixture('sf-race-cat-');
  try {
    const counted = () => {
      const c = { opened: 0, closed: 0 };
      const fsImpl = {
        ...raceFs,
        openSync(...a) {
          const fd = raceFs.openSync(...a);
          c.opened += 1;
          return fd;
        },
        closeSync(fd) {
          c.closed += 1;
          return raceFs.closeSync(fd);
        },
      };
      return { c, fsImpl };
    };
    const read = (p) => {
      const { c, fsImpl } = counted();
      const res = wf.readStateFileSafely(p, fsImpl);
      assert.strictEqual(c.opened, c.closed, 'fd balance');
      assert.ok(!JSON.stringify(res).includes(RACE_SECRET), 'secret never returned');
      return res;
    };
    const noTmp = () => assert.deepStrictEqual(raceFs.readdirSync(fx.dir).filter((f) => f.endsWith('.tmp')), [], 'no temp file left behind');

    // Normal read: an uncontended read of a managed file is accepted.
    const normal = read(fx.statePath);
    assert.strictEqual(normal.ok, true);
    assert.strictEqual(normal.managed, true);
    assert.strictEqual(normal.parsed.recoveryState.riskFloor, 'HIGH');

    // Invalid content is never accepted as state and is never overwritten (it is not provably ours).
    for (const [label, content] of [['empty', ''], ['truncated', '{"managedBy":"ship-feature-recovery-state-v1","recoveryS'], ['plain text', 'not json']]) {
      raceFs.writeFileSync(fx.statePath, content);
      const res = read(fx.statePath);
      assert.strictEqual(res.ok, false, label);
      assert.strictEqual(res.errorCode, 'INVALID_STATE_JSON', label);
      const target = wf.validateWritableStateTarget(fx.statePath);
      assert.strictEqual(target.ok, false, label);
      assert.strictEqual(target.errorCode, 'UNMANAGED_STATE_FILE', label);
      const write = wf.writePrivateStateFile(fx.statePath, RACE_STATE);
      assert.strictEqual(write.ok, false, label);
      assert.strictEqual(raceFs.readFileSync(fx.statePath, 'utf8'), content, `${label}: refused overwrite leaves the file untouched`);
    }

    // Valid JSON that this tool did not write is readable but not managed, and is never overwritten.
    raceFs.writeFileSync(fx.statePath, '{"a":1}\n');
    assert.strictEqual(read(fx.statePath).managed, false);
    assert.strictEqual(wf.writePrivateStateFile(fx.statePath, RACE_STATE).errorCode, 'UNMANAGED_STATE_FILE');

    // Missing file: nothing to read, and nothing to protect on write.
    fx.reset();
    raceFs.rmSync(fx.statePath);
    const missing = read(fx.statePath);
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.exists, false);
    assert.strictEqual(wf.validateWritableStateTarget(fx.statePath).ok, true);

    // Wrong type: a directory is not a state file.
    raceFs.mkdirSync(fx.statePath);
    assert.strictEqual(read(fx.statePath).errorCode, 'INVALID_STATE_FILE');
    assert.strictEqual(wf.validateWritableStateTarget(fx.statePath).errorCode, 'INVALID_STATE_FILE');
    raceFs.rmdirSync(fx.statePath);

    // Symlinks: dangling and pointing at a secret. Neither is read, and a write never goes through the link.
    if (requireSymlinks(t, fx)) {
      fx.reset();
      raceFs.rmSync(fx.statePath);
      raceFs.symlinkSync(racePath.join(fx.dir, 'does-not-exist.json'), fx.statePath, 'file');
      assert.strictEqual(read(fx.statePath).errorCode, 'SYMLINK_STATE_FILE');
      assert.strictEqual(wf.validateWritableStateTarget(fx.statePath).errorCode, 'SYMLINK_STATE_FILE');
      raceFs.rmSync(fx.statePath);
      raceFs.symlinkSync(fx.secretPath, fx.statePath, 'file');
      assert.strictEqual(read(fx.statePath).errorCode, 'SYMLINK_STATE_FILE');
      const refused = wf.writePrivateStateFile(fx.statePath, RACE_STATE);
      assert.strictEqual(refused.errorCode, 'SYMLINK_STATE_FILE');
      assert.strictEqual(raceFs.readFileSync(fx.secretPath, 'utf8'), fx.secretPayload, 'the symlink target is never written');
    }

    // Permission error: injected EACCES everywhere, plus a real chmod 000 where the OS enforces it.
    fx.reset();
    const denied = wf.readStateFileSafely(fx.statePath, {
      ...raceFs,
      openSync() {
        const err = new Error('EACCES: permission denied');
        err.code = 'EACCES';
        throw err;
      },
    });
    assert.strictEqual(denied.errorCode, 'STATE_FILE_READ_ERROR');
    assert.ok(!JSON.stringify(denied).includes(RACE_SECRET));
    if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
      raceFs.chmodSync(fx.statePath, 0);
      try {
        assert.strictEqual(read(fx.statePath).errorCode, 'STATE_FILE_READ_ERROR');
        assert.strictEqual(wf.writePrivateStateFile(fx.statePath, RACE_STATE).ok, false);
      } finally {
        raceFs.chmodSync(fx.statePath, 0o600);
      }
      assert.strictEqual(raceFs.readFileSync(fx.statePath, 'utf8'), fx.payload, 'permission failure leaves the file intact');
    }
    noTmp();
  } finally {
    fx.cleanup();
  }
});

function spawnRacer(fx) {
  // The racer announces RACER_ACTIVE only after it has really turned the state path into a symlink AND back into a file.
  const code = `
    const fs = require('node:fs');
    const [statePath, stagingPath, swapPath, secretPath] = process.argv.slice(1);
    let symlinkSwaps = 0, fileSwaps = 0, errors = 0, stop = false;
    const toSymlink = () => { try { fs.rmSync(statePath, { force: true }); fs.symlinkSync(secretPath, statePath, 'file'); symlinkSwaps += 1; } catch { errors += 1; } };
    const toFile = () => { try { fs.copyFileSync(stagingPath, swapPath); fs.renameSync(swapPath, statePath); fileSwaps += 1; } catch { errors += 1; } };
    for (let i = 0; i < 500 && !(symlinkSwaps > 0 && fileSwaps > 0); i += 1) { toSymlink(); toFile(); }
    if (!(symlinkSwaps > 0 && fileSwaps > 0)) { console.log(JSON.stringify({ event: 'RACER_FAILED', symlinkSwaps, fileSwaps, errors })); process.exit(2); }
    console.log(JSON.stringify({ event: 'RACER_ACTIVE', symlinkSwaps, fileSwaps, errors }));
    process.stdin.on('data', () => { stop = true; });
    process.stdin.on('end', () => { stop = true; });
    const timer = setInterval(() => {
      if (stop) {
        clearInterval(timer);
        process.stdin.pause();
        console.log(JSON.stringify({ event: 'RACER_DONE', symlinkSwaps, fileSwaps, errors }));
        return;
      }
      for (let i = 0; i < 8 && !stop; i += 1) { if (i % 2 === 0) toSymlink(); else toFile(); }
    }, 0);
  `;
  const child = raceSpawn(process.execPath, ['-e', code, fx.statePath, fx.stagingPath, fx.swapPath, fx.secretPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  const events = [];
  let stderr = '';
  let buf = '';
  let onActive;
  let onFailed;
  const active = new Promise((resolve, reject) => {
    onActive = resolve;
    onFailed = reject;
  });
  const exited = new Promise((resolve) => child.once('close', (exitCode, signal) => resolve({ exitCode, signal })));
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        ev = { event: 'RAW', line };
      }
      events.push(ev);
      if (ev.event === 'RACER_ACTIVE') onActive(ev);
      if (ev.event === 'RACER_FAILED') onFailed(new Error(`racer could not produce the race: ${line}`));
    }
  });
  child.stderr.on('data', (d) => { stderr += d; });
  exited.then(() => onFailed(new Error('racer exited before RACER_ACTIVE')));
  const handshakeTimer = setTimeout(() => onFailed(new Error('racer handshake timed out after 15 s')), 15000);
  active.then(() => clearTimeout(handshakeTimer), () => clearTimeout(handshakeTimer));
  return {
    child,
    events,
    active,
    exited,
    stderr: () => stderr,
    async stop() {
      child.stdin.end('stop\n');
      const watchdog = setTimeout(() => child.kill(), 10000);
      const exit = await exited;
      clearTimeout(watchdog);
      return exit;
    },
  };
}

test('Multi-process stress: reads and writes racing a symlink-swapping process never leak, never write through, never leave temp files', async (t) => {
  const fx = makeRaceFixture('sf-race-stress-');
  let racer = null;
  try {
    if (!requireSymlinks(t, fx)) return;
    racer = spawnRacer(fx);
    const handshake = await racer.active; // race is provably active before the first read
    assert.ok(handshake.symlinkSwaps > 0 && handshake.fileSwaps > 0, 'racer completed a symlink swap and a file swap before readers start');

    const m = { reads: 0, okManaged: 0, rejected: {}, leaks: 0, writes: 0, writeOk: 0, writeRejected: {} };
    const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
    const rejectedTotal = () => Object.values(m.rejected).reduce((a, b) => a + b, 0);
    const deadline = Date.now() + 5000;
    for (let i = 0; i < 300 || (rejectedTotal() === 0 && Date.now() < deadline); i += 1) {
      const res = wf.readStateFileSafely(fx.statePath);
      m.reads += 1;
      if (JSON.stringify(res).includes(RACE_SECRET)) m.leaks += 1;
      if (res.ok) {
        assert.strictEqual(res.managed, true, 'only a managed payload may pass');
        m.okManaged += 1;
      } else {
        // INVALID_STATE_JSON is deliberately absent: the racer replaces the file by atomic rename, so a torn read is a regression.
        assert.ok(RACE_READ_CODES.includes(res.errorCode), `unexpected errorCode during the race: ${res.errorCode}`);
        bump(m.rejected, res.errorCode);
      }
      const target = wf.validateWritableStateTarget(fx.statePath);
      if (!target.ok) {
        assert.ok(['SYMLINK_STATE_FILE', 'UNMANAGED_STATE_FILE', 'INVALID_STATE_FILE', ...RACE_READ_CODES].includes(target.errorCode), `unexpected write-target code ${target.errorCode}`);
      }
      if (i % 10 === 0) {
        const w = wf.writePrivateStateFile(fx.statePath, RACE_STATE);
        m.writes += 1;
        if (JSON.stringify(w).includes(RACE_SECRET)) m.leaks += 1;
        if (w.ok) m.writeOk += 1;
        else {
          assert.ok(['SYMLINK_STATE_FILE', 'UNMANAGED_STATE_FILE', 'INVALID_STATE_FILE', 'STATE_FILE_WRITE_ERROR', ...RACE_READ_CODES].includes(w.errorCode), `unexpected write errorCode ${w.errorCode}`);
          bump(m.writeRejected, w.errorCode);
        }
      }
    }
    const exit = await racer.stop();
    const done = racer.events.find((e) => e.event === 'RACER_DONE');

    const leftovers = raceFs.readdirSync(fx.dir).filter((f) => f.endsWith('.tmp'));
    let secretInFiles = 0;
    for (const name of raceFs.readdirSync(fx.dir)) {
      if (name === 'secret.json') continue;
      const p = racePath.join(fx.dir, name);
      if (raceFs.lstatSync(p).isFile() && raceFs.readFileSync(p, 'utf8').includes(RACE_SECRET)) secretInFiles += 1;
    }
    const metrics = {
      reads: m.reads, okManaged: m.okManaged, rejected: m.rejected, rejectedTotal: rejectedTotal(),
      writes: m.writes, writeOk: m.writeOk, writeRejected: m.writeRejected,
      racerSwaps: done && { symlink: done.symlinkSwaps, file: done.fileSwaps, errors: done.errors },
      racerExit: exit, secretLeaks: m.leaks, secretInTempFiles: secretInFiles, tmpFilesLeft: leftovers.length,
    };
    t.diagnostic(JSON.stringify(metrics));

    assert.ok(done, 'racer reported RACER_DONE (graceful shutdown)');
    assert.deepStrictEqual(exit, { exitCode: 0, signal: null }, 'racer exited cleanly');
    assert.ok(done.symlinkSwaps >= handshake.symlinkSwaps && done.fileSwaps >= handshake.fileSwaps, 'racer stayed active during the test');
    assert.ok(m.reads >= 300);
    assert.ok(rejectedTotal() > 0, 'the reader must hit the live race at least once (fail-closed rejection)');
    assert.strictEqual(m.leaks, 0, 'secret never returned by a read or a write');
    assert.strictEqual(secretInFiles, 0, 'secret never copied into a temp or state file');
    assert.ok(!racer.stderr().includes(RACE_SECRET), 'secret never appears in racer output');
    assert.deepStrictEqual(leftovers, [], 'no temp file left behind');
    assert.strictEqual(raceFs.readFileSync(fx.secretPath, 'utf8'), fx.secretPayload, 'a symlink target is never written through');
  } finally {
    if (racer && racer.child.exitCode === null && racer.child.signalCode === null) racer.child.kill();
    fx.cleanup();
  }
});

test('Windows separate-process FileShare locks exercise real EBUSY/EPERM fail-closed, FileShare.Delete, and bounded transient recovery', { skip: process.platform !== 'win32' }, async (t) => {
  const tmpDir = raceFs.mkdtempSync(racePath.join(raceOs.tmpdir(), 'sf-win-os-lock-'));
  try {
    const statePath = racePath.join(tmpDir, 'recovery.json');
    const stateV1 = { mode: 'standard', profile: 'FULL', riskFloor: 'HIGH', selectionMode: 'auto' };
    const stateV2 = { mode: 'standard', profile: 'FULL', riskFloor: 'CRITICAL', selectionMode: 'auto' };
    assert.strictEqual(wf.writePrivateStateFile(statePath, stateV1).ok, true);
    const v1Raw = raceFs.readFileSync(statePath, 'utf8');
    const noTmp = (why) => assert.deepStrictEqual(raceFs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')), [], why);

    const READY_TIMEOUT_MS = 60000;
    const READY_POLL_MS = 10;
    const READY_ATTEMPTS = 2;
    let readyCounter = 0;
    const spawnLocker = (psLines) => {
      readyCounter += 1;
      const readyPath = racePath.join(tmpDir, `lock-ready-${readyCounter}.flag`);
      const enc = Buffer.from(psLines.join('; '), 'utf16le').toString('base64');
      const child = raceSpawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], {
        env: { ...process.env, LOCK_TARGET: statePath, LOCK_READY: readyPath },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.readyPath = readyPath;
      child.stdin.on('error', () => {});
      child.stdoutText = '';
      child.stderrText = '';
      child.stdout.on('data', (chunk) => {
        if (child.stdoutText.length < 2000) child.stdoutText += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        if (child.stderrText.length < 2000) child.stderrText += String(chunk);
      });
      // Registered at spawn so a locker that finishes early cannot make the later wait hang.
      child.exited = new Promise((resolve) => {
        let settled = false;
        const done = (code, signal) => { if (!settled) { settled = true; resolve({ code, signal }); } };
        child.once('close', done);
        child.once('error', () => done(child.exitCode, child.signalCode));
      });
      return child;
    };
    const lockerDetail = (child, message, code = child.exitCode, signal = child.signalCode) => {
      const stderr = child.stderrText.trim().replace(/\s+/g, ' ').slice(0, 500);
      const stdout = child.stdoutText.trim().replace(/\s+/g, ' ').slice(0, 200);
      return `${message}: code=${code} signal=${signal}${stderr ? ` stderr=${stderr}` : ''}${stdout ? ` stdout=${stdout}` : ''}`;
    };
    // Readiness is signaled twice: a sentinel file (polled, independent of stdio) and
    // stdout. Either proves the locker acquired the FileShare handle before returning.
    const waitForReady = (child, label) => new Promise((resolve, reject) => {
      let settled = false;
      let timeout;
      let poll;
      const cleanup = () => {
        clearTimeout(timeout);
        clearInterval(poll);
        child.stdout.removeListener('data', onData);
        child.removeListener('error', onError);
        child.removeListener('exit', onExit);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error); else resolve();
      };
      const hasReadyFile = () => {
        try { return raceFs.existsSync(child.readyPath); } catch { return false; }
      };
      const onData = (chunk) => {
        if (String(chunk).includes('LOCK_READY') || hasReadyFile()) finish();
      };
      const onError = (error) => finish(new Error(lockerDetail(child, `Locker spawn failed (${label}): ${error.message}`)));
      const onExit = (code, signal) => {
        if (hasReadyFile()) finish();
        else finish(new Error(lockerDetail(child, `Locker exited before LOCK_READY (${label})`, code, signal)));
      };
      timeout = setTimeout(() => {
        if (hasReadyFile()) finish();
        else finish(new Error(lockerDetail(child, `Locker timeout after ${READY_TIMEOUT_MS} ms (${label})`)));
      }, READY_TIMEOUT_MS);
      poll = setInterval(() => { if (hasReadyFile()) finish(); }, READY_POLL_MS);
      child.stdout.on('data', onData);
      child.on('error', onError);
      child.on('exit', onExit);
    });
    // Process termination on the normal path: the locker must exit by itself with
    // code 0 (releasing its handle), never be killed. Closing stdin (EOF) lets
    // ReadLine return; if a locker is wedged, kill it after a bounded wait so a
    // failed readiness check cannot leak a child process and hang `node --test`.
    const stopLocker = async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return child.exited;
      if (child.stdin.writable) child.stdin.end('release\n');
      const killer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      }, 2000);
      try {
        return await child.exited;
      } finally {
        clearTimeout(killer);
      }
    };
    const release = async (child, label) => {
      const { code, signal } = await stopLocker(child);
      assert.strictEqual(signal, null, `${label}: locker was not killed`);
      assert.strictEqual(code, 0, `${label}: locker exited cleanly`);
    };
    const abortLocker = async (child) => {
      try { await stopLocker(child); } catch {}
      for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
    };
    // Retry only fixture startup (slow/stalled PowerShell launch under CI load);
    // the test body still runs once against the real OS lock after readiness.
    const startLocker = async (psLines, label) => {
      const failures = [];
      for (let attempt = 1; attempt <= READY_ATTEMPTS; attempt += 1) {
        const child = spawnLocker(psLines);
        try {
          await waitForReady(child, label);
          return child;
        } catch (error) {
          failures.push(`attempt ${attempt}: ${error.message}`);
          await abortLocker(child);
        }
      }
      throw new Error(`Locker failed to start (${label}) after ${READY_ATTEMPTS} attempts: ${failures.join(' | ')}`);
    };
    const withLocker = async (psLines, label, fn) => {
      const child = await startLocker(psLines, label);
      let released = false;
      try {
        const result = await fn();
        await release(child, label);
        released = true;
        return result;
      } finally {
        if (!released) await abortLocker(child);
      }
    };
    const readyLines = [
      '[System.IO.File]::WriteAllText($env:LOCK_READY, "LOCK_READY")',
      '[Console]::Out.WriteLine("LOCK_READY")',
      '[Console]::Out.Flush()',
    ];
    const holdLines = (share) => [
      `$s = [System.IO.File]::Open($env:LOCK_TARGET, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, ${share})`,
      ...readyLines,
      '[void][Console]::In.ReadLine()',
      '$s.Close()',
    ];

    // 1. FileShare.None from a separate process: read and write fail closed, original intact, no temp file.
    await withLocker([
      '$s = [System.IO.File]::Open($env:LOCK_TARGET, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)',
      ...readyLines,
      '[void][Console]::In.ReadLine()',
      '$s.Close()',
    ], 'FileShare.None', () => {
      const readWhileNone = wf.readStateFileSafely(statePath);
      assert.strictEqual(readWhileNone.ok, false);
      assert.strictEqual(readWhileNone.errorCode, 'STATE_FILE_READ_ERROR');
      assert.match(readWhileNone.error, /EBUSY|EPERM|EACCES|locked|busy/i);
      const writeWhileNone = wf.writePrivateStateFile(statePath, stateV2);
      assert.strictEqual(writeWhileNone.ok, false);
      assert.strictEqual(writeWhileNone.errorCode, 'STATE_FILE_READ_ERROR');
      assert.match(writeWhileNone.error, /EBUSY|EPERM|EACCES|locked|busy/i);
      noTmp('FileShare.None: no temp file');
    });
    assert.strictEqual(raceFs.readFileSync(statePath, 'utf8'), v1Raw, 'original state uncorrupted after FileShare.None lock');

    // 2. FileShare.Read (no Delete): reads work, the rename hits a real EPERM and fails closed.
    await withLocker(holdLines('[System.IO.FileShare]::Read'), 'FileShare.Read', () => {
      assert.strictEqual(wf.readStateFileSafely(statePath).ok, true, 'a read-share holder does not block reads');
      const writeWhileReadLock = wf.writePrivateStateFile(statePath, stateV2);
      assert.strictEqual(writeWhileReadLock.ok, false);
      assert.strictEqual(writeWhileReadLock.errorCode, 'STATE_FILE_WRITE_ERROR');
      assert.match(writeWhileReadLock.error, /EPERM|EBUSY|EACCES/i);
      noTmp('FileShare.Read: cleanup after a real OS rename failure');
    });
    assert.strictEqual(raceFs.readFileSync(statePath, 'utf8'), v1Raw, 'original state uncorrupted after a real EPERM rename failure');

    // 3. FileShare.Read|Delete: the OS may allow the replace. Either outcome is acceptable, corruption and leaks are not.
    const deleteShareOutcome = await withLocker(holdLines('([System.IO.FileShare]::Read -bor [System.IO.FileShare]::Delete)'),
      'FileShare.Read|Delete', () => {
        assert.strictEqual(wf.readStateFileSafely(statePath).ok, true, 'a read|delete-share holder does not block reads');
        const writeShareDelete = wf.writePrivateStateFile(statePath, stateV2);
        let outcome;
        if (writeShareDelete.ok) {
          outcome = 'replace succeeded';
          assert.strictEqual(JSON.parse(raceFs.readFileSync(statePath, 'utf8')).recoveryState.riskFloor, 'CRITICAL');
        } else {
          outcome = `failed closed (${writeShareDelete.errorCode})`;
          assert.strictEqual(writeShareDelete.errorCode, 'STATE_FILE_WRITE_ERROR');
          assert.match(writeShareDelete.error, /EPERM|EBUSY|EACCES/i);
          assert.strictEqual(raceFs.readFileSync(statePath, 'utf8'), v1Raw, 'a failed replace leaves the original untouched');
        }
        noTmp('FileShare.Read|Delete: no temp file');
        return outcome;
      });
    t.diagnostic(`FileShare.Read|Delete holder: ${deleteShareOutcome}`);

    // 4. Transient lock (~25 ms, releases by itself): the bounded backoff recovers and the write succeeds.
    raceFs.rmSync(statePath, { force: true });
    assert.strictEqual(wf.writePrivateStateFile(statePath, stateV1).ok, true);
    const recoveredWrite = await withLocker([
      '$s = [System.IO.File]::Open($env:LOCK_TARGET, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)',
      ...readyLines,
      '[System.Threading.Thread]::Sleep(25)',
      '$s.Close()',
    ], 'transient lock', () => wf.writePrivateStateFile(statePath, stateV2));
    assert.strictEqual(recoveredWrite.ok, true, recoveredWrite.error || 'transient Windows lock should recover via bounded retry');
    assert.strictEqual(JSON.parse(raceFs.readFileSync(statePath, 'utf8')).recoveryState.riskFloor, 'CRITICAL');
    noTmp('transient lock: no temp file');
  } finally {
    raceFs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
