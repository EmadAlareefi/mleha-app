import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  canApplyAction,
  defaultLineCost,
  parseApprovalCosts,
  parseLedgerAmount,
  parseStaffOrderItems,
  summarizeStockSync,
  sumBalance,
} from '../rules';

describe('parseStaffOrderItems', () => {
  it('rejects an empty cart', () => {
    assert.equal(parseStaffOrderItems([]).ok, false);
    assert.equal(parseStaffOrderItems(null).ok, false);
  });

  it('merges duplicate product/variant lines', () => {
    const result = parseStaffOrderItems([
      { productId: 10, variantId: 'a', quantity: 1 },
      { productId: 10, variantId: 'a', quantity: 2 },
      { productId: 10, variantId: 'b', quantity: 1 },
      { productId: 11, quantity: 1 },
    ]);
    assert.ok(result.ok);
    assert.deepEqual(result.items, [
      { productId: 10, variantId: 'a', quantity: 3 },
      { productId: 10, variantId: 'b', quantity: 1 },
      { productId: 11, variantId: null, quantity: 1 },
    ]);
  });

  it('rejects bad quantities, including merged totals above the cap', () => {
    assert.equal(parseStaffOrderItems([{ productId: 1, quantity: 0 }]).ok, false);
    assert.equal(parseStaffOrderItems([{ productId: 1, quantity: 1.5 }]).ok, false);
    assert.equal(
      parseStaffOrderItems([
        { productId: 1, quantity: 3 },
        { productId: 1, quantity: 3 },
      ]).ok,
      false
    );
  });

  it('rejects an invalid product and too many lines', () => {
    assert.equal(parseStaffOrderItems([{ productId: 'x', quantity: 1 }]).ok, false);
    const many = Array.from({ length: 11 }, (_, i) => ({ productId: i + 1, quantity: 1 }));
    assert.equal(parseStaffOrderItems(many).ok, false);
  });
});

describe('parseApprovalCosts', () => {
  it('requires a non-negative cost for every item and totals them', () => {
    const result = parseApprovalCosts(['a', 'b'], { a: '100.5', b: 0 });
    assert.ok(result.ok);
    assert.deepEqual(result.costs, { a: 100.5, b: 0 });
    assert.equal(result.total, 100.5);
  });

  it('fails when a cost is missing or negative', () => {
    assert.equal(parseApprovalCosts(['a', 'b'], { a: 10 }).ok, false);
    assert.equal(parseApprovalCosts(['a'], { a: -1 }).ok, false);
    assert.equal(parseApprovalCosts(['a'], { a: '' }).ok, false);
    assert.equal(parseApprovalCosts(['a'], null).ok, false);
  });
});

describe('defaultLineCost', () => {
  it('multiplies the unit price by quantity', () => {
    assert.equal(defaultLineCost(199.99, 2), 399.98);
    assert.equal(defaultLineCost(null, 2), 0);
  });
});

describe('canApplyAction', () => {
  it('only allows decisions on pending orders and stock retry on approved ones', () => {
    assert.equal(canApplyAction('PENDING', 'approve'), true);
    assert.equal(canApplyAction('PENDING', 'cancel'), true);
    assert.equal(canApplyAction('APPROVED', 'approve'), false);
    assert.equal(canApplyAction('APPROVED', 'cancel'), false);
    assert.equal(canApplyAction('APPROVED', 'retry-stock'), true);
    assert.equal(canApplyAction('REJECTED', 'retry-stock'), false);
  });
});

describe('summarizeStockSync', () => {
  it('derives the order status from item statuses', () => {
    assert.equal(summarizeStockSync(['success', 'success']), 'success');
    assert.equal(summarizeStockSync(['failed', 'failed']), 'failed');
    assert.equal(summarizeStockSync(['success', 'failed']), 'partial');
    assert.equal(summarizeStockSync(['pending', 'success']), 'pending');
  });
});

describe('sumBalance / parseLedgerAmount', () => {
  it('sums signed amounts', () => {
    assert.equal(sumBalance([-300, '-150.5', 200]), -250.5);
    assert.equal(sumBalance([]), 0);
  });

  it('accepts only positive amounts', () => {
    assert.equal(parseLedgerAmount('120.456'), 120.46);
    assert.equal(parseLedgerAmount(0), null);
    assert.equal(parseLedgerAmount('abc'), null);
  });
});
