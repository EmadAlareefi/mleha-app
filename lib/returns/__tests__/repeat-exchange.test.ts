import assert from 'node:assert/strict';
import test from 'node:test';

import { buildReturnFeeQuote, exchangeFeeKind } from '../fees';
import { calculateExchangeCouponAmount } from '../exchange-coupon-amount';
import { planPieceChanges, type PlanRequest } from '../piece-changes';
import { expandOrderPieces, productEligibility, resolveRequestedPieces, type PieceRuleContext } from '../pieces';
import { recalculateReturnRequestFinancials, splitRequestFinancials, storedRequestAmounts } from '../request-financials';
import { computeRepeatExchangeCredit, findCouponDiscountNet, isExchangeCouponCode } from '../repeat-exchange';

/**
 * Real shape of an order paid with an exchange coupon (prod order 563544576):
 * a 399 dress, coupon 259 (Salla discount 225.22 net), 140 paid in cash.
 */
const exchangedOrder = () => ({
  id: 563544576,
  amounts: {
    total: { amount: 140, currency: 'SAR' },
    shipping_cost: { amount: 0 },
    discounts: [{ code: 'EXCHANGE-SIAFKUMTA', discount: '225.22', discounted_shipping: '0.00' }],
  },
  items: [
    {
      id: 11,
      quantity: 1,
      name: 'dress',
      product: { id: 100 },
      amounts: {
        price_without_tax: { amount: 346.96 },
        tax: { amount: { amount: 18.26 } },
        total_discount: { amount: 225.22 },
        total: { amount: 140 },
      },
    },
  ],
});

const emptyCtx = (extra: Partial<PieceRuleContext> = {}): PieceRuleContext => ({
  oneRiyalProductIds: new Set(),
  discountedProductIds: new Set(),
  outletProductIds: new Set(),
  nationalDayProductIds: new Set(),
  windowExpiredProductIds: new Set(),
  ...extra,
});

test('repeat exchange fee is 60, the first exchange stays 40 and the return 60', () => {
  assert.equal(buildReturnFeeQuote('repeat_exchange', 'SAR').processingFee, 60);
  assert.equal(buildReturnFeeQuote('exchange', 'SAR').processingFee, 40);
  assert.equal(buildReturnFeeQuote('return', 'SAR').processingFee, 60);
  assert.equal(exchangeFeeKind(true), 'repeat_exchange');
  assert.equal(exchangeFeeKind(false), 'exchange');
  // Converted like the other fees: 60 SAR at 1 AED = 1.02 SAR.
  assert.equal(buildReturnFeeQuote('repeat_exchange', 'AED', 1.02, 'env').processingFee, 58.82);
});

test('exchange coupon codes are recognised by their EX prefix', () => {
  assert.equal(isExchangeCouponCode('EXCHANGE-ABC'), true);
  assert.equal(isExchangeCouponCode('exo-abc'), true);
  assert.equal(isExchangeCouponCode('SUMMER10'), false);
  assert.equal(isExchangeCouponCode(null), false);
  assert.equal(findCouponDiscountNet(exchangedOrder(), 'exchange-siafkumta'), 225.22);
  assert.equal(findCouponDiscountNet(exchangedOrder(), 'OTHER'), null);
});

test('the owner example: 259 coupon + 140 cash − 60 = 339', () => {
  const order = exchangedOrder();
  const credit = computeRepeatExchangeCredit({ order, couponCode: 'EXCHANGE-SIAFKUMTA', sourceCouponAmount: 259 });
  assert.equal(credit.couponUsed, 259);
  assert.deepEqual(credit.unitCreditByOrderItemId, { '11': 259 });

  const [piece] = expandOrderPieces(order, credit.unitCreditByOrderItemId);
  assert.equal(piece.unitPrice, 399);

  const split = splitRequestFinancials({
    pieces: [{ type: 'exchange', price: piece.unitPrice }],
    originalShipping: 0,
    returnProcessingFee: buildReturnFeeQuote('return', 'SAR').processingFee,
    exchangeProcessingFee: buildReturnFeeQuote('repeat_exchange', 'SAR').processingFee,
  });
  assert.equal(split.processingFee, 60);
  assert.equal(split.couponAmount, 339);
});

test('without a known source request the Salla discount grossed up is used', () => {
  const credit = computeRepeatExchangeCredit({ order: exchangedOrder(), couponCode: 'EXCHANGE-SIAFKUMTA' });
  assert.equal(credit.couponUsed, 259);
});

test('the coupon credited never exceeds what the first exchange gave', () => {
  const credit = computeRepeatExchangeCredit({ order: exchangedOrder(), couponCode: 'EXCHANGE-SIAFKUMTA', sourceCouponAmount: 200 });
  assert.equal(credit.couponUsed, 200);
});

