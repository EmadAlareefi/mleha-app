import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decideExchangeRelease,
  exchangePieceFailed,
  exchangeReturnArrived,
  carrierPickedUp,
  parseExchangeReleaseTrigger,
  holdDeadline,
  parseHoldMaxHours,
  exchangeStatusMove,
  type ExchangeStatusIds,
  type ReleaseCandidate,
} from '../exchange-release';

const ids: ExchangeStatusIds = {
  hold: '1576217163',
  release: '449146439',
  holdFrom: ['449146439', '566146469', '1224232774', '1473353380'],
  releaseFrom: ['1576217163', '1065456688', '566146469'],
  paymentPending: ['1224232774', '1473353380'],
};

const held = (overrides: Partial<ReleaseCandidate> = {}): ReleaseCandidate => ({
  status: 'shipped',
  receivedAt: null,
  exchangeMode: 'order',
  exchangePaymentStatus: 'paid',
  exchangeOrderId: '777',
  exchangeOrderHoldActive: true,
  items: [{ type: 'exchange', conditionStatus: 'good' }],
  ...overrides,
});

test('arrival: carrier status, receivedAt, or any inspection', () => {
  assert.equal(exchangeReturnArrived(held({ status: 'pending_review', items: [{ type: 'exchange' }] })), false);
  assert.equal(exchangeReturnArrived(held({ status: 'delivered', items: [] })), true);
  assert.equal(exchangeReturnArrived(held({ receivedAt: new Date(), items: [] })), true);
  assert.equal(exchangeReturnArrived(held()), true);
});

test('default (inspection): release needs an active hold, payment, and good exchanged pieces', () => {
  assert.deepEqual(decideExchangeRelease(held()), { release: true });
  assert.deepEqual(decideExchangeRelease(held({ exchangeOrderHoldActive: false })), { release: false, reason: 'no_active_hold' });
  assert.deepEqual(decideExchangeRelease(held({ exchangePaymentStatus: 'pending' })), { release: false, reason: 'payment_pending' });
  assert.deepEqual(decideExchangeRelease(held({ exchangePaymentStatus: 'not_required' })), { release: true });
  assert.deepEqual(decideExchangeRelease(held({ items: [{ type: 'exchange' }] })), { release: false, reason: 'shipment_not_received' });
  assert.deepEqual(
    decideExchangeRelease(held({ items: [{ type: 'exchange' }], smsaLiveStatus: { code: '201' } })),
    { release: false, reason: 'shipment_not_received' },
  );
  assert.deepEqual(
    decideExchangeRelease(held({ status: 'delivered', items: [{ type: 'exchange' }] })),
    { release: false, reason: 'items_not_inspected' },
  );
  assert.deepEqual(
    decideExchangeRelease(held({ items: [{ type: 'exchange', conditionStatus: 'worn' }] })),
    { release: false, reason: 'items_failed' },
  );
  // Returned pieces never gate an app-created replacement; for legacy coupon holds every piece does.
  const mixed = [{ type: 'exchange', conditionStatus: 'good' }, { type: 'return', conditionStatus: 'damaged' }];
  assert.deepEqual(decideExchangeRelease(held({ items: mixed })), { release: true });
  assert.deepEqual(decideExchangeRelease(held({ exchangeMode: 'coupon', items: mixed })), { release: false, reason: 'items_failed' });
});

test('pickup setting: release at carrier pickup, without inspection', () => {
  const pickup = { trigger: 'pickup' as const };
  const waiting = { status: 'pending_review', items: [{ type: 'exchange' }] };
  assert.deepEqual(decideExchangeRelease(held(waiting), pickup), { release: false, reason: 'shipment_not_picked_up' });
  assert.deepEqual(decideExchangeRelease(held({ ...waiting, exchangePaymentStatus: 'pending', smsaLiveStatus: { code: '201' } }), pickup), { release: false, reason: 'payment_pending' });
  // Before pickup: label made, contacted, address checks, failed attempts.
  for (const code of ['100', '112', '114', '200', '204', 'PUX3', 'PUX43']) {
    assert.deepEqual(decideExchangeRelease(held({ ...waiting, smsaLiveStatus: { code, description: 'x' } }), pickup), { release: false, reason: 'shipment_not_picked_up' }, code);
  }
  for (const code of ['201', '300', '604', 'PU', 'HIP', 'RTOPS', 'DL']) {
    assert.deepEqual(decideExchangeRelease(held({ ...waiting, smsaLiveStatus: { code, description: 'x' } }), pickup), { release: true }, code);
  }
  assert.deepEqual(decideExchangeRelease(held({ ...waiting, status: 'shipped' }), pickup), { release: true });
  assert.deepEqual(
    decideExchangeRelease(held({ items: [{ type: 'exchange', conditionStatus: 'worn' }] }), pickup),
    { release: false, reason: 'items_failed' },
  );
});

