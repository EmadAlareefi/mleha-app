import assert from 'node:assert/strict';
import test from 'node:test';
import {
  excludeTestCouponSql,
  matchTestCoupon,
  orderCouponCodes,
  parseStoredCouponCodes,
  sanitizeCouponCodes,
} from '@/app/lib/test-coupons';

const order = (...codes: unknown[]) => ({ amounts: { discounts: codes.map((code) => ({ code, discount: '0.00' })) } });

test('codes are trimmed, lowercased, de-duplicated; junk dropped', () => {
  assert.deepEqual(sanitizeCouponCodes([' ML ', 'ml', 'Gold', '', 'has space', 7, null]), ['ml', 'gold']);
  assert.deepEqual(sanitizeCouponCodes('ml'), []);
  assert.deepEqual(parseStoredCouponCodes('["A","b"]'), ['a', 'b']);
  assert.deepEqual(parseStoredCouponCodes('not json'), []);
  assert.deepEqual(parseStoredCouponCodes(null), []);
});

test('order coupon codes come from amounts.discounts[].code', () => {
  assert.deepEqual(orderCouponCodes(order('ML', 'gold')), ['ml', 'gold']);
  assert.deepEqual(orderCouponCodes({ amounts: { discounts: 'x' } }), []);
  assert.deepEqual(orderCouponCodes(null), []);
});

test('an order matches a test coupon regardless of case', () => {
  assert.equal(matchTestCoupon(order('Gold', 'ML'), ['ml']), 'ml');
  assert.equal(matchTestCoupon(order('gold'), ['ml']), null);
  assert.equal(matchTestCoupon(order('ml'), []), null);
  assert.equal(matchTestCoupon({}, ['ml']), null);
});

test('exclusion SQL is empty without codes', () => {
  assert.equal(excludeTestCouponSql('o', []).text, '');
  const sql = excludeTestCouponSql('o', ['ml']);
  assert.match(sql.text, /^AND NOT EXISTS/);
  assert.ok(sql.text.includes('o."rawOrder"'));
});