test('the coupon is spread over several lines by their net value, per unit', () => {
  const order = {
    amounts: { discounts: [{ code: 'EXCHANGE-X', discount: '300' }, { code: 'OFFER', discount: '50' }] },
    items: [
      { id: 1, quantity: 2, amounts: { price_without_tax: { amount: 100 } } },
      { id: 2, quantity: 1, amounts: { price_without_tax: { amount: 200 } } },
    ],
  };
  const credit = computeRepeatExchangeCredit({ order, couponCode: 'EXCHANGE-X', sourceCouponAmount: 345 });
  // 300 net × 1.15 = 345; the offer's discount is not part of the coupon.
  assert.equal(credit.couponUsed, 345);
  // Weights 200 and 200: half each, line 1 split over its 2 units.
  assert.deepEqual(credit.unitCreditByOrderItemId, { '1': 86.25, '2': 172.5 });
});

test('a repeat order allows exchange only; category blocks still win', () => {
  const ctx = emptyCtx({ repeatExchange: true, oneRiyalProductIds: new Set(['1']) });
  assert.deepEqual(productEligibility('100', ctx).allowedTypes, ['exchange']);
  assert.ok(productEligibility('100', ctx).exchangeOnlyReason);
  assert.equal(productEligibility('1', ctx).blockedCode, 'ONE_RIYAL_OFFER');

  // Past the window with a return-only exception: nothing left to allow.
  const returnOnly = emptyCtx({
    repeatExchange: true,
    windowExpiredProductIds: new Set(['100']),
    windowOverride: true,
    windowOverrideScope: 'return',
  });
  assert.equal(productEligibility('100', returnOnly).blockedCode, 'REPEAT_EXCHANGE_ONLY');
});

test('create: a return piece on a repeat order is refused, an exchange piece is priced with the credit', () => {
  const order = exchangedOrder();
  const ctx = emptyCtx({ repeatExchange: true });
  const rules = (productId: string) => productEligibility(productId, ctx);
  const credit = { '11': 259 };

  const refused = resolveRequestedPieces(order, [{ orderItemId: 11, unitIndex: 0, type: 'return', ribbonRemoved: false }], {
    rules,
    unitCreditByOrderItemId: credit,
  });
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.code, 'EXCHANGE_ONLY');

  const accepted = resolveRequestedPieces(order, [{ orderItemId: 11, unitIndex: 0, type: 'exchange', ribbonRemoved: false }], {
    rules,
    unitCreditByOrderItemId: credit,
  });
  assert.equal(accepted.ok && accepted.pieces[0].unitPrice, 399);
});

test('stored recomputes keep the 60 fee on a repeat exchange', () => {
  const items = [{ type: 'exchange', price: 399, quantity: 1 }];
  const repeat = storedRequestAmounts({ items, shippingAmount: 0, currency: 'SAR', repeatExchange: true });
  assert.equal(repeat.returnFee, 60);
  assert.equal(repeat.creditAmount, 339);
  const first = storedRequestAmounts({ items, shippingAmount: 0, currency: 'SAR' });
  assert.equal(first.returnFee, 40);

  const recalculated = recalculateReturnRequestFinancials({
    type: 'exchange',
    currency: 'SAR',
    exchangeRate: 1,
    totalRefundAmount: 339,
    returnFee: 60,
    shippingAmount: 0,
    items: [{ price: 399, quantity: 1 }],
    repeatExchange: true,
  });
  assert.equal(recalculated.returnFee, 60);
  assert.equal(recalculated.totalRefundAmount, 339);

  const coupon = calculateExchangeCouponAmount({
    items: [{ price: 399, quantity: 1 }],
    shippingAmount: 0,
    currency: 'SAR',
    repeatExchange: true,
  } as any);
  assert.equal(coupon.processingFee, 60);
  assert.equal(coupon.fullAmount, 339);
});

test('staff cannot switch a repeat exchange piece to a return', () => {
  const request: PlanRequest = {
    status: 'delivered',
    processingStatus: 'idle',
    refundStatus: 'none',
    couponCode: null,
    exchangeMode: 'coupon',
    shippingAmount: 0,
    currency: 'SAR',
    repeatExchange: true,
    items: [{ id: 'a', type: 'exchange', price: 399, quantity: 1, productId: '100', productName: 'dress' }],
  };
  const plan = planPieceChanges(request, { setAll: 'return' });
  assert.equal(plan.ok, false);
  assert.equal(!plan.ok && plan.code, 'REPEAT_EXCHANGE');

  const allowed = planPieceChanges({ ...request, repeatExchange: false }, { setAll: 'return' });
  assert.equal(allowed.ok, true);
});
