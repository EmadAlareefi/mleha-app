import test from 'node:test';
import assert from 'node:assert/strict';
import { creditStateAfterRemoval, isDefiniteErpRefusal, planCredit, type CreditLine } from '../erp-credit-rules';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 31, 10, minutes));
const line = (over: Partial<CreditLine> = {}): CreditLine => ({
  erpCredit: 'needed', name: 'فستان', sku: 'S1', quantity: 1, unitPrice: 100, error: null, updatedAt: at(0), ...over,
});
const refund = { amount: 100, currency: 'SAR', orderCurrency: 'SAR', saleInvoiceId: '55' };

test('a credit note is needed only when the sale was invoiced with the piece', () => {
  const removal = { removalStartedAt: at(10), unitPrice: 100 };
  assert.equal(creditStateAfterRemoval({ ...removal, saleSentAt: null }), 'not_needed');
  assert.equal(creditStateAfterRemoval({ ...removal, saleSentAt: at(5) }), 'needed');
  assert.equal(creditStateAfterRemoval({ ...removal, saleSentAt: at(12) }), 'check');
  assert.equal(creditStateAfterRemoval({ ...removal, unitPrice: 0, saleSentAt: at(5) }), 'not_needed');
  assert.equal(creditStateAfterRemoval({ ...removal, unitPrice: null, saleSentAt: at(5) }), 'needed');
});

test('one credit note covers every line, at the price paid', () => {
  const plan = planCredit([line({ quantity: 2 }), line({ unitPrice: 49.5 })], { ...refund, amount: 249.5 }, at(1));
  assert.deepEqual([plan.total, plan.canSend, plan.status], [249.5, true, 'ready']);
});

test('an amount, price or SKU that does not add up is left to the accountant', () => {
  assert.equal(planCredit([line()], { ...refund, amount: 80 }, at(1)).canSend, false);
  assert.equal(planCredit([line({ unitPrice: null })], refund, at(1)).canSend, false);
  assert.equal(planCredit([line({ sku: ' ' })], refund, at(1)).canSend, false);
  // Nothing was paid back on a cash order, so there is nothing to compare with.
  assert.equal(planCredit([line()], { ...refund, amount: 0 }, at(1)).canSend, true);
  assert.equal(planCredit([line()], { ...refund, amount: null }, at(1)).canSend, true);
});

test('an unclear attempt is never sent again without a person', () => {
  const unknown = planCredit([line({ erpCredit: 'unknown', error: 'timeout' })], refund, at(1));
  assert.deepEqual([unknown.canSend, unknown.unclear], [false, true]);
  const running = planCredit([line({ erpCredit: 'posting' })], refund, at(1));
  assert.deepEqual([running.canSend, running.unclear], [false, false]);
  const stuck = planCredit([line({ erpCredit: 'posting' })], refund, at(6));
  assert.deepEqual([stuck.canSend, stuck.unclear], [false, true]);
});

test('a sale invoiced around the removal is checked first', () => {
  const plan = planCredit([line({ erpCredit: 'check' })], refund, at(1));
  assert.deepEqual([plan.canSend, plan.status], [true, 'waiting']);
});

test('only an answer from ERP counts as a refusal', () => {
  assert.equal(isDefiniteErpRefusal('ERP API returned 400: bad'), true);
  assert.equal(isDefiniteErpRefusal('ERP API returned 530: tunnel'), true);
  assert.equal(isDefiniteErpRefusal('ERP API returned 504: timeout'), false);
  assert.equal(isDefiniteErpRefusal('fetch failed'), false);
});
