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
