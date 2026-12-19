import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfComplete, shelfLabelMatches, shelfScan } from '../shelf-rules';

const items = [
  { index: 0, sku: 'D', size: 'M', quantity: 2 },
  { index: 1, sku: 'D', size: 'L', quantity: 1 },
];

test('a reservation requires every unit in the correct size before printing', () => {
  assert.equal(shelfComplete([], {}), false);
  assert.equal(shelfScan(items, {}, 'other'), null);
  const first = shelfScan(items, {}, 'D|L')!;
  assert.deepEqual(first, { 1: 1 });
  assert.equal(shelfScan(items, first, 'D|L'), null);
  const second = shelfScan(items, first, 'D|M')!;
  assert.equal(shelfComplete(items, second), false);
  assert.equal(shelfComplete(items, shelfScan(items, second, 'D|M')!), true);
});

test('pickup and storage require the exact replacement label', () => {
  assert.equal(shelfLabelMatches('0123', '123'), false);
  assert.equal(shelfLabelMatches('0123', '0123\r'), true);
  assert.equal(shelfLabelMatches('0123', undefined), false);
  assert.equal(shelfLabelMatches('', ''), false);
});
