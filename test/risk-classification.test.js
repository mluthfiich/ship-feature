const { test } = require('node:test');
const assert = require('node:assert');
const wf = require('../skills/ship-feature/scripts/workflow-check.js');

const MANDATORY = ['pm-architect', 'spec-compliance-reviewer', 'quality-unslop-reviewer', 'qa-engineer'];

function assertFullDecision(prompt, expectedRisk, expectedCategory, { affectedPaths = [], initialRisk = null } = {}) {
  const res = wf.classifyAndRoute({ featurePrompt: prompt, affectedPaths, initialRisk });
  assert.strictEqual(res.ok, true, res.error);
  assert.strictEqual(res.risk, expectedRisk, `risk for "${prompt}"`);
  assert.strictEqual(res.category, expectedCategory, `category for "${prompt}"`);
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
    'Dokumentasikan dan ubah logika pembayaran.',
    'Tuliskan panduan lalu perbaiki aturan penagihan.',
    'Ubah aturan settlement dan dokumentasikan perubahannya.',
    'Explain and change refund calculation',
  ]) {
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
    'Dokumentasikan prosedur pemulihan akun.',
  ]) {
    const res = assertFullDecision(docPrompt, 'LOW', 'DOCUMENTATION');
    assert.strictEqual(res.profile, 'QUICK');
    assert.deepStrictEqual(res.selectedAgents, [], `no agents for "${docPrompt}"`);
    assert.strictEqual(res.directOrchestrator, 'safe-doc-edit');
  }

  for (const readPrompt of [
    'Explain how billing calculation works.',
    'Inspect payment processing implementation.',
    'Explain how refund calculations work.',
    'Jelaskan cara kerja sistem refund.',
    'Inspect existing authentication logic',
  ]) {
    const res = assertFullDecision(readPrompt, 'LOW', 'ANALYSIS');
    assert.strictEqual(res.profile, 'QUICK');
    assert.deepStrictEqual(res.selectedAgents, [], `no agents for "${readPrompt}"`);
    assert.strictEqual(res.directOrchestrator, 'read-only-inspection');
  }

  const rev = assertFullDecision('Review authentication architecture.', 'LOW', 'REVIEW');
  assert.strictEqual(rev.profile, 'QUICK');
  assert.deepStrictEqual(rev.selectedAgents, ['quality-unslop-reviewer']);
});

test('Group D & E: Destructive operations (CRITICAL) and financial modifications (HIGH)', () => {
  for (const critPrompt of [
    'Delete all production customer records.',
    'Remove customer accounts in bulk.',
    'Erase historical user data.',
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

  for (const finPrompt of [
    'Modify refund calculation.',
    'Change settlement rules.',
    'Update financial reconciliation logic.',
    'Change payment fee formulas.',
    'Update payment fee calculation',
    'Ubah aturan tagihan pelanggan.',
    'Perbaiki perhitungan pengembalian dana.',
  ]) {
    const res = assertFullDecision(finPrompt, 'HIGH', 'SECURITY');
    assert.ok(res.selectedAgents.includes('backend-engineer'), finPrompt);
  }
});

test('Group F, G & H: Negation + mixed intent, UI-only harmless styling, variations, and post-discovery escalation', () => {
  // Group F: Negation without affirmative mutation stays LOW; with affirmative billing mutation becomes HIGH
  assertFullDecision('Explain why production records must not be deleted.', 'LOW', 'ANALYSIS');
  assertFullDecision('Document why database destruction must be avoided.', 'LOW', 'DOCUMENTATION');

  const mixed1 = assertFullDecision('Do not delete customer records; update the refund calculation.', 'HIGH', 'SECURITY');
  assert.ok(mixed1.selectedAgents.includes('backend-engineer'));
  const mixed2 = assertFullDecision('Jangan hapus data pelanggan, tetapi ubah perhitungan tagihan.', 'HIGH', 'SECURITY');
  assert.ok(mixed2.selectedAgents.includes('backend-engineer'));
  const mixed3 = assertFullDecision('Inspect authentication and improve password hashing.', 'HIGH', 'SECURITY');
  assert.ok(mixed3.selectedAgents.includes('backend-engineer'));

  // Group G: Strictly visual payment/refund/invoice UI changes stay LOW / QUICK / frontend-engineer
  for (const uiPrompt of [
    'Change the color of the payment button.',
    'Update invoice page spacing.',
    'Improve the payment page responsive layout.',
    'Update CSS for the refund dashboard.',
  ]) {
    const res = wf.classifyAndRoute({ featurePrompt: uiPrompt });
    assert.strictEqual(res.risk, 'LOW', uiPrompt);
    assert.strictEqual(res.profile, 'QUICK', uiPrompt);
    assert.deepStrictEqual(res.selectedAgents, ['frontend-engineer'], uiPrompt);
  }

  // Group H: Casing, extra whitespace, and post-discovery sensitive path escalation (Section 7.1)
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
