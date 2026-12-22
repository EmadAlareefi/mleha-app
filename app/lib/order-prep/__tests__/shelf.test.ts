import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfComplete, shelfConfirm, shelfLabelMatches, shelfLabelTyped, shelfScan } from '../shelf-rules';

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

test('pieces can be confirmed by tapping, one unit at a time and never past the quantity', () => {
  const first = shelfConfirm(items, {}, 0)!;
  assert.deepEqual(first, { 0: 1 });
  const second = shelfConfirm(items, first, 0)!;
  assert.equal(shelfConfirm(items, second, 0), null);
  assert.equal(shelfConfirm(items, second, 9), null);
  assert.equal(shelfConfirm(items, second, undefined), null);
  assert.equal(shelfComplete(items, second), false);
  assert.equal(shelfComplete(items, shelfConfirm(items, second, 1)!), true);
});

test('a typed label needs its last four digits, in Arabic or Latin digits', () => {
  assert.equal(shelfLabelTyped('306875922', '5922'), true);
  assert.equal(shelfLabelTyped('306875922', '٥٩٢٢'), true);
  assert.equal(shelfLabelTyped('306875922', '306875922'), true);
  assert.equal(shelfLabelTyped('306875922', '922'), false);
  assert.equal(shelfLabelTyped('306875922', '5923'), false);
  assert.equal(shelfLabelTyped('306875922', ''), false);
  assert.equal(shelfLabelTyped('306875922', undefined), false);
  assert.equal(shelfLabelTyped('', ''), false);
});
