import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocate,
  applyExpectedDate,
  checkDecision,
  heldState,
  isDifferentShipment,
  isLate,
  needsEscalation,
  parseExpectedDate,
  shippableQuantity,
  unfilled,
  variantKey,
  type LineFacts,
} from '@/app/lib/shortages/rules';

const line = (patch: Partial<LineFacts> = {}): LineFacts => ({
  state: 'sourcing',
  orderedQuantity: 1,
  quantityMissing: 1,
  quantityAllocated: 0,
  ...patch,
});
const at = (iso: string) => new Date(iso);
const waiting = (lineId: string, placed: string | null, need = 1, created = '2026-12-20T00:00:00Z') => ({
  lineId,
  placedAt: placed ? at(placed) : null,
  caseCreatedAt: at(created),
  need,
});

test('three pieces for five orders go to the three oldest', () => {
  const result = allocate(3, [
    waiting('e', '2026-12-05T00:00:00Z'),
    waiting('a', '2026-12-01T00:00:00Z'),
    waiting('d', '2026-12-04T00:00:00Z'),
    waiting('c', '2026-12-03T00:00:00Z'),
    waiting('b', '2026-12-02T00:00:00Z'),
  ]);
  assert.deepEqual(result.allocations.map((entry) => entry.lineId), ['a', 'b', 'c']);
  assert.equal(result.remaining, 0);
});

test('an order needing two takes two, and leftovers are reported', () => {
  assert.deepEqual(allocate(4, [waiting('b', '2026-12-02T00:00:00Z'), waiting('a', '2026-12-01T00:00:00Z', 2)]), {
    allocations: [
      { lineId: 'a', quantity: 2 },
      { lineId: 'b', quantity: 1 },
    ],
    remaining: 1,
  });
});

test('original order time decides, not when the shortage was reported', () => {
  const result = allocate(1, [
    waiting('late-order', '2026-12-10T00:00:00Z', 1, '2026-12-11T00:00:00Z'),
    waiting('old-order', '2026-12-01T00:00:00Z', 1, '2026-12-15T00:00:00Z'),
  ]);
  assert.equal(result.allocations[0].lineId, 'old-order');
});

test('sizes that share one SKU have different keys', () => {
  const base = { productId: '10', sku: 'S01412', size: null, color: null };
  assert.notEqual(variantKey({ ...base, valueIds: ['1'] }), variantKey({ ...base, valueIds: ['2'] }));
  assert.equal(variantKey({ ...base, valueIds: ['2', '7'] }), variantKey({ ...base, valueIds: ['7', '2'] }));
  assert.notEqual(variantKey({ ...base, valueIds: [], size: '6' }), variantKey({ ...base, valueIds: [], size: '8' }));
});

test('two ordered with one missing: one ships now, both after it arrives', () => {
  const short = line({ orderedQuantity: 2 });
  assert.equal(shippableQuantity(short), 1);
  assert.equal(unfilled(short), 1);
  assert.equal(shippableQuantity({ ...short, quantityAllocated: 1 }), 2);
  assert.equal(shippableQuantity({ ...short, state: 'refunded' }), 1);
  assert.equal(unfilled({ ...short, state: 'refunded' }), 0);
});

test('a case waits for sourcing until every piece has a result, then for the customer', () => {
  assert.equal(heldState(null, [line({ state: 'expected' }), line()]), 'sourcing');
  assert.equal(heldState(null, [line({ state: 'expected' }), line({ state: 'unavailable' })]), 'awaiting_decision');
  assert.equal(heldState('wait', [line({ state: 'expected' })]), 'waiting_stock');
  assert.equal(heldState('wait', [line({ state: 'late' })]), 'sourcing');
});

test('decisions are refused when they cannot be carried out', () => {
  const base = { state: 'awaiting_decision', shelfState: 'stored', lines: [line({ state: 'expected' })], hasAvailable: true };
  assert.equal(checkDecision({ ...base, decision: 'wait' }).ok, true);
  assert.equal(checkDecision({ ...base, decision: 'wait', lines: [line({ state: 'unavailable' })] }).ok, false);
  assert.equal(checkDecision({ ...base, decision: 'ship_available', hasAvailable: false }).ok, false);
  assert.equal(checkDecision({ ...base, decision: 'refund_missing', hasAvailable: false }).ok, false);
  assert.equal(checkDecision({ ...base, decision: 'cancel_order', shelfState: 'to_store' }).ok, false);
  assert.equal(checkDecision({ ...base, decision: 'cancel_order', state: 'processing' }).ok, false);
});

test('a promised day is late only after it ends in Riyadh', () => {
  const parsed = parseExpectedDate('2026-12-30', at('2026-12-29T09:00:00Z'));
  assert.ok(parsed.ok);
  assert.equal(isLate(parsed.expectedAt, at('2026-12-30T20:59:00Z')), false); // 23:59 Riyadh
  assert.equal(isLate(parsed.expectedAt, at('2026-12-30T21:00:01Z')), true); // 00:00 next day
  assert.equal(isLate(null, at('2027-01-01T00:00:00Z')), false);
});

test('today is a valid date, yesterday and nonsense are not', () => {
  const now = at('2026-12-29T20:00:00Z');
  assert.equal(parseExpectedDate('2026-12-29', now).ok, true);
  assert.equal(parseExpectedDate('2026-12-28', now).ok, false);
  assert.equal(parseExpectedDate('soon', now).ok, false);
  assert.equal(parseExpectedDate(undefined, now).ok, false);
  assert.equal(parseExpectedDate('2036-01-01', now).ok, false);
});

test('the first promise is kept, and the second postponement suggests escalation', () => {
  const first = applyExpectedDate({ originalExpectedAt: null, expectedAt: null, postponements: 0 }, at('2026-12-30T20:59:59Z'));
  assert.equal(first.postponements, 0);
  const second = applyExpectedDate(first, at('2027-01-05T20:59:59Z'));
  const earlier = applyExpectedDate(second, at('2027-01-04T20:59:59Z'));
  const third = applyExpectedDate(earlier, at('2027-01-09T20:59:59Z'));
  assert.equal(third.originalExpectedAt?.toISOString(), '2026-12-30T20:59:59.000Z');
  assert.deepEqual([second.postponements, earlier.postponements, third.postponements], [1, 1, 2]);
  assert.equal(needsEscalation(second.postponements), false);
  assert.equal(needsEscalation(third.postponements), true);
});

test('a second waybill is told apart from an update of the first', () => {
  const first = { shipmentId: '1', tracking: 'A' };
  assert.equal(isDifferentShipment(first, { shipmentId: '1', tracking: 'B' }), false);
  assert.equal(isDifferentShipment(first, { shipmentId: '2', tracking: null }), true);
  assert.equal(isDifferentShipment({ shipmentId: null, tracking: 'A' }, { shipmentId: '2', tracking: 'B' }), true);
  assert.equal(isDifferentShipment({ shipmentId: null, tracking: null }, { shipmentId: '2', tracking: 'B' }), false);
});
