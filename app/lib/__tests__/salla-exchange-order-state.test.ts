import assert from 'node:assert/strict';
import test from 'node:test';
import { isOrderPaid, toOrderState } from '../salla-exchange-order';

const order = (remainingAction: Record<string, unknown> | undefined, slug = 'under_review') => ({
  id: 1,
  reference_id: 2,
  status: { slug },
  amounts: { total: { amount: 75, currency: 'SAR' } },
  payment_actions: remainingAction ? { remaining_action: remainingAction } : undefined,
});

test('a missing remaining amount is treated as unpaid, not paid', () => {
  const state = toOrderState(order(undefined));
  assert.equal(state.remainingAmount, 75);
  assert.equal(isOrderPaid(state), false);
});

test('an explicit zero remaining amount on a paid status is paid', () => {
  const state = toOrderState(order({ remaining_amount: { amount: 0 }, paid_amount: { amount: 75 } }));
  assert.equal(state.remainingAmount, 0);
  assert.equal(state.paidAmount, 75);
  assert.equal(isOrderPaid(state), true);
});

test('payment_pending is never paid', () => {
  assert.equal(isOrderPaid(toOrderState(order({ remaining_amount: { amount: 0 } }, 'payment_pending'))), false);
});

test('the custom status id tells the hold apart from "طلب جديد" (same base id and slug)', () => {
  const held = toOrderState({
    id: 1,
    status: { id: 566146469, slug: 'under_review', name: 'تحت المراجعة حجز قطع', customized: { id: 1576217163 } },
    amounts: { total: { amount: 75 } },
  });
  assert.equal(held.customStatusId, '1576217163');
  assert.equal(held.statusName, 'تحت المراجعة حجز قطع');
  const plain = toOrderState({ id: 1, status: { id: 449146439, slug: 'under_review' }, amounts: { total: { amount: 75 } } });
  assert.equal(plain.customStatusId, '449146439');
  assert.equal(toOrderState({ id: 1 }).customStatusId, null);
});

test('paid in Salla: remaining_amount null with has_remaining_amount false is paid (304402785, Tamara)', () => {
  const state = toOrderState(
    order({ remaining_amount: null, has_remaining_amount: false, paid_amount: { amount: 75 }, checkout_url: '' }),
  );
  assert.equal(state.remainingAmount, 0);
  assert.equal(isOrderPaid(state), true);
});

test('has_remaining_amount false without the full amount paid is still unpaid', () => {
  const state = toOrderState(order({ remaining_amount: null, has_remaining_amount: false, paid_amount: { amount: 0 } }));
  assert.equal(state.remainingAmount, 75);
  assert.equal(isOrderPaid(state), false);
});

test('a coupon at checkout that covers everything (total 0, "free") is paid (304860264)', () => {
  const state = toOrderState({
    id: 1,
    status: { slug: 'under_review', customized: { id: 449146439 } },
    amounts: { total: { amount: 0, currency: 'SAR' } },
    payment_method: 'free',
    payment_actions: { remaining_action: { remaining_amount: null, has_remaining_amount: false, paid_amount: { amount: 0 }, checkout_url: '' } },
  });
  assert.equal(isOrderPaid(state), true);
});

test('a total-0 order still awaiting payment, or with no status at all, is not paid', () => {
  const base = { id: 1, amounts: { total: { amount: 0 } } };
  assert.equal(isOrderPaid(toOrderState({ ...base, status: { slug: 'payment_pending' } })), false);
  assert.equal(isOrderPaid(toOrderState(base)), false);
  assert.equal(isOrderPaid(toOrderState({})), false);
});