test('arrival setting: release once the return shipment is at the warehouse, before inspection', () => {
  const arrival = { trigger: 'arrival' as const };
  const waiting = { status: 'shipped', items: [{ type: 'exchange' }] };
  // Picked up and in transit is not enough.
  for (const code of ['201', '300', '602', 'PU', 'HIP']) {
    assert.deepEqual(decideExchangeRelease(held({ ...waiting, smsaLiveStatus: { code, description: 'x' } }), arrival), { release: false, reason: 'shipment_not_received' }, code);
  }
  // Carrier delivered it to us, or staff marked it received/delivered.
  for (const code of ['604', 'DL']) {
    assert.deepEqual(decideExchangeRelease(held({ ...waiting, smsaLiveStatus: { code, description: 'x' } }), arrival), { release: true }, code);
  }
  assert.deepEqual(decideExchangeRelease(held({ ...waiting, status: 'delivered' }), arrival), { release: true });
  assert.deepEqual(decideExchangeRelease(held({ ...waiting, receivedAt: new Date() }), arrival), { release: true });
  // Free or paid, an unpaid difference still blocks; a failed piece still holds.
  assert.deepEqual(decideExchangeRelease(held({ ...waiting, status: 'delivered', exchangePaymentStatus: 'pending' }), arrival), { release: false, reason: 'payment_pending' });
  assert.deepEqual(decideExchangeRelease(held({ ...waiting, status: 'delivered', exchangePaymentStatus: 'not_required' }), arrival), { release: true });
  assert.deepEqual(
    decideExchangeRelease(held({ status: 'delivered', items: [{ type: 'exchange', conditionStatus: 'worn' }] }), arrival),
    { release: false, reason: 'items_failed' },
  );
});

test('the stored setting falls back to inspection', () => {
  assert.equal(parseExchangeReleaseTrigger('pickup'), 'pickup');
  assert.equal(parseExchangeReleaseTrigger('arrival'), 'arrival');
  assert.equal(parseExchangeReleaseTrigger('inspection'), 'inspection');
  assert.equal(parseExchangeReleaseTrigger(''), 'inspection');
  assert.equal(parseExchangeReleaseTrigger(undefined), 'inspection');
});

test('carrier pickup: going back to the customer or cancelled is not a pickup', () => {
  assert.equal(carrierPickedUp({ code: '608' }), false);
  assert.equal(carrierPickedUp({ code: '609', description: 'RTO Delivered' }), false);
  assert.equal(carrierPickedUp({ code: '102' }), false);
  assert.equal(carrierPickedUp(null), false);
  assert.equal(carrierPickedUp({ code: '210' }), true);
});

test('force skips pickup and inspection but never payment', () => {
  assert.deepEqual(decideExchangeRelease(held({ items: [{ type: 'exchange', conditionStatus: 'damaged' }] }), { force: true }), { release: true });
  assert.deepEqual(decideExchangeRelease(held({ exchangePaymentStatus: 'pending' }), { force: true }), { release: false, reason: 'payment_pending' });
});

test('a failed exchanged piece is detected; uninspected is not a failure', () => {
  assert.equal(exchangePieceFailed(held({ items: [{ type: 'exchange', conditionStatus: 'policy_violation' }] })), true);
  assert.equal(exchangePieceFailed(held({ items: [{ type: 'exchange', conditionStatus: null }] })), false);
});

test('status moves are compare-and-set against the live Salla status', () => {
  const live = (customStatusId: string | null, statusSlug = 'under_review') => ({ customStatusId, statusSlug });
  // Hold
  assert.equal(exchangeStatusMove('hold', live('449146439'), ids), 'write');
  assert.equal(exchangeStatusMove('hold', live('1224232774', 'payment_pending'), ids), 'write');
  assert.equal(exchangeStatusMove('hold', live('1576217163'), ids), 'already');
  assert.equal(exchangeStatusMove('hold', live('2046404155'), ids), 'conflict'); // X4, moved by hand
  assert.equal(exchangeStatusMove('hold', live('1956875584', 'in_progress'), ids), 'progressed');
  assert.equal(exchangeStatusMove('hold', live(null, 'payment_pending'), ids), 'write');
  // Release
  assert.equal(exchangeStatusMove('release', live('1576217163'), ids), 'write');
  assert.equal(exchangeStatusMove('release', live('1065456688'), ids), 'write');
  assert.equal(exchangeStatusMove('release', live('449146439'), ids), 'already');
  assert.equal(exchangeStatusMove('release', live('1224232774', 'payment_pending'), ids), 'conflict');
  assert.equal(
    exchangeStatusMove('release', live('1224232774', 'payment_pending'), ids, { allowReleaseFromPaymentPending: true }),
    'write',
  );
  assert.equal(exchangeStatusMove('release', live('1183362113', 'canceled'), ids), 'cancelled');
  assert.equal(exchangeStatusMove('release', live('165947469', 'shipped'), ids), 'progressed');
});

test('hold limit setting: whole hours, 0/invalid = off, capped at 60 days', () => {
  assert.equal(parseHoldMaxHours('72'), 72);
  assert.equal(parseHoldMaxHours('0'), 0);
  assert.equal(parseHoldMaxHours(''), 0);
  assert.equal(parseHoldMaxHours('-5'), 0);
  assert.equal(parseHoldMaxHours('abc'), 0);
  assert.equal(parseHoldMaxHours('99999'), 1440);
});

test('hold deadline phases: warn 24h before, or from the start when the limit is shorter', () => {
  const start = new Date('2026-11-01T00:00:00Z');
  assert.equal(holdDeadline(start, 0, new Date('2026-12-01T00:00:00Z')).phase, 'off');
  assert.equal(holdDeadline(null, 72, new Date()).phase, 'off');
  assert.equal(holdDeadline(start, 72, new Date('2026-11-02T23:59:00Z')).phase, 'ok');
  assert.equal(holdDeadline(start, 72, new Date('2026-11-03T00:00:00Z')).phase, 'warn');
  assert.equal(holdDeadline(start, 72, new Date('2026-11-04T00:00:00Z')).phase, 'cancel');
  assert.equal(holdDeadline(start, 12, new Date('2026-11-01T00:01:00Z')).phase, 'warn');
});
