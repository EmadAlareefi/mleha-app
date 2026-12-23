import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateAffiliateOrder,
  calculateCommissionableNetAmount,
  getAffiliateCommissionRate,
  getOrderSarRate,
  isNationalDayOffersCategory,
} from '../affiliate-metrics';

test('keeps the historical rate through July 24 in Riyadh', () => {
  assert.equal(getAffiliateCommissionRate(new Date('2026-07-24T20:59:59.999Z'), 10), 10);
});

test('uses 5% from July 25 in Riyadh regardless of the stored rate', () => {
  assert.equal(getAffiliateCommissionRate(new Date('2026-07-24T21:00:00.000Z'), 10), 5);
  assert.equal(getAffiliateCommissionRate(new Date('2026-08-01T00:00:00.000Z'), 12), 5);
});

test('removes National Day items from the commission base only', () => {
  assert.equal(calculateCommissionableNetAmount(230, 30, 80), 102);
  assert.equal(calculateCommissionableNetAmount(230, 30, 250), 0);
});

test('pauses commissions November 3–7 inclusive in Riyadh', () => {
  assert.equal(getAffiliateCommissionRate(new Date('2026-11-02T20:59:59.999Z'), 10), 5);
  assert.equal(getAffiliateCommissionRate(new Date('2026-11-02T21:00:00.000Z'), 10), 0);
  assert.equal(getAffiliateCommissionRate(new Date('2026-11-05T12:00:00.000Z'), null, 12), 0);
  assert.equal(getAffiliateCommissionRate(new Date('2026-11-07T20:59:59.999Z'), 5), 0);
});

test('automatically resumes 5% on November 8 in Riyadh even for a stored zero rate', () => {
  assert.equal(getAffiliateCommissionRate(new Date('2026-11-07T21:00:00.000Z'), 0), 5);
  assert.equal(getAffiliateCommissionRate(new Date('2026-11-09T00:00:00.000Z'), 0), 5);
});

test('matches the National Day offers category for every order date', () => {
  assert.equal(isNationalDayOffersCategory('  عروض  اليوم الوطني '), true);
  assert.equal(isNationalDayOffersCategory('عروض أخرى'), false);
});

const order = (overrides: Partial<Parameters<typeof calculateAffiliateOrder>[0]> = {}) => ({
  totalAmount: 120,
  shippingAmount: 20,
  currency: 'SAR',
  exchangeRate: { rate: '1.00000000', base_currency: 'SAR', exchange_currency: 'SAR' },
  affiliateCommission: 10,
  placedAt: new Date('2026-06-01T00:00:00.000Z'),
  statusSlug: 'delivered',
  statusName: null,
  ...overrides,
});
const rate = (value: string, currency: string) => ({ rate: value, base_currency: 'SAR', exchange_currency: currency });
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

test('SAR orders are unchanged by currency conversion', () => {
  const amounts = calculateAffiliateOrder(order(), 0);
  near(amounts.netAmount, 85);
  near(amounts.earnedCommission, 8.5);
});

test('converts foreign orders to SAR with the rate stored on the order', () => {
  const kwd = calculateAffiliateOrder(order({ currency: 'KWD', exchangeRate: rate('12.25', 'KWD') }), 0);
  near(kwd.netAmount, 1041.25);
  near(kwd.earnedCommission, 104.125);
  near(kwd.originalNetAmount, 85);
  assert.equal(kwd.originalCurrency, 'KWD');

  const iqd = calculateAffiliateOrder(
    order({ totalAmount: 200000, shippingAmount: 0, currency: 'IQD', exchangeRate: rate('0.0025', 'IQD') }), 0
  );
  near(iqd.netAmount, 425);
});

test('removes excluded items in the order currency before converting', () => {
  const amounts = calculateAffiliateOrder(order({ currency: 'KWD', exchangeRate: rate('12', 'KWD') }), 50);
  near(amounts.netAmount, 510);
});

test('undelivered foreign orders have pending but no earned commission', () => {
  const amounts = calculateAffiliateOrder(
    order({ currency: 'USD', exchangeRate: rate('3.75', 'USD'), statusSlug: 'shipped' }), 0
  );
  near(amounts.potentialCommission, 31.875);
  assert.equal(amounts.earnedCommission, 0);
});

test('never counts a foreign amount as SAR when there is no usable rate', () => {
  const amounts = calculateAffiliateOrder(order({ currency: 'XYZ', exchangeRate: null }), 0);
  assert.equal(amounts.sarRate, null);
  assert.equal(amounts.netAmount, 0);
  assert.equal(amounts.earnedCommission, 0);
});

test('orders without any currency are SAR', () => {
  assert.equal(getOrderSarRate(null, null), 1);
  assert.equal(getOrderSarRate(null, rate('12', 'KWD')), 12);
});
